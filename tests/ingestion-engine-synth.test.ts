// Both importers run the shared importer code, deployed once per source. Each
// importer has its own role with only its own prefixes, secret and lock key, and its own alarm.
import { describe, it, expect } from 'vitest';
import { synthIngestion } from './support/synth.js';

const GITLAB_STATE = 'ingestion-state/gitlab/';
const CONFLUENCE_STATE = 'ingestion-state/confluence/';

type Resource = { Type: string; Properties: Record<string, unknown> };

const resources = (
  synthIngestion({ gitlabProjects: 'team/repo-a', confluenceSpaces: 'ENG' }).toJSON() as {
    Resources: Record<string, Resource>;
  }
).Resources;
// The role's default policy, found by its id prefix: policy ids may change without replacing state.
const policyOf = (fnId: string): Resource | undefined =>
  Object.entries(resources).find(
    ([id, r]) =>
      r.Type === 'AWS::IAM::Policy' && id.startsWith(`${fnId.replace(/[0-9A-F]{8}$/, '')}ServiceRoleDefaultPolicy`),
  )?.[1];

// An importer is the importer Lambda whose environment names its source.
const importerId = (source: string): string => {
  const ids = Object.entries(resources)
    .filter(
      ([id, r]) =>
        r.Type === 'AWS::Lambda::Function' &&
        /^(GitLab|Confluence)ImportFn/.test(id) &&
        (r.Properties.Environment as { Variables: Record<string, unknown> }).Variables.SOURCE_NAME === source,
    )
    .map(([id]) => id);
  expect(ids, `1 importer for ${source}`).toHaveLength(1);
  return ids[0]!;
};

const IMPORTERS = [
  {
    source: 'gitlab',
    fn: importerId('gitlab'),
    alarm: 'GitLabImportErrorsAlarm',
    prefixes: ['/gitlab/*', `/${GITLAB_STATE}*`],
    secret: 'GitlabToken',
    otherPrefix: '/confluence/*',
    otherState: CONFLUENCE_STATE,
  },
  {
    source: 'confluence',
    fn: importerId('confluence'),
    alarm: 'ConfluenceImportErrorsAlarm',
    prefixes: ['/confluence/*', `/${CONFLUENCE_STATE}*`],
    secret: 'ConfluenceToken',
    otherPrefix: '/gitlab/*',
    otherState: GITLAB_STATE,
  },
] as const;

describe('shared importer code: one deployment per source', () => {
  for (const e of IMPORTERS) {
    describe(e.source, () => {
      const fn = resources[e.fn];
      const policy = JSON.stringify(policyOf(e.fn)?.Properties ?? {});

      it('has its runtime, handler, timeout and environment source name', () => {
        expect(fn?.Type).toBe('AWS::Lambda::Function');
        expect(fn?.Properties.Runtime).toBe('nodejs24.x'); // ADR-0025
        expect(fn?.Properties.Handler).toBe('index.handler'); // the bundled entry file exports `handler`
        expect(fn?.Properties.Timeout).toBe(900); // the Lambda maximum, 15 minutes
        const vars = (fn?.Properties.Environment as { Variables: Record<string, unknown> } | undefined)?.Variables;
        expect(vars?.SOURCE_NAME).toBe(e.source);
      });

      it('has its own role, granted only its own prefixes, secret and lock key', () => {
        expect(JSON.stringify(fn?.Properties.Role)).toContain(e.fn.replace(/[0-9A-F]{8}$/, 'ServiceRole'));
        for (const prefix of e.prefixes) expect(policy).toContain(prefix);
        expect(policy).not.toContain(e.otherPrefix);
        // Only its own sync state: not the shared prefix, not the other source's state object.
        expect(policy).not.toContain('/ingestion-state/*');
        expect(policy).not.toContain(e.otherState);
        expect(policy).toContain(e.secret);
        expect(policy).toContain(`"lock#${e.source}"`);
        expect(policy).not.toContain(`lock#${e.source === 'gitlab' ? 'confluence' : 'gitlab'}`);
      });

      // The importer calls GetObject and HeadObject (s3:GetObject), PutObject and DeleteObject, each conditional.
      // ListBucket has no prefix condition: S3 answers a GET or HEAD of a missing key with 404 only to a caller
      // that may list the bucket, and a HEAD request carries no prefix.
      it('lists the bucket and only gets, puts and deletes objects on its prefixes: no other S3 action', () => {
        const doc = policyOf(e.fn)!.Properties.PolicyDocument as {
          Statement: { Action: string | string[]; Resource: unknown; Condition?: unknown }[];
        };
        const s3 = doc.Statement.filter((st) => [st.Action].flat().some((a) => a.startsWith('s3:')));
        expect(
          s3.map((st) => ({
            actions: [st.Action].flat().sort(),
            resource: JSON.stringify(st.Resource),
            condition: st.Condition,
          })),
        ).toEqual([
          { actions: ['s3:ListBucket'], resource: expect.not.stringContaining('/*'), condition: undefined },
          {
            actions: ['s3:DeleteObject', 's3:GetObject', 's3:PutObject'],
            resource: expect.any(String),
            condition: undefined,
          },
        ]);
        expect(s3[1]!.Resource as unknown[]).toHaveLength(e.prefixes.length);
        for (const prefix of e.prefixes) expect(JSON.stringify(s3[1]!.Resource)).toContain(prefix);
      });

      it('keeps its own errors alarm', () => {
        const alarm = Object.entries(resources).find(
          ([id, r]) => r.Type === 'AWS::CloudWatch::Alarm' && id.startsWith(e.alarm),
        );
        expect(alarm, `no ${e.alarm}`).toBeDefined();
        expect(JSON.stringify(alarm![1].Properties.Dimensions)).toContain(e.fn);
      });
    });
  }

  // The importer compares the S3 ETag with the MD5 of the body. That holds only for SSE-S3 (AES256) and
  // single-part uploads; SSE-KMS or a multipart upload gives an ETag that is not an MD5. Versioning keeps the state objects.
  it('the corpus bucket is SSE-S3 and versioned (ETag = MD5)', () => {
    const buckets = Object.values(resources).filter(
      (r) =>
        r.Type === 'AWS::S3::Bucket' &&
        JSON.stringify(r.Properties).includes('AES256') &&
        (r.Properties.VersioningConfiguration as { Status?: string } | undefined)?.Status === 'Enabled',
    );
    expect(buckets).toHaveLength(1);
    expect(JSON.stringify(buckets[0]!.Properties.BucketEncryption)).not.toContain('aws:kms');
  });

  // With the dev source mock, the importers read the mock's secrets, so the stack creates no real token secret.
  // Without the mock, both real secrets exist, also for a source with no configured projects or spaces.
  it('creates the 2 real token secrets without the source mock, and none with it', () => {
    const realSecrets = (r: Record<string, Resource>) =>
      Object.entries(r)
        .filter(([id, res]) => res.Type === 'AWS::SecretsManager::Secret' && /^(GitlabToken|ConfluenceToken)/.test(id))
        .map(([id]) => id.replace(/[0-9A-F]{8}$/, ''));
    expect(realSecrets(resources).sort()).toEqual(['ConfluenceToken', 'GitlabToken']);
    expect(
      realSecrets((synthIngestion({}).toJSON() as { Resources: Record<string, Resource> }).Resources).sort(),
    ).toEqual(['ConfluenceToken', 'GitlabToken']);
    const mocked = (
      synthIngestion({ gitlabProjects: 'team/repo-a', confluenceSpaces: 'ENG', sourceMock: 'true' }).toJSON() as {
        Resources: Record<string, Resource>;
      }
    ).Resources;
    expect(realSecrets(mocked)).toEqual([]);
    expect(
      Object.entries(mocked).filter(
        ([id, res]) => res.Type === 'AWS::SecretsManager::Secret' && id.startsWith('SourceMock'),
      ),
    ).toHaveLength(2);
  });

  it('no importer writes a DynamoDB item: no exact index exists (D-268)', () => {
    for (const { fn } of IMPORTERS) {
      const policy = JSON.stringify(policyOf(fn)!.Properties);
      expect(policy).not.toMatch(/dynamodb:(PutItem|UpdateItem|DeleteItem|BatchWriteItem)/);
    }
  });

  it('ImportSource invokes exactly these two importers; IndexSource invokes none', () => {
    const machines = Object.entries(resources).filter(([, r]) => r.Type === 'AWS::StepFunctions::StateMachine');
    expect(machines).toHaveLength(2);
    for (const [id, machine] of machines) {
      const definition = JSON.stringify(machine.Properties.DefinitionString);
      const targets = [...new Set(definition.match(/[A-Za-z]*ImportFn[0-9A-F]{8}\b/g) ?? [])].sort();
      expect(targets, id).toEqual(id.startsWith('ImportSource') ? IMPORTERS.map((e) => e.fn).sort() : []);
    }
  });
});
