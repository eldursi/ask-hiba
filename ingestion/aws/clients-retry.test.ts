// The SDK retry budget of every ingestion client: transient AWS errors are retried by the SDK as before.
// The SDK's standard retry mode makes 3 attempts and the DynamoDB client 4; the CloudWatch client (a best-effort metric) makes 2.
import { describe, expect, it } from 'vitest';
import {
  bedrockAgentClient,
  cloudWatchClient,
  dynamoDocumentClient,
  s3Client,
  secretsClient,
  stepFunctionsClient,
} from './clients.js';

const attempts = async (client: unknown): Promise<number> =>
  (client as { config: { maxAttempts: () => Promise<number> } }).config.maxAttempts();

describe('SDK retries of the ingestion clients', () => {
  it.each([
    ['S3', s3Client, 3],
    ['DynamoDB', dynamoDocumentClient, 4],
    ['Secrets Manager', secretsClient, 3],
    ['Step Functions', stepFunctionsClient, 3],
    ['Bedrock Agent', bedrockAgentClient, 3],
    ['CloudWatch', cloudWatchClient, 2],
  ])('%s makes the SDK default of attempts', async (_name, make, expected) => {
    expect(await attempts(make())).toBe(expected);
  });
});
