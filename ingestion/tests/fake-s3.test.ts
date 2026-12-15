// The fake S3 is only worth having if it fails the way S3 fails. These tests pin its error shapes to the SDK's
// `S3ServiceException` (name and HTTP status, as the SDK deserializer builds them) and its ETag to the MD5 of the
// bytes (a single PUT into an SSE-S3 bucket).
import {
  DeleteObjectCommand, DeleteObjectsCommand, GetObjectCommand, HeadObjectCommand, ListObjectsV2Command, NoSuchKey, NotFound,
  PutObjectCommand, S3ServiceException,
} from '@aws-sdk/client-s3';
import { describe, expect, it } from 'vitest';
import { conditionalConflict, FakeS3, md5Etag, preconditionFailed } from './support/fake-s3.js';

const bytes = (text: string) => new TextEncoder().encode(text);
const put = (s3: FakeS3, Key: string, text: string, extra: object = {}) =>
  s3.send(new PutObjectCommand({ Bucket: 'b', Key, Body: bytes(text), ...extra }));
const thrown = async (call: Promise<unknown>): Promise<S3ServiceException> => {
  try { await call; } catch (e) { return e as S3ServiceException; }
  throw new Error('the call did not throw');
};

describe('FakeS3 errors have the SDK shape', () => {
  it('a refused condition is an S3ServiceException named PreconditionFailed with status 412', () => {
    const error = preconditionFailed();
    expect(error).toBeInstanceOf(S3ServiceException);
    expect(error).toMatchObject({ name: 'PreconditionFailed', $fault: 'client', $metadata: { httpStatusCode: 412 } });
  });

  it('a conflicting conditional request is an S3ServiceException named ConditionalRequestConflict with status 409', () => {
    const error = conditionalConflict();
    expect(error).toBeInstanceOf(S3ServiceException);
    expect(error).toMatchObject({ name: 'ConditionalRequestConflict', $fault: 'client', $metadata: { httpStatusCode: 409 } });
  });

  it('a missing key is NoSuchKey on GET and NotFound on HEAD, both S3ServiceExceptions with status 404', async () => {
    const s3 = new FakeS3();
    const onGet = await thrown(s3.send(new GetObjectCommand({ Bucket: 'b', Key: 'k' })));
    const onHead = await thrown(s3.send(new HeadObjectCommand({ Bucket: 'b', Key: 'k' })));
    expect(onGet).toBeInstanceOf(NoSuchKey);
    expect(onGet).toBeInstanceOf(S3ServiceException);
    expect(onGet).toMatchObject({ name: 'NoSuchKey', $metadata: { httpStatusCode: 404 } });
    expect(onHead).toBeInstanceOf(NotFound);
    expect(onHead).toBeInstanceOf(S3ServiceException);
    expect(onHead).toMatchObject({ name: 'NotFound', $metadata: { httpStatusCode: 404 } });
  });

  it('a write that loses its condition throws the 412 shape', async () => {
    const s3 = new FakeS3();
    await put(s3, 'k', 'one');
    const error = await thrown(put(s3, 'k', 'two', { IfNoneMatch: '*' }));
    expect(error).toBeInstanceOf(S3ServiceException);
    expect(error).toMatchObject({ name: 'PreconditionFailed', $metadata: { httpStatusCode: 412 } });
  });
});

describe('FakeS3 behaviour', () => {
  it('the ETag of a single PUT is the quoted MD5 of the bytes', async () => {
    const s3 = new FakeS3();
    const out = await put(s3, 'k', 'hello');
    expect(out.ETag).toBe('"5d41402abc4b2a76b9719d911017c592"');
    expect(out.ETag).toBe(md5Etag(bytes('hello')));
    expect((await s3.send(new HeadObjectCommand({ Bucket: 'b', Key: 'k' }))).ETag).toBe(out.ETag);
  });

  it('If-None-Match refuses an existing key, If-Match a stale ETag; If-Match on a missing key is NoSuchKey', async () => {
    const s3 = new FakeS3();
    const first = (await put(s3, 'k', 'one', { IfNoneMatch: '*' })).ETag!;
    await expect(put(s3, 'k', 'two', { IfNoneMatch: '*' })).rejects.toMatchObject({ name: 'PreconditionFailed' });
    await expect(put(s3, 'k', 'two', { IfMatch: '"stale"' })).rejects.toMatchObject({ name: 'PreconditionFailed' });
    await put(s3, 'k', 'two', { IfMatch: first });
    await expect(put(s3, 'other', 'x', { IfMatch: first })).rejects.toMatchObject({ name: 'NoSuchKey', $metadata: { httpStatusCode: 404 } });
  });

  it('If-Match on a delete refuses a stale ETag and a missing key; no condition deletes anything', async () => {
    const s3 = new FakeS3();
    const etag = (await put(s3, 'k', 'one')).ETag!;
    await expect(s3.send(new DeleteObjectCommand({ Bucket: 'b', Key: 'k', IfMatch: '"stale"' }))).rejects.toMatchObject({ name: 'PreconditionFailed' });
    await s3.send(new DeleteObjectCommand({ Bucket: 'b', Key: 'k', IfMatch: etag }));
    expect(s3.objects.has('k')).toBe(false);
    await expect(s3.send(new DeleteObjectCommand({ Bucket: 'b', Key: 'k', IfMatch: etag }))).rejects.toMatchObject({ name: 'NoSuchKey' });
    await s3.send(new DeleteObjectCommand({ Bucket: 'b', Key: 'k' }));
  });

  it('lists by prefix with continuation tokens', async () => {
    const s3 = new FakeS3();
    s3.pageSize = 2;
    for (const k of ['p/a', 'p/b', 'p/c', 'q/a']) await put(s3, k, k);
    const first = await s3.send(new ListObjectsV2Command({ Bucket: 'b', Prefix: 'p/' }));
    expect(first.Contents!.map((o) => o.Key)).toEqual(['p/a', 'p/b']);
    expect(first.IsTruncated).toBe(true);
    const second = await s3.send(new ListObjectsV2Command({ Bucket: 'b', Prefix: 'p/', ContinuationToken: first.NextContinuationToken }));
    expect(second.Contents!.map((o) => o.Key)).toEqual(['p/c']);
    expect(second.IsTruncated).toBe(false);
  });

  it('DeleteObjects removes up to 1,000 keys, refuses more, and reports per-key errors', async () => {
    const s3 = new FakeS3();
    for (const k of ['a', 'b', 'c']) await put(s3, k, k);
    s3.deleteObjectsErrors.set('b', 'AccessDenied');
    const out = await s3.send(new DeleteObjectsCommand({ Bucket: 'b', Delete: { Objects: ['a', 'b'].map((Key) => ({ Key })), Quiet: true } }));
    expect(out.Errors).toEqual([{ Key: 'b', Code: 'AccessDenied' }]);
    expect([...s3.objects.keys()].sort()).toEqual(['b', 'c']);
    const many = Array.from({ length: 1001 }, (_, i) => ({ Key: `k${i}` }));
    await expect(s3.send(new DeleteObjectsCommand({ Bucket: 'b', Delete: { Objects: many } }))).rejects.toMatchObject({ name: 'MalformedXML' });
  });

  it('a lost answer stores the write, then throws the error to the caller once', async () => {
    const s3 = new FakeS3();
    s3.loseNextWriteResponse = new S3ServiceException({ name: 'InternalError', $fault: 'server', $metadata: { httpStatusCode: 500 }, message: 'lost' });
    expect(await thrown(put(s3, 'k', 'stored'))).toMatchObject({ name: 'InternalError' });
    expect(s3.objects.get('k')?.etag).toBe(md5Etag(bytes('stored')));
    expect((await put(s3, 'k', 'next')).ETag).toBe(md5Etag(bytes('next')));
  });
});
