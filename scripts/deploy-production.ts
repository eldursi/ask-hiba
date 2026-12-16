#!/usr/bin/env node
// deploy-production.ts: the only production deploy path (DEPLOYER.md).
// `validate` checks the config shape; `review` checks the live account, the `project` cost tag
// and model Region check,
// runs `cdk diff` and writes a review artifact that binds the synthesized templates (M8(c)); `deploy` runs only in GitLab CI and only for the
// revision, config hash, account, stacks and template hash that artifact names. A laptop deploys dev only.
import { execFileSync } from 'node:child_process';
import { GetIndexCommand, S3VectorsClient } from '@aws-sdk/client-s3vectors';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { contextArguments, assertDeployableProductionConfig, assertExpectedAccount, readDeploymentConfig, type DeploymentConfig } from '../infra/deployment-config.js';
import { ACCOUNT_ID, COST_TAG_KEY } from '../infra/config.js';
import { assertGroundingGuardrail, liveGuardrailProblems } from './grounding-guardrail-check.js';
import { awsCliInferenceProfileResolver, checkModelRegion, guardrailProfileArn, modelRegionReport } from '../infra/model-region-check.js';

type Command = 'validate' | 'review' | 'deploy';
export interface ReviewArtifact { readonly version: 1; readonly revision: string; readonly configSha256: string; readonly accountId: string; readonly targetStacks: readonly string[]; readonly templatesSha256: string; }

function usage(): never {
  throw new Error('Usage: deploy-production.ts <validate|review|deploy> --config <path> [--review-output <path>|--review-input <path>]');
}

export function option(args: string[], name: string): string | undefined {
  const index = args.indexOf(name);
  if (index === -1) return undefined;
  if (!args[index + 1] || args[index + 1].startsWith('--')) throw new Error(`${name} requires a value`);
  return args[index + 1];
}

function revision(): string {
  const value = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  if (!/^[0-9a-f]{40}$/.test(value)) throw new Error('could not determine the checked-out git revision');
  return value;
}

function assertedAccountId(region: string): string {
  let output: string;
  try { output = execFileSync('aws', ['sts', 'get-caller-identity', '--region', region, '--output', 'json'], { encoding: 'utf8' }); } catch {
    throw new Error('AWS identity is not resolvable; refusing before CDK can change anything');
  }
  let account: unknown;
  try { account = JSON.parse(output).Account; } catch { throw new Error('AWS identity response was not valid JSON'); }
  if (typeof account !== 'string' || !ACCOUNT_ID.test(account)) throw new Error('AWS identity response did not contain a valid account ID');
  return account;
}

function assertIdentity(config: DeploymentConfig): void {
  const actual = assertedAccountId(config.region);
  assertExpectedAccount(config, actual);
}

function writeReview(path: string, artifact: ReviewArtifact): void {
  writeFileSync(path, `${JSON.stringify(artifact, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
}

export function readReview(path: string): ReviewArtifact {
  let value: unknown;
  try { value = JSON.parse(readFileSync(path, 'utf8')); } catch { throw new Error(`${path} is not a valid review artifact`); }
  if (!value || typeof value !== 'object') throw new Error(`${path} is not a review artifact`);
  const artifact = value as Partial<ReviewArtifact>;
  if (artifact.version !== 1 || typeof artifact.revision !== 'string' || typeof artifact.configSha256 !== 'string' ||
    typeof artifact.accountId !== 'string' || !Array.isArray(artifact.targetStacks) ||
    typeof artifact.templatesSha256 !== 'string' || !/^[0-9a-f]{64}$/.test(artifact.templatesSha256)) throw new Error(`${path} has an unsupported review artifact shape`);
  return artifact as ReviewArtifact;
}

export function assertReviewed(artifact: ReviewArtifact, configSha256: string, config: DeploymentConfig): void {
  if (artifact.revision !== revision()) throw new Error('review artifact was created for a different git revision');
  if (artifact.configSha256 !== configSha256) throw new Error('review artifact was created for different deployment configuration');
  if (artifact.accountId !== config.expectedAccountId || artifact.targetStacks.join(',') !== config.targetStacks.join(',')) {
    throw new Error('review artifact target does not match deployment configuration');
  }
}

// M8(c): the review binds the synthesized CloudFormation templates. The hash covers the top-level
// `*.template.json` files of the CDK output folder, in sorted name order, each as name + SHA-256 of its
// bytes. It leaves out asset folders, `manifest.json` and `tree.json`: a template names every asset by
// content hash, so a changed asset changes its template, and the manifest holds paths and versions
// that do not describe what CloudFormation receives.
export function templatesSha256(dir: string): string {
  const names = readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.template.json'))
    .map((entry) => entry.name)
    .sort();
  if (names.length === 0) throw new Error(`no CloudFormation template found in ${dir}; the synth step produced nothing to bind`);
  const hash = createHash('sha256');
  for (const name of names) hash.update(`${name}\0${createHash('sha256').update(readFileSync(join(dir, name))).digest('hex')}\n`);
  return hash.digest('hex');
}

export function assertTemplatesMatch(artifact: ReviewArtifact, actual: string): void {
  if (artifact.templatesSha256 !== actual) {
    throw new Error(`the synthesized templates differ from the reviewed templates (reviewed ${artifact.templatesSha256}, now ${actual}); run the review job again and approve the new diff`);
  }
}

const CDK_OUT = 'cdk.out';

// Synthesizes the target stacks with the deployment context into a fresh folder, then hashes it.
// A fresh folder keeps a stale template from an earlier run out of the hash.
function synthesizedTemplatesSha256(config: DeploymentConfig): string {
  rmSync(CDK_OUT, { recursive: true, force: true });
  execFileSync('pnpm', ['exec', 'cdk', 'synth', '--quiet', ...config.targetStacks, ...contextArguments(config), '--output', CDK_OUT], { stdio: 'inherit' });
  return templatesSha256(CDK_OUT);
}

// The cost-tag rule of `deploy-dev.sh --checks`, check 8. Without an Active
// `project` cost-allocation tag both budgets match no spend, so the monthly stop cannot fire. AWS lists
// the tag only after tagged resources exist, so a first deploy only warns. `status` is undefined when
// the read failed (for example a role that may not read Billing data): that proves nothing, so it warns.
interface CostTagVerdict { readonly level: 'pass' | 'warn' | 'fail'; readonly message: string; }
export function costTagVerdict(status: string | undefined, stacksExist: boolean): CostTagVerdict {
  const where = `Billing, Cost allocation tags, User-defined (the management account in an Organization)`;
  if (status === 'Active') return { level: 'pass', message: `cost-allocation tag ${COST_TAG_KEY} is Active` };
  if (status === undefined) {
    return { level: 'warn', message: `cost-allocation tag ${COST_TAG_KEY}: status could not be read (ce list-cost-allocation-tags failed); check it in ${where}` };
  }
  if (stacksExist) {
    return { level: 'fail', message: `cost-allocation tag ${COST_TAG_KEY} is not Active: the budgets match no spend and the monthly stop cannot fire. Activate ${COST_TAG_KEY} in ${where}; see DEPLOYER.md step 10` };
  }
  return { level: 'warn', message: `cost-allocation tag ${COST_TAG_KEY} is not Active (first deploy: no stack exists yet); activate it after the first deploy in ${where}` };
}

function readCostTagStatus(): string | undefined {
  try {
    const out = execFileSync('aws', ['ce', 'list-cost-allocation-tags', '--tag-keys', COST_TAG_KEY, '--region', 'us-east-1', '--output', 'json'],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    const status: unknown = JSON.parse(out).CostAllocationTags?.[0]?.Status;
    return typeof status === 'string' ? status : '';
  } catch { return undefined; }
}

/** A stack whose first create rolled back holds no deployed resources, so the review checks treat it as a
 * first deploy. Every other status counts as deployed, so the checks fail closed. */
export function isDeployedStatus(status: string): boolean {
  return status !== 'ROLLBACK_COMPLETE';
}

function stackExists(name: string, region: string): boolean {
  try {
    const status = execFileSync('aws', ['cloudformation', 'describe-stacks', '--stack-name', name, '--region', region,
      '--query', 'Stacks[0].StackStatus', '--output', 'text'],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    return isDeployedStatus(status);
  } catch { return false; }
}

function assertCostTag(config: DeploymentConfig): void {
  const verdict = costTagVerdict(readCostTagStatus(), config.targetStacks.some((name) => stackExists(name, config.region)));
  if (verdict.level === 'fail') throw new Error(verdict.message);
  console.log(`${verdict.level.toUpperCase()} ${verdict.message}`);
}

// Review path: the live grounding guardrail of an existing stack. It only warns, because a stack that
// predates D-291 still has the old guardrail and the reviewed change is what fixes it; the deploy step
// (assertGroundingGuardrail) is the one that fails. A first deploy has no guardrail to read yet.
export async function reportGroundingGuardrail(config: DeploymentConfig): Promise<void> {
  if (!stackExists('RagRetrievalStack', config.region)) {
    console.log('WARN grounding guardrail: no RagRetrievalStack yet (first deploy); the deploy step reads it back');
    return;
  }
  const problems = await liveGuardrailProblems(config.region, config.context.groundingThreshold);
  console.log(problems.length === 0 ? 'PASS grounding guardrail: Standard tier, published version READY'
    : `WARN grounding guardrail of the live stack: ${problems.join('; ')}`);
}

// Hybrid search runs only on an ENHANCED index; on a CLASSIC index every full-text query is
// rejected. CloudFormation has no index-mode property and AWS CLI 2.36 hides the field, so the
// mode is read with the SDK. `mode` is undefined when no index could be read. On a first deploy the
// stack creates the index in a new vector bucket, which defaults to ENHANCED, so that only warns.
export function indexModeVerdict(mode: string | undefined, stackExists: boolean): CostTagVerdict {
  if (mode === 'ENHANCED') return { level: 'pass', message: 'vector index mode is ENHANCED (hybrid search can run)' };
  if (mode === undefined && !stackExists) {
    return { level: 'warn', message: 'vector index mode: no index yet (first deploy); a new vector bucket defaults to ENHANCED. Run deploy:review again after the deploy' };
  }
  const shown = mode ?? 'unreadable';
  return { level: 'fail', message: `vector index mode is ${shown}, not ENHANCED: hybrid search would fail. Change it in place with the S3 Vectors UpdateIndexMode API (no re-ingestion); see DEPLOYER.md` };
}

function vectorIndexArn(region: string): string | undefined {
  try {
    const out = execFileSync('aws', ['cloudformation', 'list-stack-resources', '--stack-name', 'RagIngestionStack', '--region', region,
      '--query', "StackResourceSummaries[?ResourceType=='AWS::S3Vectors::Index'].PhysicalResourceId", '--output', 'text'],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    return out.startsWith('arn:') ? out : undefined;
  } catch { return undefined; }
}

async function assertIndexMode(config: DeploymentConfig): Promise<void> {
  const indexArn = vectorIndexArn(config.region);
  let mode: string | undefined;
  if (indexArn) {
    try {
      mode = (await new S3VectorsClient({ region: config.region }).send(new GetIndexCommand({ indexArn }))).index?.indexMode;
    } catch { mode = undefined; }
  }
  const verdict = indexModeVerdict(mode, stackExists('RagIngestionStack', config.region));
  if (verdict.level === 'fail') throw new Error(verdict.message);
  console.log(`${verdict.level.toUpperCase()} ${verdict.message}`);
}

// Resolve every model ARN and refuse any destination region outside the allowed set,
// before CDK runs. Prints each model's destination regions for the reviewer.
function assertModelRegion(config: DeploymentConfig): void {
  const c = config.context;
  const models = [
    { name: 'modelArn', arn: c.modelArn },
    ...(c.nonAnswerCheckModelArn ? [{ name: 'nonAnswerCheckModelArn', arn: c.nonAnswerCheckModelArn }] : []),
    // The guardrails may route through the EU guardrail profile (Standard tier).
    { name: 'guardrailProfile', arn: guardrailProfileArn(config.region, config.expectedAccountId) },
  ];
  console.log(modelRegionReport(checkModelRegion(models, awsCliInferenceProfileResolver(config.region))));
}

function runCdk(command: 'diff' | 'deploy', config: DeploymentConfig): void {
  const args = ['cdk', command, ...config.targetStacks, ...contextArguments(config)];
  if (command === 'deploy') args.push('--require-approval', 'never'); // GitLab's protected manual job is the approval gate.
  execFileSync('pnpm', ['exec', ...args], { stdio: 'inherit' });
}

// Every refusal before the review branch throws synchronously (the tests rely on it); only the review
// and deploy branches return a promise, because the index-mode and guardrail reads are SDK calls.
export function main(args: string[]): void | Promise<void> {
  const command = args[0] as Command | undefined;
  if (!command || !['validate', 'review', 'deploy'].includes(command)) usage();
  // Refuse the thing that can be refused for free, FIRST: a gate that needs nothing must not queue
  // behind one that needs credentials, and here a test reaches it without a config or AWS session.
  if (command === 'deploy' && process.env.GITLAB_CI !== 'true') {
    throw new Error('production deploy is GitLab CI only');
  }
  const configPath = option(args, '--config');
  if (!configPath) usage();
  const { config, sha256 } = readDeploymentConfig(resolve(configPath));
  if (command === 'validate') {
    console.log(`Deployment configuration is structurally valid (sha256 ${sha256}).`);
    console.log('Operational placeholders are intentionally rejected by review/deploy until destination facts are supplied.');
    return;
  }
  assertDeployableProductionConfig(config);
  assertIdentity(config);
  if (command === 'review') {
    const reviewOutput = option(args, '--review-output');
    if (!reviewOutput) usage();
    return (async () => {
      assertCostTag(config);
      await assertIndexMode(config);
      await reportGroundingGuardrail(config);
      assertModelRegion(config);
      runCdk('diff', config);
      writeReview(resolve(reviewOutput), { version: 1, revision: revision(), configSha256: sha256, accountId: config.expectedAccountId, targetStacks: config.targetStacks, templatesSha256: synthesizedTemplatesSha256(config) });
    })();
  }
  const reviewInput = option(args, '--review-input');
  if (!reviewInput) usage();
  const review = readReview(resolve(reviewInput));
  assertReviewed(review, sha256, config);
  assertTemplatesMatch(review, synthesizedTemplatesSha256(config));
  return deployAndReadBack(config);
}

// CloudFormation cannot see the grounding tier (D-291): prove after the deploy that Bedrock kept it.
export async function deployAndReadBack(config: DeploymentConfig): Promise<void> {
  runCdk('deploy', config);
  await assertGroundingGuardrail(config.region, config.context.groundingThreshold);
}

// Run only when this file IS the entry point, so a test can import it without running a deploy.
// `pnpm run deploy:*` passes the script path as argv[1], so comparing the resolved file URL keeps
// every existing invocation working; a test importing the module matches nothing and runs nothing.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  // Print only the refusal message: each refusal is a safety property and says what to do, and a
  // stack trace hides that line. main() still THROWS (or rejects), which is what the tests assert against.
  // exitCode, not exit(): exit() can truncate a pending stdout write (runCdk streams through it).
  const refuse = (error: unknown): void => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  };
  try {
    void Promise.resolve(main(process.argv.slice(2))).catch(refuse);
  } catch (error) {
    refuse(error);
  }
}
