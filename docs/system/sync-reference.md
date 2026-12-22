# Sync reference

In order to look up how the sync behaves in each case, we give here the states of the 2 sync step functions, the results of the importer, the timings, the source lock, the state file of a scope and the limits of the sync. To follow a sync in the order it happens, with the actor of each step, read [Importing and indexing](importing-and-indexing.md).

## The parts of the sync

A sync relies on these parts:

- ImportSource is the AWS Step Functions state machine, the AWS service that runs workflows as a set of states, that copies the changed documents of one source into S3. It has 15 states. For each project or space it starts a child execution, which runs a child state machine with 5 states. The ImportSource run that starts the children is the parent execution.
- IndexSource is the state machine that indexes one source in the Knowledge Base and records its last complete sync. It has 10 states.
- The source lock is one DynamoDB item per source in SystemStateTable, the DynamoDB system state table. It names its owner, and only the owner writes the documents of the source or indexes them.
- An index request is the message, in Amazon SQS (the AWS message queue service), that ImportSource sends after a usable import, an import that finished without an unsafe result and without deferred cleanup. It has 5 keys.

Both machines have fixed names in the AWS console, and the sync parts exist only when at least one GitLab project or Confluence space is configured for import. To read why each import ends with a queued index request, see [the ADR on queued index requests](../adr/0022-each-source-import-ends-with-a-queued-index-request.md).

| Part | Exact name |
|---|---|
| ImportSource in the console | `RagIngestionStack-import-source` |
| IndexSource in the console | `RagIngestionStack-index-source` |
| Key of the source lock | `lock#<source>` |
| Owner of the lock during an import | `import#<execution name>` |
| Owner of the lock during indexing | `index#<run name>` |
| Keys of an index request | `source`, `importId`, `snapshotCapturedAt`, `importComplete`, `partial` |
| Settings that configure the sources | `gitlabProjects`, `confluenceSpaces` |

### The sync machines and the importers

Each of the 2 sources has its own schedule, ImportSource execution, importer and cleanup Lambda, whereas the queue, the acceptance Lambda, IndexSource and the Knowledge Base are shared. The importers, the cleanup Lambdas and the Knowledge Base always exist, while the sync machines and their schedules exist only when a GitLab project or a Confluence space is configured. Each importer has its own reserved concurrency (a fixed number of runs that AWS keeps for that Lambda), set per source.

??? example "The sync machines and the importers"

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
        SFG -->|"CallImporter,<br/>cleanup"| LGL
        SFC -->|"CallImporter,<br/>cleanup"| LCF
        SFG -->|"AcquireSourceLock"| ACC
        SFC --> ACC
        SFG --> Q
        SFC --> Q
        Q --> CONS -->|"start run"| SFI
        SFI -->|"AcceptIndexRequest"| ACC
        SFI -->|"StartIngestionJob,<br/>poll"| KB
        SFI -->|"FinaliseResult"| FIN
    ```

### What the importers and the Knowledge Base use

The 2 importer Lambdas read the source lock in DynamoDB and write the corpus and the state files to S3, by the rules in [Resume rules of an importer call](#resume-rules-of-an-importer-call). The Knowledge Base reads the 2 indexed prefixes and writes the vectors.

??? example "What the importers and the Knowledge Base use"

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

## Schedules

Each source has its own EventBridge Scheduler schedule, which starts one ImportSource execution at fixed times, and to see when and why a GitLab failure does not stop Confluence, read [How a sync starts](importing-and-indexing.md#how-a-sync-starts). The schedules are disabled until a context setting turns them on. When a schedule cannot start the machine, it retries 2 times within 1 hour and then puts the event on the dead-letter queue of the schedules.

| Item | Exact name or value |
|---|---|
| Input of the execution | `{"source":"<name>"}` |
| State of the schedules until turned on | `DISABLED` |
| Setting that turns them on | `syncSchedulesEnabled` (true) |
| Dead-letter queue of the schedules | `ScheduleDlq` |

## Sync machines, state by state

The tables and flowcharts below give every state of the 2 sync step functions, ImportSource and IndexSource. Each state carries the name in the synthesised definition, which is the name the AWS console shows.

- ImportSource runs an execution for each source. Its input names the source, and it has a timeout. It has 15 top-level states, and its child execution has 5 states.
- IndexSource runs a run for each index request, with a timeout. It has 10 states.

To see the failure cases and when the next import can run, read the [failure modes](failure-modes.md).

### Reading the machines

In order to read the conditions in the machines, this part explains the 3 words they use. A Choice is a state that picks the next state from conditions, and it runs the first condition that is true. The conditions are written in JSONata, the expression language of the machines, and they read the state data, the JSON that moves from state to state, through `$states.input`. Each state adds fields to the state data, and the table below gives every field that a condition reads or a state adds.

| Field | Written by | Values | What it means |
|---|---|---|---|
| `source` | The schedule input | `gitlab` or `confluence` | The source of the run. |
| `functionArn`, `cleanupArn`, `projectsOrSpaces`, `concurrency` | `SelectSource` | ARNs, a list of names, a number | The importer and cleanup Lambdas of the source, its allowlist, and how many child executions run at once. |
| `acquired` | `AcquireSourceLock`, from the acceptance Lambda | `true` or `false` | `true` when this execution now owns the source lock. `false` when another run holds it, so the run skips. |
| `results` | `ImportProjectsOrSpaces` | A list with 1 answer for each project or space | The child answers, each with `projectOrSpace`, a `status` and `partial` or `error`. It replaces `projectsOrSpaces`. |
| `cleanup` | `CleanupRemovedContent`, from the cleanup Lambda | `status` is `more` or `done`, and `deferred` is a whole number of 0 or more | `more` means the call stopped at its time margin and has more to remove, so the machine calls it again. `done` means every removed scope is handled, except the `deferred` ones that another call still owns. |
| `importerAnswer` | `CallImporter`, from the importer Lambda | `status` is `more`, `retry`, `complete` or `failed`, with `retryAfterSeconds`, `partial` or `error` | The answer of the last importer call of a child. The table of importer results below gives each value. |
| `error` | The Catch of a state, or the Choice that sends the run to the failure path | An error name | The reason the run fails. It is also the Step Functions variable `$error` that `NotifyImportFailed` and `NotifyIndexFailed` write in the email. |
| `request` | The index request that starts IndexSource | The 5 keys of the index request | What the importer run found, as `source`, `importId`, `snapshotCapturedAt`, `importComplete` and `partial`. |
| `dataSourceId` | `AcceptIndexRequest`, from the acceptance Lambda | A Knowledge Base data source id | The data source of the source. |
| `jobId`, `job` | `StartIngestionJob`, and `GetJob` | The job id, and the job as Bedrock reports it, with `Status` `STARTING`, `IN_PROGRESS`, `COMPLETE`, `FAILED` or `STOPPED` | The Ingestion job that this run started, and its last read. |
| `startError`, `statusError` | The Catch of `StartIngestionJob`, and of `GetJob` | An error name | The job did not start, or its status cannot be read. `FinaliseResult` gets exactly 1 of `job`, `startError` and `statusError`. |
| `outcome` | `FinaliseResult`, from the FinaliseResult Lambda | `status` is `indexed`, `superseded`, `released` or `retained`, with a `reason` for the last 2 | What the run did with the source lock and the Last complete sync. [The outcomes of FinaliseResult](#the-outcomes-of-finaliseresult) gives each case. |

The word `status` has 4 different meanings, depending on the object it belongs to. The conditions always read it from 1 named field.

| Where | Values | Meaning |
|---|---|---|
| `importerAnswer.status`, the answer of 1 importer call | `more`, `retry`, `complete`, `failed` | The call stopped at its time margin, the source asked for a pause, the project or space is done, or it failed. |
| `cleanup.status`, the answer of the cleanup Lambda | `more`, `done` | Cleanup has more to remove, or it is finished. |
| `results[].status`, the answer of 1 child execution | `complete`, `failed`, `unsafe` | The importer's final answer, or `unsafe` when the child ended without a valid final answer, so a call may still be writing. |
| `outcome.status`, the answer of `FinaliseResult` | `indexed`, `superseded`, `released`, `retained` | The run committed the Last complete sync, found a newer import already recorded, released the source lock, or kept it. |

These words have a fixed meaning in the machines:

- Unsafe: a child, or the cleanup, ended in a way that leaves an importer call that may still be writing to the Corpus bucket. The execution does not release the source lock at once.
- Drain: the wait of 960 s (`WaitForDrain`) after `MarkLockDraining`. During it no new call can start, so a call that is still writing ends before `ReleaseSourceLock` frees the lock.
- Child execution: the Standard execution that the Distributed Map `ImportProjectsOrSpaces` starts for 1 project or space. It runs the 5 states of the child, and it always ends in a Succeed state, even when its answer is `unsafe`, so the console shows every child as succeeded.

Each Choice asks 1 question, and its branches are the answers:

| Choice | Question | Branches |
|---|---|---|
| `SourceLockAcquired?` | Does this execution own the source lock? | `acquired` is `true`: `ImportProjectsOrSpaces`. Anything else: `Skipped`. |
| `ImportSafe?` | Did any child answer `unsafe`? | Yes, when `results` is a list and 1 or more entries have the status `unsafe`: `MarkLockDraining`, with the `error` of the first `unsafe` child. Otherwise: `CleanupRemovedContent`. Any other shape of `results` goes on to cleanup, and `CheckCleanupAndResults` rejects it there. |
| `CheckCleanupAndResults` | What follows cleanup? It has 4 branches, tested in this order. | (1) `cleanup.status` is `more`: `CleanupRemovedContent` again. (2) `cleanup.status` is `done` and `cleanup.deferred` is a whole number above 0: `MarkLockDraining` with the error `CleanupDeferred`, because a removed scope is still in the corpus. (3) The results are valid and not all unreadable: `SendIndexRequest`. (4) Anything else: `ReleaseSourceLock`, with the error `ListingUnavailable` when the results are valid and every project or space is unreadable, and `InvalidImportResult` when they are not valid. |
| `ImporterAnswer?` | What did the importer answer? It has 4 branches, tested in this order. | (1) `more`: `CallImporter` again. (2) `retry` with `retryAfterSeconds` a whole number above 0: `WaitForRetryAfter`. (3) `complete` with `partial` true or false, or `failed` with the error `ListingUnavailable` or `DocumentReadFailed`: `ReturnImportResult`. (4) Anything else: `ReturnUnsafeWrites`. |
| `CheckJobAndOutcome` | Is the job over, and did the run succeed? It runs twice, after `GetJob` and after `FinaliseResult`, and has 4 branches, tested in this order. | (1) `outcome` exists and its status is `indexed`, `superseded`, or `released` with the reason `importIncomplete`: `Done`. (2) `outcome` exists with any other status: `NotifyIndexFailed`, with the error set to the `reason`, or the `status` when there is no reason. (3) `job.Status` is `COMPLETE`, `FAILED` or `STOPPED`: `FinaliseResult`. (4) Anything else, the job is still running: `WaitJob`. |

A results list is valid when it is a non-empty list, every child answered `complete` or `failed`, and cleanup is `done` with 0 deferred scopes. It is all unreadable when every child failed with `ListingUnavailable`, which means the source is unavailable and not that the import is partial. The index request sets `importComplete` to false when 1 child failed with `DocumentReadFailed`, and `partial` to true when 1 child held back a document or could not list its project or space.

### ImportSource

ImportSource locks the source, imports each project or space in a child execution, cleans up the projects or spaces that left the allowlist, and sends the index request. The machine has 3 endings: `Skipped` and `RequestSent` succeed, and `ImportFailed` follows a failure and an email.

| State | What it does |
|---|---|
| `SelectSource` | Picks the configuration of the source, which is fixed when we build the CloudFormation template (the CDK synth). An unknown source fails here. |
| `AcquireSourceLock` | Calls the acceptance Lambda, the function that guards the source lock, which locks the source for this execution, so that only one sync of that source runs at a time, with an expiry 45,000 s after the execution start. When the acceptance Lambda fails after 3 retries, the execution goes to `ReleaseSourceLock`. |
| `SourceLockAcquired?` | Goes on to `ImportProjectsOrSpaces` when the source is locked. When another run holds the lock, or a previous execution is still running (status `RUNNING` or `PENDING_REDRIVE`), it goes to `Skipped`. |
| `Skipped` | Ends the execution with success and no email. |
| `ImportProjectsOrSpaces` | A Distributed Map, a Step Functions state that runs a child execution for each item. It starts one child execution for each project or space, and the per-source concurrency setting `sourceImport.<source>.concurrency` caps how many children run at once. A failed Map Run goes to `MarkLockDraining`. |
| `ImportSafe?` | Checks the results first. Any child that returned `unsafe` sends the run to `MarkLockDraining`, and cleanup does not run. A `results` value that is not a list, or is empty, goes on to cleanup, and `CheckCleanupAndResults` rejects it there. |
| `CleanupRemovedContent` | Calls the cleanup Lambda of the source, which removes the projects or spaces that left the allowlist, as [Removal of a scope](#removal-of-a-scope) describes. It returns `done` or `more`. An error goes to `MarkLockDraining`. |
| `CheckCleanupAndResults` | Routes on the results. While cleanup returns `more`, the machine calls it again. A `done` with a deferred scope goes to `MarkLockDraining`. A usable import goes to `SendIndexRequest`: a valid result, which is a non-empty list in which every child answered `complete` or `failed` and cleanup is `done` with 0 deferred, that is not all unreadable. When every project or space is unreadable (error `ListingUnavailable`), or the result is not valid (error `InvalidImportResult`), it goes to `ReleaseSourceLock`. [Reading the machines](#reading-the-machines) lists the 4 branches. |
| `SendIndexRequest` | Puts one index request on the queue. A send that fails after 3 retries goes to `ReleaseSourceLock`. |
| `RequestSent` | Ends the execution with success. The source lock stays held for IndexSource. |
| `MarkLockDraining` | Marks the lock as draining, with `draining` and `drainUntil` on the lock item, so that no new call starts. |
| `WaitForDrain` | Waits 960 s, the drain, for importer calls that can still be writing. |
| `ReleaseSourceLock` | Deletes the lock if this execution is the owner. |
| `NotifyImportFailed` | Sends one email, "RAG sync: import failed", with the error that ended the import. When `MarkLockDraining` or `ReleaseSourceLock` fails too, the email adds that error after it. |
| `ImportFailed` | Ends the execution as failed. |

Each child calls the importer Lambda, the function that reads one project or space from the source and writes its documents to the Corpus bucket, and calls it again until it gets a final result. The importer returns one of 4 results:

| Result | Meaning | What the child does |
|---|---|---|
| `more` | The call stopped at its time margin. | Calls again. |
| `retry`, with a wait in seconds | The source asked for a pause of 3,600 s or less. | Waits, then calls again. |
| `complete`, with `partial` | The project or space is done. `partial` is true when a document is held back, a document that the importer did not write because it could not read it or its metadata was invalid. | Returns the result. |
| `failed`, with `ListingUnavailable` | The listing failed, or the source asked for a pause of more than 3,600 s while it was listed. | Returns the result. |
| `failed`, with `DocumentReadFailed` | A listed document was unread, or the source asked for a pause of more than 3,600 s while a document was read. | Returns the result. |

The importer never returns a `retry` above 3,600 s (`MAX_REQUESTED_WAIT_SECONDS` in `ingestion/core/retry.ts`). A longer `Retry-After` fails that project or space at once, so the child never waits more than 1 hour, and the other children continue. The call does not shorten the wait: the source is not called before it asked. Exactly 3,600 s still waits. A listing keeps its saved progress and is recorded as unreadable, with the seconds asked for in the reason. A read keeps its saved list of documents and logs 1 `RAG_INGEST_WAIT_TOO_LONG` line, and no failure is counted for the document. The next scheduled import tries again.

Any other result, or an importer error, ends the child as `unsafe`, because the call can still be writing. A child never ends as failed. The only error the machine retries is a Lambda throttle (`Lambda.TooManyRequestsException`), up to 6 times with a wait that starts at 30 s, doubles and stops at 300 s, because a throttled call never ran.

| Child state | What it does |
|---|---|
| `CallImporter` | Calls the importer Lambda. An error after the throttle retries goes to `ReturnUnsafeWrites`. |
| `ImporterAnswer?` | Sends `more` back to `CallImporter`, `retry` to `WaitForRetryAfter`, `complete` or `failed` to `ReturnImportResult`, and anything else to `ReturnUnsafeWrites`. A `retry` counts only with `retryAfterSeconds` a whole number above 0, a `complete` only with `partial` true or false, and a `failed` only with the error `ListingUnavailable` or `DocumentReadFailed`. Any other answer is `unsafe`. |
| `WaitForRetryAfter` | Waits the number of seconds the importer returned (`retryAfterSeconds`), then calls again. |
| `ReturnImportResult` | Returns the project or space, the status, and `partial` or the error. |
| `ReturnUnsafeWrites` | Returns the status `unsafe`: a call may still write, so the parent execution drains. |

The cleanup Lambda removes documents and state files for projects or spaces that left the allowlist ([Removal of a scope](#removal-of-a-scope)). It also reports how many removed scopes it deferred because another call holds a live owner mark on them. A `done` result with a deferred scope ends the run as an unsafe import: removed content can still be in the corpus, so no index request goes out, and the next scheduled import cleans the scope.

The index request sets 2 flags. The import-complete flag, `importComplete`, is true when every child either finished its project or space or could not get its listing, and one child that could not read a listed document makes it false. The partial flag is true when any child finished with a held-back document, or any child could not get its listing. The request goes out even when nothing changed, so the next run repairs a failed Ingestion job. IndexSource starts the Ingestion job, and the importers never do.

An import is unsafe in 4 cases: a child answered `unsafe`, cleanup ended with deferred scopes, a Map Run failed, or cleanup returned an error. For an unsafe import, the execution marks the lock as draining, so that no new call starts, then waits for the drain, for importer calls that can still be writing. It then releases the lock, sends one email and ends in `ImportFailed`. Any other failure releases the lock at once. If the draining mark itself fails, the execution does not drain or release: it sends an email and keeps the lock until the expiry plus the drain. To see how each run ends, read [how a source run ends](failure-modes-document-path.md#how-a-source-run-ends) in the failure modes.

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
      RL --> NF["NotifyImportFailed<br/>RAG sync: import failed"] --> IF(["ImportFailed"])
      AI -.error.-> RL
      MAP -.Map Run failed.-> MD
      CL -.error.-> MD
      SR -.send failed after 3 retries.-> RL
      MD -.error - no wait, no release,<br/>lock kept to expiry plus the drain.-> NF
    ```

??? example "The ImportSource child execution"

    `ImportProjectsOrSpaces` starts a child execution for each project or space. Each child execution calls the importer until it gets a final answer. It has 2 endings, and the parent execution drains when any child ends in `ReturnUnsafeWrites`, because a call may still write.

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

An importer call has 900 s, and a large project or space needs many calls. In order to let each call continue where the last one stopped, the importer follows the rules below. To see the full rules of the state file, read [The state file of a scope](#the-state-file-of-a-scope).

1. Each project or space has one state file in S3, and every write to it is conditional on the ETag of the previous write.
2. The call first checks the event and the source lock: the owner, the expiry and the draining flag. It checks the lock again before every batch, and a call that lost the lock (`LockLost`) writes nothing more. A batch already in flight finishes.
3. The call reads the state file. If nothing is left to do (for GitLab, the head equals the stored cursor), it returns `complete` with 0 writes. A live owner mark of another call refuses the new call (`ScopeOwned`), and the child ends `unsafe`.
4. A call with in-flight keys, or with documents to fetch or remove, writes its owner mark in the state file before it writes them. A call that only saves a listing or moves the cursor writes the state file once, with no owner mark, on the same ETag condition. The owner mark write also moves the keys that an earlier dead call left in flight into a refetch list, and logs a recovery event (`RAG_INGEST_RECOVERED`). It deletes nothing.
5. The call lists the changes, or resumes the listing that a paused call saved in the state file. It plans the work with rules that read no data from the source and write nothing, removes the gone documents, then fetches and writes the rest in batches of 25 documents. Before each batch the state file names the keys of the batch as in flight, and after the batch it records the new versions, SHA-256 values and ETags. As a result, a stop loses at most 25 documents of work.
6. When less than 120 s of the call is left, the call stops between documents, saves the listing, clears the owner mark and returns `more`.
7. The cursor moves only when no document of the scope is unread or pending. At the end of every normal call the owner mark is cleared.

A call that times out or crashes does not resume inside the same run. The child ends `unsafe`, so the whole source run fails. The call of the next run then finds the expired owner mark, treats the in-flight keys as keys to refetch, and continues from the last saved state.

### The index request queue

The index request goes to one shared SQS queue, with a visibility timeout of 180 s. A consumer Lambda, the function that reads the queue, takes one message at a time and starts one IndexSource run named after the source and the import id, or a hash when the name is over 80 characters. A duplicate message with the same input starts nothing new, while the same name with another input fails the message. After 5 failed receives, the message goes to the dead-letter queue of the queue, a second queue that keeps the messages that failed. SQS delivery within 30 minutes is not guaranteed, so a late request can fail, and then the next schedule imports again.

| Item | Exact name |
|---|---|
| Name of the IndexSource run | `<source>-<importId>` |
| Dead-letter queue of the index queue | `IndexSourceDlq` |

### IndexSource

In order to index the imported documents and record the last complete sync, IndexSource runs these states. An error before the job exists, or a failed save of the job id, goes straight to `NotifyIndexFailed`. A start or status error goes to `FinaliseResult`, which decides whether the source lock is released or kept.

| State | What it does |
|---|---|
| `AcceptIndexRequest` | Calls the acceptance Lambda, and is the only step of the index run that checks the request. It moves the source lock from the import owner to this run, with an expiry 86,400 s after the run start. A lost lock, a rejected request or a Lambda error after 3 retries goes to `NotifyIndexFailed`. |
| `StartIngestionJob` | Starts one Knowledge Base ingestion job for the source's data source. A start error goes to `FinaliseResult`. |
| `SaveJobIdOnLock` | Writes the job id (`indexJobId`) to the source lock, only while this run owns it. Any error on that write, except a throttle, sends an email and keeps the lock. |
| `WaitJob` | Waits 60 s. |
| `GetJob` | Reads the job. A transient read error (a timeout, a server error or a throttle) waits for the next poll, and any other error goes to `FinaliseResult`. |
| `CheckJobAndOutcome` | Sends a running job back to `WaitJob`, and an ended job (COMPLETE, FAILED or STOPPED) to `FinaliseResult`. It runs a second time after `FinaliseResult`, and reads the outcome: `indexed`, `superseded` or `released` with the reason `importIncomplete` go to `Done`, and any other outcome goes to `NotifyIndexFailed`, with the reason, or the status when there is no reason, as the error of the email. |
| `FinaliseResult` | Calls the FinaliseResult Lambda, which decides the result. When the Lambda itself fails after 3 retries, IndexSource sends the email and keeps the lock. |
| `NotifyIndexFailed` | Sends one email, "RAG sync: index failed". |
| `Done` | Ends a successful run: `indexed`, `superseded` or `importIncomplete`. |
| `IndexFailed` | The Fail state that ends every other run. |

The acceptance Lambda can hand over an expired import lock that nobody reclaimed. The move fails when another owner holds the lock or when no lock exists, and a rejected request never takes a free or expired lock from another owner.

The client token of the ingestion job (`ClientToken`) is the SHA-256 of the run name, so a retry cannot start a second paid job while the first runs. The same token did start a new job after the first one completed, so the token is not a way to find an earlier job. When a refusal shows that no job started (a conflict, a quota refusal or a throttle: `ConflictException`, `ServiceQuotaExceededException` or `ThrottlingException`), IndexSource retries the start 3 times, 300 s apart. A busy Knowledge Base refuses a second job with a conflict (HTTP 409). Any other error goes to `FinaliseResult`. IndexSource does not repeat an uncertain start, and the next schedule inspects Bedrock instead.

IndexSource polls the job every 60 s. There is no poll limit; the 24-hour timeout is the bound.

When the job ends, the FinaliseResult Lambda decides the outcome as listed in [The outcomes of FinaliseResult](#the-outcomes-of-finaliseresult) and [how a source run ends](failure-modes-document-path.md#how-a-source-run-ends). A rejected request never releases another owner's lock. After a clean commit, FinaliseResult publishes the metric of the last complete sync (`LastCompleteSyncUpdated`) on a best-effort basis. A failed publish logs `RAG_SYNC_METRIC_FAILED`, returns success with `metricPublished: false`, and changes nothing else: it cannot start a job, reverse the commit or restore the lock.

??? example "The index phase on AWS"

    <div role="region" aria-label="The index phase on AWS: the index request queue, 1 IndexSource run per request, the Bedrock ingestion job and the FinaliseResult outcomes. Scroll horizontally to read the diagram." tabindex="0" style="overflow-x: auto;">
      <a href="../assets/diagrams/sync-index.svg"><img src="../assets/diagrams/sync-index.svg" alt="The index phase on AWS: the index request queue, 1 IndexSource run per request, the Bedrock ingestion job and the FinaliseResult outcomes" style="width: 1900px; max-width: none;"></a>
    </div>

??? example "IndexSource, state by state"

    ```mermaid
    %%{init: {"flowchart": {"wrappingWidth": 200, "nodeSpacing": 30, "rankSpacing": 40}}}%%
    flowchart TD
      AR["AcceptIndexRequest<br/>acceptance Lambda: lock import# to index#"] --> SJ["StartIngestionJob<br/>retry Conflict, Quota, Throttling 3 x 300 s"]
      SJ --> RJ["SaveJobIdOnLock<br/>indexJobId on lock#source"]
      RJ --> WJ["WaitJob 60 s"] --> GJ["GetJob"] --> FN{"CheckJobAndOutcome"}
      FN -->|job running| WJ
      FN ---->|job ended| FR["FinaliseResult<br/>FinaliseResult Lambda"]
      SJ -.start error.-> FR
      GJ -.transient error.-> WJ
      GJ -.other error.-> FR
      FR --> FN
      FN -->|indexed, superseded,<br/>import incomplete| DN(["Done"])
      FN -->|any other outcome| NT["NotifyIndexFailed<br/>RAG sync: index failed"]
      AR -.error - LockLost, RequestRejected.-> NT
      RJ -.error, lock kept.-> NT
      FR -.Lambda error.-> NT
      NT --> FL(["IndexFailed"])
    ```

### The outcomes of FinaliseResult

IndexSource sends the job status and the index request to the FinaliseResult Lambda. Only the first row moves the Last complete sync: one `TransactWriteItems` call puts the source item, which holds `snapshotCapturedAt`, `indexedAt`, `jobId` and `partial`, and deletes the lock item if this run is the owner.

When the lock is kept, the next scheduled `AcquireSourceLock` takes it back. To see how, read [The source lock and its recovery](#the-source-lock-and-its-recovery).

| Input | Outcome | Source lock | Email | Run ends |
|---|---|---|---|---|
| Job COMPLETE, 0 failed documents, import complete | `indexed`: Last complete sync written | deleted | no | `Done` |
| The same, but a newer import is already recorded | `superseded` | released | no | `Done` |
| Job COMPLETE, 0 failed documents, import incomplete | `released`, `importIncomplete` | released | no | `Done` |
| Job FAILED or STOPPED | `released`, `jobFailed` | released | yes | `IndexFailed` |
| Job COMPLETE with failed documents | `released`, `documentsFailed` | released | yes | `IndexFailed` |
| Definitive start error, no active job on this source's data source | `released`, `startRejected` | released | yes | `IndexFailed` |
| Definitive start error, a job is active on this data source | `retained`, `activeJob` | kept | yes | `IndexFailed` |
| Uncertain start error | `retained`, `uncertainStart` | kept | yes | `IndexFailed` |
| Unreadable job status | `retained`, `unreadableStatus` | kept | yes | `IndexFailed` |
| The data source cannot be inspected | `retained`, `inspectionFailed` | kept | yes | `IndexFailed` |

## The source lock and its recovery

In order to keep 2 runs from importing and indexing the same source at once, each source has one source lock. The system has no global lock; Bedrock enforces its own limit of 1 job.

`AcquireSourceLock` locks the source before the first write, and IndexSource takes the lock over and deletes it at the end, so the lock is held from the start of the import to the index commit or release. Our Lambda code writes the source item and the lock, and so do 3 Step Functions states that write to DynamoDB directly: `MarkLockDraining`, `ReleaseSourceLock` and `SaveJobIdOnLock`.

The lock has a fixed expiry that nothing renews, so a run never extends its lock. The sync also has no deadline, no cap on rounds and no job search, and a locked source has no busy answer: the new execution ends at `Skipped`.

- An import lock expires 45,000 s after the execution start: the 12-hour timeout plus 30 minutes for the queue hand-off.
- An index lock expires 86,400 s after the IndexSource start: the 24-hour timeout.

An expired lock does not show that a Bedrock job stopped, so `AcquireSourceLock` recovers a lock only when the execution that holds it has ended and recovery is safe:

- When the holder is an index run, the acceptance Lambda reads its recorded job once (`GetIngestionJob`). If no job is recorded, or the read answers that the job does not exist (`ResourceNotFoundException`), it lists the active jobs of that source's data source once, completely (`ListIngestionJobs`). A running job, or another failed read, skips the run. Otherwise the new run locks the source at once, and the 24-hour expiry is not needed.
- When the holder is an import run, the new run locks the source only after the expiry plus the 960 s drain, or after the end of its draining (`drainUntil`).
- The read of the status of an execution is eventually consistent, so an execution that does not exist (`ExecutionDoesNotExist`) counts as an ended holder only after the expiry of the lock.

Recovery is one conditional write that names the exact lock it inspected, so when a concurrent recovery or hand-off changes the lock first, the recovery write fails. No step stops a job or an execution. After a takeover, Bedrock can show an earlier job, and that job can overlap later import writes. This is an accepted risk. Workers check the owner, the expiry and the draining flag before each write. A lock read cannot make a later S3 write conditional on the lock, so these checks do not depend on what Bedrock shows.

`AcquireSourceLock` writes the record with a condition. When that write is refused, it reads the record again: its own live record (same owner, same execution, not draining, not expired) counts as acquired, because the first attempt of a retried write may have been applied. Any other record, or none, means another run won and the schedule skips. `AcquireSourceLock` never overwrites a record it cannot read. A record with no owner, execution or expiry, an expiry or draining time that is not a time, or an unknown owner fails the acceptance Lambda with `LockRecordInvalid`. The record stays as it is, and every later schedule fails the same way until the Owner resets the record.

The acceptance Lambda gets one extra IAM policy, `IndexSourceOwnershipInspection`, which allows it to read the status of the executions of the 2 machines (`states:DescribeExecution`) and nothing more. It is a separate policy, because a statement in the default policy of the Lambda would create a CloudFormation dependency cycle.

??? example "The source lock, state by state"

    ```mermaid
    stateDiagram-v2
      [*] --> Free
      Free --> Import: AcquireSourceLock
      Import --> Index: AcceptIndexRequest
      Import --> Draining: MarkLockDraining, an importer call may still run
      Import --> Free: ReleaseSourceLock at once, invalid or all-unreadable result, or send failed
      Draining --> Free: ReleaseSourceLock after 960 s
      Index --> Free: FinaliseResult commits or releases
      Index --> Index: outcome unknown, lock kept, 1 email
      Import --> Import: a new run takes over after expiry plus 960 s
      Draining --> Import: a new run takes over after drainUntil
      Index --> Import: a new run takes over, no active job
      Import: Import, owner import#run
      Draining: Draining, draining true and drainUntil set
      Index: Index, owner index#run
    ```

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

One state file for each scope sits in the Corpus bucket, under a key outside every indexed prefix, `ingestion-state/<source>/<URL-encoded scope>.json`. The importer writes it as stable JSON, so its bytes change only when its content changes. It has no format version number, and a strict parser rejects any other shape. It holds paths, ids and hashes, never document text.

The file holds the change cursor (for GitLab the default branch and HEAD SHA, for Confluence the space id) and the owner mark, which names the call that is allowed to write the scope. For each document it holds the version identity, plus the SHA-256 and ETag of the body and of the metadata file. It also holds the held-back records, the failure counts, the unreadable records, which name a document or scope that cannot be read, the saved listing of a paused call, the in-flight keys of the current batch and the keys to refetch. Keys in the file are relative to the scope prefix, so a state file can never name a key outside its scope. The importer logs the size of the file on every call (`stateBytes`), and no size limit applies until we measure the size.

### Writes

1. Every state write is conditional on the ETag of the previous write (`If-Match`), and the first write is conditional on the object not existing (`If-None-Match: *`). A refused write, or a write whose answer is lost, ends the call (`ScopeOwned`), because the write may have been applied. One refusal proves that S3 applied nothing: `AccessDenied` or `NoSuchBucket`. The call then ends under that name and writes nothing more. Every other error of a state write stays `ScopeOwned`.
2. Every corpus write is conditional. A known stored ETag is the condition for a replacement (`If-Match`), and a new object is conditional on not existing (`If-None-Match: *`). For an in-flight or refetch key, the importer first reads the headers of the object (`HEAD`) and then writes conditionally.
3. After a refusal (HTTP 412), the importer reads the ETag of the object. If it equals the MD5 of the bytes the importer meant to write, the importer adopts the object and writes nothing; otherwise the write fails (`CorpusWriteRefused`). The bucket uses SSE-S3 and single-part writes, so the ETag is the MD5 of the bytes, and tests check both facts.
4. A call writes the owner mark only when it has in-flight keys or documents to fetch or remove, so an unchanged scope costs 1 state read and 0 writes. Every normal exit clears the owner mark in its last state write. The owner mark expires at the call start plus the remaining Lambda time plus 60 seconds.
5. The write order inside one document makes a half-written pair safe to index. A new version that is deprecated writes its metadata file first, then the body. A removal deletes the body first, then the metadata file. Anything else writes the body first, then the metadata file.
6. A batch has up to 25 documents. The state file lists the keys of the batch as in flight before the first corpus write of those keys, so a state file exists before any corpus object of its scope.
7. After a crash, the next call moves the in-flight keys to the refetch list, empties the in-flight list and logs a recovery event. It deletes nothing and does not block indexing. The next read of a refetch key skips the SHA check: the importer reads the headers of each object and adopts it when the ETag equals the MD5 of the new bytes, and otherwise writes it conditionally. Recovery is by refetch from the source, and no bytes are staged outside the corpus.
8. During the removals of a call, the state keeps the stored entries of the keys that are not yet removed and saves no fetching stage. A call that stops there lists again and removes the rest. A removal that the compare names for a key with no stored entry and no key in the refetch list has no object to delete, so the importer skips its delete calls and does not count it as removed; it still clears every record of that key.
9. When the new read of a refetch key is held back and nothing is stored for it, the importer deletes its leftover objects (a header read of each object, body first), and the key leaves the refetch list. A withdrawn refetch key stays in the refetch list until its next write.

### Version identity and listings

Every record of a document, a held-back document or a failure has a real version identity, which names one real version of one document; it is never empty or unknown. GitLab uses the blob id. Confluence joins 3 parts with colons: the version, 0 or 1 for the deprecated label, and the first 8 hex characters of the SHA-256 of the title; the parent id is not part of it. A GitLab path that a compare names has no blob id before its read, and if that read fails, the record gets the head commit with a `commit:` prefix, which never equals a listed blob id. A path that a compare names is always read.

A listing is either a complete inventory (a tree walk or a full Confluence listing) or a delta (a GitLab compare). Only an inventory drops a record because nobody listed the key. After a delta, a record goes only on an explicit removal or a successful read.

### Failures and held-back documents

A document that fails to read in 3 import runs in a row is held back. The count rises once per document per import run, a success resets it, and a failed listing neither counts nor resets. The import still counts as complete, the scope is marked partial, and the held-back alarm and email stay. The importer reads each document that is held back for repeated read failures again once on every scheduled import: a success releases the document, and a failure keeps it held back with no new alarm. A document held back because it is not UTF-8, or because its metadata is malformed or over budget, is not read again while the listed version identity equals that of the record. When the source goes back to the version that is held back after a newer version failed to read, a complete listing clears the failure record of the document, because the importer plans no read for it. A document that the listing still plans for a read keeps its failure record. A possible half-written pair does not block indexing.

The importer sets no size cap on a document body. Bedrock has a per-file quota, "Ingestion job file size with text content", set at 50 MB and not adjustable. The Service Quotas description reads "The maximum size (in MB) of a file with text content" (read on 2026-12-22). The quota code is `L-3EF72321`. A test with a large file has not run.

To read why each project or space keeps its state in one file, see [the ADR on keeping the state of each project or space in 1 file](../adr/0026-ingestion-keeps-the-state-of-each-project-or-space-in-1-file.md).

### Removal of a scope

1. A removed project or space is deleted by S3 prefix: the cleanup lists the keys, then deletes them in batches of 1,000 keys. The state file is deleted last, conditional on its ETag.
2. Before it deletes anything, cleanup writes its owner mark on a removed scope with a conditional state write. The owner mark names the cleanup after the import owner, so a later cleanup call of the same import recognises it and resumes. The owner mark reads `cleanup:<import owner>`.
3. A scope whose state file holds a live owner mark of anyone else is deferred and is not cleaned. A late importer call for a scope under the owner mark of the cleanup fails (`ScopeOwned`). A scope is deferred too when its owner mark write is refused by a concurrent writer or its answer is lost, and when the write answers with no ETag, because the cleanup then has no `If-Match` for the delete of the state file. When S3 answers the owner mark write with `AccessDenied` or `NoSuchBucket`, the cleanup call fails instead of deferring: the scopes after it wait for the next call, and the run ends as an unsafe import with that error name.
4. ImportSource runs cleanup only after a clean Map, which means that no child answered that its scope is unsafe. It loops while cleanup answers that more work remains.
5. When cleanup ends done with a deferred scope, the run ends as a failed import with the error `CleanupDeferred`. It sends no index request, and the next scheduled import tries again.
6. The allowlist parser rejects a path that is a `/`-prefix of another path, and cleanup refuses a removed scope that overlaps a configured one.

To reset one scope by hand, the Owner follows [Reset a scope or a source](../operations.md#reset-a-scope-or-a-source), a procedure with no script.

## Limits and trade-offs

The sync works within these limits:

- The concurrent imports of a source share its rate limit. Each importer call paces at the source's calls a minute divided by the concurrency. More concurrency does not raise the total rate; it only overlaps the wait for each source response. Each source call makes up to 4 attempts, which is one attempt and up to 3 retries. The shared retry policy of the run holds a 180 s budget for backoff waits. A wait that the source asks for does not count against it: the call sleeps it when it fits the remaining sleep budget of the Lambda, and otherwise hands the wait to Step Functions.
- Concurrency is a cost cap. The reserved concurrency of the importer equals the concurrency setting of the source, which has a default and an application cap. At the default rates, the build refuses a higher concurrency per source, as the [configuration reference](../deploy/configuration-reference.md#import-rate-and-concurrency) shows.
- The allowlist size is limited. The project list and the child results share the 256 KiB Step Functions state data quota, which AWS cannot raise. The Map output drops the list, because each result names its entry, so the state data carries the names once. The build refuses an allowlist whose estimate is over 200,000 bytes: 960 GitLab paths of 48 characters fit, and about 1,145 is the most at that length. Lambda environment variables hold 4 KB in total, while 960 GitLab project paths are about 49 KB. Therefore the stack writes the allowlist into the package of the importer as a JSON file, `allowed-projects.json` or `allowed-spaces.json`, and the importer reads it on each invocation; a missing, empty or malformed file raises an error. The file is part of the asset hash, so a changed list redeploys the function.
- The 2 sources share one Knowledge Base, and only 1 ingestion job runs per Knowledge Base, because the Service Quotas default for concurrent ingestion jobs per Knowledge Base is 1 and not adjustable (eu-west-1). So the later IndexSource run gets a conflict, waits 3 times 300 s, and then ends as `startRejected` or `activeJob`.
- The cleanup Lambda has no alarm and no reserved concurrency. Its failures show only in the "import failed" email.
- Redrive is denied for both machines and the Map children by a managed policy, `SyncNoRedrive`, and the Distributed Map role also has no `states:RedriveExecution`. A redrive would reset the machine timeout.

AWS limits the history of an execution to 25,000 events, and we keep no application counter for it. The 12-hour timeout normally ends a run first. A very large cleanup workload can still reach the limit, and the parent execution then fails with no email, sends no index request and does not release the lock. Saved progress stays in S3 in the state files, and the next schedule resumes the import after the lock expires. The estimates are in the table below. We checked the event counts per state on real dev execution histories, which we read with `GetExecutionHistory`. To see the quota, read the [Step Functions service quotas](https://docs.aws.amazon.com/step-functions/latest/dg/service-quotas.html) page. The counts are: a Task state adds 5 events for one attempt and 3 more per retried attempt, Pass, Wait, Choice and Succeed add 2 each, a Distributed Map adds 6 and Fail adds 1.

| Machine | Events | When the limit is reached |
|---|---|---|
| IndexSource | at most 13,038, which is 52 % of the quota; 12,960 of it are 1,440 polls of 9 events each (9 events per poll, measured on dev) | never: the 86,400 s timeout ends it first |
| ImportSource | 77 fixed, plus cleanup rounds with no known bound | after about 996 to 3,560 cleanup rounds |
| ImportSource child | 4 fixed, plus calls with no known bound | after about 925 to 3,570 rounds; the 12-hour parent timeout normally ends it first |

In 2 rare cases a failed sync sends no email: the failure notification (`NotifyImportFailed`) fails after its retries, or a very large cleanup reaches the 25,000-event limit. Each of these is an accepted risk. The freshness alarm of the source still fires later, at the age given on the [alarms page](../RUNBOOK.md#a-source-has-no-recent-complete-sync). No alarm watches for a failed execution, and the SNS and SQS steps set no timeout of their own.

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

| Number | How it is built |
|---|---|
| Import rate | Defaults of `requestsPerMinute` for GitLab and Confluence; context `sourceImport.<source>` overrides them. This is the rate of the whole source: each worker gets `requestsPerMinute / concurrency`, so a higher `concurrency` does not raise the source rate |
| No round cap, no deadline | The context `sourceImport.<source>` holds only `requestsPerMinute` and `concurrency`. The 12 h ImportSource timeout ends a long import |
| `concurrency` | Child executions that run at the same time per source. The build refuses a value above the application cap, and a value whose step of 25 documents takes over 60 s. A higher `concurrency` needs a higher `requestsPerMinute` |
| 60 s poll; 12 h and 24 h timeouts | The poll interval, the ImportSource timeout and the IndexSource timeout |
| 1 ingestion job at a time | Bedrock runs 1 ingestion job at a time for each Knowledge Base. IndexSource retries a capacity refusal 3 times, 300 s apart |
| 300,000 tokens/min | Titan V2 quota `L-DE641971`, not adjustable; we have not read it in Service Quotas |

To see the default rates, the default concurrency and its cap, read the [configuration reference](../deploy/configuration-reference.md#import-rate-and-concurrency).

## Stages 1 to 4 of the RAG pipeline

<a id="stage-1-ingestion-ours-typescript"></a>

### Stage 1: Ingestion

Every source runs on one shared scope run. A scope is one GitLab project or one Confluence space, and the scope run is the loop that imports one scope: it reads the state file, lists, plans, removes, fetches and writes in batches, and saves the state file. Each source is an adapter, the source-specific code that the scope run calls through 2 operations, listing and reading. To see the machines that run the loop, read [Sync machines, state by state](#sync-machines-state-by-state).

We index only content that every employee can read, as [the ADR on employee-readable content](../adr/0010-the-corpus-holds-only-content-that-every-employee-can-read.md) records. Every importer is closed by default: with no configured projects or spaces, the Lambda refuses each invocation, and the sync machines do not exist. The seed corpus loads only in dev, and only while no GitLab project is configured. Production needs at least one configured source and refuses a configuration with none. There is no document-level access control.

The scope run keeps 5 rules:

- The importer writes only changed bytes. It normalises the text (line endings and trailing whitespace), then hashes it, and it never rewrites unchanged bytes, so the Bedrock Knowledge Base, which builds the vector index that questions search, never embeds them again. The state file holds the SHA-256 and the ETag of each object.
- A deleted document loses its object. A key that a finished inventory does not list loses its object and its metadata file, body first. After a GitLab compare, a key goes only on an explicit removal. The data source deletes the vectors of a removed object (`dataDeletionPolicy: 'DELETE'`).
- A listing error stops the call. A project or space that the source cannot list ends its call `failed` with `ListingUnavailable`, before any removal. The state file keeps its documents and records the scope as unreadable, so a source outage never deletes the corpus. A state file that does not parse also stops the call (`StateCorruptError`).
- The listing asks only for changes. GitLab compares each project's default branch and HEAD SHA with the stored cursor (`repository/compare?straight=true`), which takes 2 source calls when nothing changed. It fetches only the paths that the compare reports, and it walks the tree only when it must. Confluence lists pages without bodies and fetches only pages whose version, title or `deprecated` label changed. In each space, the Confluence importer also lists the pages that carry the deprecated label. The parent id is not a change token.
- A document that cannot be indexed is held back. The importer holds back a document with a body that is not UTF-8, or a metadata file that is malformed or over the budget ([stage 4](#stage-4-index)). A body has no size cap. The importer keeps any stored older version, marks it `deprecated: true`, and writes one log line for the document (`RAG_INGEST_HELD_BACK`). A held-back document does not make the import incomplete, but it makes `partial` true. To see the retry rules, read [The state file of a scope](#the-state-file-of-a-scope).

Next to each document body, the importer writes a metadata file (`<object-key>.metadata.json`), which holds the Bedrock `metadataAttributes` envelope, and 2 of its keys matter later: `deprecated` is on every indexed document, so the retriever's filter on it is safe, and `modified_at` (epoch seconds) is the freshness signal. The bytes use sorted keys and fixed separators, so identical metadata always gives identical bytes and the hash stays stable. The GitLab importer keeps identifier metadata from the front matter for evaluation drafting.

The Corpus bucket has 3 prefixes, and each importer touches only its own prefix and its own state folder:

| Prefix | Contents | Indexed? |
|---|---|---|
| `gitlab/` | Imported Markdown and metadata files | Yes |
| `confluence/` | Rendered page HTML (`.html`) and metadata files | Yes |
| `ingestion-state/<source>/` | 1 state file per project or space: `<URL-encoded scope>.json` | No |

### Stage 2: Chunking

Bedrock does the chunking, and we configure it, so the repository has no chunking code. Each Knowledge Base data source uses semantic chunking (`SEMANTIC`), with the settings recorded in [the chunking decision](../adr/0021-both-knowledge-base-data-sources-use-semantic-chunking.md), and semantic chunking has no overlap setting. Chunking cannot change in place: a change recreates the data source and re-indexes its prefix. A change must also change the data source name suffix, now `-sem`, or the new data source collides with the old name.

### Stage 3: Embedding

The embedding model is configuration, with no default in the code. The context setting `embeddingModelArn` sets it, in `cdk.json` for dev and `deployment/production.json` for production. Both files set Amazon Titan Text Embeddings V2, with 1024 dimensions, and the parser accepts only a foundation-model ARN in eu-west-1. The model cannot change in place: a new model replaces the Knowledge Base and needs a full Ingestion job.

Bedrock calls the model under the Knowledge Base service role, which can invoke only that model ARN (`bedrock:InvokeModel`). The query Lambda embeds only the question, with the same model, which it reads from the environment variable `EMBEDDING_MODEL_ARN`.

<a id="stage-4-vector-store"></a>

### Stage 4: Index

The index lives in Amazon S3 Vectors, declared natively: a vector bucket and an index (`float32`, dimension 1024, `cosine`) attach to a classic `VECTOR` Knowledge Base.

A Bedrock Knowledge Base on S3 Vectors allows 1 KB of custom metadata and 35 keys per vector. A metadata file with too many keys fails that document, while a file over 1 KB is skipped with no failure count. Therefore the importer checks first: it holds back a document whose metadata file is over 921 bytes or is not valid JSON, so the byte limit always applies before the 35-key limit. For a Confluence page, the importer first replaces a long address with the short address of the page (`/pages/viewpage.action?pageId=<id>`), then cuts the title at a character and ends it with `…`, so a long title does not hold the page back. The raw S3 Vectors limit (2048 bytes filterable, 50 keys) is never reached here.

The Knowledge Base writes the chunk body and its own metadata into every vector, and the index declares both of these keys (`AMAZON_BEDROCK_TEXT` and `AMAZON_BEDROCK_METADATA`), plus `url`, `title` and `commit`, as non-filterable (`nonFilterableMetadataKeys`). Without them the Knowledge Base rejects the chunks: 8 of 10 seed documents failed on the first ingestion, a dev result that no file in the repo records. This list is fixed when the index is created, and a change replaces the index.

We also make the chunk text full-text (BM25) searchable with the default analyzer, which adds no index and no re-embedding. A custom resource (`TextSearchConfig`, which calls `UpdateMetadataConfiguration` on `AMAZON_BEDROCK_TEXT`) sets this, because the native CloudFormation property fails in eu-west-1 with a 403. Hybrid search needs an `ENHANCED` index, and the production deploy review (`pnpm run deploy:review`) refuses any other mode.

A classic S3 data source accepts 1 inclusion prefix only, so we use 1 data source per prefix. The Knowledge Base sends its per-document ingestion results to CloudWatch Logs, and a metric filter on the failed count (`number_of_resources_failed`) raises an alarm, which catches a job that ends `COMPLETE` while some documents failed to embed. A future Managed Knowledge Base uses the native `Type: MANAGED`, never a custom resource, as [the ADR on native CloudFormation resources](../adr/0028-every-knowledge-base-is-a-native-cloudformation-resource.md) records.
