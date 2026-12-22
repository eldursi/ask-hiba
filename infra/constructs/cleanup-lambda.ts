// One bounded cleanup Lambda for content that left the source, scoped to its own source.
import type { ITable } from 'aws-cdk-lib/aws-dynamodb';
import { PolicyStatement } from 'aws-cdk-lib/aws-iam';
import type { Function as LambdaFunction } from 'aws-cdk-lib/aws-lambda';
import type { IBucket } from 'aws-cdk-lib/aws-s3';
import { Construct } from 'constructs';
import {
  ALLOWLIST_FILES,
  LOCK_PK_PREFIX,
  SOURCE_PREFIXES,
  STATE_ROOT,
  type SyncSource,
} from '../../contracts/runtime-constants.js';
import { INGESTION_ENV } from '../../contracts/ingestion-env.js';
import { allowlistJson, IMPORT_MEMORY_MB, ingestionFunction } from './ingestion-function.js';
import { opsLogGroup } from './log-retention.js';
import { SYNC_TIMING } from './sync-timing.js';
import { leadingKeysCondition } from './leading-keys.js';

export interface CleanupLambdaProps {
  readonly source: SyncSource;
  readonly allowlist: readonly string[];
  readonly corpusBucket: IBucket;
  readonly systemStateTable: ITable;
}

export class CleanupLambda extends Construct {
  readonly fn: LambdaFunction;

  constructor(scope: Construct, id: string, props: CleanupLambdaProps) {
    super(scope, id);
    const allowlistName = ALLOWLIST_FILES[props.source];
    const corpusPrefix = SOURCE_PREFIXES[props.source];
    this.fn = ingestionFunction(this, 'Fn', {
      entryFile: 'cleanup-removed-content.ts',
      bundledFiles: { [allowlistName]: allowlistJson(props.allowlist) },
      timeout: SYNC_TIMING.importerLambdaTimeout,
      memorySize: IMPORT_MEMORY_MB,
      logGroup: opsLogGroup(this, 'Logs'),
      environment: {
        [INGESTION_ENV.SOURCE_NAME]: props.source,
        [INGESTION_ENV.S3_BUCKET]: props.corpusBucket.bucketName,
        [INGESTION_ENV.SYSTEM_STATE_TABLE_NAME]: props.systemStateTable.tableName,
      },
    });
    // Cleanup lists both prefixes; it reads, takes the owner mark on (PutObject, If-None-Match / If-Match) and deletes state files
    // on its source's state prefix, and only deletes on its corpus prefix. DeleteObjects needs s3:DeleteObject.
    const statePrefix = `${STATE_ROOT}${props.source}/`;
    const prefixes = [statePrefix, corpusPrefix];
    this.fn.addToRolePolicy(
      new PolicyStatement({
        actions: ['s3:ListBucket'],
        resources: [props.corpusBucket.bucketArn],
        conditions: { StringLike: { 's3:prefix': prefixes.map((p) => `${p}*`) } },
      }),
    );
    this.fn.addToRolePolicy(
      new PolicyStatement({
        actions: ['s3:GetObject', 's3:PutObject', 's3:DeleteObject'],
        resources: [props.corpusBucket.arnForObjects(`${statePrefix}*`)],
      }),
    );
    this.fn.addToRolePolicy(
      new PolicyStatement({
        actions: ['s3:DeleteObject'],
        resources: [props.corpusBucket.arnForObjects(`${corpusPrefix}*`)],
      }),
    );
    this.fn.addToRolePolicy(
      new PolicyStatement({
        actions: ['dynamodb:GetItem'],
        resources: [props.systemStateTable.tableArn],
        conditions: leadingKeysCondition([`${LOCK_PK_PREFIX}${props.source}`]),
      }),
    );
  }
}
