// Hybrid retrieval on S3 Vectors. Bedrock Knowledge Bases offer no hybrid search on an S3 Vectors
// store, so this module calls the index itself, on the Converse path:
//   1. embed the question once with the KB's own embedding model (Titan V2, 1024 dims), so the query
//      vector matches the stored vectors;
//   2. 1 `QueryVectors` call with the vector AND a full-text (BM25) query on `AMAZON_BEDROCK_TEXT`,
//      the chunk text the KB writes. S3 Vectors fuses the 2 rankings with RRF;
//   3. map each vector to a Passage with `toPassage`, the one mapping for citations and links.
// It also owns the `Retriever` type. The wiring passes the configured result count.
// While the full-text field is still BUILDING (after it is added or rebuilt), S3 Vectors rejects a
// full-text query; the module then runs the same query vector-only and sets `vectorOnly`.
// The audit record records this as `hybridFallback`.
import { InvokeModelCommand } from '@aws-sdk/client-bedrock-runtime';
import { QueryVectorsCommand, type QueryOutputVector, type QueryVectorsCommandInput } from '@aws-sdk/client-s3vectors';
import { ok, err } from '../../core/result/result.js';
import type { Result } from '../../core/result/result.js';
import type { Passage, Question } from '../../core/entities/entities.js';
import { errorMessage, errorName, type RetrievalError } from '../../core/errors/errors.js';
import { toRetrievalError } from '../retrieval-error-map.js';
import type { AwsSendClient } from '../aws-send-client.js';
import { EMBEDDING_DIMENSIONS, TEXT_KEY } from '../../../contracts/runtime-constants.js';

// The retrieval step of the Converse path. `vectorOnly` marks a request that ran vector-only because the
// full-text field was not ready.
export interface Retrieved {
  readonly passages: Passage[];
  readonly vectorOnly?: true;
}
export type Retriever = (question: Question) => Promise<Result<Retrieved, RetrievalError>>;

export interface HybridSettings {
  readonly indexArn: string;
  // The KB's embedding model, passed from IngestionStack so the 2 cannot differ.
  readonly embeddingModelArn: string;
  readonly numberOfResults: number;
  // Drop pages whose metadata file says deprecated. Default on.
  readonly suppressDeprecated?: boolean;
}

const KB_METADATA_KEY = 'AMAZON_BEDROCK_METADATA';
const QUERY_TEXT_LIMIT = 1024; // S3 Vectors: "Query text length per queryTexts entry: Up to 1,024 characters"

// A full-text query on a field that is not ACTIVE is a ValidationException that names the field or its
// state. [VERIFY: needs a query while the text field builds]: the exact message. The S3 Vectors API
// reference does not state it, and the dev logs hold no such error (read 2026-12-03). Until then the match is
// deliberately narrow.
const TEXT_FIELD_NOT_READY = /BUILDING|not (yet )?active|text search configuration/i;

export function hybridRetriever(embedder: AwsSendClient, vectors: AwsSendClient, settings: HybridSettings): Retriever {
  return async (question) => {
    try {
      const queryVector = await embed(embedder, settings.embeddingModelArn, question.text);
      const base: QueryVectorsCommandInput = {
        indexArn: settings.indexArn,
        topK: settings.numberOfResults,
        queryVector: { float32: queryVector },
        ...(settings.suppressDeprecated === false ? {} : { filter: { deprecated: { $ne: true } } }),
        returnMetadata: true,
      };
      try {
        const out = await search(vectors, {
          ...base,
          queryTexts: [{ text: question.text.slice(0, QUERY_TEXT_LIMIT), metadataKey: TEXT_KEY }],
          returnScores: true,
        });
        return ok(retrieved(out));
      } catch (e) {
        if (!isTextFieldNotReady(e)) throw e;
        const out = await search(vectors, { ...base, returnDistance: true });
        return ok({ ...retrieved(out), vectorOnly: true });
      }
    } catch (e) {
      return err(toRetrievalError(e));
    }
  };
}

async function embed(client: AwsSendClient, modelId: string, text: string): Promise<number[]> {
  const out = (await client.send(
    new InvokeModelCommand({
      modelId,
      contentType: 'application/json',
      accept: 'application/json',
      body: new TextEncoder().encode(JSON.stringify({ inputText: text, dimensions: EMBEDDING_DIMENSIONS, normalize: true })),
    }),
  )) as { body?: Uint8Array };
  const parsed = JSON.parse(new TextDecoder().decode(out.body ?? new Uint8Array())) as { embedding?: unknown };
  if (!Array.isArray(parsed.embedding) || parsed.embedding.length !== EMBEDDING_DIMENSIONS) {
    throw Object.assign(new Error('the embedding model returned no 1024-dimension vector'), { name: 'EmbeddingMalformed' });
  }
  return parsed.embedding as number[];
}

async function search(client: AwsSendClient, input: QueryVectorsCommandInput): Promise<QueryOutputVector[]> {
  const out = (await client.send(new QueryVectorsCommand(input))) as { vectors?: QueryOutputVector[] };
  return out.vectors ?? [];
}

function retrieved(vectors: readonly QueryOutputVector[]): Retrieved {
  return { passages: vectors.map(toPassage) };
}

// The S3 object key of an `s3://bucket/key` URI; any other URI is its own key.
export function objectKey(uri: string): string {
  const match = /^s3:\/\/[^/]+\/(.+)$/.exec(uri);
  return match ? match[1]! : uri;
}

// A vector -> a Passage. 2 pointers per passage:
//   - `sourceUri`, the reader's link: the page URL the importer writes to the metadata `url`, else the
//     S3 location. The chat links only http(s).
//   - `key`, the internal id (retrieved-sources list): the S3 object key of the source location in the
//     KB metadata JSON, else the metadata file source URI, else the `url` itself.
// The KB metadata JSON's other fields (the parent text among them) are not read.
export function toPassage(vector: QueryOutputVector): Passage {
  const meta = (vector.metadata ?? {}) as Record<string, unknown>;
  const text = meta[TEXT_KEY];
  const location = sourceLocation(meta[KB_METADATA_KEY]) ?? asString(meta['x-amz-bedrock-kb-source-uri']);
  const pageUrl = asString(meta.url);
  const sourceUri = pageUrl ?? location;
  const keySource = location ?? pageUrl;
  const title = asString(meta.title);
  const modifiedAt = asNumber(meta.modified_at);
  const score = vector.scores?.fused;
  return {
    text: typeof text === 'string' ? text : '',
    ...(sourceUri && keySource ? { sourceUri, key: objectKey(keySource) } : {}),
    ...(title ? { title } : {}),
    ...(modifiedAt !== undefined ? { modifiedAt } : {}),
    ...(typeof score === 'number' ? { score } : {}),
  };
}

function sourceLocation(kbMetadata: unknown): string | undefined {
  if (typeof kbMetadata !== 'string') return undefined;
  try {
    const uri = (JSON.parse(kbMetadata) as { source?: { sourceLocation?: unknown } }).source?.sourceLocation;
    return typeof uri === 'string' ? uri : undefined;
  } catch {
    return undefined;
  }
}

function asString(v: unknown): string | undefined {
  return typeof v === 'string' ? v : undefined;
}

// Tolerant numeric coercion for modified_at: a NUMBER may surface as a number or a numeric string.
// Anything non-numeric -> undefined (the field is simply absent).
function asNumber(v: unknown): number | undefined {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v);
  return undefined;
}

function isTextFieldNotReady(e: unknown): boolean {
  return errorName(e) === 'ValidationException' && TEXT_FIELD_NOT_READY.test(errorMessage(e));
}
