// ASL simulator: a small interpreter for a synthesized Step
// Functions definition. It follows Next, Choice, Retry and Catch, runs inline Map items and Parallel
// branches in order, and calls a test handler for every Task, so a test asserts the path an
// execution takes and the payloads it sends, not only which states exist.
// JSONPath, plus a state with `QueryLanguage: JSONata` (Arguments, Output and Catch Output; `$states`
// holds input, result, errorOutput and context). The `jsonata` library (1.8, synchronous) evaluates the
// expressions; Step Functions follows the 2.0.6 specification, and the functions the sync machines use
// behave the same in both. `$now()` returns `$$.State.EnteredTime`, so a run is repeatable.
// Unsupported fields throw, so a new ASL feature fails loudly here instead of being skipped.
// Unit tests: tests/asl-simulator.test.ts.
// Variables (AWS, workflow-variables.html, "Variable scope"): each graph has its own scope. An inline Map
// iteration or a Parallel branch reads the outer variables but assigns only its own; a Distributed Map child
// reads none. A Choice applies the matched rule's Assign, or the top-level Assign only when the Default is
// taken (state-choice.html). `$hash` is the Step Functions JSONata function (SHA-256, hex).
// Not simulated: time (Wait, retry intervals, timeouts). A test raises `States.Timeout` itself.
import { createHash } from 'node:crypto';
import jsonata from 'jsonata';
import type { Template } from 'aws-cdk-lib/assertions';

type Json = unknown;
type Rule = Record<string, Json> & { Next?: string; Variable?: string; And?: Rule[]; Or?: Rule[]; Not?: Rule };
type Retrier = { ErrorEquals: string[]; MaxAttempts?: number } & Record<string, Json>;
type Catcher = { ErrorEquals: string[]; Next: string; ResultPath?: string | null; Output?: Json; Assign?: Json };

export interface AslState {
  Type: string;
  Next?: string;
  End?: boolean;
  Default?: string;
  Choices?: Rule[];
  Resource?: string;
  Parameters?: Json;
  ItemSelector?: Json;
  ResultSelector?: Json;
  ResultPath?: string | null;
  Result?: Json;
  Retry?: Retrier[];
  Catch?: Catcher[];
  TimeoutSeconds?: number;
  Error?: string;
  ItemsPath?: string;
  ItemProcessor?: AslDefinition & { ProcessorConfig?: Json };
  Iterator?: AslDefinition;
  Branches?: AslDefinition[];
  [key: string]: Json;
}
export interface AslDefinition { QueryLanguage?: string; StartAt: string; States: Record<string, AslState> }

/** Raised by a Task handler to fail that Task with an ASL error name. */
export class TaskFailure extends Error {
  constructor(readonly error: string, readonly cause = 'simulated') {
    super(error);
  }
}
export interface TaskCall { state: string; input: Json; attempt: number }
export type TaskHandler = (call: TaskCall) => Json;
export interface Run {
  status: 'SUCCEEDED' | 'FAILED';
  visited: string[];
  calls: TaskCall[];
  output?: Json;
  error?: string;
  end: { state: string; type: string };
}
export interface SimulateOptions { input?: Json; context?: Record<string, Json>; maxSteps?: number }

// MaxConcurrencyPath, ProcessorConfig and Label change nothing here: the simulator runs every Map item in order,
// inline or distributed (1 child execution per item).
const SUPPORTED = new Set([
  'Type', 'Next', 'End', 'Default', 'Choices', 'Resource', 'Parameters', 'ItemSelector', 'ResultSelector',
  'ResultPath', 'Result', 'Retry', 'Catch', 'TimeoutSeconds', 'Error', 'Cause', 'Comment', 'ItemsPath',
  'ItemProcessor', 'Iterator', 'MaxConcurrency', 'MaxConcurrencyPath', 'ProcessorConfig', 'Label', 'Branches', 'Seconds', 'SecondsPath', 'OutputPath',
  'QueryLanguage', 'Arguments', 'Output', 'Assign', 'Items',
]);
const UNCATCHABLE = 'States.Runtime';

// Every state machine in a synthesized template, by logical id. The definition is an Fn::Join of
// literal chunks and CloudFormation tokens; each token sits inside a JSON string, so replacing it
// with the text TOKEN gives valid JSON.
export function definitions(t: Template): Record<string, AslDefinition> {
  const out: Record<string, AslDefinition> = {};
  for (const [id, r] of Object.entries(t.findResources('AWS::StepFunctions::StateMachine'))) {
    const def = (r.Properties as { DefinitionString: unknown }).DefinitionString;
    const text = typeof def === 'string'
      ? def
      : (def as { 'Fn::Join': [string, unknown[]] })['Fn::Join'][1].map((p) => (typeof p === 'string' ? p : 'TOKEN')).join('');
    out[id] = JSON.parse(text) as AslDefinition;
  }
  return out;
}

class Failure {
  constructor(readonly error: string, readonly cause: string, readonly state: string) {}
}

function readPath(data: Json, path: string, context: Json): Json {
  const root = path.startsWith('$$') ? context : data;
  return walkKeys(root, path.replace(/^\$\$?/, '').split(/\.|(?=\[)/).filter(Boolean));
}

// `[*]` maps the rest of the path over an array (ResultSelector paths, e.g. `$[*].outcome`).
function walkKeys(root: Json, keys: string[]): Json {
  let cur = root;
  for (const [i, key] of keys.entries()) {
    if (key === '[*]') {
      if (!Array.isArray(cur)) return undefined;
      return cur.map((el) => walkKeys(el, keys.slice(i + 1)));
    }
    const index = /^\[(\d+)\]$/.exec(key);
    if (index) {
      if (!Array.isArray(cur) || Number(index[1]) >= cur.length) return undefined;
      cur = cur[Number(index[1])];
      continue;
    }
    if (cur === null || typeof cur !== 'object' || Array.isArray(cur) || !(key in cur)) return undefined;
    cur = (cur as Record<string, Json>)[key];
  }
  return cur;
}

function mustRead(data: Json, path: string, context: Json, state: string): Json {
  const v = readPath(data, path, context);
  if (v === undefined) throw new Failure(UNCATCHABLE, `${state}: path ${path} not found`, state);
  return v;
}

function intrinsic(expr: string, data: Json, context: Json, state: string): Json {
  const add = /^States\.MathAdd\((\$[^,()]*),\s*(-?\d+)\)$/.exec(expr);
  if (add) return Number(mustRead(data, add[1]!, context, state)) + Number(add[2]);
  const hash = /^States\.Hash\((.+),\s*'SHA-256'\)$/.exec(expr);
  if (hash) {
    const inner = hash[1]!.startsWith('States.') ? intrinsic(hash[1]!, data, context, state) : mustRead(data, hash[1]!, context, state);
    return createHash('sha256').update(String(inner)).digest('hex');
  }
  const contains = /^States\.ArrayContains\((\$[^,()]*),\s*'([^']*)'\)$/.exec(expr);
  if (contains) {
    const list = mustRead(data, contains[1]!, context, state);
    return Array.isArray(list) && list.includes(contains[2]);
  }
  const json = /^States\.(StringToJson|JsonToString)\((\$[^,()]*)\)$/.exec(expr);
  if (json) {
    const value = mustRead(data, json[2]!, context, state);
    return json[1] === 'StringToJson' ? JSON.parse(String(value)) as Json : JSON.stringify(value);
  }
  const m = /^States\.Format\('((?:[^'\\]|\\.)*)',\s*(.+)\)$/.exec(expr);
  if (!m) throw new Error(`${state}: unsupported intrinsic ${expr}`);
  const args = m[2]!.split(/,\s*/).map((p) => mustRead(data, p, context, state));
  let i = 0;
  return m[1]!.replace(/\{\}/g, () => String(args[i++]));
}

// Parameters, ItemSelector, ResultSelector: a key ending in `.$` takes a path or an intrinsic.
function evaluate(template: Json, data: Json, context: Json, state: string): Json {
  if (Array.isArray(template)) return template.map((v) => evaluate(v, data, context, state));
  if (template === null || typeof template !== 'object') return template;
  const out: Record<string, Json> = {};
  for (const [k, v] of Object.entries(template)) {
    if (!k.endsWith('.$')) { out[k] = evaluate(v, data, context, state); continue; }
    const expr = v as string;
    out[k.slice(0, -2)] = expr.startsWith('States.') ? intrinsic(expr, data, context, state) : mustRead(data, expr, context, state);
  }
  return out;
}

// A variable scope: its own variables and, for an inline Map or Parallel, the scope it runs in.
class Scope {
  readonly own: Record<string, Json> = {};
  constructor(private readonly outer?: Scope) {}
  visible(): Record<string, Json> {
    return { ...(this.outer?.visible() ?? {}), ...this.own };
  }
}

// A JSONata state's field: every string `{% expr %}` is evaluated, everywhere in the value.
function evalJsonata(template: Json, states: Record<string, Json>, state: string, variables: Record<string, Json> = {}): Json {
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
    value = jsonata(template.slice(2, -2)).evaluate({}, {
      ...variables, states, now: () => context.State.EnteredTime,
      hash: (text: string, algorithm: string) => {
        if (algorithm !== 'SHA-256') throw new Error(`unsupported $hash algorithm ${algorithm}`);
        return createHash('sha256').update(String(text)).digest('hex');
      },
    }) as Json;
  } catch (e) {
    throw new Failure('States.QueryEvaluationError', `${state}: ${(e as Error).message}`, state);
  }
  // jsonata marks sequences with a flag; plain JSON drops it.
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value)) as Json;
}

function writePath(data: Json, path: string | null | undefined, value: Json): Json {
  if (path === null) return data;
  if (path === undefined || path === '$') return value;
  const keys = path.replace(/^\$\./, '').split('.');
  const out = structuredClone(data ?? {}) as Record<string, Json>;
  let cur = out;
  for (const k of keys.slice(0, -1)) cur = (cur[k] ??= {}) as Record<string, Json>;
  cur[keys[keys.length - 1]!] = value;
  return out;
}

function matches(rule: Rule, data: Json, context: Json, state: string): boolean {
  if (rule.And) return rule.And.every((r) => matches(r, data, context, state));
  if (rule.Or) return rule.Or.some((r) => matches(r, data, context, state));
  if (rule.Not) return !matches(rule.Not, data, context, state);
  const v = readPath(data, rule.Variable!, context);
  if ('IsPresent' in rule) return (v !== undefined) === rule.IsPresent;
  if ('IsNumeric' in rule) return (typeof v === 'number' && Number.isFinite(v)) === rule.IsNumeric;
  // Step Functions raises States.Runtime on a comparison against a missing path; so does this.
  if (v === undefined) throw new Failure(UNCATCHABLE, `${state}: Choice reads missing path ${rule.Variable}`, state);
  if ('BooleanEquals' in rule) return v === rule.BooleanEquals;
  if ('StringEquals' in rule) return v === rule.StringEquals;
  if ('StringEqualsPath' in rule) return v === readPath(data, String(rule.StringEqualsPath), context);
  if ('NumericEquals' in rule) return v === rule.NumericEquals;
  if ('NumericLessThan' in rule) return typeof v === 'number' && v < Number(rule.NumericLessThan);
  if ('NumericGreaterThan' in rule) return typeof v === 'number' && v > Number(rule.NumericGreaterThan);
  if ('NumericGreaterThanEquals' in rule) return typeof v === 'number' && v >= Number(rule.NumericGreaterThanEquals);
  if ('NumericLessThanEquals' in rule) return typeof v === 'number' && v <= Number(rule.NumericLessThanEquals);
  if ('NumericLessThanEqualsPath' in rule) return typeof v === 'number' && v <= Number(readPath(data, String(rule.NumericLessThanEqualsPath), context));
  if ('NumericGreaterThanEqualsPath' in rule) return typeof v === 'number' && v >= Number(readPath(data, String(rule.NumericGreaterThanEqualsPath), context));
  if ('NumericLessThanPath' in rule) return typeof v === 'number' && v < Number(readPath(data, String(rule.NumericLessThanPath), context));
  throw new Error(`${state}: unsupported Choice rule ${JSON.stringify(rule)}`);
}

// States.ALL matches every error; States.TaskFailed every error but States.Timeout. Neither
// matches States.Runtime, which ends the execution.
function errorMatches(names: string[], error: string): boolean {
  if (error === UNCATCHABLE) return false;
  return names.some((n) => n === error || n === 'States.ALL' || (n === 'States.TaskFailed' && error !== 'States.Timeout'));
}

class Simulator {
  readonly visited: string[] = [];
  readonly calls: TaskCall[] = [];
  private steps = 0;

  constructor(private readonly handler: TaskHandler, private readonly maxSteps: number) {}

  // Runs 1 state graph to its end. Returns the output and the last state, or throws a Failure.
  run(def: AslDefinition, input: Json, context: Json, inheritedLanguage = 'JSONPath', outer?: Scope): { output: Json; end: { state: string; type: string } } {
    let name = def.StartAt;
    let data = input;
    const scope = new Scope(outer);
    const language = def.QueryLanguage ?? inheritedLanguage;
    for (;;) {
      if (++this.steps > this.maxSteps) throw new Error(`no end after ${this.maxSteps} steps: ${this.visited.slice(-5).join(' -> ')}`);
      const declared = def.States[name];
      if (!declared) throw new Error(`state ${name} does not exist`);
      const s: AslState = { QueryLanguage: language, ...declared };
      for (const key of Object.keys(s)) if (!SUPPORTED.has(key)) throw new Error(`${name}: unsupported field ${key}`);
      this.visited.push(name);
      if (s.Type === 'Succeed') return { output: s.QueryLanguage === 'JSONata' && s.Output !== undefined
        ? evalJsonata(s.Output, { input: data, context }, name, scope.visible()) : data, end: { state: name, type: 'Succeed' } };
      if (s.Type === 'Fail') throw new Failure(s.Error ?? 'States.Fail', String(s.Cause ?? ''), name);
      if (s.Type === 'Choice') {
        const choice = name;
        const variables = scope.visible();
        const selected = s.Choices!.find((r) => s.QueryLanguage === 'JSONata'
          ? evalJsonata(r.Condition, { input: data, context }, choice, variables) === true : matches(r, data, context, choice));
        // Mutually exclusive: the matched rule's Assign, or the top-level Assign on the Default path.
        Object.assign(scope.own, evalJsonata((selected ? selected.Assign : s.Assign) ?? {}, { input: data, context }, name, variables));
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
        data = s.QueryLanguage === 'JSONata'
          ? (c.Output === undefined ? errorOutput : evalJsonata(c.Output, { input: data, errorOutput, context }, name, variables))
          : writePath(data, c.ResultPath, errorOutput);
        Object.assign(scope.own, assigned); // a Catch on a Map or Parallel assigns in the scope where that state runs
        name = c.Next;
        continue;
      }
      if (s.End) return { output: data, end: { state: name, type: s.Type } };
      name = next!;
    }
  }

  // Wait, Pass, Task, Map, Parallel: the state's result merged into its input by ResultPath.
  private execute(name: string, s: AslState, data: Json, context: Json, scope: Scope): Json {
    if (s.QueryLanguage === 'JSONata') return this.executeJsonata(name, s, data, context, scope);
    const effective = s.Parameters === undefined ? data : evaluate(s.Parameters, data, context, name);
    let result: Json;
    if (s.Type === 'Wait') return data;
    if (s.Type === 'Pass') result = s.Result ?? effective;
    else if (s.Type === 'Task') result = this.task(name, s, effective);
    else if (s.Type === 'Parallel') result = s.Branches!.map((b) => this.run(b, effective, context, 'JSONPath', scope).output);
    else if (s.Type === 'Map') {
      const items = mustRead(effective, s.ItemsPath ?? '$', context, name);
      if (!Array.isArray(items)) throw new Failure(UNCATCHABLE, `${name}: ItemsPath is not an array`, name);
      const processor = s.ItemProcessor ?? s.Iterator!;
      result = items.map((value, index) => {
        const itemContext = { ...(context as object), Map: { Item: { Index: index, Value: value } } };
        const itemInput = s.ItemSelector === undefined ? value : evaluate(s.ItemSelector, effective, itemContext, name);
        return this.run(processor, itemInput, itemContext, 'JSONPath', childScope(s, scope)).output;
      });
    } else throw new Error(`${name}: unsupported state type ${s.Type}`);
    // A Parallel branch or a Map item that fails uncaught threw above: the parent state fails.
    if (s.ResultSelector !== undefined) result = evaluate(s.ResultSelector, result, context, name);
    const merged = writePath(data, s.ResultPath, result);
    return s.OutputPath === undefined ? merged : mustRead(merged, String(s.OutputPath), context, name);
  }

  // JSONata Pass and Task: Arguments go to the handler; Output (default: the result, or the input for a
  // Pass) is the state output.
  private executeJsonata(name: string, s: AslState, data: Json, context: Json, scope: Scope): Json {
    const states: Record<string, Json> = { input: data, context };
    const variables = scope.visible();
    let result: Json;
    if (s.Type === 'Wait') result = data;
    else if (s.Type === 'Pass') result = data;
    else if (s.Type === 'Task') result = this.task(name, s, evalJsonata(s.Arguments ?? {}, states, name, variables));
    else if (s.Type === 'Map') {
      const items = evalJsonata(s.Items, states, name, variables);
      if (!Array.isArray(items)) throw new Failure('States.QueryEvaluationError', `${name}: Items is not an array`, name);
      const inner = childScope(s, scope);
      result = items.map((value, index) => {
        const itemContext = { ...(context as object), Map: { Item: { Index: index, Value: value } } };
        const itemInput = s.ItemSelector === undefined ? value
          : evalJsonata(s.ItemSelector, { input: data, context: itemContext }, name, inner?.visible() ?? {});
        return this.run(s.ItemProcessor!, itemInput, itemContext, 'JSONata', inner).output;
      });
    } else throw new Error(`${name}: unsupported JSONata state type ${s.Type}`);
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
function childScope(s: AslState, scope: Scope): Scope | undefined {
  const mode = (s.ItemProcessor?.ProcessorConfig as { Mode?: string } | undefined)?.Mode;
  return mode === 'DISTRIBUTED' ? undefined : scope;
}

/** Runs a definition to its end. The context object holds a fixed execution unless overridden. */
export function simulate(def: AslDefinition, handler: TaskHandler, opts: SimulateOptions = {}): Run {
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
    return { status: 'FAILED', visited: sim.visited, calls: sim.calls, error: e.error, end: { state: e.state, type: findType(def, e.state) } };
  }
}

function findType(def: AslDefinition, name: string): string {
  for (const [n, s] of Object.entries(def.States)) {
    if (n === name) return s.Type;
    for (const child of [...(s.Branches ?? []), ...(s.ItemProcessor ? [s.ItemProcessor] : []), ...(s.Iterator ? [s.Iterator] : [])]) {
      const t = findType(child, name);
      if (t) return t;
    }
  }
  return '';
}
