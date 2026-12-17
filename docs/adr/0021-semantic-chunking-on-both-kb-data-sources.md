# ADR-0021 - Both Knowledge Base data sources use semantic chunking

- **Status:** accepted
- **Date:** 2026-11-19
- **Decision:** Both Knowledge Base data sources split documents by meaning (semantic chunking), with at most 512 tokens per chunk, a buffer of 1 sentence and a breakpoint percentile threshold of 95.
- **Decided by:** owner

## Context

Chunking is the step where the Knowledge Base splits each document into pieces and embeds each piece as 1 vector. Our Knowledge Base has 2 data sources, 1 for each indexed prefix: `gitlab/` and `confluence/`.

Bedrock offers several chunking strategies, and 1 of them is fixed-size chunking, which splits at a fixed count of 512 tokens with 20 % overlap. Because it counts tokens and ignores meaning, a split can fall in the middle of a thought. Our documentation, however, is already divided into sections by meaning, so chunks that follow those sections keep the evidence for each answer together.

The choice also has to be right before the first deploy, because chunking cannot change in place. In CloudFormation, changing the chunking configuration requires a replacement of the data source, and the fixed Knowledge Base name then fails with a 409 if the replacement keeps the old data source name. Every later change to chunking therefore replaces both data sources.

## Decision

We use semantic chunking on both data sources, with 3 settings:

- Maximum tokens is 512. The ceiling stays at the fixed-size value, so the prompt size stays comparable.
- Buffer size is 1. Bedrock embeds a window of 3 sentences to find a breakpoint.
- Breakpoint percentile threshold is 95. Bedrock splits only at the 5 % least similar sentence pairs.

Each data source name carries a suffix that marks semantic chunking. As a result, a later chunking change must change the suffix again, or the replacement collides with the old name.

There is no overlap setting and no Lambda after chunking. Adjacent chunks can still repeat a sentence (see Consequences).

- We considered fixed-size chunking. We did not choose it because its chunks cut across the sections that our documentation is split into.
- We considered hierarchical chunking. We did not choose it because AWS states "Hierarchical chunking is not recommended when using S3 vector bucket as your vector store", and because it splits at fixed token counts, not by meaning.
- We considered semantic chunking plus an overlap Lambda. We did not choose it because it adds a Lambda, a second bucket, IAM and tests, and adding it later replaces the data sources again.

## Consequences

The chunking strategy does not touch the rest of the index. The vector index and the Knowledge Base stay as they are; the table at the end lists the index settings.

Deleting a data source deletes its vectors but not the vector store. In production, a replacement of a data source keeps the replaced data source and its vectors in the index. After such a deploy we delete each replaced data source by hand.

Semantic chunking calls a model to find breakpoints, which adds cost. A first full ingestion of the estimated corpus costs about 10 USD in embeddings `[VERIFY: needs the bill after the first full ingestion]`.

Adjacent chunks of 1 document can repeat text. We checked this on the dev index and found the same sentences and headings in neighbouring chunks of the same page. The table below holds the measurements `[VERIFY: dev measurements that no file in the repo records]`.

| Measurement | Value |
| --- | --- |
| Pages checked | 14 pages, stored as 31 vectors |
| Same-page chunk pairs that share a 60-character run | 8 of 33 |
| Page 98004 "Auth token lifetimes", 2 chunks | both hold "Refresh tokens live for 30 days and rotate on every use." and the heading "Token types" |
| Page 98004, 2 other chunks | both hold the title and owner row |

We revisit this decision if retrieval quality shows that repeated text between chunks hurts answers, because that would make an overlap Lambda worth its cost.

## Where it lives

| What | Where |
| --- | --- |
| Chunking settings | `infra/constructs/s3-vectors-kb-construct.ts`: `SEMANTIC`, `maxTokens: 512`, `bufferSize: 1`, `breakpointPercentileThreshold: 95` |
| Data source prefixes | `gitlab/`, `confluence/` |
| Fixed-size strategy | `FIXED_SIZE` |
| Data source names and suffix | `rag-s3v-kb-s3-gitlab-sem`, `rag-s3v-kb-s3-confluence-sem`; suffix `-sem` |
| Test that pins the strategy, the 3 values and the names | `tests/architecture/stack-ownership.architecture.test.ts` ("IngestionStack has one single-prefix data source per indexed prefix") |
| A replacement under the same fixed Knowledge Base name fails with a 409 | D-22 |
| Deletion behaviour | `dataDeletionPolicy: DELETE`; production `UpdateReplacePolicy: Retain`; manual cleanup with `DeleteDataSource` |
| Vector index settings (unchanged by chunking) | `EMBEDDING_DIMENSIONS`, cosine, float32, 5 `nonFilterableMetadataKeys` |
| Index check | `ListVectors` on the dev index |
| CloudFormation property | `ChunkingConfiguration`, "Update requires: Replacement" |

## Related pages

- [ADR index](index.md): every ADR by theme, and the entry point to the decisions.
- [Stage 2: Chunking](../system/architecture.md#stage-2-chunking): how the Knowledge Base cuts documents.
