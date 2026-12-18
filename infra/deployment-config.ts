// deployment-config.ts: the production deployment contract (`deployment/production.json`). It
// parses and validates the reviewed config and turns it into CDK `--context` arguments. Every
// context key is 1 row in CONTEXT_KEYS: the row drives the key check, the parse and the argument.
// The file must not contain secrets (`assertNoSecretKeys`); only scripts/deploy-production.ts
// reaches AWS with it.
import { sourceImportSettings } from './constructs/sync-timing.js';
import { parseRefusalAlarmSetting } from './constructs/observability-construct.js';
import { SYNC_SOURCES, type SyncSource } from '../contracts/runtime-constants.js';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { ACCOUNT_ID, ENV, assertEuModelArn, parseEmbeddingModelArn, parseOptionalPositiveInteger } from './config.js';
import { RERANK_REGION } from '../contracts/runtime-constants.js';
import { parseQuerySetting, type ApiProtectionMode, type GuardrailTier, type QuerySettingKey } from '../contracts/query-settings.js';

export const PRODUCTION_STACKS = ['RagIngestionStack', 'RagRetrievalStack'] as const;
const PLACEHOLDER_ACCOUNT_ID = '000000000000';
// A system-defined (`eu.`) profile or a tagged application inference profile. Destination regions
// are not visible in either ARN; the deploy-time model Region check resolves them.
const MODEL_PROFILE_ARN = new RegExp(`^arn:aws:bedrock:${ENV.region}:\\d{12}:(application-)?inference-profile/.+`);
const RERANKER_MODEL_ARN = /^arn:aws:bedrock:([a-z0-9-]+)::foundation-model\/.+$/;
const ANOMALY_MONITOR_ARN = /^arn:aws:ce::\d{12}:anomalymonitor\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface DeploymentConfig {
  readonly schemaVersion: 2;
  readonly environment: 'prod';
  readonly expectedAccountId: string;
  readonly region: typeof ENV.region;
  readonly targetStacks: readonly ['RagIngestionStack', 'RagRetrievalStack'];
  readonly context: {
    readonly modelArn: string;
    // Optional cheaper model for the yes/no non-answer check; unset = reuse modelArn.
    readonly nonAnswerCheckModelArn?: string;
    readonly dailyCap: number;
    readonly allowedOrigins: readonly string[];
    readonly gitlabProjects: readonly string[];
    readonly gitlabBaseUrl: string;
    readonly confluenceSpaces: readonly string[];
    readonly confluenceBaseUrl: string;
    readonly groundingThreshold: number;
    readonly numberOfResults: number;
    readonly suppressDeprecated: boolean;
    readonly generationTemperature?: number;
    // Named without "tokens": the secret-key scan in assertNoSecretKeys matches that word. Emitted as
    // the generationMaxTokens CDK context.
    readonly generationMaxOutput?: number;
    readonly apiProtection?: ApiProtectionMode;
    readonly indexWarnAfterHours?: number;
    readonly conversationWindowTurns?: number;
    readonly dailyBudgetUsd?: number;
    readonly monthlyBudgetUsd?: number;
    // Refused questions within refusalAlarmMinutes that page ops; unset = 3 in 15 minutes.
    readonly refusalAlarmCount?: number;
    readonly refusalAlarmMinutes?: number;
    readonly organizationManagementAccount?: boolean;
    // Subscribe to this existing Cost Anomaly monitor instead of creating one.
    readonly anomalyMonitorArn?: string;
    readonly rerankerModelArn?: string;
    readonly guardrailTier?: GuardrailTier;
    // Cannot change in place: a new embedding model replaces the Knowledge Base and needs a full re-ingest.
    readonly embeddingModelArn: string;
    readonly opsAlertEmail: string;
    // Turns the 2 ImportSource schedules on. Off by default: set it only with real source credentials.
    readonly syncSchedulesEnabled?: boolean;
    // Per-source import rate and concurrency; unset keys keep the defaults.
    readonly sourceImport?: Readonly<Record<string, Readonly<Record<string, number>>>>;
  };
}
type Context = DeploymentConfig['context'];

function record(value: unknown, name: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${name} must be an object`);
  return value as Record<string, unknown>;
}

function string(value: unknown, name: string): string {
  if (typeof value !== 'string' || value.trim() === '') throw new Error(`${name} must be a non-empty string`);
  return value.trim();
}

function strings(value: unknown, name: string): string[] {
  if (!Array.isArray(value) || value.some((entry) => typeof entry !== 'string' || entry.trim() === '')) {
    throw new Error(`${name} must be an array of non-empty strings`);
  }
  return value.map((entry) => entry.trim());
}

// The reviewed file is JSON, so a number must be a JSON number; the range check is the setting's.
function number(value: unknown, name: string): number {
  if (typeof value !== 'number') throw new Error(`${name} must be a number`);
  return value;
}

function boolean(value: unknown, name: string): boolean {
  if (typeof value !== 'boolean') throw new Error(`${name} must be true or false`);
  return value;
}

function httpsUrl(value: unknown, name: string): string {
  const text = string(value, name);
  let url: URL;
  try { url = new URL(text); } catch { throw new Error(`${name} must be an absolute https URL`); }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
    throw new Error(`${name} must be an absolute https URL without credentials, query, or fragment`);
  }
  return text;
}

function modelProfileArn(value: unknown, name: string): string {
  const arn = string(value, name);
  if (!MODEL_PROFILE_ARN.test(arn)) {
    throw new Error(`${name} must be an ${ENV.region} Bedrock inference-profile or application-inference-profile ARN`);
  }
  assertEuModelArn(arn, name);
  return arn;
}

const positiveInteger = (value: unknown, name: string): number => parseOptionalPositiveInteger(number(value, name), name)!;
// A query setting: this file checks the JSON type, the setting's own parser (contracts/query-settings.ts)
// checks the value, so the key has 1 parser for synth, cold start and this file.
const setting = (key: QuerySettingKey, jsonType: (value: unknown, name: string) => unknown) =>
  (value: unknown, name: string): unknown => parseQuerySetting(key, jsonType(value, name), name);
const list = (value: unknown): string => (value as readonly string[]).join(',');

// 1 row per context key, in the order the CDK arguments are emitted. `cli` renames the CDK context
// key; `emit` formats the value (default: the value as text). An optional key is emitted only when set.
interface ContextKey {
  readonly key: keyof Context;
  readonly required?: true;
  readonly parse: (value: unknown, name: string) => unknown;
  readonly cli?: string;
  readonly emit?: (value: unknown) => string;
}

const CONTEXT_KEYS: readonly ContextKey[] = [
  { key: 'modelArn', required: true, parse: modelProfileArn },
  { key: 'nonAnswerCheckModelArn', parse: modelProfileArn },
  { key: 'dailyCap', required: true, parse: setting('dailyCap', number) },
  {
    key: 'allowedOrigins', required: true, emit: list,
    parse: (value, name) => { const origins = strings(value, name); parseQuerySetting('allowedOrigins', origins, name); return origins; },
  },
  { key: 'gitlabProjects', required: true, parse: strings, emit: list },
  { key: 'gitlabBaseUrl', required: true, parse: httpsUrl },
  { key: 'confluenceSpaces', required: true, parse: strings, emit: list },
  { key: 'confluenceBaseUrl', required: true, parse: httpsUrl },
  { key: 'groundingThreshold', required: true, parse: setting('groundingThreshold', number) },
  { key: 'numberOfResults', required: true, parse: setting('numberOfResults', number) },
  { key: 'suppressDeprecated', required: true, parse: setting('suppressDeprecated', boolean) },
  { key: 'generationTemperature', parse: setting('generationTemperature', number) },
  { key: 'generationMaxOutput', cli: 'generationMaxTokens', parse: setting('generationMaxTokens', number) },
  { key: 'apiProtection', parse: setting('apiProtection', string) },
  { key: 'indexWarnAfterHours', parse: setting('indexWarnAfterHours', number) },
  { key: 'conversationWindowTurns', parse: setting('conversationWindowTurns', number) },
  { key: 'dailyBudgetUsd', parse: positiveInteger },
  { key: 'monthlyBudgetUsd', parse: positiveInteger },
  { key: 'refusalAlarmCount', parse: (value, name) => parseRefusalAlarmSetting('refusalAlarmCount', number(value, name), name) },
  { key: 'refusalAlarmMinutes', parse: (value, name) => parseRefusalAlarmSetting('refusalAlarmMinutes', number(value, name), name) },
  { key: 'organizationManagementAccount', parse: boolean },
  { key: 'syncSchedulesEnabled', parse: boolean },
  {
    key: 'sourceImport', emit: (value) => JSON.stringify(value),
    parse: (value, name) => {
      if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error(`${name} must be an object per source`);
      for (const source of Object.keys(value)) {
        if (!(SYNC_SOURCES as readonly string[]).includes(source)) throw new Error(`${name}.${source} is not a source`);
        sourceImportSettings(value, source as SyncSource);
      }
      return value;
    },
  },
  {
    key: 'anomalyMonitorArn',
    parse: (value, name) => {
      const arn = string(value, name);
      if (!ANOMALY_MONITOR_ARN.test(arn)) throw new Error(`${name} must look like arn:aws:ce::<12 digits>:anomalymonitor/<uuid>`);
      return arn;
    },
  },
  {
    key: 'rerankerModelArn',
    parse: (value, name) => {
      const arn = string(value, name);
      // The Rerank client is pinned to eu-central-1, the only EU Region with Rerank, so a reranker
      // ARN anywhere else would pass review and then fail every reranked request.
      if (RERANKER_MODEL_ARN.exec(arn)?.[1] !== RERANK_REGION) {
        throw new Error(`${name} must be a Bedrock foundation-model ARN in ${RERANK_REGION}, the only EU Region with Rerank`);
      }
      return arn;
    },
  },
  { key: 'guardrailTier', parse: setting('guardrailTier', string) },
  { key: 'embeddingModelArn', required: true, parse: (value, name) => parseEmbeddingModelArn(string(value, name), name) },
  {
    key: 'opsAlertEmail', required: true,
    parse: (value, name) => {
      const email = string(value, name);
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error(`${name} must be an email address`);
      return email;
    },
  },
];

// Exported key metadata for drift tests comparing production settings with docs/deploy/configuration-reference.md.
export const PRODUCTION_CONTEXT_KEYS = CONTEXT_KEYS.map(({ key, required, cli }) => ({
  key,
  required: Boolean(required),
  cli,
})) as ReadonlyArray<{ readonly key: keyof Context; readonly required: boolean; readonly cli?: string }>;

function assertExactKeys(value: Record<string, unknown>, keys: readonly string[], name: string, optional: readonly string[] = []): void {
  const unknown = Object.keys(value).filter((key) => !keys.includes(key) && !optional.includes(key));
  const missing = keys.filter((key) => !(key in value));
  if (unknown.length || missing.length) {
    throw new Error(`${name} keys must be exactly ${keys.join(', ')} (missing: ${missing.join(', ') || 'none'}; unknown: ${unknown.join(', ') || 'none'})`);
  }
}

function assertNoSecretKeys(value: unknown, path = 'config'): void {
  if (!value || typeof value !== 'object') return;
  for (const [key, nested] of Object.entries(value)) {
    if (/(secret|token|password|credential|private.?key)/i.test(key)) {
      throw new Error(`${path}.${key} is forbidden: deployment configuration must not contain secrets`);
    }
    assertNoSecretKeys(nested, `${path}.${key}`);
  }
}

export function parseDeploymentConfig(value: unknown): DeploymentConfig {
  const root = record(value, 'deployment config');
  assertNoSecretKeys(root);
  assertExactKeys(root, ['schemaVersion', 'environment', 'expectedAccountId', 'region', 'targetStacks', 'context'], 'deployment config');
  if (root.schemaVersion !== 2) throw new Error('schemaVersion must be 2');
  if (root.environment !== 'prod') throw new Error('environment must be prod');
  if (root.region !== ENV.region) throw new Error(`region must be ${ENV.region}`);
  const expectedAccountId = string(root.expectedAccountId, 'expectedAccountId');
  if (!ACCOUNT_ID.test(expectedAccountId)) throw new Error('expectedAccountId must be a 12-digit AWS account ID');
  const targetStacks = strings(root.targetStacks, 'targetStacks');
  if (targetStacks.length !== PRODUCTION_STACKS.length || targetStacks.some((stack, i) => stack !== PRODUCTION_STACKS[i])) {
    throw new Error(`targetStacks must be exactly ${PRODUCTION_STACKS.join(', ')} in that order`);
  }
  const raw = record(root.context, 'context');
  assertExactKeys(
    raw,
    CONTEXT_KEYS.filter((k) => k.required).map((k) => k.key),
    'context',
    CONTEXT_KEYS.filter((k) => !k.required).map((k) => k.key),
  );
  const context: Record<string, unknown> = {};
  for (const { key, cli, parse } of CONTEXT_KEYS) {
    if (raw[key] !== undefined) context[key] = parse(raw[key], cli ? `context.${key} (${cli})` : `context.${key}`);
  }
  return {
    schemaVersion: 2,
    environment: 'prod',
    expectedAccountId,
    region: ENV.region,
    targetStacks: [...PRODUCTION_STACKS],
    context: context as unknown as Context,
  };
}

export function readDeploymentConfig(path: string): { config: DeploymentConfig; sha256: string } {
  const bytes = readFileSync(path);
  let parsed: unknown;
  try { parsed = JSON.parse(bytes.toString('utf8')); } catch { throw new Error(`${path} is not valid JSON`); }
  return { config: parseDeploymentConfig(parsed), sha256: createHash('sha256').update(bytes).digest('hex') };
}

// Structural validation deliberately permits this checked-in template. The commands that can reach
// AWS call this separately, so placeholder data can never become a target by accident.
export function assertDeployableProductionConfig(config: DeploymentConfig): void {
  // Reports every unconfigured field at once: the deploy runs only in GitLab CI, so 1 CI run must
  // name all of them. Any single problem still fails the gate.
  const problems: string[] = [];
  if (config.expectedAccountId === PLACEHOLDER_ACCOUNT_ID) problems.push('expectedAccountId is still the destination-account placeholder');
  if (config.context.modelArn.includes('replace-me')) problems.push('context.modelArn is still a placeholder');
  // At least 1 text source. A source is configured (list and real URL), unset (empty list and
  // placeholder URL) or half-configured. Half-configured is always an error; with no configured
  // source, both are reported.
  const gitlabListed = config.context.gitlabProjects.length > 0;
  const gitlabRealUrl = !config.context.gitlabBaseUrl.includes('example.invalid');
  const confluenceListed = config.context.confluenceSpaces.length > 0;
  const confluenceRealUrl = !config.context.confluenceBaseUrl.includes('example.atlassian.net');
  const gitlabConfigured = gitlabListed && gitlabRealUrl;
  const confluenceConfigured = confluenceListed && confluenceRealUrl;
  const noSource = !gitlabConfigured && !confluenceConfigured;
  if (!gitlabConfigured && (noSource || gitlabListed || gitlabRealUrl)) {
    problems.push('GitLab text-source scope is not configured');
  }
  if (!confluenceConfigured && (noSource || confluenceListed || confluenceRealUrl)) {
    problems.push('Confluence text-source scope is not configured');
  }
  if (config.context.opsAlertEmail.endsWith('.invalid') || config.context.opsAlertEmail.includes('replace-me')) {
    problems.push('context.opsAlertEmail is still a placeholder');
  }
  if (problems.length === 0) return;
  // 1 problem keeps its bare message; several get a counted list.
  if (problems.length === 1) throw new Error(problems[0]);
  throw new Error(
    `deployment configuration is not ready for production - ${problems.length} fields still need destination facts:\n` +
      problems.map((p) => `  - ${p}`).join('\n'),
  );
}

export function assertExpectedAccount(config: DeploymentConfig, actualAccountId: string): void {
  if (!ACCOUNT_ID.test(actualAccountId)) throw new Error('AWS identity response did not contain a valid account ID');
  if (actualAccountId !== config.expectedAccountId) {
    throw new Error(`AWS account mismatch: expected ${config.expectedAccountId}, got ${actualAccountId}; refusing before CDK diff/deploy`);
  }
}

export function contextArguments(config: DeploymentConfig): string[] {
  const c = config.context as Record<string, unknown>;
  const args = ['--context', 'env=prod'];
  for (const { key, cli, emit } of CONTEXT_KEYS) {
    if (c[key] === undefined) continue;
    args.push('--context', `${cli ?? key}=${emit ? emit(c[key]) : String(c[key])}`);
  }
  return args;
}
