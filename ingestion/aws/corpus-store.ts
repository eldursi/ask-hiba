// The corpus bucket as the scope run sees it: conditional writes and deletes, so a late or concurrent writer
// cannot replace newer bytes. A refused condition raises `PreconditionRefused`. The adopt rule
// (an object that already holds the bytes we meant to write) is not here: the scope run applies it,
// with `head` and the MD5 of its own bytes. An ETag is passed on exactly as S3 returns it, in double quotes.
import {
  DeleteObjectCommand, DeleteObjectsCommand, GetObjectCommand, HeadObjectCommand, ListObjectsV2Command, PutObjectCommand,
} from '@aws-sdk/client-s3';
import { PreconditionRefused } from '../core/errors.js';
import { isMissingKey, refusalStatus, type S3Sender } from './s3-conditional.js';

/** The most keys 1 `DeleteObjects` call takes. */
export const DELETE_MANY_LIMIT = 1000;

/** A write: `{ifNoneMatch: true}` for a new object, `{ifMatch: etag}` for a changed one. */
export type PutCondition = { ifNoneMatch: true } | { ifMatch: string };
/** A delete: `{ifMatch: etag}`, or none (deleting a missing key is then fine). */
export type DeleteCondition = { ifMatch: string };

// The refusal class lives in core, so the scope run can recognise it without importing the SDK.

/** The corpus keys are `.md` (any case, as the GitLab filter), `.html` and `.json` (a metadata file) only. */
function contentTypeFor(key: string): string {
  if (key.toLowerCase().endsWith('.md')) return 'text/markdown; charset=utf-8';
  if (key.endsWith('.html')) return 'text/html; charset=utf-8';
  if (key.endsWith('.json')) return 'application/json';
  throw new Error(`no content type for ${key}: the corpus holds only .md, .html and .json objects`);
}

export class CorpusStore {
  constructor(private readonly s3: S3Sender, private readonly bucket: string) {}

  /** The object's bytes, or `null` when the key is not there. */
  async get(key: string): Promise<Uint8Array | null> {
    try {
      const out = await this.s3.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
      return await out.Body!.transformToByteArray();
    } catch (e) {
      if (isMissingKey(e)) return null;
      throw e;
    }
  }

  /** The object's ETag, or `null` when the key is not there. */
  async head(key: string): Promise<string | null> {
    try {
      const out = await this.s3.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }));
      return out.ETag!;
    } catch (e) {
      if (isMissingKey(e)) return null;
      throw e;
    }
  }

  /** One page of keys under `prefix`. `next` is the token of the next page, `null` after the last one. */
  async listPrefix(prefix: string, token?: string | null): Promise<{ keys: string[]; next: string | null }> {
    const page = await this.s3.send(new ListObjectsV2Command({ Bucket: this.bucket, Prefix: prefix, ContinuationToken: token ?? undefined }));
    return { keys: (page.Contents ?? []).map((o) => o.Key!), next: page.IsTruncated ? page.NextContinuationToken! : null };
  }

  /** Delete up to 1,000 keys in 1 request. A key that S3 reports as failed raises an error that names it. */
  async deleteMany(keys: string[]): Promise<void> {
    if (keys.length > DELETE_MANY_LIMIT) throw new Error(`deleteMany takes at most 1,000 keys, got ${keys.length}`);
    if (keys.length === 0) return;
    const out = await this.s3.send(new DeleteObjectsCommand({
      Bucket: this.bucket, Delete: { Objects: keys.map((Key) => ({ Key })), Quiet: true },
    }));
    const failed = out.Errors ?? [];
    if (failed.length > 0) {
      throw new Error(`DeleteObjects failed for ${failed.length} key(s): ${failed.map((f) => `${f.Key} (${f.Code})`).join(', ')}`);
    }
  }

  /** Write the bytes under the condition and return the new ETag. */
  async put(key: string, bytes: Uint8Array, condition: PutCondition): Promise<string> {
    const hadIfMatch = 'ifMatch' in condition;
    try {
      const out = await this.s3.send(new PutObjectCommand({
        Bucket: this.bucket, Key: key, Body: bytes, ContentType: contentTypeFor(key),
        ...(hadIfMatch ? { IfMatch: condition.ifMatch } : { IfNoneMatch: '*' }),
      }));
      return out.ETag!;
    } catch (e) {
      const status = refusalStatus(e, hadIfMatch);
      if (status !== null) throw new PreconditionRefused(key, status, { cause: e });
      throw e;
    }
  }

  /** Delete the object. With `ifMatch` a stale ETag, or a missing object, raises `PreconditionRefused`. */
  async delete(key: string, condition?: DeleteCondition): Promise<void> {
    try {
      // S3 DeleteObject without a condition is idempotent: a missing key answers 204.
      await this.s3.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key, ...(condition ? { IfMatch: condition.ifMatch } : {}) }));
    } catch (e) {
      const status = condition ? refusalStatus(e, true) : null;
      if (status !== null) throw new PreconditionRefused(key, status, { cause: e });
      throw e;
    }
  }
}
