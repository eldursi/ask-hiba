// CloudWatchAuditLog: the production AuditLog implementation. Writes each /query audit event to a
// dedicated CloudWatch Logs group and stream. PutLogEvents needs no sequence token; the
// only lifecycle concern is a missing stream, created on the first ResourceNotFoundException,
// then the put is retried once.
import { PutLogEventsCommand, CreateLogStreamCommand } from '@aws-sdk/client-cloudwatch-logs';
import { ok, err, type Result } from '../../core/result/result.js';
import { errorMessage, errorName, type AuditLogError } from '../../core/errors/errors.js';
import type { AuditLog, QueryAuditEvent } from '../../modules/interfaces/audit-log.js';
import type { AwsSendClient } from '../aws-send-client.js';

interface CloudWatchAuditLogConfig {
  readonly logGroupName: string;
  // Every Lambda instance writes to this 1 stream (`AUDIT_LOG_STREAM`, set to `query` in infra).
  readonly logStreamName: string;
}

export class CloudWatchAuditLog implements AuditLog {
  constructor(
    private readonly client: AwsSendClient,
    private readonly config: CloudWatchAuditLogConfig,
  ) {}

  async recordQuery(event: QueryAuditEvent): Promise<Result<void, AuditLogError>> {
    // The audit event is the log message; the audit timestamp drives the log event time.
    const logEvents = [{ timestamp: Date.parse(event.timestamp), message: JSON.stringify(event) }];
    const put = async (): Promise<{ rejectedLogEventsInfo?: unknown }> =>
      (await this.client.send(
        new PutLogEventsCommand({
          logGroupName: this.config.logGroupName,
          logStreamName: this.config.logStreamName,
          logEvents,
        }),
      )) as { rejectedLogEventsInfo?: unknown };
    try {
      return this.checkRejected(await put());
    } catch (e) {
      if (errorName(e) !== 'ResourceNotFoundException') return unavailable(e);
    }
    // The stream does not exist yet: create it once, then retry the put.
    try {
      await this.createStreamIfMissing();
      return this.checkRejected(await put());
    } catch (e) {
      return unavailable(e);
    }
  }

  // A concurrent writer may have created the stream first; that is success.
  private async createStreamIfMissing(): Promise<void> {
    try {
      await this.client.send(
        new CreateLogStreamCommand({
          logGroupName: this.config.logGroupName,
          logStreamName: this.config.logStreamName,
        }),
      );
    } catch (e) {
      if (errorName(e) !== 'ResourceAlreadyExistsException') throw e;
    }
  }

  // PutLogEvents can succeed at the request level while rejecting the event (a timestamp too old
  // or too new, expired retention). We send exactly one event, so any rejection means the audit was
  // not recorded: refuse the request.
  private checkRejected(resp: { rejectedLogEventsInfo?: unknown }): Result<void, AuditLogError> {
    const info = resp.rejectedLogEventsInfo as
      | { tooNewLogEventStartIndex?: number; tooOldLogEventEndIndex?: number; expiredLogEventEndIndex?: number }
      | undefined;
    const rejected =
      info != null &&
      [info.tooNewLogEventStartIndex, info.tooOldLogEventEndIndex, info.expiredLogEventEndIndex].some(
        (i) => typeof i === 'number',
      );
    if (rejected) {
      return err({ kind: 'audit/backend-unavailable', message: `audit event rejected: ${JSON.stringify(info)}` });
    }
    return ok(undefined);
  }
}

const unavailable = (e: unknown): Result<void, AuditLogError> => {
  return err({ kind: 'audit/backend-unavailable', message: errorMessage(e) });
};
