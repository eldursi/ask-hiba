# Sync machines

ImportSource and IndexSource are the 2 state machines that run each sync. ImportSource copies the changed documents of a source into S3, and IndexSource indexes them.

The [Sync reference](sync-reference.md) lists the parts of the sync, its schedules and the stages.

## Sync machines, state by state

To see the failure cases and when the next import can run, read the [failure modes](failure-modes.md).

### Reading the machines

A Choice is a state that picks the next state from conditions and runs the first one that is true. The conditions are written in JSONata, the expression language of the machines, and read the state data, the JSON that moves from state to state, through `$states.input`.

The word `status` has 4 meanings, depending on the object it belongs to, and the conditions always read it from 1 named field.

| Where | Values | Meaning |
|---|---|---|
| `importerAnswer.status`, the answer of 1 importer call | `more`, `retry`, `complete`, `failed` | The call stopped at its time margin, the source asked for a pause, the project or space is done, or it failed. |
| `cleanup.status`, the answer of the cleanup Lambda | `more`, `done` | Cleanup has more to remove, or it is finished. |
| `results[].status`, the answer of 1 child execution | `complete`, `failed`, `unsafe` | The importer's final answer, or `unsafe` when the child ended without a valid final answer, so a call may still be writing. |
| `outcome.status`, the answer of `FinaliseResult` | `indexed`, `superseded`, `released`, `retained` | The run committed the last complete sync, found a newer import already recorded, released the Source lock, or kept it. |

Unsafe means that a child, or the cleanup, ended in a way that leaves an importer call that may still be writing to the Corpus bucket, so the execution does not release the Source lock at once.

The drain is the wait of 960 s (`WaitForDrain`) after `MarkLockDraining`, during which no new call can start. A child execution always ends in a Succeed state, even when its answer is `unsafe`, so the console shows every child as succeeded.

### ImportSource

The machine has 3 endings: `Skipped` and `RequestSent` succeed, and `ImportFailed` follows a failure and an email.

| State | What it does |
|---|---|
| `SelectSource` | Picks the configuration of the source, fixed at CDK synth. An unknown source fails here. |
| `AcquireSourceLock` | Calls the acceptance Lambda, which locks the source for this execution, with a fixed expiry ([The Source lock and its recovery](sync-lock-state-and-limits.md#the-source-lock-and-its-recovery)), so that only 1 sync of that source runs at a time. When the acceptance Lambda fails after 3 retries, the execution goes to `ReleaseSourceLock`. |
| `SourceLockAcquired?` | Goes on to `ImportProjectsOrSpaces` when the source is locked. When another run holds the lock (its execution has not ended, or an ingestion job of the source is active), it goes to `Skipped`. |
| `Skipped` | Ends the execution with success and no email. |
| `ImportProjectsOrSpaces` | A Distributed Map that starts one child execution for each project or space; `sourceImport.<source>.concurrency` caps how many children run at once. A failed Map Run goes to `MarkLockDraining`. |
| `ImportSafe?` | Checks the results first. Any child that returned `unsafe` sends the run to `MarkLockDraining`, and cleanup does not run. A `results` value that is not a list, or is empty, goes on to cleanup, and `CheckCleanupAndResults` rejects it there. |
| `CleanupRemovedContent` | Calls the cleanup Lambda of the source, which removes the projects or spaces that left the allowlist, as [Removal of a scope](sync-lock-state-and-limits.md#removal-of-a-scope) describes. It returns `done` or `more`. An error goes to `MarkLockDraining`. |
| `CheckCleanupAndResults` | Routes on the results. While cleanup returns `more`, the machine calls it again. A `done` with a deferred scope goes to `MarkLockDraining`. A usable import goes to `SendIndexRequest`: a valid result (a non-empty list in which every child answered `complete` or `failed` and cleanup is `done` with 0 deferred) that is not all unreadable. When every project or space is unreadable (error `ListingUnavailable`), or the result is not valid (error `InvalidImportResult`), it goes to `ReleaseSourceLock`. |
| `SendIndexRequest` | Puts one index request on the queue. A send that fails after 3 retries goes to `ReleaseSourceLock`. |
| `RequestSent` | Ends the execution with success. The Source lock stays held for IndexSource. |
| `MarkLockDraining` | Marks the lock as draining, with `draining` and `drainUntil` on the lock item, so that no new call starts. |
| `WaitForDrain` | Waits 960 s, the drain, for importer calls that can still be writing. |
| `ReleaseSourceLock` | Deletes the lock if this execution is the owner. |
| `NotifyImportFailed` | Sends one email, "ask-hiba sync: import failed", with the error that ended the import. When `MarkLockDraining` or `ReleaseSourceLock` fails too, the email adds that error after it. |
| `ImportFailed` | Ends the execution as failed. |

Each child calls the importer Lambda until it gets a final result. The importer returns `more`, `retry`, `complete` or `failed`.

| Result | Meaning | What the child does |
|---|---|---|
| `more` | The call stopped at its time margin. | Calls again. |
| `retry`, with a wait in seconds | The source asked for a pause of 3,600 s or less. | Waits, then calls again. |
| `complete`, with `partial` | The project or space is done. `partial` is true when a document is held back, a document that the importer did not write because it could not read it or its metadata was invalid. | Returns the result. |
| `failed`, with `ListingUnavailable` | The listing failed, or the source asked for a pause of more than 3,600 s while it was listed. | Returns the result. |
| `failed`, with `DocumentReadFailed` | A listed document was unread, or the source asked for a pause of more than 3,600 s while a document was read. | Returns the result. |

The importer never returns a `retry` above 3,600 s. A longer `Retry-After` fails that project or space at once, and the next scheduled import tries again ([A source asks for a wait longer than 1 hour](failure-modes-document-path.md#d311-a-source-asks-for-a-wait-longer-than-1-hour)).

Any other result, or an importer error, ends the child as `unsafe`, because the call can still be writing. A child never ends as failed.

The only error the machine retries is a Lambda throttle (`Lambda.TooManyRequestsException`), up to 6 times with a wait that starts at 30 s, doubles and stops at 300 s, because a throttled call never ran.

| Child state | What it does |
|---|---|
| `CallImporter` | Calls the importer Lambda. An error after the throttle retries goes to `ReturnUnsafeWrites`. |
| `ImporterAnswer?` | Sends `more` back to `CallImporter`, `retry` to `WaitForRetryAfter`, `complete` or `failed` to `ReturnImportResult`, and anything else to `ReturnUnsafeWrites`. A `retry` counts only with `retryAfterSeconds` a whole number above 0, a `complete` only with `partial` true or false, and a `failed` only with one of the 2 errors in the table. |
| `WaitForRetryAfter` | Waits the number of seconds the importer returned (`retryAfterSeconds`), then calls again. |
| `ReturnImportResult` | Returns the project or space, the status, and `partial` or the error. |
| `ReturnUnsafeWrites` | Returns the status `unsafe`: a call may still write, so the parent execution drains. |

The cleanup Lambda removes documents and state files for projects or spaces that left the allowlist ([Removal of a scope](sync-lock-state-and-limits.md#removal-of-a-scope)). It also reports how many removed scopes it deferred because another call holds a live Owner mark on them. A `done` result with a deferred scope ends the run as an unsafe import: removed content can still be in the corpus, so no index request goes out.

The index request sets 2 flags. The import-complete flag, `importComplete`, is true when every child either finished its project or space or could not get its listing, and 1 child that could not read a listed document makes it false. The partial flag is true when any child finished with a held-back document, or any child could not get its listing.

The request goes out even when nothing changed, so the next run repairs a failed ingestion job.

If the draining mark itself fails, the execution does not drain or release: it sends an email and keeps the lock until the expiry plus the drain. To see how each run ends, read [how a source run ends](failure-modes-document-path.md#how-a-source-run-ends) in the failure modes.

??? example "The import phase on AWS"

    <div role="region" aria-label="The import phase on AWS: 1 ImportSource execution per source, 1 child per project or space, the S3 corpus and the 3 endings. Scroll horizontally to read the diagram." tabindex="0" style="overflow-x: auto;">
      <a href="../assets/diagrams/sync-import.svg"><img src="../assets/diagrams/sync-import.svg" alt="The import phase on AWS: 1 ImportSource execution per source, 1 child per project or space, the S3 corpus and the 3 endings" style="width: 1900px; max-width: none;"></a>
    </div>

??? example "ImportSource, state by state"

    Solid arrows are the normal path; dotted arrows are caught errors.

    ```mermaid
    %%{init: {"flowchart": {"wrappingWidth": 200, "nodeSpacing": 30, "rankSpacing": 40, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
    flowchart TD
      SS["SelectSource"] --> AI["AcquireSourceLock<br/>acceptance Lambda"]
      AI --> AQ{"SourceLockAcquired?"}
      AQ -->|no| SK(["Skipped<br/>no email"])
      AQ -->|yes| MAP["ImportProjectsOrSpaces<br/>Distributed Map, 1 child per project or space"]
      MAP --> IS{"ImportSafe?"}
      IS -->|a child unsafe| MD["MarkLockDraining<br/>draining and drainUntil on lock#n"]
      IS -->|no child unsafe| CL["CleanupRemovedContent<br/>cleanup Lambda, no round cap"]
      CL --> IR{"CheckCleanupAndResults"}
      IR -->|cleanup more| CL
      IR -->|cleanup done,<br/>a removed scope deferred| MD
      IR -->|safe| SR["SendIndexRequest<br/>SQS"]
      IR -->|every project or space unreadable,<br/>or invalid result| RL["ReleaseSourceLock<br/>delete lock#n if owner"]
      SR --> RS(["RequestSent<br/>lock kept for IndexSource"])
      MD --> DR["WaitForDrain<br/>wait for the drain"] --> RL
      RL --> NF["NotifyImportFailed<br/>ask-hiba sync: import failed"] --> IF(["ImportFailed"])
      AI -.error.-> RL
      MAP -.Map Run failed.-> MD
      CL -.error.-> MD
      SR -.send failed after 3 retries.-> RL
      MD -.error - no wait, no release,<br/>lock kept to expiry plus the drain.-> NF
      RL -.error - the email adds it,<br/>the lock may stay held.-> NF
      NF -.send failed.-> IF
    ```

??? example "The ImportSource child execution"

    ```mermaid
    %%{init: {"flowchart": {"wrappingWidth": 200, "nodeSpacing": 30, "rankSpacing": 40}}}%%
    flowchart TD
      IB["CallImporter<br/>importer Lambda"] --> IC{"ImporterAnswer?"}
      IC -->|more| IB
      IC -->|retry| WR["WaitForRetryAfter"] --> IB
      IC -->|complete, or failed ListingUnavailable<br/>or DocumentReadFailed| RIR(["ReturnImportResult"])
      IC -->|anything else| RU(["ReturnUnsafeWrites"])
      IB -.error after throttle retries.-> RU
    ```

### Resume rules of an importer call

An importer call has 900 s, and a large project or space needs many calls, so the importer follows these rules to let each call continue where the last one stopped. The sequence is in [How an importer call resumes after a stop](importing-and-indexing.md#how-an-importer-call-resumes-after-a-stop), and the state file rules are in [The state file of a scope](sync-lock-state-and-limits.md#the-state-file-of-a-scope).

1. A call that lost the Source lock (`LockLost`) writes nothing more, and a batch already in flight finishes. A live Owner mark of another call refuses the new call (`ScopeOwned`), and the child ends `unsafe`.
2. The call plans the work with rules that read no data from the source and write nothing, then fetches and writes documents in batches of 25, so a stop loses at most 25 documents of work.
3. When less than 120 s of the call is left, the call stops between documents, saves the listing, clears the Owner mark and returns `more`.

A call that times out or crashes does not resume inside the same run. The child ends `unsafe`, so the whole source run fails.

The call of the next run then finds the expired Owner mark, treats the in-flight keys as keys to refetch, and continues from the last saved state. The Owner mark write of that call moves the in-flight keys into the refetch list, empties the in-flight list and logs `ASK_HIBA_INGEST_RECOVERED`. It deletes nothing and does not block indexing.

### The index request queue

The index request goes to 1 shared SQS queue, with a visibility timeout of 180 s. A consumer Lambda, the function that reads the queue, takes 1 message at a time and starts 1 IndexSource run named after the source and the import id, or a hash when the name is over 80 characters.

A duplicate message with the same input starts nothing new, while the same name with another input fails the message. After 5 failed receives, the message goes to the dead-letter queue.

SQS delivery within 30 minutes is not guaranteed, so a late request can fail, and then the next schedule imports again.

| Item | Exact name |
|---|---|
| Name of the IndexSource run | `<source>-<importId>` |
| Dead-letter queue of the index queue | `IndexSourceDlq` |

### IndexSource

IndexSource runs these states to index the imported documents and record the last complete sync.

| State | What it does |
|---|---|
| `AcceptIndexRequest` | Calls the acceptance Lambda, and is the only step of the index run that checks the request. It moves the Source lock from the import owner to this run, with a fixed expiry ([The Source lock and its recovery](sync-lock-state-and-limits.md#the-source-lock-and-its-recovery)). A lost lock, a rejected request or a Lambda error after 3 retries goes to `NotifyIndexFailed`. |
| `StartIngestionJob` | Starts one Knowledge Base ingestion job for the source's data source. A start error goes to `FinaliseResult`. |
| `SaveJobIdOnLock` | Writes the job id (`indexJobId`) to the Source lock, only while this run owns it. Any error on that write sends an email and keeps the lock, and a throttle does so only after the retries. |
| `WaitJob` | Waits 60 s. There is no poll limit; the 24-hour timeout is the bound. |
| `GetJob` | Reads the job. A transient read error (a timeout, a server error or a throttle) waits for the next poll, and any other error goes to `FinaliseResult`. |
| `CheckJobAndOutcome` | Sends a running job back to `WaitJob`, and an ended job (COMPLETE, FAILED or STOPPED) to `FinaliseResult`. It runs a second time after `FinaliseResult`, and reads the outcome: `indexed`, `superseded` or `released` with the reason `importIncomplete` go to `Done`, and any other outcome goes to `NotifyIndexFailed`, with the reason, or the status when there is no reason, as the error of the email. |
| `FinaliseResult` | Calls the FinaliseResult Lambda, which decides the result. When the Lambda itself fails after 3 retries, IndexSource sends the email and keeps the lock. |
| `NotifyIndexFailed` | Sends one email, "ask-hiba sync: index failed". |
| `Done` | Ends a successful run: `indexed`, `superseded` or `importIncomplete`. |
| `IndexFailed` | The Fail state that ends every other run. |

The acceptance Lambda can hand over an expired import lock that nobody reclaimed. The move fails when another owner holds the lock or when no lock exists.

A rejected request never takes a free or expired lock from another owner.

The client token of the ingestion job (`ClientToken`) is the SHA-256 of the run name, so a retry cannot start a second paid job while the first runs.

When a refusal shows that no job started (a conflict, a quota refusal or a throttle: `ConflictException`, `ServiceQuotaExceededException` or `ThrottlingException`), IndexSource retries the start up to 10 times, with waits from 60 s doubling to at most 30 minutes, so it waits up to about 3 hours for the Knowledge Base. A busy Knowledge Base refuses a second job with a conflict (HTTP 409).

Any other error goes to `FinaliseResult`. IndexSource does not repeat an uncertain start, and the next schedule inspects Bedrock instead.

When the job ends, the FinaliseResult Lambda decides the outcome as listed in [The outcomes of FinaliseResult](#the-outcomes-of-finaliseresult) and [how a source run ends](failure-modes-document-path.md#how-a-source-run-ends).

After a clean commit, FinaliseResult publishes the metric of the last complete sync (`LastCompleteSyncUpdated`) on a best-effort basis. A failed publish logs `ASK_HIBA_SYNC_METRIC_FAILED`, returns success with `metricPublished: false`, and changes nothing else: it cannot start a job, reverse the commit or restore the lock.

??? example "The index phase on AWS"

    <div role="region" aria-label="The index phase on AWS: the index request queue, 1 IndexSource run per request, the Bedrock ingestion job and the FinaliseResult outcomes. Scroll horizontally to read the diagram." tabindex="0" style="overflow-x: auto;">
      <a href="../assets/diagrams/sync-index.svg"><img src="../assets/diagrams/sync-index.svg" alt="The index phase on AWS: the index request queue, 1 IndexSource run per request, the Bedrock ingestion job and the FinaliseResult outcomes" style="width: 1900px; max-width: none;"></a>
    </div>

??? example "IndexSource, state by state"

    ```mermaid
    %%{init: {"flowchart": {"wrappingWidth": 200, "nodeSpacing": 30, "rankSpacing": 40}}}%%
    flowchart TD
      AR["AcceptIndexRequest<br/>acceptance Lambda: lock import# to index#"] --> SJ["StartIngestionJob<br/>retry Conflict, Quota, Throttling 10 times, 60 s doubling to 30 min"]
      SJ --> RJ["SaveJobIdOnLock<br/>indexJobId on lock#source"]
      RJ --> WJ["WaitJob 60 s"] --> GJ["GetJob"] --> FN{"CheckJobAndOutcome"}
      FN -->|job running| WJ
      FN ---->|job ended| FR["FinaliseResult<br/>FinaliseResult Lambda"]
      SJ -.start error.-> FR
      GJ -.transient error.-> WJ
      GJ -.other error.-> FR
      FR --> FN
      FN -->|indexed, superseded,<br/>import incomplete| DN(["Done"])
      FN -->|any other outcome| NT["NotifyIndexFailed<br/>ask-hiba sync: index failed"]
      AR -.error - LockLost, RequestRejected.-> NT
      RJ -.error, lock kept.-> NT
      FR -.Lambda error.-> NT
      NT --> FL(["IndexFailed"])
    ```

### The outcomes of FinaliseResult

IndexSource sends the job status and the index request to the FinaliseResult Lambda. Only the first row moves the last complete sync: one `TransactWriteItems` call puts the source item, which holds `snapshotCapturedAt`, `indexedAt`, `jobId` and `partial`, and deletes the lock item if this run is the owner.

When the lock is kept, the next scheduled `AcquireSourceLock` takes it back ([The Source lock and its recovery](sync-lock-state-and-limits.md#the-source-lock-and-its-recovery)).

| Input | Outcome | Source lock | Email | Run ends |
|---|---|---|---|---|
| Job COMPLETE, 0 failed documents, import complete | `indexed`: last complete sync written | deleted | no | `Done` |
| The same, but a newer import is already recorded | `superseded` | released | no | `Done` |
| Job COMPLETE, 0 failed documents, import incomplete | `released`, `importIncomplete` | released | no | `Done` |
| Job FAILED or STOPPED | `released`, `jobFailed` | released | yes | `IndexFailed` |
| Job COMPLETE with failed documents, or with no failed-document count | `released`, `documentsFailed` | released | yes | `IndexFailed` |
| Definitive start error, no active job on this source's data source | `released`, `startRejected` | released | yes | `IndexFailed` |
| Definitive start error, a job is active on this data source | `retained`, `activeJob` | kept | yes | `IndexFailed` |
| Uncertain start error | `retained`, `uncertainStart` | kept | yes | `IndexFailed` |
| Unreadable job status | `retained`, `unreadableStatus` | kept | yes | `IndexFailed` |
| The data source cannot be inspected | `retained`, `inspectionFailed` | kept | yes | `IndexFailed` |
