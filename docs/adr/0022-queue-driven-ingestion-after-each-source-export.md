# ADR-0022 - Each source import ends with a queued index request

- **Status:** accepted
- **Date:** 2026-12-04
- **Decision:** Each source runs its own `ImportSource` Step Functions execution on a schedule; a finished import sends 1 index request through SQS, and a separate `IndexSource` execution starts 1 Bedrock ingestion job for that source.
- **Decided by:** owner

## Context

We copy GitLab and Confluence pages into S3 and ask the Bedrock Knowledge Base to index them. An import reads a source and writes its documents to S3. Indexing starts 1 Bedrock ingestion job, which reads those S3 documents into the vector index. The two steps are named `ImportSource` and `IndexSource` in the CDK constructs, so the AWS console and the alarm names use the same words as the docs.

The default is to run both steps in 1 workflow. AWS publishes a reference for this, [automatic sync for Amazon Bedrock Knowledge Bases](https://aws.amazon.com/blogs/machine-learning/build-and-deploy-an-automatic-sync-solution-for-amazon-bedrock-knowledge-bases/) ([sample](https://github.com/aws-samples/sample-automatic-sync-for-bedrock-knowledge-bases)). The reference triggers indexing from an S3 event through EventBridge, SQS, a Lambda and Step Functions, with 1 event per changed document.

That design does not fit our system for 3 reasons. Our importers write in bulk, and they write a document before its metadata file, so a job that starts in the middle of an import indexes half of it. Our producer is a state machine and not a bucket user, so an S3 event adds a bucket setting, a rule and an S3 read, and it gives no guarantee. Bedrock also allows 1 running job per Knowledge Base data source, so 2 sources that share 1 workflow wait for each other.

Getting this wrong costs us a partly indexed source, a job that overlaps import writes, or 1 slow source that delays the others. In addition, the system needs a defined owner of each source at every moment, so that a crash or a lost message leaves a state that the next schedule can recover.

![Sync architecture: independent ImportSource and IndexSource executions](../assets/diagrams/sync-architecture.svg)

## Decision

Each source runs its own import on a schedule, and a finished import hands over to indexing through a queue. We describe the design as 10 rules, and each rule is a separate, testable behaviour. The state, alarm and policy names that the rules refer to are in the tables at the end of this section.

1. **Workflows.** 1 `ImportSource` execution runs per source, started by its schedule, and a source never waits for another.
   - The import workflow has 15 states. Its main step is a Distributed Map, a Step Functions state that runs 1 child execution per item, with 1 child per GitLab project or Confluence space. Each child has 5 states.
   - The index workflow has 10 states.
2. **Ownership.** 1 record per source names the owner, which is either an import or an index execution.
   - `AcquireImport` is the scheduled ownership check. It acquires ownership, or the execution skips without an email.
   - The expiries are fixed. An import expires 45,000 s after its start, which is 12 h plus the 30-minute queue handoff. An index expires 86,400 s after the start of its execution. Nothing renews them, and no job search, deadline, round cap or busy answer exists.
   - Index acceptance moves the same record from the import to the index. An expired import that nobody reclaimed can still hand over, and acceptance fails only when another owner holds the record.
   - SQS delivery within 30 minutes is not guaranteed. A late request can fail, and the next schedule imports again.
3. **Recovery.** A previous execution that is still running (`RUNNING` or `PENDING_REDRIVE`) causes a skip.
   - When an index holder has ended, we read its recorded Bedrock job once with `GetIngestionJob`. If no job is recorded, or the read answers `ResourceNotFoundException`, we inspect the active jobs of that source's data source once with a complete `ListIngestionJobs`.
   - A running job, or another failed read, causes a skip. Otherwise a conditional takeover follows at once, and the 24-hour expiry is not a prerequisite.
   - `DescribeExecution` is eventually consistent, so the answer `ExecutionDoesNotExist` counts as ended only after the record's expiry.
   - When an import holder has ended, takeover waits for its expiry plus the 960 s drain allowance, or for the end of its draining.
   - No step stops a job or an execution. There is no recovery timer, no 1-hour uncertain-start interval and no reconciliation polling.
   - **Accepted risk (owner):** after a takeover, Bedrock can show an earlier job. That job can overlap later import writes.
4. **Consistency.** Conditional writes, in-flight records in the state files and a 960 s drain protect the data. The state is 1 file per project or space with an owner mark, and every state write is conditional. Workers check owner, expiry and draining before each write. An ownership read cannot fence a later S3 write, so these checks do not depend on Bedrock visibility. There is no checkpoint claim and no repair step, and cleanup runs only after a clean Map.
5. **Indexing.** The index workflow accepts the request, starts the Bedrock job natively and records the job id on the ownership record under an owner condition.
   - Any error but throttling on that record write sends an email and keeps ownership.
   - The workflow polls every 60 s and then finalises.
   - Native retries handle definite temporary refusals, and a transient `GetIngestionJob` error uses the next poll as its retry.
   - An uncertain start is not repeated. The next schedule inspects Bedrock.
6. **Finalisation.** `FinaliseResult` handles every final outcome.
   - It releases ownership conditionally, with no freshness change, after a definitive start rejection with no active job, a job that is `FAILED` or `STOPPED`, a job that is `COMPLETE` with failed documents, or a clean job after a safe incomplete import.
   - It commits freshness and deletes ownership in 1 transaction after a clean job that follows a complete import.
   - It keeps ownership for the next schedule after an uncertain start, an unreadable job status, or a rejection while a source job is active.
   - A rejected request never releases another owner's record.
7. **Freshness metric.** `FinaliseResult` publishes the metric after the atomic commit, on a best-effort basis. A failure logs `RAG_SYNC_METRIC_FAILED` and returns `metricPublished: false` with success. It cannot start a job, reverse freshness or restore ownership.
8. **Failures.** An unsafe import marks draining, drains for 960 s, releases ownership, sends 1 email and ends in `ImportFailed`. An import is unsafe in 4 cases:
   - A child answered `unsafe`.
   - Cleanup ended with deferred scopes.
   - A Map Run failed.
   - A cleanup error occurred.

   Any other failure releases at once. If the draining mark fails, the execution does not drain or release. It sends an email and keeps ownership until the expiry plus the drain. There is no "Interrupted" success. Index failures end in `Failed` with the error `IndexFailed` and the email subject "RAG sync: index failed". An unreadable project or space gives a partial result only when all other work finishes. A listed document that cannot be read (`DocumentReadFailed`) still sends the index request with `importComplete: false`. In that case the job runs, and the last complete sync does not move.
9. **Limits.** Redrive stays denied for both machines and the Map children by the `SyncNoRedrive` managed policy. The Distributed Map role also has no `states:RedriveExecution`. AWS limits a Standard execution history to 25,000 events, and we keep no application counter for it.
   - The index workflow reaches at most 13,038 events, which is 52 % of the quota, and its 86,400 s timeout ends it first. This is an estimate: the 1,440 polls with 9 events each make 12,960 of it, and the 9 events per poll are proven on dev.
   - The import workflow has 77 fixed events, and the number of cleanup rounds has no proven bound. The quota is reached after about 996 to 3,560 rounds.
   - A child has 4 fixed events and no proven bound. The quota is reached after about 925 to 3,570 rounds, and the 12 h parent timeout normally ends it first.
   - We checked the event counts per state on real dev execution histories. A Task state adds 5 events per attempt (Entered, Scheduled, Started, Succeeded or Failed, Exited). Pass, Wait, Choice and Succeed add 2 each, Map adds 6 and Fail adds 1. Each retried attempt adds 3 events.
   - **Limitation:** a very large cleanup workload can reach the 25,000-event limit. The parent then fails, sends no index request and does not release. Saved progress survives, and the next schedule resumes it after the ownership expiry.
10. **Accepted risk: a failed sync with no email (owner).** In 2 rare cases a failed sync sends no email. Either the `NotifyFailure` SNS publish fails after its retries, or a very large cleanup reaches the 25,000-event limit. The source freshness alarm still fires after about 22 hours. No failed-execution alarm exists, and the SNS and SQS steps keep no `TimeoutSeconds` of their own.

We follow the AWS reference where it fits and depart from it where our producer differs. The table shows each point.

| AWS reference | Here | Why |
|---|---|---|
| S3 event → EventBridge → SQS → Lambda → Step Functions | Step Functions `SendMessage` → SQS → Lambda → Step Functions | The producer is the import machine, so it sends the request after its whole import. No bucket notification, no rule. |
| 1 event per changed document | 1 request per finished source import | The importers write in bulk. A per-document trigger would index half an import. |
| Capacity check before the start, 300 s wait | No capacity check; the next schedule inspects Bedrock | The workflow has no waiting states for capacity. |
| DynamoDB job tracking table | The source lock record and the last complete sync item | The record holds the owner and the job id (`indexJobId`). |
| Standard queue, 14 days, 5 receives, DLQ | The same; visibility 180 s (6 × the 30 s consumer timeout) | AWS guidance for Lambda with SQS. |

We chose SQS on purpose (owner). It decouples import from indexing, it buffers requests durably, and it lets any future source join through 1 versioned message. A request that waits over 1 hour raises an alarm, because the consumer has stopped. A request that fails 5 times goes to the DLQ (dead-letter queue, where failed messages wait), which raises a second alarm.

This decision does not apply to the content of the import, which [ADR-0026](0026-ingestion-state-one-file-per-scope.md) covers, or to how a document is split into chunks.

We considered 6 other options and did not choose them:

- **S3 event and EventBridge rule as the trigger.** The producer is a state machine, and the event adds a bucket setting, a rule and an S3 read, with no guarantee.
- **Direct `StartExecution` from `ImportSource`.** It couples import to indexing and gives no durable buffer.
- **EventBridge Pipes instead of the consumer.** `PipeTargetStateMachineParameters` cannot set the execution name.
- **FIFO queue.** Ordering does not serialise asynchronous jobs.
- **Every decision as a state.** We make reconciliation visible in native states instead.
- **1 combined machine (SyncTarget).** 1 source would wait for the other.

### Where it lives

The import workflow `ImportSource` has 15 states:

| Group | States |
| --- | --- |
| Start | `SelectSource`, `AcquireImport`, `Acquired?`, `Skipped` |
| Import | `ImportProjectsOrSpaces`, `ImportSafe?`, `CleanupRemovedContent`, `ImportResult?` |
| Hand over | `SendIndexRequest`, `RequestSent` |
| Release and failure | `MarkDraining`, `DrainBeforeRelease`, `Release`, `NotifyFailure`, `ImportFailed` |

Each child of the Map `ImportProjectsOrSpaces` has 5 states: `ImportBatch`, `ImportComplete?`, `WaitForRetryAfter`, `ReturnImportResult`, `ReturnUnsafeWrites`.

The index workflow `IndexSource` has 10 states: `AcceptIndexRequest`, `StartIngestionJob`, `RecordIndexJob`, `WaitJob`, `GetJob`, `Finished?`, `FinaliseResult`, `Done`, `Notify`, `Failed`.

| What | Where |
| --- | --- |
| Ownership record of a source | `lock#<source>`, owner `import#<id>`, written `import#<ImportSource name>`, or `index#<name>`, written `index#<IndexSource name>` |
| Scheduled ownership check | `AcquireImport`, handler `acquireImport` on the acceptance Lambda; a skip ends in `Skipped` |
| Recorded Bedrock job id | `indexJobId` |
| Unsafe-import checks | `ImportSafe?` (child answered `unsafe`), `ImportResult?` (cleanup ended with `CleanupDeferred` scopes) |
| Redrive denial | the `ImportSource` Distributed Map role has no `states:RedriveExecution` ([D-287](../decision-log.md#d-287)) |
| Quota | [Step Functions service quotas](https://docs.aws.amazon.com/step-functions/latest/dg/service-quotas.html) |
| Event counts on dev | `IndexSource` success with 1 poll: 35 events, as estimated (`gitlab-gitlab-l6-003014`); `IndexSource` Accept failure: 13 (`replay-l9-20261202T230332Z`); `ImportSource` success with 1 cleanup round: 31 (`gitlab-l6-003014`); child: 11 for 1 round, 20 with a Retry-After round; a run with `StartIngestionJob` twice has 38 events against 35 without a retry (`confluence-confluence-3table-1796250901`, D-265) |
| Partial result for an unreadable project or space | D-74 |
| Index request message | `indexRequest` in `contracts/sync-protocol.contract.json`, with 5 keys; a new source only sends this message, and the consumer reads `source` and `importId` |
| Queue alarms | `IndexSourceQueueAgeAlarm` (request waits over 1 hour), `IndexSourceDlqAlarm` (request fails 5 times) |
| Lambda ids | importer `Fn` under each importer construct, finaliser `FinaliseFn` |
| Importer construct ids | `GitLabImport` and `ConfluenceImport`, giving the Lambda ids `GitLabImportFn` and `ConfluenceImportFn` |
| Importer alarms | `GitLabImportErrorsAlarm`, `GitLabImportDurationAlarm`, `GitLabImportHeldBackAlarm`, `GitLabImportStaleProjectAlarm` and the 4 `ConfluenceImport...` twins |
| Execution, queue and freshness alarms | the construct prefix plus the name, for example `ImportSourceTimedOutExecutionsAlarm` and `IndexSourceSourceFreshnessAlarmgitlab` |
| Importer `Duration` alarm threshold | 840 s; a busy call stops when 120 s are left (`TIME_MARGIN_MS`), at about 780 s, so a 720 s threshold fires on every busy call |
| Tests that check the names | architecture tests `alarm-names`, `sync-alarms`, `sync-machines`, `source-record`, `stack-ownership`, `sync-cadence` |
| Names that stay in the code | the Bedrock ingestion-job names, the Confluence `export_view`, the stack names and the `RAG_INGEST_*` log terms |
| Code terms | `import` reads a source, `index` starts the Bedrock job, `excluded` is a document held back, `unreadable` is a document that cannot be read, `projectOrSpace` is a scope |
| IAM policy | `IndexSourceOwnershipInspection` grants `states:DescribeExecution` only on the executions of the 2 machines, for the acceptance Lambda |

The importer alarms cover errors, duration, held-back documents and stale projects. The execution, queue and freshness alarms take the construct prefix. The importer `Duration` alarm fires at 840 s. Architecture tests check these names, and the code keeps some older names and uses its own terms for the steps.

The owner accepts 1 deviation from "no new infrastructure": the IAM policy `IndexSourceOwnershipInspection`. It is a separate policy because the default policy of the Lambda would create a CloudFormation dependency cycle.

## Consequences

Each source has 1 lock and the system has no global lock. Bedrock enforces its own limit of 1 job. Because the importer writes a document and then its metadata file, no job may read a source while it imports. 1 hold lasts from import acquisition to the index commit or release, and a rejected request never takes a free or expired record from another owner.

An expired lock does not prove that a Bedrock job stopped, so recovery inspects Bedrock (rule 3) before it takes over. A busy Knowledge Base also refuses a 2nd job: a 2nd `StartIngestionJob` while a job runs answers `ConflictException` (HTTP 409). The same `clientToken` started a new job after the first completed, so the token is no reconciliation. An uncertain start is not repeated, and the next schedule inspects Bedrock.

A late or lost request costs 1 schedule, because SQS delivery within 30 minutes is not guaranteed and the next schedule imports again.

Some risks remain.

- The accepted takeover risk of rule 3 remains: an earlier Bedrock job can overlap later import writes.
- A failed sync can send no email in the 2 cases of rule 10. The freshness alarm is the backstop, after about 22 hours.
- A very large cleanup can reach the 25,000-event limit (rule 9). Saved progress survives, and the next schedule resumes it.
- The queue adds 2 alarms, `IndexSourceQueueAgeAlarm` and `IndexSourceDlqAlarm`. The queue and the DLQ add 2 resources to operate.

The evidence is this. The workflow passed all 12 dev mock acceptance checks. A lost start answer cannot be forced live, and the simulator covers it. Retrieval after updates and deletions against a real source needs a live check. The workflow is deployed to dev and live-checked there, and it is not deployed to production.

We revisit this decision if a source needs per-document indexing, if Bedrock allows parallel jobs per data source, or if the 25,000-event limit is reached in normal operation.
