# Failure modes of the document path

The document path runs from the sync schedule to the last complete sync, and a failure can happen at any point of it. Each failure has an id from D1 to D7, which groups it by step, a description of what the system does and what the Owner sees, and a failure test that causes it on the dev deployment.

To follow a sync step by step, open [a sync in the repo explorer](repo-explorer.html#sync).

Each source (`gitlab`, `confluence`) runs on its own, and a failure in one source never stops the other. [Importing and indexing](importing-and-indexing.md#how-the-sync-keeps-the-index-up-to-date) describes the sync without failures, and [Sync machines, state by state](sync-machines.md#sync-machines-state-by-state) the states of each step function.

## How a source run ends

Each ending of a source run decides what happens to the [Source lock](../glossary.md#source-lock). A run that finds the lock held ends in `Skipped` and sends no email. [The Source lock and its recovery](sync-lock-state-and-limits.md#the-source-lock-and-its-recovery) gives the fixed expiry and the recovery.

A failed import ends in `ImportFailed` and sends 1 email, "ask-hiba sync: import failed". Whether the machine waits 960 s before it releases the lock, releases at once or keeps it depends on the error ([Sync failure emails](../RUNBOOK.md#sync-failure-emails) gives the lock state for each `error`).

A usable import ends in `RequestSent` and keeps the lock for IndexSource ([ImportSource, state by state](sync-machines.md#importsource)).

When IndexSource fails, it sends 1 email, "ask-hiba sync: index failed", and ends in `IndexFailed` ([IndexSource, state by state](sync-machines.md#indexsource); [the outcomes of FinaliseResult](sync-machines.md#the-outcomes-of-finaliseresult) gives the lock and email of each outcome of the step that records the result).

A machine that reaches its timeout stops in any state, and the machine sends no failure email; the timed-out alarm for that machine emails the Owner within 6 h. The machine diagrams do not show this case.

For ImportSource, the lock stays until its fixed expiry plus the drain wait, about 12 h 46 min from the ImportSource start. [A machine reaches its timeout](#d12-a-machine-reaches-its-timeout), [marking the lock as draining fails](#d25-marking-the-lock-as-draining-fails) and [the index request does not start IndexSource](#d60-the-index-request-does-not-start-indexsource) refer to this time.

For IndexSource, the lock has a fixed expiry, but the next schedule recovers it once the timed-out execution has ended and the ingestion job it recorded is no longer active ([D6.2a](#d62a-the-job-outcome-is-unknown) gives the rule when no job id is recorded).

## When the next import can run

The state of the Source lock after a failed run decides when a later ImportSource run can take the source again ([the Source lock and its recovery](sync-lock-state-and-limits.md#the-source-lock-and-its-recovery)).

## Index age and sync results

A missing, partial, old or unreadable last complete sync does not block answering; the answer carries the index age and completeness, and the chat UI warns the reader ([How the answer reports the index age](question-path-reference.md#how-the-answer-reports-the-index-age)).

A run records a last complete sync, which counts as verified, only when its ingestion job reached `COMPLETE` with 0 document failures and the importer reported a complete import. A failed run moves nothing and sends one email ([Sync failure emails](../RUNBOOK.md#sync-failure-emails)). [One project or space cannot be listed](#d32-one-project-or-space-cannot-be-listed), [one file still fails after retries](#d43-one-file-still-fails-after-retries) and [a held-back document is logged once](#d44-a-held-back-document-is-logged-once) describe an unreadable project, space or file and a held-back document.

??? example "How each ending moves the last complete sync"

    ```mermaid
    stateDiagram-v2
      [*] --> RunEnds
      RunEnds --> Verified: job COMPLETE with 0 document failures, and a complete import
      RunEnds --> VerifiedPartial: a project or space unreadable, or a document excluded
      RunEnds --> NotMovedNoEmail: a listed file could not be read
      RunEnds --> NotMovedAlarm: a machine reached its timeout
      RunEnds --> Superseded: a newer import is already recorded
      RunEnds --> NotMovedEmail: import failed, job failed, documents failed, start rejected, or lock kept
      VerifiedPartial: Verified, partial true
      NotMovedNoEmail: Not moved, no email
      Superseded: Not moved, no email
      NotMovedEmail: Not moved, 1 email
      NotMovedAlarm: Not moved, timed-out alarm email
      NotMovedNoEmail --> Stale: after indexWarnAfterHours
      NotMovedEmail --> Stale: after indexWarnAfterHours
      NotMovedAlarm --> Stale: after indexWarnAfterHours
      NotMovedAlarm --> RunEnds: the next run ends
      Verified --> Stale: after indexWarnAfterHours with no newer sync
      VerifiedPartial --> Stale: after indexWarnAfterHours with no newer sync
      Superseded --> RunEnds: the next run ends
      Verified --> RunEnds: the next run ends
      VerifiedPartial --> RunEnds: the next run ends
      Stale --> RunEnds: the next run ends
    ```

## D1. Schedule (EventBridge Scheduler and Step Functions)

We run 1 EventBridge Scheduler schedule per source, and each schedule starts ImportSource twice a day ([How a sync starts](importing-and-indexing.md#how-a-sync-starts) gives the times). The schedules run only when the context setting `syncSchedulesEnabled` is on.

### D1.1 The schedule cannot start ImportSource

A missing permission or target stops the start. The scheduler retries 2 times within 1 h and then puts the event in its dead-letter queue. No sync runs, and later every answer reports a stale index.

### D1.2 A machine reaches its timeout

ImportSource stops at 12 h and IndexSource at 24 h, and for IndexSource the cause is an ingestion job that never ends. A machine cannot catch its own timeout, so it sends no failure email; the timed-out alarm emails the Owner within 6 h. Recovery takes the times in [How a source run ends](#how-a-source-run-ends) ([The Source lock and its recovery](sync-lock-state-and-limits.md#the-source-lock-and-its-recovery)). The source is not synced this run, and later runs skip it until recovery is safe (D2.2). A first import that runs out of time resumes from its state files.

### D1.3 A run is stopped by hand

A stopped run leaves the Source lock and the old last complete sync in place. A stopped IndexSource leaves its ingestion job running, and nothing stops that job. Users see the same as in D1.2.

### D1.4 One source fails, the other continues

Each source is its own ImportSource execution, and each index request is its own IndexSource run, named `<source>-<import id>`, which a hash shortens when the name is over 80 characters. Only the failed source keeps its old last complete sync and later shows the stale warning, and one email names it.

### D1.5 A failed run is not redriven

A redrive resets the machine timeout, so the fixed lock expiry could pass while the run still works. We therefore attach the managed policy `SyncNoRedrive`, which denies `states:RedriveExecution` on both step functions and on the Map child executions, to the roles that carry it ([Create the Owner's AWS role](../deploy/hand-over.md#create-the-owners-aws-role)), and we start a new run instead.

Each row is 1 failure of this group:

| Row | Users see | Reported by | Failure test | Gap |
|---|---|---|---|---|
| D1.1 | `index.stale: true` later | `ImportSourceScheduleDlqAlarm` first, then `IndexSourceSourceFreshnessAlarm<source>` | No safe trigger on the shared account. After the next scheduled run, read the depth of the `ScheduleDlq` queue with `aws sqs get-queue-attributes`. | none |
| D1.2 | The stale warning later | `ImportSourceTimedOutExecutionsAlarm` or `IndexSourceTimedOutExecutionsAlarm` | No practical trigger on dev | none |
| D1.3 | As D1.2 | `ImportSourceAbortedExecutionsAlarm` or `IndexSourceAbortedExecutionsAlarm` | R5, then `aws stepfunctions stop-execution --execution-arn <arn>`. A second start must end in `Skipped`. | none |
| D1.4 | The stale warning for that source only | One email, and the freshness alarm of that source only | R4 with both sources configured. Then start a Confluence run with `--input '{"source":"confluence"}'`. `aws dynamodb get-item --table-name "$STATE" --key '{"pk":{"S":"source#confluence"}}'` shows a new `indexedAt`. | none |
| D1.5 | Nothing | `AccessDenied` on the redrive | `aws stepfunctions redrive-execution` as a role with the policy attached gives `AccessDenied` | Design, Low: the deny works only on the roles that the policy is attached to |

## D2. Source lock

The [Source lock](../glossary.md#source-lock) is 1 item per source. [The Source lock and its recovery](sync-lock-state-and-limits.md#the-source-lock-and-its-recovery) describes how a run takes, hands over and recovers it.

### D2.1 A run finds the Source lock held

Taking the lock skips while the holder execution runs, while an ingestion job of the source is active, or until the expiry plus the drain has passed, as [the recovery rules](sync-lock-state-and-limits.md#the-source-lock-and-its-recovery) describe. ImportSource then ends in `Skipped` and sends no email. Users see nothing, because the run that holds the lock does the work.

### D2.2 A run ends without its release

A timeout, an abort or a failed release leaves the lock in place. The next run then inspects it once ([the Source lock and recovery](sync-lock-state-and-limits.md#the-source-lock-and-its-recovery)), and users see nothing once the takeover runs.

### D2.3 `FreshnessTable` fails when the run takes the lock

A DynamoDB throttle or outage fails the call, and Step Functions retries the Lambda task 3 times. The machine then releases the lock with no wait, under the owner condition, and sends the failure email. No importer call has started.

### D2.4 The run lost the Source lock

A later run took an expired lock before this run wrote its state file or handed over. The importer checks the owner, the expiry and the draining mark before it takes the Owner mark and before each batch, and on a mismatch raises `LockLost` and writes nothing more. In IndexSource, the acceptance step raises `LockLost`, and that run writes no last complete sync.

### D2.5 Marking the lock as draining fails

The machine then neither waits nor releases. It sends one email that names the original error and says that `MarkLockDraining` failed, and ends in `ImportFailed`. Without the draining mark, a wait cannot stop a call that starts late, so the machine keeps the lock for the time in [How a source run ends](#how-a-source-run-ends), and runs inside that window skip the source.

### D2.6 Release at once or after the wait

A failed Map does not stop the importer calls it already started, so an old call can still run. A failed or unsafe import therefore marks the lock as draining with an end time and waits 960 s before the release.

Some failures release at once, because every call has already returned: a failed lock request, an all-unreadable or invalid result, and a failed index request. Users see a delay only.

Sending the index request can fail after its message arrived, and we then get 2 emails, "import failed" and then "index failed" with `LockLost`. This pair of emails is expected.

Each row is 1 failure of this group:

| Row | Users see | Reported by | Failure test | Gap |
|---|---|---|---|---|
| D2.1 | Nothing | The `Skipped` end; the freshness alarm if the skip repeats | R5 | none |
| D2.2 | Nothing once the takeover runs | Nothing | R6 | After a takeover, Bedrock can show an earlier job, and that job can overlap later import writes. This is an accepted risk. |
| D2.3 | The source is not synced this run | The email "ask-hiba sync: import failed" | No safe trigger on dev | none |
| D2.4 | Nothing | Import: the email "ask-hiba sync: import failed" and `<Source>ImportErrorsAlarm`. Index: the email "ask-hiba sync: index failed" with `LockLost` | Unit tests. R5 shows the skip of a held lock. | none |
| D2.5 | The stale warning later | 1 email; later `IndexSourceSourceFreshnessAlarm<source>` | none | Low |
| D2.6 | A delay only | The email | none | none |

## D3. List (source inventory)

These failures happen while the importer lists the projects or spaces and their files.

### D3.1 A bad, expired or revoked token (HTTP 401)

Every listing call gets 401, and the client turns the error into `ListingUnavailable`. Each child execution (the run for 1 project or space) logs a stale-project line and returns `failed` with `ListingUnavailable`.

Every project or space is unreadable, so the machine releases the lock at once, with no wait. The run sends 1 email with the error `ListingUnavailable` and ends in `ImportFailed`. Users see nothing until the last complete sync is older than `indexWarnAfterHours`, and then every answer shows the stale warning. The other source still syncs (D1.4).

### D3.2 One project or space cannot be listed

A 404, a 403 for that project only, or a GitLab project with no default branch or no `web_url` makes it unreadable, and it keeps its documents. The scope run logs a stale-project line and records the scope as unreadable in its state file. The import completes with `partial: true`, answers carry `index.partial: true` and the UI warning, and the old content of that project keeps answering.

### D3.3 A GitLab project is renamed or moved

Old citations stay until the allowlist has the new path. If another project claims the old path, no code detects it, and a test for it is missing. The GitLab client has no rename handling, and its HTTP client refuses redirects, so a redirect from the old path fails the importer call ([Status and risks](status-and-risks.md#claims-we-have-not-verified) records what we expect).

### D3.4 GitLab `compare` fails

When `compare` fails, times out (`compare_timeout`) or sees a force-pushed SHA, the adapter logs a warning and falls back to a full tree walk, which costs GitLab more calls. When `compare` reports more than 500 paths, the adapter falls back to the tree walk without a log line.

### D3.5 A large project or space needs many importer calls

Each project or space runs as its own child execution, and a large one needs many importer calls ([Resume rules of an importer call](sync-machines.md#resume-rules-of-an-importer-call)). A child that must retry waits while the others run. Each importer call holds a 180 s budget of backoff waits, and a wait that the source asks for does not count against it ([Limits and trade-offs](sync-lock-state-and-limits.md#limits-and-trade-offs)). The importer returns no wait above 3,600 s ([Resume rules of an importer call](sync-machines.md#resume-rules-of-an-importer-call), [D3.11](#d311-a-source-asks-for-a-wait-longer-than-1-hour)).

No call count and no deadline stop the loop, so the 12 h ImportSource timeout is the final limit. [A first GitLab import at company size is long](#d310-a-first-gitlab-import-at-company-size-is-long) gives the rate settings and the synth rule that refuses a bad pair.

The cleanup Lambda removes the documents of projects or spaces that left the allowlist, deleting by prefix and returning `done` or `more` with no cap, so a very large cleanup can reach the 25,000-event history limit of Step Functions.

The ImportSource execution then fails, sends no index request and does not release the lock, and it sends no email, because the machine cannot catch the failure. Saved progress survives, and the next import runs after the lock expiry and the wait.

Until the backlog clears, the source keeps its old last complete sync, and later the stale warning shows. Only the freshness alarm of the source reports it, after about 22 h ([Limits and trade-offs](sync-lock-state-and-limits.md#limits-and-trade-offs) gives the event counts).

The importer duration alarm reports a call that runs long, and a call that reaches the 900 s importer timeout fails the run with the "import failed" email.

### D3.6 A Confluence page moves between spaces

The old key is not listed any more and gets a removal marker. The importer fetches the new key if the new space is allowlisted; otherwise the page leaves the index. Citations change URL.

### D3.7 A Confluence label change does not change the page version

Each space listing also reads the labels of the space: 1 call, plus 1 when the `deprecated` label is in use (without pagination and with 1 matching label id). The listing reads the labels in 2 phases: it first finds the `deprecated` labels of the space, and then lists the pages that carry them.

The importer fetches every page whose label was added or removed; a deprecated page still answers until the next run.

### D3.8 A state file is corrupt

A state file does not parse, has an unknown shape, or names another scope. The strict parser raises `StateCorruptError` before asking the source anything or writing. The child execution returns `unsafe`, so the whole source run waits and fails, and every later run fails the same way. The source stops syncing, and later the stale warning shows. The fix is to [reset a scope](../operations.md#reset-a-scope-or-a-source). A removed scope with a corrupt state file also stops cleanup with the same error.

### D3.9 A Confluence page carries more than 50 labels

A `deprecated` label beyond a page's first 50 labels still excludes the page, because the importer reads deprecated pages from the space-label listing rather than the capped embedded list.

### D3.10 A first GitLab import at company size is long

The company's GitLab projects run as 1 child execution each, `concurrency` at a time. A higher `concurrency` does not raise the source's request rate, and synth refuses a `concurrency` that the `requestsPerMinute` setting cannot support ([Import rate and concurrency](../deploy/configuration-reference.md#import-rate-and-concurrency) gives the rule for GitLab and Confluence, set per source in `sourceImport.<source>`).

Nobody has measured the time of a first import. Until it ends, GitLab has no last complete sync, so every answer is stale.

Each row is 1 failure of this group:

| Row | Users see | Reported by | Failure test | Gap |
|---|---|---|---|---|
| D3.1 | The stale warning after `indexWarnAfterHours` | The email, and `<Source>ImportStaleProjectAlarm` with it. `<Source>ImportErrorsAlarm` stays OK. | R4. The deploy side is in [When a deploy step fails](../deploy/when-a-step-fails.md#after-the-deploy). | none |
| D3.2 | `index.partial: true` and the UI warning | `<Source>ImportStaleProjectAlarm` on every run | Deploy with `--context gitlabProjects=meridian/handbook,meridian/does-not-exist`, run R5 once, and read `ASK_HIBA_INGEST_PROJECT_STALE` in the importer log | none |
| D3.3 | Old citations until the allowlist changes | `GitLabImportStaleProjectAlarm` on a 404 | Rename a test project, run R5, read the importer log | Test missing, Low: a rename on a deployed system |
| D3.4 | Nothing | A warning log only | Force-push a test branch, run R5 | none |
| D3.5 | The stale warning later | History limit: the freshness alarm only, after about 22 h. Long call: `<Source>ImportDurationAlarm`. Importer timeout: `<Source>ImportErrorsAlarm` and the email. | No dev fixture of real size. After the first real run, read `ASK_HIBA_INGEST_SCOPE_DONE` and `REPORT Duration` in the importer log. | Low: [rate settings are unmeasured](status-and-risks.md#failure-modes) |
| D3.6 | The citation URL changes | Nothing | Move a page between 2 allowlisted test spaces, run R5, list `confluence/` in the Corpus bucket | none |
| D3.7 | A deprecated page until the next run | Nothing | Add the `deprecated` label to a test page, run R5, read its metadata file in S3 | [Not checked](status-and-risks.md#failure-modes): that `content/labels` lists the global `deprecated` label |
| D3.8 | The stale warning later | `<Source>ImportErrorsAlarm`, and the email "ask-hiba sync: import failed" names `StateCorruptError` | Upload `{` to `ingestion-state/confluence/<project or space>.json` in a scratch copy of the bucket, never the live one | none |
| D3.9 | Nothing | Nothing | The adapter regression imports a page with 51 labels, with `deprecated` last, checks the stored metadata and checks that the next import reads no body and writes no corpus object | none |
| D3.10 | `stale` on every answer until the first import ends | `GitLabImportDurationAlarm`, and `ImportSourceTimedOutExecutionsAlarm` for the ImportSource timeout | The first real sync with the full list; read `ASK_HIBA_INGEST_SCOPE_DONE` in the importer log | Low: an import that passes the 12 h timeout resumes from its state files after the expiry and the wait |
| D3.11 | Nothing at once; the next import tries again | A listing: `<Source>ImportStaleProjectAlarm`. A read: the `ASK_HIBA_INGEST_WAIT_TOO_LONG` log line only | Unit tests with fake sources and the ASL simulator; no live source has asked for more than 1 hour | Low: the `Retry-After` values of the real sources are not observed |

### D3.11 A source asks for a wait longer than 1 hour

GitLab or Confluence answers 429 or 503 with a `Retry-After` of more than 3,600 s, as seconds or as an HTTP date. The importer does not wait. That project or space fails at once, the other projects and spaces continue, and the next scheduled import tries it again. A `Retry-After` of exactly 3,600 s still waits, as a shorter one does.

- When the source asks while the importer lists, the importer keeps the saved listing progress and the stored documents, and records the scope as unreadable. The reason names the seconds asked for. The importer logs 1 `ASK_HIBA_INGEST_PROJECT_STALE` line, and the child returns `failed` with `ListingUnavailable`, as in D3.2. The import is complete with `partial: true`, unless every project or space is unreadable, which ends as in D3.1.
- When the source asks while the importer reads a document, the importer records the documents it read before the wait, keeps the saved list of documents still to read, and logs 1 `ASK_HIBA_INGEST_WAIT_TOO_LONG` line with `source`, `projectOrSpace` and `retryAfterSeconds`. It has no alarm. The child returns `failed` with `DocumentReadFailed`, so the import is incomplete and the last complete sync does not move, as in D4.3. The document is not counted as a failed read, so it is not held back after 3 such runs. The next import resumes at the saved list.
- When every project or space asks, for listings the run ends as D3.1 describes. For reads, the index request goes out with `importComplete: false`, and indexing runs without a commit.

## D4. Fetch

These failures happen while the importer reads each file or page.

### D4.1 A large file

There is no size cap on a body, so a 2 MB file is written like any other. The metadata budget (D5.1) is the only size rule, and it bounds the metadata file, not the body. A very large body can still slow the call or make the Knowledge Base fail that document.

### D4.2 A file that is not UTF-8

The read fails for good. The scope run holds the document back with the reason `not-utf8` and keeps its stored object. A new document is never indexed. A changed document keeps its old object, but its metadata file marks it as deprecated, so retrieval drops it. Answers carry `index.partial: true`.

### D4.3 One file still fails after retries

A read error persists after the retries, or a response has no valid base64 content. The read returns `unread`, the document is kept, and the state file counts the failure per document. The call returns `failed` with the error `DocumentReadFailed`, and the index request goes out with the import marked incomplete. The job runs, and FinaliseResult releases the lock with the reason `importIncomplete`. The last complete sync does not move, and later the whole source shows the stale warning. No email goes out.

A document that fails to read in 3 runs is held back with the reason `unread-3-runs`, and the import is then complete with `partial: true` ([Failures and held-back documents](sync-lock-state-and-limits.md#failures-and-held-back-documents) gives the rules).

### D4.4 A held-back document is logged once

The held-back log line and alarm fire once per held-back document version, so an unfixed document raises no further alarm.

Each row is 1 failure of this group:

| Row | Users see | Reported by | Failure test | Gap |
|---|---|---|---|---|
| D4.1 | Nothing, or a missing document | `S3VectorsKbKbIngestionFailureAlarm` if the Knowledge Base fails the document | R11 (a large file) | Low: [large bodies are unmeasured](status-and-risks.md#failure-modes) |
| D4.2 | `index.partial: true` | `<Source>ImportHeldBackAlarm` on the log line `ASK_HIBA_INGEST_HELD_BACK` | R11 (a non-UTF-8 file) | none |
| D4.3 | The stale warning later | `IndexSourceSourceFreshnessAlarm<source>` only | No safe dev trigger; the unit tests cover it | none |
| D4.4 | `index.partial: true` | `<Source>ImportHeldBackAlarm` once | R11, then R5 twice. The second run logs no held-back line. | Alarm missing, Low: count the held-back documents per run |

## D5. Write (S3 objects, metadata files)

These failures happen while the importer writes documents and their metadata files to the Corpus bucket.

### D5.1 A metadata file over the metadata cap

A front-matter title has no length bound, so the importer checks the metadata file before it writes, and the [Sync reference](sync-reference.md#stage-4-index) gives the cap. When a metadata file is over its size budget, the importer holds back the document with the reason `metadata-over-budget`. The same check holds back a metadata file that is not valid JSON of the expected shape, with the reason `metadata-malformed`. The document is not indexed, and answers carry `index.partial: true`.

### D5.2 The importer stops mid-write

A timeout or a crash stops a batch in the middle. The next call of that project or space recovers from the state file, which names the batch keys as in flight, and fetches each key again ([Resume rules of an importer call](sync-machines.md#resume-rules-of-an-importer-call) and [Writes](sync-lock-state-and-limits.md#writes) give the steps).

The timed-out call fails the whole source run: the machine waits, releases the lock and sends 1 email. Users see only a late sync.

### The write order and a half-written pair

A crash in the middle of a document leaves a half-written pair (only the body or only the metadata file written). [Why a half-written pair is safe to index](sync-lock-state-and-limits.md#why-a-half-written-pair-is-safe-to-index) explains why every half-written pair is safe, and [the state file of a scope](sync-lock-state-and-limits.md#the-state-file-of-a-scope) gives the write order.

Each row is 1 failure of this group:

| Row | Users see | Reported by | Failure test | Gap |
|---|---|---|---|---|
| D5.1 | `index.partial: true` | `<Source>ImportHeldBackAlarm` | R11 (a 1,100-character front-matter title) | none |
| D5.2 | A late sync | `<Source>ImportErrorsAlarm` and `<Source>ImportDurationAlarm` | none | none |

## D6. Index request and ingestion job

These failures happen between the index request and the end of the Knowledge Base ingestion job.

### D6.0 The index request does not start IndexSource

The consumer Lambda cannot start IndexSource, or the same run name arrives with another input. SQS retries the message and, after 5 receives, moves it to the dead-letter queue. The Source lock stays with the import until its fixed expiry plus the drain wait ([How a source run ends](#how-a-source-run-ends)), and the source is not synced this run.

### D6.1 Bedrock refuses the start

A definitive 4xx or a throttle refuses the start of the job, for example `ConflictException` or `ServiceQuotaExceededException`. The state retries `ConflictException`, `ServiceQuotaExceededException` and `ThrottlingException` ([IndexSource](sync-machines.md#indexsource) gives the waits). These refusals show that no job started. FinaliseResult then inspects the data source and, with no active job, releases the lock with the reason `startRejected`, and the machine sends an email. The source is not indexed this run, and the next schedule tries again.

A busy Knowledge Base returns `ConflictException` (HTTP 409), because only one job runs per Knowledge Base. The Service Quotas default `(Knowledge Bases) Concurrent ingestion jobs per knowledge base` is 1 and not adjustable in eu-west-1, as [Status and risks](status-and-risks.md#bedrock-concurrent-ingestion-job-quota) records.

### D6.2 The job fails

The job ends `FAILED` or `STOPPED`, or `COMPLETE` with failed documents or without statistics. FinaliseResult releases the lock with the reason `jobFailed` or `documentsFailed`, and the machine sends an email and ends in the state `IndexFailed` (error `IndexFailed`). The other source still runs (D1.4), and this run writes no last complete sync.

### D6.2a The job outcome is unknown

The start outcome is uncertain, the job status is unreadable, an active job exists, or the inspection fails. The email names the error `uncertainStart`, `unreadableStatus`, `activeJob` or `inspectionFailed`.

The job can still run, so FinaliseResult keeps the lock, and IndexSource sends 1 email. The lock has a fixed expiry that nothing renews ([The Source lock and its recovery](sync-lock-state-and-limits.md#the-source-lock-and-its-recovery)). The next schedule reads the recorded job, or lists the active jobs when no job is recorded, and recovers the lock when no job is active.

This run writes no last complete sync, and the source skips until that inspection succeeds (D2.2).

### D6.2b Recording the job id fails

The native write of the job id on the Source lock fails after its retries, or the run no longer owns the lock. The machine sends an email and ends in `IndexFailed`. The lock is kept, and the job runs on. This run writes no last complete sync.

### D6.3 The job reports an unknown status

The loop polls every 60 s until the IndexSource timeout, with no poll limit; a transient status-read error waits for the next poll. Users see the same as in D1.2.

### D6.4 The vector index or Knowledge Base is deleted or replaced

When the Knowledge Base is deleted, the sync fails when it starts the job. When the vector index is deleted, the start can succeed and the job then fails or reports failed documents. The query path maps the error to `retrieval/permanent` or `retrieval/invalid-input` (inferred).

Deleting the Knowledge Base breaks ingestion only, because the retriever calls the embedding model and S3 Vectors directly. Deleting the vector index breaks retrieval, and every question that reaches retrieval gets 502.

Hybrid search needs the `ENHANCED` index mode, and [Status and risks](status-and-risks.md#claims-we-have-not-verified) records that the default mode of an index in a new vector bucket is not confirmed.

### D6.5 A retried job start relies on untested `ClientToken` behaviour

IndexSource relies on Bedrock ignoring a retried `StartIngestionJob` with the same `ClientToken` while a job is running; that behaviour comes from AWS docs only ([StartIngestionJob](https://docs.aws.amazon.com/bedrock/latest/APIReference/API_agent_StartIngestionJob.html); inferred).

### D6.6 The job cannot index some documents but ends `COMPLETE`

For example, a metadata file is over the metadata cap. The Knowledge Base log then carries `number_of_resources_failed` above 0, and FinaliseResult releases with `documentsFailed` (D6.2). The failed documents are missing from answers or keep old vectors.

Each row is 1 failure of this group:

| Row | Users see | Reported by | Failure test | Gap |
|---|---|---|---|---|
| D6.0 | The stale warning later | `IndexSourceDlqAlarm`, or `IndexSourceQueueAgeAlarm` after 1 h | none | none |
| D6.1 | The source is not indexed this run | The email "ask-hiba sync: index failed" names `startRejected` | R5 with both sources configured | Bedrock can show an earlier job after a takeover. This is an accepted risk. |
| D6.2 | No last complete sync from this run | The email "ask-hiba sync: index failed" | A metadata file over the cap, placed straight into a scratch corpus. The importer holds such a document back before upload, so only a direct upload reaches the job. After a withdrawal, step 4 of the [urgent removal](../operations.md#urgent-removal) confirms `COMPLETE`, and the next job removes the vectors of a key with a removal marker. | none |
| D6.2a | The stale warning later | 1 email | Make the task fail in a copy of the machine (simulator test) | none |
| D6.2b | The stale warning later | The email "ask-hiba sync: index failed" names the DynamoDB error | none | none |
| D6.3 | As D1.2 | `IndexSourceTimedOutExecutionsAlarm` at the timeout | none | none |
| D6.4 | 502 on every question that reaches retrieval | `QueryApiApi5xxAlarm`, and the email "ask-hiba sync: index failed" | Never on the shared dev account. Use a scratch stack only. | Test missing, Medium |
| D6.5 | Nothing | Nothing | Read `ListIngestionJobs` after R5 | Test missing, Low |
| D6.6 | Missing documents, or old vectors | `S3VectorsKbKbIngestionFailureAlarm` on the first such event, and the email "ask-hiba sync: index failed" | As D6.2 | none |

## D7. Recording the last complete sync

These failures happen when IndexSource, through its FinaliseResult step, records the last complete sync and releases the source.

### D7.1 The commit transaction fails

A throttle, not a failed condition check, fails the commit transaction, which writes the last complete sync and deletes the Source lock in one transaction. Step Functions retries FinaliseResult 3 times, and the write is idempotent. When the retries run out, the machine sends an email and keeps the lock. Users see a delay only.

### D7.2 Publishing the freshness metric fails after the commit

FinaliseResult publishes the freshness metric after the commit, best effort. A failure logs `ASK_HIBA_SYNC_METRIC_FAILED`, the result marks the metric as not published, and the run still succeeds. Users see nothing, but the freshness alarm can go into alarm falsely once.

### D7.3 The last complete sync is older than `indexWarnAfterHours`

Every answer shows `index.stale: true`. The freshness alarm of the source goes into alarm before that.

### D7.4 The last complete sync item is missing or invalid

The item can be missing, invalid, in the future, or without a job id; the age is then unknown and reads as stale. Users see `index.updatedAt: null` and `stale: true`.

### D7.5 A newer import is already recorded

The commit finds a newer import of the source already recorded as the last complete sync. FinaliseResult then releases the lock and returns `superseded`, without a change to the last complete sync. The run ends in `Done`, a success, so no email goes out.

Each row is 1 failure of this group:

| Row | Users see | Reported by | Failure test | Gap |
|---|---|---|---|---|
| D7.1 | A delay only | The email "ask-hiba sync: index failed", only if the retries run out | none | none |
| D7.2 | Nothing | `ASK_HIBA_SYNC_METRIC_FAILED` and `metricPublished: false`; later, `IndexSourceSourceFreshnessAlarm<source>` can go into alarm | none | none |
| D7.3 | `index.stale: true` | `IndexSourceSourceFreshnessAlarm<source>` first | R7 | none |
| D7.4 | `index.updatedAt: null` and `stale: true` | Nothing | R7 with `snapshotCapturedAt` set to a future date | none |
| D7.5 | Nothing | Nothing | none | none |
