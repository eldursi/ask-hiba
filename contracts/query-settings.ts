// The query settings: every setting of the query Lambda and its API, 1 row each.
// 3 readers share the rows, so a setting has 1 name, 1 parser, 1 default and 1 range:
// - `parseQueryContext` (synth, infra/retrieval-stack.ts) reads the CDK context;
// - `toQueryLambdaEnv` (synth, infra/constructs/query-api-construct.ts) writes the Lambda environment;
// - `readQuerySettings` (cold start, src/compose.ts) reads that environment back.
// A bad value fails synth and cold start with the same message. Pure: no AWS SDK, no CDK.
//
// A row:
// - `env`: the Lambda environment variable (absent: a synth-only setting of the query API);
// - `context`: the CDK context key an operator sets (absent: the stacks set it, a resource);
// - `presence`: `required` fails synth and cold start without it; `required-at-cold-start` may be absent
//   at synth (the dev default sets no model), but the Lambda cannot start without it; `optional` may be absent;
// - `default`: the value at synth when the context key is unset (it is then written to the env);
// - `coldStartDefault`: the value at cold start when the variable is absent or empty;
// - `omitDefault`: the env leaves the variable out when the value equals `default`;
// - `readBy`: the code that consumes the value.
// Adding a setting: add a row here, then use its value (infra/AGENTS.md, "New env variable").

export interface Codec<T> {
  // `raw` is set: undefined, null and '' are "unset" and never reach `parse`.
  parse(raw: unknown, name: string): T;
  encode(value: T): string;
}

const numberOf = (raw: unknown): number => (typeof raw === 'number' ? raw : Number(String(raw).trim()));

// An integer in [min, max].
export function int(min: number, max?: number): Codec<number> {
  return {
    parse(raw, name) {
      const n = numberOf(raw);
      if (!Number.isInteger(n) || n < min || (max !== undefined && n > max)) {
        const range = max !== undefined ? `an integer from ${min} to ${max}` : min === 1 ? 'a positive integer' : `an integer of at least ${min}`;
        throw new Error(`${name} must be ${range} (got ${JSON.stringify(raw)})`);
      }
      return n;
    },
    encode: String,
  };
}

// A number in [0, 1]: a generation temperature.
export const zeroToOne: Codec<number> = {
  parse(raw, name) {
    const n = numberOf(raw);
    if (!Number.isFinite(n) || n < 0 || n > 1) throw new Error(`${name} must be a number from 0 to 1 inclusive (got ${JSON.stringify(raw)})`);
    return n;
  },
  encode: String,
};

// A number in (0, 1]. Zero is refused: contextual grounding blocks content scoring below the
// threshold, so 0 blocks nothing while the guardrail still reports BLOCK and enabled. Any floor above
// 0 is a policy choice for the grounding gate, not for this codec.
export const unit: Codec<number> = {
  parse(raw, name) {
    const n = numberOf(raw);
    if (!Number.isFinite(n) || n <= 0 || n > 1) {
      throw new Error(`${name} must be a number in (0, 1] - 0 disables grounding while looking enabled (got ${JSON.stringify(raw)})`);
    }
    return n;
  },
  encode: String,
};

// Explicit boolean spellings only, so a typo cannot flip a setting.
export const bool: Codec<boolean> = {
  parse(raw, name) {
    if (raw === true || String(raw).trim().toLowerCase() === 'true') return true;
    if (raw === false || String(raw).trim().toLowerCase() === 'false') return false;
    throw new Error(`${name} must be true or false (got ${JSON.stringify(raw)})`);
  },
  encode: String,
};

export const onOff: Codec<boolean> = {
  parse(raw, name) {
    if (raw === 'on') return true;
    if (raw === 'off') return false;
    throw new Error(`${name} must be on or off (got ${JSON.stringify(raw)})`);
  },
  encode: (value) => (value ? 'on' : 'off'),
};

export function oneOf<const T extends string>(allowed: readonly T[]): Codec<T> {
  return {
    parse(raw, name) {
      if (typeof raw === 'string' && (allowed as readonly string[]).includes(raw)) return raw as T;
      throw new Error(`${name} ${JSON.stringify(raw)} is not an allowed value (allowed: ${allowed.join(', ')})`);
    },
    encode: (value) => value,
  };
}

// A non-empty string: a name, an id or an ARN. At synth it is often a CDK token, so the format
// is checked where the value is known: `assertEuModelArn` (infra/config.ts) and the production
// config (infra/deployment-config.ts).
export const text: Codec<string> = {
  parse(raw, name) {
    const value = String(raw).trim();
    if (!value) throw new Error(`${name} must be a non-empty string`);
    return value;
  },
  encode: (value) => value,
};

// A comma-separated list (or an array); blanks are dropped.
export const csv: Codec<readonly string[]> = {
  parse: (raw) => (Array.isArray(raw) ? raw : String(raw).split(',')).map((v) => String(v).trim()).filter(Boolean),
  encode: (value) => value.join(','),
};

// Browser origins: each a bare http(s) origin. Paths, credentials and wildcards would make a precise
// CORS and admission policy impossible to reason about.
export const origins: Codec<readonly string[]> = {
  parse: (raw, name) => [...new Set(csv.parse(raw, name).map((entry) => {
    let url: URL;
    try { url = new URL(entry); } catch {
      throw new Error(`${name} entries must be absolute http(s) origins (got ${JSON.stringify(entry)})`);
    }
    if ((url.protocol !== 'http:' && url.protocol !== 'https:') || url.username || url.password ||
      url.pathname !== '/' || url.search || url.hash || entry.includes('*')) {
      throw new Error(`${name} entries must be bare http(s) origins without wildcards (got ${JSON.stringify(entry)})`);
    }
    return url.origin;
  }))],
  encode: csv.encode,
};

// API protection modes. infra/api-protection.ts maps each mode to its resources.
export const API_PROTECTION_MODES = ['none', 'secret-header'] as const;
export type ApiProtectionMode = (typeof API_PROTECTION_MODES)[number];
// Guardrail safeguard tier. `classic` stays the default until the owner calibrates the
// grounding threshold on Standard; `standard` is opt-in through context.
export const GUARDRAIL_TIERS = ['classic', 'standard'] as const;
export type GuardrailTier = (typeof GUARDRAIL_TIERS)[number];

// The org-wide question cap per day when context `dailyCap` is unset; only dev deploys use it
// (production sets dailyCap in deployment/production.json). The cap is a cliff, not a throttle: there
// is no per-caller fairness, so 1 user or 1 loop can spend the whole day for everyone.
export const DEFAULT_DAILY_CAP = 40;
// How many of the latest turns a follow-up session keeps and sends to the model when context
// `conversationWindowTurns` is unset. Each extra turn adds its question and answer to 2 model calls.
export const DEFAULT_CONVERSATION_WINDOW_TURNS = 6;
// With a reranker: how many passages retrieval fetches for Rerank, and how many Rerank keeps for the
// model. At most 100: the retriever reads 1 S3 Vectors result page (up to 100 results). 20 follows the
// Anthropic contextual retrieval setup.
export const DEFAULT_RERANK_CANDIDATES = 100;
export const DEFAULT_PASSAGES_TO_MODEL = 20;

type Presence = 'required' | 'required-at-cold-start' | 'optional';
interface Row<T> {
  readonly env?: string;
  readonly context?: string;
  readonly codec: Codec<T>;
  readonly presence: Presence;
  readonly default?: T;
  readonly coldStartDefault?: T;
  readonly omitDefault?: true;
  readonly readBy: string;
}
const row = <T, const R extends Omit<Row<T>, 'codec'>>(codec: Codec<T>, rest: R): R & { codec: Codec<T> } => ({ ...rest, codec });

// In env order: toQueryLambdaEnv writes the variables in this order.
export const QUERY_SETTINGS = {
  systemStateTableName: row(text, { env: 'SYSTEM_STATE_TABLE_NAME', presence: 'required', readBy: 'DynamoCostGuard, DynamoFreshnessCheck' }),
  dailyCap: row(int(1), { env: 'DAILY_CAP', context: 'dailyCap', presence: 'required', default: DEFAULT_DAILY_CAP, readBy: 'DynamoCostGuard' }),
  // Set by the stack from context gitlabProjects and confluenceSpaces.
  freshnessRequiredSources: row(csv, {
    env: 'FRESHNESS_REQUIRED_SOURCES', presence: 'optional', coldStartDefault: [],
    readBy: 'DynamoFreshnessCheck (empty = no source: the index age reads unknown)',
  }),
  // An index older than this many hours is reported `stale` on every /query response. It never
  // blocks answering; unreadable status reports an unknown age.
  indexWarnAfterHours: row(int(1), { env: 'INDEX_WARN_AFTER_HOURS', context: 'indexWarnAfterHours', presence: 'required', default: 48, readBy: 'DynamoFreshnessCheck' }),
  feedbackTableName: row(text, { env: 'FEEDBACK_TABLE_NAME', presence: 'required', readBy: 'DynamoFeedback' }),
  conversationTableName: row(text, { env: 'CONVERSATION_TABLE_NAME', presence: 'required', readBy: 'DynamoConversationStore (follow-ups)' }),
  conversationWindowTurns: row(int(1, 20), {
    env: 'CONVERSATION_WINDOW_TURNS', context: 'conversationWindowTurns', presence: 'required', default: DEFAULT_CONVERSATION_WINDOW_TURNS,
    readBy: 'Conversation, DynamoConversationStore',
  }),
  // Direct browser access is opt-in: no origin, no variable.
  allowedOrigins: row(origins, {
    env: 'TRUSTED_ORIGINS', context: 'allowedOrigins', presence: 'optional', default: [], coldStartDefault: [], omitDefault: true,
    readBy: 'src/implementations/serving/entry.ts (browser origin check) and the API CORS route',
  }),
  guardrailId: row(text, { env: 'GUARDRAIL_ID', presence: 'required', readBy: 'GuardrailsGrounding' }),
  // A new version is cut per grounding policy change: threshold, messages or profile (D-291).
  guardrailVersion: row(text, { env: 'GUARDRAIL_VERSION', presence: 'required', readBy: 'GuardrailsGrounding' }),
  ioGuardrailId: row(text, { env: 'IO_GUARDRAIL_ID', presence: 'required', readBy: 'ConverseGeneration' }),
  ioGuardrailVersion: row(text, { env: 'IO_GUARDRAIL_VERSION', presence: 'required', readBy: 'ConverseGeneration' }),
  auditLogGroup: row(text, { env: 'AUDIT_LOG_GROUP', presence: 'required', readBy: 'CloudWatchAuditLog' }),
  auditLogStream: row(text, { env: 'AUDIT_LOG_STREAM', presence: 'required', readBy: 'CloudWatchAuditLog' }),
  // The stack writes the ARN of its tagged application inference profile, copied from context
  // modelArn; an application profile ARN in modelArn passes through as it is.
  modelArn: row(text, { env: 'MODEL_ARN', context: 'modelArn', presence: 'required-at-cold-start', readBy: 'ConverseGeneration, BedrockNonAnswerCheck' }),
  // Absent = MODEL_ARN. A different model gets its own tagged copy, as MODEL_ARN does.
  nonAnswerCheckModelArn: row(text, {
    env: 'NON_ANSWER_CHECK_MODEL_ARN', context: 'nonAnswerCheckModelArn', presence: 'optional',
    readBy: 'BedrockNonAnswerCheck and the ConverseGeneration follow-up rewrite',
  }),
  nonAnswerCheck: row(onOff, { env: 'NON_ANSWER_CHECK', context: 'nonAnswerCheck', presence: 'optional', coldStartDefault: true, readBy: 'BedrockNonAnswerCheck (`off` removes the judge)' }),
  // 0 retrieves nothing, so every question would refuse. Absent = the retriever's default.
  numberOfResults: row(int(1), { env: 'NUMBER_OF_RESULTS', context: 'numberOfResults', presence: 'optional', readBy: 'hybridRetriever' }),
  suppressDeprecated: row(bool, { env: 'SUPPRESS_DEPRECATED', context: 'suppressDeprecated', presence: 'optional', coldStartDefault: true, readBy: 'hybridRetriever' }),
  // Both apply only with a reranker. Without one, numberOfResults is the whole retrieval.
  rerankCandidates: row(int(1, 100), { env: 'RERANK_CANDIDATES', context: 'rerankCandidates', presence: 'optional', default: DEFAULT_RERANK_CANDIDATES, coldStartDefault: DEFAULT_RERANK_CANDIDATES, readBy: 'compose (the retriever size with a reranker)' }),
  passagesToModel: row(int(1), { env: 'PASSAGES_TO_MODEL', context: 'passagesToModel', presence: 'optional', default: DEFAULT_PASSAGES_TO_MODEL, coldStartDefault: DEFAULT_PASSAGES_TO_MODEL, readBy: 'ConverseGeneration (the Rerank result size)' }),
  // Temperature may be 0 (deterministic). Absent at cold start = the Bedrock defaults.
  generationTemperature: row(zeroToOne, { env: 'GENERATION_TEMPERATURE', context: 'generationTemperature', presence: 'optional', default: 0.2, readBy: 'ConverseGeneration' }),
  generationMaxTokens: row(int(64, 4096), { env: 'GENERATION_MAX_TOKENS', context: 'generationMaxTokens', presence: 'optional', default: 800, readBy: 'ConverseGeneration' }),
  // eu-central-1. Set, it turns the Rerank step on.
  rerankerModelArn: row(text, { env: 'RERANKER_MODEL_ARN', context: 'rerankerModelArn', presence: 'optional', readBy: 'ConverseGeneration (absent = no Rerank step)' }),
  vectorIndexArn: row(text, { env: 'VECTOR_INDEX_ARN', presence: 'required', readBy: 'hybridRetriever (the IngestionStack index)' }),
  embeddingModelArn: row(text, { env: 'EMBEDDING_MODEL_ARN', presence: 'required', readBy: 'hybridRetriever (the embedding model the KB uses, from IngestionStack)' }),
  apiProtection: row(oneOf(API_PROTECTION_MODES), {
    env: 'API_PROTECTION', context: 'apiProtection', presence: 'optional', default: 'none', coldStartDefault: 'none', omitDefault: true,
    readBy: 'compose and QueryApiConstruct',
  }),
  apiProtectionSecretArn: row(text, { env: 'API_PROTECTION_SECRET_ARN', presence: 'optional', readBy: 'extensionSecret (required in secret-header mode)' }),
  // Synth-only settings of the query API: they shape the guardrails, not the Lambda env.
  // Contextual-grounding threshold. Provisional until the eval harness calibrates it.
  groundingThreshold: row(unit, { context: 'groundingThreshold', presence: 'optional', default: 0.7, readBy: 'createQueryGuardrails (the grounding guardrail)' }),
  // The input-output guardrail's tier; `standard` routes it through the EU guardrail profile. The grounding
  // guardrail is always Standard (D-291).
  guardrailTier: row(oneOf(GUARDRAIL_TIERS), { context: 'guardrailTier', presence: 'optional', default: 'classic', readBy: 'createQueryGuardrails (the input-output guardrail)' }),
} as const;

type Rows = typeof QUERY_SETTINGS;
export type QuerySettingKey = keyof Rows;
type ValueOf<K extends QuerySettingKey> = Rows[K]['codec'] extends Codec<infer T> ? T : never;
type Has<K extends QuerySettingKey, F extends string> = F extends keyof Rows[K] ? true : false;
type ContextKeys = { [K in QuerySettingKey]: Has<K, 'context'> extends true ? K : never }[QuerySettingKey];
type ResourceKeys = { [K in QuerySettingKey]: Has<K, 'context'> extends true ? never : K }[QuerySettingKey];
type EnvKeys = { [K in QuerySettingKey]: Has<K, 'env'> extends true ? K : never }[QuerySettingKey];
type Optional<T, B extends boolean> = B extends true ? T : T | undefined;

// The operator settings after synth parsing: a key with a `default` is always set.
export type QueryContext = { readonly [K in ContextKeys]: Optional<ValueOf<K>, Has<K, 'default'>> };
// The values the stacks supply: names and ARNs of the resources the Lambda calls.
export type QueryResources = {
  readonly [K in ResourceKeys]: Optional<ValueOf<K>, Rows[K]['presence'] extends 'optional' ? false : true>;
};
// The query Lambda's settings at cold start: a required or defaulted variable is always set.
export type QuerySettings = {
  readonly [K in EnvKeys]: Optional<ValueOf<K>, Rows[K]['presence'] extends 'optional' ? Has<K, 'coldStartDefault'> : true>;
};

const ROWS = Object.entries(QUERY_SETTINGS) as [QuerySettingKey, Row<unknown>][];
const isUnset = (raw: unknown): boolean => raw === undefined || raw === null || raw === '';
// The name in every message: both names when the setting has both, so the operator sees the context
// key and the Lambda log shows the variable.
const label = (r: Row<unknown>): string => [r.context, r.env && r.context ? `(${r.env})` : r.env].filter(Boolean).join(' ');

// The parser of 1 setting, for a reader that has its own source (the production config).
export function parseQuerySetting<K extends QuerySettingKey>(key: K, raw: unknown, name: string): ValueOf<K> {
  return (QUERY_SETTINGS[key].codec as Codec<ValueOf<K>>).parse(raw, name);
}

// The reranker keeps at most the candidates it is given.
function checkRerankSizes(candidates: unknown, kept: unknown): void {
  if (typeof candidates === 'number' && typeof kept === 'number' && kept > candidates) {
    throw new Error(`passagesToModel (${kept}) must not be more than rerankCandidates (${candidates})`);
  }
}

// Synth: every operator setting from the CDK context (`node.tryGetContext`).
export function parseQueryContext(get: (contextKey: string) => unknown): QueryContext {
  const settings: Record<string, unknown> = {};
  for (const [key, r] of ROWS) {
    if (!r.context) continue;
    const raw = get(r.context);
    settings[key] = isUnset(raw) ? r.default : r.codec.parse(raw, label(r));
  }
  checkRerankSizes(settings.rerankCandidates, settings.passagesToModel);
  return settings as QueryContext;
}

// The env names, the variables CDK's `paramsAndSecrets` option and the Lambda runtime write
// (this project writes none of them; extensionSecret reads 2 at request time, compose none).
export const QUERY_ENV_NAMES: readonly string[] = ROWS.flatMap(([, r]) => (r.env ? [r.env] : []));
export const PLATFORM_ENV = [
  { name: 'PARAMETERS_SECRETS_EXTENSION_CACHE_ENABLED', writer: 'paramsAndSecrets', readBy: 'the extension layer' },
  { name: 'PARAMETERS_SECRETS_EXTENSION_CACHE_SIZE', writer: 'paramsAndSecrets', readBy: 'the extension layer' },
  { name: 'PARAMETERS_SECRETS_EXTENSION_HTTP_PORT', writer: 'paramsAndSecrets', readBy: 'the extension layer, extensionSecret' },
  { name: 'PARAMETERS_SECRETS_EXTENSION_LOG_LEVEL', writer: 'paramsAndSecrets', readBy: 'the extension layer' },
  { name: 'PARAMETERS_SECRETS_EXTENSION_MAX_CONNECTIONS', writer: 'paramsAndSecrets', readBy: 'the extension layer' },
  { name: 'SECRETS_MANAGER_TIMEOUT_MILLIS', writer: 'paramsAndSecrets', readBy: 'the extension layer' },
  { name: 'SECRETS_MANAGER_TTL', writer: 'paramsAndSecrets', readBy: 'the extension layer' },
  { name: 'SSM_PARAMETER_STORE_TIMEOUT_MILLIS', writer: 'paramsAndSecrets', readBy: 'the extension layer' },
  { name: 'SSM_PARAMETER_STORE_TTL', writer: 'paramsAndSecrets', readBy: 'the extension layer' },
  { name: 'AWS_SESSION_TOKEN', writer: 'lambda-runtime', readBy: 'extensionSecret' },
] as const;

// Checks a raw env map: a variable no row lists, or a missing `required` one, fails synth.
// Undefined values are left out, so an optional variable is absent rather than empty.
export function queryLambdaEnvironment(values: Readonly<Record<string, string | undefined>>): Record<string, string> {
  const unlisted = Object.keys(values).filter((name) => !QUERY_ENV_NAMES.includes(name));
  if (unlisted.length) throw new Error(`query Lambda env vars not in contracts/query-settings.ts: ${unlisted.join(', ')}`);
  const environment: Record<string, string> = {};
  for (const [, r] of ROWS) {
    if (!r.env) continue;
    const value = values[r.env];
    if (value !== undefined) environment[r.env] = value;
    else if (r.presence === 'required') throw new Error(`query Lambda env var ${r.env} is required by contracts/query-settings.ts`);
  }
  return environment;
}

// Synth: the query Lambda environment from the settings and the stacks' resources.
export function toQueryLambdaEnv(settings: QueryContext, resources: QueryResources): Record<string, string> {
  const values: Record<string, unknown> = { ...settings, ...resources };
  const env: Record<string, string | undefined> = {};
  for (const [key, r] of ROWS) {
    const value = values[key];
    if (!r.env || value === undefined) continue;
    const encoded = r.codec.encode(value);
    if (r.omitDefault && r.default !== undefined && encoded === r.codec.encode(r.default)) continue;
    env[r.env] = encoded;
  }
  return queryLambdaEnvironment(env);
}

// Cold start: the settings from the environment. A missing required variable is named; a bad value
// fails with the same message as at synth; a variable no row lists is ignored (the runtime sets many).
export function readQuerySettings(env: Readonly<Record<string, string | undefined>>): QuerySettings {
  const settings: Record<string, unknown> = {};
  for (const [key, r] of ROWS) {
    if (!r.env) continue;
    const raw = env[r.env];
    if (isUnset(raw)) {
      if (r.presence !== 'optional') throw new Error(`missing required env var: ${r.env}`);
      settings[key] = r.coldStartDefault;
    } else {
      settings[key] = r.codec.parse(raw, label(r));
    }
  }
  checkRerankSizes(settings.rerankCandidates, settings.passagesToModel);
  return settings as QuerySettings;
}
