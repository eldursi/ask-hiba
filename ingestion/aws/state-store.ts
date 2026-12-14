// The scope state file in the corpus bucket: `ingestion-state/<source>/<encodeURIComponent(scope)>.json`, outside
// every indexed prefix (spec 2.2). Every write is `If-Match` on the ETag of the previous write, or
// `If-None-Match: *` for the first, so 2 writers cannot both win (spec 2.8). The loser gets `StateConflict`.
import { DeleteObjectCommand, GetObjectCommand, ListObjectsV2Command, PutObjectCommand } from '@aws-sdk/client-s3';
import { STATE_ROOT } from '../../contracts/runtime-constants.js';
import type { StateStorePort, StoredState } from '../core/scope-run.js';
import { stateKey, type SourceName } from '../core/state.js';
import { isMissingKey, refusalStatus, type S3Sender } from './s3-conditional.js';

/** The state file changed under this call, was deleted, or already exists: another writer got there first. */
export class StateConflict extends Error {
  constructor(readonly source: string, readonly scope: string, options?: { cause?: unknown }) {
    super(`state of ${source} scope ${scope} changed under this call`, options);
    this.name = 'StateConflict';
  }
}


/** The state files of the scope run (`StateStorePort`). Keys come from `stateKey` (core/state.ts), their 1 home. */
export class StateStore implements StateStorePort {
  constructor(private readonly s3: S3Sender, private readonly bucket: string) {}

  private prefix(source: string): string {
    return `${STATE_ROOT}${source}/`;
  }

  // The source name is only a path segment here; a source with no state files lists none.
  private key(source: string, scope: string): string {
    return stateKey(source as SourceName, scope);
  }

  /** The state file and its ETag, or `{body: null}` when the scope has none. */
  async read(source: string, scope: string): Promise<StoredState> {
    try {
      const out = await this.s3.send(new GetObjectCommand({ Bucket: this.bucket, Key: this.key(source, scope) }));
      return { body: await out.Body!.transformToString('utf-8'), etag: out.ETag! };
    } catch (e) {
      if (isMissingKey(e)) return { body: null };
      throw e;
    }
  }

  /** Write the state file: `If-Match: etag`, or `If-None-Match: *` when `etag` is `null`. Returns the new ETag. */
  async write(source: string, scope: string, body: string, etag: string | null): Promise<string> {
    try {
      const out = await this.s3.send(new PutObjectCommand({
        Bucket: this.bucket, Key: this.key(source, scope), Body: body, ContentType: 'application/json',
        ...(etag !== null ? { IfMatch: etag } : { IfNoneMatch: '*' }),
      }));
      return out.ETag!;
    } catch (e) {
      if (refusalStatus(e, etag !== null) !== null) throw new StateConflict(source, scope, { cause: e });
      throw e;
    }
  }

  /** Delete the state file if it still has this ETag. */
  async delete(source: string, scope: string, etag: string): Promise<void> {
    try {
      await this.s3.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: this.key(source, scope), IfMatch: etag }));
    } catch (e) {
      if (refusalStatus(e, true) !== null) throw new StateConflict(source, scope, { cause: e });
      throw e;
    }
  }

  /**
   * Delete the state file if it still has this ETag (the cleanup's last step, DR-12). `false` when S3 refused
   * the condition (412, 409, or the file is gone); any other error is thrown.
   */
  async deleteIfMatch(source: string, scope: string, etag: string): Promise<boolean> {
    try {
      await this.delete(source, scope, etag);
      return true;
    } catch (e) {
      if (e instanceof StateConflict) return false;
      throw e;
    }
  }

  /** The state files of this source: each scope name decoded (`a%2Fb` is `a/b`), or `{invalidKey}` for a key that no scope writes. */
  async *listStateFiles(source: string): AsyncGenerator<{ scope: string } | { invalidKey: string }> {
    const prefix = this.prefix(source);
    let token: string | undefined;
    do {
      const page = await this.s3.send(new ListObjectsV2Command({ Bucket: this.bucket, Prefix: prefix, ContinuationToken: token }));
      for (const item of page.Contents ?? []) {
        const scope = this.scopeOf(source, item.Key!);
        yield scope === null ? { invalidKey: item.Key! } : { scope };
      }
      token = page.IsTruncated ? page.NextContinuationToken : undefined;
    } while (token);
  }

  /** The scope of a state key, or `null` for a key that no scope writes. */
  private scopeOf(source: string, key: string): string | null {
    const encoded = key.slice(this.prefix(source).length, -'.json'.length);
    let scope = '';
    let roundTrip = '';
    // A malformed escape, or a scope name that `stateKey` refuses: the key is invalid, below.
    try { scope = decodeURIComponent(encoded); roundTrip = this.key(source, scope); } catch { /* invalid */ }
    // A key that does not round-trip is not one of ours (wrong extension, a nested path, a bad escape, no name).
    if (!key.endsWith('.json') || roundTrip !== key) return null;
    return scope;
  }
}
