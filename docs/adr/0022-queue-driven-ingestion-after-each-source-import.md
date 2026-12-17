# ADR-0022 - Each source import ends with a queued index request

- **Status:** accepted
- **Date:** 2026-12-04
- **Decision:** Each source runs its own scheduled import workflow, a finished import sends 1 index request through SQS, and a separate index workflow then starts 1 Bedrock ingestion job for that source.
- **Decided by:** owner

## Context

We copy GitLab and Confluence pages into S3 and ask the Bedrock Knowledge Base to index them. An import reads a source and writes its documents to S3. Indexing starts 1 Bedrock ingestion job, which reads those S3 documents into the vector index. The 2 steps carry the names import and index in the infrastructure code as well, so the AWS console and the alarm names use the same words as the docs.

The default is to run both steps in 1 workflow. AWS publishes a reference for this, [automatic sync for Amazon Bedrock Knowledge Bases](https://aws.amazon.com/blogs/machine-learning/build-and-deploy-an-automatic-sync-solution-for-amazon-bedrock-knowledge-bases/) ([sample](https://github.com/aws-samples/sample-automatic-sync-for-bedrock-knowledge-bases)). The reference triggers indexing from an S3 event through EventBridge, SQS, a Lambda and Step Functions, with 1 event per changed document.

That design does not fit our system for 3 reasons. Our importers write in bulk, and they write a document before its metadata file, so a job that starts in the middle of an import indexes half of it. Our producer is a state machine and not a bucket user, so an S3 event adds a bucket setting, a rule and an S3 read, and it gives no guarantee. Bedrock also runs 1 ingestion job at a time for each Knowledge Base, so 2 sources that share 1 workflow wait for each other. The limit is fixed.

Getting this wrong costs us a partly indexed source, a job that overlaps import writes, or 1 slow source that delays the others. In addition, the system needs a defined owner of each source at every moment, so that a crash or a lost message leaves a state that the next schedule can recover.

![Sync architecture: independent ImportSource and IndexSource executions](../assets/diagrams/sync-architecture.svg)

## Decision

Each source runs its own import on a schedule, and a finished import hands over to indexing through a queue. 1 import workflow execution runs per source, started by its schedule, and a source never waits for another. When the import finishes, it sends 1 index request to SQS. A consumer Lambda reads the request and starts a separate index workflow execution, which starts 1 Bedrock ingestion job for that source, waits for it and records the result.

3 rules hold the design together:

1. 1 owner per source. A single record per source names its owner, which is either an import or an index execution. The import takes ownership when it starts, or the scheduled run skips without an email. Index acceptance moves the same record from the import to the index, and a rejected request never takes a free or expired record from another owner. Ownership expires after a fixed time, and nothing renews it.
2. Recovery inspects Bedrock before it takes over. An expired owner does not prove that a Bedrock job stopped. When a previous index owner has ended, the next schedule reads the recorded job, or lists the active jobs of that source, and takes over only when no job runs. No step stops a job or an execution, and an uncertain job start is not repeated.
3. Conditional writes protect the data. The import state of each project or space carries an owner mark, every state write is conditional. An unsafe import drains before it releases ownership, and it sends 1 email.

We follow the AWS reference where it fits and depart from it where our producer differs:

| AWS reference | Here | Why |
|---|---|---|
| S3 event → EventBridge → SQS → Lambda → Step Functions | Step Functions sends a message → SQS → Lambda → Step Functions | The producer is the import machine, so it sends the request after its whole import. No bucket notification, no rule. |
| 1 event per changed document | 1 request per finished source import | The importers write in bulk. A per-document trigger would index half an import. |
| Capacity check before the start, 300 s wait | No capacity check; the next schedule inspects Bedrock | The workflow has no waiting states for capacity. |
| DynamoDB job tracking table | The source lock record and the last complete sync item | The record holds the owner and the job id. |
| Standard queue, 5 receives, dead-letter queue | The same; visibility of 6 × the consumer timeout | AWS guidance for Lambda with SQS. |

We chose SQS on purpose (owner). It decouples import from indexing, it buffers requests durably, and it lets any future source join through 1 versioned message. A request that waits over 1 hour raises an alarm, because the consumer has stopped. A request that fails 5 times goes to the dead-letter queue, where failed messages wait, and that raises a second alarm.

The owner accepts 2 risks:

- After a takeover, Bedrock can show an earlier job, and that job can overlap later import writes.
- In 2 rare cases a failed sync sends no email: the failure notification fails after its retries, or a very large cleanup reaches the Step Functions limit of 25,000 history events per execution. The source freshness alarm still fires after about 22 hours.

This decision does not apply to the content of the import, which [ADR-0026](0026-ingestion-state-one-file-per-scope.md) covers, or to how a document is split into chunks.

### Options we did not choose

- We considered an S3 event and an EventBridge rule as the trigger. We did not choose them because the producer is a state machine, and the event adds a bucket setting, a rule and an S3 read, with no guarantee.
- We considered a direct start of the index workflow from the import workflow. We did not choose it because it couples import to indexing and gives no durable buffer.
- We considered EventBridge Pipes in place of the consumer Lambda. We did not choose it because a Pipe cannot set the execution name.
- We considered a FIFO queue. We did not choose it because ordering does not serialise asynchronous jobs.
- We considered writing every decision as a workflow state. We did not choose it, and we make reconciliation visible in native states instead.
- We considered 1 combined machine for both steps. We did not choose it because 1 source would wait for the other.

## Consequences

- Each source has 1 lock and the system has no global lock. Bedrock enforces its own limit of 1 job. Because the importer writes a document and then its metadata file, no job may read a source while it imports, and 1 hold lasts from the start of the import to the index commit or release.
- An expired lock does not prove that a Bedrock job stopped, so recovery inspects Bedrock before it takes over. A busy Knowledge Base refuses a second job, and the same client token started a new job after the first completed, so the token is no reconciliation.
- A late or lost request costs 1 schedule, because SQS delivery within 30 minutes is not guaranteed and the next schedule imports again.
- An earlier Bedrock job can overlap later import writes after a takeover, and a failed sync can send no email in the 2 accepted cases. The freshness alarm is the last limit, after about 22 hours.
- A very large cleanup can reach the 25,000-event limit. Saved progress survives, and the next schedule resumes it.
- The queue adds 2 alarms and 2 resources to operate: the queue and the dead-letter queue.
- We revisit this decision if a source needs per-document indexing, if Bedrock allows parallel jobs for each Knowledge Base, or if the 25,000-event limit is reached in normal operation.

## Where it lives

The workflow states, ownership expiries, recovery steps, failure paths and event budgets are described on the [architecture page](../system/architecture.md).

| What | Where |
| --- | --- |
| Import workflow and index workflow | Step Functions `ImportSource` and `IndexSource` |
| Scheduled ownership check | `AcquireImport`; a skip ends in `Skipped` |
| Ownership record of a source | `lock#<source>`; recorded Bedrock job id `indexJobId` |
| Index request message | `indexRequest` in `contracts/sync-protocol.contract.json` |
| Queue alarms | `IndexSourceQueueAgeAlarm` (request waits over 1 hour), `IndexSourceDlqAlarm` (request fails 5 times) |
| Bedrock calls | `StartIngestionJob` (a second job while 1 runs answers `ConflictException`), `GetIngestionJob`, `ListIngestionJobs`; `clientToken` |
| Direct start option | `StartExecution` from `ImportSource` |
| Pipe option | `PipeTargetStateMachineParameters` cannot set the execution name |
| Combined machine option | SyncTarget |
| Failure notification step | `NotifyFailure` |
| Quota | [Step Functions service quotas](https://docs.aws.amazon.com/step-functions/latest/dg/service-quotas.html) |
| Tests that check the names | architecture tests `alarm-names`, `sync-alarms`, `sync-machines`, `source-record`, `stack-ownership`, `sync-cadence` |

## Related pages

- [ADR index](index.md): every ADR by theme, and the entry point to the decisions.
- [The ingestion path](../system/architecture.md#the-ingestion-path-end-to-end): the import and index machines step by step.
- [Alarms](../RUNBOOK.md): the first action for each sync alarm and email.
- [Diagrams](../system/diagrams.md): the sync machines as diagrams.
