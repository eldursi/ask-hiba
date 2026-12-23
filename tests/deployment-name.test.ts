// A dev branch copy: context `deploymentName` suffixes every fixed physical name, and without it every name stays
// exactly as production has it. The list of names below is read from the templates, not from the code.
import { describe, it, expect } from 'vitest';
import { Stack } from 'aws-cdk-lib';
import { buildApp } from '../infra/app.js';
import { DEPLOYMENT_NAME_MAX, parseDeploymentName } from '../infra/deployment-name.js';
import { NO_BUNDLING, TEST_EMBEDDING_MODEL_ARN, testOutdir } from './support/test-app.js';
import { PRODUCTION_CONTEXT } from './support/synth.js';

type Template = { Resources: Record<string, { Type: string; Properties?: Record<string, unknown> }> };
type Named = { kind: string; name: string; limit: number };

const NON_ANSWER_ARN = 'arn:aws:bedrock:eu-west-1:111122223333:inference-profile/eu.anthropic.other';

/** Synthesizes the app and returns each stack's template. */
const synth = (context: Record<string, unknown>): Record<string, Template> => {
  const app = buildApp(
    {
      ...NO_BUNDLING,
      embeddingModelArn: TEST_EMBEDDING_MODEL_ARN,
      ...PRODUCTION_CONTEXT,
      nonAnswerCheckModelArn: NON_ANSWER_ARN,
      ...context,
    },
    testOutdir(),
  );
  const out: Record<string, Template> = {};
  for (const stack of app.node.children.filter((c): c is Stack => Stack.isStack(c))) {
    out[stack.stackName] = app.synth().getStackByName(stack.stackName).template as Template;
  }
  return out;
};

/** Every fixed physical name in the templates, with the length limit of its AWS type. */
const fixedNames = (templates: Record<string, Template>): Named[] => {
  const found: Named[] = Object.keys(templates).map((name) => ({ kind: 'stack', name, limit: 128 }));
  const add = (kind: string, name: unknown, limit: number) => {
    // `AWS/...` namespaces belong to AWS and are the same in every copy.
    if (typeof name === 'string' && !name.startsWith('AWS/')) found.push({ kind, name, limit });
  };
  for (const template of Object.values(templates)) {
    for (const r of Object.values(template.Resources)) {
      const p = r.Properties ?? {};
      switch (r.Type) {
        case 'AWS::Bedrock::KnowledgeBase':
          add('knowledge base', p.Name, 100);
          break;
        case 'AWS::Bedrock::DataSource':
          add('data source', p.Name, 100);
          break;
        case 'AWS::Bedrock::Guardrail':
          add('guardrail', p.Name, 50);
          break;
        case 'AWS::Bedrock::ApplicationInferenceProfile':
          add('inference profile', p.InferenceProfileName, 64);
          break;
        case 'AWS::StepFunctions::StateMachine':
          add('state machine', p.StateMachineName, 80);
          break;
        case 'AWS::Logs::LogGroup':
          add('log group', p.LogGroupName, 512);
          break;
        case 'AWS::Logs::DeliverySource':
        case 'AWS::Logs::DeliveryDestination':
          add('log delivery', p.Name, 60);
          break;
        case 'AWS::Logs::QueryDefinition':
          add('query definition', p.Name, 255);
          break;
        case 'AWS::SSM::Parameter':
          add('parameter', p.Name, 1011);
          break;
        case 'AWS::ApiGateway::RestApi':
          add('api', p.Name, 255);
          break;
        case 'AWS::CE::AnomalyMonitor':
          add('anomaly monitor', p.MonitorName, 1024);
          break;
        case 'AWS::CE::AnomalySubscription':
          add('anomaly subscription', p.SubscriptionName, 1024);
          break;
        case 'AWS::CloudWatch::Alarm':
          add('metric namespace', p.Namespace, 255);
          break;
        case 'AWS::Logs::MetricFilter':
          for (const t of (p.MetricTransformations ?? []) as { MetricNamespace?: string }[])
            add('metric namespace', t.MetricNamespace, 255);
          break;
        case 'AWS::Lambda::Function':
          for (const v of Object.values(
            (p.Environment as { Variables?: Record<string, unknown> } | undefined)?.Variables ?? {},
          ))
            if (typeof v === 'string' && /^AskHiba\/Ingestion\/Sync/.test(v)) add('metric namespace', v, 255);
          break;
        case 'Custom::AWS': {
          const create = p.Create as string | { 'Fn::Join'?: [string, unknown[]] };
          const text =
            typeof create === 'string'
              ? create
              : (create['Fn::Join']?.[1] ?? []).filter((x) => typeof x === 'string').join('');
          const m = /"name":"([^"]+)"/.exec(text);
          if (m) add('guardrail', m[1], 50);
          break;
        }
        default:
      }
    }
  }
  return found;
};

const names = (templates: Record<string, Template>) => fixedNames(templates).map((n) => n.name);

/** The names production has today. Read from `cdk synth` before the change; a change here is a production change. */
const TODAY = [
  'AskHibaIngestionStack',
  'AskHibaRetrievalStack',
  'ask-hiba-docs',
  'ask-hiba-docs-gitlab-sem',
  'ask-hiba-docs-confluence-sem',
  'AskHibaIngestionStack-kb-logs',
  'AskHibaIngestionStack-index-source',
  'AskHibaIngestionStack-import-source',
  '/ask-hiba/audit-retrieval',
  'ask-hiba-input-output-guardrail',
  'ask-hiba-grounding-guardrail',
  'ask-hiba-query-api',
  '/ask-hiba/query-api-url',
  'ask-hiba unanswered questions (run for 7 days)',
  'ask-hiba-aws-services',
  'ask-hiba-anomalies',
  'AskHibaRetrievalStack-generation-5a9adfc2',
  'AskHibaRetrievalStack-non-answer-check-58d19f39',
  'AskHiba/Ingestion',
  'AskHiba/Ingestion/Sync',
  'AskHiba/Query',
  'AskHiba/CostControl',
];

describe('parseDeploymentName', () => {
  it('returns undefined when the context is absent or empty', () => {
    expect(parseDeploymentName(undefined)).toBeUndefined();
    expect(parseDeploymentName('')).toBeUndefined();
  });

  it('keeps a clean short name as it is', () => {
    expect(parseDeploymentName('feat-x')).toBe('feat-x');
  });

  it('sanitises to lower case letters, digits and single hyphens, and adds a hash so it stays unique', () => {
    const a = parseDeploymentName('feat/x')!;
    expect(a).toMatch(/^feat-x-[0-9a-f]{6}$/);
    expect(parseDeploymentName('Feat-X')).not.toBe('feat-x');
    expect(a).not.toBe(parseDeploymentName('feat-x'));
    expect(parseDeploymentName('a//b')).toMatch(/^a-b-[0-9a-f]{6}$/);
  });

  it('truncates a long name to the maximum and keeps two long names apart', () => {
    const one = parseDeploymentName('feature/a-very-long-branch-name-one')!;
    const two = parseDeploymentName('feature/a-very-long-branch-name-two')!;
    expect(one.length).toBeLessThanOrEqual(DEPLOYMENT_NAME_MAX);
    expect(two.length).toBeLessThanOrEqual(DEPLOYMENT_NAME_MAX);
    expect(one).not.toBe(two);
  });

  it('starts and ends with a letter or digit, and has no double hyphen (Knowledge Base name rule)', () => {
    for (const raw of ['-x-', '/x/', 'a--b', '9lives', '___a___']) {
      const n = parseDeploymentName(raw)!;
      expect(n).toMatch(/^[a-z0-9]([a-z0-9]|-(?!-))*[a-z0-9]$|^[a-z0-9]$/);
    }
  });

  it('fails on a name with no letter or digit', () => {
    expect(() => parseDeploymentName('///')).toThrow(/deploymentName/);
  });
});

describe('fixed physical names with and without deploymentName', () => {
  const production = synth({});

  it('without deploymentName every fixed name is the name production has today', () => {
    expect([...new Set(names(production))].sort()).toEqual([...TODAY].sort());
  });

  it('with deploymentName every fixed name carries the suffix and fits its limit', () => {
    for (const raw of ['feat-x', 'feature/a-very-long-branch-name-one']) {
      const suffix = parseDeploymentName(raw)!;
      const copy = fixedNames(synth({ deploymentName: raw }));
      expect(copy.length).toBe(fixedNames(production).length);
      for (const n of copy) {
        expect(n.name, `${n.kind} ${n.name}`).toContain(suffix);
        expect(n.name.length, `${n.kind} ${n.name}`).toBeLessThanOrEqual(n.limit);
      }
      // KB names allow a single hyphen between characters.
      for (const n of copy.filter((c) => c.kind === 'knowledge base' || c.kind === 'data source'))
        expect(n.name).toMatch(/^([0-9a-zA-Z][_-]?){1,100}$/);
    }
  });

  it('no base name is left in a copy (a new fixed name that skips the suffix fails here)', () => {
    const copy = JSON.stringify(synth({ deploymentName: 'feat-x' }));
    for (const base of TODAY) expect(copy, base).not.toContain(`"${base}"`);
  });

  it('two branch names share no fixed physical name', () => {
    const a = new Set(names(synth({ deploymentName: 'feat-a' })));
    const b = names(synth({ deploymentName: 'feat-b' }));
    expect(b.filter((n) => a.has(n))).toEqual([]);
    const long1 = new Set(names(synth({ deploymentName: 'feature/a-very-long-branch-name-one' })));
    const long2 = names(synth({ deploymentName: 'feature/a-very-long-branch-name-two' }));
    expect(long2.filter((n) => long1.has(n))).toEqual([]);
  });
});

describe('the production templates do not change', () => {
  it('an empty deploymentName synthesizes the same templates as no deploymentName', () => {
    expect(synth({ deploymentName: '' })).toEqual(synth({}));
  });
});
