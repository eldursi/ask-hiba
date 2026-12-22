// Unit tests for the ASL simulator (tests/support/asl-simulator.ts), 1 group per operator.
// The simulator is the evidence for every sync machine path, so each
// rule it applies is pinned here against a hand-written definition, not a synthesized one.
import { createHash } from 'node:crypto';
import { describe, it, expect } from 'vitest';
import { simulate, TaskFailure, type AslDefinition, type TaskCall } from './support/asl-simulator.js';

const ok = (): unknown => ({});

describe('asl-simulator: Retry and Catch (throttle errors)', () => {
  const def: AslDefinition = {
    QueryLanguage: 'JSONata',
    StartAt: 'Call',
    States: {
      Call: {
        Type: 'Task',
        Resource: 'arn:aws:lambda:eu-west-1:1:function:f',
        Retry: [
          { ErrorEquals: ['Lambda.TooManyRequestsException'], MaxAttempts: 6 },
          { ErrorEquals: ['States.TaskFailed'], MaxAttempts: 2 },
        ],
        Catch: [
          { ErrorEquals: ['Lambda.TooManyRequestsException'], Next: 'Skipped', Output: 'skipped' },
          { ErrorEquals: ['States.ALL'], Next: 'Failed', Output: '{% {"error": $states.errorOutput} %}' },
        ],
        End: true,
      },
      Skipped: { Type: 'Pass', End: true },
      Failed: { Type: 'Pass', End: true },
    },
  };
  const failing =
    (error: string, times = Infinity) =>
    ({ attempt }: TaskCall) => {
      if (attempt < times) throw new TaskFailure(error);
      return 'done';
    };

  it('retries a throttle up to MaxAttempts, then takes the first matching Catch', () => {
    const run = simulate(def, failing('Lambda.TooManyRequestsException'));
    expect(run.calls.length).toBe(7); // 1 call plus 6 retries
    expect(run.end.state).toBe('Skipped');
  });

  it('succeeds when the error clears inside the retrier', () => {
    const run = simulate(def, failing('Lambda.TooManyRequestsException', 3));
    expect(run.calls.length).toBe(4);
    expect(run.output).toBe('done');
  });

  it('States.TaskFailed matches any error but States.Timeout; States.ALL matches both', () => {
    const other = simulate(def, failing('Lambda.Unknown'));
    expect(other.calls.length).toBe(3);
    expect(other.output).toEqual({ error: { Error: 'Lambda.Unknown', Cause: 'simulated' } });
    const timeout = simulate(def, failing('States.Timeout'));
    expect(timeout.calls.length).toBe(1);
    expect(timeout.end.state).toBe('Failed');
  });

  it('an uncaught error fails the run with that error', () => {
    const bare: AslDefinition = {
      QueryLanguage: 'JSONata',
      StartAt: 'T',
      States: { T: { Type: 'Task', Resource: 'x', End: true } },
    };
    expect(simulate(bare, failing('Boom'))).toMatchObject({ status: 'FAILED', error: 'Boom' });
  });
});

describe('asl-simulator: unsupported input', () => {
  it('throws on a JSONPath state instead of simulating it', () => {
    const def: AslDefinition = { QueryLanguage: 'JSONPath', StartAt: 'P', States: { P: { Type: 'Pass', End: true } } };
    expect(() => simulate(def, ok)).toThrow(/only JSONata/);
  });

  it('evaluates $hash as a SHA-256 hex string', () => {
    const def: AslDefinition = {
      QueryLanguage: 'JSONata',
      StartAt: 'P',
      States: { P: { Type: 'Succeed', Output: "{% $hash('index#exec-1-source', 'SHA-256') %}" } },
    };
    expect(simulate(def, ok).output).toBe(createHash('sha256').update('index#exec-1-source').digest('hex'));
  });
});

describe('asl-simulator: JSONata states (QueryLanguage per state)', () => {
  const def: AslDefinition = {
    StartAt: 'Put',
    States: {
      Put: {
        Type: 'Task',
        QueryLanguage: 'JSONata',
        Resource: 'arn:aws:states:::dynamodb:putItem',
        Arguments: {
          owner: "{% 'import#' & $states.context.Execution.Name %}",
          later: "{% $fromMillis($toMillis($now()) + 3600000, '[Y0001]-[M01]-[D01]T[H01]:[m01]:[s01]Z') %}",
          missing: '{% $states.input.nothing %}',
        },
        Output: '{% $merge([$states.input, {"got": $states.result.ok}]) %}',
        Catch: [
          {
            ErrorEquals: ['States.ALL'],
            Next: 'Caught',
            Output: '{% $merge([$states.input, {"error": $states.errorOutput}]) %}',
          },
        ],
        Next: 'Sum',
      },
      Sum: {
        Type: 'Pass',
        QueryLanguage: 'JSONata',
        Output: '{% {"total": $sum($states.input.list.n), "got": $states.input.got} %}',
        End: true,
      },
      Caught: { Type: 'Pass', End: true },
    },
  };

  it('evaluates Arguments with $states.context and a fixed $now(); drops an undefined field; Output reads $states.result', () => {
    const calls: TaskCall[] = [];
    const run = simulate(
      def,
      (c) => {
        calls.push(c);
        return { ok: 7 };
      },
      { input: { list: [{ n: 2 }, { n: 3 }] } },
    );
    expect(calls[0]!.input).toEqual({ owner: 'import#exec-1', later: '2026-11-19T04:40:00Z' });
    expect(run.output).toEqual({ total: 5, got: 7 });
  });

  it('a Catch Output reads $states.input and $states.errorOutput', () => {
    const run = simulate(
      def,
      () => {
        throw new TaskFailure('DynamoDB.ConditionalCheckFailedException');
      },
      { input: { source: 'gitlab' } },
    );
    expect(run.end.state).toBe('Caught');
    expect(run.output).toEqual({
      source: 'gitlab',
      error: { Error: 'DynamoDB.ConditionalCheckFailedException', Cause: 'simulated' },
    });
  });

  it('an expression that fails raises States.QueryEvaluationError', () => {
    const bad: AslDefinition = {
      StartAt: 'P',
      States: { P: { Type: 'Pass', QueryLanguage: 'JSONata', Output: '{% $sum("x") %}', End: true } },
    };
    expect(simulate(bad, ok)).toMatchObject({ status: 'FAILED', error: 'States.QueryEvaluationError' });
  });
});

describe('JSONata workflow fields used by the sync', () => {
  it('inherits query language and evaluates Choice assignments, Map output and terminal output', () => {
    const def = {
      QueryLanguage: 'JSONata',
      StartAt: 'Select',
      States: {
        Select: {
          Type: 'Choice',
          Choices: [
            {
              Condition: '{% $states.input.source = "gitlab" %}',
              Assign: { config: { items: ['a', 'b'] } },
              Next: 'Prepare',
            },
          ],
          Default: 'Fail',
        },
        Prepare: { Type: 'Pass', Output: '{% $config %}', Next: 'Map' },
        Map: {
          Type: 'Map',
          Items: '{% $states.input.items %}',
          ItemSelector: { item: '{% $states.context.Map.Item.Value %}' },
          ItemProcessor: {
            StartAt: 'Return',
            States: { Return: { Type: 'Succeed', Output: '{% $states.input.item %}' } },
          },
          Output: '{% {"items": $states.result} %}',
          Next: 'Done',
        },
        Done: { Type: 'Succeed', Output: '{% $count($states.input.items) %}' },
        Fail: { Type: 'Fail' },
      },
    };
    expect(simulate(def, ok, { input: { source: 'gitlab' } }).output).toBe(2);
  });

  it('makes a Catch assignment available without changing the preserved input', () => {
    const def = {
      QueryLanguage: 'JSONata',
      StartAt: 'Call',
      States: {
        Call: {
          Type: 'Task',
          Resource: 'example',
          Catch: [
            {
              ErrorEquals: ['States.ALL'],
              Next: 'Done',
              Assign: { error: '{% $states.errorOutput.Error %}' },
              Output: '{% $states.input %}',
            },
          ],
        },
        Done: { Type: 'Succeed', Output: '{% {"error": $error, "source": $states.input.source} %}' },
      },
    };
    expect(
      simulate(
        def,
        () => {
          throw new TaskFailure('Denied');
        },
        { input: { source: 'gitlab' } },
      ).output,
    ).toEqual({ error: 'Denied', source: 'gitlab' });
  });
});

// AWS, "Passing data between states with variables" (workflow-variables.html), "Variable scope": Map and
// Parallel iterations read outer variables and keep their own; a Distributed Map cannot reference outer variables.
// AWS, "Choice workflow state" (state-choice.html), "Using Assign with Choice states": a matched rule's
// Assign only; the top-level Assign only when no rule matches and the Default is taken.
describe('asl-simulator: variable scope and Choice Assign (AWS rules)', () => {
  const mapOf = (mode: 'INLINE' | 'DISTRIBUTED') => ({
    QueryLanguage: 'JSONata',
    StartAt: 'Set',
    States: {
      Set: { Type: 'Pass', Assign: { outer: 'o' }, Next: 'Each' },
      Each: {
        Type: 'Map',
        Items: '{% [1] %}',
        ItemProcessor: {
          ProcessorConfig: { Mode: mode },
          StartAt: 'Read',
          States: {
            Read: { Type: 'Pass', Assign: { inner: 'i' }, Next: 'Back' },
            Back: { Type: 'Succeed', Output: '{% {"outer": $outer, "inner": $inner} %}' },
          },
        },
        Output: '{% $states.result[0] %}',
        Next: 'After',
      },
      After: { Type: 'Succeed', Output: '{% {"map": $states.input, "innerVisible": $exists($inner)} %}' },
    },
  });

  it('an inline Map iteration reads outer variables; its own variables stay inside', () => {
    expect(simulate(mapOf('INLINE'), ok).output).toEqual({ map: { outer: 'o', inner: 'i' }, innerVisible: false });
  });

  it('a Distributed Map child cannot read outer variables', () => {
    expect(simulate(mapOf('DISTRIBUTED'), ok).output).toEqual({ map: { inner: 'i' }, innerVisible: false });
  });

  it('a failed item fails the Map: no later item starts and the Map Catch runs', () => {
    const def: AslDefinition = {
      QueryLanguage: 'JSONata',
      StartAt: 'Each',
      States: {
        Each: {
          Type: 'Map',
          Items: '{% [1, 2, 3, 4] %}',
          ItemProcessor: {
            ProcessorConfig: { Mode: 'INLINE' },
            StartAt: 'Work',
            States: {
              Work: {
                Type: 'Task',
                Resource: 'arn:aws:lambda:eu-west-1:1:function:f',
                Arguments: '{% {"n": $states.input} %}',
                End: true,
              },
            },
          },
          Catch: [{ ErrorEquals: ['States.ALL'], Next: 'Release', Output: '{% {"error": $states.errorOutput} %}' }],
          Next: 'Done',
        },
        Release: { Type: 'Pass', End: true },
        Done: { Type: 'Succeed' },
      },
    };
    const run = simulate(def, ({ input: i }) => {
      if ((i as { n: number }).n === 3) throw new TaskFailure('States.Timeout');
      return {};
    });
    expect(run.calls.length).toBe(3);
    expect(run.end.state).toBe('Release');
    expect((run.output as { error: { Error: string } }).error.Error).toBe('States.Timeout');
  });

  const choice = {
    QueryLanguage: 'JSONata',
    StartAt: 'Pick',
    States: {
      Pick: {
        Type: 'Choice',
        Assign: { picked: 'default', top: true },
        Choices: [{ Condition: '{% $states.input.n > 1 %}', Assign: { picked: 'rule' }, Next: 'Done' }],
        Default: 'Done',
      },
      Done: { Type: 'Succeed', Output: '{% {"picked": $picked, "top": $exists($top)} %}' },
    },
  };

  it('a matched rule applies only its own Assign', () => {
    expect(simulate(choice, ok, { input: { n: 2 } }).output).toEqual({ picked: 'rule', top: false });
  });

  it('the top-level Assign applies only when the Default is taken', () => {
    expect(simulate(choice, ok, { input: { n: 0 } }).output).toEqual({ picked: 'default', top: true });
  });
});
