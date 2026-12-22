// Deploy-time model Region check. Extends assertEuModelArn (infra/config.ts), which
// only reads the geography prefix of a system-defined profile id. That rule cannot see where a
// profile actually routes, and a tagged application inference profile has a random id with no
// prefix at all. So the deploy tooling resolves every model ARN and refuses any destination region
// outside EU_INFERENCE_REGIONS (infra/config.ts). CDK synth never calls this: it stays AWS-free.
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { ENV, EU_INFERENCE_REGIONS, parseRerankerModelArn } from './config.js';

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

// Resolver interface. Contract: GetInferenceProfile returns `models[].modelArn`; the
// destination regions are the region segments of those model ARNs.
export interface ResolvedInferenceProfile {
  readonly modelArns: readonly string[];
}
export type InferenceProfileResolver = (arn: string) => ResolvedInferenceProfile;

export interface ModelUnderCheck {
  readonly name: string;
  readonly arn: string;
  // Bedrock Rerank exists in the EU only in eu-central-1, so a reranker foundation model sits there, not in
  // the stack Region: https://docs.aws.amazon.com/bedrock/latest/userguide/rerank-supported.html
  readonly reranker?: boolean;
}

export interface ModelRegionResult {
  readonly name: string;
  readonly arn: string;
  readonly destinations: readonly string[];
}

const BEDROCK_ARN = /^arn:aws:bedrock:([a-z0-9-]+):(\d*):([a-z-]+)\/(.+)$/;

const regionOf = (arn: string): string => {
  const match = BEDROCK_ARN.exec(arn);
  if (!match) throw new Error(`not a Bedrock ARN: ${arn}`);
  return match[1];
};

// Returns the destination regions of one model, or throws with the reason it is refused.
const destinationsOf = (
  model: ModelUnderCheck,
  resolve: InferenceProfileResolver,
  allowed: readonly string[],
): string[] => {
  const match = BEDROCK_ARN.exec(model.arn);
  const [region, kind, id] = match ? [match[1], match[3], match[4]] : ['', '', ''];
  let destinations: string[];
  if (kind === 'foundation-model') {
    destinations = [region];
    if (model.reranker) parseRerankerModelArn(model.arn, model.name);
    else if (region !== ENV.region) {
      throw new Error(`a foundation-model ARN must be in ${ENV.region}, in-region with the data (got ${region})`);
    }
  } else if (kind === 'guardrail-profile') {
    const documented = GUARDRAIL_PROFILE_DESTINATIONS[id]?.[region];
    if (!documented) throw new Error(`no documented EU destinations for guardrail profile ${id} from ${region}`);
    destinations = [...documented];
  } else if (kind === 'inference-profile' || kind === 'application-inference-profile') {
    destinations = [...new Set(resolve(model.arn).modelArns.map(regionOf))];
    if (destinations.length === 0) throw new Error('the profile resolved to no destination models');
  } else {
    throw new Error('cannot classify this ARN as a foundation model, inference profile or guardrail profile');
  }
  const outside = destinations.filter((r) => !allowed.includes(r));
  if (outside.length) throw new Error(`destination regions outside the allowed set: ${outside.join(', ')}`);
  return destinations.sort();
};

// Checks every model and names every refusal at once, so one run lists all the problems.
export const checkModelRegion = (
  models: readonly ModelUnderCheck[],
  resolve: InferenceProfileResolver,
  allowed: readonly string[] = EU_INFERENCE_REGIONS,
): ModelRegionResult[] => {
  const results: ModelRegionResult[] = [];
  const problems: string[] = [];
  for (const model of models) {
    try {
      results.push({ name: model.name, arn: model.arn, destinations: destinationsOf(model, resolve, allowed) });
    } catch (error) {
      problems.push(`${model.name} (${model.arn}): ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  if (problems.length) {
    throw new Error(
      `model Region check refused ${problems.length} model(s); allowed regions: ${allowed.join(', ')}\n` +
        problems.map((p) => `  - ${p}`).join('\n'),
    );
  }
  return results;
};

export const modelRegionReport = (results: readonly ModelRegionResult[]): string => {
  return results.map((r) => `${r.name}: ${r.arn}\n  destination regions: ${r.destinations.join(', ')}`).join('\n');
};

export const parseGetInferenceProfile = (json: string): ResolvedInferenceProfile => {
  const body = JSON.parse(json) as { models?: unknown };
  if (!Array.isArray(body.models) || body.models.some((m) => typeof m?.modelArn !== 'string')) {
    throw new Error('GetInferenceProfile response has no models[].modelArn list');
  }
  return { modelArns: body.models.map((m: { modelArn: string }) => m.modelArn) };
};

// Production implementation: the AWS CLI, as the other deploy scripts use (no Bedrock control-plane SDK
// dependency). Needs bedrock:GetInferenceProfile on each profile.
export const awsCliInferenceProfileResolver = (region: string): InferenceProfileResolver => {
  return (arn) =>
    parseGetInferenceProfile(
      execFileSync(
        'aws',
        [
          'bedrock',
          'get-inference-profile',
          '--inference-profile-identifier',
          arn,
          '--region',
          region,
          '--output',
          'json',
        ],
        { encoding: 'utf8' },
      ),
    );
};

// CLI for scripts/deploy-dev.sh: `tsx infra/model-region-check.ts <name>=<arn> [<name>=<arn> ...]`.
// A name starting with `reranker` marks a reranker ARN. Exits 1 on any refusal.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const models = process.argv.slice(2).map((pair) => {
      const at = pair.indexOf('=');
      if (at <= 0) throw new Error(`expected <name>=<arn>, got ${pair}`);
      const name = pair.slice(0, at);
      return { name, arn: pair.slice(at + 1), reranker: name.startsWith('reranker') };
    });
    if (models.length === 0) throw new Error('usage: model-region-check.ts <name>=<arn> [<name>=<arn> ...]');
    console.log(modelRegionReport(checkModelRegion(models, awsCliInferenceProfileResolver(ENV.region))));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
