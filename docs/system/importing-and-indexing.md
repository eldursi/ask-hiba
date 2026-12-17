# Importing and indexing

In order to keep the index in line with the sources, we run a sync: one run that copies the changed documents of one source into the Corpus bucket, the S3 bucket that holds the documents and their metadata files, and then indexes them in the Bedrock Knowledge Base, which builds the vector index that questions search. To see the rest of the design, read [Architecture](architecture.md) for the system on AWS and the RAG pipeline, [Answering](answering.md) for the question path and [Code](code.md) for the shape of the code.

The player below shows a sync step by step.

<div class="hiba-player" data-player="sync"></div>

## How the sync keeps the index up to date

In order to keep the index in line with the sources, a sync runs twice a day for each source when the schedules are enabled. A schedule starts the import machine, the ImportSource step function, for each source. ImportSource first locks the source with the source lock, a record in the DynamoDB system state table that names the one run allowed to write the source's documents, and then it starts a separate run for each project or space. Each of these runs calls the importer Lambda until its project or space is done, and the importer writes only changed documents, using one state file per project or space to resume after a stop.

After a usable import, ImportSource sends one index request to a queue. Then the index machine, the IndexSource step function, takes over the source lock and runs one Bedrock ingestion job for the source. When a clean job follows a complete import, IndexSource records the last complete sync in the same table and releases the lock. Each source runs on its own, so a GitLab failure does not stop Confluence.

To see every step, the lock expiries and recovery, the state file rules and the limits of the sync, read [The ingestion path, end to end](#the-ingestion-path-end-to-end) below.

## The ingestion path, end to end

In order to keep each source up to date, a sync imports its changed documents with the ImportSource state machine and then indexes them with the IndexSource state machine, which records the time of the last complete sync. To see every state of the machines, read [Sync machines, state by state](#sync-machines-state-by-state), and to see the failure cases and when the next import can run, read [failure modes](failure-modes.md).

A sync relies on these parts:

- ImportSource is the AWS Step Functions state machine, the AWS service that runs workflows as a set of states, that copies the changed documents of one source into S3. It has 15 states. For each project or space it starts a child execution, which runs a child state machine with 5 states. The ImportSource run that starts the children is the parent execution.
- IndexSource is the state machine that indexes one source in the Knowledge Base and records its last complete sync. It has 10 states.
- The source lock is one DynamoDB item per source in SystemStateTable, the DynamoDB system state table. It names its owner, an import run or an index run, and only the owner writes the documents of the source or indexes them.
- An index request is the message, in Amazon SQS (the AWS message queue service), that ImportSource sends after a usable import, an import that finished without an unsafe result and without deferred cleanup. It has 5 keys.

Both machines have fixed names in the AWS console, and the sync parts exist only when at least one GitLab project or Confluence space is configured.

| What | Exact name |
|---|---|
| Machines | construct ids `ImportSource` and `IndexSource`, each with a child state machine `Machine` ([D-266](../decision-log.md#d-266)); `infra/constructs/import-machine.ts`, `import-batch-steps.ts`, `index-machine.ts` |
| Console names | `RagIngestionStack-import-source`, `RagIngestionStack-index-source` |
| Source lock | `lock#<source>`; owner `import#<execution name>` or `index#<run name>`; shape in `contracts/source-record.contract.json` |
| Index request keys | `source`, `importId`, `snapshotCapturedAt`, `importComplete`, `partial` (`indexRequest` in `contracts/sync-protocol.contract.json`) |
| Configured sources | context `gitlabProjects`, `confluenceSpaces` (`infra/ingestion-stack.ts`) |
| Design | [ADR-0022](../adr/0022-each-source-import-ends-with-a-queued-index-request.md), [D-265](../decision-log.md#d-265) |

### Step 1: the schedule starts an import for each source

Each source has its own schedule in EventBridge Scheduler, the AWS service that starts actions at set times. The schedule starts one ImportSource execution at 03:00 and 12:00 UTC with the source name as input. The 2 times are fixed in the code, and a context setting switches the schedules on or off. When a schedule cannot start the machine, it retries 2 times within 1 hour and then puts the event on a dead-letter queue, an SQS queue that keeps events that could not be delivered. Each source runs in its own execution, with no step that waits for the other source, so a GitLab failure does not stop Confluence.

| What | Exact name |
|---|---|
| Input | `{"source":"<name>"}` |
| Hours | `SYNC_SCHEDULE_HOURS_UTC` (`infra/constructs/sync-timing.ts`), [D-137](../decision-log.md#d-137) |
| Switch | context `syncSchedulesEnabled` |
| Dead-letter queue | `ScheduleDlq` |

### Step 2: ImportSource locks the source and imports each project or space

1. `SelectSource` picks the configuration of the source, which is fixed when we build the CloudFormation template (the CDK synth). An unknown source fails here.
2. `AcquireImport` calls the acceptance Lambda, the function that guards the source lock, which locks the source for this execution, so that only one sync of that source runs at a time, with an expiry 45,000 s after the execution start. When another run holds the lock, the execution ends at `Skipped`, with no email. A previous execution that is still running also causes a skip. Recovery of a lock whose holder ended is in the section [The source lock and its recovery](#the-source-lock-and-its-recovery).
3. `ImportProjectsOrSpaces` is a Distributed Map, a Step Functions state that runs a child execution for each item. It starts one child execution for each project or space, and a per-source concurrency setting caps how many children run at once.
4. Each child calls the importer Lambda, the function that reads one project or space from the source and writes its documents to the Corpus bucket, and calls it again until it gets a final result. The importer returns one of 4 results:
   - `more`: the call stopped at its time margin, so the child calls again;
   - `retry` with a wait in seconds: the source asked for a pause, so the child waits, then calls again;
   - `complete` with `partial`: the project or space is done, and `partial` is true when a document is held back, a document that the importer did not write because it could not read it or its metadata was invalid;
   - `failed`, with one of 2 reasons: the listing failed, or a listed document was unread.

   Any other result, or an importer error, ends the child as `unsafe`, because the call can still be writing. A child never ends as failed. The only error the machine retries is a Lambda throttle, up to 6 times with a wait that starts at 30 s, doubles and stops at 300 s, because a throttled call never ran.
5. `ImportSafe?` checks the results first. Any child that returned `unsafe` sends the run to the failed-import ending described below, and cleanup does not run. [Failure modes](failure-modes-document-path.md#how-a-source-run-ends) says how each run ends.
6. `CleanupRemovedContent` calls the cleanup Lambda of the source. The cleanup Lambda lists the state folder of the source and finds the projects or spaces that left the allowlist, the configured list of projects or spaces. Each project or space is a scope. The state file of a scope can hold an owner mark, a marker that names the one call allowed to write that scope. Under that owner mark, the Lambda deletes the documents of each of those scopes by prefix and then the state file of that scope. It returns `done` or `more`, and the machine calls it again while it returns `more`.
7. `ImportResult?` routes on the results. A usable import goes to `SendIndexRequest`, which puts one index request on the queue, and then `RequestSent` ends the execution. The source lock stays held for IndexSource.

The cleanup Lambda also returns the number of removed scopes that it deferred because another call holds a live owner mark on them. A `done` with a deferred scope ends the run as a failed import (the unsafe case described below): removed content can still be in the corpus, so no index request goes out, and the next scheduled import cleans the scope.

The index request sets 2 flags. The import-complete flag is true when every child either finished its project or space or could not get its listing, and one child that could not read a listed document makes it false. The partial flag is true when any child finished with a held-back document, or any child could not get its listing. The request goes out even when nothing changed, so the next run repairs a failed indexing job. IndexSource starts the ingestion job, and the importers never do.

An import is unsafe in 4 cases: a child answered `unsafe`, cleanup ended with deferred scopes, a Map Run failed, or cleanup returned an error. For an unsafe import, the execution marks the lock as draining, so that no new call starts, then waits 960 s, the drain, for importer calls that can still be writing. It then releases the lock, sends one email and ends in `ImportFailed`. Any other failure releases the lock at once. If the draining mark itself fails, the execution does not drain or release: it sends an email and keeps the lock until the expiry plus the drain.

| What | Exact name |
|---|---|
| Acceptance Lambda | action `acquireImport`; `acquireImport` in `ingestion/aws/source-lock.ts`; skipped states `RUNNING`, `PENDING_REDRIVE` |
| Concurrency | `sourceImport.<source>.concurrency` |
| Index request flags | `importComplete`, `partial` |
| Importer results | `more`, `retry`, `complete`, `failed` with `ListingUnavailable` or `DocumentReadFailed` |
| Child states | `ImportBatch`, `ImportComplete?`, `WaitForRetryAfter` (`retryAfterSeconds`), `ReturnImportResult`, `ReturnUnsafeWrites` |
| Throttle retry | `Lambda.TooManyRequestsException` |
| Cleanup | `ingestion/core/cleanup-by-prefix.ts`; result field `deferred` |
| Failure states | `MarkDraining`, `DrainBeforeRelease`, `Release`, `NotifyFailure`, `ImportFailed` |

### Step 3: how a project or space resumes after a stop

An importer call has 900 s, and a large project or space needs many calls. In order to let each call continue where the last one stopped, the importer follows the rules below. To see the full rules of the state file, read [The state file of a scope](#the-state-file-of-a-scope).

1. Each project or space has one state file in S3, and every write to it is conditional on the ETag of the previous write.
2. The call first checks the event and the source lock: the owner, the expiry and the draining flag. It checks the lock again before every batch, and a call that lost the lock writes nothing more.
3. The call reads the state file. If nothing is left to do (for GitLab, the head equals the stored cursor), it returns `complete` with 0 writes. A live owner mark of another call refuses the new call, and the child ends `unsafe`.
4. A call with in-flight keys, or with documents to fetch or remove, writes its owner mark in the state file before it writes them. A call that only saves a listing or moves the cursor writes the state file once, with no owner mark, on the same ETag condition. The owner mark write also moves the keys that an earlier dead call left in flight into a refetch list, and logs a recovery event. It deletes nothing.
5. The call lists the changes, or resumes the listing that a paused call saved in the state file. It plans the work with rules that read no data from the source and write nothing, removes the gone documents, then fetches and writes the rest in batches of 25 documents. Before each batch the state file names the keys of the batch as in flight, and after the batch it records the new versions, SHA-256 values and ETags. As a result, a stop loses at most 25 documents of work.
6. When less than 120 s of the call is left, the call stops between documents, saves the listing, clears the owner mark and returns `more`.
7. The cursor moves only when no document of the scope is unread or pending. At the end of every normal call the owner mark is cleared.

A call that times out or crashes does not resume inside the same run. The child ends `unsafe`, so the whole source run fails. The call of the next run then finds the expired owner mark, treats the in-flight keys as keys to refetch, and continues from the last saved state.

| What | Exact name |
|---|---|
| Worker | `ingestion/core/scope-worker.ts`; `scope-run.ts` `runScope`; planner `ingestion/core/plan.ts` |
| Lost lock, owned scope | `LockLost`, `ScopeOwned` |
| Batch and margin | `BATCH_SIZE` (25), `TIME_MARGIN_MS` (120 s), both in `contracts/runtime-constants.ts` |
| Recovery | `inFlight`, `refetch`, `RAG_INGEST_RECOVERED` |

### Step 4: the queue hands the request to IndexSource

The index request goes to one shared SQS queue, with a visibility timeout of 180 s. A consumer Lambda, the function that reads the queue, takes one message at a time and starts one IndexSource run named after the source and the import id, or a hash when the name is over 80 characters. A duplicate message with the same input starts nothing new, while the same name with another input fails the message. After 5 failed receives, the message goes to the dead-letter queue of the queue, a second queue that keeps the messages that failed. SQS delivery within 30 minutes is not guaranteed, so a late request can fail, and then the next schedule imports again.

| What | Exact name |
|---|---|
| Consumer | `ingestion/handlers/index-consumer.ts`; run name `<source>-<importId>` |
| Dead-letter queue | `IndexSourceDlq` |

### Step 5: IndexSource indexes the source and commits the last complete sync

In order to index the imported documents and record the last complete sync, IndexSource does the following:

1. `AcceptIndexRequest`, which calls the acceptance Lambda, is the only step of the index run that checks the request. It moves the source lock from the import owner to this run, with an expiry 86,400 s after the run start. An expired import lock that nobody reclaimed can still hand over. The move fails when another owner holds the lock or when no lock exists, and a rejected request never takes a free or expired lock from another owner.
2. `StartIngestionJob` starts one Knowledge Base ingestion job for the source's data source. Its client token is the SHA-256 of the run name, so a retry cannot start a second paid job while the first runs. The same token did start a new job after the first one completed, so the token is not a way to find an earlier job. A refusal that shows no job started (a conflict, a quota refusal or a throttle) is retried 3 times, 300 s apart. A busy Knowledge Base refuses a second job with a conflict (HTTP 409). Any other error goes to `FinaliseResult`, and an uncertain start is not repeated: the next schedule inspects Bedrock.
3. `RecordIndexJob` writes the job id to the source lock, only while this run owns it. Any error on that write, except a throttle, sends an email and keeps the lock.
4. `WaitJob` and `GetJob` poll the job every 60 s. A transient read error (a timeout, a server error or a throttle) waits for the next poll. There is no poll limit; the 24-hour timeout is the bound.
5. When the job ends, `FinaliseResult` decides the result:
   - A clean job after a complete import commits. One DynamoDB transaction writes the source item (the last complete sync, with the `partial` flag) and deletes the lock. Then it publishes the freshness metric, on a best-effort basis. A failed publish logs a line, returns success with the metric marked unpublished, and changes nothing else: it cannot start a job, reverse the commit or restore the lock.
   - When a newer import is already recorded, the run releases the lock (`superseded`).
   - A clean job after an incomplete import releases the lock (`importIncomplete`), and the last complete sync does not move.
   - Other outcomes release or keep the lock and send an email, as [failure modes](failure-modes-document-path.md#how-a-source-run-ends) describes. A rejected request never releases the lock of another owner.
6. `Done` ends a successful run: `indexed`, `superseded` or `importIncomplete`. Every other ending sends one email, "RAG sync: index failed", and ends in the Fail state.

| What | Exact name |
|---|---|
| Lock move | `takeOver` in `ingestion/aws/source-lock.ts`; `LockLost` |
| Start retries | `ConflictException`, `ServiceQuotaExceededException`, `ThrottlingException`; `INDEX_CAPACITY_RETRY` (`infra/constructs/sync-timing.ts`); `ClientToken` |
| Job id | `indexJobId` |
| Ends | `ImportFailed`, `IndexFailed` |
| Finaliser | `ingestion/handlers/finalise-index.ts`; Lambda id `FinaliseFn` |
| Metric | `LastCompleteSyncUpdated`; on failure `RAG_SYNC_METRIC_FAILED` and `metricPublished: false` |

### The source lock and its recovery

In order to keep 2 runs from importing and indexing the same source at once, each source has one source lock. Without a lock, 2 runs could both import before either started an ingestion job, and they would race on S3 and the state files. Because the importer writes a document and then its metadata file, no job may read a source while it imports. The system has no global lock; Bedrock enforces its own limit of 1 job.

`AcquireImport` locks the source before the first write, and IndexSource takes the lock over and deletes it at the end, so one hold lasts from the start of the import to the index commit or release. The lock code writes the source item and the lock, and so do 3 Step Functions states that write to DynamoDB directly: `MarkDraining`, `Release` and `RecordIndexJob`.

The lock has a fixed expiry that nothing renews, so a run never extends its lock. The sync also has no deadline, no cap on rounds and no job search, and a locked source has no busy answer: the new execution ends at `Skipped`.

- An import lock expires 45,000 s after the execution start: the 12-hour timeout plus 30 minutes for the queue hand-off.
- An index lock expires 86,400 s after the IndexSource start: the 24-hour timeout.

An expired lock does not show that a Bedrock job stopped, so `AcquireImport` recovers a lock only when the execution that holds it has ended and recovery is safe:

- When the holder is an index run, the acceptance Lambda reads its recorded job once. If no job is recorded, or the read answers that the job does not exist, it lists the active jobs of that source's data source once, completely. A running job, or another failed read, skips the run. Otherwise the new run locks the source at once, and the 24-hour expiry is not needed.
- When the holder is an import run, the new run locks the source only after the expiry plus the 960 s drain, or after the end of its draining.
- The read of the status of an execution is eventually consistent, so an execution that does not exist counts as an ended holder only after the expiry of the lock.

Recovery is one conditional write that names the exact lock it inspected, so when a concurrent recovery or hand-off changes the lock first, the recovery write fails. No step stops a job or an execution. After a takeover, Bedrock can show an earlier job, and that job can overlap later import writes. This is an accepted risk. Workers check the owner, the expiry and the draining flag before each write. A lock read cannot make a later S3 write conditional on the lock, so these checks do not depend on what Bedrock shows.

The acceptance Lambda gets one extra IAM policy, which allows it to read the status of the executions of the 2 machines and nothing more. It is a separate policy, because a statement in the default policy of the Lambda would create a CloudFormation dependency cycle.

| What | Exact name |
|---|---|
| Lock code | `ingestion/aws/source-lock.ts` (`acquireImport`, `takeOver`, `commit`, `release`, `safeToRecover`) |
| Expiries | `IMPORT_LOCK`, `INDEX_LOCK` in `infra/constructs/sync-timing.ts` |
| Bedrock reads | `GetIngestionJob`, `ResourceNotFoundException`, `ListIngestionJobs` (`ingestion/aws/inspection.ts`) |
| Execution status | `DescribeExecution`, `ExecutionDoesNotExist` |
| Draining field | `drainUntil` |
| IAM policy | `IndexSourceOwnershipInspection` (`states:DescribeExecution`) |

## The state file of a scope

In order to write only changed content, delete removed documents, survive a crash and keep 2 calls from writing the same scope, the importer keeps a state file for each scope. The importer Lambda calls run in parallel and can stop at any point, so a call can die between writing the body of a document and writing its metadata file. We keep one object per scope, and every write to it must name the ETag of the previous write, the identifier S3 gives each stored version of an object. Indexing continues after a crash.

### Why a half-written pair is safe to index

The write order relies on how the Knowledge Base treats a body and a metadata file that do not match. A check on the dev Knowledge Base ran 7 cases with one ingestion job each, and all 5 premises held:

| Premise | Result |
|---|---|
| A metadata-only change applies `deprecated=true` without re-embedding, and the `$ne: true` filter then hides the vector | Holds |
| A body without a metadata file, a body with a stale metadata file and an orphan metadata file never fail a job | Holds: every job was `COMPLETE` with 0 failed documents |
| The Knowledge Base never serves content that its own metadata file marks deprecated | Holds: a new body with an old `deprecated: true` file is indexed and hidden, and a body with no file is indexed as live |
| `$ne: true` returns a vector that has no `deprecated` key | Yes: its attributes hold no title or URL, so the passage code uses the S3 location |
| Identical bytes rewritten cost a re-embedding | No: the Knowledge Base skips unchanged content, with 0 re-embeddings in 2 runs, so the adopt rule below saves work, and correctness does not depend on it. The test used a 98-byte body |

### What the file holds

One state file for each scope sits in the Corpus bucket, under a key outside every indexed prefix. The importer writes it as stable JSON, so its bytes change only when its content changes. It has no format version number, and a strict parser rejects any other shape. It holds paths, ids and hashes, never document text.

The file holds the change cursor (for GitLab the default branch and HEAD SHA, for Confluence the space id) and the owner mark, which names the call that may write the scope. For each document it holds the version identity, plus the SHA-256 and ETag of the body and of the metadata file. It also holds the held-back records, the failure counts, the unreadable records, which name a document or scope that cannot be read, the saved listing of a paused call, the in-flight keys of the current batch and the keys to refetch. Keys in the file are relative to the scope prefix, so a state file can never name a key outside its scope. The importer logs the size of the file on every call, and no size limit applies until we measure the size.

### Writes

1. Every state write is conditional on the ETag of the previous write, and the first write is conditional on the object not existing. A refused write ends the call.
2. Every corpus write is conditional. A known stored ETag is the condition for a replacement, and a new object is conditional on not existing. For an in-flight or refetch key, the importer first reads the headers of the object and then writes conditionally.
3. After a refusal (HTTP 412), the importer reads the ETag of the object. If it equals the MD5 of the bytes the importer meant to write, the importer adopts the object and writes nothing; otherwise the write fails. The bucket uses SSE-S3 and single-part writes, so the ETag is the MD5 of the bytes, and tests check both facts.
4. A call writes the owner mark only when it has in-flight keys or documents to fetch or remove, so an unchanged scope costs 1 state read and 0 writes. Every normal exit clears the owner mark in its last state write. The owner mark expires at the call start plus the remaining Lambda time plus 60 seconds.
5. The write order inside one document makes a half-written pair safe to index. A new version that is deprecated writes its metadata file first, then the body. A removal deletes the body first, then the metadata file. Anything else writes the body first, then the metadata file.
6. A batch has up to 25 documents. The state file lists the keys of the batch as in flight before the first corpus write of those keys, so a state file exists before any corpus object of its scope.
7. After a crash, the next call moves the in-flight keys to the refetch list, empties the in-flight list and logs a recovery event. It deletes nothing and does not block indexing. The next read of a refetch key skips the SHA check: the importer reads the headers of each object and adopts it when the ETag equals the MD5 of the new bytes, and otherwise writes it conditionally. Recovery is by refetch from the source, and no bytes are staged outside the corpus.
8. During the removals of a call, the state keeps the stored entries of the keys that are not yet removed and saves no fetching stage. A call that stops there lists again and removes the rest.
9. When the new read of a refetch key is held back and nothing is stored for it, the importer deletes its leftover objects (a header read of each object, body first), and the key leaves the refetch list. A withdrawn refetch key stays in the refetch list until its next write.

### Version identity and listings

Every record of a document, a held-back document or a failure has a real version identity, which names one real version of one document; it is never empty or unknown. GitLab uses the blob id. Confluence joins 3 parts with colons: the version, 0 or 1 for the deprecated label, and the first 8 hex characters of the SHA-256 of the title; the parent id is not part of it. A GitLab path that a compare names has no blob id before its read, and if that read fails, the record gets the head commit with a `commit:` prefix, which never equals a listed blob id. A path that a compare names is always read.

A listing is either a complete inventory (a tree walk or a full Confluence listing) or a delta (a GitLab compare). Only an inventory drops a record because nobody listed the key. After a delta, a record goes only on an explicit removal or a successful read.

### Failures and held-back documents

A document that fails to read in 3 import runs in a row is held back. The count rises once per document per import run, a success resets it, and a failed listing neither counts nor resets. The import still counts as complete, the scope is marked partial, and the held-back alarm and email stay. The importer reads each document that is held back for repeated read failures again once on every scheduled import: a success releases the document, and a failure keeps it held back with no new alarm. A document held back because it is not UTF-8, or because its metadata is malformed or over budget, is not read again while the listed version identity equals that of the record. A possible half-written pair does not block indexing.

The importer sets no size cap on a document body. Bedrock has a per-file quota, "Ingestion job file size with text content", set at 50 and not adjustable. The API gives no unit, and the unit is `[VERIFY]`.

### Removal of a scope

1. A removed project or space is deleted by S3 prefix: the cleanup lists the keys, then deletes them in batches of 1,000 keys. The state file is deleted last, conditional on its ETag.
2. Before it deletes anything, cleanup writes its owner mark on a removed scope with a conditional state write. The owner mark names the cleanup after the import owner, so a later cleanup call of the same import recognises it and resumes.
3. A scope whose state file holds a live owner mark of anyone else is deferred and is not cleaned. A late importer call for a scope under the owner mark of the cleanup fails.
4. ImportSource runs cleanup only after a clean Map, which means that no child answered that its scope is unsafe. It loops while cleanup answers that more work remains.
5. When cleanup ends done with a deferred scope, the run ends as a failed import (the unsafe case above). It sends no index request, and the next scheduled import tries again.
6. The allowlist parser rejects a path that is a `/`-prefix of another path, and cleanup refuses a removed scope that overlaps a configured one.

To reset one scope by hand, the Owner follows [Reset a scope or a source](../operations.md#reset-a-scope-or-a-source), a procedure with no script.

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

The sync works within these limits:

- The concurrent imports of a source share its rate limit. Each importer call paces at the source's calls a minute divided by the concurrency. More concurrency does not raise the total rate; it only overlaps the wait for each source response. Each source call makes up to 4 attempts, which is one attempt and up to 3 retries. The shared retry policy of the run holds a 180 s budget for backoff waits. A wait that the source asks for does not count against it: the call sleeps it when it fits the remaining sleep budget of the Lambda, and otherwise hands the wait to Step Functions.
- Concurrency is a cost cap. The reserved concurrency of the importer equals the concurrency setting of the source, which has a default and an application cap. At the default rates, the build refuses a higher concurrency per source, as the [configuration reference](../deploy/configuration-reference.md#import-rate-and-concurrency) shows.
- The allowlist size is limited. The project list and the child results share the 256 KiB Step Functions state data quota, which AWS cannot raise. The Map output drops the list, because each result names its entry, so the state data carries the names once. The build refuses an allowlist whose estimate is over 200,000 bytes: 960 GitLab paths of 48 characters fit, and about 1,145 is the most at that length. Lambda environment variables hold 4 KB in total, while 960 GitLab project paths are about 49 KB. Therefore the stack writes the allowlist into the package of the importer as a JSON file, and the importer reads it on each invocation; a missing, empty or malformed file raises an error. The file is part of the asset hash, so a changed list redeploys the function.
- The 2 sources share one Knowledge Base, and only 1 ingestion job runs per Knowledge Base, because the Service Quotas default for concurrent ingestion jobs per Knowledge Base is 1 and not adjustable (eu-west-1). So the later IndexSource run gets a conflict, waits 3 times 300 s, and then ends as `startRejected` or `activeJob`.
- The cleanup Lambda has no alarm and no reserved concurrency. Its failures show only in the "import failed" email.
- Redrive is denied for both machines and the Map children by a managed policy, and the Distributed Map role also cannot redrive. A redrive would reset the machine timeout.

AWS limits the history of an execution to 25,000 events, and we keep no application counter for it. The 12-hour timeout normally ends a run first. A very large cleanup workload can still reach the limit, and the parent execution then fails with no email, sends no index request and does not release the lock. Saved progress stays in S3 in the state files, and the next schedule resumes the import after the lock expires. The table below gives the estimates. We checked the event counts per state on real dev execution histories: a Task state adds 5 events for one attempt and 3 more per retried attempt, Pass, Wait, Choice and Succeed add 2 each, a Distributed Map adds 6 and Fail adds 1.

| Machine | Events | When the limit is reached |
|---|---|---|
| IndexSource | at most 13,038, which is 52 % of the quota; 12,960 of it are 1,440 polls of 9 events each (9 events per poll, measured on dev) | never: the 86,400 s timeout ends it first |
| ImportSource | 77 fixed, plus cleanup rounds with no known bound | after about 996 to 3,560 cleanup rounds |
| ImportSource child | 4 fixed, plus calls with no known bound | after about 925 to 3,570 rounds; the 12-hour parent timeout normally ends it first |

In 2 rare cases a failed sync sends no email: the failure notification fails after its retries, or a very large cleanup reaches the 25,000-event limit. Each of these is an accepted risk. The freshness alarm of the source still fires later, at the age that the [alarms page](../RUNBOOK.md#a-source-has-no-recent-complete-sync) gives. No alarm watches for a failed execution, and the SNS and SQS steps set no timeout of their own.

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

In order to see how the sync settings meet a company-sized corpus, we use the company list of about 960 GitLab projects and 127 Confluence spaces. We have no corpus numbers, so the import rates are settings. Each source runs in its own ImportSource execution, so the sources run at the same time.

??? example "The sync path at company size"

    ```mermaid
    flowchart TD
      SG["GitLab schedule<br/>twice a day"] --> EG["ImportSource execution, gitlab<br/>12 h timeout<br/>one child execution per project"]
      SC["Confluence schedule<br/>twice a day"] --> EC["ImportSource execution, confluence<br/>12 h timeout<br/>one child execution per space"]
      EG --> GB["First import: 960 projects<br/>the source's import rate<br/>and concurrency<br/>state file per project"]
      EC --> CB["First import: 127 spaces<br/>the source's import rate<br/>and concurrency<br/>state file per space"]
      GB --> RG["Index request<br/>SQS, consumer Lambda"]
      CB --> RC["Index request<br/>SQS, consumer Lambda"]
      RG --> IG["IndexSource run, one per request<br/>poll every 60 s"]
      RC --> IC["IndexSource run, one per request<br/>poll every 60 s"]
      IG --> W["Last complete sync written<br/>source lock deleted"]
      IC --> W
    ```

The import rate, concurrency, poll interval and timeouts in the table are settings, and we have not measured the times. At steady state, a project or space with no change needs one importer call.

| Number | How it is built | Source |
|---|---|---|
| Import rate | Defaults of `requestsPerMinute` for GitLab and Confluence; context `sourceImport.<source>` overrides them. This is the rate of the whole source: each worker gets `requestsPerMinute / concurrency`, so a higher `concurrency` does not raise the source rate | `infra/constructs/sync-timing.ts` (`SOURCE_IMPORT_DEFAULTS`), `ingestion/handlers/run-import.ts` |
| No round cap, no deadline | The context `sourceImport.<source>` holds only `requestsPerMinute` and `concurrency`. The 12 h ImportSource timeout ends a long import (D-265) | Same file |
| `concurrency` | Child executions that run at the same time per source. The build refuses a value above the application cap, and a value whose step of 25 documents takes over 60 s. A higher `concurrency` needs a higher `requestsPerMinute` | `sourceImportSettings` in `infra/constructs/sync-timing.ts` |
| 60 s poll; 12 h and 24 h timeouts | `pollInterval`, `importTimeout`, `indexTimeout` | `infra/constructs/sync-timing.ts` |
| 1 ingestion job at a time | Bedrock runs 1 ingestion job at a time for each Knowledge Base. IndexSource retries a capacity refusal 3 times, 300 s apart | `INDEX_CAPACITY_RETRY` in `sync-timing.ts` |
| 300,000 tokens/min | Titan V2 quota `L-DE641971`, not adjustable [VERIFY: read live in dev] | AWS quota |

To see the default rates, the default concurrency and its cap, read the [configuration reference](../deploy/configuration-reference.md#import-rate-and-concurrency).

## Stages 1 to 4 of the RAG pipeline

<a id="stage-1-ingestion-ours-typescript"></a>

### Stage 1: Ingestion

Every source runs on one shared scope run. A scope is one GitLab project or one Confluence space, and the scope run is the loop that imports one scope: it reads the state file, lists, plans, removes, fetches and writes in batches, and saves the state file. Each source is an adapter, the source-specific code that the scope run calls through 2 operations, `list` and `read`. To see the machines that run the loop, read [the ingestion path](#the-ingestion-path-end-to-end) on the sync design page.

We index only content that every employee can read. Every importer is closed by default: with no configured projects or spaces, the Lambda refuses each invocation, and the sync machines do not exist. The seed corpus loads only in dev, and only while no GitLab project is configured. Production needs at least one configured source and refuses a configuration with none. There is no document-level access control.

The scope run keeps 5 rules:

- The importer writes only changed bytes. It normalises the text (line endings and trailing whitespace), then hashes it, and it never rewrites unchanged bytes, so the Bedrock Knowledge Base, which builds the vector index that questions search, never embeds them again. The state file holds the SHA-256 and the ETag of each object.
- A deleted document loses its object. A key that a finished inventory does not list loses its object and its metadata file, body first. After a GitLab compare, a key goes only on an explicit removal. The data source deletes the vectors of a removed object.
- A listing error stops the call. A project or space that the source cannot list ends its call `failed` with `ListingUnavailable`, before any removal. The state file keeps its documents and records the scope as `unreadable`, so a source outage never deletes the corpus. A state file that does not parse also stops the call.
- The listing asks only for changes. GitLab compares each project's default branch and HEAD SHA with the stored cursor, which takes 2 source calls when nothing changed. It fetches only the paths that the compare reports, and it walks the tree only when it must. Confluence lists pages without bodies and fetches only pages whose version, title or `deprecated` label changed. The parent id is not a change token.
- A document that cannot be indexed is held back. The importer holds back a document with a body that is not UTF-8, or a metadata file that is malformed or over the budget (stage 4). A body has no size cap. The importer keeps any stored older version, marks it `deprecated: true`, and writes one log line for the document. A held-back document does not make the import incomplete, but it makes `partial` true. To see the retry rules, read [The state file of a scope](#the-state-file-of-a-scope).

Next to each document body, the importer writes a metadata file, which holds the Bedrock `metadataAttributes` envelope, and 2 of its keys matter later: `deprecated` is on every indexed document, so the retriever's filter on it is safe, and `modified_at` (epoch seconds) is the freshness signal. The bytes use sorted keys and fixed separators, so identical metadata always gives identical bytes and the hash stays stable. The GitLab importer writes no exact-lookup rows, and it keeps identifier metadata from the front matter for evaluation drafting.

The Corpus bucket has 3 prefixes, and each importer touches only its own prefix and its own state folder:

| Prefix | Contents | Indexed? |
|---|---|---|
| `gitlab/` | Imported Markdown and metadata files | Yes |
| `confluence/` | Rendered page HTML (`.html`) and metadata files | Yes |
| `ingestion-state/<source>/` | 1 state file per project or space: `<URL-encoded scope>.json` | No |

| What | Exact name |
|---|---|
| Scope run | `ingestion/core/scope-run.ts` `runScope` (read its header comment first); state file handling in `ingestion/core/scope-file.ts`; [D-50](../decision-log.md#d-50) |
| Adapters | `ingestion/core/scope-adapter.ts` (`ScopeAdapter`), `gitlab-scope-adapter.ts`, `confluence-scope-adapter.ts`, `gitlab-content.ts`, `confluence-content.ts` |
| Normalising and hash | `ingestion/core/gitlab-content.ts`, `contentSha` (`formats.ts`) |
| Data source deletion | `dataDeletionPolicy: 'DELETE'` in `infra/constructs/s3-vectors-kb-construct.ts` |
| Listing error and state errors | `ListingUnavailable`, `StateCorruptError`; [D-74](../decision-log.md#d-74) |
| GitLab compare | `repository/compare?straight=true` |
| Held-back log line | `RAG_INGEST_HELD_BACK` |
| Metadata file | `<object-key>.metadata.json`; `ingestion/core/metadata.ts` |
| Employee-readable content | [ADR-0010](../adr/0010-the-corpus-holds-only-content-that-every-employee-can-read.md); `ingestion/aws/allowlist.ts`; `assertDeployableProductionConfig` (`infra/deployment-config.ts`) |
| No exact lookup | [ADR-0024](../adr/0024-the-application-keeps-its-data-in-3-dynamodb-tables.md) |
| Key layout | `infra/config.ts` and the importers' content modules; `SOURCE_IMPORTS` |

### Stage 2: Chunking

Bedrock does the chunking, and we configure it, so the repository has no chunking code. Each Knowledge Base data source uses semantic chunking, with the settings that [the chunking decision](../adr/0021-both-knowledge-base-data-sources-use-semantic-chunking.md) gives, and semantic chunking has no overlap setting. Chunking cannot change in place: a change recreates the data source and re-ingests its prefix. A change must also change the data source name suffix, now `-sem`, or the new data source collides with the old name.

| What | Exact name |
|---|---|
| Chunking settings | `SEMANTIC` in `infra/constructs/s3-vectors-kb-construct.ts` |
| Decision | [ADR-0021](../adr/0021-both-knowledge-base-data-sources-use-semantic-chunking.md) |

### Stage 3: Embedding

The embedding model is configuration, with no default in the code. The dev and production configuration files both set Amazon Titan Text Embeddings V2, with 1024 dimensions, and the parser accepts only a foundation-model ARN in eu-west-1. The model cannot change in place: a new model replaces the Knowledge Base and needs a full re-ingest.

Bedrock calls the model under the Knowledge Base service role, which can invoke only that model ARN. The query Lambda embeds only the question, with the same model.

| What | Exact name |
|---|---|
| Setting | context `embeddingModelArn`, read by `S3VectorsKbConstruct`; `cdk.json` for dev (`amazon.titan-embed-text-v2:0`), `deployment/production.json` for production |
| Parser | `parseEmbeddingModelArn` (`infra/config.ts`) |
| Grant | `bedrock:InvokeModel` on the model ARN |
| No in-place change | [D-22](../decision-log.md#d-22) |
| Query-time embedding | `EMBEDDING_MODEL_ARN`, `src/implementations/s3vectors/hybrid-retrieval.ts` |

<a id="stage-4-vector-store"></a>

### Stage 4: Index

The index lives in Amazon S3 Vectors, declared natively: a vector bucket and an index (`float32`, dimension 1024, `cosine`) attach to a classic `VECTOR` Knowledge Base.

A Bedrock Knowledge Base on S3 Vectors allows 1 KB of custom metadata and 35 keys per vector. A metadata file with too many keys fails that document, while a file over 1 KB is skipped with no failure count. Therefore the importer checks first: it holds back a document whose metadata file is over 921 bytes or is not valid JSON, so the byte limit always applies before the 35-key limit. The raw S3 Vectors limit (2048 bytes filterable, 50 keys) is never reached here.

The Knowledge Base writes the chunk body and its own metadata into every vector, and the index declares both of these keys, plus `url`, `title` and `commit`, as non-filterable. Without them the Knowledge Base rejects the chunks: 8 of 10 seed documents failed on the first ingestion [VERIFY: a dev result that no file in the repo records]. This list is fixed when the index is created, and a change replaces the index.

We also make the chunk text full-text (BM25) searchable with the default analyzer, which adds no index and no re-embedding. A custom resource sets this, because the native CloudFormation property fails in eu-west-1 with a 403. Hybrid search needs an `ENHANCED` index, and the production deploy review refuses any other mode.

A classic S3 data source accepts 1 inclusion prefix only, so we use 1 data source per prefix. The Knowledge Base sends its per-document ingestion results to CloudWatch Logs, and a metric filter on the failed count raises an alarm, which catches a job that ends `COMPLETE` while some documents failed to embed. A future Managed Knowledge Base uses the native `Type: MANAGED`, never a custom resource.

| What | Exact name |
|---|---|
| Index | `CfnVectorBucket`, `CfnIndex`, `storageConfiguration.type = 'S3_VECTORS'` in `infra/constructs/s3-vectors-kb-construct.ts` |
| Metadata budget | `checkBudget` (`ingestion/core/metadata.ts`), `METADATA_MAX_BYTES`; [D-25](../decision-log.md#d-25) |
| Non-filterable keys | `nonFilterableMetadataKeys`: `AMAZON_BEDROCK_TEXT`, `AMAZON_BEDROCK_METADATA`, `url`, `title`, `commit` |
| Text search | `AwsCustomResource` `TextSearchConfig` calls `UpdateMetadataConfiguration` on `AMAZON_BEDROCK_TEXT` |
| Index mode check | `pnpm run deploy:review`, `indexModeVerdict` in `scripts/deploy-production.ts` |
| Failed-document metric | `number_of_resources_failed` |
| Managed Knowledge Base | [ADR-0028](../adr/0028-every-knowledge-base-is-a-native-cloudformation-resource.md), AGENTS.md rule 12 |

## Diagrams of the sync

### The sync (`RagIngestionStack`)

The sync machines and the queue exist only when at least one source is configured. In order to keep the index in line with the pages, each source is imported on a schedule and then indexed. Each source has its own schedule, which starts the ImportSource step function (it imports the changed documents), and neither source waits for the other. When every project or space has been imported without a call that may still write, ImportSource sends an index request to an SQS queue (SQS is the AWS queue service) that both sources share, and a consumer Lambda starts a run of the IndexSource step function (it indexes the imported documents) for each request.

The source lock is a record in the DynamoDB system state table that locks the source, so that only one sync of that source runs at a time. A scheduled import skips while a running import or an active indexing job of its source holds the source lock.

For each source, an ImportSource execution imports and stores the documents and sends an index request, and an IndexSource execution then indexes them. ImportSource keeps the source lock in DynamoDB for IndexSource when it sends the request, and IndexSource takes the lock over. Failures show as an email for each failed run and as the freshness alarm for each source.

<div role="region" aria-label="The sync on AWS: 1 ImportSource execution and 1 IndexSource run per source, 1 shared queue, 1 Knowledge Base. Scroll horizontally to read the diagram." tabindex="0" style="overflow-x: auto;">
  <a href="../assets/diagrams/sync-architecture.svg"><img src="../assets/diagrams/sync-architecture.svg" alt="The sync on AWS: 1 ImportSource execution and 1 IndexSource run per source, 1 shared queue, 1 Knowledge Base. Each row runs from left to right: import, store, index request, indexing. Dashed boxes are executions. The DynamoDB box below the rows holds the source lock. The orange band marks where failures show: an email for each failed run and the freshness alarm for each source." style="width: 1900px; max-width: none;"></a>
</div>

To see every state of the 2 sync machines, read [Sync machines, state by state](#sync-machines-state-by-state).

### Sync resources

#### The sync machines and the importers

Each of the 2 sources has its own schedule, ImportSource execution, importer and cleanup Lambda, whereas the queue, the acceptance Lambda, IndexSource and the Knowledge Base are shared. The importers, the cleanup Lambdas and the Knowledge Base always exist, while the sync machines and their schedules exist only when a GitLab project or a Confluence space is configured. Each importer has its own reserved concurrency (a fixed number of runs that AWS keeps for that Lambda), set per source.

Each source has a schedule that starts ImportSource. The schedules are `DISABLED` until the Deployer sets the context setting `syncSchedulesEnabled=true`. When a schedule cannot start ImportSource, it puts the event on the schedule dead-letter queue, a queue that keeps events that failed to start.

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
graph TD
    subgraph lg["Source gitlab"]
        SCHG["EventBridge Scheduler - Schedule-gitlab, 03:00 and 12:00 UTC"]
        SFG["Step Functions ImportSource - execution for gitlab, 1 child per project, timeout"]
        LGL["Lambdas - GitLab importer and GitLab cleanup, 15 min each"]
    end
    subgraph lc["Source confluence"]
        SCHC["EventBridge Scheduler - Schedule-confluence, 03:00 and 12:00 UTC"]
        SFC["Step Functions ImportSource - execution for confluence, 1 child per space, timeout"]
        LCF["Lambdas - Confluence importer and Confluence cleanup, 15 min each"]
    end
    ACC["Lambda - acceptance, actions acquireImport and acceptIndexRequest, 30 s"]
    Q["SQS index request queue - SendIndexRequest of each ImportSource, DLQ after 5 receives"]
    CONS["Lambda consumer - batch 1, starts IndexSource run source-import id"]
    SFI["Step Functions IndexSource - 1 run per index request, timeout"]
    FIN["Lambda FinaliseResult - commit or release, 30 s"]
    KB["Bedrock Knowledge Base - 1 data source per prefix"]

    SCHG -->|"start"| SFG
    SCHC -->|"start"| SFC
    SFG -->|"ImportBatch,<br/>cleanup"| LGL
    SFC -->|"ImportBatch,<br/>cleanup"| LCF
    SFG -->|"AcquireImport"| ACC
    SFC --> ACC
    SFG --> Q
    SFC --> Q
    Q --> CONS -->|"start run"| SFI
    SFI -->|"AcceptIndexRequest"| ACC
    SFI -->|"StartIngestionJob,<br/>poll"| KB
    SFI -->|"FinaliseResult"| FIN
```

#### What the importers and the Knowledge Base use

The 2 importer Lambdas write the corpus and the state files to S3, and each call checks the source lock at its start and before every state write, which includes the write that precedes a batch of corpus writes. A batch already in flight finishes. The Knowledge Base reads the 2 indexed prefixes and writes the vectors.

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
graph LR
    subgraph ing["RagIngestionStack - owns the Corpus"]
        direction LR
        BUCK["S3 corpus bucket - gitlab/, confluence/ indexed, ingestion-state/ 1 state file per project or space, not indexed - versioned, old versions expire"]
        FRESH["DynamoDB SystemStateTable - Source lock and source records, Spend stop, counters"]
        VB["S3 vector bucket and index - float32, 1024 dims, cosine, full-text search on AMAZON_BEDROCK_TEXT"]
        TSC["AwsCustomResource TextSearchConfig - UpdateMetadataConfiguration"]
        KB["Bedrock Knowledge Base - VECTOR on S3_VECTORS, one data source per prefix, embedding model from embeddingModelArn"]
        LGL["Lambda - GitLab importer and cleanup, scope run plus GitLab adapter, 15 min"]
        LCF["Lambda - Confluence importer and cleanup, scope run plus Confluence adapter, 15 min"]
        GLT["Secrets Manager GitlabToken - read_api token, filled by hand"]
        CFT["Secrets Manager ConfluenceToken - email and token JSON, filled by hand"]
    end

    TSC -->|"turns on<br/>full-text search"| VB
    LGL -->|"changed bodies, metadata files,<br/>1 state file per project"| BUCK
    LCF -->|"1 state file per space"| BUCK
    LGL -.->|"reads the Source lock"| FRESH
    LCF -.-> FRESH
    KB --> VB
    KB --> BUCK
    LGL -.->|"read token"| GLT
    LCF -.->|"read token"| CFT
```

#### Alarms of the ingestion stack

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 220, "nodeSpacing": 25, "rankSpacing": 30, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
graph LR
    subgraph ing["RagIngestionStack - owns the Corpus"]
        direction LR
        LGL["Lambda - GitLab importer, scope run plus GitLab adapter, 15 min"]
        LCF["Lambda - Confluence importer, scope run plus Confluence adapter, 15 min"]
        SFN["Step Functions ImportSource - 1 execution per source, 12 hour timeout"]
        SFI["Step Functions IndexSource - 1 run per request, 24 hour timeout"]
        DLQ["SQS ScheduleDlq - a schedule that could not start ImportSource"]
        QDLQ["SQS IndexSourceDlq - a request the consumer could not start"]
        KB["Bedrock Knowledge Base - VECTOR on S3_VECTORS, one data source per prefix, embedding model from embeddingModelArn"]
        OPS["SNS OpsAlerts"]
    end

    LGL -.->|"errors,<br/>duration,<br/>held-back documents,<br/>unreadable project or space"| OPS
    LCF -.-> OPS
    SFN -.->|"failed import email,<br/>timed out, aborted"| OPS
    SFI -.->|"failed index email, timed<br/>out, aborted, stale<br/>freshness, queue age"| OPS
    DLQ -.-> OPS
    QDLQ -.-> OPS
    KB -.->|"documents failed<br/>in an ingestion<br/>job"| OPS
```

### Sequence: document ingestion

In order to follow a sync in detail, the diagrams below take one scheduled run for one source, GitLab or Confluence. Each schedule starts an ImportSource execution, and its input names the source. A Distributed Map (a Step Functions state that runs many child executions) runs a child execution for each project or space, and each child execution calls the importer Lambda, which reads one project or space and writes the changed documents to S3 in one scope run, the shared import routine for one project or space. When every project or space has been imported without a call that may still write, ImportSource sends an index request to the shared SQS queue, and the consumer Lambda starts a run of the IndexSource step function for each request.

The source lock names its owner, either the import run or the index run, and it expires a fixed time after the import start. When IndexSource starts, its first step, `AcceptIndexRequest`, moves the source lock to the index run, and the expiry moves to a fixed time after the IndexSource start. A scheduled import that finds the source locked skips it and sends no email. To see the full design, including the Bedrock limit of 1 active ingestion job per Knowledge Base, read [The ingestion path, end to end](#the-ingestion-path-end-to-end), and for the failure cases read [the failure modes](failure-modes.md).

IndexSource retries a refused start of the Bedrock ingestion job 3 times, 300 s apart, and if the start still fails, IndexSource sends an email. It then releases the source lock, unless the outcome is unknown or a job of its own data source is active, in which case it keeps the lock (see [the outcomes of FinaliseResult](#the-outcomes-of-finaliseresult)).

In order to stop citing content that has been withdrawn, the Confluence importer lists the pages that carry the deprecated label in each space, and when a newer version of a stored document is held back, the scope run marks the document as deprecated in its stored metadata file (the small file stored next to each document), so the retrieval filter drops that document from answers.

#### ImportSource locks the source or skips

`AcquireImport` has 3 endings: the run
continues, skips with no email, or fails with an email when the acceptance Lambda itself fails.

```mermaid
%%{init: {"sequence": {"wrap": true, "width": 130, "actorMargin": 30, "messageMargin": 25}}}%%
sequenceDiagram
    participant EB as EventBridge Scheduler
    participant EA as ImportSource
    participant AC as Acceptance Lambda
    participant DDB as DynamoDB source lock and source record
    participant SNS as SNS OpsAlerts

    EB->>EA: Schedule-n starts 1 execution - source n
    EA->>EA: SelectSource - the projects or spaces, concurrency and limits are fixed at synth
    EA->>AC: AcquireImport - scheduled lock check
    AC->>DDB: conditional put of lock#n, owner import#run, expiry 45,000 s
    alt previous execution still running, or a source indexing job is active
        EA->>EA: Skipped - no email
    else source lock taken
        Note over EA: the projects or spaces follow in the next diagram
    else the acceptance Lambda fails after 3 retries
        EA->>DDB: Release - only if this run is the owner
        EA->>SNS: NotifyFailure - email RAG sync: import failed, then ImportFailed
    end
```

#### ImportProjectsOrSpaces runs a child execution per project or space

Each child execution calls the importer Lambda until it answers complete or failed. If the importer returns an answer the state machine does not recognise, or fails after the throttle retries, the child reports that a call may still write, and the parent execution waits before it releases the source lock.

```mermaid
%%{init: {"sequence": {"wrap": true, "width": 130, "actorMargin": 30, "messageMargin": 25}}}%%
sequenceDiagram
    participant EA as ImportSource
    participant CH as Child execution of 1 project or space
    participant EX as Importer Lambda - scope run plus adapter

    EA->>CH: ImportProjectsOrSpaces - Distributed Map, at most sourceImport.n.concurrency children at once
    loop until the importer returns complete or failed
        CH->>EX: ImportBatch - source, project or space, owner
        EX-->>CH: more, retry, complete or failed
        alt retry
            CH->>CH: WaitForRetryAfter - retryAfterSeconds, then the next call
        else more
            CH->>CH: the next call
        end
    end
    alt complete with partial, or failed with ListingUnavailable or DocumentReadFailed
        CH-->>EA: ReturnImportResult - project or space, status, partial or error
    else an error after the throttle retries, or a result the Choice does not accept
        CH-->>EA: ReturnUnsafeWrites - status unsafe, a call may still write
    end
```

#### An importer call works on one project or space

When the importer Lambda starts a call, it first checks the source lock in DynamoDB, then reads the state file of the project or space from S3 and marks itself there as the owner (the owner mark, the entry in the state file that shows which importer call is working on that project or space), and then moves the in-flight documents of a call that died to be fetched again. The call then ends in one of the ways below.

```mermaid
%%{init: {"sequence": {"wrap": true, "width": 170, "actorMargin": 25, "messageMargin": 22}}}%%
sequenceDiagram
    participant EX as Importer Lambda - scope run plus adapter
    participant SRC as GitLab or Confluence API
    participant S3 as S3 corpus and state files
    participant DDB as DynamoDB source lock and source record

    EX->>DDB: read lock#n - LockLost if another owner, expired or draining
    EX->>S3: read ingestion-state/n/project-or-space.json with its ETag - a live owner mark of another call is ScopeOwned
    opt nothing is left to do
        EX-->>EX: return complete with 0 writes
    end
    EX->>S3: with in-flight keys or work - take the owner mark, conditional write, in-flight keys of a dead call move to refetch
    EX->>SRC: list the changes of this project or space only, or resume the saved listing
    opt Confluence -
        EX->>SRC: list the space's content labels, then the pages labelled deprecated
    end
    Note over EX,S3: removals and changed documents are handled in batches, as the next diagram shows
    alt the time margin is reached
        EX->>S3: save the listing, clear the owner mark
        EX-->>EX: return more
    else the source asks for a wait
        EX-->>EX: return retry with retryAfterSeconds
    else the project or space cannot be listed
        EX-->>EX: return failed - ListingUnavailable, the project or space is unreadable
    else a listed document cannot be read
        EX-->>EX: return failed - DocumentReadFailed, the import is incomplete
    else every document is handled
        EX->>S3: move the cursor, drop the listing, clear the owner mark
        EX-->>EX: return complete - partial or not
    end
```

#### The scope run handles each batch of up to 25 documents

The owner check comes before each batch, so a call that
lost the source lock writes nothing more. A document that fails a check is held back, not written.

```mermaid
%%{init: {"sequence": {"wrap": true, "width": 170, "actorMargin": 25, "messageMargin": 22}}}%%
sequenceDiagram
    participant EX as Importer Lambda - scope run plus adapter
    participant SRC as GitLab or Confluence API
    participant S3 as S3 corpus and state files
    participant DDB as DynamoDB source lock

    loop each batch of documents
        EX->>SRC: read each document
        alt not UTF-8, or metadata file malformed or over the metadata budget
            EX->>EX: hold the document back, log RAG_INGEST_HELD_BACK
            opt an older version is stored -
                EX->>S3: set deprecated true in its stored metadata file
            end
        end
        EX->>DDB: check the owner of lock#n - LockLost stops the call
        EX->>S3: write the state file with the batch's keys as in-flight
        EX->>S3: put body and metadata file with a condition, only if SHA changed
        EX->>S3: write the state file - new versions, SHA and ETag values, in-flight emptied
    end
```

#### ImportSource cleans up, then sends the index request or fails

When every child execution of the Map has ended, the run checks whether any child reported that an importer call may still write. If one did, the run goes to the failure path, waits for the fixed drain period (960 s) so that any call that may still write has ended, and then releases the source lock. Otherwise it cleans up removed content and then picks one of 3 endings. On some failure paths the run waits for the drain period before it releases the source lock; on others it releases the lock at once. To see every ending, read the [ImportSource state diagram](#importsource).

- When no importer call may still write, ImportSource sends an index request, whether the import is complete or incomplete. The request has 5 keys: `source`, `importId`,
  `snapshotCapturedAt`, `importComplete` and `partial`. ImportSource then ends, and IndexSource becomes the owner of the same
  source lock.
- A listed document that cannot be read makes the import incomplete and sends no email. The request carries
  `importComplete=false`, so the Last complete sync does not move.
- Cleanup skips a removed project or space when another call holds a live owner mark, and `deferred` counts those skips. A value over 0 fails the run as `CleanupDeferred` and drains.
- An unreadable project or space keeps its documents, and the import completes with `partial=true`.
- When every project or space is unreadable, the import fails with `ListingUnavailable`.
- If ImportSource cannot send the index request after 3 tries with the same message, it releases the source lock, sends the "import failed" email and ends as failed. If the request did reach the queue, the consumer starts IndexSource, whose `AcceptIndexRequest` step finds the source lock gone and fails with `LockLost`, which sends a second email, "index failed".

#### The consumer starts IndexSource, which owns the source lock and runs the ingestion job

When the queue holds an index request, the consumer Lambda starts an IndexSource run, which checks the request, starts the Bedrock ingestion job and polls it every 60 s until it ends.

```mermaid
%%{init: {"sequence": {"wrap": true, "width": 170, "actorMargin": 25, "messageMargin": 22}}}%%
sequenceDiagram
    participant Q as SQS index request queue
    participant CO as Consumer Lambda
    participant IS as IndexSource
    participant AC as Acceptance Lambda
    participant DDB as DynamoDB source lock
    participant KB as Bedrock Knowledge Base

    Q->>CO: 1 message, batch 1 - the index request
    CO->>IS: start run source-import id - a duplicate request starts nothing new
    IS->>AC: AcceptIndexRequest - check the request, move lock#n from import#id to index#name
    Note over IS,AC: LockLost, RequestRejected or a Lambda error after 3 retries - Notify, IndexFailed
    IS->>KB: StartIngestionJob - ClientToken SHA-256 of the run name
    Note over IS,KB: Conflict, ServiceQuotaExceeded or Throttling - native retry 3 times, 300 s apart. Any start error that remains goes to FinaliseResult
    IS->>DDB: RecordIndexJob - save indexJobId on lock#n
    Note over IS,DDB: a failed save - Notify, IndexFailed, the lock is kept
    loop until terminal - no poll limit
        IS->>IS: WaitJob - 60 s
        IS->>KB: GetJob - a transient error waits for the next poll, any other error goes to FinaliseResult
    end
    Note over IS,KB: the job ended - FinaliseResult decides the outcome
```

To see what each ending of the job does to the Last complete sync, the source lock and the email, read [The outcomes of FinaliseResult](#the-outcomes-of-finaliseresult).

### Data flow: a document becomes a retrievable chunk

In order to make a GitLab Markdown file searchable, the importer reads the file when its content has changed and writes it, with its metadata file, to S3. The Knowledge Base then splits the text into chunks and turns each chunk into a vector. When a newer version of a stored document is held back, the scope run marks the document `deprecated: true` in its metadata file, and at question time the retrieval filter drops that document. To see each stage, read [Stages 1 to 4 of the RAG pipeline](#stages-1-to-4-of-the-rag-pipeline) on this page and [Stages 5 to 8](answering.md#stages-5-to-8-of-the-rag-pipeline) on the Answering page. To follow one sample page through these stages, read [From a sample document to a cited answer](code-tour.md#from-a-sample-document-to-a-cited-answer) in the code tour. To see where personal data flows, read [Personal data and retention](data-flow-inventory.md).

### Sync machines, state by state

In order to show every state of the 2 sync step functions, ImportSource and IndexSource, each box in the 2 flowcharts uses the name of a state in the synthesised definition, which is the name the AWS console shows. The CDK construct ids are `ImportSource` and `IndexSource`.

- ImportSource runs an execution for each source. Its input names the source, and it has a timeout. It has 15 top-level states, and its child execution has 5 states.
- IndexSource runs a run for each index request, with a timeout. It has 10 states.

<div role="region" aria-label="The import phase on AWS: 1 ImportSource execution per source, 1 child per project or space, the S3 corpus and the 3 endings. Scroll horizontally to read the diagram." tabindex="0" style="overflow-x: auto;">
  <a href="../assets/diagrams/sync-import.svg"><img src="../assets/diagrams/sync-import.svg" alt="The import phase on AWS: 1 ImportSource execution per source, 1 child per project or space, the S3 corpus and the 3 endings" style="width: 1900px; max-width: none;"></a>
</div>

#### ImportSource

Solid arrows are the normal path; dotted arrows are caught errors. The machine has 3 endings: `Skipped` and `RequestSent` succeed, and `ImportFailed` follows a failure and an email.

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 200, "nodeSpacing": 30, "rankSpacing": 40, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TD
  SS["SelectSource"] --> AI["AcquireImport<br/>acceptance Lambda"]
  AI --> AQ{"Acquired?"}
  AQ -->|no| SK(["Skipped<br/>no email"])
  AQ -->|yes| MAP["ImportProjectsOrSpaces<br/>Distributed Map, 1 child per project or space"]
  MAP --> IS{"ImportSafe?"}
  IS -->|a child unsafe| MD["MarkDraining<br/>draining and drainUntil on lock#n"]
  IS -->|no child unsafe| CL["CleanupRemovedContent<br/>cleanup Lambda, no round cap"]
  CL --> IR{"ImportResult?"}
  IR -->|cleanup more| CL
  IR -->|cleanup done,<br/>a removed scope deferred| MD
  IR -->|safe| SR["SendIndexRequest<br/>SQS"]
  IR -->|every project or space unreadable,<br/>or invalid result| RL["Release<br/>delete lock#n if owner"]
  SR --> RS(["RequestSent<br/>lock kept for IndexSource"])
  MD --> DR["DrainBeforeRelease<br/>wait for the drain"] --> RL
  RL --> NF["NotifyFailure<br/>RAG sync: import failed"] --> IF(["ImportFailed"])
  AI -.error.-> RL
  MAP -.Map Run failed.-> MD
  CL -.error.-> MD
  SR -.send failed after 3 retries.-> RL
  MD -.error - no wait, no release,<br/>lock kept to expiry plus the drain.-> NF
```

#### The ImportSource child execution

`ImportProjectsOrSpaces` starts a child execution for each
project or space. Each child execution calls the importer until it gets a final answer. It has 2 endings, and the parent execution drains
when any child ends in `ReturnUnsafeWrites`, because a call may still write.

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 200, "nodeSpacing": 30, "rankSpacing": 40}}}%%
flowchart TD
  IB["ImportBatch<br/>importer Lambda"] --> IC{"ImportComplete?"}
  IC -->|more| IB
  IC -->|retry| WR["WaitForRetryAfter"] --> IB
  IC -->|complete, or failed ListingUnavailable<br/>or DocumentReadFailed| RIR(["ReturnImportResult"])
  IC -->|anything else| RU(["ReturnUnsafeWrites"])
  IB -.error after throttle retries.-> RU
```

<div role="region" aria-label="The index phase on AWS: the index request queue, 1 IndexSource run per request, the Bedrock ingestion job and the FinaliseResult outcomes. Scroll horizontally to read the diagram." tabindex="0" style="overflow-x: auto;">
  <a href="../assets/diagrams/sync-index.svg"><img src="../assets/diagrams/sync-index.svg" alt="The index phase on AWS: the index request queue, 1 IndexSource run per request, the Bedrock ingestion job and the FinaliseResult outcomes" style="width: 1900px; max-width: none;"></a>
</div>

#### IndexSource

The consumer Lambda starts a run for each index request. `Finished?` sends an ended job (COMPLETE, FAILED
or STOPPED) to `FinaliseResult`, then reads its outcome. An error before the job exists, or a failed save of the job id, goes straight to `Notify`. A start or status error goes to
`FinaliseResult`, which decides whether the source lock is released or kept.

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 200, "nodeSpacing": 30, "rankSpacing": 40}}}%%
flowchart TD
  AR["AcceptIndexRequest<br/>acceptance Lambda: lock import# to index#"] --> SJ["StartIngestionJob<br/>retry Conflict, Quota, Throttling 3 x 300 s"]
  SJ --> RJ["RecordIndexJob<br/>indexJobId on lock#source"]
  RJ --> WJ["WaitJob 60 s"] --> GJ["GetJob"] --> FN{"Finished?"}
  FN -->|job running| WJ
  FN ---->|job ended| FR["FinaliseResult<br/>FinaliseResult Lambda"]
  SJ -.start error.-> FR
  GJ -.transient error.-> WJ
  GJ -.other error.-> FR
  FR --> FN
  FN -->|indexed, superseded,<br/>import incomplete| DN(["Done"])
  FN -->|any other outcome| NT["Notify<br/>RAG sync: index failed"]
  AR -.error - LockLost, RequestRejected.-> NT
  RJ -.error, lock kept.-> NT
  FR -.Lambda error.-> NT
  NT --> FL(["Failed: IndexFailed"])
```

#### The outcomes of FinaliseResult

IndexSource sends the job status and the index request to the FinaliseResult Lambda. Only the first row moves the Last complete sync: one `TransactWriteItems` call puts the source item, which holds `snapshotCapturedAt`, `indexedAt`, `jobId` and `partial`, and deletes the lock item if this run is the owner.

After the commit, the Lambda publishes the metric `LastCompleteSyncUpdated`; if the publish fails, the run still succeeds.

When the lock is kept, the next scheduled `AcquireImport` makes one Bedrock read and then takes the source lock back from the earlier run (see [The source lock](#the-source-lock)).

When the FinaliseResult Lambda itself fails after 3 retries, IndexSource sends the email and keeps the lock.

| Input | Outcome | Source lock | Email | Run ends |
|---|---|---|---|---|
| Job COMPLETE, 0 failed documents, import complete | `indexed`: Last complete sync written | deleted | no | `Done` |
| The same, but a newer import is already recorded | `superseded` | released | no | `Done` |
| Job COMPLETE, 0 failed documents, import incomplete | `released`, `importIncomplete` | released | no | `Done` |
| Job FAILED or STOPPED | `released`, `jobFailed` | released | yes | `Failed` |
| Job COMPLETE with failed documents | `released`, `documentsFailed` | released | yes | `Failed` |
| Definitive start error, no active job on this source's data source | `released`, `startRejected` | released | yes | `Failed` |
| Definitive start error, a job is active on this data source | `retained`, `activeJob` | kept | yes | `Failed` |
| Uncertain start error | `retained`, `uncertainStart` | kept | yes | `Failed` |
| Unreadable job status | `retained`, `unreadableStatus` | kept | yes | `Failed` |
| The data source cannot be inspected | `retained`, `inspectionFailed` | kept | yes | `Failed` |

#### The source lock

Each source has one source lock, a record in the DynamoDB system state table that names the run that owns it. To see each transition and the expiries, read [The source lock and its recovery](#the-source-lock-and-its-recovery) above.

```mermaid
stateDiagram-v2
  [*] --> Free
  Free --> Import: AcquireImport
  Import --> Index: AcceptIndexRequest
  Import --> Draining: MarkDraining, an importer call may still run
  Import --> Free: Release at once, invalid or all-unreadable result, or send failed
  Draining --> Free: Release after 960 s
  Index --> Free: FinaliseResult commits or releases
  Index --> Index: outcome unknown, lock kept, 1 email
  Import --> Import: a new run takes over after expiry plus 960 s
  Draining --> Import: a new run takes over after drainUntil
  Index --> Import: a new run takes over, no active job
  Import: Import, owner import#run
  Draining: Draining, draining true and drainUntil set
  Index: Index, owner index#run
```

#### Alarms that watch the sync machines

In order to be told when a sync machine fails or stops, we set these alarms. To see the rest of the design in words, read [the ingestion path](#the-ingestion-path-end-to-end).

- `FinaliseResult` publishes a metric of the last complete sync after the commit; if the publish fails, the run still succeeds. The freshness alarm of each source fires when that metric stops. That alarm covers a failed, timed-out, aborted, incomplete or often skipped run, and a schedule that never fired.
- Separate alarms watch each machine's timed-out and aborted runs, the schedule dead-letter queue, the age of the oldest request in the queue and the queue's dead-letter queue. A failed ImportSource run sends its own email, so it has no failed-run alarm. The timed-out ImportSource alarm means the 12 h timeout.

## Where the exact names live

| Section | Exact names |
|---|---|
| Sequence: document ingestion | The ImportSource input is `{"source":"n"}`. The scope run is `ingestion/core/scope-run.ts`. The source lock is `lock#n`, and its owner is `import#<run>` or `index#<run>`. The start call is `StartIngestionJob`. The label is `deprecated`, and the stored metadata is `deprecated: true` in the `.metadata.json` file. An unreadable project or space keeps its documents (D-74). |
| Sync machines, state by state | Constructs: `infra/constructs/import-machine.ts`, `infra/constructs/import-batch-steps.ts` and `infra/constructs/index-machine.ts`. Metric `LastCompleteSyncUpdated`, log line `RAG_SYNC_METRIC_FAILED`, alarms `IndexSourceSourceFreshnessAlarmgitlab` and `IndexSourceSourceFreshnessAlarmconfluence`. Bedrock reads are `GetIngestionJob` and `ListIngestionJobs`. The index request fails with `LockLost`. The lock moves from `import#<importId>` to `index#<name>`. The consumer run name is `<source>-<import id>`. The redrive denial is `SyncNoRedrive`. The sync design is [D-265](../decision-log.md#d-265). |
| Mermaid check | `pnpm run lint:mermaid` (`scripts/lint-mermaid.mjs`) checks every diagram on this page. |
