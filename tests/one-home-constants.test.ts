// 1 home per constant: each value below has 1 definition and the other files import it. This reads
// the files that could repeat the literal and fails when a copy comes back. The values themselves
// are pinned by their own tests (cost-controls, the hybrid index tests).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { synthRetrieval } from './support/synth.js';
import { ALLOWED_PROJECTS_FILE, ALLOWED_SPACES_FILE, CONFLUENCE_PREFIX, GITLAB_PREFIX, STATE_ROOT } from '../contracts/runtime-constants.js';
import { INGESTION_ENV } from '../contracts/ingestion-env.js';

const ROOT = join(import.meta.dirname, '..');
const source = (file: string) => readFileSync(join(ROOT, file), 'utf8');

// [file, literal it must not contain]: the literal now lives only in its home file.
const NO_COPY: ReadonlyArray<readonly [string, string]> = [
  // The Spend stop key: home SPEND_STOP_KEY in contracts/runtime-constants.ts
  ['src/implementations/dynamo/dynamo-cost-guard.ts', "SPEND_STOP_KEY = 'spend-stop'"],
  ['infra/lambdas/budget-watcher/index.ts', "'spend-stop'"],
  ['infra/constructs/cost-control-construct.ts', "'spend-stop'"],
  // The source union: home SyncSource in contracts/runtime-constants.ts
  ['infra/constructs/ingestion-function.ts', "'gitlab' | 'confluence'"],
  ['ingestion/core/state.ts', "'gitlab' | 'confluence'"],
  // The log terms of the metric filters and the key prefixes of the source record: home contracts/runtime-constants.ts
  ['infra/constructs/ingestion-function.ts', "'RAG_INGEST_HELD_BACK'"],
  ['infra/constructs/ingestion-function.ts', "'RAG_INGEST_PROJECT_STALE'"],
  ['infra/constructs/observability-construct.ts', "'audit-delivery-failed'"],
  ['src/implementations/serving/lambda-handler.ts', "'audit-delivery-failed'"],
  ['infra/constructs/index-source-construct.ts', '`lock#'],
  ['infra/constructs/cleanup-source-construct.ts', '`lock#'],
  ['infra/constructs/query-api-construct.ts', '`source#'],
  ['src/implementations/dynamo/dynamo-freshness-check.ts', '`source#'],
  // The input message of the input-output guardrail: home contracts/runtime-constants.ts
  ['src/implementations/bedrock/converse-generation.ts', "'This request cannot be processed.'"],
  // The KB text key and the index dimension: home contracts/runtime-constants.ts
  // (NON_FILTERABLE_METADATA_KEYS keeps its literals: it cannot change in place; document-metadata-contract.test.ts
  // checks the synthesized list.)
  ['infra/constructs/s3-vectors-kb-construct.ts', "TEXT_SEARCH_KEY = 'AMAZON_BEDROCK_TEXT'"],
  ['infra/constructs/s3-vectors-kb-construct.ts', '= 1024;'],
  ['src/implementations/s3vectors/hybrid-retrieval.ts', "TEXT_KEY = 'AMAZON_BEDROCK_TEXT'"],
  ['src/implementations/s3vectors/hybrid-retrieval.ts', 'EMBEDDING_DIMENSIONS = 1024;'],
  // The Rerank Region: home RERANK_REGION in contracts/runtime-constants.ts
  ['infra/deployment-config.ts', "'eu-central-1'"],
  ['src/implementations/bedrock/client.ts', "'eu-central-1'"],
  // The header names: home contracts/http-headers.ts (the Backstage plugin, its own workspace, repeats them)
  ['infra/constructs/query-api-construct.ts', "'x-rag-session-id'"],
  ['src/implementations/serving/lambda-handler.ts', "'x-rag-session-id'"],
  ['src/implementations/serving/lambda-handler.ts', "'x-rag-user'"],
  ['src/implementations/serving/lambda-handler.ts', "'x-rag-shared-secret'"],
  // The corpus layout and the allowlist file names: home contracts/runtime-constants.ts. Infra writes the IAM
  // patterns and the bundle; ingestion writes the keys and reads the files.
  ['infra/config.ts', "'gitlab/'"],
  ['infra/config.ts', "'confluence/'"],
  ['infra/constructs/source-import-construct.ts', 'ingestion-state/'],
  ['infra/constructs/source-import-construct.ts', '.json'],
  ['infra/constructs/cleanup-source-construct.ts', 'ingestion-state/'],
  ['infra/constructs/cleanup-source-construct.ts', '.json'],
  ['ingestion/core/state.ts', "'ingestion-state/'"],
  ['ingestion/aws/state-store.ts', "'ingestion-state/'"],
  ['ingestion/handlers/config.ts', '.json'],
  // The result count default: home QUERY_SETTINGS in contracts/query-settings.ts
  ['src/implementations/bedrock/converse-generation.ts', '= 12;'],
];

describe('1 home per constant', () => {
  it.each(NO_COPY)('%s does not repeat %s', (file, literal) => {
    expect(source(file)).not.toContain(literal);
  });

  // The ingestion Lambda env var names: home contracts/ingestion-env.ts. Constructs write them, handlers read
  // them. A bare name or a dotted read such as `process.env.NAME` is a copy; only `INGESTION_ENV.NAME` is the import.
  const ENV_FILES = [
    'infra/constructs/source-import-construct.ts', 'infra/constructs/cleanup-source-construct.ts',
    'infra/constructs/index-source-construct.ts', 'infra/ingestion-stack.ts',
    'ingestion/handlers/cleanup-removed-content.ts', 'ingestion/handlers/accept-index-request.ts',
    'ingestion/handlers/finalise-index.ts', 'ingestion/handlers/index-consumer.ts',
    'ingestion/handlers/run-import.ts', 'ingestion/handlers/config.ts',
  ];
  it.each(ENV_FILES)('%s repeats no ingestion env var name', (file) => {
    const copies = Object.values(INGESTION_ENV).filter((name) => new RegExp(`(?<!INGESTION_ENV\\.)(?<!\\w)${name}(?!\\w)`).test(source(file)));
    expect(copies).toEqual([]);
  });

  it('pins the deployed corpus layout, allowlist file names and env var names', () => {
    expect([GITLAB_PREFIX, CONFLUENCE_PREFIX, STATE_ROOT]).toEqual(['gitlab/', 'confluence/', 'ingestion-state/']);
    expect([ALLOWED_PROJECTS_FILE, ALLOWED_SPACES_FILE]).toEqual(['allowed-projects.json', 'allowed-spaces.json']);
    expect(Object.entries(INGESTION_ENV).filter(([key, value]) => key !== value)).toEqual([]);
  });

  it('compose.ts builds 1 Bedrock runtime client and reads the shared retrieval settings once', () => {
    const compose = source('src/compose.ts');
    expect(compose.match(/makeBedrockRuntimeClient\(\)/g)).toHaveLength(1);
    expect(compose.match(/settings\.suppressDeprecated/g)).toHaveLength(1);
    expect(compose.match(/settings\.numberOfResults/g)).toHaveLength(1);
  });

  // With a reranker, retrieval fetches the candidates and Rerank keeps passagesToModel; without one, numberOfResults.
  it('compose.ts sizes retrieval by the reranker setting and passes passagesToModel to the generation', () => {
    const compose = source('src/compose.ts');
    expect(compose).toMatch(/rerankerModelArn\s*\?\s*settings\.rerankCandidates\s*:\s*settings\.numberOfResults/);
    expect(compose.match(/settings\.passagesToModel/g)).toHaveLength(1);
  });

  it('the Budget watcher gets no SPEND_STOP_KEY env var: it imports the key', () => {
    const t = synthRetrieval({ gitlabProjects: 'team/repo-a', opsAlertEmail: 'ops@example.test' });
    const watcher = Object.entries(t.findResources('AWS::Lambda::Function')).filter(([id]) => id.includes('BudgetWatcher'));
    expect(watcher).toHaveLength(1);
    const env = (watcher[0]![1] as { Properties: { Environment: { Variables: Record<string, unknown> } } }).Properties.Environment.Variables;
    expect(env.SPEND_STOP_KEY).toBeUndefined();
    expect(env.PARTITION_KEY_NAME).toBeUndefined();
  });
});
