// Values the query Lambda code and the infra both need: storage keys and runtime facts. Each has
// 1 home here, so synth never loads Lambda code (tests/architecture/no-aws-in-core.architecture.test.ts)
// and a copy cannot drift (tests/one-home-constants.test.ts). Pure: no AWS SDK, no CDK.
import sourceRecord from './source-record.contract.json' with { type: 'json' };

// The Rerank Region: the one exception to eu-west-1. Bedrock Rerank exists in the EU only in
// eu-central-1 (https://docs.aws.amazon.com/bedrock/latest/userguide/rerank-supported.html).
// The Rerank client calls it; infra/deployment-config.ts refuses a reranker ARN in another Region.
export const RERANK_REGION = 'eu-central-1';

// Control-table and cost-table keys.
// The Spend stop item: the Budget watcher writes it, DynamoCostGuard reads it.
export const SPEND_STOP_KEY = 'spend-stop';
// The question-count items: DynamoCostGuard writes `count#<period>`, and the query role may update only keys with this prefix.
export const COUNT_PK_PREFIX = 'count#';

// The Bedrock ingestion job statuses that end a job. IndexSource and the inspection read the same list.
export const ENDED_JOB_STATUSES = ['COMPLETE', 'FAILED', 'STOPPED'] as const;

// The vector index. CANNOT CHANGE IN PLACE: the dimension is fixed at index creation.
// The embedding dimension: Titan Text Embeddings V2's default output, used by the index and the
// hybrid retrieval's query embedding.
export const EMBEDDING_DIMENSIONS = 1024;
// The Knowledge Base's chunk-text metadata key, made full-text searchable for hybrid search.
export const TEXT_KEY = 'AMAZON_BEDROCK_TEXT';

// The corpus bucket layout. Ingestion writes the keys (ingestion/core/state.ts), infra scopes the IAM
// policies and the Knowledge Base data sources to them (infra/config.ts and the source constructs).
export const GITLAB_PREFIX = 'gitlab/';
export const CONFLUENCE_PREFIX = 'confluence/';
// The sync state files: <STATE_ROOT><source>/<scope>.json. Outside every indexed prefix.
export const STATE_ROOT = 'ingestion-state/';

// The allowlist files written into each import and cleanup bundle at synth time (infra) and read at cold
// start (ingestion/handlers/importer-config.ts).
const ALLOWED_PROJECTS_FILE = 'allowed-projects.json';
const ALLOWED_SPACES_FILE = 'allowed-spaces.json';

// The sources the ingestion imports. Infra, the cleanup handler and the ingestion core share this list.
export const SYNC_SOURCES = ['gitlab', 'confluence'] as const;
export type SyncSource = (typeof SYNC_SOURCES)[number];
// The corpus prefix and the allowlist file of each source.
export const SOURCE_PREFIXES: Readonly<Record<SyncSource, string>> = {
  gitlab: GITLAB_PREFIX,
  confluence: CONFLUENCE_PREFIX,
};
export const ALLOWLIST_FILES: Readonly<Record<SyncSource, string>> = {
  gitlab: ALLOWED_PROJECTS_FILE,
  confluence: ALLOWED_SPACES_FILE,
};

// The control-table key prefixes of the source record: `lock#<source>` and `source#<source>`
// (contracts/source-record.contract.json). Ingestion writes them, infra scopes the IAM policies and
// the state machine keys to them, and the freshness check reads them.
export const LOCK_PK_PREFIX: string = sourceRecord.lock.pkPrefix;
export const LAST_COMPLETE_SYNC_PK_PREFIX: string = sourceRecord.lastCompleteSync.pkPrefix;

// The log terms that metric filters count. The code writes each term at the start of a log line (ingestion)
// or as the `event` field of a JSON line (the query Lambda); the alarms in infra filter on it.
// A document was skipped (not UTF-8, or metadata over the budget, or malformed).
export const HELD_BACK_LOG_TERM = 'ASK_HIBA_INGEST_HELD_BACK';
// A GitLab project or Confluence space could not be listed after retries; its documents are kept.
export const PROJECT_STALE_LOG_TERM = 'ASK_HIBA_INGEST_PROJECT_STALE';
// 1 line per importer call (the scope worker). Log only: no alarm and no metric filter.
export const SCOPE_DONE_LOG_TERM = 'ASK_HIBA_INGEST_SCOPE_DONE';
// An audit write failed at the query edge.
export const AUDIT_DELIVERY_FAILED = 'audit-delivery-failed';

// The importer call stops at the next batch boundary once this much of its Lambda time is left, and a batch is
// this many documents. Infra derives the Duration alarm and the longest healthy step from them.
export const TIME_MARGIN_MS = 120_000;
export const BATCH_SIZE = 25;

// The error name the acceptance and finalisation Lambdas throw for a transient AWS failure. The handlers
// wrap with it and the Step Functions retry list matches it.
export const TRANSIENT_ERROR_NAME = 'TransientAwsError';

// The input message of the input-output guardrail. The Converse client reads it as the signal that the guardrail
// blocked the question when the trace is missing, and the guardrail resource sets it.
export const IO_GUARDRAIL_BLOCKED_INPUT_MESSAGE = 'This request cannot be processed.';

// Term the Budget watcher Lambda logs when it ENGAGES the Spend stop, and the term the
// CloudWatch metric filter in CostControlConstruct greps its log group for. Shared here so both
// sides are compile-time coupled - a rename cannot silently unhook the alert from the event.
export const SPEND_STOP_SET_LOG_EVENT = 'ASK_HIBA_SPEND_STOP_SET';

// Logged by the Budget watcher when a delivery is not a recognisable Budgets notification, so the
// Spend stop did not engage and nothing errored. A metric filter in CostControlConstruct alarms on
// it; both sides import this constant.
export const BUDGET_WATCHER_UNRECOGNISED_LOG_EVENT = 'ASK_HIBA_BUDGET_WATCHER_UNRECOGNISED';
