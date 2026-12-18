# ADR-0021: Both Knowledge Base data sources use semantic chunking

- **Status:** accepted
- **Date:** 2026-11-19
- **Decision:** Both Knowledge Base data sources use semantic chunking.
- **Decided by:** Hiba Eldursi

## Context

In order to answer from the imported pages, we use an Amazon Bedrock Knowledge Base. Chunking is the step where the Knowledge Base splits each document into chunks and embeds each chunk as one vector. Our Knowledge Base has 2 data sources, each the part that reads one S3 prefix: `gitlab/` and `confluence/`.

Bedrock offers several chunking strategies, and one of them is fixed-size chunking, which splits at a fixed count of 512 tokens with 20 % overlap. Because it counts tokens and ignores meaning, a split can fall in the middle of a thought. Our documentation, however, is already divided into sections by meaning, so chunks that follow those sections keep the evidence for each answer together.

The choice also has to be right before the first deploy, because chunking cannot change in place. In CloudFormation, changing the chunking configuration requires a replacement of the data source, and the fixed Knowledge Base name then fails with an HTTP 409 conflict if the replacement keeps the old data source name. Every later change to chunking therefore replaces both data sources.

## Decision

We use semantic chunking on both data sources, with 3 settings:

- Maximum tokens is 512. The ceiling stays at the fixed-size value, so the size of the prompt, the text we send to the model with each question, stays comparable.
- Buffer size is 1. Bedrock embeds a window of 3 sentences to find a breakpoint, the place where one chunk ends and the next begins.
- Breakpoint percentile threshold is 95. Bedrock splits only at the 5 % least similar sentence pairs.

Each data source name carries a suffix that marks semantic chunking. As a result, a later chunking change must change the suffix again, or the replacement collides with the old name.

There is no overlap setting and no Lambda after chunking. Adjacent chunks can still repeat a sentence, as the dev check in Consequences found.

- We considered fixed-size chunking. We did not choose it because its chunks cut across the sections that our documentation is split into.
- We considered hierarchical chunking. We did not choose it because AWS states "Hierarchical chunking is not recommended when using S3 vector bucket as your vector store", and because it splits at fixed token counts, not by meaning.
- We considered semantic chunking plus an overlap Lambda. We did not choose it because it adds a Lambda that creates the overlap, a second S3 bucket, whose purpose the repository does not record, the IAM permissions for both, and tests, and adding it later replaces the data sources again.

## Consequences

- The chunking strategy does not touch the rest of the index. The vector index and the Knowledge Base stay as they are, and the Where it lives table lists the index settings.
- Deleting a data source deletes its vectors but not the S3 vector bucket (ADR-0016 describes it). In production, a replacement of a data source keeps the replaced data source and its vectors in the index. After such a deploy we delete each replaced data source by hand.
- Semantic chunking calls a model to find breakpoints, which adds cost. A first full ingestion of the estimated corpus costs about 10 USD in embeddings, an estimate that we have not compared with the bill of a first full ingestion.
- Adjacent chunks of one document can repeat text. We checked this on the index of our development deployment and found the same sentences and headings in neighbouring chunks of the same page. The table below holds the measurements from that check, and no other file in the repository records them.

| Measurement | Value |
| --- | --- |
| Pages checked | 14 pages, stored as 31 vectors |
| Same-page chunk pairs that share a 60-character run | 8 of 33 |
| Page 98004 "Auth token lifetimes", 2 chunks | both hold "Refresh tokens live for 30 days and rotate on every use." and the heading "Token types" |
| Page 98004, 2 other chunks | both hold the title and owner row |

- We revisit this decision if retrieval quality shows that repeated text between chunks hurts answers, because that would make an overlap Lambda worth its cost.

## Where it lives

| What | Where |
| --- | --- |
| Chunking settings | `infra/constructs/s3-vectors-kb-construct.ts`: `SEMANTIC`, `maxTokens: 512`, `bufferSize: 1`, `breakpointPercentileThreshold: 95` |
| Data source prefixes | `gitlab/`, `confluence/` |
| Fixed-size strategy | `FIXED_SIZE` |
| Data source names and suffix | `rag-s3v-kb-s3-gitlab-sem`, `rag-s3v-kb-s3-confluence-sem`; suffix `-sem` |
| Test that pins the strategy, the 3 values and the names | `tests/architecture/stack-ownership.architecture.test.ts` ("IngestionStack has one single-prefix data source per indexed prefix") |
| A replacement under the same fixed Knowledge Base name fails with a 409 | `AGENTS.md`, "Cannot change in place" |
| Deletion behaviour | `dataDeletionPolicy: DELETE`; production `UpdateReplacePolicy: Retain`; manual cleanup with `DeleteDataSource` |
| Vector index settings (unchanged by chunking) | `EMBEDDING_DIMENSIONS`, cosine, float32, 5 `nonFilterableMetadataKeys` |
| Index check | `ListVectors` on the dev index |
| CloudFormation property | `ChunkingConfiguration`, "Update requires: Replacement" |
