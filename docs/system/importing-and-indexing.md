---
hide: [toc]
---

# Importing and indexing

In order to keep the index in line with the sources, a [Sync](../glossary.md#sync) copies each source's changed documents into the [Corpus bucket](../glossary.md#corpus-bucket) in S3. A Bedrock Knowledge Base then indexes those files into the vector index that questions search. Each source has 1 [Source lock](../glossary.md#source-lock), held from the start of the import to the end of indexing ([The source lock and its recovery](sync-reference.md#the-source-lock-and-its-recovery)).

??? example "Step through a sync"

    <div class="hiba-player" data-player="sync"></div>

## How the sync keeps the index up to date

The [Sync view](repo-explorer.html#sync) of the repo explorer shows a sync step by step.

A sync runs twice a day for each source when the schedules are enabled: ImportSource copies changed documents, then IndexSource runs 1 Bedrock [Ingestion job](../glossary.md#ingestion-job) for the source. When a clean job follows a complete import, IndexSource records the [Last complete sync](../glossary.md#last-complete-sync) in `FreshnessTable` and releases the lock.

The sync machines and the queue exist only when at least one GitLab project or Confluence space is configured for import.

??? example "The sync on AWS"

    <div role="region" aria-label="The sync on AWS: 1 ImportSource execution and 1 IndexSource run per source, 1 shared queue, 1 Knowledge Base. Scroll horizontally to read the diagram." tabindex="0" style="overflow-x: auto;">
      <a href="../assets/diagrams/sync-architecture.svg"><img src="../assets/diagrams/sync-architecture.svg" alt="The sync on AWS: 1 ImportSource execution and 1 IndexSource run per source, 1 shared queue, 1 Knowledge Base. Each row runs from left to right: import, store, index request, indexing. Dashed boxes are executions. The DynamoDB box below the rows holds the source lock. The orange band marks where failures show: an email for each failed run and the freshness alarm for each source." style="width: 1900px; max-width: none;"></a>
    </div>

## How a sync starts

In order to start a sync at fixed times, each source has its own schedule in EventBridge Scheduler. At 03:00 and 12:00 UTC, the schedule of a source starts one ImportSource execution with the name of the source as its input. When a schedule cannot start the machine, EventBridge Scheduler retries and then puts the event on a dead-letter queue, an SQS queue that keeps events that could not be delivered. Because each source runs in its own execution, a GitLab failure does not stop Confluence.

## How ImportSource imports a source

In order to copy the changed documents of a source into the Corpus bucket while no other run writes them, ImportSource first locks the source. It calls the acceptance Lambda, the function that guards the source lock, which writes the lock with a fixed expiry.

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
        Note over EA: a source that has no entry fails the state before any call
        EA->>AC: AcquireSourceLock - scheduled lock check
        AC->>DDB: conditional put of lock#n, owner import#run, expiry 45,000 s
        alt source lock taken
            Note over EA: the projects or spaces follow in the next diagram
        else the lock stays with another run
            Note over AC,DDB: the holder execution is still running, or an import holder is inside its expiry plus 960 s (or its drain time), or an index holder ended but its Ingestion job is active, or the holder cannot be inspected, or another run won the write
            EA->>EA: Skipped - no email
        else the acceptance Lambda fails after 3 retries
            EA->>DDB: ReleaseSourceLock - only if this run is the owner
            EA->>SNS: NotifyImportFailed - email ask-hiba sync: import failed, then ImportFailed
            Note over EA,SNS: if ReleaseSourceLock fails too, the email still goes out and adds that the release failed and the lock may still be held
        end
    ```

With the source locked, ImportSource starts one child execution, a separate Step Functions run, for each project or space, and a setting of each source caps how many children run at once. Each child calls the importer Lambda, the function that reads one project or space from the source and writes its documents to the Corpus bucket, until the importer answers `complete` or `failed`. A held-back document (one the importer did not write because it could not read it or its metadata was invalid) marks the result as partial. Any other answer, or an importer failure, makes the child report the scope as unsafe, because the call can still be writing ([ImportSource](sync-reference.md#importsource)).

??? example "A child execution for each project or space"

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
            Note over CH,EX: any error counts, such as a Lambda failure or the 960 s task timeout, and a timeout is the usual cause. A crashed importer is never reported as failed
        end
    ```

When every child ends, ImportSource checks the results. If any scope returned `unsafe`, it marks the lock as draining, waits for the drain, releases the lock, emails `OpsAlerts` and ends failed. Otherwise it runs cleanup for removed projects or spaces and puts 1 index request on SQS, even when nothing changed, so the next run repairs a failed Ingestion job. When every project or space is unreadable, or a result is not valid, it sends no index request: it releases the lock and emails `OpsAlerts` instead. The lock stays held until IndexSource takes it over.

## How an importer call resumes after a stop

In order to let a large project or space span multiple Lambda calls, the importer keeps 1 conditional-write state file per project or space outside the indexed folders. Each call checks the source lock, processes changed documents in batches of 25, records in-flight keys before writing so a stop loses at most 1 batch, and exits cleanly before its timeout so the next call resumes. If a call times out or crashes, the next scheduled run recovers from the state file.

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
        opt the state file has in-flight keys
            EX->>S3: take the owner mark first, conditional write, in-flight keys of a dead call move to refetch
        end
        alt the saved listing is at the fetching stage
            EX->>S3: take the owner mark if not held, then resume without listing
        else
            EX->>SRC: list the changes of this project or space only, or resume the saved listing
            opt Confluence -
                EX->>SRC: list the space's content labels, then the pages labelled deprecated
            end
        end
        EX->>EX: plan the removals and the documents to fetch
        alt nothing to remove or fetch, the state is unchanged and no owner mark is held
            EX-->>EX: return complete with 0 writes
        else nothing to remove or fetch, but the state changed
            EX->>S3: write the state file once, with no owner mark
        else removals or documents to fetch
            EX->>S3: take the owner mark if not held, conditional write
        end
        Note over EX,S3: removals and changed documents are handled in batches, as the next diagram shows
        alt the time margin is reached
            EX->>S3: save the listing, clear the owner mark
            EX-->>EX: return more
        else the source asks for a wait of 1 hour or less
            EX->>S3: save the state, clear the owner mark
            EX-->>EX: return retry with retryAfterSeconds
        else the project or space cannot be listed, or the source asks for a wait over 1 hour while listing
            EX-->>EX: return failed - ListingUnavailable, the project or space is unreadable
        else a listed document cannot be read, or the source asks for a wait over 1 hour while reading
            EX-->>EX: return failed - DocumentReadFailed, the import is incomplete
        else every document is handled
            EX->>S3: move the cursor, drop the listing, clear the owner mark
            EX-->>EX: return complete - partial or not
        end
    ```

??? example "The scope run handles each batch of up to 25 documents"

    ```mermaid
    %%{init: {"sequence": {"wrap": true, "width": 170, "actorMargin": 25, "messageMargin": 22}}}%%
    sequenceDiagram
        participant EX as Importer Lambda - scope run plus adapter
        participant SRC as GitLab or Confluence API
        participant S3 as S3 corpus and state files
        participant DDB as DynamoDB source lock

        loop each batch of up to 25 removed documents, before any read
            EX->>S3: write the state file with the batch's keys as in-flight
            EX->>S3: delete body and metadata file of each, with a condition - an object that is already gone counts as deleted
            EX->>S3: write the state file without the removed keys, in-flight emptied
        end
        loop each batch of documents
            EX->>SRC: read each document
            EX->>EX: plan each document - one that is not UTF-8, or has a malformed metadata file or one over the metadata budget, is held back
            EX->>DDB: check the owner of lock#n - LockLost stops the call
            EX->>S3: write the state file with the batch's keys as in-flight
            EX->>S3: put body and metadata file with a condition, only if SHA changed
            Note over EX,S3: a refused condition (412) is adopted when the stored bytes equal the new bytes, and any other mismatch stops the call with CorpusWriteRefused
            opt a held-back document has an older version stored
                EX->>S3: set deprecated true in its stored metadata file
            end
            opt a document was held back
                EX->>EX: log ASK_HIBA_INGEST_HELD_BACK
            end
            EX->>S3: write the state file - new versions, SHA and ETag values, in-flight emptied
        end
    ```

The write rules and held-back conditions are in [The state file of a scope](sync-reference.md#the-state-file-of-a-scope).

## How IndexSource indexes the source

### Why the import hands over through a queue

ImportSource does not start the indexing itself. It puts 1 index request on an SQS queue when the whole import of its source has ended, and we use the queue for 3 reasons:

- **Indexing never reads half an import.** The importer writes a document before its metadata file, so a Bedrock job that started during an import would index part of it. The request goes out only after every project or space of the source has finished, and the source lock keeps the source closed until IndexSource has indexed it.
- **A failure in one source stays in that source.** Each source sends its own request, for its own data source, so a GitLab import that fails or runs late does not hold up Confluence. The request also says whether the import was complete (`importComplete`) and whether any document was held back (`partial`). IndexSource indexes whatever the import wrote, but `FinaliseResult` advances the last complete sync only for a complete import, so a partly failed source still shows its true age in the chat.
- **The request survives a failed hand-over.** When the consumer cannot start IndexSource, SQS delivers the request again, and after 5 failed receives moves it to the dead-letter queue `IndexSourceDlq`. An alarm fires when a request waits more than 1 hour, and another when a request reaches the dead-letter queue.

The queue does not make the 2 sources take turns on the Knowledge Base. Bedrock runs 1 ingestion job at a time, and IndexSource handles that limit when it starts the job.

### How the index run works

In order to index imported documents and advance the last complete sync, a consumer Lambda takes 1 index request at a time from SQS and starts an IndexSource run named after the source and import. IndexSource takes over the source lock, starts 1 Bedrock Ingestion job and polls it every 60 s until completion. Both sources share 1 Knowledge Base, so Bedrock refuses a second concurrent start and IndexSource retries up to 10 times, with waits from 60 s doubling to at most 30 minutes, which is about 3 hours in total. When the job ends, `FinaliseResult` commits the last complete sync on a clean job after a complete import, releases the lock on an incomplete or superseded run, and emails `"ask-hiba sync: index failed"` on any other ending ([The outcomes of FinaliseResult](sync-reference.md#the-outcomes-of-finaliseresult)). The queue is described in [The index request queue](sync-reference.md#the-index-request-queue).

??? example "The consumer starts IndexSource, which owns the source lock and runs the ingestion job"

    ```mermaid
    %%{init: {"sequence": {"wrap": true, "width": 170, "actorMargin": 25, "messageMargin": 22}}}%%
    sequenceDiagram
        participant Q as SQS index request queue
        participant DLQ as SQS IndexSourceDlq
        participant CO as Consumer Lambda
        participant IS as IndexSource
        participant AC as Acceptance Lambda
        participant DDB as DynamoDB source lock
        participant KB as Bedrock Knowledge Base

        Q->>CO: 1 message, batch 1 - the index request
        CO->>IS: start run source-import id - a duplicate request starts nothing new
        Note over Q,DLQ: a body that is not JSON or lacks a source or an importId, a run of that name with another request, or any other start error fails the message. SQS delivers it again, and the 5th failed receive moves it to IndexSourceDlq. A body that has both but misses other fields starts IndexSource, and the acceptance step rejects it there (RequestRejected)
        IS->>AC: AcceptIndexRequest - check the request, move lock#n from import#id to index#name
        Note over IS,AC: LockLost, RequestRejected or a Lambda error after 3 retries - NotifyIndexFailed, IndexFailed
        IS->>KB: StartIngestionJob - ClientToken SHA-256 of the run name
        Note over IS,KB: Conflict, ServiceQuotaExceeded or Throttling - native retry up to 10 times over about 3 hours, 60 s doubling to 30 minutes. Any start error that remains goes to FinaliseResult
        IS->>DDB: SaveJobIdOnLock - save indexJobId on lock#n
        Note over IS,DDB: a failed save - NotifyIndexFailed, IndexFailed, the lock is kept
        loop until terminal - no poll limit
            IS->>IS: WaitJob - 60 s
            IS->>KB: GetJob - a transient error waits for the next poll, any other error goes to FinaliseResult
        end
        Note over IS,KB: the job ended - FinaliseResult decides the outcome
        Note over IS,DDB: indexed, superseded or import incomplete - Done, with a clean job after a complete import the last complete sync advances. Any other ending - NotifyIndexFailed, IndexFailed
    ```

## How a document becomes a retrievable chunk

The importer writes only changed bodies and metadata files to S3, so unchanged bytes are never embedded again. The Knowledge Base runs semantic chunking and embeds the chunks into S3 Vectors; an older stored version of a held-back document carries `deprecated: true`, so questions skip it ([Answering](answering.md)). See [Stages 1 to 4](sync-reference.md#stages-1-to-4-of-the-rag-pipeline).

## What Content owners and the Owner see

A failed run sends 1 email. The diagram shows which resource raises which alarm; [Alarms](../RUNBOOK.md#sync-alarms) lists every alarm id, threshold and action.

??? example "Alarms of the ingestion stack"

    ```mermaid
    %%{init: {"flowchart": {"wrappingWidth": 220, "nodeSpacing": 25, "rankSpacing": 30, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
    graph LR
        subgraph ing["AskHibaIngestionStack - owns the Corpus"]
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
