// The part of the source lock that the import path reads. DynamoSourceLock
// (ingestion/aws/source-lock.ts) satisfies it. The lock record is written by the acceptance and finalisation
// Lambdas; an importer call only reads it, before each write. `assertOwner` is the 1 owner check of
// the importer and the cleanup.
import { UTC_SECONDS_ISO, utcIso } from './formats.js';
import { DRAINING_ATTR, EXPIRES_ATTR, IMPORT_PREFIX, LockLost, OWNER_ATTR } from './source-record.js';

/** The lock record as stored; its attribute names are in `source-record.ts`. */
export type LockRecord = Readonly<Record<string, unknown>>;

/** The strongly consistent read of the lock record, or `{}` when the source is free. */
export interface LockHolderPort {
  holder(source: string): Promise<LockRecord>;
}

/** What the importer handler needs: the owner check and the last good sync of a source. */
export interface SourceLockPort extends LockHolderPort {
  /** `snapshotCapturedAt` of the Last complete sync, or "" before the first commit. */
  lastSnapshot(source: string): Promise<string>;
}

/** An import owner: `import#` with a run name after it. */
export const isImportOwner = (owner: unknown): owner is string =>
  typeof owner === 'string' && owner.startsWith(IMPORT_PREFIX) && owner.length > IMPORT_PREFIX.length;

/**
 * Throws `LockLost` unless `owner` holds the record of `source`, its expiry is whole-second UTC and later than
 * the clock read after the lock read and it is not draining.
 */
export const assertOwner = async (
  lock: LockHolderPort,
  source: string,
  owner: string,
  clock: () => Date,
): Promise<void> => {
  const held = await lock.holder(source);
  if (held[OWNER_ATTR] !== owner) throw new LockLost(`${owner} does not hold the ${source} lock; writing nothing more`);
  const expiry = held[EXPIRES_ATTR];
  if (
    typeof expiry !== 'string' ||
    !UTC_SECONDS_ISO.test(expiry) ||
    Number.isNaN(Date.parse(expiry)) ||
    utcIso(new Date(expiry)) !== expiry
  ) {
    throw new LockLost(`${source} lock has an invalid expiry; writing nothing more`);
  }
  if (expiry <= utcIso(clock())) throw new LockLost(`${owner} has expired; writing nothing more`);
  if (held[DRAINING_ATTR]) throw new LockLost(`${owner}'s ${source} import is draining; writing nothing more`);
};
