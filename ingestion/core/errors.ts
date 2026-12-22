// The errors of the scope-state design. Each class sets an explicit `name`: the name reaches
// Step Functions, alarms and the ops email (`keepNames: true` keeps it in the bundle).

/** A state file that does not parse, has an unknown shape, or names another scope. The call stops. */
/** The message of a thrown value: an `Error`'s message, or the value as text. */
export const errorMessage = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export class StateCorruptError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'StateCorruptError';
  }
}

/** A source client could not list 1 scope after retries. The scope keeps its documents and becomes unreadable. */
export class ListingUnavailable extends Error {
  constructor(readonly reason: string) {
    super(reason);
    this.name = 'ListingUnavailable';
  }
}

/**
 * A document that is not valid UTF-8 and stays so until it changes. `version` is the real version identity
 * of the bytes read, so the held-back record can name it.
 */
export class PermanentDocumentError extends Error {
  constructor(
    scope: string,
    path: string,
    readonly version: string,
  ) {
    super(`${scope}/${path}: not UTF-8`);
    this.name = 'PermanentDocumentError';
  }
}

/**
 * A scope that this call may not write: a live owner mark of another call, or a state write that was refused or
 * whose answer was lost. The call stops and writes nothing more; the child result is `unsafe`.
 */
export class ScopeOwned extends Error {
  constructor(
    readonly source: string,
    readonly scope: string,
    why: string,
    options?: { cause?: unknown },
  ) {
    super(`${source} scope ${scope}: ${why}`, options);
    this.name = 'ScopeOwned';
  }
}

/** The state file changed under this call, was deleted, or already exists: another writer got there first. */
export class StateConflict extends Error {
  constructor(
    readonly source: string,
    readonly scope: string,
    options?: { cause?: unknown },
  ) {
    super(`state of ${source} scope ${scope} changed under this call`, options);
    this.name = 'StateConflict';
  }
}

/**
 * Whether S3 refused a request before it could apply it, so a state write that fails this way did not happen. Only
 * these names prove it: the caller may not write the object (`AccessDenied`) or the bucket is not there
 * (`NoSuchBucket`). Every other error, a 5xx, a timeout and a dropped connection included, may follow an applied write.
 */
const REFUSED_BEFORE_APPLY: ReadonlySet<unknown> = new Set(['AccessDenied', 'NoSuchBucket']);
export const refusedBeforeApply = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && REFUSED_BEFORE_APPLY.has((error as { name?: unknown }).name);

/** S3 refused a conditional write or delete: the object is not in the state the caller expected. */
export class PreconditionRefused extends Error {
  constructor(
    readonly key: string,
    readonly status: number,
    options?: { cause?: unknown },
  ) {
    super(`S3 refused the condition on ${key} (HTTP ${status})`, options);
    this.name = 'PreconditionRefused';
  }
}

/**
 * A conditional corpus write or delete was refused and the object does not hold what this call meant to leave
 * there: another writer changed it. The call stops; the state keeps its in-flight keys, and the child
 * result is `unsafe`. The message names the object key, never document text.
 */
export class CorpusWriteRefused extends Error {
  constructor(
    readonly key: string,
    options?: { cause?: unknown },
  ) {
    super(`corpus object ${key} changed under this call; writing nothing more`, options);
    this.name = 'CorpusWriteRefused';
  }
}

/** A request the import refuses before it reads or writes anything: a wrong event or a scope that is not configured. */
export class ImportRequestInvalid extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ImportRequestInvalid';
  }
}
