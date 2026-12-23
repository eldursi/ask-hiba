// InvocationLoggingConstruct (Generative AI Lens GENOPS02-BP02): turns on Amazon Bedrock model
// invocation logging to 1 CloudWatch log group. Owner decision: the invocation log stays.
//
// The setting is 1 per account and Region: it also logs other workloads' Bedrock calls there, and it
// replaces any configuration that exists. So the stack sets it only with context `invocationLogging=on`.
//
// The records hold every prompt (question and retrieved passages) and answer before the guardrail
// masks them. AWS: "you must assume that these prompt and completion logs contain sensitive
// information ... encrypt log data with a KMS key, apply a data protection policy to the log group"
// (https://aws.amazon.com/blogs/security/implementing-least-privilege-access-for-amazon-bedrock/). So: a KMS key with rotation, 30-day retention, and masking on read for anyone
// without logs:Unmask. Masking starts at ingestion; it is not retroactive.
//
// CloudFormation has no resource type for this setting (the regional availability API rejects
// AWS::Bedrock::ModelInvocationLoggingConfiguration), so 1 AwsCustomResource calls the
// Bedrock API. The KB stays a native CloudFormation resource (rule 12).
import { Arn, ArnFormat, Duration, RemovalPolicy, Stack } from 'aws-cdk-lib';
import { Key } from 'aws-cdk-lib/aws-kms';
import { DataIdentifier, DataProtectionPolicy, LogGroup, RetentionDays } from 'aws-cdk-lib/aws-logs';
import { PolicyStatement, Role, ServicePrincipal } from 'aws-cdk-lib/aws-iam';
import { AwsCustomResource, AwsCustomResourcePolicy, PhysicalResourceId } from 'aws-cdk-lib/custom-resources';
import { Construct } from 'constructs';
import { opsLogGroup } from './log-retention.js';

export const INVOCATION_LOG_GROUP_NAME = '/ask-hiba/bedrock-invocations';

// Masked on read in the log group. The generic types plus the UK ones, matching the UK national
// insurance number in the guardrail's output PII list (OUTPUT_PII_ENTITIES). [VERIFY] the country
// types with the owner.
const MASKED = [
  DataIdentifier.NAME,
  DataIdentifier.EMAILADDRESS,
  DataIdentifier.ADDRESS,
  DataIdentifier.IPADDRESS,
  DataIdentifier.PHONENUMBER_GB,
  DataIdentifier.NATIONALINSURANCENUMBER_GB,
  DataIdentifier.CREDITCARDNUMBER,
  DataIdentifier.AWSSECRETKEY,
  DataIdentifier.OPENSSHPRIVATEKEY,
  DataIdentifier.PGPPRIVATEKEY,
  DataIdentifier.PKCSPRIVATEKEY,
  DataIdentifier.PUTTYPRIVATEKEY,
];

export interface InvocationLoggingConstructProps {
  readonly removalPolicy: RemovalPolicy;
}

export class InvocationLoggingConstruct extends Construct {
  constructor(scope: Construct, id: string, props: InvocationLoggingConstructProps) {
    super(scope, id);
    const stack = Stack.of(this);
    const logGroupArn = Arn.format(
      {
        service: 'logs',
        resource: 'log-group',
        resourceName: INVOCATION_LOG_GROUP_NAME,
        arnFormat: ArnFormat.COLON_RESOURCE_NAME,
      },
      stack,
    );

    const key = new Key(this, 'Key', {
      description: 'Encrypts the Bedrock model invocation logs (D-153)',
      enableKeyRotation: true,
      removalPolicy: props.removalPolicy,
      pendingWindow: Duration.days(7),
    });
    // CloudWatch Logs encrypts with the key only for this log group.
    key.addToResourcePolicy(
      new PolicyStatement({
        principals: [new ServicePrincipal(`logs.${stack.region}.amazonaws.com`)],
        actions: ['kms:Encrypt*', 'kms:Decrypt*', 'kms:ReEncrypt*', 'kms:GenerateDataKey*', 'kms:Describe*'],
        resources: ['*'],
        conditions: { ArnEquals: { 'kms:EncryptionContext:aws:logs:arn': logGroupArn } },
      }),
    );

    const logGroup = new LogGroup(this, 'LogGroup', {
      logGroupName: INVOCATION_LOG_GROUP_NAME,
      retention: RetentionDays.ONE_MONTH,
      encryptionKey: key,
      dataProtectionPolicy: new DataProtectionPolicy({
        name: 'ask-hiba-bedrock-invocations-masking',
        description: 'Masks personal data in Bedrock invocation logs for readers without logs:Unmask (D-153)',
        identifiers: MASKED,
      }),
      removalPolicy: props.removalPolicy,
    });

    // The role Bedrock assumes to write the records. Confused-deputy guard as in the AWS example:
    // only Bedrock in this account and Region.
    // https://docs.aws.amazon.com/bedrock/latest/userguide/model-invocation-logging.html
    const role = new Role(this, 'DeliveryRole', {
      assumedBy: new ServicePrincipal('bedrock.amazonaws.com', {
        conditions: {
          StringEquals: { 'aws:SourceAccount': stack.account },
          ArnLike: { 'aws:SourceArn': `arn:${stack.partition}:bedrock:${stack.region}:${stack.account}:*` },
        },
      }),
      description: 'Bedrock writes model invocation logs to /ask-hiba/bedrock-invocations (D-153)',
    });
    logGroup.grant(role, 'logs:CreateLogStream', 'logs:PutLogEvents');

    const configure = {
      service: 'Bedrock',
      action: 'PutModelInvocationLoggingConfiguration',
      parameters: {
        loggingConfig: {
          cloudWatchConfig: { logGroupName: INVOCATION_LOG_GROUP_NAME, roleArn: role.roleArn },
          textDataDeliveryEnabled: true,
          imageDataDeliveryEnabled: false,
          embeddingDataDeliveryEnabled: false,
        },
      },
      physicalResourceId: PhysicalResourceId.of(`bedrock-invocation-logging-${stack.region}`),
    };
    const config = new AwsCustomResource(this, 'Config', {
      onCreate: configure,
      onUpdate: configure,
      ...(props.removalPolicy !== RemovalPolicy.RETAIN
        ? { onDelete: { service: 'Bedrock', action: 'DeleteModelInvocationLoggingConfiguration' } }
        : {}),
      policy: AwsCustomResourcePolicy.fromStatements([
        new PolicyStatement({
          actions: [
            'bedrock:PutModelInvocationLoggingConfiguration',
            'bedrock:DeleteModelInvocationLoggingConfiguration',
          ],
          resources: ['*'], // no resource type: the setting belongs to the account and Region
        }),
        new PolicyStatement({ actions: ['iam:PassRole'], resources: [role.roleArn] }),
      ]),
      installLatestAwsSdk: false,
      logGroup: opsLogGroup(this, 'ConfigLogs'),
    });
    // Bedrock checks the role and the log group when the setting is written.
    config.node.addDependency(role, logGroup);
  }
}
