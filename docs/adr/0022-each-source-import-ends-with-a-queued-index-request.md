# ADR-0022: Each source import ends with a queued index request

- **Status:** accepted
- **Date:** 2026-12-04
- **Decision:** Each source import ends with 1 queued index request, and a separate workflow then indexes that source.
- **Decided by:** Hiba Eldursi

## Context

We copy GitLab and Confluence pages into S3 and ask the Bedrock Knowledge Base to index them. An import reads a source and writes its documents to S3. Indexing starts one Bedrock ingestion job, which reads those S3 documents into the vector index.

The default is to run both steps in one workflow. AWS publishes a reference for this, [automatic sync for Amazon Bedrock Knowledge Bases](https://aws.amazon.com/blogs/machine-learning/build-and-deploy-an-automatic-sync-solution-for-amazon-bedrock-knowledge-bases/) ([sample](https://github.com/aws-samples/sample-automatic-sync-for-bedrock-knowledge-bases)). The reference triggers indexing from an S3 event through EventBridge (the event router), SQS (the queue service), a Lambda (a small AWS function) and Step Functions (the workflow service), with one event per changed document.

That design does not fit our system for 3 reasons.

1. Our importers write in bulk. An importer is the code that reads a source and writes its documents to S3. It writes a document before its metadata file, the file next to a document that holds its metadata for the Knowledge Base, so a job that starts in the middle of an import indexes half of it.
2. Our producer is the import workflow, the `ImportSource` Step Functions state machine, and it is not a bucket user. An S3 event adds a bucket setting, a rule and an S3 read, and it gives no guarantee.
3. Bedrock runs 1 ingestion job at a time for each Knowledge Base, a fixed limit, so 2 sources that share one workflow wait for each other.

Getting this wrong costs us a partly indexed source, a job that overlaps import writes, or one slow source that delays the others. In addition, the system needs a source lock, a record that names the one run working on each source at every moment, so that a crash or a lost message leaves a state that the next schedule can recover.

??? example "Sync architecture"

    ![Sync architecture: independent ImportSource and IndexSource executions](../assets/diagrams/sync-architecture.svg)

## Decision

Each source runs its own import on a schedule, and a finished import hands over to indexing through a queue. One import workflow execution runs per source, started by its schedule, and a source never waits for another. When the import finishes, it sends 1 index request to the SQS queue. A consumer Lambda, the function that reads the queue, reads the request and starts a separate index workflow execution, which starts 1 Bedrock ingestion job for that source, waits for it and records the result.

The design follows these rules:

1. Each source has one lock. A single record per source names the run that holds the lock, which is either an import or an index execution. When an import starts, it locks the source, so that only one sync of that source runs at a time. If another run holds the lock, the scheduled run ends as skipped and sends no email. When the index workflow accepts an index request, it moves the same record from the import to the index run. A rejected request never takes a free or expired record from another run. The lock expires after a fixed time, and nothing renews it.
2. Recovery inspects Bedrock before it takes over. An expired lock does not show that a Bedrock job stopped. When a previous index run has ended, the next schedule reads the recorded job, or lists the active jobs of that source, and takes over only when no job runs. No step stops a job or an execution, and an uncertain job start is not repeated.
3. Conditional writes protect the data. The owner mark is a marker in the state file of a project or space that names the one call allowed to write it, and every write to that file is conditional on the file not having changed. An unsafe import waits for a fixed time, which we call the drain, so that late writes finish, then releases the lock and sends 1 email. When the release fails too, the email keeps the import error and adds the release error.

We follow the AWS reference where it fits and depart from it where our producer differs:

| AWS reference | Here | Why |
|---|---|---|
| S3 event → EventBridge → SQS → Lambda → Step Functions | Step Functions sends a message → SQS → Lambda → Step Functions | The producer is the import workflow, so it sends the request after its whole import. No bucket notification, no rule. |
| 1 event per changed document | 1 request per finished source import | The importers write in bulk. A per-document trigger would index half an import. |
| Capacity check before the start, 300 s wait | No capacity check; the next schedule inspects Bedrock | The workflow has no waiting states for capacity. |
| DynamoDB job tracking table | The source lock record and the last complete sync item | The record names the run that holds the lock and the job id. |
| Standard queue, 5 receives, dead-letter queue | The same; visibility of 6 × the consumer timeout | AWS guidance for Lambda with SQS. |

We chose SQS. It decouples import from indexing, it buffers requests durably, and it lets any future source join through one versioned message. A request that waits over 1 hour raises an alarm, because the consumer has stopped. A request that fails 5 times goes to the dead-letter queue, where failed messages wait, and that raises a second alarm.

The design leaves these risks:

- After a takeover, Bedrock can show an earlier job, and that job can overlap later import writes.
- A failed sync sends no email when the failure notification fails after its retries.
- A failed sync sends no email when a very large cleanup reaches the Step Functions limit of 25,000 history events per execution.

In the 2 rare cases where a failed sync sends no email, the source freshness alarm still fires after about 22 hours.

This decision does not apply to the content of the import, which [ADR-0026](0026-ingestion-keeps-the-state-of-each-project-or-space-in-1-file.md) covers, or to how a document is split into chunks.

### Options we did not choose

- We considered an S3 event and an EventBridge rule as the trigger. We did not choose them because the producer is the import workflow, and the event adds a bucket setting, a rule and an S3 read, with no guarantee.
- We considered a direct start of the index workflow from the import workflow. We did not choose it because it couples import to indexing and gives no durable buffer.
- We considered EventBridge Pipes in place of the consumer Lambda. We did not choose it because a Pipe cannot set the execution name.
- We considered a FIFO queue. We did not choose it because ordering does not serialise asynchronous jobs.
- We considered writing every decision as a workflow state. We did not choose it. Recovery instead reads Bedrock and the lock record.
- We considered one combined machine for both steps. We did not choose it because one source would wait for the other.

## Consequences

- Each source has one lock and the system has no global lock. Bedrock enforces its own limit of 1 job. Because the importer writes a document and then its metadata file, no job may read a source while it imports, and the lock stays in place from the start of the import until the index run records the last complete sync or releases the lock.
- An expired lock does not show that a Bedrock job stopped, so recovery inspects Bedrock before it takes over. A busy Knowledge Base refuses a second job, and the same client token (the value that makes a retried start request count once) started a new job after the first completed, so the client token cannot find an earlier job.
- A late or lost request costs 1 schedule, because SQS delivery within 30 minutes is not guaranteed and the next schedule imports again.
- An earlier Bedrock job can overlap later import writes after a takeover, and a failed sync can send no email in the 2 cases above. The freshness alarm is the last limit, after about 22 hours.
- A very large cleanup can reach the 25,000-event limit. Saved progress survives, and the next schedule resumes it.
- The queue adds 2 alarms and 2 resources to operate: the queue and the dead-letter queue.
- We revisit this decision if a source needs per-document indexing, if Bedrock allows parallel jobs for each Knowledge Base, or if the 25,000-event limit is reached in normal operation.
- To see the workflow states, the lock expiries, the recovery steps, the failure paths and the event budgets, read the [Sync reference](../system/sync-reference.md).

## Where it lives

| What | Where |
| --- | --- |
| Import workflow and index workflow | Step Functions `ImportSource` and `IndexSource` |
| Scheduled lock check | `AcquireSourceLock`; a skip ends in `Skipped` |
| Lock record of a source | `lock#<source>`; recorded Bedrock job id `indexJobId` |
| Index request message | `indexRequest` in `contracts/sync-protocol.contract.json` |
| Queue alarms | `IndexSourceQueueAgeAlarm` (request waits over 1 hour), `IndexSourceDlqAlarm` (request fails 5 times) |
| Bedrock calls | `StartIngestionJob` (a second job while 1 runs answers `ConflictException`), `GetIngestionJob`, `ListIngestionJobs`; `clientToken` |
| Direct start option | `StartExecution` from `ImportSource` |
| Pipe option | `PipeTargetStateMachineParameters` cannot set the execution name |
| Failure notification step | `NotifyImportFailed` |
| Quota | [Step Functions service quotas](https://docs.aws.amazon.com/step-functions/latest/dg/service-quotas.html) |
| Tests that check the names | architecture tests `alarm-names`, `sync-alarms`, `sync-machines`, `source-record`, `stack-ownership`, `sync-cadence` |
