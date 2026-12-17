# Failure modes: document path

In order to keep the index in line with the pages, the sync copies the configured pages into the corpus and indexes them, and it can fail anywhere from the schedule to the last complete sync. On this page we list each of those failures, D1 to D7, with what the system does then, what the Owner sees and how we probe the failure on the dev deployment. Each failure has a stable id in its heading, which other pages and tickets cite.

Under each stage, a table gives for each failure what users see, what reports it, its probe and any gap, where a gap is a risk that nothing covers yet. The gap types and the severity levels are explained in [how to read the failure pages](failure-modes.md#failure-ids-table-columns-and-severity).

Each source (`gitlab`, `confluence`) runs on its own, and a failure in one source never stops the other source. One execution of the ImportSource step function runs per schedule, and then one run of the IndexSource step function follows each index request. To see why we put a queue between the 2 step functions, read [ADR-0022](../adr/0022-each-source-import-ends-with-a-queued-index-request.md). To see how the sync works when nothing fails, read the [Importing and indexing page](importing-and-indexing.md#the-ingestion-path-end-to-end), and to see the states of each step function, see [Sync machines, state by state](importing-and-indexing.md#sync-machines-state-by-state). The names we use here are the names that the AWS console shows.

## How a source run ends

A source run ends in one of several ways, and each ending decides what happens to the source lock, the item in SystemStateTable that says which run owns a source. To see the lock itself, its fixed expiry and its recovery, read [the source lock and recovery](importing-and-indexing.md#the-source-lock-and-its-recovery) on the Importing and indexing page.

ImportSource first takes the source lock for its run (below, "the machine" means the ImportSource step function), and then imports each project or space in its own child execution, which calls the importer Lambda, the code that copies documents from the source into S3. A failed import ends in one of 3 ways. Each way sends one email, "RAG sync: import failed", and ends in the state `ImportFailed`.

- When an importer call can still run, the machine waits, then releases: it marks the lock as draining, waits 960 s and then deletes it. The wait of 960 s is the 900 s importer Lambda timeout plus 60 s. The machine waits in 4 cases:
    - a child execution returned `unsafe` (an importer Lambda error or timeout);
    - cleanup skipped a removed project or space that another call still holds (`CleanupDeferred`);
    - the Map state that runs the child executions failed;
    - the cleanup failed.
- When no importer call can still run, the machine releases at once and deletes the lock with no wait. It releases at once in 4 cases:
    - taking the lock failed;
    - every project or space was unreadable (`ListingUnavailable`);
    - the result was malformed (`InvalidImportResult`);
    - sending the index request failed after 3 retries (4 attempts).

    An `unsafe` answer of a child execution carries the same error name, `InvalidImportResult`, but it waits and then releases, as in the first bullet.
- When marking the lock as draining fails, the machine keeps the lock: it neither waits nor releases, and its email names the original error and says that this step failed. The lock stays held until its expiry plus 960 s.

A usable import sends one index request, keeps the source lock for IndexSource and ends in `RequestSent`. An unread document does not stop the request, but the request then says that the import is incomplete. To see these endings state by state, see [ImportSource, state by state](importing-and-indexing.md#importsource).

IndexSource takes the same lock over from the import. It then starts one ingestion job, records the job id, polls the job every 60 s and ends in FinaliseResult, the step that records the result. A failure sends one email, "RAG sync: index failed", and ends in the state `Failed` (error `IndexFailed`). To see these endings, see [IndexSource, state by state](importing-and-indexing.md#indexsource), and for the lock and the email of each outcome, see [the outcomes of FinaliseResult](importing-and-indexing.md#the-outcomes-of-finaliseresult).

A machine that reaches its timeout stops in any state, and no email goes out. The diagrams do not show this case. The lock then stays until its fixed expiry: 45,000 s from the ImportSource start, or 86,400 s from the IndexSource start. An unknown outcome is one of `uncertainStart`, `unreadableStatus`, `activeJob` or `inspectionFailed` (D6.2a).

| What | Where it lives |
|---|---|
| The lock owners | `lock#<source>` held by `import#<run>`, then `index#<run>` |
| ImportSource states | `AcquireImport`, `MarkDraining`, `DrainBeforeRelease`, `Release`, `SendIndexRequest`, `NotifyFailure`, `RequestSent` in `import-machine.ts` |
| IndexSource states | `AcceptIndexRequest`, `RecordIndexJob`, `FinaliseResult`, `Notify`, `Failed` in `index-machine.ts` |
| The lock expiries | `IMPORT_LOCK` and `INDEX_LOCK` in `sync-timing.ts` |
| The incomplete import | `importComplete: false` in the index request |

## When the next import can run

After a failed run, the state of the source lock decides when a later ImportSource run can take the source again. The lock ends in one of 3 states:

- The lock is released, at once or after the wait, and the next schedule imports.
- The import lock is kept, because marking the lock as draining failed, the 12 h timeout passed, or a person stopped the run. The next import runs only after the expiry plus 960 s, which is about 12 h 46 min after the failed run started. The schedules run at 03:00 and 12:00 UTC, so the sync usually resumes with the 03:00 UTC run of the next day.
- The index lock is kept, because the outcome is unknown, recording the job failed, the run timed out or a person stopped it. The next schedule reads Bedrock once and takes the source when no ingestion job of that data source is active.

A run that finds the lock held ends in `Skipped` and sends no email. To see what to check or do first for each email, read [Sync failure emails](../RUNBOOK.md#sync-failure-emails) on the alarms page.

## Why an unread document keeps the last complete sync from moving

One unreadable document, in one project or space, makes the index request of the whole source say that the import is incomplete (D4.3). The job still runs and indexes the new content, but the last complete sync of that source does not move, run after run, until the file reads again. No email goes out, and only the freshness alarm of the source (`IndexSourceSourceFreshnessAlarm<source>`) shows it.

## Index age and sync results

What a source run leaves behind decides what the answers say about the index. A missing, partial, old or unreadable last complete sync does not block answering; instead, the answer carries the index age and completeness, and the chat UI warns the reader. A failed status read reports an unknown age and writes its raw failure message to the audit record.

How a source run ends decides its last complete sync, and only some endings count as verified:

- The run records a last complete sync, which counts as verified, only when the ingestion job it started reached `COMPLETE` with 0 document failures and the importer reported a complete import.
- When a listed file cannot be read, the run indexes what it could read, releases the source lock and leaves the last complete sync alone, and it sends no email. This repeats for at most 2 runs. In the 3rd failed run, the importer holds the file back, and the import then counts as complete with `partial: true`, as the held-back case below describes. The source freshness alarm goes into alarm first, and after `indexWarnAfterHours`, the index reports `stale: true`.
- When the run fails, through a failed import, a failed or partly failed job, a rejected start or a kept lock, it moves nothing and sends one email. You will find these emails in [Sync failure emails](../RUNBOOK.md#sync-failure-emails).
- When a project or space cannot be listed at all, for example after a 404, a 403, or a revoked token for that one project, that project or space is marked unreadable and keeps every document. The run completes, and the last complete sync advances with `partial: true`. Its old text keeps answering with `stale: false`, and only `index.partial` and the stale-project metric of the source show the problem.
- When no project or space of the source can be listed, the run fails with `ListingUnavailable` and sends one email, and the last complete sync does not advance. After `indexWarnAfterHours`, the answers report a stale index.
- When a document is held back, the run completes, and the last complete sync advances with `partial: true`. Retrieval drops that document, as the table under [Withdrawn content](../operations.md#withdrawn-content) shows. `partial` stays true until the document is fixed at the source, and the held-back metric shows which source. To see the causes, and when the importer reads each held-back document again, read [Failures and held-back documents](importing-and-indexing.md#failures-and-held-back-documents).
- When a call finds the keys of a batch that was writing when an earlier call died, it fetches those keys again and writes them. It deletes nothing and does not block indexing. There is no alarm and no action, and the recovery log line shows that a crash happened.

??? example "How each ending moves the last complete sync"

    ```mermaid
    stateDiagram-v2
      [*] --> RunEnds
      RunEnds --> Verified: job COMPLETE with 0 document failures, and a complete import
      RunEnds --> VerifiedPartial: a project or space unreadable, or a document excluded
      RunEnds --> NotMovedNoEmail: a listed file could not be read
      RunEnds --> NotMovedEmail: import failed, job failed, documents failed, start rejected, or lock kept
      VerifiedPartial: Verified, partial true
      NotMovedNoEmail: Not moved, no email
      NotMovedEmail: Not moved, 1 email
      NotMovedNoEmail --> Stale: after indexWarnAfterHours
      NotMovedEmail --> Stale: after indexWarnAfterHours
      Verified --> [*]
      VerifiedPartial --> [*]
      Stale --> [*]
    ```

| What | Where it lives |
|---|---|
| The response fields | `index: { updatedAt, stale, partial }`; `indexReadError` in the audit record |
| The metrics | `StaleProjects-<source>`, `HeldBackDocuments-<source>` |
| The recovery line | `RAG_INGEST_RECOVERED`, which names the scope and the keys |
| The indexing job and the lock release | `infra/constructs/index-machine.ts` |

## The summary log line of a scope run

Each scope run, the import of one project or space, ends with one summary log line. It holds paths, ids and counts, and never document text. It records the result of the run, the number of calls and 429 answers, the rate left, how much state was kept, and how many documents were written, removed, unread or held back.

| What it records | Fields of `RAG_INGEST_SCOPE_DONE` |
|---|---|
| The scope | `source`, `projectOrSpace` |
| The result | `status`, plus `partial`, `retryAfterSeconds` or `error` |
| The calls | `calls`, `http429`, `rateRemaining` |
| The state | `stateBytes` |
| The documents | `written`, `removed`, `unread`, `heldBack` |

## Which error fails a source

The sync machines have no failed-run alarm, so the email is the signal, and its `error` says what failed. The [Sync failure emails](../RUNBOOK.md#sync-failure-emails) tables on the alarms page list every `error` that fails a source, with its source lock state and what to check or do first. The table below covers the errors that the failures on this page explain.

| Error (row) | ImportSource end | IndexSource end | Source lock | Email | Alarm |
|---|---|---|---|---|---|
| Another owner holds the source (D2.1) | `Skipped` | Not started | Stays with its owner | none | Freshness alarm if it repeats |
| Every project or space unreadable, for example a rejected token (D3.1) | `ImportFailed`, `ListingUnavailable` | Not run | Released at once, no wait | import failed | `<Source>ImportStaleProjectAlarm` |
| Importer Lambda error or timeout (D2.4, D3.8, D5.2) | `ImportFailed` | Not run | Draining, released after 960 s | import failed | `<Source>ImportErrorsAlarm` |
| Cleanup error or deferred cleanup (D3.5) | `ImportFailed` | Not run | Draining, released after 960 s | import failed | none |
| `AcquireImport` error (D2.3) | `ImportFailed` | Not run | Released at once | import failed | none |
| `SendIndexRequest` failed (D2.6) | `ImportFailed` | Not run | Released at once | import failed | none |
| `MarkDraining` failed (D2.5) | `ImportFailed` | Not run | Kept until expiry plus 960 s | import failed, names the original error and `MarkDraining` | none |
| One project or space unreadable, others fine (D3.2) | `RequestSent`, `partial: true` | Commits | Deleted by the commit | none | `<Source>ImportStaleProjectAlarm` |
| One file cannot be read (D4.3) | `RequestSent`, `importComplete: false` | Job runs, no commit | Released | none | Freshness alarm after about 22 h |
| Start rejected, no active job (D6.1) | - | `Failed` (`IndexFailed`), `startRejected` | Released | index failed | none |
| Job `FAILED` or `STOPPED`, or failed documents (D6.2) | - | `Failed` (`IndexFailed`) | Released | index failed | `S3VectorsKbKbIngestionFailureAlarm` for failed documents |
| Outcome unknown (D6.2a) | - | `Failed` (`IndexFailed`) | Kept for the next schedule | index failed | none |
| `RecordIndexJob` failed (D6.2b) | - | `Failed` (`IndexFailed`) | Kept for the next schedule | index failed | none |
| A newer import is already recorded (D7.5) | - | `Done` | Released | none | none |
| 12 h or 24 h machine timeout (D1.2) | Timed out | Timed out | Kept until its fixed expiry | none | `ImportSourceTimedOutExecutionsAlarm`, `IndexSourceTimedOutExecutionsAlarm` |

| What | Where it lives |
|---|---|
| The alarms of both step functions | `executionAlarms` in `ops-alarm.ts` |

## D1. Schedule (EventBridge Scheduler and Step Functions)

We run one EventBridge Scheduler schedule per source, and each schedule starts ImportSource at 03:00 and 12:00 UTC. The schedules run only when they are enabled in the settings. ImportSource runs one child execution per project or space, and one SQS queue joins the 2 step functions, with a consumer Lambda that starts IndexSource.

### D1.1 The schedule cannot start ImportSource

A missing permission or target stops the start. The scheduler retries 2 times within 1 h and then puts the event in its dead-letter queue. No sync runs, so the index age grows, and later every answer reports a stale index.

### D1.2 A machine reaches its timeout

ImportSource stops at 12 h and IndexSource at 24 h, and for IndexSource the cause is an ingestion job that never ends. The timeout ends the run when nothing else does, and because a machine cannot catch its own timeout, no email goes out. The source lock stays until its fixed expiry, which is 45,000 s from the ImportSource start or 86,400 s from the IndexSource start. The source is not refreshed, and later runs skip it until recovery is safe (D2.2). A first import that runs out of time resumes from its state files.

### D1.3 A run is stopped by hand

When a run is stopped, the source lock and the old last complete sync stay. A stopped IndexSource leaves its ingestion job running, and nothing stops that job for you. Users see the same as in D1.2.

### D1.4 One source fails, the other carries on

Each source is its own ImportSource execution, and each index request is its own IndexSource run, named `<source>-<import id>`. Therefore the failed source ends on its own failure path. Only that source keeps its old last complete sync and later shows the stale warning, and one email names the source.

### D1.5 A failed run is not redriven

A redrive resets the machine timeout, so the fixed lock expiry could pass while the run still works. Therefore we attach a managed policy that denies redrive on both step functions and on the Map child executions to the roles that carry it, and we start a new run instead.

| Row | Users see | Reported by | Probe | Gap |
|---|---|---|---|---|
| D1.1 | `index.stale: true` later | `ImportSourceScheduleDlqAlarm` first, then `IndexSourceSourceFreshnessAlarm<source>` | No safe trigger on the shared account. After the next scheduled run, read the depth of the `ScheduleDlq` queue with `aws sqs get-queue-attributes`. | none |
| D1.2 | The stale warning later | `ImportSourceTimedOutExecutionsAlarm` or `IndexSourceTimedOutExecutionsAlarm` | No practical trigger on dev | none |
| D1.3 | As D1.2 | `ImportSourceAbortedExecutionsAlarm` or `IndexSourceAbortedExecutionsAlarm` | R5, then `aws stepfunctions stop-execution --execution-arn <arn>`. A second start must end in `Skipped`. | none |
| D1.4 | The stale warning for that source only | One email, and the freshness alarm of that source only | R4 with both sources configured. Then start a Confluence run with `--input '{"source":"confluence"}'`. `aws dynamodb get-item --table-name "$STATE" --key '{"pk":{"S":"source#confluence"}}'` shows a new `indexedAt`. | none |
| D1.5 | Nothing | `AccessDenied` on the redrive | `aws stepfunctions redrive-execution` as a role with the policy attached gives `AccessDenied` | Design, Low: the deny works only on the roles that the deployer attached it to |

| Failure | Where it lives |
|---|---|
| Settings and the queue | `syncSchedulesEnabled`; `import-batch-steps.ts` (child executions); [D-133](../decision-log.md#d-133) and ADR-0022 (the queue) |
| D1.1 | `CfnSchedule` and `ScheduleDlq` in `import-machine.ts`; the queue `ImportSource/ScheduleDlq` |
| D1.2 | `IMPORT_LOCK` and `INDEX_LOCK` in `sync-timing.ts`; `executionAlarms` in `ops-alarm.ts` |
| D1.4 | `sync-alarms.architecture.test.ts`, `sync-machines.architecture.test.ts` |
| D1.5 | the `SyncNoRedrive` policy, which denies `states:RedriveExecution`; `sync-machines.architecture.test.ts`; the policy step in [3. Hand over](../deploy/hand-over.md#create-the-owners-aws-role) |

## D2. Source lock

The source lock is one item in SystemStateTable that says which run owns a source, and the [domain model](../domain-model.md) defines it. To see how a run takes the lock, hands it over and recovers it, read [the source lock and recovery](importing-and-indexing.md#the-source-lock-and-its-recovery) on the Importing and indexing page.

### D2.1 A run finds the source lock held

Taking the lock skips when the holder execution still runs, and also when the holder execution has ended but an ingestion job of that source is active. ImportSource then ends in `Skipped` and sends no email, and the execution shows the `Skipped` end. Users see nothing, because the run that holds the lock does the work.

### D2.2 A run ends without its release

A timeout, an abort or a failed release leaves the lock in place. The next run then inspects it once, as [the source lock and recovery](importing-and-indexing.md#the-source-lock-and-its-recovery) describes, and users see nothing once the takeover runs.

### D2.3 SystemStateTable fails when the run takes the lock

A DynamoDB throttle or outage fails the call, and Step Functions retries the Lambda task 3 times. The machine then releases the lock with no wait, under the owner condition, and sends the failure email. No importer call has started, and the source is not refreshed this run.

### D2.4 The run lost the source lock

A later run took an expired lock before this run wrote its state file or handed over. The importer checks the owner, the expiry and the draining mark before it takes the owner mark and before each batch, and on a mismatch it raises `LockLost` and writes nothing more. In IndexSource, the acceptance step raises `LockLost`, and that run writes no last complete sync.

### D2.5 Marking the lock as draining fails

The machine then neither waits nor releases. It sends one email that names the original error and says that `MarkDraining` failed, and ends in `ImportFailed`. Without the draining mark, a wait cannot stop a call that starts late, so the machine keeps the lock, and the source lock stays held until its expiry plus 960 s, as [When the next import can run](#when-the-next-import-can-run) describes. Runs inside that window skip the source.

### D2.6 Release at once or after the wait

A failed Map does not stop the importer calls that it already started, so an old call can still run. A failed or unsafe import therefore marks the lock as draining with an end time and waits 960 s before the release. Some failures release at once, because every call has already returned: a failed lock request, an all-unreadable or invalid result, and a failed index request. Users see a delay only.

Sending the index request can fail after its message arrived, and we then get 2 emails, "import failed" and then "index failed" with `LockLost`. This pair of emails is expected.

| Row | Users see | Reported by | Probe | Gap |
|---|---|---|---|---|
| D2.1 | Nothing | The `Skipped` end; the freshness alarm if the skip repeats | R5 | none |
| D2.2 | Nothing once the takeover runs | Nothing | R6 | After a takeover, Bedrock can show an earlier job, and that job can overlap later import writes. This is an accepted risk. |
| D2.3 | The source is not refreshed this run | The email "RAG sync: import failed" | No safe trigger on dev | none |
| D2.4 | Nothing | Import: the email "RAG sync: import failed" and `<Source>ImportErrorsAlarm`. Index: the email "RAG sync: index failed" with `LockLost` | Unit tests. R5 shows the skip of a held lock. | none |
| D2.5 | The stale warning later | 1 email; later `IndexSourceSourceFreshnessAlarm<source>` | none | Low |
| D2.6 | A delay only | The email | none | none |

| Failure | Where it lives |
|---|---|
| The lock | `lock#<source>` in SystemStateTable; `ingestion/aws/source-lock.ts` (`acquireImport`, and `takeOver` for the IndexSource acceptance) |
| D2.1 | `source-record.test.ts`, `scheduled-ownership.test.ts` |
| D2.2 | `GetIngestionJob` of `indexJobId`, `drainUntil`; `scheduled-ownership.test.ts`, `sync-machines.architecture.test.ts`; D-265 (the accepted risk) |
| D2.3 | `AcquireImport`, `Release`, `NotifyFailure`; `CONTROL_RETRY` |
| D2.4 | `assertOwner` in `ingestion/core/source-lock-port.ts`; `scope-worker.test.ts`, `accept-index-request.test.ts` |
| D2.5 | `MarkDraining`, the `draining` flag |
| D2.6 | `MarkDraining`, `drainUntil`, `DrainBeforeRelease`, `SendIndexRequest`; `sync-machines.architecture.test.ts` |

## D3. List (source inventory)

These failures happen while the importer lists the projects or spaces and their files.

### D3.1 A bad, expired or revoked token (HTTP 401)

Every listing call gets 401, and the client turns the error into `ListingUnavailable`. Each child execution (the run for one project or space) logs a stale-project line and returns `failed` with `ListingUnavailable`, so no importer Lambda fails. Every project or space is unreadable, so the machine releases the lock at once, with no wait. The run sends 1 email with the error `ListingUnavailable` and ends in `ImportFailed`. Users see nothing until the last complete sync is older than `indexWarnAfterHours`, and then every answer shows the stale warning. The other source still refreshes (D1.4).

### D3.2 One project or space cannot be listed

A 404, a 403 for that project only, or a GitLab project with no default branch (an empty repository) or no `web_url` makes it unreadable, and it keeps its documents. The scope run logs a stale-project line and records the scope as unreadable in its state file. The import then completes with `partial: true`, and answers carry `index.partial: true` and the UI warning, and the old content of that project keeps answering.

### D3.3 A GitLab project is renamed or moved

Object keys hold the project path. GitLab redirects requests on the old path, API requests included, while no other group, user or project claims that path. The importer uses the built-in `fetch`, which follows a GET redirect by default. Therefore the importer keeps importing under the old keys `[VERIFY: no rename has been run on a deployed system]`. When another project claims the old path, the API returns that project or 404, and a 404 makes the project unreadable (D3.2) until the allowlist changes. Then the importer fetches the new path in full, and the old keys get removal markers (inferred). Old citations stay until the allowlist is updated.

### D3.4 GitLab `compare` fails

The `compare` call can fail or time out (`compare_timeout`), or the stored SHA was force-pushed away. The adapter then walks the whole tree as an inventory. It fetches the files whose blob id changed, the files named for a fresh read, and held-back files whose blob id differs from the held-back one. A compare of more than 500 paths also walks the tree. Users see nothing, but GitLab gets more calls, and only a warning log records it.

### D3.5 A large project or space needs many importer calls

Each project or space runs as its own child execution. An importer call returns `more`, `retry` (with a wait time), `complete` or `failed`, saves the state file after every batch of 25 documents, and stops when 120 s of its 900 s are left. A child that must retry waits while the others run. Retries allow 180 s of backoff waits per call, and a wait that the source asks for does not count. No call count and no deadline stop the loop, so the 12 h ImportSource timeout is the final limit. D3.10 gives the rate settings and the synth rule that refuses a bad pair.

The cleanup Lambda removes the documents of projects or spaces that left the allowlist. It deletes by prefix and returns `done` or `more`, with no cap, so a very large cleanup can reach the 25,000-event history limit of Step Functions. The ImportSource execution then fails, sends no index request and does not release the lock, and it sends no email, because the machine cannot catch the failure. Saved progress survives, and the next import runs after the lock expiry and the wait. Until the backlog clears, the source keeps its old last complete sync, and later the stale warning shows. Only the freshness alarm of the source reports it, after about 22 h. [Limits and trade-offs](importing-and-indexing.md#limits-and-trade-offs) gives the event counts.

An importer call that runs long is a separate case. The duration alarm of the importer reports it, and a call that reaches the 900 s importer timeout fails the run with the "import failed" email.

### D3.6 A Confluence page moves between spaces

The old key is not listed any more and gets a removal marker. The importer fetches the new key if the new space is allowlisted. Otherwise the page leaves the index. This is correct behaviour, and the citations change URL.

### D3.7 A Confluence label change does not change the page version

Each space listing also reads the labels of the space: one call, plus one when the `deprecated` label is in use. These counts hold without pagination and with one matching label id. After it lists the pages, the listing reads the labels in 2 phases: it first finds the `deprecated` labels of the space, and then lists the pages that carry them. The importer fetches every page whose label was added or removed, and a deprecated page still answers until the next run.

### D3.8 A state file is corrupt

A state file does not parse, has an unknown shape, or names another scope. The file has no format version number, and its strict parser rejects invalid state, so the importer raises `StateCorruptError` before it asks the source anything and before it writes. The child execution returns `unsafe`, so the whole source run waits and fails, and every later run fails the same way. Therefore the whole source stops refreshing, and later the stale warning shows. The fix is to [reset a scope](../operations.md#reset-a-scope-or-a-source). A removed scope with a corrupt state file also stops the cleanup with the same error.

### D3.9 A Confluence page carries more than 50 labels

We read the deprecated flag from the complete space-label listing and carry it through the page token into the stored metadata. We do not request the embedded label list, which holds at most 50 labels. Therefore a deprecated label beyond those 50 still excludes the page after its metadata is indexed. An unchanged next import skips the page with the correct flag stored.

### D3.10 A first GitLab import at company size is long

The company's GitLab projects run as one child execution each, `concurrency` at a time. Each importer call paces at `requestsPerMinute / concurrency`, so a higher `concurrency` does not raise the request rate of the source. Synth refuses a `concurrency` above `requestsPerMinute` / 50 for GitLab (25 documents x 2 requests) and `requestsPerMinute` / 25 for Confluence (25 documents x 1 request), as the [configuration reference](../deploy/configuration-reference.md#import-rate-and-concurrency) shows. The same reference gives how many project paths the allowlist can hold. Nobody has measured the time of a first import. Until it ends, GitLab has no last complete sync, so every answer is stale.

| Row | Users see | Reported by | Probe | Gap |
|---|---|---|---|---|
| D3.1 | The stale warning after `indexWarnAfterHours` | The email, and `<Source>ImportStaleProjectAlarm` with it. `<Source>ImportErrorsAlarm` stays OK. | R4. The deploy side is in [When a deploy step fails](../deploy/when-a-step-fails.md#after-the-deploy). | none |
| D3.2 | `index.partial: true` and the UI warning | `<Source>ImportStaleProjectAlarm` on every run | Deploy with `--context gitlabProjects=meridian/handbook,meridian/does-not-exist`, run R5 once, and read `RAG_INGEST_PROJECT_STALE` in the importer log | none |
| D3.3 | Old citations until the allowlist changes | `GitLabImportStaleProjectAlarm` on a 404 | Rename a test project, run R5, read the importer log | Test missing, Low: a rename on a deployed system |
| D3.4 | Nothing | A warning log only | Force-push a test branch, run R5 | none |
| D3.5 | The stale warning later | History limit: the freshness alarm only, after about 22 h. Long call: `<Source>ImportDurationAlarm`. Importer timeout: `<Source>ImportErrorsAlarm` and the email. | No dev fixture of real size. After the first real run, read `RAG_INGEST_SCOPE_DONE` and `REPORT Duration` in the importer log. | Low: nobody has measured the rate settings |
| D3.6 | The citation URL changes | Nothing | Move a page between 2 allowlisted test spaces, run R5, list `confluence/` in the corpus bucket | none |
| D3.7 | A deprecated page until the next run | Nothing | Add the `deprecated` label to a test page, run R5, read its metadata file in S3 | [VERIFY] not yet checked that `content/labels` lists the global `deprecated` label |
| D3.8 | The stale warning later | `<Source>ImportErrorsAlarm`, and the email "RAG sync: import failed" names `StateCorruptError` | Upload `{` to `ingestion-state/confluence/<project or space>.json` in a scratch copy of the bucket, never the live one | none |
| D3.9 | Nothing | Nothing | The adapter regression imports a page with 51 labels, with `deprecated` last, checks the stored metadata and checks that the next import reads no body and writes no corpus object | none |
| D3.10 | `stale` on every answer until the first import ends | `GitLabImportDurationAlarm`, and `ImportSourceTimedOutExecutionsAlarm` for the ImportSource timeout | The first real sync with the full list; read `RAG_INGEST_SCOPE_DONE` in the importer log | Low: an import that passes the 12 h timeout resumes from its state files after the expiry and the wait |

| Failure | Where it lives |
|---|---|
| D3.1 | `ingestion/sources/http.ts`; `GitLabHttpSource.head` in `gitlab-client.ts`; `confluence-client.ts`; `ALL_UNREADABLE` and `ImportResult?` in `import-machine.ts`; the log line `RAG_INGEST_PROJECT_STALE` |
| D3.2 | `ingestion/core/scope-run.ts`; the stale-project line and the `unreadable` record in `ingestion/core/scope-file.ts`; `addImporterLogAlarms` in `importer-lambda.ts`; D-74 (an unreadable project keeps its documents); `scope-run.test.ts`, `source-isolation.test.ts` |
| D3.3 | `documentKey` in `ingestion/core/state.ts`; `ingestion/sources/http.ts`; GitLab docs, "Repository path changes" (https://docs.gitlab.com/user/project/repository/#repository-path-changes) |
| D3.4 | `GitLabHttpSource.compare` in `gitlab-client.ts`; `ingestion/core/gitlab-scope-adapter.ts`; `refetch`; `COMPARE_MAX_PATHS`; `gitlab-scope-adapter.test.ts` |
| D3.5 | `BATCH_SIZE` and `TIME_MARGIN_MS` in `contracts/runtime-constants.ts`, used by `scope-run.ts` and `scope-worker.ts`; `retryAfterSeconds`; `ingestion/core/retry.ts`; D-267; `scope-run.batches.test.ts`, `scope-worker.test.ts` |
| D3.6 | `ingestion/core/confluence-scope-adapter.ts`; `confluence-scope-adapter.test.ts` (a moved page) |
| D3.7 | `findDeprecatedLabel` and `labelPagesPage` called in `ingestion/core/confluence-scope-adapter.ts`; `confluence-scope-adapter.test.ts`, `confluence-client.label-phases.test.ts` |
| D3.8 | `parseState` and `StateCorruptError` in `ingestion/core/state.ts`; `scope-run.test.ts` ("a bad file is StateCorruptError, and nothing is written") |
| D3.9 | `ConfluenceScopeAdapter.read`; `ConfluenceHttpSource.readPage` |
| D3.10 | `sourceImport.<source>` (`requestsPerMinute`, `concurrency`); `IMPORT_STEP_HEADROOM_SECONDS` in `sync-timing.ts`; `ingestion/handlers/run-import.ts`; D-267 |

## D4. Fetch

These failures happen while the importer reads each file or page.

### D4.1 A large file

There is no size cap on a body, so a 2 MB file is written like any other. The metadata budget (D5.1) is the only size rule, and it bounds the metadata file, not the body. A very large body can still make the call slow or make the Knowledge Base fail that document.

### D4.2 A file that is not UTF-8

The read raises `PermanentDocumentError`. The scope run holds the document back with the reason `not-utf8` and keeps its stored object. A new document is never indexed. A changed document keeps its old object, but its metadata file marks it as deprecated, so retrieval drops it. Answers carry `index.partial: true`.

### D4.3 One file still fails after retries

A read error persists after the retries, or a response has no valid base64 content. The read returns `unread`, the document is kept, and the state file counts the failure per document. The call returns `failed` with the error `DocumentReadFailed`, and the index request goes out with the import marked incomplete. The job runs, and FinaliseResult releases the lock with the reason `importIncomplete`. The last complete sync does not move, and later the whole source shows the stale warning, as [Why an unread document keeps the last complete sync from moving](#why-an-unread-document-keeps-the-last-complete-sync-from-moving) describes. No email goes out.

A document that fails to read in 3 runs is held back with the reason `unread-3-runs`. The import is then complete with `partial: true`, and every later import reads the document again.

### D4.4 A held-back document is logged once

The state file keeps a held-back record per document with its version identity. The scope run reads a document held back as `unread-3-runs` again on every import, and a retry that fails again writes no new line. A version held back for a fixed reason is not read again until the version changes. The fixed reasons are a file that is not UTF-8, a malformed metadata file and a metadata file over the budget. Therefore its log line and the alarm come once, and an unfixed held-back document gives no signal after the first run.

| Row | Users see | Reported by | Probe | Gap |
|---|---|---|---|---|
| D4.1 | Nothing, or a missing document | `S3VectorsKbKbIngestionFailureAlarm` if the Knowledge Base fails the document | R11 (a large file) | Low: nobody has measured a large body in the Knowledge Base |
| D4.2 | `index.partial: true` | `<Source>ImportHeldBackAlarm` on the log line `RAG_INGEST_HELD_BACK` | R11 (a non-UTF-8 file) | none |
| D4.3 | The stale warning later | `IndexSourceSourceFreshnessAlarm<source>` only | No safe dev trigger; the unit tests cover it | none |
| D4.4 | `index.partial: true` | `<Source>ImportHeldBackAlarm` once | R11, then R5 twice. The second run logs no held-back line. | Alarm missing, Low: count the held-back documents per run |

| Failure | Where it lives |
|---|---|
| D4.1 | No size cap; `ingestion/core/gitlab-scope-adapter.test.ts` ("a 2 MB body is read and written, with no cap") |
| D4.2 | `gitlab-client.ts`; `ingestion/core/plan.ts`, rule 7; `plan.test.ts`, `scope-run.batches.test.ts`; the metadata field `deprecated: true` |
| D4.3 | `GitLabHttpSource.readFile` in `gitlab-client.ts`; `scope-run.ts`; `importComplete: false`, `released`; `plan.test.ts`, `scope-run.batches.test.ts` ("unread documents and the cursor") |
| D4.4 | `heldBack` and `HELD_BACK_REASONS` (`not-utf8`, `metadata-malformed`, `metadata-over-budget`, `unread-3-runs`) in `ingestion/core/state.ts`; `retryHeldBack` in `ingestion/core/plan.ts` (D-276) |

## D5. Write (S3 objects, metadata files)

These failures happen while the importer writes documents and their metadata files to the Corpus bucket.

### D5.1 A metadata file over the metadata cap

A front-matter title has no length bound, so the importer checks the metadata file before it writes, and you will find the cap in the [Importing and indexing page](importing-and-indexing.md#stage-4-index). Over its size budget, the importer holds back the document with the reason `metadata-over-budget`. The same check holds back a metadata file that is not valid JSON of the expected shape, with the reason `metadata-malformed`. The document is not indexed, and answers carry `index.partial: true`.

### D5.2 The importer stops mid-write

A timeout or a crash stops a batch in the middle. Before the first corpus write, the state file names the keys of the batch as in flight. The next call of that project or space takes the owner mark in one conditional write, which moves those keys to the list for a fresh read, and logs a recovery line. That step deletes nothing. The run then fetches each key again and reads the stored object with `HEAD` for each of its 2 objects. An object whose ETag equals the MD5 of the new bytes is adopted, and anything else is written with a condition. The timed-out call fails the whole source run: the machine waits, releases the lock and sends 1 email. Users see only a late refresh.

### The write order and the torn pair

A document is 2 objects, the body and its metadata file. A crash can leave only one of them written, which we call a torn pair. The write order inside a document makes every torn pair safe to index:

| Case | Order | What a crash leaves | What retrieval does |
|---|---|---|---|
| Ordinary write | body, then metadata file | a new body with the old metadata file (an old title or date, the same `deprecated` as before), or a new live document with no metadata file | The old metadata still holds. A document with no metadata file is indexed with no filter keys until the next call writes it |
| The new version is deprecated | metadata file, then body | the old body with a metadata file that says `deprecated: true` | Retrieval hides it |
| Removal | body, then metadata file | a metadata file with no body | Nothing to cite |

No Knowledge Base job runs while an import holds the source lock, so a torn pair can be indexed only after a crash and before the next call fixes it. The next call never blocks indexing for it, and an index request is never held back for a possible torn pair.

| Row | Users see | Reported by | Probe | Gap |
|---|---|---|---|---|
| D5.1 | `index.partial: true` | `<Source>ImportHeldBackAlarm` | R11 (a 1,100-character front-matter title) | none |
| D5.2 | A late refresh | `<Source>ImportErrorsAlarm` and `<Source>ImportDurationAlarm` | none | none |

| Failure | Where it lives |
|---|---|
| D5.1 | D-25 (the cap); `checkBudget` in `ingestion/core/metadata.ts`; `plan.test.ts`, `metadata-size-budget.test.ts` |
| D5.2 | `inFlight`, `refetch` and the recovery step in `ingestion/core/scope-file.ts`; `RAG_INGEST_RECOVERED`; `ingestion/core/scope-run.ts`; `scope-run.test.ts` (the recovery tests), `scope-run.batches.test.ts` ("recovery after a crash") |
| The write order | ADR-0026; `ingestion/core/plan.ts` |

## D6. Index request and ingestion job

These failures happen between the index request and the end of the Knowledge Base ingestion job.

### D6.0 The index request does not start IndexSource

The consumer Lambda cannot start IndexSource, or the same run name arrives with another input. SQS then retries the message, and after 5 receives the message goes to the dead-letter queue. The source lock stays with the import until its expiry, and the source is not refreshed.

### D6.1 Bedrock refuses the start

A definitive 4xx or a throttle refuses the start of the job, for example `ConflictException` or `ServiceQuotaExceededException`. The state retries `ConflictException`, `ServiceQuotaExceededException` and `ThrottlingException` 3 times, 300 s apart. These refusals show that no job started. FinaliseResult then inspects the data source, and with no active job, it releases the lock with the reason `startRejected`, and the machine sends an email. The source is not indexed this run, and the next schedule tries again.

A busy Knowledge Base returns `ConflictException` (HTTP 409), because only one job runs per Knowledge Base. The Service Quotas default `(Knowledge Bases) Concurrent ingestion jobs per knowledge base` is 1 and not adjustable (eu-west-1).

### D6.2 The job fails

The job ends `FAILED` or `STOPPED`, or `COMPLETE` with failed documents or without statistics. FinaliseResult releases the lock with the reason `jobFailed` or `documentsFailed`, and the machine sends an email and ends in the state `Failed` (error `IndexFailed`). The other source still runs (D1.4), and this run writes no last complete sync.

### D6.2a The job outcome is unknown

The start outcome is uncertain, the job status is unreadable, an active job exists, or the inspection fails. The email names the error `uncertainStart`, `unreadableStatus`, `activeJob` or `inspectionFailed`. The job can still run, so FinaliseResult keeps the lock, and IndexSource sends 1 email. The lock expires 86,400 s after the IndexSource start, and nothing renews it. The next schedule reads the recorded job, or lists the active jobs when no job is recorded, and recovers the lock when no job is active. This run writes no last complete sync, and the source skips until that inspection succeeds (D2.2).

### D6.2b Recording the job id fails

The native write of the job id on the source lock fails after its retries, or the run does not own the lock any more. The machine sends an email and ends in the state `Failed` (error `IndexFailed`). The lock is kept, and the job runs on. This run writes no last complete sync.

### D6.3 The job reports an unknown status

The loop polls every 60 s until the IndexSource timeout, with no poll limit. A transient error of the status read waits for the next poll. Users see the same as in D1.2.

### D6.4 The vector index or Knowledge Base is deleted or replaced

The sync then fails when it starts the job. The query path maps the error to `retrieval/permanent` or `retrieval/invalid-input` (inferred). Index settings cannot change in place. Deleting the Knowledge Base breaks ingestion only, because the retriever calls the embedding model and S3 Vectors directly. Deleting the vector index breaks retrieval, and every question that reaches retrieval gets 502. The vector index is in the `ENHANCED` mode.

### D6.5 A retried job start relies on untested `ClientToken` behaviour

The token is the SHA-256 of the execution name, 64 characters. AWS accepts 33 to 256 characters and ignores a request whose token matches a previous request, with no error. That a retry after a started job starts no second job comes from the AWS docs only (inferred).

### D6.6 The job cannot index some documents but ends `COMPLETE`

For example, a metadata file is over the metadata cap. The Knowledge Base log then carries `number_of_resources_failed` above 0, and FinaliseResult releases with `documentsFailed` (D6.2). The failed documents are missing from answers, or keep their old vectors.

| Row | Users see | Reported by | Probe | Gap |
|---|---|---|---|---|
| D6.0 | The stale warning later | `IndexSourceDlqAlarm`, or `IndexSourceQueueAgeAlarm` after 1 h | none | none |
| D6.1 | The source is not indexed this run | The email "RAG sync: index failed" names `startRejected` | R5 with both sources configured | Bedrock can show an earlier job after a takeover. This is an accepted risk. |
| D6.2 | No last complete sync from this run | The email "RAG sync: index failed" | A metadata file over the cap, placed straight into a scratch corpus. The importer holds such a document back before upload, so only a direct upload reaches the job. After a withdrawal, step 4 of the [urgent removal](../operations.md#urgent-removal) confirms `COMPLETE`, and the next job removes the vectors of a key with a removal marker. | none |
| D6.2a | The stale warning later | 1 email | Make the task fail in a copy of the machine (simulator test) | none |
| D6.2b | The stale warning later | The email "RAG sync: index failed" names the DynamoDB error | none | none |
| D6.3 | As D1.2 | `IndexSourceTimedOutExecutionsAlarm` at the timeout | none | none |
| D6.4 | 502 on every question that reaches retrieval | `QueryApiApi5xxAlarm`, and the email "RAG sync: index failed" | Never on the shared dev account. Use a scratch stack only. | Test missing, Medium |
| D6.5 | Nothing | Nothing | Read `ListIngestionJobs` after R5 | Test missing, Low |
| D6.6 | Missing documents, or old vectors | `S3VectorsKbKbIngestionFailureAlarm` on the first such event, and the email "RAG sync: index failed" | As D6.2 | none |

| Failure | Where it lives |
|---|---|
| D6.0 | `ingestion/handlers/index-consumer.ts`; `IndexSourceDlq`; `index-consumer.test.ts` |
| D6.1 | `StartIngestionJob`; `INDEX_CAPACITY_RETRY`; `index-machine.test.ts`; ADR-0022 (the result on the dev deployment) |
| D6.2 | `ingestion/handlers/finalise-index.ts`; `plan.test.ts`, rule 2, tests that a removal clears the document from the state. The ingestion job removes the vectors, and no unit test covers that. |
| D6.2a, D6.2b | `GetIngestionJob`; `indexJobId`; `RecordIndexJob`; `DYNAMO_LOCK_RETRY` (D6.2b); `index-machine.test.ts` |
| D6.3 | `GetJob` polling in `index-machine.ts` |
| D6.4 | `/query`; `src/implementations/sdk-error-map.ts`; D-22 (index settings cannot change in place) |
| D6.5 | `StartIngestionJob` in `index-machine.ts`; AWS docs: [StartIngestionJob](https://docs.aws.amazon.com/bedrock/latest/APIReference/API_agent_StartIngestionJob.html) |
| D6.6 | `KbIngestionFailures` in `s3-vectors-kb-construct.ts` |
| Accepted risk | D-265 (Bedrock can show an earlier job after a takeover) |

## D7. FinaliseResult (last complete sync)

These failures happen when IndexSource records the last complete sync and releases the source.

### D7.1 The commit transaction fails

The failure is a throttle and not a failed condition check. The throttle fails the commit transaction, which writes the last complete sync and deletes the source lock in one transaction. Step Functions retries FinaliseResult 3 times, and the write is idempotent, so a repeated write gives the same result. When the retries run out, the machine sends an email and keeps the lock. Users see a delay only.

### D7.2 Publishing the freshness metric fails after the commit

FinaliseResult publishes the freshness metric after the commit, best effort. A failure logs a metric-failed line, the result marks the metric as not published, and the run still succeeds. Users see nothing, but the freshness alarm can go into alarm falsely once.

### D7.3 The last complete sync is older than `indexWarnAfterHours`

The freshness check still answers and marks the index stale, so every answer shows `index.stale: true`. The freshness alarm of the source goes into alarm before that.

### D7.4 The last complete sync item is missing or invalid

The item can be missing, invalid, in the future, or without a job id, and the age is then unknown and reads as stale. Users see `index.updatedAt: null` and `stale: true`.

### D7.5 A newer import is already recorded

The commit finds that a newer import of the source is already recorded as the last complete sync. FinaliseResult then releases the lock and returns `superseded`, without a change to the last complete sync. The run ends in `Done`, which counts as a success, so no email goes out. Users see nothing, because the newer sync stays in place.

| Row | Users see | Reported by | Probe | Gap |
|---|---|---|---|---|
| D7.1 | A delay only | The email "RAG sync: index failed", only if the retries run out | none | none |
| D7.2 | Nothing | `RAG_SYNC_METRIC_FAILED` and `metricPublished: false`; later, `IndexSourceSourceFreshnessAlarm<source>` can go into alarm | none | none |
| D7.3 | `index.stale: true` | `IndexSourceSourceFreshnessAlarm<source>` first | R7 | none |
| D7.4 | `index.updatedAt: null` and `stale: true` | Nothing | R7 with `snapshotCapturedAt` set to a future date | none |
| D7.5 | Nothing | Nothing | none | none |

| Failure | Where it lives |
|---|---|
| D7.1 | `commit` in `source-lock.ts`; `finalise-index.ts`; `CONTROL_RETRY` |
| D7.2 | `PutMetricData`; `finalise` in `ingestion/handlers/finalise-index.ts`; `publishFreshness` and `LastCompleteSyncUpdated` in `ingestion/aws/freshness-metric.ts` |
| D7.3 | `indexStatus` in `dynamo-freshness-check.ts`; `FRESHNESS_ALARM_WINDOW_HOURS` in `sync-timing.ts` |
| D7.4 | `jobId`; `indexStatus` in `dynamo-freshness-check.ts`; `dynamo-freshness-check.test.ts` |
| D7.5 | `CommitSuperseded` in `ingestion/core/source-record.ts`; `finalise` in `finalise-index.ts`; `SUCCESSFUL` in `index-machine.ts` |
