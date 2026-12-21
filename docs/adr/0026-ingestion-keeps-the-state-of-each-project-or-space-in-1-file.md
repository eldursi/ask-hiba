# ADR-0026: Ingestion keeps the state of each project or space in 1 file

- **Status:** accepted
- **Date:** 2026-12-03
- **Decision:** Ingestion keeps everything it remembers about a project or space in 1 state file in S3.
- **Decided by:** Hiba Eldursi

## Context

In order to answer from the configured pages, ingestion copies the GitLab and Confluence pages into the Corpus bucket, the S3 bucket that holds the imported documents, and asks the Bedrock Knowledge Base, which builds the vector index, to index them. An import must know what it wrote last time, so that it writes only changed content, deletes removed documents and survives a crash. In order to remember this, ingestion keeps a state file, 1 JSON object in S3 for each project or space. The state file holds the Owner mark, the field that names the call that may write that project or space. An import must also stop 2 concurrent calls from writing the same project or space.

The importer Lambdas, the Lambda functions that each import one source, run in parallel and can stop at any point. Each document is stored as 2 S3 objects: the body with the page text, and a metadata file next to it that holds its attributes. A call can die between writing the body and writing the metadata file, so the Knowledge Base then sees a body with no metadata file, or a new body with a stale metadata file. A design that keeps state in a second store costs an extra source of truth to keep in line with the bucket. A design that blocks indexing after every crash stops search from seeing new content while a source is down.

The write order relies on how the Knowledge Base treats a half-written pair. A check on the dev Knowledge Base ran 7 cases with 1 ingestion job (a Knowledge Base indexing run) each. A body without a metadata file, a body with a stale metadata file and an orphan metadata file never failed a job, and the Knowledge Base never served content that its own metadata file marked deprecated. A half-written pair is therefore safe to index.

## Decision

We keep everything we remember about a project or space in 1 state file, and every write to that file and to the corpus is conditional.

- The state file holds the change cursor, the Owner mark, what was stored for each document, the held-back and failure records, and the keys of the batch that is writing now. The state file lies outside every indexed prefix. The change cursor marks where the last import stopped: for GitLab the HEAD SHA of the default branch, for Confluence the space id.
- Every state write is conditional on the ETag of the previous write, and a refused write ends the call. The ETag is the identifier S3 gives each stored version of an object.
- A state write that fails with `AccessDenied` or `NoSuchBucket` keeps that error name. Other refusals and lost write answers become `ScopeOwned`; every failure ends the call without further writes.
- Every corpus write is conditional too, and the write order inside a document makes a half-written pair safe to index.
- After a crash, the next call fetches the unfinished keys from the source again. It deletes nothing and does not block indexing. No bytes are staged outside the corpus.
- Cleanup of a removed project or space takes the Owner mark before it deletes anything, and deletes the state file last.

We considered designs that use only native AWS parts for state:

- We considered 1 DynamoDB item per document. We did not choose it because it adds a second source of truth: an object that someone deletes or restores by hand in S3 stays "written" in the item, and only an S3 listing finds it. Removal must clean 2 stores, and the item cannot stop a late write to S3 from a call that no longer owns the project or space.
- We considered the bucket as the only state, compared by ETag. We did not choose it because it needs 1 read of the object headers per document on a full listing of the project or space, Confluence would have to rebuild each metadata file from listings that may lack fields, and it keeps a flag that blocks indexing after a crash.
- We considered staging the new bytes outside the corpus and finishing a pending batch after a crash. We did not choose it because it costs 1 extra write per changed object and a lifecycle rule, and the dev check shows that a half-written pair is safe to index.
- We considered fetching again with indexing blocked until it succeeds. We did not choose it because a crash while the source is down would block indexing, and the pair is safe to index, so indexing goes on.

Our choice keeps the state of a project or space in 1 object, where each write depends on the ETag of the previous one. S3 and its conditional writes are native AWS parts, and no new service or dependency is added.

## Consequences

- The state file and the corpus objects of a project or space are the only state. No second store needs cleaning on removal.
- Indexing never waits for recovery. Recovery is by fetching from the source again, with no staged copy, so a crashed batch of documents is read from the source again.
- Concurrent calls cannot overwrite each other: a refused state write ends a call, and cleanup of a project or space that someone else owns is deferred.
- The state file has no size limit yet. The importer logs its size, so we can measure it.
- The ETag rule depends on the bucket settings: the bucket must keep SSE-S3 and single-part writes, so that the ETag is the MD5 of the bytes. Tests pin both.
- We revisit this decision if the state file size grows large enough to matter, or if the Knowledge Base starts to fail or to serve content from a half-written pair.

## Where it lives

To see the format of the state file, the write order, the version identity of each document, the held-back rules and the removal steps, read the [state file section of the Sync reference](../system/sync-reference.md#the-state-file-of-a-scope). To see how to reset the state of a project or space, read the operations procedure [Reset a scope or a source](../operations.md#reset-a-scope-or-a-source).

| What | Where |
| --- | --- |
| State file key | `ingestion-state/<source>/<URL-encoded scope>.json` in the Corpus bucket |
| Conditional writes | `If-Match` on the previous ETag; `If-None-Match: *` for a new object |
| Error for a refused state write | `AccessDenied` and `NoSuchBucket` keep their names; other refusals and lost write answers become `ScopeOwned` |
| Batch and recovery fields | `inFlight`, `refetch` |
| Recovery log event | `RAG_INGEST_RECOVERED` |
| State size log field | `stateBytes` |
| Code term for a project or space | scope |
| Language of ingestion | [ADR-0025](0025-ingestion-runs-on-nodejs.md) |
| Workflows | [ADR-0022](0022-each-source-import-ends-with-a-queued-index-request.md) |
