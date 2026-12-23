// Synthesizes the 2 target stacks for repo tests, and finds the query Lambda and IAM statements in a
// template. The query Lambda is the only function with CONVERSATION_TABLE_NAME; `queryLambda` requires
// exactly 1, so a rename cannot make a test silently check nothing.
import { expect } from 'vitest';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { buildIngestionStack } from '../../infra/ingestion-stack.js';
import { buildRetrievalStack } from '../../infra/retrieval-stack.js';
import { testApp } from './test-app.js';

export type Context = Record<string, unknown>;
export type Statement = { Effect?: string; Action: string | string[]; Resource: unknown; Condition?: unknown };
type Fn = {
  Properties: { Environment: { Variables: Record<string, unknown> }; Code: { S3Key: unknown }; Layers?: unknown };
};

/** A context with every key `parseProductionConfig` (infra/deployment-config.ts) requires. */
export const PRODUCTION_CONTEXT: Context = {
  modelArn: 'arn:aws:bedrock:eu-west-1:111122223333:inference-profile/eu.anthropic.test',
  dailyCap: '10',
  allowedOrigins: 'https://backstage.example.test',
  // Both sources set: FRESHNESS_REQUIRED_SOURCES derives from these (production names its sources).
  gitlabProjects: 'group/repo',
  gitlabBaseUrl: 'https://gitlab.example.test',
  confluenceSpaces: 'ENG',
  confluenceBaseUrl: 'https://example.atlassian.net',
  groundingThreshold: '0.7',
  numberOfResults: '12',
  suppressDeprecated: 'true',
  opsAlertEmail: 'ops@example.test',
};

/** Both stacks from 1 app, so the retrieval stack's cross-stack references resolve. */
export const synthStacks = (context: Context = {}, isProd = false) => {
  const app = testApp({ context });
  const ingestion = buildIngestionStack(app, isProd);
  const retrieval = buildRetrievalStack(app, ingestion, isProd);
  return {
    app,
    ingestion,
    retrieval,
    ingestionTemplate: Template.fromStack(ingestion),
    retrievalTemplate: Template.fromStack(retrieval),
  };
};

export const synthRetrieval = (context: Context = {}, isProd = false): Template => {
  const app = testApp({ context });
  return Template.fromStack(buildRetrievalStack(app, buildIngestionStack(app, isProd), isProd));
};

export const synthIngestion = (context: Context = {}, isProd = false): Template => {
  return Template.fromStack(buildIngestionStack(testApp({ context }), isProd));
};

/**
 * The Lambda properties of the importer Lambda of 1 source (ADR-0025): a Node.js function with the source name and
 * a request rate. Its handler is `index.handler`, like every bundled function, so the env tells the importer from
 * the cleanup function (no request rate) and the other Lambdas.
 */
export const importerProperties = (source: string) => ({
  Runtime: 'nodejs24.x',
  Handler: 'index.handler',
  Environment: Match.objectLike({
    Variables: Match.objectLike({ SOURCE_NAME: source, REQUESTS_PER_MINUTE: Match.anyValue() }),
  }),
});

export const queryLambda = (template: Template): Fn => {
  const fns = Object.values(template.findResources('AWS::Lambda::Function')).filter(
    (fn) => (fn as Fn).Properties?.Environment?.Variables?.CONVERSATION_TABLE_NAME !== undefined,
  );
  expect(fns, 'exactly one query Lambda in AskHibaRetrievalStack').toHaveLength(1);
  return fns[0] as Fn;
};

export const queryLambdaEnv = (template: Template): Record<string, unknown> =>
  queryLambda(template).Properties.Environment.Variables;

export const policyStatements = (template: Template): Statement[] => {
  return Object.values(template.findResources('AWS::IAM::Policy')).flatMap(
    (p) => p.Properties.PolicyDocument.Statement as Statement[],
  );
};

/**
 * The env as the deployed Lambda sees it. Unresolved CloudFormation values become placeholders:
 * compose checks that a name is present, not its value.
 */
export const asDeployedEnv = (vars: Record<string, unknown>): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(vars))
    out[name] = typeof value === 'string' ? value : `resolved-at-deploy-${name}`;
  return out;
};

/** True when an IAM resource string (with `*` wildcards) covers `arn`. */
export const grantCovers = (resource: unknown, arn: string): boolean =>
  typeof resource === 'string' &&
  new RegExp(
    `^${resource
      .split('*')
      .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
      .join('.*')}$`,
  ).test(arn);

// The grounding guardrail's AwsCustomResource calls (ADR-0008 amendment, D-291), parsed back from the
// template. CDK serialises each call as a JSON string; a CloudFormation token inside it (the account,
// a Region) becomes a Fn::Join part, rendered here as the placeholder TOKEN so the JSON parses.
export type SdkCall = {
  action: string;
  parameters: Record<string, unknown>;
  physicalResourceId?: unknown;
  outputPaths?: unknown;
  ignoreErrorCodesMatching?: string;
};
const renderJoin = (value: unknown): string => {
  if (typeof value === 'string') return value;
  const join = (value as { 'Fn::Join'?: [string, unknown[]] })['Fn::Join'];
  if (join) return join[1].map(renderJoin).join(join[0]);
  return 'TOKEN';
};
export const groundingGuardrailCalls = (
  template: Template,
): {
  logicalId: string;
  resource: Record<string, unknown>;
  create: SdkCall;
  update: SdkCall;
  delete: SdkCall;
} => {
  const found = Object.entries(template.findResources('Custom::AWS')).filter(([, r]) =>
    JSON.stringify(r).includes('createGuardrail'),
  );
  expect(found, 'exactly one grounding guardrail custom resource').toHaveLength(1);
  const [logicalId, r] = found[0];
  const resource = (r as { Properties: Record<string, unknown> }).Properties;
  const call = (key: string) => JSON.parse(renderJoin(resource[key])) as SdkCall;
  return { logicalId, resource, create: call('Create'), update: call('Update'), delete: call('Delete') };
};
