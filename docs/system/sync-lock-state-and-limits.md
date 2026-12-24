# Sync lock, state file and limits

The source lock lets only 1 sync per source run at a time. Below are how the lock is held and recovered, what the state file of a scope holds, and the limits of the sync path. The states of the machines that take the lock are on [Sync machines](sync-machines.md), and the parts of the sync are in the [Sync reference](sync-reference.md).

## The source lock and its recovery

In order to keep 2 runs from importing and indexing the same source at once, each source has one source lock. The system has no global lock; Bedrock enforces its own limit of 1 job.

`AcquireSourceLock` locks the source before the first write, and IndexSource takes the lock over and deletes it at the end. Our Lambda code writes the source item and the lock, and so do 3 Step Functions states that write to DynamoDB directly: `MarkLockDraining`, `ReleaseSourceLock` and `SaveJobIdOnLock`.

The lock has a fixed expiry that nothing renews. A new execution that finds the source locked ends at `Skipped`.

- An import lock expires 45,000 s after the execution start: the 12-hour timeout plus 30 minutes for the queue hand-off.
- An index lock expires 86,400 s after the IndexSource start: the 24-hour timeout.

An expired lock does not show that a Bedrock job stopped, so `AcquireSourceLock` recovers a lock only when the execution that holds it has ended and recovery is safe:

- When the holder is an index run, the acceptance Lambda reads its recorded job once (`GetIngestionJob`). If no job is recorded, or the read answers that the job does not exist (`ResourceNotFoundException`), it lists the active jobs of that source's data source once, completely (`ListIngestionJobs`). A running job, or another failed read, skips the run. Otherwise the new run locks the source at once, and the 24-hour expiry is not needed.
- When the holder is an import run, the new run locks the source only after the expiry plus the 960 s drain, or after the end of its draining (`drainUntil`).
- The read of the status of an execution is eventually consistent, so an execution that does not exist (`ExecutionDoesNotExist`) counts as an ended holder only after the expiry of the lock.

Recovery is one conditional write that names the exact lock it inspected, so when a concurrent recovery or hand-off changes the lock first, the recovery write fails. No step stops a job or an execution. After a takeover, Bedrock can show an earlier job, and that job can overlap later import writes. Workers check the owner, the expiry and the draining flag before each write.

`AcquireSourceLock` writes the record with a condition. When that write is refused, it reads the record again: its own live record (same owner, same execution, not draining, not expired) counts as acquired, because the first attempt of a retried write may have been applied. Any other record, or none, means another run won and the schedule skips. `AcquireSourceLock` never overwrites a record it cannot read. A record with no owner, execution or expiry, an expiry or draining time that is not a time, or an unknown owner fails the acceptance Lambda with `LockRecordInvalid`. The record stays as it is, and every later schedule fails the same way until the Owner resets the record.

??? example "The source lock, state by state"

    ```mermaid
    stateDiagram-v2
      [*] --> Free
      Free --> Import: AcquireSourceLock
      Import --> Index: AcceptIndexRequest
      Import --> Draining: MarkLockDraining, an importer call may still run
      Import --> Free: ReleaseSourceLock at once, invalid or all-unreadable result, send failed, or an AcquireSourceLock Lambda error
      Draining --> Free: ReleaseSourceLock after 960 s
      Index --> Free: FinaliseResult commits or releases
      Index --> Index: outcome unknown, lock kept, 1 email
      Import --> Import: a new run takes over once the holder execution has ended and expiry plus 960 s has passed
      Draining --> Import: a new run takes over once the holder execution has ended and drainUntil has passed
      Index --> Import: a new run takes over once the holder execution has ended and no ingestion job is active
      Import: Import, owner import#run
      Draining: Draining, draining true and drainUntil set
      Index: Index, owner index#run
    ```

## The state file of a scope

In order to write only changed content, delete removed documents, survive a crash and keep 2 calls from writing the same scope, the importer keeps one state file for each scope. Every write to it names the ETag of the previous write, the identifier S3 gives each stored version of an object. A call can die between writing the body of a document and writing its metadata file, and indexing continues after such a crash.

### Why a half-written pair is safe to index

The write order relies on how the Knowledge Base treats a body and a metadata file that do not match: a body without a metadata file, a body with a stale metadata file and an orphan metadata file never fail a job, and a metadata-only change applies `deprecated=true` without re-embedding. The filter `$ne: true` still returns a vector that has no `deprecated` key. The Knowledge Base never serves content that its own metadata file marks deprecated. A dev Knowledge Base showed these behaviours; the repository does not record that check.

### What the file holds

One state file for each scope sits in the Corpus bucket, under a key outside every indexed prefix, `ingestion-state/<source>/<URL-encoded scope>.json`. The importer writes it as stable JSON, so its bytes change only when its content changes. It has no format version number, and a strict parser rejects any other shape. It holds paths, ids and hashes, never document text.

The file holds the change cursor (for GitLab the default branch and HEAD SHA, for Confluence the space id), the owner mark, which names the call that is allowed to write the scope, and for each document the version identity plus the SHA-256 and ETag of the body and of the metadata file. It also holds the held-back records, the failure counts, the unreadable records, the saved listing of a paused call, the in-flight keys of the current batch and the keys to refetch. Keys in the file are relative to the scope prefix, so a state file can never name a key outside its scope. The importer logs the size of the file on every call (`stateBytes`).

### Writes

1. Every state write is conditional on the ETag of the previous write (`If-Match`), and the first write on the object not existing (`If-None-Match: *`). A refused write, or a write whose answer is lost, ends the call (`ScopeOwned`), because the write may have been applied. Only `AccessDenied` or `NoSuchBucket` proves that S3 applied nothing: the call then ends under that name and writes nothing more.
2. Every corpus write is conditional. A known stored ETag is the condition for a replacement (`If-Match`), and a new object is conditional on not existing (`If-None-Match: *`). For an in-flight or refetch key, the importer first reads the headers of the object (`HEAD`) and then writes conditionally.
3. After a refusal (HTTP 412), the importer reads the ETag of the object. If it equals the MD5 of the bytes the importer meant to write, the importer adopts the object and writes nothing; otherwise the write fails (`CorpusWriteRefused`). The bucket uses SSE-S3 and single-part writes, so the ETag is the MD5 of the bytes.
4. A call writes the owner mark only when it has in-flight keys or documents to fetch or remove; a call that only saves a listing or moves the cursor writes the state file once, on the same ETag condition, with no owner mark. An unchanged scope costs 1 state read and 0 writes. Every normal exit clears the owner mark in its last state write. The owner mark expires at the time of the write plus the remaining Lambda time plus 60 seconds.
5. The write order inside one document makes a half-written pair safe to index. A new version that is deprecated writes its metadata file first, then the body. A removal deletes the body first, then the metadata file. Anything else writes the body first, then the metadata file.
6. A batch has up to 25 documents. A state file exists before any corpus object of its scope, because it lists the keys of the batch as in flight before the first corpus write of those keys.
7. The next read of a refetch key skips the SHA check: the importer reads the headers of each object and adopts it when the ETag equals the MD5 of the new bytes, and otherwise writes it conditionally. Recovery is by refetch from the source, and no bytes are staged outside the corpus.
### Version identity and listings

Every record of a document, a held-back document or a failure has a version identity that is never empty or unknown. GitLab uses the blob id. Confluence joins 3 parts with colons: the version, 0 or 1 for the deprecated label, and the first 8 hex characters of the SHA-256 of the title; the parent id is not part of it. A GitLab path that a compare names has no blob id before its read, and if that read fails, the record gets the head commit with a `commit:` prefix, which never equals a listed blob id. A path that a compare names is always read.

A listing is either a complete inventory (a tree walk or a full Confluence listing) or a delta (a GitLab compare). Only an inventory drops a record because nobody listed the key. After a delta, a record goes only on an explicit removal or a successful read.

### Failures and held-back documents

A document that fails to read in 3 import runs in a row is held back. The count rises once per document per import run, a success resets it, and a failed listing neither counts nor resets. The import still counts as complete, the scope is marked partial, and the held-back alarm and email stay. The importer reads each such document again once on every scheduled import: a success releases it, and a failure keeps it held back with no new alarm. A document held back because it is not UTF-8, or because its metadata is malformed or over budget, is not read again while the listed version identity equals that of the record. When the source goes back to the version that is held back after a newer version failed to read, a complete listing clears the failure record, because the importer plans no read for it. A document that the listing still plans for a read keeps its failure record.

The importer sets no size cap on a document body. Bedrock has a per-file quota, "Ingestion job file size with text content", set at 50 MB and not adjustable.

To read why each project or space keeps its state in one file, see [the ADR on keeping the state of each project or space in 1 file](../adr/0026-ingestion-keeps-the-state-of-each-project-or-space-in-1-file.md).

### Removal of a scope

1. A removed project or space is deleted by S3 prefix: the cleanup lists the keys, then deletes them in batches of 1,000 keys. The state file is deleted last, conditional on its ETag.
2. Before it deletes anything, cleanup writes its owner mark on a removed scope with a conditional state write. The owner mark names the cleanup after the import owner, so a later cleanup call of the same import recognises it and resumes. The owner mark reads `cleanup:<import owner>`.
3. A scope whose state file holds a live owner mark of anyone else is deferred and is not cleaned. A late importer call for a scope under the owner mark of the cleanup fails (`ScopeOwned`). A scope is deferred too when its owner mark write is refused or its answer is lost, or when the answer has no ETag, because the cleanup then has no `If-Match` for the delete of the state file. When S3 answers the owner mark write with `AccessDenied` or `NoSuchBucket`, the cleanup call fails instead: the scopes after it wait for the next call, and the run ends as an unsafe import with that error name.
4. When cleanup ends done with a deferred scope, the run ends as a failed import with the error `CleanupDeferred`. It sends no index request, and the next scheduled import tries again.
5. The allowlist parser rejects a path that is a `/`-prefix of another path, and cleanup refuses a removed scope that overlaps a configured one.

To reset one scope by hand, the Owner follows [Reset a scope or a source](../operations.md#reset-a-scope-or-a-source), a procedure with no script.

## Limits and trade-offs

The sync works within these limits:

- The concurrent imports of a source share its rate limit. Each importer call paces itself at the source's rate limit in calls per minute divided by the concurrency, so more concurrency does not raise the total rate. Each source call makes up to 4 attempts, and the shared retry policy of the run holds a 180 s budget for backoff waits. A wait that the source asks for does not count against it: the call sleeps it when it fits the remaining sleep budget of the Lambda, and otherwise hands the wait to Step Functions.
- Concurrency is a cost cap. The reserved concurrency of the importer equals the concurrency setting of the source, which has a default and an application cap. At the default rates, the build refuses a higher concurrency per source, as the [configuration reference](../deploy/configuration-reference.md#import-rate-and-concurrency) shows.
- The allowlist size is limited. The project list and the child results share the 256 KiB Step Functions state data quota, which AWS cannot raise. The Map output drops the list, because each result names its entry. The build refuses an allowlist whose estimate is over 200,000 bytes: 960 GitLab paths of 48 characters fit, and about 1,145 is the most at that length. Lambda environment variables hold 4 KB in total, so the stack writes the allowlist into the package of the importer as a JSON file, `allowed-projects.json` or `allowed-spaces.json`, which the importer reads on each invocation; a missing, empty or malformed file raises an error. The file is part of the asset hash, so a changed list redeploys the function.
- The 2 sources share one Knowledge Base, and only 1 ingestion job runs per Knowledge Base (the Service Quotas default is 1 and not adjustable in eu-west-1). The later IndexSource run gets a conflict, retries ([IndexSource](sync-machines.md#indexsource)), and then ends as `startRejected` or `activeJob`.
- The cleanup Lambda has no alarm and no reserved concurrency. Its failures show only in the "import failed" email.
- The managed policy `SyncNoRedrive` denies redrive for both machines and the Map children, for the roles it is attached to; the stack attaches it to none. The Distributed Map role also has no `states:RedriveExecution`. A redrive would reset the machine timeout.

AWS limits the history of an execution to 25,000 events, and we keep no application counter for it. The 12-hour timeout normally ends a run first. A very large cleanup workload can still reach the limit, and the parent execution then fails with no email, sends no index request and does not release the lock. The next schedule resumes from the state files after the lock expires. A Task state adds 5 events for one attempt and 3 more per retried attempt, Pass, Wait, Choice and Succeed add 2 each, a Distributed Map adds 6 and Fail adds 1 ([Step Functions service quotas](https://docs.aws.amazon.com/step-functions/latest/dg/service-quotas.html)). The estimates are in the table below.

| Machine | Events | When the limit is reached |
|---|---|---|
| IndexSource | at most 13,038, which is 52 % of the quota; 12,960 of it are 1,440 polls of 9 events each (9 events per poll, observed on dev and not recorded in the repository) | never: the 86,400 s timeout ends it first |
| ImportSource | 77 fixed, plus cleanup rounds with no known bound | after about 996 to 3,560 cleanup rounds |
| ImportSource child | 4 fixed, plus calls with no known bound | after about 925 to 3,570 rounds; the 12-hour parent timeout normally ends it first |

## Limits on the sync path at company size

The company list holds about 960 GitLab projects and 127 Confluence spaces, and the import rates are settings.

??? example "The sync path at company size"

    ```mermaid
    flowchart TD
      SG["GitLab schedule<br/>twice a day"] --> EG["ImportSource execution, gitlab<br/>12 h timeout<br/>one child execution per project"]
      SC["Confluence schedule<br/>twice a day"] --> EC["ImportSource execution, confluence<br/>12 h timeout<br/>one child execution per space"]
      EG -->|"default 1 child at a time, at most 40<br/>default 200 calls a minute, shared"| GB["First import: 960 projects<br/>the source's import rate<br/>and concurrency<br/>state file per project"]
      EC -->|"default 1 child at a time, at most 40<br/>default 300 calls a minute, shared"| CB["First import: 127 spaces<br/>the source's import rate<br/>and concurrency<br/>state file per space"]
      GB --> RG["Index request<br/>SQS, consumer Lambda"]
      CB --> RC["Index request<br/>SQS, consumer Lambda"]
      RG -->|"1 ingestion job at a time<br/>for both sources"| IG["IndexSource run, one per request<br/>poll every 60 s"]
      RC -->|"a second start retries up to 10 times<br/>over about 3 hours"| IC["IndexSource run, one per request<br/>poll every 60 s"]
      IG --> W["Last complete sync written<br/>source lock deleted"]
      IC --> W
    ```

A project or space with no change needs one importer call. The default rates, the default concurrency and its cap are in the [configuration reference](../deploy/configuration-reference.md#import-rate-and-concurrency).
