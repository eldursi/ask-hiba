// Added: the SDK error mapping, the freshness metric, the clients and the environment readers of the
// control path. The errors are the real SDK v3 classes, built with their constructors.
import { beforeEach, describe, expect, it } from 'vitest';
import { ThrottlingException as BedrockThrottling } from '@aws-sdk/client-bedrock-agent';
import {
  DynamoDBServiceException, InternalServerError, ProvisionedThroughputExceededException,
  RequestLimitExceeded, ResourceNotFoundException,
} from '@aws-sdk/client-dynamodb';
import { ExecutionDoesNotExist } from '@aws-sdk/client-sfn';
import { bedrockAgentClient, cloudWatchClient, dynamoDocumentClient, stepFunctionsClient } from '../aws/clients.js';
import { publishFreshness } from '../aws/freshness-metric.js';
import {
  TRANSIENT_ERROR_NAME, TransientAwsError, isAwsCallError, isTransientAwsError, retryableAsTransient,
} from '../aws/transient.js';
import { InvalidEvent, lastCompleteSyncItem, parseExecution, parseMoment } from '../core/source-record.js';
import { requiredEnv, requiredInt } from '../handlers/required-env.js';
import { FakeMetrics, cancelled, conditionalFailure, quietLogs } from './support/fake-control.js';

const meta = { $metadata: {} };
const withStatus = (httpStatusCode: number): DynamoDBServiceException =>
  new DynamoDBServiceException({ name: 'SomethingElse', $fault: 'server', $metadata: { httpStatusCode }, message: 'x' });
const connection = (code: string): Error => Object.assign(new Error(code), { code });

beforeEach(() => {
  quietLogs();
});

describe('TestTransientErrors', () => {
  it('throttling, 5xx, timeout and connection errors are transient', () => {
    const transient: unknown[] = [
      new BedrockThrottling({ message: 'slow', ...meta }),
      new ProvisionedThroughputExceededException({ message: 'x', ...meta }),
      new RequestLimitExceeded({ message: 'x', ...meta }),
      new InternalServerError({ message: 'x', ...meta }),
      withStatus(503), withStatus(429),
      // The retry middleware sets `$retryable` after the constructor.
      Object.assign(new DynamoDBServiceException({ name: 'Other', $fault: 'client', $metadata: {}, message: 'x' }), { $retryable: { throttling: true } }),
      Object.assign(new Error('t'), { name: 'TimeoutError' }), Object.assign(new Error('n'), { name: 'NetworkingError' }),
      connection('ECONNRESET'), connection('ETIMEDOUT'), connection('EAI_AGAIN'),
      cancelled(['TransactionConflict', 'None']), cancelled(['None', 'ThrottlingError']),
      cancelled(['ProvisionedThroughputExceeded', 'None']),
    ];
    for (const error of transient) expect(isTransientAwsError(error), String((error as Error).name)).toBe(true);
  });

  it('an answer or a coding error is not transient', () => {
    const answers: unknown[] = [
      conditionalFailure(), new ResourceNotFoundException({ message: 'x', ...meta }), new ExecutionDoesNotExist({ message: 'x', ...meta }),
      withStatus(400), withStatus(404), cancelled(['ConditionalCheckFailed', 'None']), cancelled(['None']),
      new TypeError('x'), new Error('plain'), connection('EACCES'), 'a string', null, undefined, { name: 'ThrottlingException' },
    ];
    for (const error of answers) expect(isTransientAwsError(error), JSON.stringify(error) ?? String(error)).toBe(false);
  });

  it('a service or connection error is a failed call and a coding error is not', () => {
    expect(isAwsCallError(conditionalFailure())).toBe(true);
    expect(isAwsCallError(connection('ECONNRESET'))).toBe(true);
    expect(isAwsCallError(Object.assign(new Error('t'), { name: 'TimeoutError' }))).toBe(true);
    for (const error of [new TypeError('x'), new RangeError('x'), 'text', null, { $fault: 'client' }]) expect(isAwsCallError(error)).toBe(false);
  });

  it('a transient error leaves as TransientAwsError with its cause and a plain error passes', async () => {
    const throttled = new BedrockThrottling({ message: 'Rate exceeded', ...meta });
    const wrapped = await retryableAsTransient(() => Promise.reject(throttled)).catch((e: unknown) => e);
    expect(wrapped).toBeInstanceOf(TransientAwsError);
    expect(wrapped).toMatchObject({ name: 'TransientAwsError', message: 'ThrottlingException: Rate exceeded', cause: throttled });
    expect(TRANSIENT_ERROR_NAME).toBe('TransientAwsError');
    const answer = conditionalFailure();
    await expect(retryableAsTransient(() => Promise.reject(answer))).rejects.toBe(answer);
    const text = await retryableAsTransient(() => Promise.reject(connection('ECONNRESET'))).catch((e: unknown) => e);
    expect(text).toMatchObject({ name: 'TransientAwsError' });
    expect(await retryableAsTransient(async () => 7)).toBe(7);
  });
});

describe('TestFreshnessMetric', () => {
  it('a metric is 1 count per source', async () => {
    const cloudwatch = new FakeMetrics();
    expect(await publishFreshness(cloudwatch, 'RagIngestion/Sync', 'LastCompleteSyncUpdated', 'gitlab')).toBe(true);
    expect(cloudwatch.calls).toHaveLength(1);
  });

  it('a failure is logged with the literal term the log filter reads and changes nothing else', async () => {
    const logs = quietLogs();
    const failed = await publishFreshness(new FakeMetrics(connection('ECONNRESET')), 'RagIngestion/Sync', 'LastCompleteSyncUpdated', 'gitlab');
    expect(failed).toBe(false);
    expect(String(logs.error.mock.calls[0]?.[0])).toContain('RAG_SYNC_METRIC_FAILED gitlab');
  });
});

describe('TestEvents', () => {
  it('an execution needs an id a name and a start time', () => {
    const run = { Id: 'arn', Name: 'n', StartTime: '2026-12-02T12:00:00.123Z' };
    expect(parseExecution(run)).toEqual(run);
    for (const field of ['Id', 'Name', 'StartTime']) {
      expect(() => parseExecution({ ...run, [field]: '' })).toThrow(InvalidEvent);
      expect(() => parseExecution({ ...run, [field]: 3 })).toThrow(InvalidEvent);
    }
    for (const bad of [undefined, null, 'x']) expect(() => parseExecution(bad)).toThrow(InvalidEvent);
  });

  it('a time must parse and keeps its milliseconds out of the stored string', () => {
    expect(parseMoment('2026-12-02T12:00:00.123Z').getTime()).toBe(Date.parse('2026-12-02T12:00:00.123Z'));
    expect(() => parseMoment('yesterday')).toThrow(InvalidEvent);
  });

  it('the last complete sync refuses an incomplete import and a missing job id', () => {
    const request = { source: 'gitlab', importId: 'r', snapshotCapturedAt: '2026-11-18T03:00:00Z', importComplete: false, partial: false };
    expect(() => lastCompleteSyncItem('gitlab', request, 'job', 'x')).toThrow(/not complete/);
    expect(() => lastCompleteSyncItem('gitlab', { ...request, importComplete: true }, '', 'x')).toThrow(/no ingestion job id/);
  });
});

describe('TestEnvironment', () => {
  it('a required variable is read from the given environment', () => {
    expect(requiredEnv({ A: 'x' }, 'A')).toBe('x');
    expect(() => requiredEnv({}, 'A')).toThrow('missing required env var: A');
    expect(() => requiredEnv({ A: '' }, 'A')).toThrow('missing required env var: A');
  });

  it('a seconds variable is a whole number', () => {
    expect(requiredInt({ A: '960' }, 'A')).toBe(960);
    expect(requiredInt({ A: '0' }, 'A')).toBe(0);
    for (const text of ['-1', '1.5', 'soon', ' ']) expect(() => requiredInt({ A: text }, 'A'), text).toThrow();
  });
});

describe('TestClients', () => {
  it('each client answers send', () => {
    for (const make of [dynamoDocumentClient, stepFunctionsClient, bedrockAgentClient, cloudWatchClient]) {
      expect(typeof make().send).toBe('function');
    }
  });
});
