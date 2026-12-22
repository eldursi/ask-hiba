// Architecture test (D-313): the query role reads source status with BatchGetItem and the
// Spend stop with GetItem, and updates the counter with UpdateItem, without transactions.
// The grounding filter settings are pinned in architecture/guardrail-version.
import { describe, it, expect } from 'vitest';
import { type Template } from 'aws-cdk-lib/assertions';
import { EU_INFERENCE_REGIONS } from '../../infra/config.js';
import { synthRetrieval } from '../support/synth.js';

const template = (context: Record<string, unknown> = {}): Template => synthRetrieval(context);

describe('architecture: /query IAM + Guardrail', () => {
  // The cost guard is 1 strongly consistent GetItem plus 1 conditional UpdateItem, so no stack
  // grants the transaction action (least privilege). The last case pins the query role's actions.
  it('grants no dynamodb:TransactWriteItems', () => {
    expect(JSON.stringify(template().toJSON())).not.toContain('dynamodb:TransactWriteItems');
  });

  // The eu. profile routes to 6 EU Regions; the model grant names them, never `*`.
  it('grants foundation-model ARNs only in the EU_INFERENCE_REGIONS, with no wildcard Region', () => {
    const json = JSON.stringify(template().toJSON());
    expect(json).not.toContain('arn:aws:bedrock:*::foundation-model');
    for (const region of EU_INFERENCE_REGIONS) expect(json).toContain(`arn:aws:bedrock:${region}::foundation-model/*`);
    const regions = [...json.matchAll(/arn:aws:bedrock:([a-z0-9*-]+)::foundation-model/g)].map((m) => m[1]);
    expect(new Set(regions)).toEqual(new Set(EU_INFERENCE_REGIONS));
  });

  it('grants no status read when no source is configured', () => {
    const t = template();
    const policies = Object.entries(t.findResources('AWS::IAM::Policy')).filter(([id]) =>
      id.startsWith('QueryApiQueryFn'),
    );
    expect(JSON.stringify(policies)).not.toContain('dynamodb:BatchGetItem');
  });

  // No exact table, so no Query and no Scan. On the shared system state table each action is
  // limited to its key family: reads of source and Spend stop items; updates of count#* only.
  it('limits every system state table action to its key family, with no Query and no Scan', () => {
    const t = template({ gitlabProjects: 'team/repo', confluenceSpaces: 'ENG' });
    const json = JSON.stringify(t.toJSON());
    expect(json).not.toContain('dynamodb:Scan');
    expect(json).not.toContain('dynamodb:Query');
    const queryRole = Object.entries(t.findResources('AWS::IAM::Policy'))
      .filter(([id]) => id.startsWith('QueryApiQueryFn'))
      .flatMap(([, p]) => (p as any).Properties.PolicyDocument.Statement as any[]);
    const onStateTable = queryRole.filter((s) => JSON.stringify(s.Resource).includes('FreshnessTable'));
    const keysOf = (action: string) =>
      onStateTable
        .filter((s) => [s.Action].flat().includes(action))
        .map((s) => ({
          keys: Object.values(s.Condition ?? {})
            .map((c: any) => c['dynamodb:LeadingKeys'])
            .find(Array.isArray),
          nullCheck: s.Condition?.Null,
        }));
    expect(keysOf('dynamodb:BatchGetItem')).toEqual([
      { keys: ['source#gitlab', 'source#confluence'], nullCheck: { 'dynamodb:LeadingKeys': 'false' } },
    ]);
    expect(keysOf('dynamodb:GetItem')).toEqual([
      { keys: ['spend-stop'], nullCheck: { 'dynamodb:LeadingKeys': 'false' } },
    ]);
    expect(keysOf('dynamodb:UpdateItem')).toEqual([
      { keys: ['count#*'], nullCheck: { 'dynamodb:LeadingKeys': 'false' } },
    ]);
    const actions = new Set(onStateTable.flatMap((s) => [s.Action].flat()));
    expect(actions).toEqual(new Set(['dynamodb:BatchGetItem', 'dynamodb:GetItem', 'dynamodb:UpdateItem']));
  });
});
