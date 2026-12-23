// Opt-in live suite: the conditional-write behaviour of the corpus and state stores against real S3. It runs only with
//   ASK_HIBA_LIVE_BUCKET=<dev corpus bucket> AWS_PROFILE=<dev profile> pnpm exec vitest run ingestion/tests/live/s3
// and is skipped otherwise. Every object sits under `live-test/<uuid>/`, a prefix no KB data source indexes, and the
// suite deletes every version and delete marker under it at the end. It needs s3:GetObject, s3:PutObject,
// s3:DeleteObject, s3:ListBucket and, for the clean-up of versions, s3:ListBucketVersions and s3:DeleteObjectVersion.
// Why live: the fake encodes our reading of S3's answers. Only S3 shows that it is right.
// Each test prints a line `LIVE-FACT <n>: ...` with the real error name and status. Copy them into the notes of the run.
import { createHash, randomUUID } from 'node:crypto';
import {
  DeleteObjectCommand,
  DeleteObjectsCommand,
  ListObjectVersionsCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { afterAll, describe, expect, it } from 'vitest';
import { CorpusStore } from '../../aws/corpus-store.js';
import { PreconditionRefused } from '../../core/errors.js';

const BUCKET = process.env.ASK_HIBA_LIVE_BUCKET;
const PREFIX = `live-test/${randomUUID()}/`;
const bytes = (text: string) => new TextEncoder().encode(text);
const md5Etag = (data: Uint8Array) => `"${createHash('md5').update(data).digest('hex')}"`;

describe.skipIf(!BUCKET)('corpus and state stores on real S3', () => {
  const s3 = new S3Client({ region: process.env.AWS_REGION ?? 'eu-west-1' });
  const store = new CorpusStore(s3, BUCKET!);
  const key = (name: string) => `${PREFIX}${name}`;

  /** The raw SDK error (name and status) of a request, to record what S3 really answers. */
  const rawFailure = async (call: Promise<unknown>) => {
    try {
      await call;
    } catch (e) {
      const { name, $metadata } = e as { name: string; $metadata?: { httpStatusCode?: number } };
      return { name, status: $metadata?.httpStatusCode };
    }
    return null;
  };
  const rawPut = (Key: string, body: string, condition: { IfMatch?: string; IfNoneMatch?: string }) =>
    s3.send(
      new PutObjectCommand({ Bucket: BUCKET, Key, Body: bytes(body), ContentType: 'application/json', ...condition }),
    );
  const fact = (n: number, text: string) => console.log(`LIVE-FACT ${n}: ${text}`);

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

  it('1: a single-PUT ETag equals the MD5 of the bytes (SSE-S3 bucket)', async () => {
    const body = bytes('# live test\n\nhello\n');
    const etag = await store.put(key('md5.md'), body, { ifNoneMatch: true });
    expect(etag).toBe(md5Etag(body));
    expect(await store.head(key('md5.md'))).toBe(etag);
    fact(1, `put ETag ${etag} equals the quoted MD5 of the bytes`);
  });

  it('2: If-None-Match fails with 412 on an existing object and succeeds after a delete marker', async () => {
    const k = key('none-match.md');
    const one = await store.put(k, bytes('one'), { ifNoneMatch: true });
    const raw = await rawFailure(rawPut(k, 'two', { IfNoneMatch: '*' }));
    expect(raw).toEqual({ name: 'PreconditionFailed', status: 412 });
    await expect(store.put(k, bytes('two'), { ifNoneMatch: true })).rejects.toMatchObject({
      name: 'PreconditionRefused',
      status: 412,
    });
    await store.delete(k, { ifMatch: one });
    expect(await store.head(k)).toBeNull();
    await store.put(k, bytes('three'), { ifNoneMatch: true });
    fact(
      2,
      `If-None-Match on an existing object: ${raw!.name} ${raw!.status}; after delete (delete marker) the put succeeded`,
    );
  });

  it('3: If-Match with a stale ETag fails with 412; on a deleted object it fails with 404 or 409 (recorded)', async () => {
    const k = key('if-match.md');
    const first = await store.put(k, bytes('one'), { ifNoneMatch: true });
    const second = await store.put(k, bytes('two'), { ifMatch: first });
    const stale = await rawFailure(rawPut(k, 'three', { IfMatch: first }));
    expect(stale).toEqual({ name: 'PreconditionFailed', status: 412 });
    await store.delete(k, { ifMatch: second });
    const onDeleted = await rawFailure(rawPut(k, 'four', { IfMatch: second }));
    expect(onDeleted).not.toBeNull();
    expect([404, 409]).toContain(onDeleted!.status);
    const viaStore = await store.put(k, bytes('four'), { ifMatch: second }).catch((e: unknown) => e);
    expect(viaStore).toBeInstanceOf(PreconditionRefused);
    fact(
      3,
      `If-Match stale: ${stale!.name} ${stale!.status}; If-Match on a deleted object: ${onDeleted!.name} ${onDeleted!.status}`,
    );
  });

  it('4: a conditional delete with If-Match works and refuses a stale ETag', async () => {
    const k = key('delete.md');
    const first = await store.put(k, bytes('one'), { ifNoneMatch: true });
    const current = await store.put(k, bytes('two'), { ifMatch: first });
    const stale = await rawFailure(s3.send(new DeleteObjectCommand({ Bucket: BUCKET, Key: k, IfMatch: first })));
    expect(stale).toEqual({ name: 'PreconditionFailed', status: 412 });
    expect(await store.head(k)).toBe(current);
    await store.delete(k, { ifMatch: current });
    expect(await store.head(k)).toBeNull();
    const onMissing = await rawFailure(s3.send(new DeleteObjectCommand({ Bucket: BUCKET, Key: k, IfMatch: current })));
    fact(
      4,
      `If-Match delete with a stale ETag: ${stale!.name} ${stale!.status}; If-Match delete of a missing object: ${onMissing ? `${onMissing.name} ${onMissing.status}` : 'succeeded'}`,
    );
    await expect(store.delete(k, { ifMatch: current })).rejects.toBeInstanceOf(PreconditionRefused);
  });

  it('5: 2 writers on 1 state key with the same ETag: exactly 1 wins', async () => {
    const outcomes: string[] = [];
    for (let round = 0; round < 5; round += 1) {
      const k = key(`two-writers-${round}.json`);
      const first = await store.put(k, bytes('{"n":0}'), { ifNoneMatch: true });
      const results = await Promise.allSettled(
        ['a', 'b'].map((w) => store.put(k, bytes(`{"writer":"${w}"}`), { ifMatch: first })),
      );
      const won = results.filter((r) => r.status === 'fulfilled');
      const lost = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
      expect(won).toHaveLength(1);
      expect(lost).toHaveLength(1);
      expect(lost[0]!.reason).toBeInstanceOf(PreconditionRefused);
      outcomes.push(String((lost[0]!.reason as PreconditionRefused).status));
    }
    fact(5, `exactly 1 of 2 writers won in each of 5 rounds; the loser's status per round: ${outcomes.join(', ')}`);
  });

  it('a missing key reads as null, and list, batch delete and head agree with the objects', async () => {
    expect(await store.get(key('absent.md'))).toBeNull();
    expect(await store.head(key('absent.md'))).toBeNull();
    const names = ['batch/a.md', 'batch/b.md', 'batch/c.md'].map(key);
    for (const k of names) await store.put(k, bytes(k), { ifNoneMatch: true });
    expect((await store.listPrefix(key('batch/'))).keys).toEqual(names);
    await store.deleteMany(names);
    expect((await store.listPrefix(key('batch/'))).keys).toEqual([]);
  });
});
