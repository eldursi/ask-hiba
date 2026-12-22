// SourceMock: fake GitLab and Confluence APIs for a dev sync test (context `sourceMock=true`, dev only).
// 1 HTTP API and 1 Lambda with fixed data (`infra/lambdas/source-mock`). It holds no real content and
// ignores credentials, so the importers get 2 fake secrets from here instead of the real ones.
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Duration, SecretValue } from 'aws-cdk-lib';
import { HttpApi } from 'aws-cdk-lib/aws-apigatewayv2';
import { HttpLambdaIntegration } from 'aws-cdk-lib/aws-apigatewayv2-integrations';
import { Runtime } from 'aws-cdk-lib/aws-lambda';
import { NodejsFunction } from 'aws-cdk-lib/aws-lambda-nodejs';
import { Secret, type ISecret } from 'aws-cdk-lib/aws-secretsmanager';
import { Construct } from 'constructs';
import { opsLogGroup } from './log-retention.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const ENTRY = join(HERE, '..', 'lambdas', 'source-mock', 'index.ts');

export class SourceMock extends Construct {
  readonly gitlabBaseUrl: string;
  readonly confluenceBaseUrl: string;
  readonly gitlabSecret: ISecret;
  readonly confluenceSecret: ISecret;

  /** Scenario switches (dev only): `slowGitlab`, `latencyMs` per answer (at most 20 s), `retryAfterSeconds` 429 windows. */
  constructor(
    scope: Construct,
    id: string,
    switches: { slowGitlab: boolean; latencyMs: number | undefined; retryAfterSeconds: number | undefined },
  ) {
    super(scope, id);
    const fn = new NodejsFunction(this, 'Fn', {
      runtime: Runtime.NODEJS_24_X,
      entry: ENTRY,
      handler: 'handler',
      timeout: Duration.seconds(25),
      environment: {
        ...(switches.slowGitlab ? { MOCK_SLOW_GITLAB: 'true' } : {}),
        ...(switches.latencyMs ? { MOCK_LATENCY_MS: String(Math.min(switches.latencyMs, 20_000)) } : {}),
        ...(switches.retryAfterSeconds ? { MOCK_RETRY_AFTER_SECONDS: String(switches.retryAfterSeconds) } : {}),
      },
      logGroup: opsLogGroup(this, 'Logs'),
    });
    const api = new HttpApi(this, 'Api', { defaultIntegration: new HttpLambdaIntegration('Mock', fn) });
    this.gitlabBaseUrl = `${api.apiEndpoint}/gitlab`;
    this.confluenceBaseUrl = `${api.apiEndpoint}/confluence`;
    // Fake values on purpose: the mock checks no credentials.
    this.gitlabSecret = new Secret(this, 'GitlabToken', {
      secretStringValue: SecretValue.unsafePlainText('mock-token'),
    });
    this.confluenceSecret = new Secret(this, 'ConfluenceToken', {
      secretStringValue: SecretValue.unsafePlainText('{"email":"mock@example.com","token":"mock-token"}'),
    });
  }
}
