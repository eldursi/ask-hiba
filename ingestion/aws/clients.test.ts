// The Region and the HTTP timeouts of every ingestion client, read from the resolved client config, and the proof
// that `requestTimeout` aborts a request only with `throwOnRequestTimeout` (a local server that never answers).
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { DynamoDBClient, GetItemCommand } from '@aws-sdk/client-dynamodb';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  CLIENT_CONFIG,
  bedrockAgentClient,
  cloudWatchClient,
  dynamoDocumentClient,
  s3Client,
  secretsClient,
  stepFunctionsClient,
} from './clients.js';

type Resolved = {
  config: {
    region: () => Promise<string>;
    requestHandler: { configProvider?: Promise<Record<string, unknown>> };
  };
};
const handlerConfig = async (client: unknown): Promise<Record<string, unknown>> => {
  // `NodeHttpHandler` resolves its options lazily: they are in `configProvider` until its first request.
  return (client as Resolved).config.requestHandler.configProvider!;
};

describe.each([
  ['S3', s3Client, 2_000, 30_000],
  ['DynamoDB', dynamoDocumentClient, 2_000, 5_000],
  ['Secrets Manager', secretsClient, 2_000, 5_000],
  ['Step Functions', stepFunctionsClient, 2_000, 5_000],
  ['Bedrock Agent', bedrockAgentClient, 2_000, 5_000],
  ['CloudWatch', cloudWatchClient, 2_000, 3_000],
])('the %s client', (_name, make, connectionTimeout, requestTimeout) => {
  it('is pinned to eu-west-1 whatever AWS_REGION says', async () => {
    const saved = process.env.AWS_REGION;
    process.env.AWS_REGION = 'us-east-1';
    try {
      expect(await (make() as unknown as Resolved).config.region()).toBe('eu-west-1');
    } finally {
      if (saved === undefined) delete process.env.AWS_REGION;
      else process.env.AWS_REGION = saved;
    }
  });

  it(`has a ${connectionTimeout} ms connection timeout and a ${requestTimeout} ms request timeout that throws`, async () => {
    expect(await handlerConfig(make())).toMatchObject({
      connectionTimeout,
      requestTimeout,
      throwOnRequestTimeout: true,
    });
  });
});

describe('requestTimeout aborts the request only with throwOnRequestTimeout (the installed @smithy/node-http-handler)', () => {
  let server: Server;
  let endpoint: string;
  const sockets = new Set<import('node:net').Socket>();
  beforeAll(async () => {
    // Accepts the connection and the request, and never answers.
    server = createServer(() => {});
    server.on('connection', (socket) => {
      sockets.add(socket);
      socket.on('close', () => sockets.delete(socket));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    endpoint = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    for (const socket of sockets) socket.destroy();
    await new Promise((resolve) => server.close(resolve));
  });

  const client = (throwOnRequestTimeout: boolean | undefined) =>
    new DynamoDBClient({
      region: 'eu-west-1',
      endpoint,
      maxAttempts: 1,
      credentials: { accessKeyId: 'dummy', secretAccessKey: 'dummy' },
      requestHandler: {
        connectionTimeout: 1_000,
        requestTimeout: 200,
        ...(throwOnRequestTimeout === undefined ? {} : { throwOnRequestTimeout }),
      },
    });
  const get = (c: DynamoDBClient) => c.send(new GetItemCommand({ TableName: 't', Key: { pk: { S: 'k' } } }));

  it('with throwOnRequestTimeout the call fails with a TimeoutError after about the timeout', async () => {
    const started = Date.now();
    await expect(get(client(true))).rejects.toMatchObject({ name: 'TimeoutError' });
    expect(Date.now() - started).toBeLessThan(2_000);
  });

  it('the settings of the real clients abort the same way (their handler options with a short timeout)', async () => {
    const real = CLIENT_CONFIG.control.requestHandler;
    const c = new DynamoDBClient({
      region: 'eu-west-1',
      endpoint,
      maxAttempts: 1,
      credentials: { accessKeyId: 'dummy', secretAccessKey: 'dummy' },
      requestHandler: { ...real, requestTimeout: 200 },
    });
    await expect(get(c)).rejects.toMatchObject({ name: 'TimeoutError' });
  });

  it('without it the request is still pending long after the timeout (the SDK only logs a warning)', async () => {
    const warnings: string[] = [];
    const c = new DynamoDBClient({
      region: 'eu-west-1',
      endpoint,
      maxAttempts: 1,
      credentials: { accessKeyId: 'dummy', secretAccessKey: 'dummy' },
      requestHandler: { connectionTimeout: 1_000, requestTimeout: 200 },
      logger: { debug() {}, info() {}, warn: (m: unknown) => warnings.push(String(m)), error() {} },
    });
    const controller = new AbortController();
    const outcome = get2(c, controller);
    const winner = await Promise.race([
      outcome.then(
        () => 'settled',
        () => 'settled',
      ),
      new Promise((r) => setTimeout(() => r('pending'), 800)),
    ]);
    controller.abort();
    await outcome.catch(() => undefined);
    expect(winner).toBe('pending');
  });
});

const get2 = (c: DynamoDBClient, controller: AbortController) =>
  c.send(new GetItemCommand({ TableName: 't', Key: { pk: { S: 'k' } } }), { abortSignal: controller.signal });
