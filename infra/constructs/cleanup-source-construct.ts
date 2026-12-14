// One bounded removed-content cleanup Lambda, scoped to its own source.
import { Duration } from 'aws-cdk-lib';
import type { ITable } from 'aws-cdk-lib/aws-dynamodb';
import { PolicyStatement } from 'aws-cdk-lib/aws-iam';
import type { Function as LambdaFunction } from 'aws-cdk-lib/aws-lambda';
import type { IBucket } from 'aws-cdk-lib/aws-s3';
import { Construct } from 'constructs';
import { ALLOWED_PROJECTS_FILE, ALLOWED_SPACES_FILE, STATE_ROOT } from '../../contracts/runtime-constants.js';
import { INGESTION_ENV } from '../../contracts/ingestion-env.js';
import { allowlistJson, ingestionFunction } from './import-lambda.js';
import { opsLogGroup } from './log-retention.js';
import type { SyncSource } from './sync-timing.js';

export interface CleanupSourceProps {
  readonly source: SyncSource;
  readonly allowlist: readonly string[];
  readonly corpusBucket: IBucket;
  readonly controlTable: ITable;
}

export class CleanupSource extends Construct {
  readonly fn: LambdaFunction;

  constructor(scope: Construct, id: string, props: CleanupSourceProps) {
    super(scope, id);
    const allowlistName = props.source === 'gitlab' ? ALLOWED_PROJECTS_FILE : ALLOWED_SPACES_FILE;
    this.fn = ingestionFunction(this, 'Fn', {
      entryFile: 'cleanup-removed-content.ts',
      bundledFiles: { [allowlistName]: allowlistJson(props.allowlist) },
      timeout: Duration.seconds(900),
      memorySize: 512,
      logGroup: opsLogGroup(this, 'Logs'),
      environment: {
        [INGESTION_ENV.SOURCE_NAME]: props.source,
        [INGESTION_ENV.S3_BUCKET]: props.corpusBucket.bucketName,
        [INGESTION_ENV.SYSTEM_STATE_TABLE_NAME]: props.controlTable.tableName,
      },
    });
    // Cleanup lists both prefixes; it reads, leases (PutObject, If-None-Match / If-Match) and deletes state files
    // on its source's state prefix, and only deletes on its corpus prefix. DeleteObjects needs s3:DeleteObject.
    const statePrefix = `${STATE_ROOT}${props.source}/`;
    const prefixes = [statePrefix, `${props.source}/`];
    this.fn.addToRolePolicy(new PolicyStatement({
      actions: ['s3:ListBucket'], resources: [props.corpusBucket.bucketArn],
      conditions: { StringLike: { 's3:prefix': prefixes.map((p) => `${p}*`) } },
    }));
    this.fn.addToRolePolicy(new PolicyStatement({
      actions: ['s3:GetObject', 's3:PutObject', 's3:DeleteObject'],
      resources: [props.corpusBucket.arnForObjects(`${statePrefix}*`)],
    }));
    this.fn.addToRolePolicy(new PolicyStatement({
      actions: ['s3:DeleteObject'], resources: [props.corpusBucket.arnForObjects(`${props.source}/*`)],
    }));
    this.fn.addToRolePolicy(new PolicyStatement({
      actions: ['dynamodb:GetItem'], resources: [props.controlTable.tableArn],
      conditions: {
        'ForAllValues:StringEquals': { 'dynamodb:LeadingKeys': [`lock#${props.source}`] },
        Null: { 'dynamodb:LeadingKeys': 'false' },
      },
    }));
  }
}
