// The TypeScript half of `contracts/document-metadata.contract.json` (review #7). The ingestion half is
// `ingestion/core/document-metadata-contract.test.ts`: both sides write these keys.
// This drives the real readers with the contract's key names, so a rename on either side fails a test.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { QueryVectorsCommand } from '@aws-sdk/client-s3vectors';
import { InvokeModelCommand } from '@aws-sdk/client-bedrock-runtime';
import { hybridRetriever, toPassage } from '../src/implementations/s3vectors/hybrid-retrieval.js';
import { synthIngestion } from './support/synth.js';

const CONTRACT = JSON.parse(
  readFileSync(new URL('../contracts/document-metadata.contract.json', import.meta.url), 'utf8'),
) as {
  keys: Record<string, string>;
  alwaysWritten: string[];
  filterKey: string;
  nonFilterable: string[];
  identifierKinds: string[];
};

describe('metadata contract: the TypeScript readers', () => {
  it('lists only keys the readers know', () => {
    expect(Object.keys(CONTRACT.keys).sort()).toEqual(['deprecated', 'modified_at', 'title', 'url']);
    for (const key of [...CONTRACT.alwaysWritten, CONTRACT.filterKey, ...CONTRACT.nonFilterable])
      expect(CONTRACT.keys).toHaveProperty(key);
  });

  it('toPassage reads url, title and modified_at by the contract names', () => {
    const passage = toPassage({
      key: 'k',
      metadata: {
        AMAZON_BEDROCK_TEXT: 'body',
        url: 'https://example.test/page',
        title: 'Page',
        modified_at: 1790932440,
      },
    });
    expect(passage).toMatchObject({ sourceUri: 'https://example.test/page', title: 'Page', modifiedAt: 1790932440 });
  });

  it('the hybrid QueryVectors filter uses the contract filter key', async () => {
    const sent: unknown[] = [];
    const client = {
      async send(command: unknown): Promise<unknown> {
        sent.push(command);
        if (command instanceof InvokeModelCommand)
          return {
            body: new TextEncoder().encode(JSON.stringify({ embedding: Array.from({ length: 1024 }, () => 0.1) })),
          };
        return { vectors: [] };
      },
    };
    await hybridRetriever(client, client, {
      indexArn: 'arn:aws:s3vectors:eu-west-1:111122223333:bucket/b/index/i',
      embeddingModelArn: 'm',
      numberOfResults: 12,
      suppressDeprecated: true,
    })({ text: 'q' });
    const query = sent.find((c): c is QueryVectorsCommand => c instanceof QueryVectorsCommand)!;
    expect(Object.keys(query.input.filter as object)).toEqual([CONTRACT.filterKey]);
  });

  it('the vector index keeps url and title non-filterable, and the filter key and identifiers filterable', () => {
    const index = Object.values(synthIngestion().findResources('AWS::S3Vectors::Index'))[0]!;
    const keys = (index.Properties as { MetadataConfiguration: { NonFilterableMetadataKeys: string[] } })
      .MetadataConfiguration.NonFilterableMetadataKeys;
    for (const key of CONTRACT.nonFilterable) expect(keys).toContain(key);
    expect(keys).not.toContain(CONTRACT.filterKey);
    expect(keys).not.toContain('identifiers');
  });
});
