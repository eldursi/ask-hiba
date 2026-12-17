// SourceImportConstruct: 1 importer Lambda for 1 text source (the `ingestion/` package, the source's
// implementation on the shared importer code). It writes employee-readable pages to the corpus
// bucket with SHA-gated writes and marks removals. The ImportSource machine invokes it with 1 call
// `{source, projectOrSpace, owner}` per Map item; it has no schedule of its own and starts no KB job.
// The allowlist ships as a bundled file (D-121); `loadAllowlist` (ingestion/aws/allowlist.ts) refuses a missing or
// empty list at cold start, so an importer with no configured project or space refuses the request.
import { PolicyStatement } from 'aws-cdk-lib/aws-iam';
import type { IBucket } from 'aws-cdk-lib/aws-s3';
import type { ITable } from 'aws-cdk-lib/aws-dynamodb';
import type { ISecret } from 'aws-cdk-lib/aws-secretsmanager';
import type { ITopic } from 'aws-cdk-lib/aws-sns';
import type { Function as LambdaFunction } from 'aws-cdk-lib/aws-lambda';
import { Construct } from 'constructs';
import { CleanupSource } from './cleanup-source-construct.js';
import { ALLOWED_PROJECTS_FILE, ALLOWED_SPACES_FILE, CONFLUENCE_PREFIX, GITLAB_PREFIX, STATE_ROOT } from '../../contracts/runtime-constants.js';
import { INGESTION_ENV } from '../../contracts/ingestion-env.js';
import { addImporterLogAlarms, importerFunction, allowlistJson, grantSourceLock } from './ingestion-function.js';
import type { SourceImportSettings } from './sync-timing.js';
import type { SyncSource } from '../../contracts/runtime-constants.js';

// The fixed facts of each source.
interface SourceImport {
  // Used in alarm descriptions.
  readonly label: string;
  // The entry file in `ingestion/handlers/`.
  readonly entryFile: string;
  // The allowlist file name the implementation reads (projects or spaces).
  readonly allowlistFile: string;
  // S3 keys this importer may read and write: its corpus prefix and its own sync state.
  // Never the whole bucket and never the other source's state.
  readonly objectKeyPatterns: readonly string[];
}

export const SOURCE_IMPORTS: Readonly<Record<SyncSource, SourceImport>> = {
  gitlab: {
    label: 'GitLab',
    entryFile: 'gitlab-import.ts',
    allowlistFile: ALLOWED_PROJECTS_FILE,
    // The state folder; `stateKey` in ingestion/core/state.ts builds the key inside it.
    objectKeyPatterns: [`${GITLAB_PREFIX}*`, `${STATE_ROOT}gitlab/*`],
  },
  confluence: {
    label: 'Confluence',
    entryFile: 'confluence-import.ts',
    allowlistFile: ALLOWED_SPACES_FILE,
    // The state folder; `stateKey` in ingestion/core/state.ts builds the key inside it.
    objectKeyPatterns: [`${CONFLUENCE_PREFIX}*`, `${STATE_ROOT}confluence/*`],
  },
};

export interface SourceImportConstructProps {
  readonly source: SyncSource;
  // Source-specific env vars (base URL, secret ARN). The construct adds the shared ones.
  readonly environment: Readonly<Record<string, string>>;
  // The projects or spaces configured for import.
  readonly allowlist: readonly string[];
  readonly corpusBucket: IBucket;
  readonly secret: ISecret;
  readonly opsTopic: ITopic;
  // Holds the ownership record. ImportSource acquires it before the first importer call; the importer only
  // reads it, before its first write and at every checkpoint (`LockLost`).
  readonly controlTable: ITable;
  // Rate and concurrency settings.
  readonly settings: SourceImportSettings;
}

export class SourceImportConstruct extends Construct {
  readonly fn: LambdaFunction;
  readonly cleanupFn: LambdaFunction;

  constructor(scope: Construct, id: string, props: SourceImportConstructProps) {
    super(scope, id);
    const spec = SOURCE_IMPORTS[props.source];

    const fn = importerFunction(this, {
      fnId: 'Fn', // with the construct id: GitLabImportFn, ConfluenceImportFn
      entryFile: spec.entryFile,
      environment: {
        [INGESTION_ENV.S3_BUCKET]: props.corpusBucket.bucketName,
        ...props.environment,
        [INGESTION_ENV.SOURCE_NAME]: props.source,
        [INGESTION_ENV.SYSTEM_STATE_TABLE_NAME]: props.controlTable.tableName,
        [INGESTION_ENV.REQUESTS_PER_MINUTE]: String(props.settings.requestsPerMinute),
        [INGESTION_ENV.CONCURRENCY]: String(props.settings.concurrency),
      },
      reservedConcurrency: props.settings.concurrency,
      bundledFiles: { [spec.allowlistFile]: allowlistJson(props.allowlist) },
      opsTopic: props.opsTopic,
      alarmDescription: `${spec.label} import failed`,
    });
    this.fn = fn;
    this.cleanupFn = new CleanupSource(this, 'Cleanup', {
      source: props.source, allowlist: props.allowlist, corpusBucket: props.corpusBucket, controlTable: props.controlTable,
    }).fn;

    // Only the S3 actions the importer calls: GetObject and HeadObject (s3:GetObject), PutObject and DeleteObject.
    // ListBucket has no s3:prefix condition: with it, S3 answers a GET or HEAD of a missing key with 404, not 403,
    // and a HEAD request carries no prefix to match.
    fn.addToRolePolicy(new PolicyStatement({ actions: ['s3:ListBucket'], resources: [props.corpusBucket.bucketArn] }));
    fn.addToRolePolicy(new PolicyStatement({
      actions: ['s3:GetObject', 's3:PutObject', 's3:DeleteObject'],
      resources: spec.objectKeyPatterns.map((pattern) => props.corpusBucket.arnForObjects(pattern)),
    }));
    props.secret.grantRead(fn);
    grantSourceLock(fn, props.controlTable, props.source);
    addImporterLogAlarms(this, fn, props.opsTopic, props.source);
  }
}
