# ADR-0021: Both Knowledge Base data sources use semantic chunking

- **Status:** accepted
- **Date:** 2026-11-19
- **Decision:** Both Knowledge Base data sources use semantic chunking.
- **Decided by:** Hiba Eldursi

## Context

In order to answer from the imported pages, we use an Amazon Bedrock Knowledge Base, the managed service that splits documents into chunks, embeds each chunk as one vector and stores the vectors in our S3 vector bucket. Chunking is the splitting step. Our Knowledge Base has 2 data sources, each the part that reads one S3 prefix: `gitlab/` and `confluence/`.

Bedrock offers several chunking strategies, and one of them is fixed-size chunking, which splits at a fixed count of 512 tokens with 20 % overlap. Because it counts tokens and ignores meaning, a split can fall in the middle of a thought. Our documentation, however, is already divided into sections by meaning, so chunks that follow those sections keep the evidence for each answer together.

The choice also has to be right before the first deploy, because chunking cannot change in place. In CloudFormation, changing the chunking configuration requires a replacement of the data source, and the fixed Knowledge Base name then fails with a 409 if the replacement keeps the old data source name. Every later change to chunking therefore replaces both data sources.

## Decision

We use semantic chunking on both data sources, with 3 settings:

- Maximum tokens is 512. The ceiling stays at the fixed-size value, so the chunks sent to the model with each question stay about the size they would be with fixed-size chunking.
- Buffer size is 1. Bedrock embeds a window of 3 sentences to find a breakpoint, the place where one chunk ends and the next begins.
- Breakpoint percentile threshold is 95. Bedrock splits only at the 5 % least similar sentence pairs.

Each data source name carries a suffix that marks semantic chunking. As a result, a later chunking change must change the suffix again, or the replacement collides with the old name.

Bedrock offers no overlap setting for semantic chunking, and we add no Lambda that runs after chunking to create overlap, so adjacent chunks can still repeat a sentence. The Consequences section shows how often.

- We considered fixed-size chunking. We did not choose it because its chunks cut across the sections that our documentation is split into.
- We considered hierarchical chunking. We did not choose it because AWS states "Hierarchical chunking is not recommended when using S3 vector bucket as your vector store", and because it splits at fixed token counts, not by meaning.
- We considered semantic chunking plus an overlap Lambda. We did not choose it because it adds a Lambda, a second bucket, IAM and tests, and adding it later replaces the data sources again.

## Consequences

- The chunking strategy does not touch the rest of the index. The vector index and the Knowledge Base stay as they are, and the Where it lives table lists the index settings.
- Deleting a data source deletes its vectors but not the S3 vector bucket. In production, a replacement of a data source keeps the replaced data source and its vectors in the index. After such a deploy we delete each replaced data source by hand.
- Semantic chunking calls a model to find breakpoints, which adds cost. When we first ingest the whole configured corpus, the embedding calls cost about 10 USD (an estimate) `[VERIFY: needs the bill after the first full ingestion]`.
- Adjacent chunks of one document can repeat text. We checked this on the index of our development deployment and found the same sentences and headings in neighbouring chunks of the same page. The table below holds the measurements `[VERIFY: dev measurements that no file in the repo records]`.
- We revisit this decision if retrieval quality shows that repeated text between chunks hurts answers, because that would make an overlap Lambda worth its cost.

| Measurement | Value |
| --- | --- |
| Pages checked | 14 pages, stored as 31 vectors |
| Same-page chunk pairs that share a 60-character run | 8 of 33 |
| Page 98004 "Auth token lifetimes", 2 chunks | both hold "Refresh tokens live for 30 days and rotate on every use." and the heading "Token types" |
| Page 98004, 2 other chunks | both hold the title and owner row |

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
