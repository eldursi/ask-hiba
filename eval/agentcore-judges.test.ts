// The AgentCore built-in judges and their span input. A fake client, zero AWS.
// `Evaluate` takes 1 evaluator per call and the evaluator id, never an ARN
// (https://docs.aws.amazon.com/bedrock-agentcore/latest/APIReference/API_Evaluate.html).
import { EvaluateCommand } from '@aws-sdk/client-bedrock-agentcore';
import { describe, expect, it } from 'vitest';
import { agentcoreJudge, agentcoreSpans, JudgeError, referenceAnswer, SCOPE_NAME } from './agentcore-judges.js';

const CASE = {
  id: 'f1',
  category: 'factual',
  query: 'how long are application logs retained?',
  expectSource: 'security/data-classification.md',
  expectAnswerContains: '90 days',
};
const OBS = {
  id: 'f1',
  httpStatus: 200,
  traceId: 't-1',
  refused: false,
  answer: 'Application logs are retained for 90 days.',
  citations: [{ sourceUri: 's3://corpus/gitlab/meridian/handbook/security/data-classification.md', snippet: 'Application logs: 90 days.' }],
};

type Span = Record<string, any>;
const role = (spans: Span[], name: string): Span => spans.find((s) => s.attributes['gen_ai.operation.name'] === name)!;

describe('referenceAnswer', () => {
  it('uses the expected fragment', () => {
    expect(referenceAnswer(CASE)).toContain('90 days');
  });
  it('a case without an expectation has none', () => {
    const noExpectation = { id: 'e1', query: 'q', expectSource: 'x.md' };
    expect(referenceAnswer(noExpectation)).toBeNull();
  });
});

describe('agentcoreSpans', () => {
  const spans = agentcoreSpans(CASE, OBS, { sessionId: 'eval-f1-0001', startNs: 1_000_000_000 }) as Span[];

  it('3 spans in 1 trace and 1 session', () => {
    expect(spans).toHaveLength(3);
    expect(new Set(spans.map((s) => s.traceId)).size).toBe(1);
    expect(new Set(spans.map((s) => s.attributes['session.id']))).toEqual(new Set(['eval-f1-0001']));
  });
  it('every span uses the generic scope and names its role', () => {
    expect(SCOPE_NAME.startsWith('opentelemetry.instrumentation.')).toBe(true);
    expect(spans.map((s) => s.attributes['gen_ai.operation.name']).sort()).toEqual(['chat', 'execute_tool', 'invoke_agent']);
    for (const s of spans) expect(s.scope.name).toBe(SCOPE_NAME);
  });
  it('the agent span holds question and answer', () => {
    const agent = role(spans, 'invoke_agent');
    expect(agent.attributes['gen_ai.task.input']).toBe(CASE.query);
    expect(agent.attributes['gen_ai.task.output']).toBe(OBS.answer);
    expect(agent).not.toHaveProperty('parentSpanId');
  });
  it('an answer without snippets gets no passages', () => {
    const s = agentcoreSpans(CASE, { ...OBS, citations: [{ sourceUri: 's3://corpus/x.md' }] }, { sessionId: 'eval-f1-0002', startNs: 1_000_000_000 }) as Span[];
    expect(role(s, 'execute_tool').attributes['gen_ai.tool.call.result']).toBe('No passages found.');
  });
  it('the passages reach the judge as a tool result', () => {
    const tool = role(spans, 'execute_tool');
    expect(tool.attributes['gen_ai.tool.call.result']).toContain('Application logs: 90 days.');
    expect(tool.parentSpanId).toBe(role(spans, 'invoke_agent').spanId);
  });
  it('times nest inside the agent span', () => {
    const agent = role(spans, 'invoke_agent');
    for (const s of spans) {
      expect(s.startTimeUnixNano).toBeGreaterThanOrEqual(agent.startTimeUnixNano);
      expect(s.endTimeUnixNano).toBeLessThanOrEqual(agent.endTimeUnixNano);
    }
  });
});

const DEFAULT: Record<string, [number, string]> = {
  'Builtin.Faithfulness': [1, 'Completely Yes'],
  'Builtin.Correctness': [1, 'Correct'],
  'Builtin.ResponseRelevance': [0.5, 'Partially'],
  'Builtin.Refusal': [0, 'No'],
};

type Input = { evaluatorId: string; evaluationInput: { sessionSpans: Span[] }; evaluationReferenceInputs?: Span[] };

function fakeClient(opts: { scores?: Record<string, [number, string]>; error?: Error; errors?: Record<string, object>; empty?: boolean } = {}) {
  const scores = { ...DEFAULT, ...opts.scores };
  const calls: Input[] = [];
  const client = {
    async send(command: EvaluateCommand) {
      const input = command.input as unknown as Input;
      calls.push(input);
      if (opts.error) throw opts.error;
      if (opts.empty) return { evaluationResults: [] };
      const evaluator = input.evaluatorId;
      if (opts.errors?.[evaluator]) return { evaluationResults: [{ evaluatorId: evaluator, ...opts.errors[evaluator] }] };
      const [value, label] = scores[evaluator]!;
      return { evaluationResults: [{ evaluatorId: evaluator, value, label, explanation: `${evaluator} explained` }] };
    },
  };
  return { client, calls };
}

describe('agentcoreJudge', () => {
  it('calls the 4 built-in judges 1 per call by id', async () => {
    const { client, calls } = fakeClient();
    await agentcoreJudge(client)(CASE, OBS);
    expect(calls.map((c) => c.evaluatorId)).toEqual([
      'Builtin.Faithfulness',
      'Builtin.Correctness',
      'Builtin.ResponseRelevance',
      'Builtin.Refusal',
    ]);
    for (const c of calls) {
      expect(c.evaluatorId.startsWith('arn:')).toBe(false);
      expect(c.evaluationInput.sessionSpans).toHaveLength(3);
    }
  });
  it('returns the scores, labels and the faithfulness reason', async () => {
    const { client } = fakeClient({ scores: { 'Builtin.Faithfulness': [0.75, 'Generally Yes'], 'Builtin.Refusal': [1, 'Yes'] } });
    expect(await agentcoreJudge(client)(CASE, OBS)).toEqual({
      faithfulness: 0.75,
      correctness: 1,
      relevance: 0.5,
      refusal: 'Yes',
      reason: 'Builtin.Faithfulness explained',
    });
  });
  it('correctness gets the expected answer with the spans session and trace ids', async () => {
    const { client, calls } = fakeClient();
    await agentcoreJudge(client)(CASE, OBS);
    const c = calls.find((x) => x.evaluatorId === 'Builtin.Correctness')!;
    const first = c.evaluationInput.sessionSpans[0]!;
    expect(c.evaluationReferenceInputs).toHaveLength(1);
    const ref = c.evaluationReferenceInputs![0]!;
    expect(ref.context.spanContext).toEqual({ sessionId: first.attributes['session.id'], traceId: first.traceId });
    expect(ref.expectedResponse.text).toBe('The answer states: 90 days.');
  });
  it('the other judges get no reference input', async () => {
    const { client, calls } = fakeClient();
    await agentcoreJudge(client)(CASE, OBS);
    for (const c of calls) if (c.evaluatorId !== 'Builtin.Correctness') expect(c).not.toHaveProperty('evaluationReferenceInputs');
  });
  it('a case without an expected answer skips correctness', async () => {
    const { client, calls } = fakeClient();
    const { expectAnswerContains: _drop, ...noExpect } = CASE;
    const score = await agentcoreJudge(client)(noExpect, OBS);
    expect(calls.map((c) => c.evaluatorId)).not.toContain('Builtin.Correctness');
    expect(score.correctness).toBeNull();
  });
  it('every call uses one session, and a new session per case', async () => {
    const { client, calls } = fakeClient();
    const judge = agentcoreJudge(client);
    await judge(CASE, OBS);
    await judge(CASE, OBS);
    const sessions = calls.map((c) => c.evaluationInput.sessionSpans[0]!.attributes['session.id'] as string);
    expect(new Set(sessions.slice(0, 4)).size).toBe(1);
    expect(new Set(sessions.slice(4)).size).toBe(1);
    expect(sessions[0]).not.toBe(sessions[4]);
  });
  it('sends an EvaluateCommand', async () => {
    let seen: unknown;
    await agentcoreJudge({
      async send(c) {
        seen ??= c;
        return { evaluationResults: [{ value: 1, label: 'x' }] };
      },
    })(CASE, OBS);
    expect(seen).toBeInstanceOf(EvaluateCommand);
  });
  it('a client error is a judge error', async () => {
    await expect(agentcoreJudge(fakeClient({ error: new Error('AccessDenied') }).client)(CASE, OBS)).rejects.toBeInstanceOf(JudgeError);
  });
  it('a result without a value is a judge error, never a zero', async () => {
    const { client } = fakeClient({ errors: { 'Builtin.Faithfulness': { errorMessage: 'model throttled' } } });
    await expect(agentcoreJudge(client)(CASE, OBS)).rejects.toThrow(/Builtin\.Faithfulness/);
  });
  it('an empty result list is a judge error', async () => {
    await expect(agentcoreJudge(fakeClient({ empty: true }).client)(CASE, OBS)).rejects.toBeInstanceOf(JudgeError);
  });
});
