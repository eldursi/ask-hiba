# Alarms

In order to respond to an alarm email, we find its id in the table below and do what the row says to check or do first. The link in the row leads to the steps and the detail for that alarm.

| Alarm | Meaning | First action |
|---|---|---|
| [`ConfluenceImportDurationAlarm`](#an-importer-call-runs-long) | A Confluence importer call ran 840 s or more of its 900 s timeout. | Act only if `ConfluenceImportErrorsAlarm` fires with it. |
| [`ConfluenceImportErrorsAlarm`](#an-importer-fails) | The Confluence importer Lambda failed, and the import fails. | Read the importer log and the "import failed" email. |
| [`ConfluenceImportHeldBackAlarm`](#a-document-is-held-back) | A Confluence document was held back, and retrieval drops it. | Read `RAG_INGEST_HELD_BACK` in the importer log; fix the document at the source. |
| [`ConfluenceImportStaleProjectAlarm`](#a-project-or-space-cannot-be-listed) | A Confluence space could not be listed, and it keeps its documents. | Read `RAG_INGEST_PROJECT_STALE` in the importer log. |
| [`CostControlBudgetWatcherErrorsAlarm`](#the-budget-watcher-fails) | The Budget watcher Lambda failed, so a budget breach does not set the Spend stop. | Read the Budget watcher's log. During a breach, set the Spend stop by hand. |
| [`CostControlBudgetWatcherUnrecognisedAlarm`](#the-budget-watcher-cannot-read-a-message) | The Budget watcher could not identify a message as a Budgets notification. | Read the log line. If it was a real breach, set the Spend stop by hand. |
| [`CostControlSpendStopSetAlarm`](#the-spend-stop-is-set) | The Budget watcher set the Spend stop, and every question gets 429. | Confirm the spend in the Billing console. |
| [`FeedbackNotifyDlqAlarm`](#a-thumbs-down-email-is-lost) | A thumbs-down email is lost. Users are not affected. | Read the Pipe error log. |
| [`GitLabImportDurationAlarm`](#an-importer-call-runs-long) | A GitLab importer call ran 840 s or more of its 900 s timeout. | Act only if `GitLabImportErrorsAlarm` fires with it. |
| [`GitLabImportErrorsAlarm`](#an-importer-fails) | The GitLab importer Lambda failed, and the import fails. | Read the importer log and the "import failed" email. |
| [`GitLabImportHeldBackAlarm`](#a-document-is-held-back) | A GitLab document was held back, and retrieval drops it. | Read `RAG_INGEST_HELD_BACK` in the importer log; fix the document at the source. |
| [`GitLabImportStaleProjectAlarm`](#a-project-or-space-cannot-be-listed) | A GitLab project could not be listed, and it keeps its documents. | Read `RAG_INGEST_PROJECT_STALE` in the importer log. |
| [`ImportSourceAbortedExecutionsAlarm`](#an-importsource-run-is-stopped) | Someone stopped an ImportSource run. | Confirm that the stop was intended. |
| [`ImportSourceScheduleDlqAlarm`](#the-schedule-cannot-start-importsource) | The schedule could not start ImportSource for a source. | Read the message in `ScheduleDlq`. |
| [`ImportSourceTimedOutExecutionsAlarm`](#an-importsource-run-times-out) | An ImportSource run hit its 12-hour timeout, and no email went out. | Read the last child executions in the run history. Do not redrive. |
| [`IndexSourceAbortedExecutionsAlarm`](#an-indexsource-run-is-stopped) | Someone stopped an IndexSource run. | Stop its ingestion job, or leave it. |
| [`IndexSourceDlqAlarm`](#an-index-request-reaches-the-dead-letter-queue) | An index request could not start IndexSource in 5 tries. | Read the message and the consumer log. |
| [`IndexSourceQueueAgeAlarm`](#an-index-request-waits-in-the-queue) | An index request has waited over 1 hour: the consumer is not running. | Read the consumer log and its event source mapping. |
| [`IndexSourceSourceFreshnessAlarmconfluence`](#a-source-has-no-recent-complete-sync) | Confluence has no verified last complete sync in about 22 hours. | Check the last ImportSource and IndexSource runs. |
| [`IndexSourceSourceFreshnessAlarmgitlab`](#a-source-has-no-recent-complete-sync) | GitLab has no verified last complete sync in about 22 hours. | Check the last ImportSource and IndexSource runs. |
| [`IndexSourceTimedOutExecutionsAlarm`](#an-indexsource-run-times-out) | An IndexSource run hit its 24-hour timeout. | Read the source lock section of the operations page. Do not redrive. |
| [`ObservabilityAuditDeliveryFailedAlarm`](#an-audit-record-cannot-be-written) | The query Lambda could not write an audit record. | Read the log line in the query Lambda's log group. |
| [`ObservabilityBedrockThrottlesAlarm`](#bedrock-throttles-model-calls) | Bedrock refused 5 or more model calls in 5 minutes for a rate limit. | Check `QueryApiApi5xxAlarm`. |
| [`ObservabilityCapReachedAlarm`](#the-daily-question-cap-is-spent) | The daily question cap is spent, and every user gets 429 until 00:00 UTC. | Find the senders in the audit log. |
| [`ObservabilityGroundingUnavailableAlarm`](#the-guardrail-grounding-check-fails) | The guardrail grounding check itself fails, and every answer fails with 502. | Read `errorDetail` in the audit record. |
| [`ObservabilityPermanentFailuresAlarm`](#every-question-fails-with-a-permanent-error) | Every question fails with a permanent error. | Read `errorDetail` in the audit record. |
| [`ObservabilityRefusalsAlarm`](#many-questions-are-refused) | The number of refused questions in the window reached the threshold. | Check the source freshness alarms and the last sync. |
| [`QueryApiApi5xxAlarm`](#the-api-returns-server-errors) | The API returned 5 or more server errors in 5 minutes. | Read the audit records with `status` 500 to 504. |
| [`QueryApiQueryFnDurationAlarm`](#answers-are-slow) | The slowest 5 % of questions took 20 s or more over 5 minutes. | Check `ObservabilityBedrockThrottlesAlarm`. |
| [`QueryApiQueryFnErrorsAlarm`](#the-query-lambda-fails) | The query Lambda failed 5 or more times in 5 minutes. | Read the query Lambda's log. |
| [`QueryApiQueryFnThrottlesAlarm`](#all-query-lambda-instances-are-busy) | All reserved query Lambda instances were busy. | Find the senders in the audit log. |
| [`S3VectorsKbKbIngestionFailureAlarm`](#the-ingestion-job-cannot-index-some-documents) | An ingestion job could not index 1 or more documents. | Read the failure reasons of the ingestion job. |

## Alarm names, periods and alert emails

In order to find an alarm in the AWS console, we search for the id that the alarm email shows. The table sorts the alarms alphabetically by id, and the number of alarms depends on which sources are configured. The console name is `<stack>-<logical id>-<suffix>`, and the table gives the logical id without its 8-character suffix. A `GitLabImport...` alarm belongs to the GitLab importer and a `ConfluenceImport...` alarm belongs to the Confluence importer.

Most alarms fire on the first event, which is a count of 1 or more in 5 minutes. The alarms on timed-out and stopped runs of the ImportSource and IndexSource step functions, which import and index a source, use a period of 6 hours, so their OK email arrives hours after the event. The alarms on the Budget watcher log lines use a period of 1 minute.

Every alarm goes to the shared `OpsAlerts` topic in `RagIngestionStack`, which sends the alert emails through SNS, the AWS Simple Notification Service. Production configuration requires `opsAlertEmail`, and AWS still requires the recipient to confirm the email subscription. Until then no alarm reaches anyone, and `./scripts/deploy-dev.sh --checks` shows a warning while the subscription is `PendingConfirmation`. A failed sync run sends its own email instead of an alarm, as [Sync failure emails](#sync-failure-emails) describes.

In order to find a component in the AWS console, we use the names below. The step functions have fixed names, and the other console names contain the CDK ids plus generated parts:

| Plain name | What the console shows |
|---|---|
| ImportSource step function | `RagIngestionStack-import-source` |
| IndexSource step function | `RagIngestionStack-index-source` |
| GitLab and Confluence importer Lambdas | `GitLabImportFn`, `ConfluenceImportFn` |
| FinaliseResult Lambda | `IndexSourceFinaliseFn` |

In the sync tables below, `AcquireImport` is the step that checks ownership of the source before an import (acceptance Lambda `IndexSourceAcceptFn`), `MarkDraining` is the step that marks the source lock draining, `SendIndexRequest` is the step that sends the index request to the queue, `RecordIndexJob` is the step that writes the job id on the source lock, and `FinaliseResult` is the final step of IndexSource.

The commands on this page assume the setup in [Before you run a command](operations.md#before-you-run-a-command).

The Owner's AWS role from the [hand-over](deploy/hand-over.md#create-the-owners-aws-role) reads data and holds no right to start a sync, set the Spend stop or delete objects. The repository does not say which role runs those actions, and it names no person who holds the night alarm. [VERIFY: the Owner decides both.]

## When no alarm fired

In order to handle a situation that does not start from an alarm, find it in the list below and do what the item says first:

- If spend must stop now, set the [Spend stop](operations.md#spend-stop).
- If a page must disappear now, follow the urgent removal in [Withdrawn content](operations.md#withdrawn-content).
- If a sync email arrived ("RAG sync: import failed" or "index failed"), find its `error` in [Sync failure emails](#sync-failure-emails).
- If a thumbs-down email arrived, read [Feedback emails](#feedback-emails).
- If a user reports an error title or status, find it in the [error overview](system/failure-modes.md#error-overview), then read the audit record as [Diagnose a user report](operations.md#diagnose-a-user-report) describes.

## Answering alarms

These alarms watch the question path, from API Gateway to the audit record.

### The daily question cap is spent

The org-wide daily question cap is spent: an audit record has `errorKind = cost/over-cap`, and every user gets HTTP 429 until 00:00 UTC. The alarm fires on the first request over the cap.

1. Search `/rag/audit-retrieval` for the senders by `sourceIp`.
2. Raise `dailyCap` only after a cost review, as [Daily question cap](operations.md#daily-question-cap) describes.

In order to stop anonymous traffic, we can switch the API from mode `none`, which has no authentication, to mode `secret-header`, in which the API accepts only requests that carry the shared secret.

### Every question fails with a permanent error

Every question fails with 502 `generation/permanent` or `retrieval/permanent`, for example because of a Legacy or revoked model or a missing vector index. The alarm fires on 1 such audit record in 5 minutes.

1. Read `errorDetail` in the audit record.
2. Fix `modelArn`, or redeploy both stacks so that `VECTOR_INDEX_ARN` names the index.

### The guardrail grounding check fails

The guardrail grounding check itself fails: an audit record has `errorKind = grounding/backend-unavailable`. The guardrail grounding check is the Bedrock guardrail that checks that each answer is grounded in its sources. The cause is a missing guardrail, a GROUNDING filter that did not run, or an `ApplyGuardrail` error. Every answer path then fails with 502, and no answer goes out unchecked.

1. Read `errorDetail` in the audit record.
2. Check the query Lambda env `GUARDRAIL_ID` and `GUARDRAIL_VERSION`.
3. Run `GetGuardrail` with that version. Expect status `READY`, tier `STANDARD`, and a `GROUNDING` filter with action `BLOCK`. The AWS CLI 2.36 omits the tier field, so read the tier with the SDK or the console.
4. Read the log group of the `GroundingGuardrail` custom resource (`QueryApiGroundingGuardrailLogs*`) and the last CloudFormation events of `RagRetrievalStack`.

### An audit record cannot be written

The query Lambda could not write an audit record, and it logged `audit-delivery-failed`. An answered question then got the audit error instead of the answer.

1. Read the log line in the query Lambda's log group.
2. Check that `/rag/audit-retrieval` exists.
3. If many lines come in a row, treat it as an outage.

The kinds of request behave differently when the audit write fails. An answered request is refused with 502 `audit/backend-unavailable`, so every delivered answer has a record. A request that the API entry rejects keeps its rejection, because that write is best effort. [Diagnose a user report](operations.md#diagnose-a-user-report) explains what a missing record means.

### Many questions are refused

The alarm fires when the number of refused questions in a window reaches a threshold, however many questions were answered. The settings `refusalAlarmCount` and `refusalAlarmMinutes` set the threshold and the window, and their defaults are in the [configuration reference](deploy/configuration-reference.md).

1. Check the source freshness alarms and the last sync.
2. Read `steps` in the refused audit records.
3. If a deploy came just before, [roll back](operations.md#roll-back).

A stale or broken index, a changed prompt or a changed guardrail can cause it. `steps` holds the refusal reason: `guardrail-intervened/input`, `no-evidence`, `non-answer-check` or `grounding:*`. `retrievedSources` holds only the retrieved keys, the scores and a `cited` flag. A single guardrail block fires no alarm, and [A refusal with the block text](operations.md#a-refusal-with-the-block-text) explains how to read one.

### Bedrock throttles model calls

Bedrock refused 5 or more model calls in 5 minutes for a rate limit. The alarm counts every model in the Region, including the calls of the other project in the account.

1. Check `QueryApiApi5xxAlarm`.
2. If users are affected, compare the load with the Bedrock quotas in Service Quotas.

### The API returns server errors

The API returned 5 or more server errors (HTTP 5xx) in 5 minutes, and users see failed answers.

1. Read the audit records with `status` 500 to 504 and their `errorKind`.
2. If a deploy came just before, [roll back](operations.md#roll-back).

No audit record means that the Lambda did not run or did not finish its start-up. A Lambda throttle (500) or a cold-start failure (502) writes none. In that case we read the query Lambda's log and check `QueryApiQueryFnThrottlesAlarm`.

### The query Lambda fails

The query Lambda failed 5 or more times in 5 minutes. The cause is a crash, a timeout or a start-up configuration error.

1. Read the query Lambda's log.
2. A start-up error names the missing setting. Fix it and redeploy `RagRetrievalStack`.
3. Otherwise, [roll back](operations.md#roll-back).

### All query Lambda instances are busy

All reserved query Lambda instances were busy. API Gateway then returns HTTP 500, so `QueryApiApi5xxAlarm` usually fires too.

1. Search `/rag/audit-retrieval` for the senders by `sourceIp`.
2. If it is real demand, report it, because more concurrency is a code change.

The stage burst does not stop a sudden parallel burst. The Backstage backend retries that 500 once and then returns 503. In order to stop one heavy sender, we can switch the API from mode `none`, which has no authentication, to mode `secret-header`, in which the API accepts only requests that carry the shared secret.

### Answers are slow

The slowest 5 % of questions took 20 s or more over 5 minutes, which is 80 % of the query Lambda timeout.

1. Check `ObservabilityBedrockThrottlesAlarm`.
2. Open an X-Ray trace of a slow request to see which call was slow.

## Cost alarms

These alarms watch the monthly budget and the Lambda that sets the Spend stop.

### The Spend stop is set

When the actual spend reaches 100 % of the monthly budget, AWS Budgets sends a notification that starts the Budget watcher Lambda, and the Budget watcher sets the Spend stop, an item in DynamoDB. From then on every question gets 429 `cost/spend-stop`. The alarm counts over a period of 1 minute. It fires only when the Budget watcher sets the item, and nothing fires when a person sets it.

1. Confirm the spend in the Billing console.
2. Reset the Spend stop only after a cost review, as [Spend stop](operations.md#spend-stop) describes.

### The Budget watcher fails

The Budget watcher Lambda failed. A budget breach then does not set the Spend stop.

1. Read the Budget watcher's log.
2. During a breach, set the [Spend stop](operations.md#spend-stop) by hand.
3. Report the error to the Developer.

### The Budget watcher cannot read a message

The Budget watcher could not identify a message as a Budgets notification and logged `RAG_BUDGET_WATCHER_UNRECOGNISED`. The Spend stop did not engage. The alarm counts over a period of 1 minute.

1. Read the log line.
2. If it was a real breach, set the [Spend stop](operations.md#spend-stop) by hand.
3. Report the new message shape to the Developer.

## Feedback alarm

This alarm watches the email that each thumbs-down sends.

### A thumbs-down email is lost

A thumbs-down email failed 3 times or was over 1 hour old, so the email is lost. Users are not affected, and the report stays in the `FeedbackTable` DynamoDB table that stores each report. A record that the Pipe cannot deliver goes to the dead-letter queue `FeedbackNotifyDlq`.

1. Read the message in `FeedbackNotifyDlq`. It holds the stream position, not the reason. [VERIFY: read from the code; no lost email has been observed]
2. Read the reason in the Pipe error log group (level `ERROR`). A permission error points to the Pipe role or the `OpsAlerts` topic policy.
3. Find the missed reports in `FeedbackTable`, which keeps them for 30 days: look for items with `verdict = down` by `timestamp`.

[Feedback emails](#feedback-emails) describes the email itself.

## Sync alarms

These alarms watch the ImportSource and IndexSource step functions, the importer Lambdas and the Knowledge Base ingestion job.

ImportSource runs the importer Lambda once for each project or space in a Map step, which is the state that runs the importer once per project or space. Each of those runs is a child execution. The source lock is the lock that lets only one sync of a source run at a time. When an importer call cannot continue safely, it returns `unsafe`, the result that tells ImportSource to stop the import. ImportSource then marks the source lock draining, which makes late importer calls stop, and waits 960 s before it releases the lock.

### An importer fails

The GitLab or Confluence importer Lambda failed with `LockLost`, `StateCorruptError`, `ScopeOwned`, `CorpusWriteRefused`, a start-up error or a timeout. The import fails.

1. Read the importer log and the "import failed" email.
2. Follow the row of its `error` in [Sync failure emails](#sync-failure-emails).

A Lambda error emails "RAG sync: import failed" and ends the run in `ImportFailed`. Each project or space keeps its own state file, and the next schedule resumes from it. A rejected token (HTTP 401) does not fire this alarm, because the listing fails without a Lambda error.

### An importer call runs long

A GitLab or Confluence importer call ran 840 s or more of its 900 s timeout: it ran past its stop point.

1. Act only if the errors alarm of the same importer fires with it, which means a timeout.
2. Then report the `RAG_INGEST_SCOPE_DONE` and `REPORT Duration` lines to the Developer.

An importer call stops when 120 s of its 900 s are left, so a call with more work runs about 780 s. The alarm fires at 840 s, and therefore it fires only when a single step overran the margin. The call times out when a single step of 25 documents takes longer than 120 s. The fix is a code change to the batch size or the time margin, not a setting.

### A project or space cannot be listed

A GitLab project or a Confluence space could not be listed, and it keeps its documents. When every project or space failed, most often because of a rejected token (HTTP 401), the import failed too.

1. Read `RAG_INGEST_PROJECT_STALE` in the importer log. It names the project or space and the reason.
2. For a 401, replace the token, as [Put a token into its secret](sources-and-tokens.md#put-a-token-into-its-secret) describes.
3. If the project or space was withdrawn on purpose, follow [Withdrawn content](operations.md#withdrawn-content).

A single unreadable project or space gives a partial import, and answers carry `index.partial: true`. When every project or space is unreadable, the run sends "RAG sync: import failed" with `ListingUnavailable` and releases the lock at once. A reason with HTTP 401, 403 or 404 can be an access revocation, so we ask the content owner the same day.

### A document is held back

A document was held back because it is not UTF-8 text, its metadata file is malformed or over the size cap, or it stayed unread in 3 runs. Retrieval drops it, and answers carry `index.partial: true`. The metric is `HeldBackDocuments-<source>`.

1. Read `RAG_INGEST_HELD_BACK` in the importer log.
2. Fix the document at the source.

A metadata file that is too large is held back before it reaches Bedrock, and the cause is usually a long URL or title. We shorten the title or the path, or we remove that document from the configured scope. The metadata budget and the byte limit at which the importer holds a document back are in [Stage 4: Index](system/importing-and-indexing.md#stage-4-index).

### The ingestion job cannot index some documents

A Knowledge Base ingestion job could not index 1 or more documents: `number_of_resources_failed` is above 0. The job can still end `COMPLETE`.

1. Find the latest ingestion job of the source and read its status and failure reasons. The Knowledge Base name `rag-s3v-kb` is fixed, and each data source name holds its source name (`gitlab` or `confluence`):

   ```bash
   KB_ID=$(aws bedrock-agent list-knowledge-bases \
     --query "knowledgeBaseSummaries[?name=='rag-s3v-kb'].knowledgeBaseId" --output text)
   DS_ID=$(aws bedrock-agent list-data-sources --knowledge-base-id "$KB_ID" \
     --query "dataSourceSummaries[?contains(name,'gitlab')].dataSourceId" --output text)
   JOB_ID=$(aws bedrock-agent list-ingestion-jobs --knowledge-base-id "$KB_ID" --data-source-id "$DS_ID" \
     --sort-by attribute=STARTED_AT,order=DESCENDING --max-results 1 --query "ingestionJobSummaries[0].ingestionJobId" --output text)
   aws bedrock-agent get-ingestion-job --knowledge-base-id "$KB_ID" --data-source-id "$DS_ID" \
     --ingestion-job-id "$JOB_ID" --query 'ingestionJob.[status,statistics,failureReasons]'
   ```

2. Read the reason for each failed document in the Knowledge Base log group, whose name starts with `RagIngestionStack-S3VectorsKbKbLogs`. Filter for events with `number_of_resources_failed` above 0 or for the failed document key. [VERIFY: the field that holds the per-document reason has not been read on a deployed log group.]
3. If a reason names `identifiers`, stop and report it with the document keys, because code would need to change ([When a deploy step fails](deploy/when-a-step-fails.md#after-the-deploy) holds the cause list).
4. Otherwise fix the document at the source, then [start ImportSource](operations.md#start-a-sync-by-hand).

### An ImportSource run times out

An ImportSource run hit its 12-hour timeout. No email went out, because a step function cannot catch its own timeout. Its source lock stays until its expiry plus 960 s. This alarm counts over a period of 6 hours.

1. Read the last child executions in the run history.
2. Do not redrive. The managed policy `SyncNoRedrive` denies redrive on both step functions, and the [hand-over](deploy/hand-over.md#create-the-owners-aws-role) attaches it to the roles that the Owner and the Deployer use. We start a new run instead.

The next schedule recovers the lock only after the expiry, which is 45,000 s from the run's start, plus the 960 s drain. Each project or space then resumes from its state file. [When the next import can run](system/failure-modes-document-path.md#when-the-next-import-can-run) gives the timing.

### An ImportSource run is stopped

Someone stopped an ImportSource run. Its source lock and the old last complete sync stay. This alarm counts over a period of 6 hours.

1. Confirm that the stop was intended.
2. Stop any child execution that still runs, as step 4 of [Stop the sync](operations.md#stop-the-sync) describes.

The lock recovers as for a timed-out run: after the expiry plus 960 s, and each project or space resumes from its state file.

### The schedule cannot start ImportSource

EventBridge Scheduler could not start ImportSource for a source, and the event is in the dead-letter queue `ScheduleDlq`.

1. Read the message in the queue. It holds the error, which is usually a permission or deploy problem.
2. Fix it, then [start ImportSource by hand](operations.md#start-a-sync-by-hand).

### An IndexSource run times out

An IndexSource run hit its 24-hour timeout. Its ingestion job can still be running, and its source lock stays until the next schedule reads Bedrock. This alarm counts over a period of 6 hours.

1. Read [Source lock and manual syncs](operations.md#source-lock-and-manual-syncs).
2. Do not redrive: redrive is denied.

### An IndexSource run is stopped

Someone stopped an IndexSource run. Its source lock and the old last complete sync stay, and its ingestion job can still be running. This alarm counts over a period of 6 hours.

1. Stop the ingestion job, or leave it: the next schedule skips the source while a job of that source is active.

### An index request reaches the dead-letter queue

An index request reached `IndexSourceDlq` because the consumer could not start IndexSource in 5 tries. The import still holds the source lock.

1. Read the message and the consumer log.
2. Fix the cause, then follow [Replay an index request](operations.md#replay-an-index-request).

### An index request waits in the queue

An index request has waited over 1 hour in `IndexSourceRequests`, so the consumer is not running. The import lock expires 45,000 s after the import started.

1. Read the consumer log and its event source mapping, and fix the fault. The waiting requests then run.

### A source has no recent complete sync

A source has no verified last complete sync in about 22 hours. The alarm exists once per source.

1. Check the last ImportSource and IndexSource runs in the Step Functions console, and any sync email.
2. If the runs end in `Skipped` again and again, read [Source lock and manual syncs](operations.md#source-lock-and-manual-syncs).

The alarm watches for silence, so it treats missing data as a breach. For this reason, each source freshness alarm is in `ALARM` on a fresh stack before the first completed sync, and that needs no action. The code derives the window of about 22 hours from the longest gap between scheduled runs (15 hours), a healthy run (4 hours) and a margin. Answers carry `index.stale: true` after the number of hours set in `indexWarnAfterHours`, so the alarm warns before answers go stale. The default is in the [configuration reference](deploy/configuration-reference.md). An OK email follows when the next sync completes.

To see how the alarm moves to ALARM and clears, open the diagram.

??? example "How a source freshness alarm moves to ALARM and clears"

    ```mermaid
    %%{init: {"flowchart": {"wrappingWidth": 200, "nodeSpacing": 30, "rankSpacing": 26}}}%%
    flowchart TD
      A(["Last good sync recorded the Last complete sync"]) --> B["About 22 h later: the source freshness alarm goes to ALARM"]
      F(["Fresh stack: no last complete sync yet"]) --> B
      B --> C["After the hours set in indexWarnAfterHours: every answer carries index.stale true"]
      C --> D(["First completed sync: the alarm clears and sends an OK email"])
    ```

## Sync failure emails

A failed run sends an email, and no alarm repeats it. The email holds the `source`, the `error` and the run, and the `error` field names the cause. The other source is never affected, and unless a row says otherwise, the next scheduled run retries by itself.

- An import that fails ends in `ImportFailed`, with the subject "RAG sync: import failed" and the state `NotifyFailure`.
- An index run that fails ends in the state `Failed` (error `IndexFailed`), with the subject "RAG sync: index failed" and the state `Notify`.

A failed sync sends no email in 2 cases, and this is an accepted risk:

- The `NotifyFailure` SNS publish itself fails after its retries.
- A very large cleanup reaches the 25,000-event history limit of Step Functions, as [Limits and trade-offs](system/importing-and-indexing.md#limits-and-trade-offs) describes.

The source freshness alarm still fires after about 22 hours. No failed-execution alarm exists, and the SNS and SQS steps have no `TimeoutSeconds` of their own.

### "RAG sync: import failed"

| `error` | Meaning | Source lock | What to check or do first |
|---|---|---|---|
| `ListingUnavailable` | No project or space could be listed, most often a rejected token (HTTP 401). The stale-project alarm of that source (`GitLabImportStaleProjectAlarm` or `ConfluenceImportStaleProjectAlarm`) fires with it. | Released at once | Read `RAG_INGEST_PROJECT_STALE` in the importer log. For 401, replace the token (see [Put a token into its secret](sources-and-tokens.md#put-a-token-into-its-secret)), then start ImportSource. |
| `StateCorruptError` | A state file does not parse, has an unknown shape, or names another scope. The importer call for that project or space returns `unsafe`. Every run fails the same way until it is fixed. A removed scope with a corrupt state file also stops the cleanup Lambda, which deletes documents of removed projects or spaces after an import, with this error. | Released after the 960 s drain | Find the project or space in the importer log. [Reset that scope](operations.md#reset-a-scope-or-a-source), then start ImportSource. |
| `LockLost` | An importer call or the cleanup found another owner, an expired lock, or the `draining` mark. The importer call for that project or space returns `unsafe`. | Released after the drain, if this run still owns it | Nothing when another run owns the source. Otherwise wait for the next schedule. |
| `ScopeOwned` | An importer call or the cleanup found a live owner mark of another call on the same project or space, or a state write was refused (another writer, or an answer that was lost). The importer call for that project or space returns `unsafe`. | Released after the drain | Nothing: the owner mark expires before the next schedule, and the next call reads the state file as it is. |
| `CorpusWriteRefused` | A conditional write or delete of a document object was refused, and the importer could not adopt the stored bytes (they differ from the new bytes). The importer call for that project or space returns `unsafe`. | Released after the drain | Find the key in the importer log. Check for a second writer on the corpus bucket (a manual upload, an older run). The next call reads the object again; reset the scope if it repeats. |
| `ImportRequestInvalid` | An importer call got a bad event: a source that is not this Lambda's, an owner that does not start with `import#`, or a project or space that is not in the bundled list. The importer call for that project or space returns `unsafe`. | Released after the drain | Read the importer log. A list change needs a redeploy; a call from outside ImportSource is not expected. |
| `CleanupUnsafe` | Cleanup found a removed project or space whose name overlaps a configured one (one is a `/`-prefix of the other). | Released after the drain | Report it to the Developer with the cleanup Lambda log. The cleanup Lambda has no alarm. |
| `CleanupDeferred` | Cleanup finished, but it skipped at least 1 removed scope because another call holds a live owner mark on it. Removed content can still sit in the corpus, so no index request is sent. | Released after the drain | Nothing: the next scheduled import cleans the scope after the owner mark expires. |
| `InvalidImportResult` | An importer call or the cleanup returned a result of an unknown shape. | Released (after the drain when an importer call returned it) | Report it to the Developer with the execution history. |
| A timeout, such as `Sandbox.Timedout`, or another Lambda error | An importer call, the cleanup or the Map failed. The errors alarm of that importer (`GitLabImportErrorsAlarm` or `ConfluenceImportErrorsAlarm`) fires for an importer error. | Released after the drain | Read the importer log, and see [An importer call runs long](#an-importer-call-runs-long). The next run resumes from the state files. |
| An error from `AcquireImport` | The ownership check failed before any import (acceptance Lambda `IndexSourceAcceptFn`). | Released at once, if it was taken | Read the acceptance Lambda log. |
| An SQS error | `SendIndexRequest` failed after 3 retries. If the message did arrive, an "index failed: `LockLost`" email follows. | Released at once | Check the queue and its permissions. |
| `error` ends with `(MarkDraining failed with <error name>: the source lock stays held until its expiry plus 960 s)`, after the original error | `MarkDraining` failed, so there is no wait and no release. | Kept until expiry plus 960 s | Nothing at once: the sync resumes after that time. Do not delete the lock (see below). |

Do not delete a kept lock while an importer call can still run. After a failed `MarkDraining`, the record has no `draining` mark, so a late importer call can still pass its owner check until the expiry.

`DocumentReadFailed` is not an email. An importer call returns it as a result when a listed document stayed unread (below 3 runs). The import is then incomplete, so the index request goes out with `importComplete: false` and the last complete sync does not move. A document that fails in 3 runs is held back instead (`RAG_INGEST_HELD_BACK`, reason `unread-3-runs`).

### "RAG sync: index failed"

| `error` | Meaning | Source lock | What to check or do first |
|---|---|---|---|
| `RequestRejected` | The index request does not have the 5 valid keys, or names an unknown source. Nothing was written. | Untouched | Fix the sender; replay with a valid request. |
| `LockLost` | Another owner holds the source, or the lock is free. A newer import, a 2nd run for the same import, or an import that released after a failed send. | Untouched | Nothing: the next import covers this content. |
| `startRejected` | Bedrock refused the start, and no job of this source is active. A throttling, conflict or quota refusal fails after 3 retries 300 s apart; a validation, access-denied or resource-not-found refusal fails at once. Any other start error is `uncertainStart` (below). | Released | Read the IndexSource execution history; fix the permission or data source, then start ImportSource. |
| `jobFailed` | The job ended `FAILED` or `STOPPED`. The last complete sync did not move. | Released | `aws bedrock-agent get-ingestion-job` for the failure reasons. |
| `documentsFailed` | The job ended `COMPLETE` with failed documents. The last complete sync did not move. | Released | `aws bedrock-agent get-ingestion-job` for the failure reasons; fix the document at the source. |
| `uncertainStart`, `unreadableStatus`, `activeJob` or `inspectionFailed` | The job outcome is unknown. | Kept for the next schedule | Nothing at once. The next schedule reads Bedrock once: an active job skips; no active job recovers the lock. |
| A DynamoDB error from `RecordIndexJob` | The job started, but its id was not written on the lock. | Kept | Nothing at once. The next schedule lists the active jobs of that source and recovers the lock when none runs. |
| A Lambda error from `FinaliseResult` | The final step failed after 3 retries. | Kept | Read the FinaliseResult Lambda log (`IndexSourceFinaliseFn`). The next schedule recovers the lock as above. |

A successful commit whose freshness metric failed is not an email. The log has `RAG_SYNC_METRIC_FAILED`, and the result has `metricPublished: false`. The data is correct, but the freshness alarm can fire falsely once.

## Feedback emails

In order to tell the team about a thumbs-down, the EventBridge Pipe `FeedbackNotify`, which reads the stream of `FeedbackTable`, publishes a message to the `OpsAlerts` topic, which emails the alert address. The email subject is always "AWS Notification Message", and a mail rule can match `"report": "thumbs-down"` in the body.

Only items with `verdict = down` pass the filter.

The body is JSON: `{"report": "thumbs-down", "traceId", "timestamp", "category", "comment"}`. A missing `category` or `comment` is `""`. The email never shows an IP address or the question, and Feedback stores no IP address.

A repeated thumbs-down on the same answer sends another email. There is no daily cap.

To read the full report, open `FeedbackTable` in the console and get the item `pk = <traceId>`. To read the question, search `/rag/audit-retrieval` for the `traceId`, as [Diagnose a user report](operations.md#diagnose-a-user-report) describes.

A record that fails 3 tries, or is older than 1 hour, goes to the queue `FeedbackNotifyDlq`, which keeps it for 14 days. The report itself stays in `FeedbackTable`, and `FeedbackNotifyDlqAlarm` fires on 1 message.

The Pipe writes errors to its own log group at level `ERROR`, without the record, so no comment text goes into logs.

To stop the emails, run `aws pipes stop-pipe --name <pipe name>`. To start them again, run `aws pipes start-pipe --name <pipe name>`. The name is in the CloudFormation resources of `RagRetrievalStack` (`FeedbackNotify`).

To see the flow, open the diagram, and to watch it step by step, open the animation.

??? example "A thumbs-down flows to the alarm inbox"

    <div role="region" aria-label="A thumbs-down flows to the alarm inbox. Scroll horizontally to read the diagram." tabindex="0" style="overflow-x: auto;">
      <a href="assets/slides/feedback-flow.png"><img src="assets/slides/feedback-flow.png" alt="A thumbs-down flows to the alarm inbox" style="width: 1200px; max-width: none;"></a>
    </div>

??? example "Steps of a thumbs-down email"

    ![A thumbs-down goes from the feedback table through the Pipe to the alarm inbox](assets/slides/feedback-flow.gif)

## Where it lives

| What | Where |
|---|---|
| The test that fails when a pinned alarm has no row in the table | `tests/architecture/alarm-names.architecture.test.ts` |
| Freshness alarm settings | `treatMissingData: BREACHING` in `infra/constructs/index-machine.ts`; `FRESHNESS_ALARM_WINDOW_HOURS` and `HEALTHY_RUN_HOURS` in `infra/constructs/sync-timing.ts`; `indexWarnAfterHours` in `contracts/query-settings.ts`; the OK action is set by `opsAlarm` |
| Importer stop point and batch size | `TIME_MARGIN_MS` and `BATCH_SIZE` in `contracts/runtime-constants.ts`; [D-266](decision-log.md#d-266) |
| Metadata size limits | `AGENTS.md`, "Cannot change in place"; `ingestion/core/metadata-size-budget.test.ts` tests the margin |
| Why a failed sync sends one email | [ADR-0022](adr/0022-each-source-import-ends-with-a-queued-index-request.md) |
| Why a failed sync can send no email | [D-287](decision-log.md#d-287) |
| API modes `none` and `secret-header` | [ADR-0020](adr/0020-the-api-is-public-unless-a-shared-secret-header-protects-it.md) |
| Why a thumbs-down sends an email to the alarm inbox | [D-270](decision-log.md#d-270) |
| Why a change to the list of projects or spaces needs a redeploy | [D-121](decision-log.md#d-121) |
| What each failure returns, and the probes | [Failure modes](system/failure-modes.md) |
| The procedures this page links to | [Operations](operations.md) |
