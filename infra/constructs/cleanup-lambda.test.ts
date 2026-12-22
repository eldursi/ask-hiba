// The cleanup function of each source (infra/constructs/cleanup-lambda.ts): its IAM permissions, and its
// bundled allowlist. The importer's own lists: importer-lambda.test.ts.
import { describe, it, expect } from 'vitest';
import { synthIngestion } from '../../tests/support/synth.js';
import { coldStart, synth } from '../../tests/support/bundled-synth.js';

type IamResource = { Type: string; Properties: Record<string, unknown> };
const resources = (
  synthIngestion({ gitlabProjects: 'group/project', confluenceSpaces: 'ENG' }).toJSON() as {
    Resources: Record<string, IamResource>;
  }
).Resources;

describe('removed-scope cleanup functions', () => {
  for (const source of ['gitlab', 'confluence'] as const) {
    it(`${source} has only the permissions needed for its own cleanup`, () => {
      // The cleanup function is the Node.js function with a source name and no request rate (the importer has one).
      const fn = Object.values(resources).find(
        (r) =>
          r.Type === 'AWS::Lambda::Function' &&
          r.Properties.Runtime === 'nodejs24.x' &&
          (r.Properties.Environment as { Variables?: Record<string, unknown> })?.Variables?.SOURCE_NAME === source &&
          (r.Properties.Environment as { Variables?: Record<string, unknown> })?.Variables?.REQUESTS_PER_MINUTE ===
            undefined,
      );
      expect(fn).toBeDefined();
      expect(fn!.Properties.Timeout).toBe(900);
      const role = (fn!.Properties.Role as { 'Fn::GetAtt': [string, string] })['Fn::GetAtt'][0];
      const policy = JSON.stringify(
        Object.values(resources).filter(
          (r) => r.Type === 'AWS::IAM::Policy' && JSON.stringify(r.Properties.Roles).includes(role),
        ),
      );
      expect(policy).toContain(`/${source}/*`);
      // Lists both prefixes; reads, writes the owner mark of (PutObject) and deletes state files; only deletes corpus objects.
      expect(policy).toContain(`ingestion-state/${source}/*`);
      const statements = Object.values(resources)
        .filter((r) => r.Type === 'AWS::IAM::Policy' && JSON.stringify(r.Properties.Roles).includes(role))
        .flatMap(
          (r) =>
            (
              r.Properties.PolicyDocument as {
                Statement: { Action: string | string[]; Resource: unknown; Condition?: unknown }[];
              }
            ).Statement,
        );
      const list = statements.find((st) => JSON.stringify(st.Action) === '"s3:ListBucket"')!;
      expect(JSON.stringify(list.Condition)).toContain(`ingestion-state/${source}/`);
      expect(JSON.stringify(list.Condition)).toContain(`"${source}/`);
      const objects = statements.filter((st) =>
        [st.Action].flat().some((a) => a.startsWith('s3:') && a !== 's3:ListBucket'),
      );
      const allActions = objects.flatMap((st) => [st.Action].flat()).sort();
      expect(new Set(allActions)).toEqual(new Set(['s3:GetObject', 's3:PutObject', 's3:DeleteObject']));
      // Get and Put only on the state prefix; the corpus prefix is only deleted (least privilege).
      for (const st of objects) {
        const text = JSON.stringify(st.Resource);
        const actions = [st.Action].flat();
        if (actions.includes('s3:GetObject') || actions.includes('s3:PutObject')) {
          expect(text).toContain(`ingestion-state/${source}/*`);
          expect(text.replace(`ingestion-state/${source}/*`, '')).not.toContain(`/${source}/*`);
        } else {
          expect(actions).toEqual(['s3:DeleteObject']);
        }
      }
      expect(
        objects.some(
          (st) =>
            JSON.stringify(st.Resource).includes(`"/${source}/*`) ||
            (JSON.stringify(st.Resource).includes(`/${source}/*`) &&
              !JSON.stringify(st.Resource).includes('ingestion-state')),
        ),
      ).toBe(true);
      expect(policy).toContain(`lock#${source}`);
      expect(policy).not.toContain(`lock#${source === 'gitlab' ? 'confluence' : 'gitlab'}`);
      expect(policy).not.toContain(`/${source === 'gitlab' ? 'confluence' : 'gitlab'}/*`);
      expect(policy).not.toContain('secretsmanager:');
      expect(policy).not.toContain('bedrock:');
      expect(policy).not.toContain('dynamodb:PutItem');
      expect(policy).not.toContain('dynamodb:Query');
      // Cleanup only reads the source lock: it writes and deletes no table item.
      expect(policy).not.toContain('dynamodb:DeleteItem');
    });
  }
});

// ADR-0010 trust boundary: the cleanup function bundles the same list and fails the same way without it (a list that removes
// everything must never be assumed).
describe('the cleanup function allowlist', () => {
  it('fails at cold start without the bundled list', () => {
    const { bundleDir, template } = synth({ gitlabProjects: 'team/a', confluenceSpaces: 'ENG' });
    const cleanup = Object.values(template.Resources).find(
      (r) =>
        r.Type === 'AWS::Lambda::Function' &&
        r.Properties.Environment?.Variables?.SOURCE_NAME === 'gitlab' &&
        r.Properties.Environment.Variables.REQUESTS_PER_MINUTE === undefined,
    )!;
    const run = coldStart(bundleDir(cleanup), 'allowed-projects.json', null, {
      SOURCE_NAME: 'gitlab',
      S3_BUCKET: 'b',
      SYSTEM_STATE_TABLE_NAME: 't',
    });
    expect(run.out).toContain('ConfigError');
    expect(run.out).toContain('allowed-projects.json');
  });
});
