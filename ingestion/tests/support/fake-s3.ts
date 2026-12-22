// An in-memory S3 with ETags and conditional writes. It answers the S3 commands the import path sends, and
// it throws the real SDK v3 error classes built with their constructors: `NoSuchKey`, and the 412 that the
// client raises for a failed precondition. S3 has no modeled class for that 412: the deserializer builds an
// `S3ServiceException` whose `name` is the error code and whose `$metadata.httpStatusCode` is the status
// (read in node_modules/@aws-sdk/client-s3, 3.1183).
import type { S3Sender } from '../../aws/s3-conditional.js';
import { createHash } from 'node:crypto';
import {
  DeleteObjectCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  NoSuchKey,
  NotFound,
  PutObjectCommand,
  S3ServiceException,
} from '@aws-sdk/client-s3';

/** The error S3 answers when a conditional write or delete loses (`code` and `status` default to 412). */
export const preconditionFailed = (code = 'PreconditionFailed', status = 412): S3ServiceException => {
  return new S3ServiceException({
    name: code,
    $fault: 'client',
    $metadata: { httpStatusCode: status },
    message: 'At least one of the pre-conditions you specified did not hold',
  });
};

/** The 409 S3 answers when 2 conditional writes (or a write and a delete) of 1 key overlap. */
export const conditionalConflict = (): S3ServiceException => preconditionFailed('ConditionalRequestConflict', 409);

/** The ETag S3 gives a single-PUT object in an SSE-S3 bucket: the MD5 of the bytes, in double quotes. */
export const md5Etag = (body: Uint8Array): string => `"${createHash('md5').update(body).digest('hex')}"`;

const noSuchKey = (): NoSuchKey =>
  new NoSuchKey({ message: 'The specified key does not exist.', $metadata: { httpStatusCode: 404 } });

interface Stored {
  body: Uint8Array;
  etag: string;
}

export interface PutInput {
  Key: string;
  IfMatch?: string;
  IfNoneMatch?: string;
  ContentType?: string;
}

export class FakeS3 {
  readonly objects = new Map<string, Stored>();
  readonly gets: { Bucket?: string; Key?: string }[] = [];
  readonly puts: PutInput[] = [];
  readonly deletes: { Key: string; IfMatch?: string }[] = [];
  readonly heads: string[] = [];
  /** The keys of each DeleteObjects call. */
  readonly deleteBatches: string[][] = [];
  /** The next PutObject throws this. */
  failNextWrite: Error | null = null;
  /** The next PutObject is stored, then throws this: the answer was lost on the way back. */
  loseNextWriteResponse: Error | null = null;
  /** The next DeleteObject throws this. */
  failNextDelete: Error | null = null;
  /** DeleteObjects answers these keys with an entry in `Errors` (key -> error code). */
  readonly deleteObjectsErrors = new Map<string, string>();
  /** Keys per ListObjectsV2 page (0: all in 1 page). */
  pageSize = 0;

  readonly send = (async (command: unknown): Promise<any> => {
    if (command instanceof GetObjectCommand) {
      this.gets.push({ Bucket: command.input.Bucket, Key: command.input.Key });
      return this.get(command.input.Key!);
    }
    if (command instanceof HeadObjectCommand) return this.head(command.input.Key!);
    if (command instanceof DeleteObjectsCommand)
      return this.removeMany((command.input.Delete?.Objects ?? []).map((o) => o.Key!));
    if (command instanceof PutObjectCommand) return this.put(command.input as PutInput & { Body: string | Uint8Array });
    if (command instanceof DeleteObjectCommand) return this.remove(command.input as { Key: string; IfMatch?: string });
    if (command instanceof ListObjectsV2Command)
      return this.list(command.input.Prefix ?? '', command.input.ContinuationToken);
    throw new Error(`FakeS3 does not answer ${(command as object).constructor.name}`);
  }) as unknown as S3Sender['send'];

  private get(key: string) {
    const found = this.objects.get(key);
    if (!found) throw noSuchKey();
    return {
      ETag: found.etag,
      Body: {
        transformToByteArray: async () => found.body,
        transformToString: async () => new TextDecoder().decode(found.body),
      },
    };
  }

  private head(key: string) {
    this.heads.push(key);
    const found = this.objects.get(key);
    // A HEAD has no body, so S3 cannot name the error: the client raises `NotFound`, not `NoSuchKey`.
    if (!found) throw new NotFound({ message: 'UnknownError', $metadata: { httpStatusCode: 404 } });
    return { ETag: found.etag, ContentLength: found.body.length };
  }

  private put(input: PutInput & { Body: string | Uint8Array }) {
    this.puts.push({
      Key: input.Key,
      IfMatch: input.IfMatch,
      IfNoneMatch: input.IfNoneMatch,
      ContentType: input.ContentType,
    });
    if (this.failNextWrite) {
      const error = this.failNextWrite;
      this.failNextWrite = null;
      throw error;
    }
    const previous = this.objects.get(input.Key);
    if (input.IfMatch !== undefined && !previous) throw noSuchKey();
    if ((input.IfNoneMatch === '*' && previous) || (input.IfMatch !== undefined && previous?.etag !== input.IfMatch))
      throw preconditionFailed();
    const body = typeof input.Body === 'string' ? new TextEncoder().encode(input.Body) : input.Body;
    const etag = md5Etag(body);
    this.objects.set(input.Key, { body, etag });
    if (this.loseNextWriteResponse) {
      const error = this.loseNextWriteResponse;
      this.loseNextWriteResponse = null;
      throw error;
    }
    return { ETag: etag };
  }

  private remove(input: { Key: string; IfMatch?: string }) {
    this.deletes.push({ Key: input.Key, IfMatch: input.IfMatch });
    if (this.failNextDelete) {
      const error = this.failNextDelete;
      this.failNextDelete = null;
      throw error;
    }
    const previous = this.objects.get(input.Key);
    if (input.IfMatch !== undefined && !previous) throw noSuchKey();
    if (input.IfMatch !== undefined && previous?.etag !== input.IfMatch) throw preconditionFailed();
    this.objects.delete(input.Key);
    return {};
  }

  private removeMany(keys: string[]) {
    this.deleteBatches.push(keys);
    if (keys.length > 1000) {
      throw new S3ServiceException({
        name: 'MalformedXML',
        $fault: 'client',
        $metadata: { httpStatusCode: 400 },
        message: 'more than 1000 keys',
      });
    }
    const Errors: { Key: string; Code: string }[] = [];
    for (const key of keys) {
      const code = this.deleteObjectsErrors.get(key);
      if (code) Errors.push({ Key: key, Code: code });
      else this.objects.delete(key);
    }
    return { Errors: Errors.length > 0 ? Errors : undefined };
  }

  private list(prefix: string, token: string | undefined) {
    const keys = [...this.objects.keys()].filter((k) => k.startsWith(prefix)).sort();
    const start = token ? Number(token) : 0;
    const end = this.pageSize > 0 ? start + this.pageSize : keys.length;
    return {
      Contents: keys.slice(start, end).map((Key) => ({ Key })),
      IsTruncated: end < keys.length,
      NextContinuationToken: end < keys.length ? String(end) : undefined,
    };
  }
}
