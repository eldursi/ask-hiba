// The state store: 1 JSON state file per scope, written under an ETag chain. A write with a stale
// ETag is a `StateConflict`, which the scope run turns into `ScopeOwned`.
import { S3ServiceException } from '@aws-sdk/client-s3';
import { describe, expect, it } from 'vitest';
import { StateConflict, StateStore } from '../aws/state-store.js';
import { conditionalConflict, FakeS3, md5Etag, preconditionFailed } from './support/fake-s3.js';

const fresh = () => { const s3 = new FakeS3(); return { s3, store: new StateStore(s3, 'corpus') }; };
const names = async <T,>(gen: AsyncIterable<T>) => { const out: T[] = []; for await (const n of gen) out.push(n); return out; };

describe('StateStore read and write', () => {
  it('a missing state file reads as body null', async () => {
    expect(await fresh().store.read('gitlab', 'g/p')).toEqual({ body: null });
  });

  it('write then read round trips the body and the ETag', async () => {
    const { store } = fresh();
    const etag = await store.write('gitlab', 'g/p', '{"a":1}', null);
    expect(etag).toBe(md5Etag(new TextEncoder().encode('{"a":1}')));
    expect(await store.read('gitlab', 'g/p')).toEqual({ body: '{"a":1}', etag });
  });

  it('a write with a stale ETag raises StateConflict and the newer body stays', async () => {
    const { store } = fresh();
    const first = await store.write('gitlab', 'g/p', 'first', null);
    await store.write('gitlab', 'g/p', 'newer', first);
    const conflict = await store.write('gitlab', 'g/p', 'stale', first).catch((e: unknown) => e);
    expect(conflict).toBeInstanceOf(StateConflict);
    expect(conflict).toMatchObject({ name: 'StateConflict', source: 'gitlab', scope: 'g/p' });
    expect((await store.read('gitlab', 'g/p')).body).toBe('newer');
  });

  it('2 creators cannot both write a new state file: the second null-ETag write is refused', async () => {
    const { store } = fresh();
    await store.write('gitlab', 'g/p', 'first', null);
    await expect(store.write('gitlab', 'g/p', 'second', null)).rejects.toBeInstanceOf(StateConflict);
    expect((await store.read('gitlab', 'g/p')).body).toBe('first');
  });

  it('sends If-None-Match: * for a new file and If-Match for a later one, as application/json', async () => {
    const { s3, store } = fresh();
    const first = await store.write('gitlab', 'p', 'one', null);
    await store.write('gitlab', 'p', 'two', first);
    expect(s3.puts.map((p) => [p.IfNoneMatch, p.IfMatch, p.ContentType])).toEqual([
      ['*', undefined, 'application/json'],
      [undefined, first, 'application/json'],
    ]);
  });

  it('a 412, a 409 and a missing file under If-Match are all StateConflict', async () => {
    for (const error of [preconditionFailed(), conditionalConflict()]) {
      const { s3, store } = fresh();
      s3.failNextWrite = error;
      await expect(store.write('gitlab', 'p', 'x', null)).rejects.toBeInstanceOf(StateConflict);
    }
    await expect(fresh().store.write('gitlab', 'p', 'x', '"e"')).rejects.toBeInstanceOf(StateConflict);
  });

  it('any other S3 error passes through unchanged', async () => {
    const { s3, store } = fresh();
    s3.failNextWrite = preconditionFailed('SlowDown', 503);
    await expect(store.write('gitlab', 'p', 'x', null)).rejects.toMatchObject({ name: 'SlowDown' });
    const denied = new CorpusSender(new S3ServiceException({ name: 'AccessDenied', $fault: 'client', $metadata: { httpStatusCode: 403 } }));
    await expect(new StateStore(denied, 'corpus').read('gitlab', 'p')).rejects.toMatchObject({ name: 'AccessDenied' });
  });
});

describe('StateStore key and listStateFiles', () => {
  it('the key is ingestion-state/<source>/<encodeURIComponent(scope)>.json', async () => {
    const { s3, store } = fresh();
    await store.write('gitlab', 'a/b', 'one', null);
    await store.write('confluence', 'ENG', 'two', null);
    await store.write('gitlab', 'a/b-2', 'three', null);
    expect(new Set(s3.objects.keys())).toEqual(new Set([
      'ingestion-state/gitlab/a%2Fb.json',
      'ingestion-state/confluence/ENG.json',
      'ingestion-state/gitlab/a%2Fb-2.json',
    ]));
  });

  it('listStateFiles decodes a%2Fb to a/b and lists only that source', async () => {
    const { store } = fresh();
    await store.write('gitlab', 'a/b', 'one', null);
    await store.write('gitlab', 'c', 'two', null);
    await store.write('confluence', 'ENG', 'three', null);
    expect(await names(store.listStateFiles('gitlab'))).toEqual([{ scope: 'a/b' }, { scope: 'c' }]);
    expect(await names(store.listStateFiles('none'))).toEqual([]);
  });

  it('listStateFiles follows every page', async () => {
    const { s3, store } = fresh();
    s3.pageSize = 2;
    for (const scope of ['a', 'b', 'c', 'd', 'e']) await store.write('gitlab', scope, scope, null);
    expect(await names(store.listStateFiles('gitlab'))).toEqual(['a', 'b', 'c', 'd', 'e'].map((scope) => ({ scope })));
  });

  it('a listing with no Contents field, as real S3 answers for an empty prefix, is no scopes', async () => {
    expect(await names(new StateStore({ send: async () => ({}) } as never, 'corpus').listStateFiles('gitlab'))).toEqual([]);
  });
});

describe('StateStore.delete', () => {
  it('deletes with the current ETag and refuses a stale one with StateConflict', async () => {
    const { s3, store } = fresh();
    const first = await store.write('gitlab', 'a/b', 'one', null);
    const current = await store.write('gitlab', 'a/b', 'two', first);
    await store.write('gitlab', 'c', 'other', null);
    await expect(store.delete('gitlab', 'a/b', first)).rejects.toBeInstanceOf(StateConflict);
    await store.delete('gitlab', 'a/b', current);
    expect(await store.read('gitlab', 'a/b')).toEqual({ body: null });
    expect((await store.read('gitlab', 'c')).body).toBe('other');
    expect(s3.deletes.map((d) => d.IfMatch)).toEqual([first, current]);
  });

  it('a conditional delete of a missing file is StateConflict, and another error passes through', async () => {
    await expect(fresh().store.delete('gitlab', 'p', '"e"')).rejects.toBeInstanceOf(StateConflict);
    const { s3, store } = fresh();
    s3.failNextDelete = preconditionFailed('SlowDown', 503);
    await expect(store.delete('gitlab', 'p', '"e"')).rejects.toMatchObject({ name: 'SlowDown' });
  });
});

// The cleanup's 2 calls. A bad key is reported, not thrown; a refused delete is `false`.
describe('StateStore for the cleanup: listStateFiles and deleteIfMatch', () => {
  it('listStateFiles names each key that no scope writes and goes on', async () => {
    const { s3, store } = fresh();
    s3.pageSize = 2;
    await store.write('gitlab', 'a/b', 'one', null);
    for (const key of ['ingestion-state/gitlab/readme.txt', 'ingestion-state/gitlab/.json', 'ingestion-state/gitlab/a/b.json', 'ingestion-state/gitlab/%E0%A4%A.json']) {
      s3.objects.set(key, { body: new Uint8Array(), etag: '"e"' });
    }
    expect(await names(store.listStateFiles('gitlab'))).toEqual([
      { invalidKey: 'ingestion-state/gitlab/%E0%A4%A.json' }, { invalidKey: 'ingestion-state/gitlab/.json' }, { scope: 'a/b' },
      { invalidKey: 'ingestion-state/gitlab/a/b.json' }, { invalidKey: 'ingestion-state/gitlab/readme.txt' },
    ]);
  });

  it('deleteIfMatch: true when deleted, false when refused or gone, and another error passes through', async () => {
    const { s3, store } = fresh();
    const first = await store.write('gitlab', 'p', 'one', null);
    const current = await store.write('gitlab', 'p', 'two', first);
    expect(await store.deleteIfMatch('gitlab', 'p', first)).toBe(false);
    expect(await store.deleteIfMatch('gitlab', 'p', current)).toBe(true);
    expect(await store.deleteIfMatch('gitlab', 'p', current)).toBe(false);
    s3.failNextDelete = preconditionFailed('SlowDown', 503);
    await expect(store.deleteIfMatch('gitlab', 'p', current)).rejects.toMatchObject({ name: 'SlowDown' });
  });
});

/** An S3 sender whose every call throws one error. */
class CorpusSender {
  constructor(private readonly error: Error) {}
  readonly send = (async () => { throw this.error; }) as unknown as FakeS3['send'];
}
