// DynamoFeedback: the production Feedback implementation. One item per answer (pk = the answer's
// traceId; a changed verdict overwrites). Each item gets a 30-day TTL, the same retention as the
// audit and operational logs, so harvesters must copy approved cases before expiry. TTL deletion
// is asynchronous: an item can outlive the window.
import { PutCommand } from '@aws-sdk/lib-dynamodb';
import { ok, err, type Result } from '../../core/result/result.js';
import { errorMessage, type FeedbackError } from '../../core/errors/errors.js';
import type { FeedbackEvent, Feedback } from '../../modules/interfaces/feedback.js';
import type { AwsSendClient } from '../aws-send-client.js';
import { SECONDS_PER_DAY, epochSeconds } from './time.js';

const RETENTION_SECONDS = 30 * SECONDS_PER_DAY;

interface DynamoFeedbackConfig {
  readonly tableName: string;
}

export class DynamoFeedback implements Feedback {
  constructor(
    private readonly client: AwsSendClient,
    private readonly config: DynamoFeedbackConfig,
  ) {}

  async record(event: FeedbackEvent): Promise<Result<void, FeedbackError>> {
    try {
      await this.client.send(
        new PutCommand({
          TableName: this.config.tableName,
          Item: {
            pk: event.traceId,
            verdict: event.verdict,
            timestamp: event.timestamp,
            ttl: epochSeconds() + RETENTION_SECONDS,
            ...(event.category ? { category: event.category } : {}),
            ...(event.comment ? { comment: event.comment } : {}),
          },
        }),
      );
      return ok(undefined);
    } catch (e) {
      return err({ kind: 'feedback/backend-unavailable', message: errorMessage(e) });
    }
  }
}
