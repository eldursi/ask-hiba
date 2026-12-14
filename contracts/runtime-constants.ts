// Values the query Lambda code and the infra both need: storage keys and runtime facts. Each has
// 1 home here, so synth never loads Lambda code (tests/architecture/no-aws-in-core.architecture.test.ts)
// and a copy cannot drift (tests/one-home-constants.test.ts). Pure: no AWS SDK, no CDK.

// The Rerank Region: the one exception to eu-west-1. Bedrock Rerank exists in the EU only in
// eu-central-1 (https://docs.aws.amazon.com/bedrock/latest/userguide/rerank-supported.html).
// The Rerank client calls it; infra/deployment-config.ts refuses a reranker ARN in another Region.
export const RERANK_REGION = 'eu-central-1';

// Control-table and cost-table keys.
// The Spend stop item: the Budget watcher writes it, DynamoCostGuard reads it.
export const SPEND_STOP_KEY = 'spend-stop';
// The Content pause item: scripts/content-pause.ts writes it, DynamoFreshnessCheck reads it.
export const CONTENT_PAUSE_KEY = 'content-pause';

// The vector index. CANNOT CHANGE IN PLACE: the dimension is fixed at index creation.
// The embedding dimension: Titan Text Embeddings V2's default output, used by the index and the
// hybrid retrieval's query embedding.
export const EMBEDDING_DIMENSIONS = 1024;
// The KB's chunk-text metadata key, made full-text searchable for hybrid search.
export const TEXT_KEY = 'AMAZON_BEDROCK_TEXT';

// The corpus bucket layout. Ingestion writes the keys (ingestion/core/state.ts), infra scopes the IAM
// policies and the KB data sources to them (infra/config.ts and the source constructs).
export const GITLAB_PREFIX = 'gitlab/';
export const CONFLUENCE_PREFIX = 'confluence/';
// The sync state files: <STATE_ROOT><source>/<scope>.json. Outside every indexed prefix.
export const STATE_ROOT = 'ingestion-state/';

// The allowlist files written into each import and cleanup bundle at synth time (infra) and read at cold
// start (ingestion/handlers/config.ts).
export const ALLOWED_PROJECTS_FILE = 'allowed-projects.json';
export const ALLOWED_SPACES_FILE = 'allowed-spaces.json';
