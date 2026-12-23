// ADR-0029: public docs on the regional query API; S3 stays private.
import { CfnOutput, RemovalPolicy, Stack } from 'aws-cdk-lib';
import {
  AwsIntegration,
  AuthorizationType,
  CfnMethod,
  ContentHandling,
  MockIntegration,
  PassthroughBehavior,
  type RestApi,
} from 'aws-cdk-lib/aws-apigateway';
import { PolicyStatement, Role, ServicePrincipal } from 'aws-cdk-lib/aws-iam';
import { Bucket, BlockPublicAccess, BucketEncryption } from 'aws-cdk-lib/aws-s3';
import { BucketDeployment, Source } from 'aws-cdk-lib/aws-s3-deployment';
import { StringParameter, ParameterTier } from 'aws-cdk-lib/aws-ssm';
import { Construct } from 'constructs';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { scopedName } from '../deployment-name.js';

export const DOCS_SITE_PATH = fileURLToPath(new URL('../../site', import.meta.url));

interface DocsSiteConstructProps {
  readonly api: RestApi;
  readonly sourcePath: string;
  readonly removalPolicy: RemovalPolicy;
}

export class DocsSiteConstruct extends Construct {
  constructor(scope: Construct, id: string, props: DocsSiteConstructProps) {
    super(scope, id);
    if (!existsSync(props.sourcePath)) {
      throw new Error(
        `--context docsSite=true needs the built assets at ${props.sourcePath} (run zensical build first)`,
      );
    }
    const bucket = new Bucket(this, 'Bucket', {
      blockPublicAccess: BlockPublicAccess.BLOCK_ALL,
      encryption: BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      removalPolicy: props.removalPolicy,
      autoDeleteObjects: props.removalPolicy === RemovalPolicy.DESTROY,
    });
    new BucketDeployment(this, 'Deploy', {
      sources: [Source.asset(props.sourcePath)],
      destinationBucket: bucket,
      prune: true,
    });
    const role = new Role(this, 'ReadRole', { assumedBy: new ServicePrincipal('apigateway.amazonaws.com') });
    role.addToPolicy(new PolicyStatement({ actions: ['s3:GetObject'], resources: [bucket.arnForObjects('*')] }));

    const { api } = props;
    // Binary settings are API-wide. Synthetic preflight responses must stay text.
    for (const node of api.node.findAll()) {
      if (node instanceof CfnMethod && node.httpMethod === 'OPTIONS') {
        node.addPropertyOverride('Integration.ContentHandling', 'CONVERT_TO_TEXT');
        node.addPropertyOverride('Integration.IntegrationResponses.0.ContentHandling', 'CONVERT_TO_TEXT');
      }
    }
    // Include the binary configuration in the deployment hash as well as the methods.
    api.latestDeployment?.addToLogicalId({ binaryMediaTypes: ['*/*'] });
    const docs = api.root.addResource('docs');
    docs.addMethod(
      'GET',
      new MockIntegration({
        requestTemplates: { 'application/json': '{"statusCode": 302}' },
        passthroughBehavior: PassthroughBehavior.NEVER,
        contentHandling: ContentHandling.CONVERT_TO_TEXT,
        integrationResponses: [
          {
            statusCode: '302',
            contentHandling: ContentHandling.CONVERT_TO_TEXT,
            responseParameters: { 'method.response.header.Location': "'docs/index.html'" },
            responseTemplates: { 'application/json': '' },
          },
        ],
      }),
      {
        authorizationType: AuthorizationType.NONE,
        methodResponses: [{ statusCode: '302', responseParameters: { 'method.response.header.Location': true } }],
      },
    );
    docs.addProxy({ anyMethod: false }).addMethod(
      'GET',
      new AwsIntegration({
        service: 's3',
        path: `${bucket.bucketName}/{key}`,
        integrationHttpMethod: 'GET',
        options: {
          credentialsRole: role,
          requestParameters: { 'integration.request.path.key': 'method.request.path.proxy' },
          passthroughBehavior: PassthroughBehavior.WHEN_NO_MATCH,
          integrationResponses: [
            {
              statusCode: '200',
              responseParameters: { 'method.response.header.Content-Type': 'integration.response.header.Content-Type' },
            },
            { statusCode: '404', selectionPattern: '403|404' },
            { statusCode: '400', selectionPattern: '4(?!03|04)\\d{2}' },
            { statusCode: '500', selectionPattern: '5\\d{2}' },
          ],
        },
      }),
      {
        authorizationType: AuthorizationType.NONE,
        requestParameters: { 'method.request.path.proxy': true },
        methodResponses: [
          { statusCode: '200', responseParameters: { 'method.response.header.Content-Type': true } },
          { statusCode: '400' },
          { statusCode: '404' },
          { statusCode: '500' },
        ],
      },
    );

    const url = `${api.url}docs/index.html`;
    new StringParameter(this, 'DocsUrl', {
      parameterName: scopedName(this, '/ask-hiba/docs-url'),
      stringValue: url,
      tier: ParameterTier.STANDARD,
    });
    new CfnOutput(Stack.of(this), 'DocsUrl', { value: url });
  }
}
