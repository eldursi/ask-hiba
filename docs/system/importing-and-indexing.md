# Importing and indexing

In order to keep the index in line with the sources, we run a sync: one run that copies the changed documents of one source into the Corpus bucket, the S3 bucket that holds the documents and their metadata files, and then indexes them in the Bedrock Knowledge Base, which builds the vector index that questions search. To see the rest of the design, read [Architecture](architecture.md) for the system on AWS and the RAG pipeline, [Answering](answering.md) for the question path and [Code](code.md) for the shape of the code.

??? example "Step through a sync"

    <div class="hiba-player" data-player="sync"></div>

## How the sync keeps the index up to date

In order to keep the index in line with the sources, a sync runs twice a day for each source when the schedules are enabled. A schedule starts the import machine, the ImportSource step function, for each source. ImportSource first locks the source with the source lock, a record in the DynamoDB system state table that names the one run allowed to write the source's documents, and then it starts a separate run for each project or space. Each of these runs calls the importer Lambda until its project or space is done, and the importer writes only changed documents, using one state file per project or space to resume after a stop.

After a usable import, ImportSource sends one index request to a queue. Then the index machine, the IndexSource step function, takes over the source lock and runs one Bedrock ingestion job for the source. When a clean job follows a complete import, IndexSource records the last complete sync in the same table and releases the lock.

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

When every child has ended, ImportSource checks their results. If any child is unsafe, ImportSource marks the lock as draining, so that no new importer call starts, and waits for the drain, a fixed wait for the importer calls that can still be writing. It then releases the lock, sends one email and ends as failed. Otherwise ImportSource calls the cleanup Lambda of the source, which deletes the documents and the state file of each project or space that left the allowlist, the configured list of projects or spaces. When cleanup is done, ImportSource puts one index request on a queue in Amazon SQS, the AWS message queue service, and ends. The source lock stays held, so that IndexSource can take it over.

The index request carries 2 flags. The import is complete when every child either finished its project or space or could not get its listing, and one child that could not read a listed document makes it incomplete. The import is partial when any child finished with a held-back document or could not get its listing. The request goes out even when nothing changed, so the next run repairs a failed indexing job.

To see every state of ImportSource and how it routes, the results the importer returns and the cases that count as unsafe, read [ImportSource](sync-reference.md#importsource) in the Sync reference.

## How an importer call resumes after a stop

In order to let a large project or space take many importer calls, each call continues where the last one stopped. The importer keeps one state file for each project or space in the Corpus bucket, outside the indexed folders, and every write to it names the version of the previous write, so 2 calls cannot both write it. The state file records the change cursor, the stored version of each document and the owner mark, a marker that names the one call allowed to write that project or space.

A call first checks that its run still holds the source lock, and then reads the state file. If nothing changed since the cursor, it returns complete with no writes. Otherwise it writes its owner mark, lists the changes, removes the documents that are gone, and then fetches and writes the rest in batches of 25 documents. Before each batch, the state file names the keys of the batch as in flight, and after the batch it records their new versions, so a stop loses at most 25 documents of work. The call checks the lock again before every batch, and a call that lost the lock writes nothing more. When little time of the call is left, the call saves its listing, clears the owner mark and returns, so that the child calls again. The cursor moves only when no document of the project or space is unread or pending.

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

A call that times out or crashes does not resume inside the same run: its child ends unsafe, so the whole source run fails. The call of the next run then finds the expired owner mark, fetches the in-flight documents again from the source and continues from the last saved state.

To see the write rules of the state file, why a half-written document and metadata file are safe to index, and when a document is held back, read [The state file of a scope](sync-reference.md#the-state-file-of-a-scope) in the Sync reference.

## How IndexSource indexes the source

In order to index the imported documents and record the last complete sync, the index request goes to one queue that both sources share. A consumer Lambda, the function that reads the queue, takes one message at a time and starts an IndexSource run named after the source and the import, so a duplicate request starts nothing new. A message that fails 5 times goes to the dead-letter queue of the index queue.

IndexSource first moves the source lock from the import run to itself. It then starts one Bedrock ingestion job for the data source of the source, records the job id on the lock and polls the job every 60 s until it ends. When the job ends, the FinaliseResult Lambda decides the result. A clean job after a complete import commits: one DynamoDB transaction writes the last complete sync of the source and deletes the lock, and then the Lambda publishes the freshness metric. A clean job after an incomplete import releases the lock, and the last complete sync does not move. When a newer import is already recorded, the run releases the lock. Every other ending sends one email, "RAG sync: index failed", and either releases the lock or keeps it when a job is active or its state is unknown.

Both sources share one Knowledge Base, and Bedrock runs only 1 ingestion job at a time for each Knowledge Base. When the 2 IndexSource runs meet, Bedrock refuses the later start, and IndexSource retries it 3 times, 300 s apart.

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

To see each state of IndexSource and what each ending of the job does to the last complete sync, the source lock and the email, read [IndexSource](sync-reference.md#indexsource) and [The outcomes of FinaliseResult](sync-reference.md#the-outcomes-of-finaliseresult) in the Sync reference.

## How the source lock keeps 2 runs apart

In order to keep 2 runs from importing and indexing the same source at once, each source has one source lock, which names the one run allowed to write the documents of the source or index them. Without it, 2 runs could both import before either started an ingestion job, and they would race on S3 and the state files. Because the importer writes a document and then its metadata file, no job may read a source while it imports. One hold of the lock lasts from the start of the import to the commit or release at the end of indexing.

The lock has a fixed expiry that nothing renews. When a scheduled run finds the lock of a run that has ended, it takes the lock over only when that is safe: for an import run, after the expiry and the drain, and for an index run, once no ingestion job of the source is running. To see the expiries and each recovery case, read [The source lock and its recovery](sync-reference.md#the-source-lock-and-its-recovery) in the Sync reference.

## How a document becomes a retrievable chunk

In order to make a GitLab Markdown file searchable, the importer reads the file when its content has changed and writes it, with its metadata file, to S3. Because the importer never rewrites unchanged bytes, the Knowledge Base does not embed unchanged content again. The Knowledge Base then splits the text into chunks with semantic chunking and turns each chunk into a vector with the embedding model that the configuration sets, and it stores the vectors in Amazon S3 Vectors. When a newer version of a stored document is held back, the scope run marks the document `deprecated: true` in its metadata file, and at question time the retrieval filter drops that document.

To see each stage, read [Stages 1 to 4 of the RAG pipeline](sync-reference.md#stages-1-to-4-of-the-rag-pipeline) in the Sync reference and [Stages 5 to 8](question-path-reference.md#stages-5-to-8-of-the-rag-pipeline) in the question path reference. To follow one sample page through these stages, read [From a sample document to a cited answer](code-tour.md#from-a-sample-document-to-a-cited-answer) in the code tour. To see where personal data flows, read [Personal data and retention](data-flow-inventory.md).

## What Content owners and the Owner see

A Content owner, the person responsible for the pages of one project or space, sees a change to a page in the answers once a sync of its source has imported the page and the ingestion job has indexed it. The sync runs twice a day, and every answer and Refusal shows the Index age, the time since the oldest last complete sync over all sources. When a Content owner adds the `deprecated` label to a Confluence page, the next import marks the page deprecated in its metadata file, and the retrieval filter drops it from answers. When a project or space leaves the configured list, the cleanup Lambda deletes its documents when the next import runs its cleanup.

In order to send a notification when a sync fails or stops, we set alarms on the sync that publish to the ops topic, the SNS topic that emails the alert address. A failed ImportSource run sends its own email, "RAG sync: import failed", so it has no failed-run alarm, and a failed IndexSource run sends "RAG sync: index failed". The freshness alarm of each source fires when the metric of the last complete sync stops, which covers a failed, timed-out, aborted, incomplete or often skipped run, and a schedule that never fired. Separate alarms watch each machine's timed-out and aborted runs, the schedule dead-letter queue, the age of the oldest request in the queue and the queue's dead-letter queue. The timed-out ImportSource alarm means the 12 h timeout. The importers also alarm on held-back documents and on a project or space they cannot read, and the Knowledge Base alarms on documents that failed in an ingestion job.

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
