// How createProductionApp sizes retrieval and generation from the settings, seen through the calls the
// wired app sends: QueryVectors `topK`, Rerank `numberOfResults`. The 3 client factories are replaced
// by 1 recording fake that answers by command type; no AWS call is made.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { RerankCommand } from '@aws-sdk/client-bedrock-agent-runtime';
import { ConverseCommand, InvokeModelCommand } from '@aws-sdk/client-bedrock-runtime';
import { QueryVectorsCommand } from '@aws-sdk/client-s3vectors';
import { EMBEDDING_DIMENSIONS } from '../contracts/runtime-constants.js';

const sent = vi.hoisted(() => ({ commands: [] as unknown[] }));

vi.mock('./implementations/bedrock/client.js', () => ({
  makeBedrockRuntimeClient: () => recordingClient,
  makeBedrockRerankClient: () => recordingClient,
}));
vi.mock('./implementations/s3vectors/client.js', () => ({ makeS3VectorsClient: () => recordingClient }));

const VECTORS = Array.from({ length: 5 }, (_, i) => ({
  metadata: { AMAZON_BEDROCK_TEXT: `Passage ${i}`, url: `https://docs.example.test/${i}`, title: `Page ${i}` },
  scores: { fused: 1 - i / 10 },
}));

const recordingClient = {
  async send(command: unknown): Promise<unknown> {
    sent.commands.push(command);
    if (command instanceof InvokeModelCommand)
      return { body: new TextEncoder().encode(JSON.stringify({ embedding: new Array(EMBEDDING_DIMENSIONS).fill(0) })) };
    if (command instanceof QueryVectorsCommand) return { vectors: VECTORS };
    if (command instanceof RerankCommand) {
      // Like Rerank: the best `numberOfResults` of the sources.
      const keep = command.input.rerankingConfiguration?.bedrockRerankingConfiguration?.numberOfResults ?? 0;
      return { results: VECTORS.slice(0, keep).map((_, index) => ({ index, relevanceScore: 1 - index / 10 })) };
    }
    return { output: { message: { role: 'assistant', content: [{ text: 'Passage 0. [1]' }] } } };
  },
};

// The env of compose.test.ts, reduced to what building the generation needs.
const ENV = {
  SYSTEM_STATE_TABLE_NAME: 'system-state',
  FEEDBACK_TABLE_NAME: 'feedback',
  CONVERSATION_TABLE_NAME: 'conversations',
  INDEX_WARN_AFTER_HOURS: '48',
  DAILY_CAP: '40',
  CONVERSATION_WINDOW_TURNS: '6',
  GUARDRAIL_ID: 'gr-1',
  GUARDRAIL_VERSION: 'DRAFT',
  IO_GUARDRAIL_ID: 'gr-io',
  IO_GUARDRAIL_VERSION: '1',
  AUDIT_LOG_GROUP: '/ask-hiba/audit',
  AUDIT_LOG_STREAM: 'stream-1',
  MODEL_ARN: 'arn:aws:bedrock:eu-west-1:000000000000:inference-profile/eu.x',
  VECTOR_INDEX_ARN: 'arn:aws:s3vectors:eu-west-1:111122223333:bucket/b/index/i',
  EMBEDDING_MODEL_ARN: 'arn:aws:bedrock:eu-west-1::foundation-model/amazon.titan-embed-text-v2:0',
  NUMBER_OF_RESULTS: '4',
  RERANK_CANDIDATES: '9',
  PASSAGES_TO_MODEL: '3',
} as NodeJS.ProcessEnv;
const RERANKER = 'arn:aws:bedrock:eu-central-1::foundation-model/r';

const askGeneration = async (env: NodeJS.ProcessEnv) => {
  const { createProductionApp } = await import('./compose.js');
  const generation = (
    createProductionApp(env).answerPath as unknown as {
      deps: { generation: { generate(q: { text: string }, h: readonly unknown[]): Promise<unknown> } };
    }
  ).deps.generation;
  await generation.generate({ text: 'How long are logs retained?' }, []);
  const of = <T>(type: new (...args: never[]) => T): T[] => sent.commands.filter((c): c is T => c instanceof type);
  return { queries: of(QueryVectorsCommand), reranks: of(RerankCommand), converses: of(ConverseCommand) };
};

describe('retrieval and generation sizes in the wired app', () => {
  beforeEach(() => {
    sent.commands.length = 0;
  });

  it('with a reranker: retrieves rerankCandidates, Rerank keeps passagesToModel, and only those reach the model', async () => {
    const { queries, reranks, converses } = await askGeneration({ ...ENV, RERANKER_MODEL_ARN: RERANKER });
    expect(queries[0]!.input.topK).toBe(9);
    const rerank = reranks[0]!.input.rerankingConfiguration?.bedrockRerankingConfiguration;
    expect(rerank?.numberOfResults).toBe(3);
    const prompt = converses[0]!.input.messages![0]!.content![0]!.text!;
    expect(prompt).toContain('[3] Page 2');
    expect(prompt).not.toContain('[4] ');
  });

  it('without a reranker: retrieves numberOfResults and sends no Rerank call', async () => {
    const { queries, reranks, converses } = await askGeneration(ENV);
    expect(queries[0]!.input.topK).toBe(4);
    expect(reranks).toHaveLength(0);
    expect(converses).toHaveLength(1);
  });
});
