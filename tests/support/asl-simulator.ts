// ASL simulator: a small interpreter for a synthesized Step
// Functions definition. It follows Next, Choice, Retry and Catch, runs Map items in order, and calls a test handler for every Task, so a test asserts the path an
// execution takes and the payloads it sends, not only which states exist.
// Only JSONata states are simulated (Arguments, Output and Catch Output; `$states` holds input, result,
// errorOutput and context): every state machine in this repo sets `QueryLanguage.JSONATA`, and a JSONPath
// state throws. The `jsonata` library (1.8, synchronous) evaluates the
// expressions; Step Functions follows the 2.0.6 specification, and the functions the sync machines use
// behave the same in both. `$now()` returns `$$.State.EnteredTime`, so a run is repeatable.
// Unsupported fields throw, so a new ASL feature fails loudly here instead of being skipped.
// Unit tests: tests/asl-simulator.test.ts.
// Variables (AWS, workflow-variables.html, "Variable scope"): each graph has its own scope. An inline Map
// iteration reads the outer variables but assigns only its own; a Distributed Map child
// reads none. A Choice applies the matched rule's Assign, or the top-level Assign only when the Default is
// taken (state-choice.html). `$hash` is the Step Functions JSONata function (SHA-256, hex).
// Not simulated: time (Wait, retry intervals, timeouts). A test raises `States.Timeout` itself.
import { createHash } from 'node:crypto';
import jsonata from 'jsonata';
import type { Template } from 'aws-cdk-lib/assertions';

type Json = unknown;
type Rule = Record<string, Json> & { Next?: string };
type Retrier = { ErrorEquals: string[]; MaxAttempts?: number } & Record<string, Json>;
type Catcher = { ErrorEquals: string[]; Next: string; Output?: Json; Assign?: Json };

export interface AslState {
  Type: string;
  Next?: string;
  End?: boolean;
  Default?: string;
  Choices?: Rule[];
  Resource?: string;
  ItemSelector?: Json;
  Retry?: Retrier[];
  Catch?: Catcher[];
  TimeoutSeconds?: number;
  Error?: string;
  ItemProcessor?: AslDefinition & { ProcessorConfig?: Json };
  [key: string]: Json;
}
export interface AslDefinition {
  QueryLanguage?: string;
  StartAt: string;
  States: Record<string, AslState>;
}

/** Raised by a Task handler to fail that Task with an ASL error name. */
export class TaskFailure extends Error {
  constructor(
    readonly error: string,
    readonly cause = 'simulated',
  ) {
    super(error);
  }
}
export interface TaskCall {
  state: string;
  input: Json;
  attempt: number;
}
export type TaskHandler = (call: TaskCall) => Json;
export interface Run {
  status: 'SUCCEEDED' | 'FAILED';
  visited: string[];
  calls: TaskCall[];
  output?: Json;
  error?: string;
  end: { state: string; type: string };
}
export interface SimulateOptions {
  input?: Json;
  context?: Record<string, Json>;
  maxSteps?: number;
}

// MaxConcurrency, ProcessorConfig and Label change nothing here: the simulator runs every Map item in order,
// inline or distributed (1 child execution per item).
const SUPPORTED = new Set([
  'Type',
  'Next',
  'End',
  'Default',
  'Choices',
  'Resource',
  'ItemSelector',
  'Retry',
  'Catch',
  'TimeoutSeconds',
  'Error',
  'Cause',
  'Comment',
  'ItemProcessor',
  'MaxConcurrency',
  'ProcessorConfig',
  'Label',
  'Seconds',
  'QueryLanguage',
  'Arguments',
  'Output',
  'Assign',
  'Items',
  'Condition',
]);
const UNCATCHABLE = 'States.Runtime';

// Every state machine in a synthesized template, by logical id. The definition is an Fn::Join of
// literal chunks and CloudFormation tokens; each token sits inside a JSON string, so replacing it
// with the text TOKEN gives valid JSON.
export const definitions = (t: Template): Record<string, AslDefinition> => {
  const out: Record<string, AslDefinition> = {};
  for (const [id, r] of Object.entries(t.findResources('AWS::StepFunctions::StateMachine'))) {
    const def = (r.Properties as { DefinitionString: unknown }).DefinitionString;
    const text =
      typeof def === 'string'
        ? def
        : (def as { 'Fn::Join': [string, unknown[]] })['Fn::Join'][1]
            .map((p) => (typeof p === 'string' ? p : 'TOKEN'))
            .join('');
    out[id] = JSON.parse(text) as AslDefinition;
  }
  return out;
};

class Failure {
  constructor(
    readonly error: string,
    readonly cause: string,
    readonly state: string,
  ) {}
}

// A variable scope: its own variables and, for an inline Map, the scope it runs in.
class Scope {
  readonly own: Record<string, Json> = {};
  constructor(private readonly outer?: Scope) {}
  visible(): Record<string, Json> {
    return { ...(this.outer?.visible() ?? {}), ...this.own };
  }
}

// A JSONata state's field: every string `{% expr %}` is evaluated, everywhere in the value.
const evalJsonata = (
  template: Json,
  states: Record<string, Json>,
  state: string,
  variables: Record<string, Json> = {},
): Json => {
  if (Array.isArray(template)) return template.map((v) => evalJsonata(v, states, state, variables));
  if (template !== null && typeof template === 'object') {
    const out: Record<string, Json> = {};
    for (const [k, v] of Object.entries(template)) {
      const value = evalJsonata(v, states, state, variables);
      if (value !== undefined) out[k] = value;
    }
    return out;
  }
  if (typeof template !== 'string' || !template.startsWith('{%') || !template.endsWith('%}')) return template;
  const context = states.context as { State: { EnteredTime: string } };
  let value: Json;
  try {
    value = jsonata(template.slice(2, -2)).evaluate(
      {},
      {
        ...variables,
        states,
        now: () => context.State.EnteredTime,
        hash: (text: string, algorithm: string) => {
          if (algorithm !== 'SHA-256') throw new Error(`unsupported $hash algorithm ${algorithm}`);
          return createHash('sha256').update(String(text)).digest('hex');
        },
      },
    ) as Json;
  } catch (e) {
    throw new Failure('States.QueryEvaluationError', `${state}: ${(e as Error).message}`, state);
  }
  // jsonata marks sequences with a flag; plain JSON drops it.
  return value === undefined ? undefined : (JSON.parse(JSON.stringify(value)) as Json);
};

// States.ALL matches every error; States.TaskFailed every error but States.Timeout. Neither
// matches States.Runtime, which ends the execution.
const errorMatches = (names: string[], error: string): boolean => {
  if (error === UNCATCHABLE) return false;
  return names.some(
    (n) => n === error || n === 'States.ALL' || (n === 'States.TaskFailed' && error !== 'States.Timeout'),
  );
};

class Simulator {
  readonly visited: string[] = [];
  readonly calls: TaskCall[] = [];
  private steps = 0;

  constructor(
    private readonly handler: TaskHandler,
    private readonly maxSteps: number,
  ) {}

  // Runs 1 state graph to its end. Returns the output and the last state, or throws a Failure.
  run(
    def: AslDefinition,
    input: Json,
    context: Json,
    outer?: Scope,
  ): { output: Json; end: { state: string; type: string } } {
    let name = def.StartAt;
    let data = input;
    const scope = new Scope(outer);
    if ((def.QueryLanguage ?? 'JSONata') !== 'JSONata') throw new Error('only JSONata state machines are simulated');
    for (;;) {
      if (++this.steps > this.maxSteps)
        throw new Error(`no end after ${this.maxSteps} steps: ${this.visited.slice(-5).join(' -> ')}`);
      const declared = def.States[name];
      if (!declared) throw new Error(`state ${name} does not exist`);
      const s: AslState = declared;
      if ((s.QueryLanguage ?? 'JSONata') !== 'JSONata') throw new Error(`${name}: only JSONata states are simulated`);
      for (const key of Object.keys(s)) if (!SUPPORTED.has(key)) throw new Error(`${name}: unsupported field ${key}`);
      this.visited.push(name);
      if (s.Type === 'Succeed')
        return {
          output:
            s.Output !== undefined ? evalJsonata(s.Output, { input: data, context }, name, scope.visible()) : data,
          end: { state: name, type: 'Succeed' },
        };
      if (s.Type === 'Fail') throw new Failure(s.Error ?? 'States.Fail', String(s.Cause ?? ''), name);
      if (s.Type === 'Choice') {
        const choice = name;
        const variables = scope.visible();
        const selected = s.Choices!.find(
          (r) => evalJsonata(r.Condition, { input: data, context }, choice, variables) === true,
        );
        // Mutually exclusive: the matched rule's Assign, or the top-level Assign on the Default path.
        Object.assign(
          scope.own,
          evalJsonata((selected ? selected.Assign : s.Assign) ?? {}, { input: data, context }, name, variables),
        );
        const target = selected?.Next ?? s.Default;
        if (!target) throw new Failure('States.NoChoiceMatched', `${choice}: no rule matched and no Default`, choice);
        name = target;
        continue;
      }
      let next: string | undefined;
      try {
        data = this.execute(name, s, data, context, scope);
        next = s.Next;
      } catch (e) {
        if (!(e instanceof Failure)) throw e;
        const c = (s.Catch ?? []).find((x) => errorMatches(x.ErrorEquals, e.error));
        if (!c) throw e;
        const errorOutput = { Error: e.error, Cause: e.cause };
        const variables = scope.visible();
        const assigned = evalJsonata(c.Assign ?? {}, { input: data, errorOutput, context }, name, variables);
        data =
          c.Output === undefined
            ? errorOutput
            : evalJsonata(c.Output, { input: data, errorOutput, context }, name, variables);
        Object.assign(scope.own, assigned); // a Catch on a Map assigns in the scope where that state runs
        name = c.Next;
        continue;
      }
      if (s.End) return { output: data, end: { state: name, type: s.Type } };
      name = next!;
    }
  }

  // Wait, Pass, Task and Map: Arguments go to the handler; Output (default: the result, or the input for a
  // Pass) is the state output.
  private execute(name: string, s: AslState, data: Json, context: Json, scope: Scope): Json {
    const states: Record<string, Json> = { input: data, context };
    const variables = scope.visible();
    let result: Json;
    if (s.Type === 'Wait') result = data;
    else if (s.Type === 'Pass') result = data;
    else if (s.Type === 'Task') result = this.task(name, s, evalJsonata(s.Arguments ?? {}, states, name, variables));
    else if (s.Type === 'Map') {
      const items = evalJsonata(s.Items, states, name, variables);
      if (!Array.isArray(items))
        throw new Failure('States.QueryEvaluationError', `${name}: Items is not an array`, name);
      const inner = childScope(s, scope);
      result = items.map((value, index) => {
        const itemContext = { ...(context as object), Map: { Item: { Index: index, Value: value } } };
        const itemInput =
          s.ItemSelector === undefined
            ? value
            : evalJsonata(s.ItemSelector, { input: data, context: itemContext }, name, inner?.visible() ?? {});
        return this.run(s.ItemProcessor!, itemInput, itemContext, inner).output;
      });
    } else throw new Error(`${name}: unsupported state type ${s.Type}`);
    const output = s.Output === undefined ? result : evalJsonata(s.Output, { ...states, result }, name, variables);
    const assigned = evalJsonata(s.Assign ?? {}, { ...states, result }, name, variables);
    Object.assign(scope.own, assigned);
    if (output === undefined) throw new Failure('States.QueryEvaluationError', `${name}: Output is undefined`, name);
    return output;
  }

  // Retry: each retrier counts its own attempts (default MaxAttempts 3); the first retrier whose
  // ErrorEquals matches decides. Past it, the error goes to Catch.
  private task(name: string, s: AslState, input: Json): Json {
    const used = (s.Retry ?? []).map(() => 0);
    for (let attempt = 0; ; attempt++) {
      const call = { state: name, input, attempt };
      this.calls.push(call);
      try {
        return this.handler(call);
      } catch (e) {
        if (!(e instanceof TaskFailure)) throw e;
        const i = (s.Retry ?? []).findIndex((r) => errorMatches(r.ErrorEquals, e.error));
        if (i < 0 || used[i]! >= (s.Retry![i]!.MaxAttempts ?? 3)) throw new Failure(e.error, e.cause, name);
        used[i]!++;
      }
    }
  }
}

// The outer scope a Map iteration reads: the enclosing scope for an inline Map, none for a Distributed Map.
const childScope = (s: AslState, scope: Scope): Scope | undefined => {
  const mode = (s.ItemProcessor?.ProcessorConfig as { Mode?: string } | undefined)?.Mode;
  return mode === 'DISTRIBUTED' ? undefined : scope;
};

/** Runs a definition to its end. The context object holds a fixed execution unless overridden. */
export const simulate = (def: AslDefinition, handler: TaskHandler, opts: SimulateOptions = {}): Run => {
  const context = {
    Execution: {
      Name: 'exec-1',
      Id: 'arn:aws:states:eu-west-1:111111111111:execution:Machine:exec-1',
      StartTime: '2026-11-19T03:00:04.123Z',
    },
    State: { EnteredTime: '2026-11-19T03:40:00.000Z' },
    ...opts.context,
  };
  const sim = new Simulator(handler, opts.maxSteps ?? 10_000);
  try {
    const { output, end } = sim.run(def, opts.input ?? {}, context);
    return { status: 'SUCCEEDED', visited: sim.visited, calls: sim.calls, output, end };
  } catch (e) {
    if (!(e instanceof Failure)) throw e;
    return {
      status: 'FAILED',
      visited: sim.visited,
      calls: sim.calls,
      error: e.error,
      end: { state: e.state, type: findType(def, e.state) },
    };
  }
};

const findType = (def: AslDefinition, name: string): string => {
  for (const [n, s] of Object.entries(def.States)) {
    if (n === name) return s.Type;
    for (const child of s.ItemProcessor ? [s.ItemProcessor] : []) {
      const t = findType(child, name);
      if (t) return t;
    }
  }
  return '';
};
