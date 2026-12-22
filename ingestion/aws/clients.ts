// AWS SDK v3 client factories for ingestion Lambdas. Control handlers cache clients per container while
// importer and cleanup handlers construct them per invocation. Every client is pinned to
// eu-west-1 (AGENTS.md rule 1) and has a connection timeout and a request timeout that abort the request.
//
// `throwOnRequestTimeout: true` is required: without it the SDK's HTTP handler only logs a warning when
// `requestTimeout` passes, and the request goes on. The request timeout covers the time to the response headers,
// including the upload of the request body. The SDK retries a timed-out request (its standard mode: 3 attempts;
// DynamoDB 4; CloudWatch 2 here). The retry counts are the SDK defaults and stay as they are.
//
// The worst case of 1 call is `attempts x requestTimeout` plus the SDK backoff (under 1 s per retry):
// - Control clients (DynamoDB, Step Functions, Bedrock Agent, Secrets Manager): 5 s. DynamoDB makes 4 attempts
//   (20 s) and the others 3 (15 s), against the 30 s of the acceptance, finalisation and consumer Lambdas.
// - S3: 30 s. 3 attempts make 90 s plus backoff. The importer stops before its next read at 120 s left
//   (`TIME_MARGIN_MS`), and the cleanup at 60 s (`CLEANUP_TIME_MARGIN_MS`), so 1 hung S3 call at the importer's
//   stop point (about 92 s) fails before the deadline; at the cleanup's stop point it can outlast the 60 s and end as a Lambda timeout.
// - CloudWatch: 3 s and 2 attempts, 6 s in all (the metric is best effort).
// These bounds are for 1 call. A handler that chains calls (the acceptance Lambda: a Get, a DescribeExecution,
// a Bedrock read and a Put; the consumer: 2 calls) can still run into its Lambda timeout when several calls
// are slow. A Lambda timeout is also an error of the call (`Sandbox.Timedout`), so the workflow handles it by its Catch or Retry blocks.
// The request timeout ends at the response headers: a response body that stalls afterwards is not bounded.
import { BedrockAgentClient } from '@aws-sdk/client-bedrock-agent';
import { CloudWatchClient } from '@aws-sdk/client-cloudwatch';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { S3Client } from '@aws-sdk/client-s3';
import { SecretsManagerClient } from '@aws-sdk/client-secrets-manager';
import { SFNClient } from '@aws-sdk/client-sfn';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import type { SendClient } from './send-client.js';

export const INGESTION_REGION = 'eu-west-1';

const handler = (connectionTimeout: number, requestTimeout: number) => ({
  connectionTimeout,
  requestTimeout,
  throwOnRequestTimeout: true,
});

/** The Region and the HTTP timeouts (ms) of a client: the 3 kinds above. Exported for the tests. */
export const CLIENT_CONFIG = {
  control: { region: INGESTION_REGION, requestHandler: handler(2_000, 5_000) },
  s3: { region: INGESTION_REGION, requestHandler: handler(2_000, 30_000) },
  cloudWatch: { region: INGESTION_REGION, maxAttempts: 2, requestHandler: handler(2_000, 3_000) },
} as const;

export const dynamoDocumentClient = (): SendClient =>
  DynamoDBDocumentClient.from(new DynamoDBClient(CLIENT_CONFIG.control));
export const s3Client = (): S3Client => new S3Client(CLIENT_CONFIG.s3);
export const secretsClient = (): SecretsManagerClient => new SecretsManagerClient(CLIENT_CONFIG.control);
export const stepFunctionsClient = (): SendClient => new SFNClient(CLIENT_CONFIG.control);
export const bedrockAgentClient = (): SendClient => new BedrockAgentClient(CLIENT_CONFIG.control);
export const cloudWatchClient = (): SendClient => new CloudWatchClient(CLIENT_CONFIG.cloudWatch);
