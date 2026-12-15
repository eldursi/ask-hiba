// Architecture test: evidence resources live in RagIngestionStack, serving resources in
// RagRetrievalStack, and neither drifts into the other. The sync machines' paths are pinned in
// architecture/sync-machines (ImportSource), index-source-construct.test.ts (IndexSource) and architecture/source-record.
import { describe, it, expect } from 'vitest';
import { Match, type Template } from 'aws-cdk-lib/assertions';
import { definitions } from '../support/asl-simulator.js';
import { importerProperties, synthIngestion, synthRetrieval, synthStacks } from '../support/synth.js';

// Both sources configured: the 2 sync machines exist.
const configuredTemplate = (): Template => synthIngestion({ gitlabProjects: 'team/repo-a', confluenceSpaces: 'ENG' });

// ARCHITECTURE TEST (author-owned): the two-stack split. IngestionStack owns the corpus,
// the system state table, and the S3 Vectors Knowledge Base; RetrievalStack owns /query serving.
// Resources must never drift across the boundary.
describe('architecture: stack ownership', () => {
  const { ingestionTemplate: template, retrievalTemplate } = synthStacks();

  // Cannot change in place: float32/1024/cosine for Titan V2. The KB's own AMAZON_BEDROCK_TEXT and
  // AMAZON_BEDROCK_METADATA must be non-filterable, or large chunks are rejected at ingestion.
  it('IngestionStack owns the S3 Vectors index with the pinned parameters', () => {
    template.resourceCountIs('AWS::S3Vectors::VectorBucket', 1);
    template.hasResourceProperties('AWS::S3Vectors::Index', {
      DataType: 'float32',
      Dimension: 1024,
      DistanceMetric: 'cosine',
      MetadataConfiguration: {
        NonFilterableMetadataKeys: ['AMAZON_BEDROCK_TEXT', 'AMAZON_BEDROCK_METADATA', 'url', 'title', 'commit'],
      },
    });
  });

  // Nothing in RagRetrievalStack reads the KB id, so IngestionStack exports none.
  it('IngestionStack exports no Knowledge Base id', () => {
    const outputs = Object.keys(template.toJSON().Outputs ?? {});
    expect(outputs.filter((key) => key.includes('KnowledgeBaseId'))).toEqual([]);
  });

  // Verifies the KB is the classic VECTOR type on S3_VECTORS storage wired by ARNs - the
  // The engine is provisioned natively (no custom-resource Lambda in this path).
  it('IngestionStack owns the S3 Vectors knowledge base', () => {
    template.hasResourceProperties('AWS::Bedrock::KnowledgeBase', {
      KnowledgeBaseConfiguration: Match.objectLike({ Type: 'VECTOR' }),
      StorageConfiguration: Match.objectLike({
        Type: 'S3_VECTORS',
        S3VectorsConfiguration: Match.objectLike({
          VectorBucketArn: Match.anyValue(),
          IndexArn: Match.anyValue(),
        }),
      }),
    });
  });

  // 1 data source per prefix (an S3 data source takes at most 1 inclusion prefix), each with the
  // chunking that cannot change in place. The `-sem` name suffix lets a replacement avoid a name clash.
  it('IngestionStack has one single-prefix data source per indexed prefix', () => {
    template.resourceCountIs('AWS::Bedrock::DataSource', 2);
    for (const prefix of ['gitlab/', 'confluence/']) {
      template.hasResourceProperties('AWS::Bedrock::DataSource', {
        Name: `rag-s3v-kb-s3-${prefix.replace('/', '')}-sem`,
        DataDeletionPolicy: 'DELETE',
        DataSourceConfiguration: Match.objectLike({
          Type: 'S3',
          S3Configuration: Match.objectLike({ InclusionPrefixes: [prefix] }),
        }),
        VectorIngestionConfiguration: Match.objectLike({
          ChunkingConfiguration: {
            ChunkingStrategy: 'SEMANTIC',
            SemanticChunkingConfiguration: { MaxTokens: 512, BufferSize: 1, BreakpointPercentileThreshold: 95 },
          },
        }),
      });
    }
  });

  // Verifies serving resources cannot drift into the evidence stack.
  it('IngestionStack has no serving API', () => {
    template.resourceCountIs('AWS::ApiGateway::RestApi', 0);
  });

  // Verifies the evidence spine is present: corpus bucket, the system state table (source records, locks,
  // the Content pause, the Spend stop and counters), importer Lambda. The table remains evidence-owned
  // so the sync workflow can write verified last complete syncs without reversing the stack dependency.
  it('IngestionStack owns the evidence spine', () => {
    template.resourceCountIs('AWS::DynamoDB::Table', 1);
    template.hasResourceProperties('AWS::DynamoDB::Table', {
      KeySchema: [{ AttributeName: 'pk', KeyType: 'HASH' }],
    });
    // The importers have no dead-letter queue: the machines invoke them synchronously.
    template.resourceCountIs('AWS::SQS::Queue', 0);
    template.hasResourceProperties('AWS::Lambda::Function', importerProperties('confluence'));
  });

  // Verifies the serving stack runs the s3-vectors engine: /query REST API present, a query
  // Lambda, and the Converse call granted. The managed-KB engine was removed.
  it('RetrievalStack serves /query on the s3-vectors engine', () => {
    retrievalTemplate.resourceCountIs('AWS::ApiGateway::RestApi', 1);
    retrievalTemplate.hasResourceProperties('AWS::Lambda::Function', {
      Environment: Match.objectLike({
        Variables: Match.objectLike({ CONVERSATION_TABLE_NAME: Match.anyValue() }),
      }),
    });
    retrievalTemplate.hasResourceProperties('AWS::IAM::Policy', {
      PolicyDocument: Match.objectLike({
        Statement: Match.arrayWith([
          Match.objectLike({ Action: Match.arrayWith(['bedrock:InvokeModel']) }),
        ]),
      }),
    });
  });

  // Raw feedback must age out, and the target audit sink must share the same one-month
  // retention policy as operational logs. Collection alone is not a retention implementation.
  it('enforces one-month audit and feedback retention in the target stack', () => {
    const feedback = Object.entries(retrievalTemplate.findResources('AWS::DynamoDB::Table'))
      .find(([id]) => id.includes('FeedbackTable'))?.[1];
    expect(feedback).toBeDefined();
    expect((feedback?.Properties as { TimeToLiveSpecification?: unknown }).TimeToLiveSpecification)
      .toEqual({ AttributeName: 'ttl', Enabled: true });
    retrievalTemplate.hasResourceProperties('AWS::Logs::LogGroup', {
      LogGroupName: '/rag/audit-retrieval',
      RetentionInDays: 30,
    });
  });

  // Context values reach the query Lambda's env, so they are tuned by deploy context, not console edits.
  it('threads numberOfResults / suppressDeprecated context into the query Lambda', () => {
    synthRetrieval({ numberOfResults: '20', suppressDeprecated: 'false' }).hasResourceProperties('AWS::Lambda::Function', {
      Environment: Match.objectLike({
        Variables: Match.objectLike({
          NUMBER_OF_RESULTS: '20',
          SUPPRESS_DEPRECATED: 'false',
        }),
      }),
    });
  });

  // Verifies evidence resources cannot drift into the serving stack: no bucket, no KB, no
  // vector store, no data source.
  it('RetrievalStack owns no evidence resources', () => {
    retrievalTemplate.resourceCountIs('AWS::S3::Bucket', 0);
    retrievalTemplate.resourceCountIs('AWS::Bedrock::KnowledgeBase', 0);
    retrievalTemplate.resourceCountIs('AWS::Bedrock::DataSource', 0);
    retrievalTemplate.resourceCountIs('AWS::S3Vectors::VectorBucket', 0);
  });

  // With no importer configured there is no state machine; with importers, 2 Standard machines own
  // the sync: ImportSource (imports, 1 execution per source) and IndexSource (ingestion job, commit).
  it('ImportSource and IndexSource are the only sync owners when importers are configured', () => {
    template.resourceCountIs('AWS::StepFunctions::StateMachine', 0); // unconfigured default

    const t = configuredTemplate();
    t.resourceCountIs('AWS::StepFunctions::StateMachine', 2);
    for (const machine of Object.values(t.findResources('AWS::StepFunctions::StateMachine'))) {
      expect(machine.Properties.StateMachineType ?? 'STANDARD').toBe('STANDARD'); // Express caps at 5 min
    }
    // The construct ids are ImportSource and IndexSource, the names the docs use.
    expect(Object.keys(definitions(t)).map((id) => /^(ImportSource|IndexSource)/.exec(id)?.[1]).sort()).toEqual(['ImportSource', 'IndexSource']);
  });

  // The control table also holds the Content pause. Each importer's engine writes only its
  // own source record (`lock#<source>`, `source#<source>`): a blanket grant would let an
  // importer bug clear an Owner's pause or write the other source's last complete sync.
  // The importers write no source record. ImportSource only marks draining and releases the
  // ownership items; the acceptance Lambda writes only them; only FinaliseResult (FinaliseFn) writes a last complete sync.
  it('importers write no source record; ImportSource and the acceptance Lambda write only the ownership items; only FinaliseFn writes the last complete sync', () => {
    const policies = Object.entries(configuredTemplate().findResources('AWS::IAM::Policy'));
    const writes = policies.flatMap(([id, policy]) =>
      ((policy.Properties.PolicyDocument.Statement ?? []) as unknown[])
        .filter((st) => /dynamodb:(PutItem|UpdateItem|DeleteItem)/.test(JSON.stringify(st)) && JSON.stringify(st).includes('FreshnessTable'))
        .map((st) => ({ id, text: JSON.stringify(st) })));
    expect(writes.filter((w) => /^(GitLab|Confluence)ImportFn/.test(w.id))).toEqual([]);
    for (const prefix of ['ImportSourceMachineRole', 'IndexSourceAcceptFn']) {
      const owned = writes.filter((w) => w.id.startsWith(prefix));
      expect(owned, prefix).toHaveLength(1);
      expect(owned[0]!.text).toContain('"lock#gitlab","lock#confluence"');
      expect(owned[0]!.text).not.toContain('source#');
    }
    const lastSync = writes.filter((w) => w.text.includes('source#'));
    expect(lastSync.map((w) => w.id)).toEqual([expect.stringMatching(/^IndexSourceFinalise/)]);
    for (const { text } of writes) {
      expect(text).not.toContain('lock#*');
      expect(text).not.toContain('source#*');
      // ForAllValues is true when the request carries no values at all; Null closes that on Allow.
      expect(text).toContain('Null');
      // Never the Content pause item.
      expect(text).not.toContain('"content-pause"');
    }
  });
});
