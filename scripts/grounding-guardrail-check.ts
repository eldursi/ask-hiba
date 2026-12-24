// Post-deploy read-back of the grounding guardrail. The guardrail is made by an
// AwsCustomResource on the Standard tier, and CloudFormation cannot see the tier. So the deploy script
// reads the published version the query Lambda calls and checks it. The AWS CLI 2.36 hides the `tier`
// field of get-guardrail, so the read uses the SDK.
import { execFileSync } from 'node:child_process';
import { BedrockClient, GetGuardrailCommand, type GetGuardrailCommandOutput } from '@aws-sdk/client-bedrock';
import { EU_GUARDRAIL_PROFILE_ID } from '../infra/config.js';
import { RETRIEVAL_STACK } from '../infra/deployment-config.js';

type GuardrailRead = Pick<
  GetGuardrailCommandOutput,
  'version' | 'status' | 'contextualGroundingPolicy' | 'crossRegionDetails'
>;

/** The problems of a GetGuardrail response for the grounding guardrail. Empty means ok. */
export const groundingGuardrailProblems = (
  response: GuardrailRead | undefined,
  expectedThreshold: number,
): string[] => {
  if (!response) return ['no guardrail was returned'];
  const problems: string[] = [];
  if (!response.version || response.version === 'DRAFT')
    problems.push(`version is ${response.version ?? 'missing'}: the Lambda must call a numbered version`);
  if (response.status !== 'READY') problems.push(`status is ${response.status ?? 'missing'}, not READY`);
  const policy = response.contextualGroundingPolicy;
  const tier = policy?.tier?.tierName;
  if (tier === undefined) problems.push('contextual grounding tier is missing');
  else if (tier !== 'STANDARD') problems.push(`contextual grounding tier is ${tier}, not STANDARD`);
  const filters = policy?.filters ?? [];
  if (filters.length !== 1) problems.push(`expected exactly 1 filter, found ${filters.length}`);
  else {
    const [filter] = filters;
    if (filter.type !== 'GROUNDING') problems.push(`filter type is ${filter.type}, not GROUNDING`);
    if (filter.action !== 'BLOCK') problems.push(`filter action is ${filter.action}, not BLOCK`);
    if (filter.enabled !== true) problems.push('filter is not enabled');
    if (filter.threshold !== expectedThreshold)
      problems.push(`filter threshold is ${filter.threshold}, expected ${expectedThreshold}`);
  }
  const profile = response.crossRegionDetails?.guardrailProfileId;
  if (profile !== EU_GUARDRAIL_PROFILE_ID)
    problems.push(`cross-Region profile is ${profile ?? 'missing'}, expected ${EU_GUARDRAIL_PROFILE_ID}`);
  return problems;
};

/** Reads, then judges. A read that throws is a problem, never a pass. */
export const readBackProblems = async (
  read: () => Promise<GuardrailRead>,
  expectedThreshold: number,
): Promise<string[]> => {
  let response: GuardrailRead;
  try {
    response = await read();
  } catch (error) {
    return [`the grounding guardrail could not be read: ${error instanceof Error ? error.message : String(error)}`];
  }
  return groundingGuardrailProblems(response, expectedThreshold);
};

const aws = (args: string[]): string =>
  execFileSync('aws', [...args, '--output', 'json'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

/** GUARDRAIL_ID and GUARDRAIL_VERSION of the query Lambda (the function with CONVERSATION_TABLE_NAME)
 * in the retrieval stack (default AskHibaRetrievalStack; a dev branch copy passes its own name), found through the stack's resources. */
export const queryLambdaGuardrail = (region: string, stackName = RETRIEVAL_STACK): { id: string; version: string } => {
  const names = JSON.parse(
    aws([
      'cloudformation',
      'list-stack-resources',
      '--stack-name',
      stackName,
      '--region',
      region,
      '--query',
      "StackResourceSummaries[?ResourceType=='AWS::Lambda::Function'].PhysicalResourceId",
    ]),
  ) as string[];
  for (const name of names) {
    const env = (JSON.parse(
      aws([
        'lambda',
        'get-function-configuration',
        '--function-name',
        name,
        '--region',
        region,
        '--query',
        'Environment.Variables',
      ]),
    ) ?? {}) as Record<string, string>;
    if (env.CONVERSATION_TABLE_NAME === undefined) continue;
    if (!env.GUARDRAIL_ID || !env.GUARDRAIL_VERSION)
      throw new Error('the query Lambda has no GUARDRAIL_ID or GUARDRAIL_VERSION');
    return { id: env.GUARDRAIL_ID, version: env.GUARDRAIL_VERSION };
  }
  throw new Error(`no query Lambda (a function with CONVERSATION_TABLE_NAME) found in ${stackName}`);
};

/** Reads the live guardrail the query Lambda calls. It reads the version explicitly: without one, GetGuardrail returns DRAFT. */
export const liveGuardrailProblems = (
  region: string,
  expectedThreshold: number,
  stackName = RETRIEVAL_STACK,
): Promise<string[]> => {
  return readBackProblems(async () => {
    const { id, version } = queryLambdaGuardrail(region, stackName);
    return new BedrockClient({ region }).send(
      new GetGuardrailCommand({ guardrailIdentifier: id, guardrailVersion: version }),
    );
  }, expectedThreshold);
};

/** Throws one message that lists every problem. */
export const assertGroundingGuardrail = async (
  region: string,
  expectedThreshold: number,
  stackName = RETRIEVAL_STACK,
): Promise<void> => {
  const problems = await liveGuardrailProblems(region, expectedThreshold, stackName);
  if (problems.length > 0) {
    throw new Error(`grounding guardrail read-back failed: ${problems.join('; ')}`);
  }
  console.log(
    'PASS grounding guardrail: published version READY, Standard tier, 1 GROUNDING filter (BLOCK, enabled), EU profile',
  );
};
