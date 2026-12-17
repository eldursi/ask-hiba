# ADR-0026 - Ingestion keeps the state of each project or space in 1 file

- **Status:** accepted
- **Date:** 2026-12-03
- **Decision:** Ingestion keeps everything it remembers about 1 GitLab project or 1 Confluence space in 1 JSON state file in S3, and every write to that file and to the corpus is conditional on an ETag.
- **Decided by:** owner

## Context

Ingestion copies GitLab and Confluence pages into the corpus bucket and asks the Knowledge Base to index them. An import must know what it wrote last time, so that it writes only changed content, deletes removed documents and survives a crash. It must also stop 2 concurrent calls from writing the same project or space.

The importer Lambdas run in parallel and can stop at any point, so a call can die between writing the body of a document and writing its metadata file. The Knowledge Base then sees a body with no metadata file, or a new body with a stale metadata file. A design that keeps state in a second store costs an extra source of truth to keep in step with the bucket. A design that blocks indexing after every crash stops search from seeing new content while a source is down.

The write order relies on how the Knowledge Base treats a half-written pair. A check on the dev Knowledge Base ran 7 cases with 1 ingestion job each. A body without a metadata file, a body with a stale metadata file and an orphan metadata file never failed a job, and the Knowledge Base never served content that its own metadata file marked deprecated. A half-written pair is therefore safe to index.

## Decision

We keep everything we remember about a project or space in 1 state file, and every write to that file and to the corpus is conditional. 3 terms carry the rule. The state file is the 1 JSON object per project or space in S3. The Owner mark is the field inside the state file that names the call that may write that project or space. An ETag is the identifier S3 gives each stored version of an object.

- The state file holds the change cursor, the Owner mark, what was stored for each document, the held-back and failure records, and the keys of the batch that is writing now. It lies outside every indexed prefix.
- Every state write is conditional on the ETag of the previous write, and a refused write ends the call.
- Every corpus write is conditional too, and the write order inside 1 document makes a half-written pair safe to index.
- After a crash, the next call fetches the unfinished keys from the source again. It deletes nothing and does not block indexing. No bytes are staged outside the corpus.
- Cleanup of a removed project or space takes the Owner mark before it deletes anything, and deletes the state file last.

We considered designs that use only native AWS parts for state:

- We considered 1 DynamoDB item per document. We did not choose it because it adds a second source of truth: an object that someone deletes or restores by hand in S3 stays "written" in the item, and only an S3 listing finds it. Removal must clean 2 stores, and the item cannot fence a late S3 write.
- We considered the bucket as the only state, compared by ETag. We did not choose it because it needs 1 read of the object headers per document on a full walk, Confluence would have to rebuild each metadata file from listings that may lack fields, and it keeps a flag that blocks indexing after a crash.
- We considered staging the new bytes outside the corpus and finishing a pending batch after a crash. We did not choose it because it costs 1 extra write per changed object and a lifecycle rule, and the dev check shows that a half-written pair is safe to index.
- We considered fetching again with indexing blocked until it succeeds. We did not choose it because a crash while the source is down would block indexing, and the pair is safe to index, so indexing goes on.

Our choice keeps the state of a project or space in 1 object, fenced by 1 ETag chain. S3 and its conditional writes are native AWS parts, and no new service or dependency is added.

## Consequences

- The state file and the corpus objects of a project or space are the only state. No second store needs cleaning on removal.
- Indexing never waits for recovery. Recovery is by fetching from the source again, with no staged copy, so a crashed batch of documents is read from the source again.
- Concurrent calls are fenced: a refused state write ends a call, and cleanup of a project or space that someone else owns is deferred.
- The state file has no size limit yet. The importer logs its size so we can measure it.
- The ETag rule depends on the bucket settings: the bucket must keep SSE-S3 and single-part writes, so that the ETag is the MD5 of the bytes. Tests pin both.
- We revisit this decision if the state file size grows large enough to matter, or if the Knowledge Base starts to fail or to serve content from a half-written pair.

## Where it lives

The state file format, the write order, the version identity of each document, the held-back rules and the removal steps are described on the [architecture page](../system/architecture.md). The language of ingestion is set in [ADR-0025](0025-ingestion-runs-on-nodejs.md) and the workflows in [ADR-0022](0022-queue-driven-ingestion-after-each-source-import.md).

| What | Where |
| --- | --- |
| State file key | `ingestion-state/<source>/<URL-encoded scope>.json` in the corpus bucket |
| Conditional writes | `If-Match` on the previous ETag; `If-None-Match: *` for a new object |
| Error for a refused state write | `ScopeOwned` |
| Batch and recovery fields, recovery log event | `inFlight`, `refetch`, `RAG_INGEST_RECOVERED` |
| State size log field | `stateBytes` |
| Code term for a project or space | scope |

## Related pages

- [ADR index](index.md): every ADR by theme, and the entry point to the decisions.
- [The state file of a scope](../system/architecture.md#the-state-file-of-a-scope): the fields of the state file.
- [Reset 1 scope](../operations.md#reset-1-scope): the procedure that works on 1 state file.
