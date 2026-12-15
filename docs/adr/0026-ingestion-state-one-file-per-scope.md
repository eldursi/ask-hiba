# ADR-0026 - Ingestion keeps the state of each project or space in 1 file

- **Status:** accepted
- **Date:** 2026-12-03
- **Decision:** Ingestion keeps everything it remembers about 1 GitLab project or 1 Confluence space in 1 JSON state file in S3, and every write to that file and to the corpus is conditional on an ETag.
- **Decided by:** owner

## Context

Ingestion copies GitLab and Confluence pages into the corpus bucket and asks the Knowledge Base to index them. Four terms carry the rest of this page. A **scope** is 1 GitLab project or 1 Confluence space. The **state file** is the 1 JSON object per scope in S3 that holds everything the sync remembers about that scope. The **lease** is the owner mark inside the state file. A **version identity** names 1 real version of 1 document.

An import must know what it wrote last time, so that it writes only changed content, deletes removed documents and survives a crash. It must also stop 2 concurrent calls from writing the same scope. The Lambdas run in parallel and can stop at any point, so a call can die between writing the body of a document and writing its metadata file. The Knowledge Base then sees a body with no metadata file, or a new body with a stale metadata file.

A design that needs a second store costs an extra source of truth to keep in step. A design that blocks indexing after every crash stops search from seeing new content while a source is down. The design below keeps 1 object per scope, fenced by 1 ETag chain, and lets indexing continue after a crash.

The write order relies on how the Bedrock Knowledge Base treats a half-written pair. A check on the dev Knowledge Base ran 7 cases with 1 ingestion job each. All 5 premises held:

| Premise | Result |
|---|---|
| P1: a metadata-only change applies `deprecated=true` without re-embedding, and `$ne: true` then hides the vector | Holds (cases C4 and C7). |
| P2: a body without a metadata file, a body with a stale metadata file and an orphan metadata file never fail a job | Holds. Every job was `COMPLETE` with 0 failed documents. |
| P3: the Knowledge Base never serves content that its own metadata file marks deprecated | Holds. A new body with an old `deprecated: true` file is indexed and hidden. A body with no file is indexed as live. |
| P4: `$ne: true` returns a vector that has no `deprecated` key | Yes. Its attributes hold no title or URL, so the passage code uses the S3 location. |
| P5: identical bytes rewritten cost a re-embedding | No. The Knowledge Base skips unchanged content: 0 re-embeddings in 2 runs. The adopt rule below is a saving, not a must. Caveat: the test used a 98-byte body. |

One limit stays open. Bedrock sets a per-file quota called "Ingestion job file size with text content" at 50, and it is not adjustable. The API gives no unit; the unit is [VERIFY].

## Decision

We keep everything we remember about a scope in 1 state file, and every write to that file and to the corpus is conditional.

### State

1. Each scope has 1 state file in the corpus bucket, under a key that lies outside every indexed prefix. The file is written with stable JSON, so its bytes change only when its content changes. It has no format version number: a strict parser fails closed on any other shape.
2. The file holds the change cursor and the lease. For each document it holds the version identity, plus the SHA-256 and ETag of the body and of the metadata file. It also holds the held-back records, the failure counts, the saved listing of a paused call, the in-flight keys of the current batch and the keys to refetch.
3. Keys in the file are relative to the scope prefix. A state file can never name a key outside its scope.
4. The importer logs the size of the file on every call. No size limit applies until we measure the size.

### Writes

1. Every state write is conditional on the ETag of the previous write, and the first write is conditional on the object not existing. A refused write ends the call with `ScopeOwned`.
2. Every corpus write is conditional. A known stored ETag is the condition for a replacement, and a new object is conditional on not existing. For an in-flight or refetch key, the importer first reads the object's headers and then writes conditionally.
3. After a refusal (HTTP 412), the importer reads the object's ETag. If it equals the MD5 of the bytes the importer meant to write, the importer adopts the object and writes nothing. Otherwise it throws a corpus-write-refused error. The bucket uses SSE-S3 and single-part writes, so the ETag is the MD5 of the bytes. Tests pin both facts.
4. A call takes the lease lazily, in its first state write. An unchanged scope costs 1 state read and 0 writes. Every normal exit clears the lease in its last state write. The lease expires at the call start plus the remaining Lambda time plus 60 seconds.
5. The write order inside 1 document makes a half-written pair safe to index:
   - a new version that is deprecated: metadata file first, then body
   - removal: body first, then metadata file
   - anything else: body first, then metadata file
6. A batch has up to 25 documents. The state file lists the batch's keys as in-flight before the first corpus write of those keys. A state file therefore exists before any corpus object of its scope.
7. After a crash, the next call moves the in-flight keys to the refetch list, empties the in-flight list and logs a recovery event. It deletes nothing and does not block indexing. The next read of a refetch key skips the write gate: the importer reads the headers of each object and adopts it when the ETag equals the MD5 of the new bytes. Otherwise it writes conditionally.
8. Recovery is by refetch from the source. No bytes are staged outside the corpus.
9. During the removals of a call, the state keeps the stored entries of the keys that are not yet removed and saves no fetching stage. A call that stops there lists again and removes the rest.
10. A refetch key whose new read is held back, with nothing stored, has its leftover objects deleted (`HEAD` each object, body first) and leaves the refetch list. A withdrawn refetch key stays in the refetch list until its next write.

### Version identity, inventory and delta

1. Every record of a document, a held-back document or a failure has a real version identity. It is never empty or unknown.
2. GitLab uses the blob id as the identity. Confluence uses the version, then 0 or 1 for the deprecated label, then the first 8 hex characters of the SHA-256 of the title, joined by colons. The parent id is not part of it.
3. A GitLab path that a compare names has no blob id before its read. If that read fails, the record gets the head commit as its identity, with a `commit:` prefix. This value never equals a listed blob id. A path that a compare names is always read.
4. A listing is either a complete **inventory** (a tree walk, a full Confluence listing) or a **delta** (a GitLab compare). Only an inventory drops a record because nobody listed the key. After a delta, a record goes only on an explicit removal or a successful read.

### Failures and held-back documents

1. A document that fails to read in 3 import runs in a row is held back. The count rises once per document per import run. A success resets it. A failed listing neither counts nor resets.
2. The import counts as complete and the scope is marked partial. The held-back alarm and email stay.
3. The importer retries every document held back for repeated read failures once on every scheduled import. A success releases it. A failure keeps it held back, with no new alarm.
4. A document held back because it is not UTF-8, or because its metadata is malformed or over budget, is not read again while the listed version identity equals the record's.
5. The importer sets no size cap on a document body. The Bedrock per-file quota applies (50, unit [VERIFY]).

### Removal

1. A removed project or space is deleted by S3 prefix: list, then delete in batches of 1,000 keys. The state file is deleted last, conditional on its ETag.
2. Cleanup takes the lease of a removed scope with a conditional state write before it deletes anything. The lease names the cleanup after the import owner, so a later cleanup call of the same import recognises it and resumes.
3. A scope whose state file holds a live lease of anyone else is deferred, not cleaned. A late importer call for a scope under the cleanup's lease fails with `ScopeOwned`.
4. `ImportSource` runs cleanup only after a clean Map, meaning no child answered that the scope is unsafe. It loops while cleanup answers that more work remains.
5. When cleanup ends done with a deferred scope, the run takes the failure path with a cleanup-deferred error. It sends no index request. The next scheduled import tries again.
6. The allowlist parser rejects a path that is a `/`-prefix of another path. Cleanup refuses a removed scope that overlaps a configured one.

### Not part of the design

- There is no checkpoint claim, no repair of a torn claim, no count of unrepaired claims and no unrepaired-claims error. A possible half-written pair does not block indexing.
- The 2 sample generators do not exist. The sample files are plain fixtures.
- "Reset 1 scope" is a manual runbook procedure, with no script. It pauses, drains, deletes the scope's prefix and its state file, and resumes.
- The step-time synth rule stays until we measure the step time.

### Options not chosen

We considered the research designs that use only native AWS parts for state, and we did not choose them.

- **1 DynamoDB item per document (research design C).** DynamoDB would hold the version, hashes and status of each document. This adds a second source of truth: an S3 object that someone deletes by hand or restores stays "written" in the item, and only an S3 listing finds it. Removal must clean 2 stores, and the pending mark is the in-flight list in another place. The item also cannot fence a late S3 write. Sparse items for counters would work, but they split the state in 2 places.
- **The bucket is the only state (research designs A and Y).** The stored objects would be the state, compared by ETag. This needs 1 `HEAD` per document on a full walk, and Confluence would have to rebuild each metadata file from listings that may lack fields. It keeps a dirty flag that blocks indexing after a crash, and it needs 3 live behaviours proven first.
- **Option X: staged batch.** We would stage the new bytes outside the corpus and finish a pending batch after a crash. This costs 1 extra write per changed object and a lifecycle rule. We did not choose it, because the dev check shows that a half-written pair is safe to index.
- **Option Z: refetch with indexing blocked until it succeeds.** A crash while the source is down would block indexing. We did not choose it, because the pair is safe to index, so indexing goes on.

Our choice keeps the state of a scope in 1 object, fenced by 1 ETag chain. S3 and its conditional writes are native AWS parts. No new service or dependency is added.

## Consequences

The state file and the corpus objects of a scope are the only state. No second store needs cleaning on removal. The design uses S3 conditional writes only, with no new service or dependency.

Indexing never waits for recovery. After a crash the next call refetches from the source, and a half-written pair is safe to index. Recovery is by refetch, with no staged copy, so a crashed batch of up to 25 documents is read from the source again.

A refused state write ends a call with `ScopeOwned`, so concurrent calls are fenced. Cleanup of a scope with a live lease of anyone else is deferred.

2 limits remain. The state file has no size limit yet, and the importer logs its size so we can measure it. The ETag rule also depends on the bucket settings: the bucket must keep SSE-S3 and single-part writes, and tests pin both.

The language of ingestion is set in [ADR-0025](0025-ingestion-runs-on-nodejs.md) and the workflows in [ADR-0022](0022-queue-driven-ingestion-after-each-source-export.md).

We revisit this decision if the state file size grows large enough to matter, or if the Knowledge Base starts to fail or to serve content from a half-written pair.

### Where it lives

| What | Where |
| --- | --- |
| State file key | `ingestion-state/<source>/<URL-encoded scope>.json` in the corpus bucket |
| State size log field | `stateBytes` |
| Conditional state write | `If-Match` on the previous ETag; `If-None-Match: *` for the first write |
| Conditional corpus write | `If-Match` for a known stored ETag; `If-None-Match: *` for a new object; `HEAD` first for an in-flight or refetch key |
| Error for a refused state write, or a late call under a cleanup lease | `ScopeOwned` |
| Error for a refusal whose ETag differs from the MD5 | `CorpusWriteRefused` |
| Lease expiry field | `expiresAt` |
| Batch and recovery fields, recovery log event | `inFlight`, `refetch`, `RAG_INGEST_RECOVERED` |
| State record lists | `docs`, `heldBack`, `failures` |
| Confluence version identity | `<version>:<0 or 1 for the deprecated label>:<first 8 hex of SHA-256 of the title>` |
| GitLab identity after a failed read | `commit:<head sha>` |
| Held-back reasons | `unread-3-runs`, `not-utf8`, `metadata-malformed`, `metadata-over-budget` |
| Cleanup lease invocation | `cleanup:<import owner>` |
| Cleanup workflow and its answers | `ImportSource`; child answer `unsafe`; cleanup answers `more` and `done` |
| Cleanup errors | `CleanupDeferred` (deferred scope), `CleanupUnsafe` (overlap with a configured scope) |
| Not in the design | `UnrepairedClaims`, the `unrepaired` count |
| Runbook procedure | "Reset 1 scope" |
| Step-time synth rule | D-267 |
| Bedrock per-file quota | "Ingestion job file size with text content", quota code `L-3EF72321` |
