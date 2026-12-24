// DynamoCostGuard: the production CostGuard implementation. The org-wide daily question cap and the
// Spend stop (AGENTS.md rule 6), in 2 calls with no transaction:
//   1. GetItem the Spend stop item, strongly consistent       -> engaged => blocked (Spend stop)
//   2. UpdateItem today's counter ADD 1, condition count < cap  -> fails   => blocked (over cap)
// Concurrent conditional updates on one item serialize, so the cap stays exact. The 1 round trip
// between the read and the update is an accepted gap.
import { GetCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { ok, err, type Result } from '../../core/result/result.js';
import { errorMessage, errorName, type CostGuardError } from '../../core/errors/errors.js';
import type { CostGuard } from '../../modules/interfaces/cost-guard.js';
import type { AwsSendClient } from '../aws-send-client.js';
import { SECONDS_PER_DAY, epochSeconds } from './time.js';
import { COUNT_PK_PREFIX, SPEND_STOP_KEY } from '../../../contracts/runtime-constants.js';
import { currentRequestAbortSignal } from '../../modules/serving/request-deadline.js';

const COUNTER_TTL_DAYS = 2;
// The counter update is not idempotent: the write client makes 1 SDK attempt, and this code
// retries only a throttled request, which DynamoDB rejected before it wrote. A 500 or a timeout
// may have written ("When you receive a status code 500 on a write operation, the operation may
// have succeeded or failed"), so it is never retried.
const MAX_THROTTLE_RETRIES = 2;
// Full jitter: wait random(0,1) x BASE x 2^retry, that is up to 50 ms, then up to 100 ms.
const THROTTLE_BACKOFF_BASE_MS = 50;
// The DynamoDB throttling error names (HTTP 400, "OK to retry? Yes").
const THROTTLING_ERRORS = new Set([
  'ThrottlingException',
  'ProvisionedThroughputExceededException',
  'RequestLimitExceeded',
]);

interface DynamoCostGuardConfig {
  readonly tableName: string;
  // Required, with no default here: a cost control must be set explicitly.
  readonly dailyCap: number;
}

// Resolves true after `ms`, or false at once when `signal` aborts first. Removes its listener and
// timer either way.
const abortableSleep = (ms: number, signal: AbortSignal | undefined): Promise<boolean> => {
  if (signal?.aborted) return Promise.resolve(false);
  return new Promise((resolve) => {
    const onAbort = (): void => {
      clearTimeout(timer);
      resolve(false);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve(true);
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
};

export class DynamoCostGuard implements CostGuard {
  // `client` sends the counter update (1 SDK attempt). `readClient` sends the Spend stop read
  // (3 SDK attempts in production, `makeDynamoReadClient`).
  constructor(
    private readonly client: AwsSendClient,
    private readonly config: DynamoCostGuardConfig,
    private readonly readClient: AwsSendClient,
  ) {}

  async authorizeAnswer(): Promise<Result<void, CostGuardError>> {
    const spendStop = await this.readSpendStop();
    if (!spendStop.ok) return spendStop;
    if (spendStop.value === 'engaged') {
      return err({ kind: 'cost/spend-stop', reason: 'Spend stop set' });
    }
    return this.countOne();
  }

  // The switch is off only when `engaged` is absent or exactly false. Any other value cannot prove
  // it is off, so the guard refuses the request.
  private async readSpendStop(): Promise<Result<'engaged' | 'off', CostGuardError>> {
    try {
      const out = (await this.readClient.send(
        new GetCommand({ TableName: this.config.tableName, Key: { pk: SPEND_STOP_KEY }, ConsistentRead: true }),
      )) as { Item?: Record<string, unknown> } | undefined;
      const engaged = out?.Item?.engaged;
      return ok(engaged === undefined || engaged === false ? 'off' : 'engaged');
    } catch (e) {
      return err({ kind: 'cost/backend-unavailable', message: errorMessage(e) });
    }
  }

  // ADD 1 only while still under the cap. There is no idempotency item: every run counts.
  private async countOne(): Promise<Result<void, CostGuardError>> {
    const command = new UpdateCommand({
      TableName: this.config.tableName,
      Key: { pk: `${COUNT_PK_PREFIX}${new Date().toISOString().slice(0, 10)}` },
      UpdateExpression: 'ADD #c :one SET #ttl = :ttl',
      ConditionExpression: 'attribute_not_exists(#c) OR #c < :cap',
      ExpressionAttributeNames: { '#c': 'count', '#ttl': 'ttl' },
      ExpressionAttributeValues: {
        ':one': 1,
        ':cap': this.config.dailyCap,
        ':ttl': epochSeconds() + COUNTER_TTL_DAYS * SECONDS_PER_DAY,
      },
    });
    for (let retry = 0; ; retry += 1) {
      try {
        await this.client.send(command);
        return ok(undefined);
      } catch (e) {
        const name = errorName(e);
        if (name === 'ConditionalCheckFailedException') {
          return err({ kind: 'cost/over-cap', reason: 'org-wide daily cap reached' });
        }
        if (!THROTTLING_ERRORS.has(name) || retry >= MAX_THROTTLE_RETRIES) {
          return err({ kind: 'cost/backend-unavailable', message: errorMessage(e) });
        }
        const signal = currentRequestAbortSignal();
        const slept = await abortableSleep(Math.floor(Math.random() * THROTTLE_BACKOFF_BASE_MS * 2 ** retry), signal);
        // The request deadline passed while backing off: stop, without another (counting) attempt.
        if (!slept) return err({ kind: 'cost/backend-unavailable', message: errorMessage(e) });
      }
    }
  }
}
