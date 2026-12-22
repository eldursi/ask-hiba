# Importing and indexing

In order to keep the index in line with the sources, a [Sync](../glossary.md#sync) copies each source's changed documents into the [Corpus bucket](../glossary.md#corpus-bucket) in S3. A Bedrock Knowledge Base then indexes those files into the vector index that questions search. To see the rest of the design, read [Answering](answering.md) for the question path, [AWS architecture](architecture.md) for the AWS stacks, and [Code](code.md) for the shape of the code.

??? example "Step through a sync"

    <div class="hiba-player" data-player="sync"></div>

## How the sync keeps the index up to date

In order to keep the index in line with the sources, a sync runs twice a day for each source when the schedules are enabled. A schedule starts the import machine, the ImportSource step function, for each source. ImportSource first locks the source with the source lock, a record in the DynamoDB system state table that names the one run allowed to write the source's documents, and then it starts a separate run for each project or space. Each of these runs calls the importer Lambda until its project or space is done, and the importer writes only changed documents, using one state file per project or space to resume after a stop.

After a usable import, ImportSource sends one index request to a queue. Then the index machine, the IndexSource step function, takes over the source lock and runs one Bedrock [Ingestion job](../glossary.md#ingestion-job) for the source. When a clean job follows a complete import, IndexSource records the [Last complete sync](../glossary.md#last-complete-sync) (the time of the last import that was fully indexed) in the same table and releases the lock.

The sync machines and the queue exist only when at least one GitLab project or Confluence space is configured for import. For each source, the diagram below has its schedule, its ImportSource execution and its IndexSource run, with the queue and the Knowledge Base that both sources share. To look up a state name, a timing or a limit of the sync, read the [Sync reference](sync-reference.md).

??? example "The sync on AWS"

    <div role="region" aria-label="The sync on AWS: 1 ImportSource execution and 1 IndexSource run per source, 1 shared queue, 1 Knowledge Base. Scroll horizontally to read the diagram." tabindex="0" style="overflow-x: auto;">
      <a href="../assets/diagrams/sync-architecture.svg"><img src="../assets/diagrams/sync-architecture.svg" alt="The sync on AWS: 1 ImportSource execution and 1 IndexSource run per source, 1 shared queue, 1 Knowledge Base. Each row runs from left to right: import, store, index request, indexing. Dashed boxes are executions. The DynamoDB box below the rows holds the source lock. The orange band marks where failures show: an email for each failed run and the freshness alarm for each source." style="width: 1900px; max-width: none;"></a>
    </div>

## How a sync starts

In order to start a sync at fixed times, each source has its own schedule in EventBridge Scheduler, the AWS service that starts actions at set times. At 03:00 and 12:00 UTC, the schedule of a source starts one ImportSource execution with the name of the source as its input, and these 2 times are fixed in the code. When a schedule cannot start the machine, EventBridge Scheduler retries and then puts the event on a dead-letter queue, an SQS queue that keeps events that could not be delivered. Because each source runs in its own execution and no step waits for the other source, a GitLab failure does not stop Confluence.

## How ImportSource imports a source

In order to copy the changed documents of a source into the Corpus bucket while no other run writes them, ImportSource first locks the source. It calls the acceptance Lambda, the function that guards the source lock, and the acceptance Lambda writes the lock with a fixed expiry, so that only one sync of that source runs at a time. When another run already holds the lock, the new execution ends as skipped and sends no email. When the acceptance Lambda itself fails, ImportSource releases the lock and sends an email.

??? example "ImportSource locks the source or skips"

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
        EA->>AC: AcquireSourceLock - scheduled lock check
        AC->>DDB: conditional put of lock#n, owner import#run, expiry 45,000 s
        alt previous execution still running, or a source Ingestion job is active
            EA->>EA: Skipped - no email
        else source lock taken
            Note over EA: the projects or spaces follow in the next diagram
        else the acceptance Lambda fails after 3 retries
            EA->>DDB: ReleaseSourceLock - only if this run is the owner
            EA->>SNS: NotifyImportFailed - email RAG sync: import failed, then ImportFailed
        end
    ```

With the source locked, ImportSource starts one child execution, a separate Step Functions run, for each project or space of the source, and a setting of each source caps how many children run at once. Each child calls the importer Lambda, the function that reads one project or space from the source and writes its documents to the Corpus bucket, again and again until the importer answers that the project or space is complete or has failed. In between, the importer can answer that it stopped at its time margin, and then the child calls again, or that the source asked for a pause, and then the child waits before it calls again. A held-back document, a document that the importer did not write because it could not read it or its metadata was invalid, marks the result as partial. If the importer returns any other answer, or fails, the child reports its project or space as unsafe, because the call can still be writing.

??? example "A child execution for each project or space"

    Each child execution calls the importer Lambda until it answers complete or failed. If the importer returns an answer the state machine does not recognise, or fails after the throttle retries, the child reports that a call may still write, and the parent execution waits before it releases the source lock.

    ```mermaid
    %%{init: {"sequence": {"wrap": true, "width": 130, "actorMargin": 30, "messageMargin": 25}}}%%
    sequenceDiagram
        participant EA as ImportSource
        participant CH as Child execution of 1 project or space
        participant EX as Importer Lambda - scope run plus adapter

        EA->>CH: ImportProjectsOrSpaces - Distributed Map, at most sourceImport.n.concurrency children at once
        loop until the importer returns complete or failed
            CH->>EX: CallImporter - source, project or space, owner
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

When every child execution ends, ImportSource checks the results. If any scope returned `unsafe`, ImportSource marks the lock as draining, waits for the drain, releases the lock, emails `OpsAlerts` and ends failed ([ImportSource](sync-reference.md#importsource)). Otherwise it runs cleanup for removed projects or spaces and puts 1 index request on SQS (marking whether the import was complete and whether it was partial; it sends a request even when nothing changed so a failed Ingestion job heals on the next run). The lock stays held until IndexSource takes it over.

## How an importer call resumes after a stop

In order to let a large project or space span multiple Lambda calls, the importer keeps 1 conditional-write state file per project or space outside the indexed folders (storing the change cursor, stored document versions and an Owner mark). Each call checks the source lock, processes changed documents in batches of 25, records in-flight keys before writing so a stop loses at most 1 batch, and exits cleanly before its timeout so the next call resumes. If a call times out or crashes, the run fails safely and the next scheduled run recovers from the state file. For write rules, half-written safety and held-back rules, read [The state file of a scope](sync-reference.md#the-state-file-of-a-scope).

??? example "An importer call works on one project or space"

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
        else the source asks for a wait of 1 hour or less
            EX-->>EX: return retry with retryAfterSeconds
        else the project or space cannot be listed, or the source asks for a wait over 1 hour
            EX-->>EX: return failed - ListingUnavailable, the project or space is unreadable
        else a listed document cannot be read, or the source asks for a wait over 1 hour
            EX-->>EX: return failed - DocumentReadFailed, the import is incomplete
        else every document is handled
            EX->>S3: move the cursor, drop the listing, clear the owner mark
            EX-->>EX: return complete - partial or not
        end
    ```

??? example "The scope run handles each batch of up to 25 documents"

    The owner check comes before each batch, so a call that lost the source lock writes nothing more. A document that fails a check is held back, not written.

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

To see the write rules, half-written safety and held-back document conditions in detail, read [The state file of a scope](sync-reference.md#the-state-file-of-a-scope).

## How IndexSource indexes the source

In order to index imported documents and advance the last complete sync, a consumer Lambda takes 1 index request at a time from SQS and starts an IndexSource run named after the source and import. A duplicate request starts nothing new, and 5 failures send the message to `IndexSourceDlq`.

IndexSource takes over the source lock, starts 1 Bedrock Ingestion job and polls it every 60 s until completion. Both sources share 1 Knowledge Base (1 concurrent Ingestion job), so if both IndexSource runs meet, Bedrock refuses the second start and IndexSource retries 3 times, 300 s apart. When the job ends, `FinaliseResult` commits the last complete sync on a clean job after a complete import, releases the lock on an incomplete or superseded run, and emails `"RAG sync: index failed"` on any other ending ([The outcomes of FinaliseResult](sync-reference.md#the-outcomes-of-finaliseresult)).

??? example "The consumer starts IndexSource, which owns the source lock and runs the ingestion job"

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
        Note over IS,AC: LockLost, RequestRejected or a Lambda error after 3 retries - NotifyIndexFailed, IndexFailed
        IS->>KB: StartIngestionJob - ClientToken SHA-256 of the run name
        Note over IS,KB: Conflict, ServiceQuotaExceeded or Throttling - native retry 3 times, 300 s apart. Any start error that remains goes to FinaliseResult
        IS->>DDB: SaveJobIdOnLock - save indexJobId on lock#n
        Note over IS,DDB: a failed save - NotifyIndexFailed, IndexFailed, the lock is kept
        loop until terminal - no poll limit
            IS->>IS: WaitJob - 60 s
            IS->>KB: GetJob - a transient error waits for the next poll, any other error goes to FinaliseResult
        end
        Note over IS,KB: the job ended - FinaliseResult decides the outcome
    ```

To see each state of IndexSource and what each ending of the job does to the last complete sync, the source lock and the email, read [IndexSource](sync-reference.md#indexsource) and [The outcomes of FinaliseResult](sync-reference.md#the-outcomes-of-finaliseresult) in the Sync reference.

## How the source lock keeps 2 runs apart

In order to stop 2 runs from importing and indexing the same source at once (racing on S3, state files or document/metadata pairs), each source has 1 [Source lock](../glossary.md#source-lock). The lock is held from the start of the import to the commit or release at the end of indexing, carries a fixed expiry, and is recovered automatically by the next schedule once safe ([The source lock and its recovery](sync-reference.md#the-source-lock-and-its-recovery)).

## How a document becomes a retrievable chunk

In order to make a GitLab Markdown file or Confluence page searchable without re-embedding unchanged bytes, the importer writes only changed bodies and metadata files to S3. The Knowledge Base runs semantic chunking, embeds chunks into S3 Vectors, and marks held-back documents `deprecated: true` so questions skip them ([Answering](answering.md)).

To see each stage, read [Stages 1 to 4 of the RAG pipeline](sync-reference.md#stages-1-to-4-of-the-rag-pipeline), [Stages 5 to 8](question-path-reference.md#stages-5-to-8-of-the-rag-pipeline), [Code tour](code-tour.md#from-a-sample-document-to-a-cited-answer) and [Personal data and retention](data-flow-inventory.md).

## What Content owners and the Owner see

A Content owner sees edits in answers once a scheduled sync imports and indexes them ([Publish, change or remove a page](journey-content-owner.md)). Every answer and Refusal shows the Index age. Pages marked deprecated are excluded once indexed, and a project or space removed from the configured list leaves the index on the next sync.

In order to report sync failures, failed runs send 1 email (`"RAG sync: import failed"` or `"RAG sync: index failed"`) and CloudWatch alarms cover freshness silence, timeouts, aborts, dead-letter queues, held-back documents, unreadable scopes and failed Ingestion jobs. To look up every alarm id, threshold and action, read [Alarms](../RUNBOOK.md#sync-alarms).

??? example "Alarms of the ingestion stack"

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

In 2 rare cases a failed sync sends no email, and the freshness alarm of the source still fires later, at the age given on the [alarms page](../RUNBOOK.md#a-source-has-no-recent-complete-sync). To see those cases, read [Limits and trade-offs](sync-reference.md#limits-and-trade-offs) in the Sync reference. To reset one project or space by hand, the Owner follows [Reset a scope or a source](../operations.md#reset-a-scope-or-a-source).

| Alarm | Exact name |
|---|---|
| Freshness alarm of GitLab | `IndexSourceSourceFreshnessAlarmgitlab` |
| Freshness alarm of Confluence | `IndexSourceSourceFreshnessAlarmconfluence` |
