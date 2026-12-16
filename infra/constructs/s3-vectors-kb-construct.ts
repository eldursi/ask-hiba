// S3VectorsKbConstruct: the production retrieval index - a classic `VECTOR` Bedrock
// Knowledge Base stored on S3 Vectors, fully native CloudFormation (no custom-resource Lambda; the
// legacy custom-resource KB was deleted). One data source per indexed prefix.
// Cannot change in place: chunking, the index dimension and metric, and nonFilterableMetadataKeys;
// changing any replaces the data source or index. Metadata budget: a KB on S3 Vectors caps custom
// metadata at 1 KB and 35 keys per vector, not the raw S3 Vectors limits.
// Live create lifecycle and chunking option set proven (live dev, 2026-12-03: KB rag-s3v-kb ACTIVE, VECTOR on
// S3_VECTORS; data sources rag-s3v-kb-s3-gitlab-sem and rag-s3v-kb-s3-confluence-sem AVAILABLE, SEMANTIC 512/1/95).
import { RemovalPolicy, Stack, Duration } from 'aws-cdk-lib';
import { AwsCustomResource, AwsCustomResourcePolicy, PhysicalResourceId } from 'aws-cdk-lib/custom-resources';
import { CfnKnowledgeBase, CfnDataSource } from 'aws-cdk-lib/aws-bedrock';
import { CfnVectorBucket, CfnIndex } from 'aws-cdk-lib/aws-s3vectors';
import { Role, ServicePrincipal, PolicyStatement } from 'aws-cdk-lib/aws-iam';
import { CfnDeliverySource, CfnDeliveryDestination, CfnDelivery, MetricFilter, FilterPattern } from 'aws-cdk-lib/aws-logs';
import type { ITopic } from 'aws-cdk-lib/aws-sns';
import type { IBucket } from 'aws-cdk-lib/aws-s3';
import { Construct } from 'constructs';
import { opsLogGroup } from './log-retention.js';
import { opsAlarm } from './ops-alarm.js';
import { parseEmbeddingModelArn } from '../config.js';
import { EMBEDDING_DIMENSIONS, TEXT_KEY } from '../../contracts/runtime-constants.js';

// The embedding model is configuration (rule 2): context
// `embeddingModelArn`, a foundation-model ARN in eu-west-1 (parseEmbeddingModelArn). Default: Titan
// Text Embeddings V2, doc-confirmed for KB embeddings in eu-west-1.
// CANNOT CHANGE IN PLACE: changing `embeddingModelArn` changes the KB's embedding configuration, which
// replaces the Knowledge Base, and every document must be ingested again. Vectors from two models
// cannot share an index. The index dimension stays 1024 (Titan V2's default output dimension;
// float32 is the only S3 Vectors type), so a replacement model must also output 1024 dimensions.
const DEFAULT_EMBEDDING_MODEL_ID = 'amazon.titan-embed-text-v2:0';

// Non-filterable metadata keys. LIVE-CORRECTED at the first dev deploy (2026-07-28):
// S3 Vectors caps *filterable* metadata at 2048 bytes PER VECTOR, and the Bedrock KB
// itself writes two large free-text keys into every vector's metadata - `AMAZON_BEDROCK_TEXT`
// (the chunk body, ~1.3-3 KB) and `AMAZON_BEDROCK_METADATA` (source attribution, ~0.5 KB). If
// those are left filterable, any chunk whose text pushes the filterable total past 2048 bytes is
// rejected ("Filterable metadata must have at most 2048 bytes") - which failed 8/10 seed docs on
// the first ingestion. They must be declared non-filterable (you never filter on chunk text
// anyway). The metadata keys (url/title/commit) stay here too for when the metadata file path flows.
// Note: nonFilterableMetadataKeys is fixed at index creation - changing it REPLACES the index
// (S3 Vectors allows ≤10 non-filterable keys).
// Hybrid search: the KB's chunk-text key, made full-text searchable.

const NON_FILTERABLE_METADATA_KEYS = [
  'AMAZON_BEDROCK_TEXT',
  'AMAZON_BEDROCK_METADATA',
  'url',
  'title',
  'commit',
];

export interface S3VectorsKbConstructProps {
  readonly knowledgeBaseName: string;
  readonly corpusBucket: IBucket;
  readonly inclusionPrefixes: readonly string[];
  readonly removalPolicy: RemovalPolicy;
  // Shared ops-alerts topic: the KB per-document ingestion-failure alarm publishes here.
  readonly opsTopic: ITopic;
}

export class S3VectorsKbConstruct extends Construct {
  readonly knowledgeBaseId: string;
  // Hybrid search: the query Lambda calls QueryVectors on this index, and embeds the question
  // with the SAME model the KB embeds the corpus with, so the 2 can never drift apart.
  readonly indexArn: string;
  readonly embeddingModelArn: string;
  // One data source PER prefix: the classic S3 data source allows AT MOST ONE inclusion prefix
  // ("array with a maximum of one item" - CFN docs). Keyed by the
  // prefix so IndexSource starts each source's ingestion job on ITS OWN data source.
  readonly dataSourceIds: Readonly<Record<string, string>>;

  constructor(scope: Construct, id: string, props: S3VectorsKbConstructProps) {
    super(scope, id);
    const stack = Stack.of(this);

    // Vector bucket + index. NOTE: a vector bucket only deletes when EMPTY - dev teardown after a
    // real ingestion needs an empty-first step. AWS docs: "All vector indexes in the vector bucket must be
    // deleted before the vector bucket can be deleted" (DeleteVectorBucket,
    // https://docs.aws.amazon.com/aws-sdk-php/v3/api/api-s3vectors-2025-07-15.html, read 2026-12-03). CloudFormation
    // deletes the index first, because it depends on the bucket. The dev teardown proved this live.
    const vectorBucket = new CfnVectorBucket(this, 'VectorBucket');
    vectorBucket.applyRemovalPolicy(props.removalPolicy);

    const index = new CfnIndex(this, 'VectorIndex', {
      // ARN, not name: CfnVectorBucket.ref resolves to the ARN, and CfnIndexProps has a separate
      // vectorBucketArn field for exactly this link.
      vectorBucketArn: vectorBucket.attrVectorBucketArn,
      dataType: 'float32',
      dimension: EMBEDDING_DIMENSIONS,
      distanceMetric: 'cosine',
      metadataConfiguration: { nonFilterableMetadataKeys: [...NON_FILTERABLE_METADATA_KEYS] },
    });
    index.applyRemovalPolicy(props.removalPolicy);
    index.addDependency(vectorBucket);
    // Hybrid search: the chunk text the KB writes becomes full-text (BM25) searchable, so
    // QueryVectors can fuse keyword and vector rankings. Default analyzer, no `language`: English
    // stemming and stopwords can break identifiers. The key is already non-filterable, so
    // NonFilterableMetadataKeys (it cannot change in place) does not change, and existing vectors are
    // backfilled in place.
    // Why a custom resource and not the native property: the CloudFormation update handler for
    // `MetadataConfiguration.TextSearchConfigurations` fails in eu-west-1 with "The security token
    // included in the request is invalid" (403), even under an admin role (dev, 2026-11-26, twice;
    // its GetIndex calls succeed, the update call never reaches CloudTrail). AWS documents only the
    // SDK, CLI and console for an existing index, so this calls that documented API. Rule 12 bans a
    // custom resource for a KB only; this is index configuration. Move it back to the native property
    // once the handler works, and remove this resource then.
    const textSearch = {
      service: 'S3Vectors',
      action: 'updateMetadataConfiguration',
      parameters: { indexArn: index.attrIndexArn, add: { textSearchConfigurations: [{ metadataKey: TEXT_KEY }] } },
      physicalResourceId: PhysicalResourceId.of(`text-search-${TEXT_KEY}`),
      // A second add while the field builds is a ConflictException: the field is being added already.
      ignoreErrorCodesMatching: 'ConflictException',
    };
    const textSearchConfig = new AwsCustomResource(this, 'TextSearchConfig', {
      onCreate: textSearch,
      onUpdate: textSearch, // only when the index changes: a new index needs the field again
      policy: AwsCustomResourcePolicy.fromStatements([
        new PolicyStatement({ actions: ['s3vectors:UpdateMetadataConfiguration'], resources: [index.attrIndexArn] }),
      ]),
      // `textSearchConfigurations` shipped on 2026-11-16: the Lambda runtime's bundled SDK may not
      // know the field and would drop it, so the custom resource installs the latest SDK.
      installLatestAwsSdk: true,
      logGroup: opsLogGroup(this, 'TextSearchConfigLogs'),
    });
    textSearchConfig.node.addDependency(index);
    this.indexArn = index.attrIndexArn;

    const embeddingModelArn = parseEmbeddingModelArn(this.node.tryGetContext('embeddingModelArn')) ?? stack.formatArn({
      service: 'bedrock',
      account: '', // foundation models are region-scoped, not account-scoped
      resource: 'foundation-model',
      resourceName: DEFAULT_EMBEDDING_MODEL_ID,
    });
    this.embeddingModelArn = embeddingModelArn;

    // KB service role. Bedrock assumes it to read the corpus, call the embedding model, and
    // read/write the vector index. LEAST-PRIVILEGE tightened from `s3vectors:*` to the explicit
    // CRUD+query set the KB actually uses (ingestion writes, retrieval queries), still scoped to OUR
    // bucket + index resources only. Verified 2026-07-28: ingestion 10/10 + retrieval succeed under
    // this set. If a future KB feature needs another `s3vectors:` action it will AccessDenied - add it.
    const role = new Role(this, 'KbRole', {
      assumedBy: new ServicePrincipal('bedrock.amazonaws.com', {
        // Confused-deputy guard: our account AND knowledge bases in this Region and account.
        // A wildcard id: the exact KB id would make the role depend on the KB that uses it (circular).
        conditions: {
          StringEquals: { 'aws:SourceAccount': stack.account },
          ArnLike: { 'aws:SourceArn': stack.formatArn({ service: 'bedrock', resource: 'knowledge-base', resourceName: '*' }) },
        },
      }),
    });
    role.applyRemovalPolicy(props.removalPolicy); // shares the KB's policy - no orphaned role under RETAIN
    // Read ONLY the indexed prefixes - not the sync state (ingestion-state/), which is
    // outside what the KB reads.
    for (const prefix of props.inclusionPrefixes) {
      props.corpusBucket.grantRead(role, `${prefix}*`);
    }
    role.addToPolicy(
      new PolicyStatement({
        actions: [
          's3vectors:GetVectorBucket',
          's3vectors:GetIndex',
          's3vectors:ListVectors',
          's3vectors:GetVectors',
          's3vectors:PutVectors',
          's3vectors:QueryVectors',
          's3vectors:DeleteVectors',
        ],
        resources: [vectorBucket.attrVectorBucketArn, index.attrIndexArn],
      }),
    );
    role.addToPolicy(
      new PolicyStatement({
        actions: ['bedrock:InvokeModel'],
        resources: [embeddingModelArn],
      }),
    );

    const kb = new CfnKnowledgeBase(this, 'KnowledgeBase', {
      name: props.knowledgeBaseName,
      roleArn: role.roleArn,
      knowledgeBaseConfiguration: {
        type: 'VECTOR',
        vectorKnowledgeBaseConfiguration: { embeddingModelArn },
      },
      storageConfiguration: {
        type: 'S3_VECTORS',
        s3VectorsConfiguration: {
          vectorBucketArn: vectorBucket.attrVectorBucketArn,
          indexArn: index.attrIndexArn,
        },
      },
    });
    kb.applyRemovalPolicy(props.removalPolicy);
    kb.node.addDependency(role);

    // Chunking is a CANNOT CHANGE IN PLACE: `ChunkingConfiguration` is "Update requires: Replacement",
    // so a change recreates the data source and re-ingests its prefix.
    // SEMANTIC: Bedrock splits between sentences where the meaning changes most, chunks capped at
    // 512 tokens, a 3-sentence window (bufferSize 1) to find breakpoints, breakpoint at the 95th
    // percentile. Semantic chunking has no overlap setting. The name carries `-sem`: CloudFormation
    // creates the replacement before it deletes the old data source, and a name already in use
    // conflicts; change the suffix again with any later chunking change. One data source per prefix
    // (the max-one-inclusion-prefix CFN constraint).
    const dataSourceIds: Record<string, string> = {};
    for (const prefix of props.inclusionPrefixes) {
      const suffix = prefix.replace(/\W+/g, '');
      const dataSource = new CfnDataSource(this, `CorpusDataSource-${suffix}`, {
        name: `${props.knowledgeBaseName}-s3-${suffix}-sem`,
        knowledgeBaseId: kb.attrKnowledgeBaseId,
        // DELETE keeps the index in lockstep with the corpus bucket: marked removed docs vanish from
        // the index on the next sync (AGENTS.md rule 7 - never cite a marked removed doc).
        dataDeletionPolicy: 'DELETE',
        dataSourceConfiguration: {
          type: 'S3',
          s3Configuration: {
            bucketArn: props.corpusBucket.bucketArn,
            inclusionPrefixes: [prefix],
          },
        },
        vectorIngestionConfiguration: {
          chunkingConfiguration: {
            chunkingStrategy: 'SEMANTIC',
            semanticChunkingConfiguration: { maxTokens: 512, bufferSize: 1, breakpointPercentileThreshold: 95 },
          },
        },
      });
      dataSource.applyRemovalPolicy(props.removalPolicy);
      dataSourceIds[prefix] = dataSource.attrDataSourceId;
    }

    // KB ingestion observability: native CloudWatch Logs vended
    // delivery from the KB emits PER-DOCUMENT ingestion outcomes. Without this a sync job can report
    // COMPLETE while individual documents silently fail to embed (invisible until missing citations
    // are noticed - exactly the 8/10 class of failure we hit live). Source (KB) -> Destination (log
    // group) -> Delivery. A metric filter on FAILED events raises an OpsAlerts alarm so a partial
    // failure is caught, not discovered later.
    const kbLogGroup = opsLogGroup(this, 'KbLogs');
    const deliverySource = new CfnDeliverySource(this, 'KbLogSource', {
      name: `${stack.stackName}-kb-logs`,
      resourceArn: kb.attrKnowledgeBaseArn,
      logType: 'APPLICATION_LOGS',
    });
    const deliveryDestination = new CfnDeliveryDestination(this, 'KbLogDest', {
      name: `${stack.stackName}-kb-logs`,
      destinationResourceArn: kbLogGroup.logGroupArn,
    });
    const delivery = new CfnDelivery(this, 'KbLogDelivery', {
      deliverySourceName: deliverySource.name,
      deliveryDestinationArn: deliveryDestination.attrArn,
    });
    delivery.addDependency(deliverySource);
    delivery.addDependency(deliveryDestination);

    const failures = new MetricFilter(this, 'KbIngestionFailures', {
      logGroup: kbLogGroup,
      // Log shape checked on dev: the KB emits StartIngestionJob.StatusChanged events carrying
      // `event.resource_statistics.number_of_resources_failed`. Alarm when it is above 0: this catches a
      // job that completes while some documents failed to embed, which the job status alone hides.
      filterPattern: FilterPattern.numberValue('$.event.resource_statistics.number_of_resources_failed', '>', 0),
      metricNamespace: 'RagIngestion',
      metricName: 'KbDocumentIngestionFailures',
      metricValue: '$.event.resource_statistics.number_of_resources_failed',
    });
    opsAlarm(this, 'KbIngestionFailureAlarm', {
      topic: props.opsTopic,
      metric: failures.metric({ statistic: 'Sum', period: Duration.minutes(5) }),
      threshold: 1,
      alarmDescription: 'Bedrock KB reported one or more per-document ingestion FAILURES',
    });

    this.knowledgeBaseId = kb.attrKnowledgeBaseId;
    this.dataSourceIds = dataSourceIds;
  }
}
