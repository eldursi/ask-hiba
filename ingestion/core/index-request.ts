// The indexing request (ADR-0022, D-265): the SQS message ImportSource sends after a usable import. The
// contract is `indexRequest` in contracts/sync-protocol.contract.json: exactly 5 keys. The import owner is
// `import#<importId>` (`importId` is the ImportSource execution name). The consumer, the acceptance and the
// finalisation all check a request with `parseIndexRequest`.
import { createHash } from 'node:crypto';
import { UTC_SECONDS_ISO } from './formats.js';

export const REQUEST_KEYS = ['source', 'importId', 'snapshotCapturedAt', 'importComplete', 'partial'] as const;
/** The Step Functions execution name limit: `importId` is an execution name. */
export const NAME_LIMIT = 80;

export interface IndexRequest {
  readonly source: string;
  readonly importId: string;
  readonly snapshotCapturedAt: string;
  readonly importComplete: boolean;
  readonly partial: boolean;
}

/** Not a valid indexing request. Thrown (not returned) so the run alerts and stops. */
export class RequestRejected extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RequestRejected';
  }
}

const nonEmptyString = (value: unknown): boolean => typeof value === 'string' && value.length > 0;

/** The request when it has exactly the 5 contract keys with valid values; otherwise `RequestRejected`. */
export const parseIndexRequest = (request: unknown): IndexRequest => {
  if (request === null || typeof request !== 'object' || Array.isArray(request)) {
    throw new RequestRejected(`an indexing request has exactly the keys ${REQUEST_KEYS.join(', ')}`);
  }
  const record = request as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  const expected = [...REQUEST_KEYS].sort();
  if (keys.length !== expected.length || keys.some((key, i) => key !== expected[i])) {
    throw new RequestRejected(`an indexing request has exactly the keys ${REQUEST_KEYS.join(', ')}`);
  }
  if (!nonEmptyString(record.source) || !nonEmptyString(record.importId)) {
    throw new RequestRejected('source and importId must be non-empty strings');
  }
  // Characters, not UTF-16 units: count code points (an execution name is ASCII in practice).
  if ([...(record.importId as string)].length > NAME_LIMIT) {
    throw new RequestRejected(`importId is longer than ${NAME_LIMIT} characters`);
  }
  if (typeof record.snapshotCapturedAt !== 'string' || !UTC_SECONDS_ISO.test(record.snapshotCapturedAt)) {
    throw new RequestRejected('snapshotCapturedAt must be a UTC time in whole seconds (YYYY-MM-DDTHH:MM:SSZ)');
  }
  if (typeof record.importComplete !== 'boolean' || typeof record.partial !== 'boolean') {
    throw new RequestRejected('importComplete and partial must be booleans');
  }
  return request as IndexRequest;
};

/**
 * The IndexSource execution name for one import: `<source>-<importId>`. Past 80 characters it is the source and
 * the leading hex of the SHA-256 of the importId, and for a source of 48 or more characters its first 47
 * characters and 32 hex characters of the SHA-256 of source and importId. The same request always gives the same name.
 */
export const executionName = (source: string, importId: string): string => {
  const name = `${source}-${importId}`;
  if (name.length <= NAME_LIMIT) return name;
  const room = NAME_LIMIT - source.length - 1;
  if (room >= 32) return `${source}-${createHash('sha256').update(importId, 'utf8').digest('hex').slice(0, room)}`;
  const digest = createHash('sha256')
    .update(JSON.stringify([source, importId]), 'utf8')
    .digest('hex')
    .slice(0, 32);
  return `${[...source].slice(0, NAME_LIMIT - 33).join('')}-${digest}`;
};
