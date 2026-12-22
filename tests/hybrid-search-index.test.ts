// Hybrid search: the S3 Vectors index makes the chunk text full-text searchable, and the
// index ARN and embedding model reach the stack outputs. The index keys that cannot change in place: architecture/stack-ownership.
import { describe, it, expect } from 'vitest';
import { Stack } from 'aws-cdk-lib';
import { synthStacks } from './support/synth.js';

describe('the vector index for hybrid search', () => {
  const { ingestion, ingestionTemplate: template } = synthStacks();
  const index = Object.values(template.findResources('AWS::S3Vectors::Index'))[0]!;
  const metadata = (index.Properties as { MetadataConfiguration: Record<string, unknown> }).MetadataConfiguration;

  // CloudFormation's update of TextSearchConfigurations fails in eu-west-1, and AWS documents only the
  // API for an existing index. So the template omits the property and 1 custom resource calls the API.
  it('leaves TextSearchConfigurations off the index template', () => {
    expect(metadata.TextSearchConfigurations).toBeUndefined();
  });

  it('turns on full-text search for AMAZON_BEDROCK_TEXT (default analyzer) with the documented S3 Vectors API call', () => {
    const calls = Object.values(template.findResources('Custom::AWS')).filter((r) =>
      JSON.stringify(r).includes('updateMetadataConfiguration'),
    );
    expect(calls).toHaveLength(1);
    // `Create` is a JSON string joined around the index ARN token (Fn::Join): read it unescaped.
    const text = JSON.stringify(
      Stack.of(ingestion).resolve((calls[0]!.Properties as { Create: unknown }).Create),
    ).replace(/\\"/g, '"');
    expect(text).toContain('"service":"S3Vectors"');
    expect(text).toContain('"action":"updateMetadataConfiguration"');
    expect(text).toContain('"textSearchConfigurations":[{"metadataKey":"AMAZON_BEDROCK_TEXT"}]');
    expect(text).toContain('IndexArn');
    expect(text).not.toContain('"language"');
    // The field is recent: the Lambda runtime's bundled SDK may drop it, so the latest SDK is installed.
    expect((calls[0]!.Properties as { InstallLatestAwsSdk?: unknown }).InstallLatestAwsSdk).toBe(true);
  });

  it('lets the custom resource call only UpdateMetadataConfiguration, only on this index', () => {
    const policies = JSON.stringify(Stack.of(ingestion).resolve(template.findResources('AWS::IAM::Policy')));
    const statement = JSON.parse(
      policies.match(/\{[^{}]*"Action":"s3vectors:UpdateMetadataConfiguration"[^{}]*\{[^{}]*\}[^{}]*\}/)![0],
    ) as { Resource: unknown };
    expect(JSON.stringify(statement.Resource)).toContain('IndexArn');
    expect(policies).not.toContain('"s3vectors:*"');
  });

  it('exposes the index ARN and the embedding model ARN the Knowledge Base uses', () => {
    const resolve = (v: string) => Stack.of(ingestion).resolve(v);
    expect(JSON.stringify(resolve(ingestion.vectorIndexArn))).toContain('IndexArn');
    expect(JSON.stringify(resolve(ingestion.embeddingModelArn))).toContain(
      'foundation-model/amazon.titan-embed-text-v2',
    );
    const kb = Object.values(template.findResources('AWS::Bedrock::KnowledgeBase'))[0]!;
    const kbEmbedding = (
      kb.Properties as {
        KnowledgeBaseConfiguration: { VectorKnowledgeBaseConfiguration: { EmbeddingModelArn: unknown } };
      }
    ).KnowledgeBaseConfiguration.VectorKnowledgeBaseConfiguration.EmbeddingModelArn;
    expect(resolve(ingestion.embeddingModelArn)).toEqual(kbEmbedding);
  });
});
