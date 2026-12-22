// Answer-quality judge: the AgentCore Evaluations built-in judges.
//
// For each answered case, `Evaluate` runs 4 built-in judges, 1 per call, on the 3 spans that `agentcoreSpans`
// builds from the question, the cited passages and the answer:
// - `Builtin.Faithfulness` decides the case: a score of FAITHFULNESS_FAILS_AT (0.75) or lower fails it.
// - `Builtin.Correctness` (with the expected answer as a reference input) and `Builtin.ResponseRelevance` are
//   reported per case and as per-category means. They count against a pass mark only where `pass_marks.json` has a `judge` pass mark.
// - `Builtin.Refusal` is reported only. It labels answered cases only, because `scoreRun` sends no refusal case to
//   the judges. The exact `refused` check in `scoring.ts` decides Refusal correctness.
//
// `Evaluate` takes the evaluator id, never an ARN, and 1 evaluator per call:
// https://docs.aws.amazon.com/bedrock-agentcore/latest/APIReference/API_Evaluate.html
// The pipeline is not an agent, so the spans are hand-built: scope and attributes follow "Generic framework support":
// https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/supported-frameworks-generic.html
// The client is injected, so the tests use a fake and no AWS. A verdict the service did not give is a `JudgeError`,
// never a 0: a 0 would record "unfaithful" for an answer nobody judged.
import { createHash, randomUUID } from 'node:crypto';
import { BedrockAgentCoreClient, EvaluateCommand } from '@aws-sdk/client-bedrock-agentcore';

export const SCOPE_NAME = 'opentelemetry.instrumentation.rag_system';
const TOOL_NAME = 'search_documentation';

const FAITHFULNESS = 'Builtin.Faithfulness';
const CORRECTNESS = 'Builtin.Correctness';
const RELEVANCE = 'Builtin.ResponseRelevance';
const REFUSAL = 'Builtin.Refusal';

/** The fields of an evaluation set case that the judges read. */
interface JudgeCase {
  readonly id: string;
  readonly query?: string;
  readonly expectAnswerContains?: string;
}

/** The fields of a case's entry in the observations file that the judges read. */
interface JudgeObservation {
  readonly answer?: string;
  readonly citations?: readonly { readonly sourceUri?: string | null; readonly snippet?: string }[];
}

export interface JudgeScore {
  readonly faithfulness: number;
  /** null when the case states no expected answer */
  readonly correctness: number | null;
  readonly relevance: number | null;
  /** the Refusal label, for information only */
  readonly refusal: string | null;
}

export type Judge = (testCase: JudgeCase, observation: JudgeObservation) => Promise<JudgeScore>;

/** The part of `BedrockAgentCoreClient` the judge uses. */
interface EvaluateClient {
  send(command: EvaluateCommand): Promise<{ evaluationResults?: readonly EvaluationResult[] }>;
}

interface EvaluationResult {
  readonly evaluatorId?: string;
  readonly value?: number;
  readonly label?: string;
  readonly explanation?: string;
  readonly errorMessage?: string;
}

/** The judge gave no usable verdict. */
export class JudgeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'JudgeError';
  }
}

/** The expected answer of an evaluation set case, or null when the case states none. */
export const referenceAnswer = (testCase: JudgeCase): string | null => {
  const fragment = testCase.expectAnswerContains;
  return fragment ? `The answer states: ${fragment}.` : null;
};

const hexId = (seed: string, length: number): string =>
  createHash('sha256').update(seed).digest('hex').slice(0, length);

type SpanDocument = Record<string, unknown>;

/** 3 spans in 1 trace: agent turn, search (tool call) and model call. */
export const agentcoreSpans = (
  testCase: JudgeCase,
  observation: JudgeObservation,
  options: { sessionId: string; startNs: number },
): SpanDocument[] => {
  const { sessionId, startNs } = options;
  const traceId = hexId(`${sessionId}/${testCase.id}`, 32);
  const [agentId, toolId, chatId] = ['agent', 'tool', 'chat'].map((n) => hexId(`${traceId}/${n}`, 16)) as [
    string,
    string,
    string,
  ];
  const question = testCase.query ?? '';
  const answer = observation.answer ?? '';
  const passages =
    (observation.citations ?? [])
      .filter((c) => c.snippet)
      .map((c, i) => `[${i + 1}] ${c.snippet}`)
      .join('\n\n') || 'No passages found.';

  const span = (
    spanId: string,
    name: string,
    start: number,
    end: number,
    attributes: SpanDocument,
    parent?: string,
  ): SpanDocument => ({
    traceId,
    spanId,
    name,
    kind: 'INTERNAL',
    startTimeUnixNano: start,
    endTimeUnixNano: end,
    scope: { name: SCOPE_NAME, version: '1' },
    resource: { attributes: { 'service.name': 'rag-system' } },
    attributes: { 'session.id': sessionId, ...attributes },
    status: { code: 'OK' },
    ...(parent ? { parentSpanId: parent } : {}),
  });

  const second = 1_000_000_000;
  return [
    span(agentId, 'invoke_agent rag-system', startNs, startNs + 6 * second, {
      'gen_ai.operation.name': 'invoke_agent',
      'gen_ai.task.input': question,
      'gen_ai.task.output': answer,
    }),
    span(
      toolId,
      `execute_tool ${TOOL_NAME}`,
      startNs + second / 10,
      startNs + second,
      {
        'gen_ai.operation.name': 'execute_tool',
        'gen_ai.tool.name': TOOL_NAME,
        'gen_ai.tool.call.arguments': JSON.stringify({ query: question }),
        'gen_ai.tool.call.result': passages,
      },
      agentId,
    ),
    span(
      chatId,
      'chat',
      startNs + second,
      startNs + 5 * second,
      {
        'gen_ai.operation.name': 'chat',
        'gen_ai.input.messages': JSON.stringify([
          { role: 'user', content: `Question: ${question}\n\nPassages:\n${passages}` },
        ]),
        'gen_ai.output.messages': JSON.stringify([{ role: 'assistant', content: answer }]),
      },
      agentId,
    ),
  ];
};

const evaluate = async (
  client: EvaluateClient,
  evaluatorId: string,
  spans: SpanDocument[],
  reference?: SpanDocument,
): Promise<EvaluationResult & { value: number }> => {
  let results: readonly EvaluationResult[];
  try {
    const response = await client.send(
      new EvaluateCommand({
        evaluatorId,
        evaluationInput: { sessionSpans: spans as never },
        ...(reference ? { evaluationReferenceInputs: [reference as never] } : {}),
      }),
    );
    results = response.evaluationResults ?? [];
  } catch (e) {
    // any client failure is "no verdict", never a score
    throw new JudgeError(`${evaluatorId}: ${e instanceof Error ? e.message : String(e)}`);
  }
  const result = results[0] ?? {};
  if (typeof result.value !== 'number') {
    throw new JudgeError(`${evaluatorId}: no score (${result.errorMessage || 'empty result'})`);
  }
  return result as EvaluationResult & { value: number };
};

/** A judge over a `BedrockAgentCoreClient` (or a fake with the same `send` method). */
export const agentcoreJudge = (client: EvaluateClient): Judge => {
  return async (testCase, observation) => {
    const sessionId = `eval-${testCase.id}-${randomUUID().replaceAll('-', '')}`; // 33+ characters, like an AgentCore session id
    const spans = agentcoreSpans(testCase, observation, { sessionId, startNs: Date.now() * 1_000_000 });
    const faithfulness = await evaluate(client, FAITHFULNESS, spans);
    let correctness: number | null = null;
    const expected = referenceAnswer(testCase);
    if (expected) {
      const reference = {
        context: { spanContext: { sessionId, traceId: spans[0]!.traceId } },
        expectedResponse: { text: expected },
      };
      correctness = (await evaluate(client, CORRECTNESS, spans, reference)).value;
    }
    const relevance = await evaluate(client, RELEVANCE, spans);
    const refusal = await evaluate(client, REFUSAL, spans);
    return {
      faithfulness: faithfulness.value,
      correctness,
      relevance: relevance.value,
      refusal: refusal.label ?? null,
    };
  };
};

/** The real judge. */
export const bedrockAgentcoreJudge = (region = 'eu-west-1'): Judge => {
  return agentcoreJudge(new BedrockAgentCoreClient({ region }) as unknown as EvaluateClient);
};
