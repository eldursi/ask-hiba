// The 1 home for the sync machines' timing numbers (infra/constructs/sync-timing.ts). Each test pins
// a number or a relation between numbers; architecture/sync-cadence checks the deployed values.
import { describe, it, expect } from 'vitest';
import type { RetryProps } from 'aws-cdk-lib/aws-stepfunctions';
import { TRANSIENT_ERROR_NAME } from '../ingestion/aws/transient.js';
import {
  SYNC_TIMING, IMPORT_LOCK, INDEX_LOCK, HEALTHY_RUN_HOURS, IMPORT_THROTTLE_RETRY, CONTROL_RETRY, SEND_RETRY,
  INDEX_CAPACITY_RETRY, TRANSIENT_INDEX_READ_ERRORS, SYNC_SCHEDULE_HOURS_UTC, SYNC_SCHEDULE_EXPRESSION, DYNAMO_LOCK_RETRY,
  checkImportPayload, indexHistoryBound, INDEX_HISTORY, sourceImportSettings, SOURCE_IMPORT_DEFAULTS, STATE_DATA_LIMIT_BYTES,
} from '../infra/constructs/sync-timing.js';

/** The longest total wait of a retrier: every interval at its maximum (no jitter), capped by maxDelay. */
function retryWaitSeconds(r: RetryProps): number {
  let total = 0;
  for (let i = 0; i < (r.maxAttempts ?? 3); i++) {
    const wait = (r.interval?.toSeconds() ?? 1) * (r.backoffRate ?? 2) ** i;
    total += r.maxDelay ? Math.min(wait, r.maxDelay.toSeconds()) : wait;
  }
  return total;
}

describe('sync timing', () => {
  it('ImportSource times out after 12 h, IndexSource after 24 h; the importer Task timeout is above the Lambda timeout', () => {
    expect(SYNC_TIMING.importTimeout.toSeconds()).toBe(43_200);
    expect(SYNC_TIMING.indexTimeout.toSeconds()).toBe(86_400);
    expect(SYNC_TIMING.importerLambdaTimeout.toSeconds()).toBe(900);
    expect(SYNC_TIMING.importBatchTaskTimeout.toSeconds()).toBeGreaterThan(SYNC_TIMING.importerLambdaTimeout.toSeconds());
  });

  // Plan section 1: fixed expiries, never extended.
  it('import ownership: start + 12 h + 30 min (45,000 s); index ownership: start + 24 h', () => {
    expect(IMPORT_LOCK.toSeconds()).toBe(45_000);
    expect(IMPORT_LOCK.toSeconds()).toBe(SYNC_TIMING.importTimeout.toSeconds() + SYNC_TIMING.queueHandoff.toSeconds());
    expect(INDEX_LOCK.toSeconds()).toBe(SYNC_TIMING.indexTimeout.toSeconds());
  });

  it('the queue handoff covers every SQS receive', () => {
    expect(SYNC_TIMING.queueHandoff.toSeconds()).toBeGreaterThanOrEqual(
      SYNC_TIMING.maxReceiveCount * SYNC_TIMING.queueVisibility.toSeconds(),
    );
    // AWS (Lambda with SQS): visibility timeout at least 6 times the function timeout.
    expect(SYNC_TIMING.queueVisibility.toSeconds()).toBeGreaterThanOrEqual(6 * SYNC_TIMING.consumerTimeout.toSeconds());
  });

  it('IMPORT_THROTTLE_RETRY waits longer than 1 importer call, with no jitter, and retries only a refused call', () => {
    expect(retryWaitSeconds(IMPORT_THROTTLE_RETRY)).toBe(1_050);
    expect(retryWaitSeconds(IMPORT_THROTTLE_RETRY)).toBeGreaterThan(SYNC_TIMING.importerLambdaTimeout.toSeconds());
    expect(IMPORT_THROTTLE_RETRY.jitterStrategy).toBe('NONE');
    expect(IMPORT_THROTTLE_RETRY.errors).toEqual(['Lambda.TooManyRequestsException']);
  });

  it('drainWait outlasts 1 importer call, and the native ownership retrier never retries an answer', () => {
    expect(SYNC_TIMING.drainWait.toSeconds()).toBe(960);
    expect(SYNC_TIMING.drainWait.toSeconds()).toBeGreaterThan(SYNC_TIMING.importerLambdaTimeout.toSeconds());
    expect(DYNAMO_LOCK_RETRY.errors).not.toContain('DynamoDB.ConditionalCheckFailedException');
    expect(DYNAMO_LOCK_RETRY.errors).not.toContain('States.ALL');
    expect(retryWaitSeconds(DYNAMO_LOCK_RETRY)).toBe(30);
  });

  it('the bounded retriers: control Lambdas 14 s, sends 35 s, capacity refusals 900 s', () => {
    expect([CONTROL_RETRY, SEND_RETRY, INDEX_CAPACITY_RETRY].map(retryWaitSeconds)).toEqual([14, 35, 900]);
    expect(CONTROL_RETRY.errors).not.toContain('States.ALL');
  });

  // R1 (ADR-0025): the acceptance and finalisation Lambdas throw `TransientAwsError` for a throttled or failed AWS
  // call; SDK v3 has no `ClientError`, so that name would retry nothing.
  it('CONTROL_RETRY retries the named transient error of the TypeScript handlers, not the retired ClientError', () => {
    expect(TRANSIENT_ERROR_NAME).toBe('TransientAwsError');
    expect(CONTROL_RETRY.errors).toContain(TRANSIENT_ERROR_NAME);
    expect(CONTROL_RETRY.errors).not.toContain('ClientError');
  });

  // Plan section 5: a transient GetIngestionJob error is retried by the next poll, not at once.
  it('GetIngestionJob: 30 s timeout; its transient errors have no retrier of their own', () => {
    expect(SYNC_TIMING.getJobTimeout.toSeconds()).toBe(30);
    expect(SYNC_TIMING.pollInterval.toSeconds()).toBe(60);
    expect(TRANSIENT_INDEX_READ_ERRORS).toContain('States.Timeout');
    expect(TRANSIENT_INDEX_READ_ERRORS).not.toContain('States.ALL');
  });

  it('each ImportSource schedule runs at 03:00 and 12:00 UTC (KB-8)', () => {
    expect(SYNC_SCHEDULE_HOURS_UTC).toEqual([3, 12]);
    expect(SYNC_SCHEDULE_EXPRESSION).toBe('cron(0 3,12 * * ? *)');
  });

  it('a healthy run is under 4 h', () => {
    expect(HEALTHY_RUN_HOURS).toBe(4);
  });

  it('ImportSource settings: defaults per source, context overrides, concurrency at most 40 (spec 3.4, 5)', () => {
    expect(sourceImportSettings(undefined, 'gitlab')).toEqual(SOURCE_IMPORT_DEFAULTS.gitlab);
    expect(sourceImportSettings({ confluence: { concurrency: 5 } }, 'confluence').concurrency).toBe(5);
    expect(() => sourceImportSettings({ gitlab: { concurrency: 41 } }, 'gitlab')).toThrow(/application cap 40/);
    expect(() => sourceImportSettings({ gitlab: { concurrency: 0 } }, 'gitlab')).toThrow(/positive integer/);
    expect(() => sourceImportSettings({ gitlab: { speed: 1 } }, 'gitlab')).toThrow(/not a setting/);
    expect(() => sourceImportSettings({ gitlab: { maxRoundsPerScope: 8 } }, 'gitlab')).toThrow(/not a setting/);
  });

  it('the parent state data holds the list and 1 result per item (256 KiB quota, 200,000 bytes with headroom)', () => {
    const names = (n: number) => Array.from({ length: n }, (_, i) => `company/team-${i % 40}/project-${i}`);
    expect(() => checkImportPayload('gitlab', names(960))).not.toThrow();
    const long = Array.from({ length: 2_000 }, (_, i) => `company/${'d'.repeat(30)}/team/project-${i}`);
    expect(() => checkImportPayload('gitlab', long)).toThrow(/over 200000/);
    // The estimate covers the real parent state: the list twice (input and results), each result's fields.
    const list = names(960);
    const state = {
      source: 'gitlab', functionArn: `arn:aws:lambda:eu-west-1:123456789012:function:${'importer'.repeat(8)}`,
      cleanupArn: `arn:aws:lambda:eu-west-1:123456789012:function:${'cleanup'.repeat(8)}`, projectsOrSpaces: list, concurrency: 40,
      acquired: true, results: list.map((projectOrSpace) => ({ projectOrSpace, status: 'unsafe', error: 'Lambda.TooManyRequestsException' })),
      cleanup: { status: 'done', deferred: 0 },
    };
    const estimate = 4096 + 2 * Buffer.byteLength(JSON.stringify(list)) + list.length * 120;
    expect(estimate).toBeGreaterThanOrEqual(Buffer.byteLength(JSON.stringify(state)));
    expect(STATE_DATA_LIMIT_BYTES).toBeLessThan(256 * 1024);
  });

  it('history: IndexSource stays under the 25,000-event quota (.claude/reports/d265-history-bounds.md)', () => {
    expect(INDEX_HISTORY).toEqual({ eventsPerPoll: 9, fixedEvents: 78 });
    expect(indexHistoryBound()).toBe(1_440 * 9 + 78);
    expect(indexHistoryBound()).toBeLessThan(25_000);
  });
});
