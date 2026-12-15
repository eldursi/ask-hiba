// The cleanup part of test_lambda_entry_points.py (the acceptance, finalisation and consumer parts are
// tested elsewhere): the Lambda body of the cleanup, with the AWS clients replaced. The environment holds exactly the
// variables the construct sets (infra/constructs/cleanup-source-construct.ts), so a body that read any other
// variable would fail here. The importer bodies moved to import-handlers.test.ts.
import { describe, expect, it, vi } from 'vitest';
import { loadAllowlist } from '../aws/allowlist.js';
import { run as runCleanup, type CleanupDeps } from '../handlers/cleanup-removed-content.js';
import { FakeDynamo } from './support/fake-dynamo.js';
import { FakeS3 } from './support/fake-s3.js';

describe('TestCleanupEntryPoint', () => {
  it('the source allowlist reaches the cleanup', async () => {
    const dynamo = new FakeDynamo();
    dynamo.items['lock#gitlab'] = { pk: 'lock#gitlab', lockOwner: 'import#exec-1', lockExpiresAt: '2999-01-01T00:00:00Z' };
    const env = { SOURCE_NAME: 'gitlab', S3_BUCKET: 'corpus', SYSTEM_STATE_TABLE_NAME: 'control' };
    const context = { awsRequestId: 'invocation-1', getRemainingTimeInMillis: () => 600_000 };
    const regions: string[] = [];
    const allowlist = vi.fn<typeof loadAllowlist>(() => ['group/project']);
    const cleanup = vi.fn<NonNullable<CleanupDeps['cleanup']>>(async () => ({ status: 'done' as const, deferred: 0 }));
    const out = await runCleanup({ source: 'gitlab', owner: 'import#exec-1' }, context, env, {
      loadAllowlist: allowlist,
      createClients: (region) => {
        regions.push(region);
        return { s3: new FakeS3(), dynamo: { send: dynamo.send } };
      },
      cleanup,
    });
    expect(out).toEqual({ status: 'done', deferred: 0 });
    expect(allowlist).toHaveBeenCalledOnce();
    expect(allowlist.mock.calls[0]![0]).toBe('allowed-projects.json');
    expect(cleanup.mock.calls[0]![0].allowlist).toEqual(['group/project']);
    expect(regions).toEqual(['eu-west-1']);
  });

  // Added: the Confluence cleanup reads the space list.
  it('the Confluence cleanup reads allowed-spaces.json', async () => {
    const allowlist = vi.fn(() => ['ENG']);
    const dynamo = new FakeDynamo();
    dynamo.items['lock#confluence'] = { pk: 'lock#confluence', lockOwner: 'import#e', lockExpiresAt: '2999-01-01T00:00:00Z' };
    await runCleanup({ source: 'confluence', owner: 'import#e' }, { awsRequestId: 'i', getRemainingTimeInMillis: () => 600_000 },
      { SOURCE_NAME: 'confluence', S3_BUCKET: 'corpus', SYSTEM_STATE_TABLE_NAME: 'control', AWS_REGION: 'eu-central-1', LAMBDA_TASK_ROOT: '/var/task' },
      { loadAllowlist: allowlist, createClients: () => ({ s3: new FakeS3(), dynamo: { send: dynamo.send } }), cleanup: async () => ({ status: 'done', deferred: 0 }) });
    expect(allowlist).toHaveBeenCalledWith('allowed-spaces.json', '/var/task');
  });
});
