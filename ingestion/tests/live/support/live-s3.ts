// Shared by the scope-run live suite and its memory child: an S3 sender that moves every key under one
// `live-test/<uuid>/` prefix, so the real stores and the real scope run write their real keys (`gitlab/<scope>/...`,
// `ingestion-state/...`) into a prefix that no KB data source indexes. It copies each command, so a caller's
// command is never changed, and it records every request with its outcome.
import { DeleteObjectsCommand, ListObjectVersionsCommand, S3Client } from '@aws-sdk/client-s3';
import type { S3Sender } from '../../../aws/s3-conditional.js';

/** 1 request as S3 answered it. `key` is the unshifted key. */
export interface Request {
  readonly command: string;
  readonly key: string | null;
  readonly ifMatch: string | null;
  readonly ifNoneMatch: string | null;
  /** `ok`, or the error name and status. */
  readonly outcome: string;
}

export interface LiveSender extends S3Sender {
  readonly requests: Request[];
}

type Input = {
  Key?: string;
  Prefix?: string;
  Delete?: { Objects?: { Key?: string }[] };
  IfMatch?: string;
  IfNoneMatch?: string;
};

export const liveSender = (s3: S3Client, prefix: string): LiveSender => {
  const requests: Request[] = [];
  const send = async (command: { input: Input; constructor: new (input: unknown) => unknown }) => {
    const input = command.input;
    const shifted: Input = { ...input };
    if (input.Key !== undefined) shifted.Key = prefix + input.Key;
    if (input.Prefix !== undefined) shifted.Prefix = prefix + input.Prefix;
    if (input.Delete?.Objects)
      shifted.Delete = { ...input.Delete, Objects: input.Delete.Objects.map((o) => ({ ...o, Key: prefix + o.Key! })) };
    const entry = {
      command: command.constructor.name,
      key: input.Key ?? null,
      ifMatch: input.IfMatch ?? null,
      ifNoneMatch: input.IfNoneMatch ?? null,
    };
    try {
      const out = await s3.send(new command.constructor(shifted) as never);
      requests.push({ ...entry, outcome: 'ok' });
      return out;
    } catch (e) {
      const { name, $metadata } = e as { name: string; $metadata?: { httpStatusCode?: number } };
      requests.push({ ...entry, outcome: `${name} ${$metadata?.httpStatusCode}` });
      throw e;
    }
  };
  return { send: send as unknown as S3Sender['send'], requests };
};

/** Delete every version and delete marker under `prefix`, then report what is left (an empty list when clean). */
export const deleteAllUnder = async (s3: S3Client, bucket: string, prefix: string): Promise<string[]> => {
  for (let token: string | undefined, keyMarker: string | undefined, more = true; more; ) {
    const page = await s3.send(
      new ListObjectVersionsCommand({ Bucket: bucket, Prefix: prefix, KeyMarker: keyMarker, VersionIdMarker: token }),
    );
    const objects = [...(page.Versions ?? []), ...(page.DeleteMarkers ?? [])].map((v) => ({
      Key: v.Key!,
      VersionId: v.VersionId!,
    }));
    if (objects.length > 0)
      await s3.send(new DeleteObjectsCommand({ Bucket: bucket, Delete: { Objects: objects, Quiet: true } }));
    more = page.IsTruncated === true;
    keyMarker = page.NextKeyMarker;
    token = page.NextVersionIdMarker;
  }
  const left = await s3.send(new ListObjectVersionsCommand({ Bucket: bucket, Prefix: prefix }));
  return [...(left.Versions ?? []), ...(left.DeleteMarkers ?? [])].map((v) => v.Key!);
};
