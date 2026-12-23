// The 1 home for the sync machines' timing numbers (infra/constructs/sync-timing.ts). Each test pins
// a number or a relation between numbers; architecture/sync-cadence checks the deployed values.
import { describe, it, expect } from 'vitest';
import type { RetryProps } from 'aws-cdk-lib/aws-stepfunctions';
import { SYNC_SOURCES, TRANSIENT_ERROR_NAME } from '../../contracts/runtime-constants.js';
import {
  SYNC_TIMING,
  IMPORT_LOCK,
  INDEX_LOCK,
  IMPORT_THROTTLE_RETRY,
  CONTROL_RETRY,
  SEND_RETRY,
  INDEX_CAPACITY_RETRY,
  TRANSIENT_INDEX_READ_ERRORS,
  SYNC_SCHEDULE_HOURS_UTC,
  SYNC_SCHEDULE_EXPRESSION,
  DYNAMO_LOCK_RETRY,
  checkImportPayload,
  STATE_DATA_LIMIT_BYTES,
  IMPORT_DURATION_ALARM,
  IMPORT_TIME_MARGIN,
} from './sync-timing.js';
import {
  IMPORT_REQUESTS_PER_DOCUMENT,
  IMPORT_STEP_HEADROOM_SECONDS,
  importStepSeconds,
  MAX_IMPORT_CONCURRENCY,
  SOURCE_IMPORT_DEFAULTS,
  sourceImportSettings,
} from '../source-import-settings.js';

/** The longest total wait of a retrier: every interval at its maximum (no jitter), capped by maxDelay. */
const retryWaitSeconds = (r: RetryProps): number => {
  let total = 0;
  for (let i = 0; i < (r.maxAttempts ?? 3); i++) {
    const wait = (r.interval?.toSeconds() ?? 1) * (r.backoffRate ?? 2) ** i;
    total += r.maxDelay ? Math.min(wait, r.maxDelay.toSeconds()) : wait;
  }
  return total;
};

describe('sync timing', () => {
  it('ImportSource times out after 12 h, IndexSource after 24 h; the importer Task timeout is above the Lambda timeout', () => {
    expect(SYNC_TIMING.importTimeout.toSeconds()).toBe(43_200);
    expect(SYNC_TIMING.indexTimeout.toSeconds()).toBe(86_400);
    expect(SYNC_TIMING.importerLambdaTimeout.toSeconds()).toBe(900);
    expect(SYNC_TIMING.importBatchTaskTimeout.toSeconds()).toBeGreaterThan(
      SYNC_TIMING.importerLambdaTimeout.toSeconds(),
    );
  });

  // Fixed expiries, never extended.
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

  it('the bounded retriers: control Lambdas 14 s, sends 35 s, capacity refusals 10,860 s', () => {
    expect([CONTROL_RETRY, SEND_RETRY, INDEX_CAPACITY_RETRY].map(retryWaitSeconds)).toEqual([14, 35, 10_860]);
    expect(CONTROL_RETRY.errors).not.toContain('States.ALL');
  });

  it('INDEX_CAPACITY_RETRY: 10 attempts, 60 s doubling to at most 30 min, no jitter, inside the 24 h IndexSource timeout', () => {
    expect(INDEX_CAPACITY_RETRY.maxAttempts).toBe(10);
    expect(INDEX_CAPACITY_RETRY.interval?.toSeconds()).toBe(60);
    expect(INDEX_CAPACITY_RETRY.backoffRate).toBe(2);
    expect(INDEX_CAPACITY_RETRY.maxDelay?.toSeconds()).toBe(1_800);
    expect(INDEX_CAPACITY_RETRY.jitterStrategy).toBeUndefined();
    expect(retryWaitSeconds(INDEX_CAPACITY_RETRY)).toBeLessThan(SYNC_TIMING.indexTimeout.toSeconds());
  });

  // ADR-0025: the acceptance and finalisation Lambdas throw `TransientAwsError` for a throttled or failed AWS
  // call.
  it('CONTROL_RETRY retries the named transient error of the TypeScript handlers', () => {
    expect(TRANSIENT_ERROR_NAME).toBe('TransientAwsError');
    expect(CONTROL_RETRY.errors).toContain(TRANSIENT_ERROR_NAME);
  });

  // A transient GetIngestionJob error is retried by the next poll, not at once.
  it('GetIngestionJob: 30 s timeout; its transient errors have no retrier of their own', () => {
    expect(SYNC_TIMING.getJobTimeout.toSeconds()).toBe(30);
    expect(SYNC_TIMING.pollInterval.toSeconds()).toBe(60);
    expect(TRANSIENT_INDEX_READ_ERRORS).toContain('States.Timeout');
    expect(TRANSIENT_INDEX_READ_ERRORS).not.toContain('States.ALL');
  });

  it('each ImportSource schedule runs at 03:00 and 12:00 UTC', () => {
    expect(SYNC_SCHEDULE_HOURS_UTC).toEqual([3, 12]);
    expect(SYNC_SCHEDULE_EXPRESSION).toBe('cron(0 3,12 * * ? *)');
  });

  it('ImportSource settings: defaults per source, context overrides, concurrency at most 40', () => {
    expect(sourceImportSettings(undefined, 'gitlab')).toEqual(SOURCE_IMPORT_DEFAULTS.gitlab);
    expect(sourceImportSettings({ confluence: { concurrency: 5 } }, 'confluence').concurrency).toBe(5);
    expect(() => sourceImportSettings({ gitlab: { concurrency: 41 } }, 'gitlab')).toThrow(/application cap 40/);
    expect(() => sourceImportSettings({ gitlab: { concurrency: 0 } }, 'gitlab')).toThrow(/positive integer/);
    expect(() => sourceImportSettings({ gitlab: { speed: 1 } }, 'gitlab')).toThrow(/not a setting/);
  });

  it('the parent state data holds the list and 1 result per item (256 KiB quota, 200,000 bytes with headroom)', () => {
    const names = (n: number) => Array.from({ length: n }, (_, i) => `company/team-${i % 40}/project-${i}`);
    expect(() => checkImportPayload('gitlab', names(960))).not.toThrow();
    // 960 paths of 48 characters fit; 1,200 do not.
    const paths48 = (n: number) =>
      Array.from({ length: n }, (_, i) => `company/${'d'.repeat(32)}/p-${String(i).padStart(5, '0')}`);
    expect(paths48(1)[0]).toHaveLength(48);
    expect(() => checkImportPayload('gitlab', paths48(960))).not.toThrow();
    expect(() => checkImportPayload('gitlab', paths48(1_200))).toThrow(/over 200000/);
    // The estimate covers the largest parent state: the list once (before the Map) or the results, which name each item.
    const list = names(960);
    const state = {
      source: 'gitlab',
      functionArn: `arn:aws:lambda:eu-west-1:123456789012:function:${'importer'.repeat(8)}`,
      cleanupArn: `arn:aws:lambda:eu-west-1:123456789012:function:${'cleanup'.repeat(8)}`,
      concurrency: 40,
      acquired: true,
      results: list.map((projectOrSpace) => ({
        projectOrSpace,
        status: 'unsafe',
        error: 'Lambda.TooManyRequestsException',
      })),
      cleanup: { status: 'done', deferred: 0 },
    };
    const estimate = 4096 + Buffer.byteLength(JSON.stringify(list)) + list.length * 120;
    expect(estimate).toBeGreaterThanOrEqual(Buffer.byteLength(JSON.stringify(state)));
    expect(STATE_DATA_LIMIT_BYTES).toBeLessThan(256 * 1024);
  });
});

// The importer checks its deadline only after each step of
// BATCH_SIZE documents, and each call is paced at requestsPerMinute / concurrency. A step that outlasts the
// headroom between the stop point and the Duration alarm makes healthy calls trip the alarm or time out.
// Synth must refuse such a setting.
describe('import step time', () => {
  it('the headroom is the alarm threshold minus the planned stop point: 840 - 780 = 60 s', () => {
    const stopPoint = SYNC_TIMING.importerLambdaTimeout.toSeconds() - IMPORT_TIME_MARGIN.toSeconds();
    expect(IMPORT_STEP_HEADROOM_SECONDS).toBe(IMPORT_DURATION_ALARM.toSeconds() - stopPoint);
    expect(IMPORT_STEP_HEADROOM_SECONDS).toBe(60);
  });

  // A GitLab document is a file read plus a commit read for its date, so 2 at worst.
  it('a GitLab document costs 2 source requests (file and commit), a Confluence page 1', () => {
    expect(IMPORT_REQUESTS_PER_DOCUMENT).toEqual({ gitlab: 2, confluence: 1 });
  });

  it('the defaults pass', () => {
    for (const source of SYNC_SOURCES) {
      expect(() => sourceImportSettings(undefined, source)).not.toThrow();
      expect(importStepSeconds(source, SOURCE_IMPORT_DEFAULTS[source])).toBeLessThanOrEqual(
        IMPORT_STEP_HEADROOM_SECONDS,
      );
    }
  });

  it('a step is documents x requests x 60 x concurrency / requestsPerMinute seconds', () => {
    expect(importStepSeconds('gitlab', { requestsPerMinute: 200, concurrency: 4 })).toBe(60);
    expect(importStepSeconds('confluence', { requestsPerMinute: 300, concurrency: 12 })).toBe(60);
  });

  it('a concurrency that is too high for the default rate is refused, naming the setting', () => {
    expect(() => sourceImportSettings({ gitlab: { concurrency: 5 } }, 'gitlab')).toThrow(
      /sourceImport\.gitlab\.concurrency/,
    );
    expect(() => sourceImportSettings({ confluence: { concurrency: 40 } }, 'confluence')).toThrow(
      /sourceImport\.confluence\.concurrency/,
    );
    expect(MAX_IMPORT_CONCURRENCY).toBe(40);
  });

  it('the boundary: 60 s passes and the next concurrency is refused', () => {
    expect(sourceImportSettings({ gitlab: { concurrency: 4 } }, 'gitlab').concurrency).toBe(4);
    expect(() => sourceImportSettings({ gitlab: { concurrency: 5 } }, 'gitlab')).toThrow(
      /75 s.*use concurrency 4 or less/,
    );
    expect(sourceImportSettings({ confluence: { concurrency: 12 } }, 'confluence').concurrency).toBe(12);
    expect(() => sourceImportSettings({ confluence: { concurrency: 13 } }, 'confluence')).toThrow(
      /sourceImport\.confluence\.concurrency/,
    );
  });

  it('a requestsPerMinute that is too low for the concurrency is refused, and a higher rate allows more concurrency', () => {
    expect(() => sourceImportSettings({ gitlab: { requestsPerMinute: 20 } }, 'gitlab')).toThrow(
      /sourceImport\.gitlab\.concurrency/,
    );
    expect(sourceImportSettings({ gitlab: { requestsPerMinute: 2000, concurrency: 40 } }, 'gitlab').concurrency).toBe(
      40,
    );
  });
});
