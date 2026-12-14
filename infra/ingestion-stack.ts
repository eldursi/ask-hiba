// IngestionStack, synthesized as `RagIngestionStack`: owns the Corpus - the Corpus bucket, the 2 source
// importers, the system state table, the S3 Vectors Knowledge Base and its data sources, and the 2 Step
// Functions sync machines: ImportSource runs 1 execution per source (1 schedule each) and sends
// 1 index request per usable import to SQS; IndexSource runs 1 ingestion job at a time per KB.
//
// Cross-stack surface, exactly what buildRetrievalStack() passes:
// systemStateTable, freshnessSources, the shared opsTopic, vectorIndexArn and embeddingModelArn. The data
// source ids stay inside this stack (IndexSource uses them).
import { App, ArnFormat, Duration, Stack, RemovalPolicy, type StackProps } from 'aws-cdk-lib';
import { Effect, ManagedPolicy, PolicyStatement, ServicePrincipal } from 'aws-cdk-lib/aws-iam';
import type { StateMachine } from 'aws-cdk-lib/aws-stepfunctions';
import { Table, AttributeType, BillingMode } from 'aws-cdk-lib/aws-dynamodb';
import { Bucket, BlockPublicAccess, BucketEncryption } from 'aws-cdk-lib/aws-s3';
import { BucketDeployment, Source } from 'aws-cdk-lib/aws-s3-deployment';
import { Secret } from 'aws-cdk-lib/aws-secretsmanager';
import { Topic, type ITopic } from 'aws-cdk-lib/aws-sns';
import { EmailSubscription } from 'aws-cdk-lib/aws-sns-subscriptions';
import type { Construct } from 'constructs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { S3VectorsKbConstruct } from './constructs/s3-vectors-kb-construct.js';
import { SourceImportConstruct } from './constructs/source-import-construct.js';
import { ImportSource } from './constructs/import-source-construct.js';
import { IndexSource } from './constructs/index-source-construct.js';
import type { SyncBranch } from './constructs/sync-steps.js';
import { sourceImportSettings } from './constructs/sync-timing.js';
import { SourceMock } from './constructs/source-mock-construct.js';
import { CONFLUENCE_PREFIX, CORPUS_PREFIX, ENV, INDEXED_PREFIXES, parseBoolean, parseCsv } from './config.js';
import { INGESTION_ENV } from '../contracts/ingestion-env.js';
import { assertEuWest1 } from './region.js';

const SAMPLE_CORPUS_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'sample-corpus');

export interface IngestionStackProps extends StackProps {
  // Dev is DESTROY; prod passes RETAIN so the corpus and index survive a stack replacement.
  readonly removalPolicy: RemovalPolicy;
}

export class IngestionStack extends Stack {
  // Hybrid search: the index the query Lambda queries and the KB's embedding model.
  readonly vectorIndexArn: string;
  readonly embeddingModelArn: string;
  readonly gitlabDataSourceId: string;
  readonly confluenceDataSourceId: string;
  readonly systemStateTable: Table;
  readonly freshnessSources: readonly string[];
  // The 1 ops-alerts topic. RetrievalStack imports it, so every alarm lands in the same place.
  readonly opsTopic: ITopic;

  constructor(scope: Construct, id: string, props: IngestionStackProps) {
    super(scope, id, props);
    assertEuWest1(this);
    const removalPolicy = props.removalPolicy;
    const allowedProjects = parseCsv(this.node.tryGetContext('gitlabProjects'));

    // One ops-alerts topic for the whole system, created here (the lower stack in the one-direction
    // dependency) and shared to RetrievalStack. A deployment-configured Owner email becomes
    // an SNS subscription; delivery still requires AWS's email confirmation.
    const opsTopic = new Topic(this, 'OpsAlerts', { displayName: 'rag-ops-alerts' });
    // The topic has its own policy (the cost controls add the budgets and costalerts statements), which replaces
    // the SNS default policy. CloudWatch alarms then publish only when this statement names them (ticket 19:
    // on dev every alarm action failed with "CloudWatch Alarms is not authorized to perform: SNS:Publish").
    opsTopic.addToResourcePolicy(new PolicyStatement({
      effect: Effect.ALLOW,
      principals: [new ServicePrincipal('cloudwatch.amazonaws.com')],
      actions: ['sns:Publish'],
      resources: [opsTopic.topicArn],
      conditions: {
        StringEquals: { 'aws:SourceAccount': this.account },
        ArnLike: { 'aws:SourceArn': this.formatArn({ service: 'cloudwatch', resource: 'alarm', resourceName: '*', arnFormat: ArnFormat.COLON_RESOURCE_NAME }) },
      },
    }));
    this.opsTopic = opsTopic;
    const opsAlertEmail = this.node.tryGetContext('opsAlertEmail');
    if (opsAlertEmail !== undefined) {
      if (typeof opsAlertEmail !== 'string' || opsAlertEmail.trim() === '') {
        throw new Error('opsAlertEmail context must be a non-empty email address');
      }
      this.opsTopic.addSubscription(new EmailSubscription(opsAlertEmail));
    }

    // The Corpus bucket: ingestion writes here, the KB's S3 data source reads here.
    const corpusBucket = new Bucket(this, 'CorpusBucket', {
      encryption: BucketEncryption.S3_MANAGED,
      blockPublicAccess: BlockPublicAccess.BLOCK_ALL,
      enforceSSL: true,
      // Versioning keeps the previous sync state under ingestion-state/, so a lost or overwritten state
      // file cannot strand orphans. Old versions expire after 30 days.
      versioned: true,
      lifecycleRules: [{ noncurrentVersionExpiration: Duration.days(30) }],
      removalPolicy,
      autoDeleteObjects: removalPolicy === RemovalPolicy.DESTROY, // dev only; never empties a RETAIN bucket
    });

    // Source freshness and the latched all-query Content pause are Corpus controls, so they
    // live with the corpus. RetrievalStack imports this narrow surface; the workflow writes only
    // verified completion records and QueryApi reads them before every answer path.
    // Point-in-time recovery in production only (RETAIN): the pause and the last complete syncs cannot be
    // rebuilt from the sources. Dev tables are disposable.
    this.systemStateTable = new Table(this, 'FreshnessTable', {
      partitionKey: { name: 'pk', type: AttributeType.STRING },
      billingMode: BillingMode.PAY_PER_REQUEST,
      timeToLiveAttribute: 'ttl', // Only daily counters receive TTL values.
      pointInTimeRecoverySpecification: { pointInTimeRecoveryEnabled: removalPolicy === RemovalPolicy.RETAIN },
      removalPolicy,
    });

    const kb = new S3VectorsKbConstruct(this, 'S3VectorsKb', {
      knowledgeBaseName: 'rag-s3v-kb',
      corpusBucket,
      inclusionPrefixes: [...INDEXED_PREFIXES],
      removalPolicy,
      opsTopic: this.opsTopic, // KB per-document ingestion-failure alarm
    });
    this.vectorIndexArn = kb.indexArn;
    this.embeddingModelArn = kb.embeddingModelArn;
    this.gitlabDataSourceId = kb.dataSourceIds[CORPUS_PREFIX];
    this.confluenceDataSourceId = kb.dataSourceIds[CONFLUENCE_PREFIX];

    // Dev convenience: seed the fake sample corpus so a dev KB has content without a live GitLab.
    // Dev only, and only while no real projects are configured.
    if (removalPolicy === RemovalPolicy.DESTROY && allowedProjects.length === 0) {
      new BucketDeployment(this, 'SeedCorpus', {
        sources: [Source.asset(SAMPLE_CORPUS_DIR)],
        destinationBucket: corpusBucket,
        destinationKeyPrefix: `${CORPUS_PREFIX}meridian/handbook`,
        prune: false,
        retainOnDelete: false,
      });
    }

    // GitLab token for the importer: populated by hand by the owner, manual rotation.
    const gitlabToken = new Secret(this, 'GitlabToken', {
      description: 'GitLab personal access token (read_api) for the importer Lambda (IngestionStack)',
      // Populated by hand from a source owner, so losing it costs a conversation with GitLab admins,
      // not a re-sync. It follows the same removalPolicy as every other stateful resource here.
      removalPolicy,
    });

    // When any source is configured, the 2 sync machines are the only callers of the importers.
    const allowedSpaces = parseCsv(this.node.tryGetContext('confluenceSpaces'));
    const workflowActive = allowedProjects.length > 0 || allowedSpaces.length > 0;
    this.freshnessSources = [
      ...(allowedProjects.length > 0 ? ['gitlab'] : []),
      ...(allowedSpaces.length > 0 ? ['confluence'] : []),
    ];

    // Dev only: fake GitLab and Confluence APIs, so a sync can run end to end without real credentials.
    const mock = parseBoolean(this.node.tryGetContext('sourceMock'), false)
      ? new SourceMock(this, 'SourceMock', parseBoolean(this.node.tryGetContext('sourceMockSlowGitlab'), false), {
        latencyMs: Number(this.node.tryGetContext('sourceMockLatencyMs') ?? 0),
        retryAfterSeconds: Number(this.node.tryGetContext('sourceMockRetryAfterSeconds') ?? 0),
      })
      : undefined;
    if (mock && removalPolicy !== RemovalPolicy.DESTROY) throw new Error('context sourceMock=true is for dev only');

    // Shared by both importers: 1 lock item per source in the freshness table.
    const importerBase = {
      corpusBucket,
      opsTopic: this.opsTopic,
      controlTable: this.systemStateTable,
    };
    const sourceImportContext = this.node.tryGetContext('sourceImport');
    const settings = {
      gitlab: sourceImportSettings(sourceImportContext, 'gitlab'),
      confluence: sourceImportSettings(sourceImportContext, 'confluence'),
    };
    const gitlabImport = new SourceImportConstruct(this, 'GitLabImport', {
      ...importerBase,
      secret: mock?.gitlabSecret ?? gitlabToken,
      source: 'gitlab',
      settings: settings.gitlab,
      environment: {
        [INGESTION_ENV.GITLAB_BASE_URL]: mock?.gitlabBaseUrl ?? this.node.tryGetContext('gitlabBaseUrl') ?? 'https://gitlab.com',
        [INGESTION_ENV.GITLAB_TOKEN_SECRET_ARN]: (mock?.gitlabSecret ?? gitlabToken).secretArn,
      },
      allowlist: allowedProjects,
    });

    const confluenceSecret = new Secret(this, 'ConfluenceToken', {
      description: 'Confluence Cloud credentials JSON {"email","token"} for the importer Lambda (IngestionStack)',
      removalPolicy,
    });
    const confluenceImport = new SourceImportConstruct(this, 'ConfluenceImport', {
      ...importerBase,
      secret: mock?.confluenceSecret ?? confluenceSecret, // JSON {"email": "...", "token": "..."}: Confluence Cloud basic auth
      source: 'confluence',
      settings: settings.confluence,
      environment: {
        [INGESTION_ENV.CONFLUENCE_BASE_URL]: mock?.confluenceBaseUrl ?? this.node.tryGetContext('confluenceBaseUrl') ?? 'https://example.atlassian.net',
        [INGESTION_ENV.CONFLUENCE_SECRET_ARN]: (mock?.confluenceSecret ?? confluenceSecret).secretArn,
      },
      allowlist: allowedSpaces,
    });

    // The sync, created only with a configured source. ImportSource runs 1 execution per
    // source, each started by its own schedule; each usable import sends 1 index request to SQS, and the consumer
    // starts IndexSource for that source. IndexSource runs 1 ingestion job at a time per KB;
    // FinaliseResult commits and publishes the last complete sync metric. With no source there is no sync and no freshness alarm, and
    // every answer reports `index.stale = true`.
    if (workflowActive) {
      const branches: SyncBranch[] = [];
      if (allowedProjects.length > 0) {
        branches.push({ name: 'gitlab', dataSourceId: this.gitlabDataSourceId });
      }
      if (allowedSpaces.length > 0) {
        branches.push({ name: 'confluence', dataSourceId: this.confluenceDataSourceId });
      }
      const indexSource = new IndexSource(this, 'IndexSource', {
        knowledgeBaseId: kb.knowledgeBaseId,
        sources: branches,
        controlTable: this.systemStateTable,
        opsTopic: this.opsTopic,
      });
      // The schedules stay off until the deployer turns them on with real credentials, and always with
      // the source mock (spec 2.1).
      const schedulesEnabled = parseBoolean(this.node.tryGetContext('syncSchedulesEnabled'), false, 'syncSchedulesEnabled');
      if (schedulesEnabled && mock) throw new Error('context syncSchedulesEnabled=true cannot be used with sourceMock=true');
      const importSource = new ImportSource(this, 'ImportSource', {
        sources: [
          ...(allowedProjects.length > 0 ? [{ source: 'gitlab' as const, importFn: gitlabImport.fn,
            cleanupFn: gitlabImport.cleanupFn, projectsOrSpaces: allowedProjects, settings: settings.gitlab }] : []),
          ...(allowedSpaces.length > 0 ? [{ source: 'confluence' as const, importFn: confluenceImport.fn,
            cleanupFn: confluenceImport.cleanupFn, projectsOrSpaces: allowedSpaces, settings: settings.confluence }] : []),
        ],
        topic: this.opsTopic,
        requestQueue: indexSource.queue,
        controlTable: this.systemStateTable,
        acceptFn: indexSource.acceptFn,
        schedulesEnabled,
      });
      const machines = [importSource.stateMachine, indexSource.stateMachine];
      indexSource.grantOwnershipInspection(machines); // the holder of an ownership record runs in either machine
      denyRedrive(this, machines);
    }
  }
}

// A redrive resets the machine timeout to 0 (AWS, `redrive-executions.html`), which breaks the lock
// guarantee (a hold lasts at most 1 machine timeout). Step Functions has no resource-based policy, so
// the deny is a managed policy that the deployer attaches to Owner roles (DEPLOYER.md).
// RedriveExecution is authorized on the execution ARN.
function denyRedrive(stack: Stack, machines: readonly StateMachine[]): void {
  new ManagedPolicy(stack, 'SyncNoRedrive', {
    description: 'Attach to every Owner and Deployer role - redrive of the RAG sync machines is not allowed (design 69 D25)',
    statements: [new PolicyStatement({
      effect: Effect.DENY,
      actions: ['states:RedriveExecution'],
      // `<machine>:*` the executions; `<machine>/*` the Distributed Map child executions of ImportSource.
      resources: machines.flatMap((m) => [':*', '/*'].map((tail) => stack.formatArn({
        service: 'states', resource: 'execution', resourceName: `${m.stateMachineName}${tail}`, arnFormat: ArnFormat.COLON_RESOURCE_NAME,
      }))),
    })],
  });
}

// Kept separate from buildApp() so tests can build ONLY this stack cheaply.
export function buildIngestionStack(app: App, isProd: boolean): IngestionStack {
  // The `Rag*` stack name avoids a collision in the shared dev account (see app.ts).
  return new IngestionStack(app, 'RagIngestionStack', {
    env: ENV,
    terminationProtection: isProd,
    removalPolicy: isProd ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY,
  });
}
