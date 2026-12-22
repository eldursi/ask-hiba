// HybridRetrieval: 1 embedding call, 1 QueryVectors call with a vector and a keyword part,
// and the one mapping from an S3 Vectors hit to a Passage. The 2 SDK calls are faked by
// command type: no AWS.
import { describe, it, expect } from 'vitest';
import { InvokeModelCommand } from '@aws-sdk/client-bedrock-runtime';
import { QueryVectorsCommand } from '@aws-sdk/client-s3vectors';
import { RerankCommand } from '@aws-sdk/client-bedrock-agent-runtime';
import { ConverseGeneration } from '../bedrock/converse-generation.js';
import { hybridRetriever, toPassage, type HybridSettings } from './hybrid-retrieval.js';
import { EMBEDDING_DIMENSIONS } from '../../../contracts/runtime-constants.js';
import { namedError as named } from '../test-support/clients.js';

const SETTINGS: HybridSettings = {
  indexArn: 'arn:aws:s3vectors:eu-west-1:111122223333:bucket/vb/index/ix',
  embeddingModelArn: 'arn:aws:bedrock:eu-west-1::foundation-model/amazon.titan-embed-text-v2:0',
  numberOfResults: 12,
  suppressDeprecated: true,
};
const EMBEDDING = Array.from({ length: EMBEDDING_DIMENSIONS }, (_, i) => i / EMBEDDING_DIMENSIONS);

// A real Confluence vector from the dev index (text shortened; the parent text in the Knowledge Base metadata
// is cut, it is not read).
const VECTOR = {
  key: '46911093-ac28-4a4d-958e-0b8a34a36ecb',
  scores: { fused: 0.0328, vectorDistance: 0.41 },
  metadata: {
    'x-amz-bedrock-kb-data-source-id': '2XPYSEZSOR',
    source: 'confluence',
    'x-amz-bedrock-kb-source-file-modality': 'TEXT',
    title: 'Payments platform ports and endpoints',
    AMAZON_BEDROCK_TEXT: '| ledger-service | gRPC | 7443 | Order postings from checkout-api |',
    deprecated: false,
    url: 'https://meridian.atlassian.net/wiki/spaces/ENG/pages/98001/Payments+platform+ports+and+endpoints',
    space: 'ENG',
    modified_at: 1790932440.0,
    page_id: '98001',
    version: '7',
    AMAZON_BEDROCK_METADATA: JSON.stringify({
      text: null,
      author: null,
      createDate: '2026-11-26T15:17:48Z',
      source: { sourceLocation: 's3://corpus-bucket/confluence/ENG/98001.html', sourceType: null },
      parentText: 'Payments platform ports and endpoints ...',
    }),
  },
};

const fakeClients = (
  opts: { vectors?: unknown[]; queryError?: (input: { queryTexts?: unknown }) => Error | undefined } = {},
) => {
  const sent: unknown[] = [];
  const client = {
    async send(command: unknown): Promise<unknown> {
      sent.push(command);
      if (command instanceof InvokeModelCommand) {
        return { body: new TextEncoder().encode(JSON.stringify({ embedding: EMBEDDING, inputTextTokenCount: 9 })) };
      }
      if (command instanceof QueryVectorsCommand) {
        const error = opts.queryError?.(command.input as { queryTexts?: unknown });
        if (error) throw error;
        return { vectors: opts.vectors ?? [VECTOR], distanceMetric: 'cosine' };
      }
      throw new Error('unexpected command');
    },
  };
  const of = <T>(type: new (...args: never[]) => T): T[] => sent.filter((c): c is T => c instanceof type);
  return { client, of };
};

const QUESTION = { text: 'which port does ledger-service use for gRPC?' };

describe('hybridRetriever', () => {
  it.each([false, true])('drops missing, empty and whitespace-only text (vector-only: %s)', async (fallback) => {
    const fake = fakeClients({
      vectors: [hit({}), hit({ text: '' }), hit({ text: ' \t\n' }), hit({ text: ' valid text ' })],
      queryError: (input) =>
        fallback && input.queryTexts
          ? named('ValidationException', 'Text search configuration is BUILDING')
          : undefined,
    });
    const out = await hybridRetriever(fake.client, fake.client, SETTINGS)(QUESTION);
    expect(out).toEqual({
      ok: true,
      value: { passages: [{ text: ' valid text ' }], ...(fallback ? { vectorOnly: true } : {}) },
    });
  });

  it.each([false, true])('passes only nonblank retrieval text to Rerank (all blank: %s)', async (allBlank) => {
    const fake = fakeClients({
      vectors: [hit({}), hit({ text: '' }), hit({ text: ' \n' }), ...(allBlank ? [] : [hit({ text: 'valid text' })])],
    });
    const commands: unknown[] = [];
    const model = {
      async send(command: unknown) {
        commands.push(command);
        if (command instanceof RerankCommand) return { results: [{ index: 0, relevanceScore: 1 }] };
        return { output: { message: { content: [{ text: 'Fact. [1]' }] } } };
      },
    };
    const generation = new ConverseGeneration(
      model,
      {
        modelArn: 'configured-model',
        retriever: hybridRetriever(fake.client, fake.client, SETTINGS),
        inputOutputGuardrail: { guardrailId: 'guard', guardrailVersion: '1' },
        passagesToModel: 20,
      },
      { client: model, modelArn: 'configured-reranker' },
    );
    const out = await generation.generate(QUESTION, []);
    expect(out.ok).toBe(true);
    if (allBlank) {
      expect(commands).toEqual([]);
      expect(out.ok && out.value.evidence.passages).toEqual([]);
    } else {
      const rerank = commands.find((c) => c instanceof RerankCommand) as RerankCommand;
      expect(rerank.input.sources?.map((s) => s.inlineDocumentSource?.textDocument?.text)).toEqual(['valid text']);
      expect(out.ok && out.value.evidence.passages).toEqual([{ text: 'valid text' }]);
    }
  });

  it('embeds the question once with the KB embedding model (1024 dims, normalised)', async () => {
    const fake = fakeClients();
    await hybridRetriever(fake.client, fake.client, SETTINGS)(QUESTION);
    const [invoke] = fake.of(InvokeModelCommand);
    expect(fake.of(InvokeModelCommand)).toHaveLength(1);
    expect(invoke!.input.modelId).toBe(SETTINGS.embeddingModelArn);
    expect(JSON.parse(new TextDecoder().decode(invoke!.input.body as Uint8Array))).toEqual({
      inputText: QUESTION.text,
      dimensions: 1024,
      normalize: true,
    });
  });

  it('sends 1 hybrid QueryVectors: vector + keyword part on the chunk text, deprecated filtered out', async () => {
    const fake = fakeClients();
    await hybridRetriever(fake.client, fake.client, SETTINGS)(QUESTION);
    const [query] = fake.of(QueryVectorsCommand);
    expect(fake.of(QueryVectorsCommand)).toHaveLength(1);
    expect(query!.input).toEqual({
      indexArn: SETTINGS.indexArn,
      topK: 12,
      queryVector: { float32: EMBEDDING },
      queryTexts: [{ text: QUESTION.text, metadataKey: 'AMAZON_BEDROCK_TEXT' }],
      filter: { deprecated: { $ne: true } },
      returnMetadata: true,
      returnScores: true,
    });
  });

  it('uses the explicit result count on both hybrid and vector-only requests', async () => {
    const fake = fakeClients({
      queryError: (input) =>
        input.queryTexts ? named('ValidationException', 'Text search configuration is BUILDING') : undefined,
    });
    await hybridRetriever(fake.client, fake.client, { ...SETTINGS, numberOfResults: 7 })(QUESTION);
    expect(fake.of(QueryVectorsCommand).map((command) => command.input.topK)).toEqual([7, 7]);
  });

  it('omits the filter when deprecated pages are not suppressed', async () => {
    const fake = fakeClients();
    await hybridRetriever(fake.client, fake.client, { ...SETTINGS, suppressDeprecated: false })(QUESTION);
    expect(fake.of(QueryVectorsCommand)[0]!.input.filter).toBeUndefined();
  });

  it('cuts the keyword text to the 1,024-character limit, but embeds the whole question', async () => {
    const fake = fakeClients();
    const long = { text: 'x'.repeat(1500) };
    await hybridRetriever(fake.client, fake.client, SETTINGS)(long);
    expect(fake.of(QueryVectorsCommand)[0]!.input.queryTexts![0]!.text).toHaveLength(1024);
    expect(
      JSON.parse(new TextDecoder().decode(fake.of(InvokeModelCommand)[0]!.input.body as Uint8Array)).inputText,
    ).toHaveLength(1500);
  });

  it('maps a QueryVectors hit to a Passage: page URL link, S3 key, title, text, fused score', async () => {
    const fake = fakeClients();
    const out = await hybridRetriever(fake.client, fake.client, SETTINGS)(QUESTION);
    expect(out).toEqual({
      ok: true,
      value: {
        passages: [
          {
            text: '| ledger-service | gRPC | 7443 | Order postings from checkout-api |',
            sourceUri:
              'https://meridian.atlassian.net/wiki/spaces/ENG/pages/98001/Payments+platform+ports+and+endpoints',
            key: 'confluence/ENG/98001.html',
            title: 'Payments platform ports and endpoints',
            modifiedAt: 1790932440,
            score: 0.0328,
          },
        ],
      },
    });
  });

  it('keeps the S3 location as the link when a vector has no page URL, and survives unreadable KB metadata', async () => {
    const noUrl = { ...VECTOR, metadata: { ...VECTOR.metadata, url: undefined } };
    const broken = { ...VECTOR, key: 'k2', metadata: { ...VECTOR.metadata, AMAZON_BEDROCK_METADATA: '{not json' } };
    const fake = fakeClients({ vectors: [noUrl, broken] });
    const out = await hybridRetriever(fake.client, fake.client, SETTINGS)(QUESTION);
    if (!out.ok) throw new Error('expected ok');
    expect(out.value.passages[0]!.sourceUri).toBe('s3://corpus-bucket/confluence/ENG/98001.html');
    expect(out.value.passages[1]!.sourceUri).toBe(VECTOR.metadata.url);
    expect(out.value.passages[1]!.key).toBe(VECTOR.metadata.url);
  });

  it('returns no passages, not an error, when nothing matches', async () => {
    const fake = fakeClients({ vectors: [] });
    expect(await hybridRetriever(fake.client, fake.client, SETTINGS)(QUESTION)).toEqual({
      ok: true,
      value: { passages: [] },
    });
  });

  it('falls back to a vector-only query, and says so, while the full-text field is still building', async () => {
    const fake = fakeClients({
      queryError: (input) =>
        input.queryTexts
          ? named('ValidationException', 'Text search configuration for metadata key AMAZON_BEDROCK_TEXT is BUILDING')
          : undefined,
    });
    const out = await hybridRetriever(fake.client, fake.client, SETTINGS)(QUESTION);
    const queries = fake.of(QueryVectorsCommand);
    expect(queries).toHaveLength(2);
    expect(queries[1]!.input.queryTexts).toBeUndefined();
    expect(out.ok && out.value).toMatchObject({ vectorOnly: true });
    expect(out.ok && out.value.passages).toHaveLength(1);
  });

  it('does not fall back on any other validation error', async () => {
    const fake = fakeClients({ queryError: () => named('ValidationException', 'topK must be at most 100') });
    const out = await hybridRetriever(fake.client, fake.client, SETTINGS)(QUESTION);
    expect(fake.of(QueryVectorsCommand)).toHaveLength(1);
    expect(out).toEqual({ ok: false, error: { kind: 'retrieval/invalid-input', message: 'topK must be at most 100' } });
  });

  it('maps a missing index to a permanent error, and a throttle to a transient one', async () => {
    const missing = fakeClients({ queryError: () => named('NotFoundException', 'index not found') });
    expect(await hybridRetriever(missing.client, missing.client, SETTINGS)(QUESTION)).toEqual({
      ok: false,
      error: { kind: 'retrieval/permanent', message: 'index not found' },
    });
    const busy = fakeClients({ queryError: () => named('TooManyRequestsException', 'slow down') });
    expect(await hybridRetriever(busy.client, busy.client, SETTINGS)(QUESTION)).toEqual({
      ok: false,
      error: { kind: 'retrieval/backend-unavailable', message: 'slow down' },
    });
  });

  it('fails as a backend error when the embedding reply has no vector', async () => {
    const client = {
      async send() {
        return { body: new TextEncoder().encode('{}') };
      },
    };
    const out = await hybridRetriever(client, client, SETTINGS)(QUESTION);
    expect(out.ok).toBe(false);
    expect(!out.ok && out.error.kind).toBe('retrieval/backend-unavailable');
  });
});

// A vector as the Knowledge Base writes it: the chunk text, the Knowledge Base metadata JSON with the S3 source location, the
// metadata file keys, and the fused score when the query had a keyword part.
const hit = (o: { text?: string; location?: string; metadata?: Record<string, unknown>; score?: number }) => {
  return {
    key: 'k',
    metadata: {
      ...(o.text !== undefined ? { AMAZON_BEDROCK_TEXT: o.text } : {}),
      ...(o.location ? { AMAZON_BEDROCK_METADATA: JSON.stringify({ source: { sourceLocation: o.location } }) } : {}),
      ...o.metadata,
    },
    ...(o.score !== undefined ? { scores: { fused: o.score } } : {}),
  };
};

describe('toPassage: one direct mapping from a vector', () => {
  it.each(['', ' \t\n'])('falls back to the source location for a blank page URL (%j)', (url) => {
    expect(toPassage(hit({ text: 'p', location: 's3://corpus/doc.md', metadata: { url, title: url } }))).toEqual({
      text: 'p',
      sourceUri: 's3://corpus/doc.md',
      key: 'doc.md',
    });
  });

  it.each(['', ' \t\n'])('falls back to the metadata URI for a blank KB location (%j)', (location) => {
    expect(
      toPassage(
        hit({
          text: 'p',
          metadata: {
            AMAZON_BEDROCK_METADATA: JSON.stringify({ source: { sourceLocation: location } }),
            'x-amz-bedrock-kb-source-uri': 's3://corpus/doc.md',
            url: 'https://example.com/doc',
          },
        }),
      ),
    ).toEqual({ text: 'p', sourceUri: 'https://example.com/doc', key: 'doc.md' });
  });

  // The link is the page URL from the metadata `url`, not the S3 location,
  // or the chat shows a citation with no usable link.
  it('maps text, the page URL as sourceUri, title and the object key from the location', () => {
    expect(
      toPassage(
        hit({
          text: 'passage one',
          location: 's3://corpus/gitlab/doc1.md',
          metadata: { title: 'Doc One', url: 'https://gitlab/doc1' },
        }),
      ),
    ).toEqual({ text: 'passage one', sourceUri: 'https://gitlab/doc1', key: 'gitlab/doc1.md', title: 'Doc One' });
  });

  it('keeps the S3 location as sourceUri only when the metadata file has no url', () => {
    expect(toPassage(hit({ text: 'p', location: 's3://corpus/gitlab/doc1.md' }))).toEqual({
      text: 'p',
      sourceUri: 's3://corpus/gitlab/doc1.md',
      key: 'gitlab/doc1.md',
    });
  });

  it('takes the key from the metadata file source URI when location is absent and a url exists', () => {
    expect(
      toPassage(
        hit({
          text: 'p',
          metadata: { 'x-amz-bedrock-kb-source-uri': 's3://corpus/cal.md', url: 'https://gitlab/cal' },
        }),
      ),
    ).toEqual({ text: 'p', sourceUri: 'https://gitlab/cal', key: 'cal.md' });
  });

  it('carries the fused score when the query has one, and omits it when it does not', () => {
    expect(toPassage(hit({ text: 'p', location: 's3://b/k.md', score: 0.82 })).score).toBe(0.82);
    expect(toPassage(hit({ text: 'p', location: 's3://b/k.md' }))).not.toHaveProperty('score');
  });

  it('falls back to metadata for the source when location is absent', () => {
    expect(toPassage(hit({ text: 'p', metadata: { 'x-amz-bedrock-kb-source-uri': 's3://corpus/cal.md' } }))).toEqual({
      text: 'p',
      sourceUri: 's3://corpus/cal.md',
      key: 'cal.md',
    });
    expect(toPassage(hit({ text: 'p', metadata: { url: 'https://gitlab/doc' } })).sourceUri).toBe('https://gitlab/doc');
  });

  it('surfaces modified_at as modifiedAt, tolerant of a numeric string', () => {
    expect(toPassage(hit({ text: 'p', metadata: { modified_at: 1717200000 } })).modifiedAt).toBe(1717200000);
    expect(toPassage(hit({ text: 'p', metadata: { modified_at: '1700000000' } })).modifiedAt).toBe(1700000000);
    expect(toPassage(hit({ text: 'p', metadata: { modified_at: 'soon' } }))).not.toHaveProperty('modifiedAt');
  });

  it('has no source and no key when the vector names none, and empty text when it has none', () => {
    expect(toPassage(hit({ text: 'p' }))).toEqual({ text: 'p' });
    expect(toPassage(hit({}))).toEqual({ text: '' });
  });
});
