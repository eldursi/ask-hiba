# Sync design

This page explains how we keep the index in step with the sources. A sync is 1 run that copies the changed documents of 1 source into the Corpus bucket and then indexes them in the Knowledge Base. The page is the only full description of the sync design: other pages link here for the mechanics of the machines, the source lock, the state file and the limits. It describes the repository, not an AWS account, and each section ends with a table of the exact names.

The page has 4 parts:

1. [The ingestion path, end to end](#the-ingestion-path-end-to-end): the 6 steps from the schedule to the last complete sync, with the source lock and its recovery.
2. [The state file of a scope](#the-state-file-of-a-scope): how 1 file per project or space lets the importer resume, survive a crash and keep 2 calls from writing the same scope.
3. [Limits and trade-offs](#limits-and-trade-offs): the rate, concurrency, allowlist, quota and event-history limits of the sync.
4. [Limits on the sync path at company size](#limits-on-the-sync-path-at-company-size): how the settings meet a company-sized corpus.

The [architecture reference](architecture.md) gives the rest of the design: the shape of the code, the RAG pipeline stage by stage and the question path.

## The ingestion path, end to end

This section follows 1 sync from the schedule to the last complete sync, in 6 steps. [Diagrams](diagrams.md#6-sync-machines-state-by-state) draws every state, and [failure modes](failure-modes.md) holds the failure cases and the next-import times.

4 terms carry the story:

- ImportSource is the Step Functions machine that copies 1 source's changed documents into S3. It has 15 states, and the child it starts for each project or space has 5.
- IndexSource is the machine that indexes 1 source in the Knowledge Base and records its last complete sync. It has 10 states.
- The source lock is 1 DynamoDB item per source in SystemStateTable. It names its owner, an import run or an index run, and only the owner writes the source's documents or indexes them.
- An index request is the SQS message that ImportSource sends after a usable import. It has 5 keys.

The 2 machines have fixed console names, `RagIngestionStack-import-source` and `RagIngestionStack-index-source`. The sync parts exist only when at least 1 GitLab project or Confluence space is configured.

| What | Exact name |
|---|---|
| Machines | construct ids `ImportSource` and `IndexSource`, each with a child state machine `Machine` ([D-266](../decision-log.md#d-266)); `infra/constructs/import-machine.ts`, `import-batch-steps.ts`, `index-machine.ts` |
| Source lock | `lock#<source>`; owner `import#<execution name>` or `index#<run name>`; shape in `contracts/source-record.contract.json` |
| Index request keys | `source`, `importId`, `snapshotCapturedAt`, `importComplete`, `partial` (`indexRequest` in `contracts/sync-protocol.contract.json`) |
| Configured sources | context `gitlabProjects`, `confluenceSpaces` (`infra/ingestion-stack.ts`) |
| Design | [ADR-0022](../adr/0022-each-source-import-ends-with-a-queued-index-request.md), [D-265](../decision-log.md#d-265) |

### Step 1: the schedule starts 1 import per source

Each source has its own EventBridge Scheduler schedule, which starts 1 ImportSource execution at 03:00 and 12:00 UTC with the source name as input. The schedules stay disabled until their context setting is `true`. A schedule that cannot start the machine retries 2 times within 1 hour, then puts the event on a dead-letter queue. Each source runs in its own execution, with no step that waits for the other source, so a GitLab failure does not stop Confluence.

| What | Exact name |
|---|---|
| Input | `{"source":"<name>"}` |
| Hours | `SYNC_SCHEDULE_HOURS_UTC` (`infra/constructs/sync-timing.ts`), [D-137](../decision-log.md#d-137) |
| Switch | context `syncSchedulesEnabled` |
| Dead-letter queue | `ScheduleDlq` |

### Step 2: ImportSource takes the source lock and imports each project or space

1. `SelectSource` picks the source's configuration, which is fixed at synth time. An unknown source fails here.
2. `AcquireImport` calls the acceptance Lambda. It takes the source lock for this execution, with an expiry 45,000 s after the execution start. When another run holds the lock, the execution ends at `Skipped`, with no email. A previous execution that is still running also causes a skip. Recovery of a lock whose holder ended is in step 6.
3. `ImportProjectsOrSpaces` is a Distributed Map, a Step Functions state that runs 1 child execution per item. It starts 1 Standard child execution per project or space. A per-source concurrency setting caps how many children run at once.
4. Each child calls the importer Lambda until it gets a final result. The importer returns 1 of 4 results:
   - `more`: the call stopped at its time margin, so the child calls again;
   - `retry` with a wait in seconds: the source asked for a pause, so the child waits, then calls again;
   - `complete` with `partial`: the project or space is done, and `partial` is true when a document is held back;
   - `failed` with `ListingUnavailable` (the listing failed) or `DocumentReadFailed` (a listed document was unread).

   Any other result, or an importer error, ends the child as `unsafe`, because the call can still be writing. A child never fails. Only a Lambda throttle is retried (6 times, 30 s doubling, at most 300 s), because a refused call never ran.
5. `ImportSafe?` checks the results first. Any child that returned `unsafe` sends the run to the failure path, and cleanup does not run. [Failure modes](failure-modes-document-path.md#how-1-source-run-ends) says how each run ends.
6. `CleanupRemovedContent` calls the source's cleanup Lambda. It lists the source's state folder, finds the scopes that left the allowlist, and deletes each scope's documents by prefix and then its state file, under an owner mark. It returns `done` or `more`, plus the number of removed scopes that it deferred because another call holds a live owner mark on them. The machine calls it again while it returns `more`. A `done` with a deferred scope takes the failure path with the error `CleanupDeferred`: removed content can still be in the corpus, so no index request goes out, and the next scheduled import cleans the scope.
7. `ImportResult?` routes on the results. A usable import goes to `SendIndexRequest`, which puts 1 index request on the queue, and `RequestSent` ends the execution. The source lock stays held for IndexSource.

The index request sets 2 flags. `importComplete` is true when every child returned `complete` or `ListingUnavailable`, and 1 `DocumentReadFailed` child makes it false. `partial` is true when any child was `complete` with `partial: true`, or any child was `ListingUnavailable`. The request goes out even when nothing changed, so the next run repairs a failed indexing job. The importers never start a job: IndexSource does.

An import is unsafe in 4 cases: a child answered `unsafe`, cleanup ended with deferred scopes, a Map Run failed, or cleanup returned an error. An unsafe import marks the lock as draining, waits 960 s (the drain), releases the lock, sends 1 email and ends in `ImportFailed`. Any other failure releases at once. If the draining mark itself fails, the execution does not drain or release: it sends an email and keeps the lock until the expiry plus the drain.

| What | Exact name |
|---|---|
| Acceptance Lambda | action `acquireImport`; `acquireImport` in `ingestion/aws/source-lock.ts`; skipped states `RUNNING`, `PENDING_REDRIVE` |
| Concurrency | `sourceImport.<source>.concurrency` |
| Child states | `ImportBatch`, `ImportComplete?`, `WaitForRetryAfter` (`retryAfterSeconds`), `ReturnImportResult`, `ReturnUnsafeWrites` |
| Throttle retry | `Lambda.TooManyRequestsException` |
| Cleanup | `ingestion/core/cleanup-by-prefix.ts`; result field `deferred` |
| Failure states | `MarkDraining`, `DrainBeforeRelease`, `Release`, `NotifyFailure`, `ImportFailed` |

### Step 3: how a project or space resumes after a stop

1 importer call has 900 s, and a large project or space needs many calls. The rules below let each call continue where the last one stopped. [The state file of a scope](#the-state-file-of-a-scope) gives the full rules of the state file.

1. Each project or space has 1 state file in S3, and every write to it is conditional on the ETag of the previous write.
2. The call first checks the event and the source lock: the owner, the expiry and the draining flag. It checks the lock again before every batch, and a call that lost the lock writes nothing more.
3. The call reads the state file. If nothing is left to do (for GitLab, the head equals the stored cursor), it returns `complete` with 0 writes. A live owner mark of another call refuses the new call, and the child ends `unsafe`.
4. A call with in-flight keys, or with documents to fetch or remove, takes the owner mark in the state file before it writes them. A call that only saves a listing or moves the cursor writes the state file once, with no owner mark, on the same ETag condition. The owner mark write also moves the keys that an earlier dead call left in flight into a refetch list, and logs a recovery event. It deletes nothing.
5. The call lists the changes, or resumes the listing that a paused call saved in the state file. It plans with pure rules, removes the gone documents, then fetches and writes the rest in batches of 25 documents. Before each batch the state file names the batch's keys as in flight, and after the batch it records the new versions, SHA-256 values and ETags. As a result, a stop loses at most 25 documents of work.
6. It stops between documents when less than 120 s of the call is left, saves the listing, clears the owner mark and returns `more`.
7. The cursor moves only when no document of the scope is unread or pending. At the end of every normal call the owner mark is cleared.

A call that times out or crashes does not resume inside the same run. The child ends `unsafe`, so the whole source run fails. The next run's call finds the expired owner mark, treats the in-flight keys as keys to refetch, and continues from the last saved state.

| What | Exact name |
|---|---|
| Worker | `ingestion/core/scope-worker.ts`; `scope-run.ts` `runScope`; planner `ingestion/core/plan.ts` |
| Lost lock, owned scope | `LockLost`, `ScopeOwned` |
| Batch and margin | `BATCH_SIZE` (25), `TIME_MARGIN_MS` (120 s), both in `contracts/runtime-constants.ts` |
| Recovery | `inFlight`, `refetch`, `RAG_INGEST_RECOVERED` |

### Step 4: the queue hands the request to IndexSource

The index request goes to 1 shared SQS Standard queue (visibility 180 s). A consumer Lambda reads it with batch 1 and starts 1 IndexSource run named after the source and the import id, or a hash when the name is over 80 characters. A duplicate message with the same input starts nothing new, while the same name with another input fails the message. After 5 failed receives the message goes to the queue's dead-letter queue. SQS delivery within 30 minutes is not guaranteed, so a late request can fail, and then the next schedule imports again.

| What | Exact name |
|---|---|
| Consumer | `ingestion/handlers/index-consumer.ts`; run name `<source>-<importId>` |
| Dead-letter queue | `IndexSourceDlq` |

### Step 5: IndexSource indexes the source and commits the last complete sync

1. `AcceptIndexRequest` (the acceptance Lambda) is the only trust boundary of the index run, and it checks the request. It moves the source lock from the import owner to this run, with an expiry 86,400 s after the run start. An expired import lock that nobody reclaimed can still hand over. The move fails when another owner holds the lock, or when no lock exists, and a rejected request never takes a free or expired lock from another owner.
2. `StartIngestionJob` starts 1 Knowledge Base ingestion job for the source's data source. Its client token is the SHA-256 of the run name, so a retry cannot start a second paid job while the first runs. The same token did start a new job after the first one completed, so the token is not a way to find an earlier job. A refusal that proves no job started (a conflict, a quota refusal or a throttle) is retried 3 times, 300 s apart. A busy Knowledge Base refuses a second job with a conflict (HTTP 409). Any other error goes to `FinaliseResult`, and an uncertain start is not repeated: the next schedule inspects Bedrock.
3. `RecordIndexJob` writes the job id to the source lock, only while this run owns it. Any error except a throttle on that write sends an email and keeps the lock.
4. `WaitJob` and `GetJob` poll the job every 60 s. A transient read error (a timeout, a server error or a throttle) waits for the next poll. There is no poll limit; the 24-hour timeout is the bound.
5. `FinaliseResult` decides the result when the job ends:
   - A clean job after a complete import commits. 1 DynamoDB transaction writes the source item (the last complete sync, with the `partial` flag) and deletes the lock. Then it publishes the freshness metric, on a best-effort basis. A failed publish logs a line, returns success with the metric marked unpublished, and changes nothing else: it cannot start a job, reverse the commit or restore the lock.
   - When a newer import is already recorded, the run releases the lock (`superseded`).
   - A clean job after an incomplete import releases the lock (`importIncomplete`), and the last complete sync does not move.
   - Other outcomes release or keep the lock and send an email ([failure modes](failure-modes-document-path.md#how-1-source-run-ends)). A rejected request never releases another owner's lock.
6. `Done` ends a successful run: `indexed`, `superseded` or `importIncomplete`. Every other ending sends 1 email, "RAG sync: index failed", and ends in the Fail state with the error `IndexFailed`.

| What | Exact name |
|---|---|
| Lock move | `takeOver` in `ingestion/aws/source-lock.ts`; `LockLost` |
| Start retries | `ConflictException`, `ServiceQuotaExceededException`, `ThrottlingException`; `INDEX_CAPACITY_RETRY` (`infra/constructs/sync-timing.ts`); `ClientToken` |
| Job id | `indexJobId` |
| Finaliser | `ingestion/handlers/finalise-index.ts`; Lambda id `FinaliseFn` |
| Metric | `LastCompleteSyncUpdated`; on failure `RAG_SYNC_METRIC_FAILED` and `metricPublished: false` |

### Step 6: the source lock and recovery

Without a lock, 2 runs could both import before either started an ingestion job, and they would race on S3 and the state files. Because the importer writes a document and then its metadata file, no job may read a source while it imports. Therefore each source has 1 source lock, and the system has no global lock; Bedrock enforces its own limit of 1 job. `AcquireImport` takes the lock before the first write, and IndexSource takes it over and deletes it at the end, so 1 hold lasts from the start of the import to the index commit or release. The lock code writes the source item and the lock, and so do 3 native states: `MarkDraining`, `Release` and `RecordIndexJob`.

The lock has a fixed expiry that nothing renews. There is no job search, deadline, round cap or busy answer.

- An import lock expires 45,000 s after the execution start: the 12-hour timeout plus 30 minutes for the queue hand-off.
- An index lock expires 86,400 s after the IndexSource start: the 24-hour timeout.

An expired lock does not prove that a Bedrock job stopped, so `AcquireImport` recovers a lock only when its holder execution ended and recovery is safe:

- An index holder. The acceptance Lambda reads its recorded job once. If no job is recorded, or the read answers that the job does not exist, it lists the active jobs of that source's data source once, completely. A running job, or another failed read, skips the run. Otherwise the new run takes the lock at once, and the 24-hour expiry is not needed.
- An import holder. The new run takes the lock only after the expiry plus the 960 s drain, or after the end of its draining.
- The read of an execution's status is eventually consistent. So an execution that does not exist counts as an ended holder only after the lock's expiry.

Recovery is 1 conditional write that names the exact lock it inspected, so a concurrent recovery or hand-off wins the race. No step stops a job or an execution. The owner accepts 1 risk here: after a takeover, Bedrock can show an earlier job, and that job can overlap later import writes. Workers check the owner, the expiry and the draining flag before each write. A lock read cannot fence a later S3 write, so these checks do not depend on Bedrock visibility.

The acceptance Lambda gets 1 extra IAM policy, which allows it to read the status of the 2 machines' executions and nothing more. It is a separate policy, because a statement in the Lambda's default policy would create a CloudFormation dependency cycle.

| What | Exact name |
|---|---|
| Lock code | `ingestion/aws/source-lock.ts` (`acquireImport`, `takeOver`, `commit`, `release`, `safeToRecover`) |
| Expiries | `IMPORT_LOCK`, `INDEX_LOCK` in `infra/constructs/sync-timing.ts` |
| Bedrock reads | `GetIngestionJob`, `ResourceNotFoundException`, `ListIngestionJobs` (`ingestion/aws/inspection.ts`) |
| Execution status | `DescribeExecution`, `ExecutionDoesNotExist` |
| Draining field | `drainUntil` |
| IAM policy | `IndexSourceOwnershipInspection` (`states:DescribeExecution`) |

## The state file of a scope

This section holds the rules of the state file, which lets the importer write only changed content, delete removed documents, survive a crash, and keep 2 calls from writing the same scope. The Lambdas run in parallel and can stop at any point, so a call can die between writing the body of a document and writing its metadata file. The design keeps 1 object per scope, fenced by 1 chain of ETags (the identifier S3 gives each stored version of an object), and lets indexing continue after a crash.

### Why a half-written pair is safe to index

The write order relies on how the Knowledge Base treats a body and a metadata file that do not match. A check on the dev Knowledge Base ran 7 cases with 1 ingestion job each, and all 5 premises held:

| Premise | Result |
|---|---|
| A metadata-only change applies `deprecated=true` without re-embedding, and the `$ne: true` filter then hides the vector | Holds |
| A body without a metadata file, a body with a stale metadata file and an orphan metadata file never fail a job | Holds: every job was `COMPLETE` with 0 failed documents |
| The Knowledge Base never serves content that its own metadata file marks deprecated | Holds: a new body with an old `deprecated: true` file is indexed and hidden, and a body with no file is indexed as live |
| `$ne: true` returns a vector that has no `deprecated` key | Yes: its attributes hold no title or URL, so the passage code uses the S3 location |
| Identical bytes rewritten cost a re-embedding | No: the Knowledge Base skips unchanged content, with 0 re-embeddings in 2 runs, so the adopt rule below is a saving and not a requirement. The test used a 98-byte body |

### What the file holds

1 state file per scope sits in the corpus bucket, under a key outside every indexed prefix. The importer writes it as stable JSON, so its bytes change only when its content changes. It has no format version number: a strict parser rejects any other shape. It holds paths, ids and hashes, never document text.

The file holds the change cursor (for GitLab the default branch and HEAD SHA, for Confluence the space id) and the owner mark, which names the call that may write the scope. For each document it holds the version identity, plus the SHA-256 and ETag of the body and of the metadata file. It also holds the held-back records, the failure counts, the unreadable record, the saved listing of a paused call, the in-flight keys of the current batch and the keys to refetch. Keys in the file are relative to the scope prefix, so a state file can never name a key outside its scope. The importer logs the size of the file on every call, and no size limit applies until we measure the size.

### Writes

1. Every state write is conditional on the ETag of the previous write, and the first write is conditional on the object not existing. A refused write ends the call.
2. Every corpus write is conditional. A known stored ETag is the condition for a replacement, and a new object is conditional on not existing. For an in-flight or refetch key, the importer first reads the object's headers and then writes conditionally.
3. After a refusal (HTTP 412), the importer reads the object's ETag. If it equals the MD5 of the bytes the importer meant to write, the importer adopts the object and writes nothing; otherwise the write fails. The bucket uses SSE-S3 and single-part writes, so the ETag is the MD5 of the bytes, and tests pin both facts.
4. A call takes the owner mark only when it has in-flight keys or documents to fetch or remove, so an unchanged scope costs 1 state read and 0 writes. Every normal exit clears the owner mark in its last state write. The owner mark expires at the call start plus the remaining Lambda time plus 60 seconds.
5. The write order inside 1 document makes a half-written pair safe to index. A new version that is deprecated writes its metadata file first, then the body. A removal deletes the body first, then the metadata file. Anything else writes the body first, then the metadata file.
6. A batch has up to 25 documents. The state file lists the batch's keys as in flight before the first corpus write of those keys, so a state file exists before any corpus object of its scope.
7. After a crash, the next call moves the in-flight keys to the refetch list, empties the in-flight list and logs a recovery event. It deletes nothing and does not block indexing. The next read of a refetch key skips the SHA check: the importer reads the headers of each object and adopts it when the ETag equals the MD5 of the new bytes, and otherwise writes it conditionally. Recovery is by refetch from the source, and no bytes are staged outside the corpus.
8. During the removals of a call, the state keeps the stored entries of the keys that are not yet removed and saves no fetching stage. A call that stops there lists again and removes the rest.
9. A refetch key whose new read is held back, with nothing stored, has its leftover objects deleted (a header read of each object, body first) and leaves the refetch list. A withdrawn refetch key stays in the refetch list until its next write.

### Version identity and listings

Every record of a document, a held-back document or a failure has a real version identity, which names 1 real version of 1 document; it is never empty or unknown. GitLab uses the blob id. Confluence joins 3 parts with colons: the version, 0 or 1 for the deprecated label, and the first 8 hex characters of the SHA-256 of the title; the parent id is not part of it. A GitLab path that a compare names has no blob id before its read, and if that read fails, the record gets the head commit with a `commit:` prefix, which never equals a listed blob id. A path that a compare names is always read.

A listing is either a complete inventory (a tree walk or a full Confluence listing) or a delta (a GitLab compare). Only an inventory drops a record because nobody listed the key. After a delta, a record goes only on an explicit removal or a successful read.

### Failures and held-back documents

A document that fails to read in 3 import runs in a row is held back. The count rises once per document per import run, a success resets it, and a failed listing neither counts nor resets. The import still counts as complete, the scope is marked partial, and the held-back alarm and email stay. The importer retries every document held back for repeated read failures once on every scheduled import: a success releases it, and a failure keeps it held back with no new alarm. A document held back because it is not UTF-8, or because its metadata is malformed or over budget, is not read again while the listed version identity equals the record's. A possible half-written pair does not block indexing.

The importer sets no size cap on a document body. Bedrock has a per-file quota, "Ingestion job file size with text content", set at 50 and not adjustable. The API gives no unit, and the unit is `[VERIFY]`.

### Removal of a scope

1. A removed project or space is deleted by S3 prefix: list, then delete in batches of 1,000 keys. The state file is deleted last, conditional on its ETag.
2. Cleanup takes the owner mark of a removed scope with a conditional state write before it deletes anything. The owner mark names the cleanup after the import owner, so a later cleanup call of the same import recognises it and resumes.
3. A scope whose state file holds a live owner mark of anyone else is deferred, not cleaned. A late importer call for a scope under the cleanup's owner mark fails.
4. ImportSource runs cleanup only after a clean Map, which means that no child answered that its scope is unsafe. It loops while cleanup answers that more work remains.
5. When cleanup ends done with a deferred scope, the run takes the failure path. It sends no index request, and the next scheduled import tries again.
6. The allowlist parser rejects a path that is a `/`-prefix of another path, and cleanup refuses a removed scope that overlaps a configured one.

To reset 1 scope by hand, the owner follows [Reset 1 scope](../operations.md#reset-1-scope), a procedure with no script.

| What | Exact name |
|---|---|
| State file key | `ingestion-state/<source>/<URL-encoded scope>.json`; `stateKey`, strict parser and `serializeState` in `ingestion/core/state.ts`; `stableJson` in `formats.ts`; `StateCorruptError` |
| State store | `ingestion/aws/state-store.ts` |
| Size log field | `stateBytes` |
| Conditional state write | `If-Match` on the previous ETag; `If-None-Match: *` for the first write |
| Conditional corpus write | `If-Match` for a known stored ETag; `If-None-Match: *` for a new object; `HEAD` first for an in-flight or refetch key (`ingestion/aws/corpus-store.ts`) |
| Refused writes | `ScopeOwned` (state write, or a late call under a cleanup owner mark); `CorpusWriteRefused` (ETag differs from the MD5) |
| Owner mark | `ownerMark` with `invocation` and `expiresAt`; cleanup owner mark `cleanup:<import owner>` |
| Batch and recovery | `inFlight`, `refetch`, `RAG_INGEST_RECOVERED` |
| Record lists | `docs`, `heldBack`, `failures`, `unreadable` |
| Confluence identity | `<version>:<0 or 1>:<first 8 hex of SHA-256 of the title>` |
| GitLab identity after a failed read | `commit:<head sha>` |
| Held-back reasons | `unread-3-runs`, `not-utf8`, `metadata-malformed`, `metadata-over-budget` |
| Cleanup | `ingestion/core/cleanup-by-prefix.ts`; answers `more` and `done`; errors `CleanupDeferred`, `CleanupUnsafe` |
| Code terms | `import` reads a source, `index` starts the Bedrock job, `excluded` is a document held back, `unreadable` is a document or scope that cannot be read, `projectOrSpace` is a scope |
| Bedrock quota | "Ingestion job file size with text content", quota code `L-3EF72321` |
| Decision | [ADR-0026](../adr/0026-ingestion-keeps-the-state-of-each-project-or-space-in-1-file.md) |

## Limits and trade-offs

The limits below shape the sync design.

- The concurrent imports of a source share its rate limit. Each importer call paces at the source's calls a minute divided by the concurrency. More concurrency does not raise the total rate; it only overlaps the wait for each source response. Each source call makes up to 4 attempts (1 attempt and up to 3 retries). The run's shared retry policy holds a 180 s budget for backoff waits. A wait that the source asks for does not count against it: the call sleeps it when it fits the Lambda's remaining sleep budget, and otherwise hands the wait to Step Functions.
- Concurrency is a cost cap. The importer's reserved concurrency equals the source's concurrency setting, which has a default and an application cap. At the default rates, synth refuses a higher concurrency per source, as the [configuration reference](../deploy/configuration-reference.md#import-rate-and-concurrency) shows.
- The allowlist size is limited. The project list and the child results share the 256 KiB Step Functions state data quota, which AWS cannot raise. The Map output drops the list, because each result names its entry, so the state data carries the names once. Synth refuses an allowlist whose estimate is over 200,000 bytes: 960 GitLab paths of 48 characters fit, and about 1,145 is the most at that length. Lambda environment variables hold 4 KB in total, while 960 GitLab project paths are about 49 KB. Therefore the stack writes the allowlist into the importer's package as a JSON file, and the importer reads it on each invocation; a missing, empty or malformed file raises. The file is part of the asset hash, so a changed list redeploys the function.
- 2 sources share 1 Knowledge Base, and only 1 ingestion job runs per Knowledge Base, because the Service Quotas default for concurrent ingestion jobs per Knowledge Base is 1 and not adjustable (eu-west-1). So the later IndexSource run gets a conflict, waits 3 times 300 s, and then ends as `startRejected` or `activeJob`.
- The cleanup Lambda has no alarm and no reserved concurrency. Its failures show only in the "import failed" email.
- Redrive is denied for both machines and the Map children by a managed policy, and the Distributed Map role also cannot redrive. A redrive would reset the machine timeout.

AWS limits a Standard execution history to 25,000 events, and we keep no application counter for it. The 12-hour timeout normally ends a run first. A very large cleanup workload can still reach the limit: the parent then fails with no email, sends no index request and does not release the lock. Saved progress survives, and the next schedule resumes it after the lock expiry. The table gives the estimates. We checked the event counts per state on real dev execution histories: a Task state adds 5 events for 1 attempt and 3 more per retried attempt, Pass, Wait, Choice and Succeed add 2 each, a Distributed Map adds 6 and Fail adds 1.

| Machine | Events | When the limit is reached |
|---|---|---|
| IndexSource | at most 13,038, which is 52 % of the quota; 12,960 of it are 1,440 polls of 9 events each (9 events per poll proven on dev) | never: the 86,400 s timeout ends it first |
| ImportSource | 77 fixed, plus cleanup rounds with no proven bound | after about 996 to 3,560 cleanup rounds |
| ImportSource child | 4 fixed, plus calls with no proven bound | after about 925 to 3,570 rounds; the 12-hour parent timeout normally ends it first |

The owner accepts that in 2 rare cases a failed sync sends no email: the failure notification fails after its retries, or a very large cleanup reaches the 25,000-event limit. The source freshness alarm still fires later, at the age that the [alarms page](../RUNBOOK.md#a-source-has-no-recent-complete-sync) gives. No alarm watches for a failed execution, and the SNS and SQS steps set no timeout of their own.

| What | Exact name |
|---|---|
| Rate pacing | worker retry policy in `ingestion/handlers/run-import.ts` (`requestsPerMinute / concurrency`); `SOURCE_IMPORT_DEFAULTS`; retries in `ingestion/core/retry.ts` |
| Concurrency cap | `MAX_IMPORT_CONCURRENCY` |
| Allowlist estimate | `checkImportPayload` |
| Allowlist files | `allowed-projects.json`, `allowed-spaces.json`; written by `importerFunction` (`bundledFiles`, `allowlistJson`); read by `runImport` through `loadAllowlist` (`ingestion/aws/allowlist.ts`); [D-121](../decision-log.md#d-121) |
| Concurrent jobs quota | `(Knowledge Bases) Concurrent ingestion jobs per knowledge base` |
| Redrive denial | managed policy `SyncNoRedrive` (`infra/ingestion-stack.ts`); no `states:RedriveExecution` on the Map role ([D-287](../decision-log.md#d-287)) |
| Event counts | read with `GetExecutionHistory`; quota page: [Step Functions service quotas](https://docs.aws.amazon.com/step-functions/latest/dg/service-quotas.html) |
| Failed notification | `NotifyFailure`; no `TimeoutSeconds` on the SNS and SQS steps |

## Limits on the sync path at company size

This section shows how the sync settings meet a company-sized corpus. The company lists about 960 GitLab projects and 127 Confluence spaces. The rates are settings, because the owner has no corpus numbers. Each source runs in its own ImportSource execution, so the sources run at the same time.

```mermaid
flowchart TD
  SG["GitLab schedule<br/>twice a day"] --> EG["ImportSource execution, gitlab<br/>12 h timeout<br/>1 Standard child per project"]
  SC["Confluence schedule<br/>twice a day"] --> EC["ImportSource execution, confluence<br/>12 h timeout<br/>1 Standard child per space"]
  EG --> GB["First import: 960 projects<br/>the source's import rate<br/>and concurrency<br/>state file per project"]
  EC --> CB["First import: 127 spaces<br/>the source's import rate<br/>and concurrency<br/>state file per space"]
  GB --> RG["Index request<br/>SQS, consumer Lambda"]
  CB --> RC["Index request<br/>SQS, consumer Lambda"]
  RG --> IG["IndexSource run, 1 per request<br/>poll every 60 s"]
  RC --> IC["IndexSource run, 1 per request<br/>poll every 60 s"]
  IG --> W["Last complete sync written<br/>source lock deleted"]
  IC --> W
```

These are settings, not measured times. At steady state, a project or space with no change needs 1 importer call.

| Number | How it is built | Source |
|---|---|---|
| Import rate | Defaults of `requestsPerMinute` for GitLab and Confluence; context `sourceImport.<source>` overrides them. This is the rate of the whole source: each worker gets `requestsPerMinute / concurrency`, so a higher `concurrency` does not raise the source rate | `infra/constructs/sync-timing.ts` (`SOURCE_IMPORT_DEFAULTS`), `ingestion/handlers/run-import.ts` |
| No round cap, no deadline | The context `sourceImport.<source>` holds only `requestsPerMinute` and `concurrency`. The 12 h ImportSource timeout ends a long import (D-265) | Same file |
| `concurrency` | Child executions that run at the same time per source. Synth refuses a value above the application cap, and a value whose step of 25 documents takes over 60 s. A higher `concurrency` needs a higher `requestsPerMinute` | `sourceImportSettings` in `infra/constructs/sync-timing.ts` |
| 60 s poll; 12 h and 24 h timeouts | `pollInterval`, `importTimeout`, `indexTimeout` | `infra/constructs/sync-timing.ts` |
| 1 ingestion job at a time | Bedrock runs 1 ingestion job at a time for each Knowledge Base. IndexSource retries a capacity refusal 3 times, 300 s apart | `INDEX_CAPACITY_RETRY` in `sync-timing.ts` |
| 300,000 tokens/min | Titan V2 quota `L-DE641971`, not adjustable [VERIFY: read live in dev] | AWS quota |

The [configuration reference](../deploy/configuration-reference.md#import-rate-and-concurrency) gives the default rates, the default concurrency and its cap.

## Related pages

- [Architecture reference](architecture.md): the entry page of How it works, with the shape of the code, the pipeline stages and the question path.
- [Failure modes](failure-modes.md): how each sync run ends and when the next import can run.
- [Diagrams](diagrams.md#6-sync-machines-state-by-state): every state of the 2 sync machines.

All pages: [docs home](../index.md).
