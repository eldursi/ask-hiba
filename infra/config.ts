// Shared context parsers and constants, so both stacks and the production config validate a value
// the same way. Must not import aws-cdk-lib or deploy CLI tools.
import { CONFLUENCE_PREFIX, GITLAB_PREFIX, RERANK_REGION } from '../contracts/runtime-constants.js';
import unitPricesFile from '../deployment/unit-prices.json' with { type: 'json' };

export const ENV = { region: 'eu-west-1' } as const; // AGENTS.md rule 1: eu-west-1 only

export interface ModelUnitPrice {
  readonly inputUsdPerMillion: number;
  readonly outputUsdPerMillion: number;
}

// Unit prices for the dashboard cost widgets, from deployment/unit-prices.json.
// Checked here so a typo in the file fails synth instead of drawing a wrong cost.
export const unitPrices = (): { readonly models: Readonly<Record<string, ModelUnitPrice>> } => {
  const models: unknown = (unitPricesFile as { models?: unknown }).models;
  if (!models || typeof models !== 'object') throw new Error('deployment/unit-prices.json: "models" must be an object');
  for (const [key, value] of Object.entries(models)) {
    for (const field of ['inputUsdPerMillion', 'outputUsdPerMillion'] as const) {
      const n = (value as Partial<ModelUnitPrice>)[field];
      if (typeof n !== 'number' || !(n > 0))
        throw new Error(`deployment/unit-prices.json: ${key}.${field} must be a positive number`);
    }
  }
  return { models: models as Record<string, ModelUnitPrice> };
};

// The unit-prices.json key of a model ARN: the part after the last '/', for example
// 'eu.anthropic.claude-haiku-4-5-20251001-v1:0'. An application inference profile ARN names no
// model, so it has no key.
export const priceKeyOf = (modelArn: string): string | undefined => {
  if (modelArn.includes(':application-inference-profile/')) return undefined;
  return modelArn.split('/').pop() || undefined;
};

// A 12-digit AWS account ID. One definition for the deploy config, the deploy script and the Budget watcher.
export const ACCOUNT_ID = /^\d{12}$/;

// The monthly budget without context `monthlyBudgetUsd`: a month at DEFAULT_DAILY_CAP by the
// deployer rule in docs/deploy/prepare.md (40 x 30 x 0.07 = 84). 100 % ACTUAL trips the Spend stop.
export const DEFAULT_MONTHLY_BUDGET_USD = 84;
// The alert-only daily budget without context `dailyBudgetUsd`.
export const DEFAULT_DAILY_BUDGET_USD = 20;

export { SPEND_STOP_SET_LOG_EVENT, BUDGET_WATCHER_UNRECOGNISED_LOG_EVENT } from '../contracts/runtime-constants.js';

// Cost-allocation tag stamped on every resource in this app (see buildApp) and used to scope both
// budgets to this project's own spend. An unfiltered budget counts every project in the account, so
// another project could trip this Spend stop and take /query offline.
//
// PREREQUISITE, and it fails silently: `project` must be activated as a cost-allocation tag in the
// Billing console (Billing > Cost allocation tags > User-defined). Until it is activated, the
// filter matches NO spend and the budget never fires - the money backstop is inert rather than
// wrong-but-loud. Activation applies only to usage recorded after it is switched on, and can take
// up to 24h. Verify with a scoped Cost Explorer query before relying on the Budget watcher.
export const COST_TAG_KEY = 'project';
export const COST_TAG_VALUE = 'rag-system';
// AWS Budgets tag-filter grammar: `user:<TagKey>$<TagValue>`.
export const COST_TAG_FILTER = `user:${COST_TAG_KEY}$${COST_TAG_VALUE}`;
// Everything the KB data sources index. ingestion-state/ (sync state) stays outside this list.
export const INDEXED_PREFIXES = [GITLAB_PREFIX, CONFLUENCE_PREFIX] as const;

// EU only for model calls: prompts carry retrieved document text. A geography-prefixed
// inference profile (`global.`, `us.`, `apac.` ...) routes outside the EU; only `eu.` stays inside it.
// Un-prefixed ids (in-region profiles, foundation models) are left to the region checks.
// The 6 EU Regions the `eu.` inference profile routes to. The query
// role grants foundation-model invocation only in these Regions, not in `*`, and the deploy-time
// model Region check (infra/model-region-check.ts) refuses any other model destination.
export const EU_INFERENCE_REGIONS = [
  'eu-north-1',
  'eu-west-3',
  'eu-south-1',
  'eu-south-2',
  'eu-west-1',
  'eu-central-1',
] as const;

export const assertEuModelArn = (arn: string, name: string): void => {
  const profile = /:inference-profile\/([a-z-]+)\.[a-z0-9-]+\.[^/]+$/.exec(arn); // <geo>.<provider>.<model>
  if (profile && profile[1] !== 'eu') {
    throw new Error(`${name} must stay in the EU: use an eu. inference profile, not ${profile[1]}. (got ${arn})`);
  }
};

// The KB embedding model (context `embeddingModelArn`, required). Ingestion sends every
// document chunk to it, so it must be a foundation model in the stack's own region: an embedding
// call does not go through an inference profile.
export const parseEmbeddingModelArn = (value: unknown, name = 'embeddingModelArn'): string => {
  const arn = String(value ?? '').trim();
  if (!new RegExp(`^arn:aws:bedrock:${ENV.region}::foundation-model/[^/]+$`).test(arn)) {
    throw new Error(
      `${name} must be a Bedrock foundation-model ARN in ${ENV.region} (got ${JSON.stringify(value ?? '')})`,
    );
  }
  return arn;
};

// The optional reranker (context `rerankerModelArn`): a Bedrock foundation model in RERANK_REGION. The Rerank
// client calls only that Region, the only EU Region with Rerank, so an ARN in another Region (the EU ones
// included) would pass review and then fail every reranked request. The synth, the production config and the
// deploy-time model Region check (infra/model-region-check.ts) all refuse it.
export const parseRerankerModelArn = (value: unknown, name = 'rerankerModelArn'): string => {
  const arn = String(value ?? '').trim();
  if (new RegExp(`^arn:aws:bedrock:${RERANK_REGION}::foundation-model/.+$`).test(arn)) return arn;
  throw new Error(
    `${name} must be a Bedrock foundation-model ARN in ${RERANK_REGION}, the only EU Region with Rerank (got ${JSON.stringify(value ?? '')})`,
  );
};

// A positive integer or unset (undefined), for knobs that fall back to a default elsewhere
// (the budgets). 0, negatives and fractions are refused.
export const parseOptionalPositiveInteger = (value: unknown, name: string): number | undefined => {
  if (value === undefined || value === null || value === '') return undefined;
  const n = typeof value === 'number' ? value : Number(String(value).trim());
  if (!Number.isInteger(n) || n <= 0) {
    throw new Error(`${name} must be a positive integer (got ${JSON.stringify(value)})`);
  }
  return n;
};

export const parseCsv = (value: unknown): string[] => {
  if (value === undefined || value === null) return [];
  const parts = Array.isArray(value) ? value : String(value).split(',');
  return parts.map((v) => String(v).trim()).filter((v) => v.length > 0);
};

// Boolean context is opt-in: omitted means the supplied fallback. Accept only explicit boolean
// spellings so a typo cannot silently enable a data-capture path.
export const parseBoolean = (value: unknown, fallback: boolean, name = 'boolean config'): boolean => {
  if (value === undefined || value === null || value === '') return fallback;
  if (value === true || String(value).trim().toLowerCase() === 'true') return true;
  if (value === false || String(value).trim().toLowerCase() === 'false') return false;
  throw new Error(`${name} must be true or false (got ${JSON.stringify(value)})`);
};

// An optional `on`/`off` context switch: unset stays undefined so the code default applies.
export const parseOnOff = (value: unknown, name: string): boolean | undefined => {
  if (value === undefined) return undefined;
  if (value === 'on') return true;
  if (value === 'off') return false;
  throw new Error(`${name} context must be on or off (got ${JSON.stringify(value)})`);
};

// The EU cross-Region guardrail profile. The Standard tier needs one. The guardrail
// construct and the deploy check both build its ARN from this constant, so they cannot drift.
export const EU_GUARDRAIL_PROFILE_ID = 'eu.guardrail.v1:0';

export const guardrailProfileArn = (region: string, account: string): string => {
  return `arn:aws:bedrock:${region}:${account}:guardrail-profile/${EU_GUARDRAIL_PROFILE_ID}`;
};

// GetInferenceProfile cannot resolve a guardrail profile, so its destinations come from the
// documented table, keyed by source region (the lists differ per source):
// https://docs.aws.amazon.com/bedrock/latest/userguide/guardrails-cross-region-support.html
const GUARDRAIL_PROFILE_DESTINATIONS: Readonly<Record<string, Readonly<Record<string, readonly string[]>>>> = {
  [EU_GUARDRAIL_PROFILE_ID]: { 'eu-west-1': ['eu-central-1', 'eu-west-1', 'eu-west-3', 'eu-north-1'] },
};

// The documented destination regions of the EU guardrail profile from one source region. The query
// role needs bedrock:ApplyGuardrail on the profile ARN in each of them (guardrail-profiles-permissions).
export const guardrailProfileDestinations = (sourceRegion: string): readonly string[] => {
  const documented = GUARDRAIL_PROFILE_DESTINATIONS[EU_GUARDRAIL_PROFILE_ID][sourceRegion];
  if (!documented)
    throw new Error(`no documented destinations for guardrail profile ${EU_GUARDRAIL_PROFILE_ID} from ${sourceRegion}`);
  return documented;
};

// Refused questions within a window before ops is paged, however many were answered. CDK context
// `refusalAlarmCount` and `refusalAlarmMinutes`; a CloudWatch alarm period of 1 minute or more must be
// a multiple of 60 seconds and, at 1 evaluation period, at most 1 day.
export const REFUSAL_ALARM_SETTINGS = {
  refusalAlarmCount: { fallback: 3, min: 1, max: 100 },
  refusalAlarmMinutes: { fallback: 15, min: 1, max: 1440 },
} as const;

// 1 refusal alarm setting: unset gives the default; a value outside the range is refused, naming the key.
export const parseRefusalAlarmSetting = (
  key: keyof typeof REFUSAL_ALARM_SETTINGS,
  value: unknown,
  name: string = key,
): number => {
  const { fallback, min, max } = REFUSAL_ALARM_SETTINGS[key];
  if (value === undefined || value === null || value === '') return fallback;
  const n = typeof value === 'number' ? value : Number(String(value).trim());
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new Error(`${name} must be a whole number from ${min} to ${max} (got ${JSON.stringify(value)})`);
  }
  return n;
};
