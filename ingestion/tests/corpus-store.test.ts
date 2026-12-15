// The corpus store: conditional puts and deletes, the refusal shapes, listing and batch delete .
// The fake S3 throws the SDK's errors, so the store is checked against the shapes the SDK really raises.
import { S3ServiceException } from '@aws-sdk/client-s3';
import { describe, expect, it } from 'vitest';
import { CorpusStore } from '../aws/corpus-store.js';
import { PreconditionRefused } from '../core/errors.js';
import { conditionalConflict, FakeS3, md5Etag, preconditionFailed } from './support/fake-s3.js';

const bytes = (text: string) => new TextEncoder().encode(text);
const text = (data: Uint8Array | null) => new TextDecoder().decode(data!);
const fresh = () => { const s3 = new FakeS3(); return { s3, store: new CorpusStore(s3, 'corpus') }; };

describe('CorpusStore.put', () => {
  it('a second put with ifNoneMatch is refused and the first bytes stay', async () => {
    const { store } = fresh();
    await store.put('gitlab/g/p/a.md', bytes('one'), { ifNoneMatch: true });
    await expect(store.put('gitlab/g/p/a.md', bytes('two'), { ifNoneMatch: true })).rejects.toBeInstanceOf(PreconditionRefused);
    expect(text(await store.get('gitlab/g/p/a.md'))).toBe('one');
  });

  it('a put with ifMatch and a stale ETag is refused; with the current ETag it replaces the bytes', async () => {
    const { store } = fresh();
    const first = await store.put('k.md', bytes('one'), { ifNoneMatch: true });
    const second = await store.put('k.md', bytes('two'), { ifMatch: first });
    await expect(store.put('k.md', bytes('three'), { ifMatch: first })).rejects.toBeInstanceOf(PreconditionRefused);
    expect(text(await store.get('k.md'))).toBe('two');
    expect(second).toBe(md5Etag(bytes('two')));
  });

  it('returns the new ETag, which is the MD5 of the bytes', async () => {
    const { store } = fresh();
    expect(await store.put('k.md', bytes('hello'), { ifNoneMatch: true })).toBe('"5d41402abc4b2a76b9719d911017c592"');
  });

  it('sends If-None-Match: * for a new object and If-Match for a changed one, and never both', async () => {
    const { s3, store } = fresh();
    const first = await store.put('k.md', bytes('one'), { ifNoneMatch: true });
    await store.put('k.md', bytes('two'), { ifMatch: first });
    expect(s3.puts.map((p) => [p.IfNoneMatch, p.IfMatch])).toEqual([['*', undefined], [undefined, first]]);
  });

  it('sets the content type from the key', async () => {
    const { s3, store } = fresh();
    await store.put('a.md', bytes('x'), { ifNoneMatch: true });
    await store.put('a.md.metadata.json', bytes('{}'), { ifNoneMatch: true });
    await store.put('c/1.html', bytes('<p>'), { ifNoneMatch: true });
    expect(s3.puts.map((p) => p.ContentType)).toEqual(['text/markdown; charset=utf-8', 'application/json', 'text/html; charset=utf-8']);
  });

  it('refuses a key with no known content type', async () => {
    const { s3, store } = fresh();
    await expect(store.put('a.bin', bytes('x'), { ifNoneMatch: true })).rejects.toThrow(/content type/);
    expect(s3.puts).toEqual([]);
  });

  it('a 412, a 409 and a missing key under If-Match all raise PreconditionRefused with the key and status', async () => {
    const cases: [Error, number][] = [[preconditionFailed(), 412], [conditionalConflict(), 409]];
    for (const [error, status] of cases) {
      const { s3, store } = fresh();
      s3.failNextWrite = error;
      const refused = await store.put('k.md', bytes('x'), { ifNoneMatch: true }).catch((e: unknown) => e);
      expect(refused).toBeInstanceOf(PreconditionRefused);
      expect(refused).toMatchObject({ name: 'PreconditionRefused', key: 'k.md', status, cause: error });
    }
    const { store } = fresh();
    const gone = await store.put('absent.md', bytes('x'), { ifMatch: '"e"' }).catch((e: unknown) => e);
    expect(gone).toMatchObject({ name: 'PreconditionRefused', key: 'absent.md', status: 404 });
  });

  it('a refusal is found by name or by status, not by class', async () => {
    const byName = new S3ServiceException({ name: 'PreconditionFailed', $fault: 'client', $metadata: {} });
    const byStatus = new S3ServiceException({ name: 'Anything', $fault: 'client', $metadata: { httpStatusCode: 412 } });
    for (const error of [byName, byStatus]) {
      const { s3, store } = fresh();
      s3.failNextWrite = error;
      await expect(store.put('k.md', bytes('x'), { ifNoneMatch: true })).rejects.toBeInstanceOf(PreconditionRefused);
    }
  });

  it('any other S3 error passes through unchanged', async () => {
    const { s3, store } = fresh();
    s3.failNextWrite = preconditionFailed('SlowDown', 503);
    await expect(store.put('k.md', bytes('x'), { ifNoneMatch: true })).rejects.toMatchObject({ name: 'SlowDown' });
    const broken = new CorpusStore({ send: async () => { throw new S3ServiceException({ name: 'NoSuchBucket', $fault: 'client', $metadata: { httpStatusCode: 404 } }); } }, 'corpus');
    await expect(broken.put('k.md', bytes('x'), { ifMatch: '"e"' })).rejects.toMatchObject({ name: 'NoSuchBucket' });
  });
});

describe('CorpusStore.get and head', () => {
  it('a missing key reads as null on get and head', async () => {
    const { store } = fresh();
    expect(await store.get('absent.md')).toBeNull();
    expect(await store.head('absent.md')).toBeNull();
  });

  it('get returns the bytes and head returns the ETag', async () => {
    const { s3, store } = fresh();
    const etag = await store.put('k.md', bytes('hello'), { ifNoneMatch: true });
    expect(text(await store.get('k.md'))).toBe('hello');
    expect(await store.head('k.md')).toBe(etag);
    expect(s3.gets.every((g) => g.Bucket === 'corpus')).toBe(true);
  });

  it('another error on get or head passes through', async () => {
    const denied = () => new S3ServiceException({ name: 'AccessDenied', $fault: 'client', $metadata: { httpStatusCode: 403 } });
    const broken = new CorpusStore({ send: async () => { throw denied(); } }, 'corpus');
    await expect(broken.get('k.md')).rejects.toMatchObject({ name: 'AccessDenied' });
    await expect(broken.head('k.md')).rejects.toMatchObject({ name: 'AccessDenied' });
  });
});

describe('CorpusStore.delete', () => {
  it('deletes with the current ETag and refuses a stale one', async () => {
    const { s3, store } = fresh();
    const first = await store.put('k.md', bytes('one'), { ifNoneMatch: true });
    const current = await store.put('k.md', bytes('two'), { ifMatch: first });
    await expect(store.delete('k.md', { ifMatch: first })).rejects.toMatchObject({ name: 'PreconditionRefused', key: 'k.md', status: 412 });
    expect(s3.objects.has('k.md')).toBe(true);
    await store.delete('k.md', { ifMatch: current });
    expect(s3.objects.has('k.md')).toBe(false);
    expect(s3.deletes.map((d) => d.IfMatch)).toEqual([first, current]);
  });

  it('a conditional delete of a missing key is refused', async () => {
    const { store } = fresh();
    await expect(store.delete('absent.md', { ifMatch: '"e"' })).rejects.toMatchObject({ name: 'PreconditionRefused', status: 404 });
  });

  it('with no condition it deletes, sends no If-Match, and a missing key is fine', async () => {
    const { s3, store } = fresh();
    await store.put('k.md', bytes('one'), { ifNoneMatch: true });
    await store.delete('k.md');
    await store.delete('k.md');
    expect(s3.objects.has('k.md')).toBe(false);
    expect(s3.deletes.map((d) => d.IfMatch)).toEqual([undefined, undefined]);
  });

  it('a 409 on a conditional delete is refused, on an unconditional one it passes through', async () => {
    const { s3, store } = fresh();
    s3.failNextDelete = conditionalConflict();
    await expect(store.delete('k.md', { ifMatch: '"e"' })).rejects.toMatchObject({ name: 'PreconditionRefused', status: 409 });
    s3.failNextDelete = conditionalConflict();
    await expect(store.delete('k.md')).rejects.toMatchObject({ name: 'ConditionalRequestConflict' });
  });
});

describe('CorpusStore.listPrefix and deleteMany', () => {
  it('lists keys under a prefix page by page until the token is null', async () => {
    const { s3, store } = fresh();
    s3.pageSize = 2;
    for (const k of ['gitlab/a/1.md', 'gitlab/a/2.md', 'gitlab/a/3.md', 'gitlab/b/1.md']) await store.put(k, bytes(k), { ifNoneMatch: true });
    const first = await store.listPrefix('gitlab/a/', null);
    expect(first).toEqual({ keys: ['gitlab/a/1.md', 'gitlab/a/2.md'], next: '2' });
    expect(await store.listPrefix('gitlab/a/', first.next)).toEqual({ keys: ['gitlab/a/3.md'], next: null });
    expect(await store.listPrefix('none/', undefined)).toEqual({ keys: [], next: null });
  });

  it('an empty listing, which real S3 answers with no Contents field, is no keys', async () => {
    const store = new CorpusStore({ send: async () => ({}) } as never, 'corpus');
    expect(await store.listPrefix('p/')).toEqual({ keys: [], next: null });
  });

  it('deletes up to 1,000 keys in 1 call', async () => {
    const { s3, store } = fresh();
    const keys = Array.from({ length: 1000 }, (_, i) => `p/${i}.md`);
    for (const k of keys.slice(0, 3)) await store.put(k, bytes('x'), { ifNoneMatch: true });
    await store.deleteMany(keys);
    expect(s3.objects.size).toBe(0);
    expect(s3.deleteBatches.map((b) => b.length)).toEqual([1000]);
  });

  it('refuses more than 1,000 keys before any request, and an empty list sends none', async () => {
    const { s3, store } = fresh();
    await expect(store.deleteMany(Array.from({ length: 1001 }, (_, i) => `p/${i}.md`))).rejects.toThrow(/1,000/);
    await store.deleteMany([]);
    expect(s3.deleteBatches).toEqual([]);
  });

  it('a per-key error in the answer is raised, naming the key and the code', async () => {
    const { s3, store } = fresh();
    await store.put('p/a.md', bytes('x'), { ifNoneMatch: true });
    await store.put('p/b.md', bytes('x'), { ifNoneMatch: true });
    s3.deleteObjectsErrors.set('p/b.md', 'AccessDenied');
    await expect(store.deleteMany(['p/a.md', 'p/b.md'])).rejects.toThrow(/p\/b\.md.*AccessDenied/);
  });
});
