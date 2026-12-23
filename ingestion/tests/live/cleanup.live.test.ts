// Opt-in live suite: the cleanup by prefix against real S3. It runs only with
//   ASK_HIBA_LIVE_BUCKET=<dev corpus bucket> AWS_PROFILE=<dev profile> pnpm exec vitest run ingestion/tests/live/cleanup
// and is skipped otherwise. The S3 client below puts every key under `live-test/<uuid>/`, a prefix no KB data
// source indexes, so the real cleanup code runs with its real keys (`gitlab/<scope>/`, `ingestion-state/...`)
// shifted into that prefix. The suite deletes every version and delete marker under it at the end.
// It needs s3:GetObject, s3:PutObject, s3:DeleteObject, s3:ListBucket, s3:ListBucketVersions, s3:DeleteObjectVersion.
// Why live: the batch size of 1,000 keys per DeleteObjects and the paging of ListObjectsV2 are S3's limits.
import { randomUUID } from 'node:crypto';
import {
  DeleteObjectsCommand,
  ListObjectVersionsCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { afterAll, describe, expect, it } from 'vitest';
import { CorpusStore } from '../../aws/corpus-store.js';
import type { S3Sender } from '../../aws/s3-conditional.js';
import { StateStore } from '../../aws/state-store.js';
import { cleanupByPrefix } from '../../core/cleanup-by-prefix.js';
import { emptyState, serializeState, stateKey } from '../../core/state.js';

const BUCKET = process.env.ASK_HIBA_LIVE_BUCKET;
const PREFIX = `live-test/${randomUUID()}/`;
const OBJECTS = 2500;

/** An S3 sender that moves every key and prefix under `PREFIX`, and counts the DeleteObjects calls. */
const shifted = (s3: S3Client): S3Sender & { batches: number[] } => {
  const batches: number[] = [];
  const send = async (command: { input: Record<string, unknown> }) => {
    const input = command.input as { Key?: string; Prefix?: string; Delete?: { Objects?: { Key?: string }[] } };
    if (input.Key !== undefined) input.Key = PREFIX + input.Key;
    if (input.Prefix !== undefined) input.Prefix = PREFIX + input.Prefix;
    if (input.Delete?.Objects) {
      for (const o of input.Delete.Objects) o.Key = PREFIX + o.Key!;
      batches.push(input.Delete.Objects.length);
    }
    const out = (await s3.send(command as never)) as { Contents?: { Key?: string }[] };
    if (command instanceof ListObjectsV2Command)
      for (const o of out.Contents ?? []) o.Key = o.Key!.slice(PREFIX.length);
    return out;
  };
  return { send: send as unknown as S3Sender['send'], batches };
};

describe.skipIf(!BUCKET)('cleanup by prefix on real S3', () => {
  const s3 = new S3Client({ region: process.env.AWS_REGION ?? 'eu-west-1' });

  afterAll(async () => {
    try {
      for (let token: string | undefined, keyMarker: string | undefined, more = true; more; ) {
        const page = await s3.send(
          new ListObjectVersionsCommand({
            Bucket: BUCKET,
            Prefix: PREFIX,
            KeyMarker: keyMarker,
            VersionIdMarker: token,
          }),
        );
        const objects = [...(page.Versions ?? []), ...(page.DeleteMarkers ?? [])].map((v) => ({
          Key: v.Key!,
          VersionId: v.VersionId!,
        }));
        if (objects.length > 0)
          await s3.send(new DeleteObjectsCommand({ Bucket: BUCKET, Delete: { Objects: objects, Quiet: true } }));
        more = page.IsTruncated === true;
        keyMarker = page.NextKeyMarker;
        token = page.NextVersionIdMarker;
      }
    } catch (e) {
      console.warn(`live-test clean-up of ${PREFIX} failed, delete it by hand: ${(e as Error).message}`);
    }
  });

  it('a removed scope of 2,500 objects is deleted in 3 batches, then its state file', async () => {
    const keys = Array.from({ length: OBJECTS }, (_, i) => `gitlab/live/removed/d${String(i).padStart(5, '0')}.md`);
    for (let i = 0; i < keys.length; i += 50) {
      await Promise.all(
        keys.slice(i, i + 50).map((Key) =>
          s3.send(
            new PutObjectCommand({
              Bucket: BUCKET,
              Key: PREFIX + Key,
              Body: Key,
              ContentType: 'text/markdown; charset=utf-8',
            }),
          ),
        ),
      );
    }
    const sender = shifted(s3);
    const states = new StateStore(sender, BUCKET!);
    await states.write('gitlab', 'live/removed', serializeState(emptyState('gitlab', 'live/removed')), null);

    const result = await cleanupByPrefix({
      source: 'gitlab',
      owner: 'import#live-test',
      allowlist: ['live/kept'],
      states,
      corpus: new CorpusStore(sender, BUCKET!),
      assertOwner: async () => {},
      clock: () => new Date(),
      remainingMs: () => 600_000,
      shouldStop: () => false,
      log: { info: (l) => console.log(l), error: (l) => console.error(l) },
    });

    expect(result).toEqual({ status: 'done', deferred: 0 });
    expect(sender.batches).toEqual([1000, 1000, 500]);
    const left = await s3.send(new ListObjectsV2Command({ Bucket: BUCKET, Prefix: PREFIX }));
    expect(left.KeyCount).toBe(0);
    expect(await states.read('gitlab', 'live/removed')).toEqual({ body: null });
    console.log(
      `LIVE-FACT cleanup: ${OBJECTS} objects deleted in batches ${sender.batches.join(', ')}; state file ${stateKey('gitlab', 'live/removed')} deleted last`,
    );
  }, 300_000);
});
