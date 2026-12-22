# Alarms

In order to respond to an alarm email, find its id in the table below and do what the row says to check or do first. Each link leads to the detailed steps for that alarm. [Failure modes](system/failure-modes.md) lists what each failure returns with probes, and [Operations](operations.md) holds the underlying operational procedures. The reasons for the design are in [ADR-0022](adr/0022-each-source-import-ends-with-a-queued-index-request.md) (one email for a failed sync) and [ADR-0020](adr/0020-the-api-is-public-unless-a-shared-secret-header-protects-it.md) (the 2 API modes).

| Alarm | Meaning | What to check or do first |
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
| [`ObservabilityGroundingUnavailableAlarm`](#the-grounding-check-fails) | The Grounding check itself fails, and every answer fails with 502. | Read `errorDetail` in the audit record. |
| [`ObservabilityPermanentFailuresAlarm`](#every-question-fails-with-a-permanent-error) | Every question fails with a permanent error. | Read `errorDetail` in the audit record. |
| [`ObservabilityRefusalsAlarm`](#many-questions-are-refused) | The number of refused questions in the window reached the threshold. | Check the source freshness alarms and the last sync. |
| [`QueryApiApi5xxAlarm`](#the-api-returns-server-errors) | The API returned 5 or more server errors in 5 minutes. | Read the audit records with `status` 500 to 504. |
| [`QueryApiQueryFnDurationAlarm`](#answers-are-slow) | The slowest 5 % of questions took 20 s or more over 5 minutes. | Check `ObservabilityBedrockThrottlesAlarm`. |
| [`QueryApiQueryFnErrorsAlarm`](#the-query-lambda-fails) | The query Lambda failed 5 or more times in 5 minutes. | Read the query Lambda's log. |
| [`QueryApiQueryFnThrottlesAlarm`](#all-query-lambda-instances-are-busy) | All reserved query Lambda instances were busy. | Find the senders in the audit log. |
| [`S3VectorsKbKbIngestionFailureAlarm`](#the-ingestion-job-cannot-index-some-documents) | An ingestion job could not index 1 or more documents. | Read the failure reasons of the ingestion job. |

## Alarm names, periods and alert emails

In order to find an alarm in the AWS console, we search for the id that the alarm email shows. The table sorts the alarms alphabetically by id, and the number of alarms depends on which sources are configured. The console name is `<stack>-<logical id>-<suffix>`, and the table gives the logical id without its 8-character suffix. A `GitLabImport...` alarm belongs to the GitLab importer and a `ConfluenceImport...` alarm belongs to the Confluence importer.

Most alarms fire on the first event, which is a count of 1 or more in 5 minutes. The alarms on timed-out and stopped runs of ImportSource and IndexSource use a period of 6 hours, so their OK email arrives hours after the event. The alarms on the Budget watcher log lines use a period of 1 minute.

Every alarm goes to the shared `OpsAlerts` topic in `RagIngestionStack`, which sends alert emails through SNS. Production configuration requires `opsAlertEmail`, and AWS still requires the recipient to confirm the email subscription. Until then no alarm reaches anyone, as [O1](system/failure-modes.md#o1-the-ops-email-subscription-is-not-confirmed) describes. A failed Run sends its own email instead of an alarm, as [Sync failure emails](#sync-failure-emails) describes.

The names below are the production names. In a dev branch copy, every fixed name carries the suffix of the branch after its base name (`RagIngestionStack-<suffix>-import-source`, `/rag/audit-retrieval-<suffix>`); [One copy per branch](deploy-dev-from-a-laptop.md#one-copy-per-branch) sets the variables `$INGESTION_STACK`, `$RETRIEVAL_STACK` and `$AUDIT_LOG_GROUP` for it, and the commands of the [operations procedures](operations.md#before-you-run-a-command) use them.

In order to find a component in the AWS console, we use the names below. The step functions have fixed names, and the other console names contain the CDK ids plus generated parts:

| Plain name | What the console shows |
|---|---|
| ImportSource step function | `RagIngestionStack-import-source` |
| IndexSource step function | `RagIngestionStack-index-source` |
| GitLab and Confluence importer Lambdas | `GitLabImportFn`, `ConfluenceImportFn` |
| FinaliseResult Lambda | `IndexSourceFinaliseFn` |

In the sync tables below, `AcquireSourceLock` is the step that checks ownership of the source before an import (acceptance Lambda `IndexSourceAcceptFn`), `MarkLockDraining` is the step that marks the source lock draining, `SendIndexRequest` is the step that sends the index request to the queue, `SaveJobIdOnLock` is the step that writes the job id on the source lock, and `FinaliseResult` is the final step of IndexSource.

The commands on this page assume the setup in [Before you run a command](operations.md#before-you-run-a-command).

The read-only Owner AWS role from [3. Verify and go live](deploy/hand-over.md#create-the-owners-aws-role) reads data and holds no right to start a sync, set the Spend stop or delete objects. The repository does not say which role runs those actions, and it names no person who holds the night alarm.

## When no alarm fired

In order to handle a situation that does not start from an alarm, find it in the list below and do what the item says first:

- If spend must stop now, set the [Spend stop](operations.md#spend-stop).
- If a page must disappear now, follow the urgent removal in [Withdrawn content](operations.md#withdrawn-content).
- If a sync email arrived ("RAG sync: import failed" or "index failed"), find its `error` in [Sync failure emails](#sync-failure-emails).
- If a thumbs-down email arrived, read [Feedback emails](#feedback-emails).
- If the Backstage backend log shows "rag upstream call failed", read [The Backstage backend cannot get an answer from the API](#the-backstage-backend-cannot-get-an-answer-from-the-api).
- If a user reports an error title or status, find it in the [error overview](system/failure-modes.md#error-overview), then read the audit record as [Diagnose a user report](operations.md#diagnose-a-user-report) describes.

## Answering alarms

These alarms watch the question path, from API Gateway to the audit record.

### The daily question cap is spent

The org-wide daily question cap is spent: an audit record has `errorKind = cost/over-cap`, and every user gets HTTP 429 until 00:00 UTC. The alarm fires on 1 such record in 5 minutes.

1. Search `/rag/audit-retrieval` for the senders by `sourceIp`, using the query in [Audit record queries](operations.md#audit-record-queries).
2. Raise `dailyCap` only after a cost review, as [Daily question cap](operations.md#daily-question-cap) describes.

In order to stop anonymous traffic, we can switch the API to mode `secret-header`, as [API protection modes](system/answering.md#api-protection-modes) describes. The alarm returns to `OK` after 1 quiet 5-minute period with no `cost/over-cap` record (after 00:00 UTC, or after a higher `dailyCap` is deployed), and a test `/query` returns HTTP 200.

### Every question fails with a permanent error

Every question fails with 502 `generation/permanent` or `retrieval/permanent`, for example because of a Legacy or revoked model or a missing vector index. The alarm fires on 1 such audit record in 5 minutes.

1. Read `errorDetail` in the audit record ([Audit record queries](operations.md#audit-record-queries)).
2. Fix `modelArn`, or redeploy both stacks so that `VECTOR_INDEX_ARN` names the index.

After the fix, a test `/query` (or `pnpm run quick-check` in mode `none`) returns HTTP 200 with citations, no new `generation/permanent` or `retrieval/permanent` records appear in `/rag/audit-retrieval`, and the alarm returns to `OK` after 1 quiet 5-minute period.

### The Grounding check fails

The [Grounding](glossary.md#answers-and-refusals) check itself fails (`errorKind = grounding/backend-unavailable`), because the grounding guardrail is missing, the `GROUNDING` filter did not run, or `ApplyGuardrail` returned an error. Every answer path then fails with 502, and no answer goes out unchecked.

1. Read `errorDetail` in the audit record ([Audit record queries](operations.md#audit-record-queries)).
2. Check the query Lambda env `GUARDRAIL_ID` and `GUARDRAIL_VERSION`.
3. Run `GetGuardrail` with that version. Expect status `READY`, tier `STANDARD`, and a `GROUNDING` filter with action `BLOCK`. The AWS CLI 2.36 omits the tier field, so read the tier with the SDK or the console.
4. Read the log group of the `GroundingGuardrail` custom resource (`QueryApiGroundingGuardrailLogs*`) and the last CloudFormation events of `RagRetrievalStack`.

After the fix, `GetGuardrail` shows `READY` with tier `STANDARD` and `GROUNDING` `BLOCK`, a test `/query` returns HTTP 200 with no new `grounding/backend-unavailable` record, and the alarm returns to `OK` after 1 quiet 5-minute period (live incident recovery is unverified).

### An audit record cannot be written

The query Lambda could not write an audit record, and it logged `audit-delivery-failed`. An answered question then got 502 `audit/backend-unavailable` instead of the answer, so every delivered answer still has a record ([Diagnose a user report](operations.md#diagnose-a-user-report)).

1. Read the log line in the query Lambda's log group.
2. Check that `/rag/audit-retrieval` exists.
3. If many lines come in a row, treat it as an outage.

After the fix, `/rag/audit-retrieval` exists and receives a new record for a test `/query` (HTTP 200, not 502), no new `audit-delivery-failed` lines appear in the query Lambda log, and the alarm returns to `OK` after 1 quiet 5-minute period (live incident recovery is unverified).

### Many questions are refused

The alarm fires when the number of refused questions in `refusalAlarmMinutes` (default 15 minutes) reaches `refusalAlarmCount` (default 3), however many questions were answered. The defaults live in the [configuration reference](deploy/configuration-reference.md).

1. Check the source freshness alarms and the last sync.
2. Read `steps` in the refused audit records ([Audit record queries](operations.md#audit-record-queries)).
3. If a deploy came just before, [roll back](operations.md#roll-back).

A stale or broken index, a changed prompt or a changed guardrail can cause it. `steps` holds the refusal reason (`guardrail-intervened/input`, `no-evidence`, `non-answer-check` or `grounding:*`), and `retrievedSources` holds the retrieved keys, scores and a `cited` flag. A single guardrail block fires no alarm ([A refusal with the block text](operations.md#a-refusal-with-the-block-text)). After the fix, a known-answerable question returns `"refused":false` with citations, refused questions stay below `refusalAlarmCount` for 1 full `refusalAlarmMinutes` window, and the alarm returns to `OK`.

### Bedrock throttles model calls

Bedrock refused 5 or more model calls in 5 minutes for a rate limit. The alarm counts every model in the Region, including the calls of other workloads in the account.

1. Check `QueryApiApi5xxAlarm`.
2. If users are affected, compare the load with the Bedrock quotas in Service Quotas.

Confirm recovery by checking that `AWS/Bedrock` `InvocationThrottles` drops below 5 in a 5-minute window, `QueryApiApi5xxAlarm` is `OK`, and this alarm returns to `OK` (live incident recovery is unverified).

### The API returns server errors

The API returned 5 or more server errors (HTTP 5xx) in 5 minutes, and users see failed answers.

1. Read the audit records with `status` 500 to 504 and their `errorKind` ([Audit record queries](operations.md#audit-record-queries)).
2. If no audit record exists, the Lambda did not run or failed start-up (throttle 500 or cold-start failure 502): read the query Lambda's log and check `QueryApiQueryFnThrottlesAlarm`.
3. If a deploy came just before, [roll back](operations.md#roll-back).

After the fix, a test `/query` returns HTTP 200, no new `status` 500 to 504 records appear in `/rag/audit-retrieval`, and the alarm returns to `OK` after 1 quiet 5-minute period with fewer than 5 errors.

### The query Lambda fails

The query Lambda failed 5 or more times in 5 minutes. The cause is a crash, a timeout or a start-up configuration error.

1. Read the query Lambda's log.
2. A start-up error names the missing setting. Fix it and redeploy `RagRetrievalStack`.
3. Otherwise, [roll back](operations.md#roll-back).

After the fix, query Lambda logs show clean invocations with no crash, timeout or start-up errors, a test `/query` returns HTTP 200, and the alarm returns to `OK` after 1 quiet 5-minute period with fewer than 5 errors.

### All query Lambda instances are busy

All reserved query Lambda instances were busy. API Gateway then returns HTTP 500, so `QueryApiApi5xxAlarm` usually fires too.

1. Search `/rag/audit-retrieval` for the senders by `sourceIp` ([Audit record queries](operations.md#audit-record-queries)).
2. If it is real demand, report it, because more concurrency is a code change.

The stage burst does not stop a sudden parallel burst; the Backstage backend retries that 500 once and then returns 503. To stop one heavy sender, switch the API to mode `secret-header` ([API protection modes](system/answering.md#api-protection-modes)). Confirm recovery by checking that Lambda `Throttles` stays at 0 for 1 full 5-minute period and both `QueryApiApi5xxAlarm` and this alarm return to `OK`.

### Answers are slow

The slowest 5 % of questions took 20 s or more over 5 minutes, which is 80 % of the query Lambda timeout.

1. Check `ObservabilityBedrockThrottlesAlarm`.
2. Open an X-Ray trace of a slow request to see which call was slow.

Confirm recovery by checking that query Lambda `p95` duration drops below 20,000 ms for a 5-minute period and the alarm returns to `OK` (live incident recovery is unverified).

### The Backstage backend cannot get an answer from the API

No alarm covers this failure. The Backstage backend writes the warning "rag upstream call failed" to its own log, not to CloudWatch, when a call to the API ends without a JSON response. The user sees "Backstage could not reach HIBA" (502) or "HIBA did not answer in time" (504).

1. Read `failure` in the log line and follow its row below. `route` says whether a question (`/query`) or a feedback report (`/feedback`) failed.
2. Look in `/rag/audit-retrieval` for a record of the question at the same time ([Audit record queries](operations.md#audit-record-queries)). If there is one, the question reached the query Lambda, and only the response was lost.

| `failure` | Meaning | What to check |
|---|---|---|
| `unreachable` | The call failed before the full response arrived. | `code`, when the line has one, names the network error: `ENOTFOUND` means that the host name does not resolve, and `ECONNREFUSED` means that the host refused the connection. Compare `rag.apiBaseUrl` with the `QueryApiEndpoint` output, then check the network path from the Backstage backend. |
| `timeout` | The API did not answer within `rag.timeoutMs` (default 35 seconds). | The chat itself stops waiting after 35 seconds, so this value normally appears only when `rag.timeoutMs` is set lower. Check that setting, then follow [Answers are slow](#answers-are-slow). |
| `invalid-body` | Something answered, but the body is not JSON, for example an HTML page from a proxy. | Check that `rag.apiBaseUrl` is the API address, and whether a proxy answers in its place. |

The line holds a hash of the user and never the question or the shared secret. When the API itself returns an error as JSON, the backend does not write this line: it writes "rag request forwarded" with the `status`. A user who closes the chat or stops a question does not cause this line either.

After the fix, a question asked in Backstage gets an answer, and the log shows "rag request forwarded" with `status` 200 and no new "rag upstream call failed" lines.

## Cost alarms

These alarms watch the monthly budget and the Lambda that sets the Spend stop.

### The Spend stop is set

The Budget watcher sets the Spend stop at 100 % of the monthly budget ([Cost](system/cost.md#daily-question-cap-spend-stop-and-monthly-budget)), and every question then gets 429 `cost/spend-stop`. The alarm counts over a 1-minute period and fires only when the Budget watcher sets the item, not when a person sets it.

1. Confirm the spend in the Billing console.
2. Reset the Spend stop only after a cost review, as [Spend stop](operations.md#spend-stop) describes.

The alarm itself returns to `OK` after 1 quiet 1-minute period even while the Spend stop stays engaged. To confirm answering has resumed after a manual reset, run the `get-item --consistent-read` check in [Spend stop](operations.md#spend-stop) (expect `null`, or `None` with text output) and confirm a `/query` returns HTTP 200 instead of 429 `cost/spend-stop` (the automatic Budget watcher path has not run live).

### The Budget watcher fails

The Budget watcher Lambda failed, so a budget breach does not set the Spend stop.

1. Read the Budget watcher's log.
2. During a breach, set the [Spend stop](operations.md#spend-stop) by hand.
3. Report the error to the Developer.

The alarm returns to `OK` after 1 quiet 5-minute period; during a real breach, confirm the manual Spend stop reads back `true` with `get-item --consistent-read` (live incident recovery is unverified).

### The Budget watcher cannot read a message

The Budget watcher could not identify a message as a Budgets notification and logged `RAG_BUDGET_WATCHER_UNRECOGNISED`. The Spend stop did not engage. The alarm counts over a 1-minute period.

1. Read the log line.
2. If it was a real breach, set the [Spend stop](operations.md#spend-stop) by hand.
3. Report the new message shape to the Developer.

The alarm returns to `OK` after 1 quiet 1-minute period; during a real breach, confirm the manual Spend stop reads back `true` with `get-item --consistent-read` (live incident recovery is unverified).

## Feedback alarm

This alarm watches the email that each thumbs-down sends.

### A thumbs-down email is lost

A thumbs-down email failed 3 times or was over 1 hour old, so the email is lost. Users are not affected, and the report stays in `FeedbackTable`. Undelivered records go to `FeedbackNotifyDlq`, which keeps them for 14 days.

1. Read the message in `FeedbackNotifyDlq`. It holds the stream position, not the reason, as we read from the code; we have not yet seen a lost email.
2. Read the reason in the Pipe error log group (level `ERROR`). A permission error points to the Pipe role or the `OpsAlerts` topic policy.
3. Find the missed reports in `FeedbackTable` (retained 30 days): look for items with `verdict = down` by `timestamp`.

[Feedback emails](#feedback-emails) describes the email itself. After fixing the Pipe fault and deleting handled messages from `FeedbackNotifyDlq`, confirm `ApproximateNumberOfMessages` is `0`, the alarm returns to `OK` after 1 quiet 5-minute period, and a test thumbs-down sends 1 email (live DLQ recovery is unverified).

## Sync alarms

These alarms watch the ImportSource and IndexSource step functions, the importer Lambdas and the Knowledge Base ingestion job.

ImportSource runs the importer Lambda once for each project or space in a scope run. When an importer call returns `unsafe`, ImportSource marks the source lock as draining and releases it after a wait. To see how each run ends, read [How a source run ends](system/failure-modes-document-path.md#how-a-source-run-ends).

### An importer fails

The GitLab or Confluence importer Lambda failed with `LockLost`, `StateCorruptError`, `ScopeOwned`, `AccessDenied`, `NoSuchBucket`, `CorpusWriteRefused`, a start-up error or a timeout. The import fails.

1. Read the importer log and the "import failed" email.
2. Follow the row of its `error` in [Sync failure emails](#sync-failure-emails).

The alarm returns to `OK` after 1 quiet 5-minute period. Confirm the underlying fix by starting a sync ([Start a sync by hand](operations.md#start-a-sync-by-hand)): `ImportSource` and `IndexSource` both end `SUCCEEDED` with `"outcome":{"status":"indexed"` and no new failure email.

??? note "What does and does not fire this alarm"

    A Lambda error emails "RAG sync: import failed" and ends the run in `ImportFailed`. Each project or space keeps its own state file, and the next schedule resumes from it. A rejected token (HTTP 401) does not fire this alarm, because the listing fails without a Lambda error.

### An importer call runs long

A GitLab or Confluence importer call ran 840 s or more of its 900 s timeout, overrunning its stop margin ([Resume rules of an importer call](system/sync-reference.md#resume-rules-of-an-importer-call)).

1. Act only if the errors alarm of the same importer fires with it, which means a timeout.
2. Then report the `RAG_INGEST_SCOPE_DONE` and `REPORT Duration` lines to the Developer (the fix is a code change to the batch size or time margin, not a setting).

The alarm returns to `OK` after 1 quiet 5-minute period once no invocation reaches 840 s. Confirm the fix on the next run by checking `REPORT Duration` stays under 840 s and the errors alarm stays `OK` (never observed live).

### A project or space cannot be listed

A GitLab project or a Confluence space could not be listed, and it keeps its documents. When every project or space failed, most often because of a rejected token (HTTP 401), the import failed too.

1. Read `RAG_INGEST_PROJECT_STALE` in the importer log. It names the project or space and the reason.
2. For a 401, replace the token, as [Put a token into its secret](sources-and-tokens.md#put-a-token-into-its-secret) describes.
3. If the project or space was withdrawn on purpose, follow [Withdrawn content](operations.md#withdrawn-content).
4. If the reason reads "the source asked to wait N s, more than the limit of 3600 s", the source was busy and asked for a pause of more than 1 hour. Do nothing: the project or space keeps its documents, and the next scheduled import tries it again. If the line comes back on 3 imports in a row, ask the owner of the GitLab or Confluence site whether a rate limit or an outage is active, and check the requests a minute setting of the source.

The alarm returns to `OK` after 1 quiet 5-minute period. Confirm the fix by starting a sync: the project or space's last `RAG_INGEST_SCOPE_DONE` line shows `"status":"complete"`, with no new `RAG_INGEST_PROJECT_STALE` line. The line shows `"partial":false` only when no document of that project or space is held back, so a held-back document makes it `true` for an unrelated reason.

??? note "Partial imports and access revocations"

    A single unreadable project or space gives a partial import, and answers carry `index.partial: true`. When every project or space is unreadable, the run sends "RAG sync: import failed" with `ListingUnavailable` and releases the lock at once. A reason with HTTP 401, 403 or 404 can be an access revocation, so ask the Content owner the same day.

### A source asked for a wait of more than 1 hour while it was read

The importer log has 1 `RAG_INGEST_WAIT_TOO_LONG` line with the source, the project or space and `retryAfterSeconds`. No alarm and no email go out. That project or space ends the call with `failed` and `DocumentReadFailed`, the import is incomplete, and the last complete sync does not move. The documents already read stay written, and the document that was waiting is not counted as a failed read.

1. Do nothing at once. The next scheduled import resumes at the saved list of documents.
2. If the line comes back on 3 imports in a row, ask the owner of the GitLab or Confluence site whether a rate limit or an outage is active, and check the requests a minute setting of the source.
3. If the last complete sync gets older than `indexWarnAfterHours`, the stale warning shows. It clears after the next import completes.

### A document is held back

A document was held back because it is not UTF-8 text, its metadata file is malformed or over the size cap, or it stayed unread in 3 runs. Retrieval drops it, and answers carry `index.partial: true`. The metric is `HeldBackDocuments-<source>`.

1. Read `RAG_INGEST_HELD_BACK` in the importer log.
2. Fix the document at the source.

The alarm returns to `OK` after 1 quiet 5-minute period. Confirm the fix after the next sync by checking no new `RAG_INGEST_HELD_BACK` line appears for that document and `RAG_INGEST_SCOPE_DONE` shows `"partial":false` (that holds only when no other document of the project or space is held back).

??? note "Metadata size limit cause"

    A metadata file that is too large is held back before it reaches Bedrock, usually because of a long URL or title. Shorten the title or path, or remove that document from the configured scope. The metadata budget and byte limit live in [Stage 4: Index](system/sync-reference.md#stage-4-index).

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

2. Read the reason for each failed document in the Knowledge Base log group, whose name starts with `RagIngestionStack-S3VectorsKbKbLogs`. Filter for events with `number_of_resources_failed` above 0 or for the failed document key. We have not yet read this log group on a deployed system, so we do not know which field holds the reason for each document.
3. If a reason names `identifiers`, stop and report it with the document keys, because code would need to change ([When a deploy step fails](deploy/when-a-step-fails.md#after-the-deploy) holds the cause list).
4. Otherwise fix the document at the source, then [start ImportSource](operations.md#start-a-sync-by-hand).

The alarm returns to `OK` after 1 quiet 5-minute period. Confirm the fix on the next sync by checking `get-ingestion-job` returns status `COMPLETE` with `numberOfDocumentsFailed` equal to `0` and `IndexSource` ends `SUCCEEDED` with `"status":"indexed"`.

### An ImportSource run times out

An ImportSource run hit its 12-hour timeout. No email went out, because a step function cannot catch its own timeout. Its source lock stays until its expiry plus 960 s. This alarm counts over a period of 6 hours.

1. Read the last child executions in the run history.
2. Do not redrive (`SyncNoRedrive` denies redrive; start a new run instead). To see why redrive breaks the fixed lock expiry, read [Limits and trade-offs](system/sync-reference.md#limits-and-trade-offs).

The next schedule recovers the lock after its expiry plus the 960 s drain ([When the next import can run](system/failure-modes-document-path.md#when-the-next-import-can-run)), and each project or space resumes from its state file. The alarm returns to `OK` after 1 quiet 6-hour period; confirm recovery once the next ImportSource run acquires the lock (`"acquired":true`) and IndexSource ends `"status":"indexed"` (timeout recovery is unverified live).

### An ImportSource run is stopped

Someone stopped an ImportSource run. Its source lock and the old last complete sync stay. This alarm counts over a period of 6 hours.

1. Confirm that the stop was intended.
2. Stop any child execution that still runs, as step 4 of [Stop the sync](operations.md#stop-the-sync) describes.

The lock recovers after the expiry plus 960 s, and each project or space resumes from its state file. Confirm `list-executions --status-filter RUNNING` for Map runs prints nothing; the alarm returns to `OK` after 1 quiet 6-hour period, and the next run after expiry plus 960 s acquires the lock and completes.

### The schedule cannot start ImportSource

EventBridge Scheduler could not start ImportSource for a source, and the event is in the dead-letter queue `ScheduleDlq`.

1. Read the message in the queue. It holds the error, which is usually a permission or deploy problem.
2. Fix it, delete the handled message from `ScheduleDlq`, then [start ImportSource by hand](operations.md#start-a-sync-by-hand).

Confirm `ApproximateNumberOfMessages` on `ScheduleDlq` is `0`, the alarm returns to `OK` after 1 quiet 5-minute period, and the manual (or next scheduled) ImportSource run ends `SUCCEEDED` (live schedule DLQ recovery is unverified).

### An IndexSource run times out

An IndexSource run hit its 24-hour timeout. Its ingestion job can still be running, and its source lock stays until the next schedule reads Bedrock. This alarm counts over a period of 6 hours.

1. Read [Source lock and manual syncs](operations.md#source-lock-and-manual-syncs).
2. Do not redrive: redrive is denied.

The alarm returns to `OK` after 1 quiet 6-hour period; confirm recovery once no Bedrock ingestion job is active and the next ImportSource run acquires the lock and IndexSource ends `"status":"indexed"` (timeout recovery is unverified live).

### An IndexSource run is stopped

Someone stopped an IndexSource run. Its source lock and the old last complete sync stay, and its ingestion job can still be running. This alarm counts over a period of 6 hours.

1. Stop the ingestion job, or leave it: the next schedule skips the source while a job of that source is active.

Confirm with `aws bedrock-agent get-ingestion-job` that the ingestion job has ended: `STOPPED`, `COMPLETE` or `FAILED`; the alarm returns to `OK` after 1 quiet 6-hour period, and the next ImportSource run recovers the lock and completes.

### An index request reaches the dead-letter queue

An index request reached `IndexSourceDlq` because the consumer could not start IndexSource in 5 tries. The import still holds the source lock.

1. Read the message and the consumer log.
2. Fix the cause, then follow [Replay an index request](operations.md#replay-an-index-request).

After replaying (IndexSource ends `SUCCEEDED` with `"outcome":{"status":"indexed"`) and deleting the message from `IndexSourceDlq`, confirm `ApproximateNumberOfMessages` is `0` and the alarm returns to `OK` after 1 quiet 5-minute period (live DLQ replay is unverified).

### An index request waits in the queue

An index request has waited over 1 hour in `IndexSourceRequests`, so the consumer is not running. The import lock expires 45,000 s after the import started.

1. Read the consumer log and its event source mapping, and fix the fault. The waiting requests then run.

Confirm `ApproximateAgeOfOldestMessage` drops below 3,600 s as the queue drains, IndexSource runs start, and the alarm returns to `OK` after 1 quiet 5-minute period (live recovery is unverified).

### A source has no recent complete sync

A source has no verified last complete sync in about 22 hours (11 consecutive 2-hour periods without `LastCompleteSyncUpdated`). The alarm exists once per source.

1. Check the last ImportSource and IndexSource runs in the Step Functions console, and any sync email.
2. If the runs end in `Skipped` again and again, read [Source lock and manual syncs](operations.md#source-lock-and-manual-syncs).

The alarm watches for silence, so it treats missing data as a breach and stays in `ALARM` on a fresh stack until the first completed sync. Answers carry `index.stale: true` after `indexWarnAfterHours` ([configuration reference](deploy/configuration-reference.md)), so the alarm warns before answers go stale. Confirm recovery by checking that `IndexSource` ends `SUCCEEDED` with `"outcome":{"status":"indexed","freshnessUpdated":true,"metricPublished":true}`, `source#<source>` shows a new `indexedAt`, and the alarm returns to `OK` and sends an OK email once CloudWatch evaluates that 2-hour period (exact clear latency is unverified).

??? note "How the 22-hour window is derived"

    The code derives the window of about 22 hours from the longest gap between scheduled runs (15 hours), a healthy run (4 hours) and a 2-hour margin, rounded up to 11 two-hour evaluation periods (`infra/constructs/sync-timing.ts`).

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

- An import that fails ends in `ImportFailed`, with the subject "RAG sync: import failed" and the state `NotifyImportFailed`.
- An index run that fails ends in the state `IndexFailed` (error `IndexFailed`), with the subject "RAG sync: index failed" and the state `NotifyIndexFailed`.

!!! note "When a failed sync sends no email"

    In 2 accepted-risk cases a failed sync sends no email: when `NotifyImportFailed` fails its SNS publish after retries, or when a very large cleanup reaches the 25,000-event Step Functions history limit. To see the event counts, read [Limits and trade-offs](system/sync-reference.md#limits-and-trade-offs). The source freshness alarm still fires after about 22 hours. No failed-execution alarm exists, and the SNS and SQS steps have no `TimeoutSeconds` of their own.

### "RAG sync: import failed"

| `error` | Meaning | Source lock | What to check or do first |
|---|---|---|---|
| `ListingUnavailable` | No project or space could be listed, most often a rejected token (HTTP 401). The stale-project alarm of that source (`GitLabImportStaleProjectAlarm` or `ConfluenceImportStaleProjectAlarm`) fires with it. | Released at once | Read `RAG_INGEST_PROJECT_STALE` in the importer log. For 401, replace the token (see [Put a token into its secret](sources-and-tokens.md#put-a-token-into-its-secret)), then start ImportSource. |
| `StateCorruptError` | A state file does not parse, has an unknown shape, or names another scope. The importer call for that project or space returns `unsafe`. Every run fails the same way until it is fixed. A removed scope with a corrupt state file also stops the cleanup Lambda, which deletes documents of removed projects or spaces after an import, with this error. | Released after the 960 s drain | Find the project or space in the importer log. [Reset that scope](operations.md#reset-a-scope-or-a-source), then start ImportSource. |
| `LockLost` | An importer call or the cleanup found another owner, an expired lock, or the `draining` mark. The importer call for that project or space returns `unsafe`. | Released after the drain, if this run still owns it | Nothing when another run owns the source. Otherwise wait for the next schedule. |
| `ScopeOwned` | An importer call or the cleanup found a live owner mark of another call on the same project or space, or a state write was refused (another writer, or an answer that was lost). The importer call for that project or space returns `unsafe`. | Released after the drain | Nothing: the owner mark expires before the next schedule, and the next call reads the state file as it is. |
| `AccessDenied` or `NoSuchBucket` | S3 refused a state write before it applied it, in an importer call or in the cleanup when it takes the owner mark of a removed scope. The Lambda role cannot write the Corpus bucket, or the bucket does not exist. The importer call for that project or space returns `unsafe`. The cleanup call fails, and the removed scopes after the failing one wait for the next call. | Released after the drain | Read the importer or cleanup log. Check the Lambda role's S3 permissions on the Corpus bucket and the bucket name in the deployment. The next scheduled import resumes from the state files. |
| `CorpusWriteRefused` | A conditional write or delete of a document object was refused, and the importer could not adopt the stored bytes (they differ from the new bytes). The importer call for that project or space returns `unsafe`. | Released after the drain | Find the key in the importer log. Check for a second writer on the corpus bucket (a manual upload, an older run). The next call reads the object again; reset the scope if it repeats. |
| `ImportRequestInvalid` | An importer call got a bad event: a source that is not this Lambda's, an owner that does not start with `import#`, or a project or space that is not in the bundled list. The importer call for that project or space returns `unsafe`. | Released after the drain | Read the importer log. A list change needs a redeploy; a call from outside ImportSource is not expected. |
| `CleanupUnsafe` | Cleanup found a removed project or space whose name overlaps a configured one (one is a `/`-prefix of the other). | Released after the drain | Report it to the Developer with the cleanup Lambda log. The cleanup Lambda has no alarm. |
| `CleanupDeferred` | Cleanup finished, but it skipped at least 1 removed scope because another call holds a live owner mark on it. Removed content can still sit in the corpus, so no index request is sent. | Released after the drain | Nothing: the next scheduled import cleans the scope after the owner mark expires. |
| `InvalidImportResult` | An importer call or the cleanup returned a result of an unknown shape. | Released (after the drain when an importer call returned it) | Report it to the Developer with the execution history. |
| A timeout, such as `Sandbox.Timedout`, or another Lambda error | An importer call, the cleanup or the Map failed. The errors alarm of that importer (`GitLabImportErrorsAlarm` or `ConfluenceImportErrorsAlarm`) fires for an importer error. | Released after the drain | Read the importer log, and see [An importer call runs long](#an-importer-call-runs-long). The next run resumes from the state files. |
| `LockRecordInvalid` | `AcquireSourceLock` found a source lock record that it cannot read: no owner, execution or expiry, a time that is not a time, or an unknown owner. The record is not overwritten and no import starts. Every scheduled import fails the same way until the record is fixed. | The unreadable record stays (the release deletes only a record this run owns) | Follow [A lock record that cannot be read](#a-lock-record-that-cannot-be-read). |
| An error from `AcquireSourceLock` | The ownership check failed before any import (acceptance Lambda `IndexSourceAcceptFn`). | Released at once, if it was taken | Read the acceptance Lambda log. |
| An SQS error | `SendIndexRequest` failed after 3 retries. If the message did arrive, an "index failed: `LockLost`" email follows. | Released at once | Check the queue and its permissions. |
| `error` ends with `(ReleaseSourceLock failed with <error name>: the source lock may still be held)`, after the original error | The import failed for the original error, and the delete of the source lock then failed after its retries. | Kept, unless the delete was applied and only its answer was lost. After a drain, the next schedule recovers the lock. Without a drain, it stays until its expiry plus 960 s | Follow the row of the original error. Do not delete the lock (see below). |
| `error` ends with `(MarkLockDraining failed with <error name>: the source lock stays held until its expiry plus 960 s)`, after the original error | `MarkLockDraining` failed, so there is no wait and no release. | Kept until expiry plus 960 s | Nothing at once: the sync resumes after that time. Do not delete the lock (see below). |

### A lock record that cannot be read

The code never writes an unreadable time, so report the item and how it came to the Developer. The record cannot show who holds the source, so check it from outside before anyone deletes it. This is a step for the Owner:

1. In Step Functions, confirm that no ImportSource or IndexSource execution of that source is running. The command in [Source lock and manual syncs](operations.md#source-lock-and-manual-syncs) lists the running executions of both machines.
2. In Bedrock, confirm that no ingestion job of the data source of that source is active (`aws bedrock-agent list-ingestion-jobs` for the knowledge base and the data source; no job `STARTING`, `IN_PROGRESS` or `STOPPING`).
3. Read the item (`aws dynamodb get-item` with `--consistent-read`, as on the same page) and note its `lockOwner`.
4. Delete the item with a condition that `lockOwner` still equals the value you read: `--condition-expression "lockOwner = :o"` with `:o` set to that value. When the item has no `lockOwner`, use `--condition-expression "attribute_not_exists(lockOwner)"`. A refused condition means the record changed: start again at step 1.

The next scheduled import then acquires the source. [Source lock and manual syncs](operations.md#source-lock-and-manual-syncs) states the same rule for a record released by hand: a conditional delete on the observed `lockOwner`, after the owning execution and its job ended.

Do not delete a kept lock while an importer call can still run. After a failed `MarkLockDraining`, the record has no `draining` mark, so a late importer call can still pass its owner check until the expiry.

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
| A DynamoDB error from `SaveJobIdOnLock` | The job started, but its id was not written on the lock. | Kept | Nothing at once. The next schedule lists the active jobs of that source and recovers the lock when none runs. |
| A Lambda error from `FinaliseResult` | The final step failed after 3 retries. | Kept | Read the FinaliseResult Lambda log (`IndexSourceFinaliseFn`). The next schedule recovers the lock as above. |

A successful commit whose freshness metric failed is not an email. The log has `RAG_SYNC_METRIC_FAILED`, and the result has `metricPublished: false`. The data is correct, but the freshness alarm can fire falsely once.

## Feedback emails

In order to tell the team about a thumbs-down, the EventBridge Pipe `FeedbackNotify`, which reads the stream of `FeedbackTable`, publishes a message to the `OpsAlerts` topic, which emails the alert address. The email subject is always "AWS Notification Message", and a mail rule can match `"report": "thumbs-down"` in the body.

Only items with `verdict = down` pass the filter.

The body is JSON: `{"report": "thumbs-down", "traceId", "timestamp", "category", "comment"}`. A missing `category` or `comment` is `""`. The email never shows an IP address or the question, and Feedback stores no IP address.

A repeated thumbs-down on the same answer sends another email. There is no daily cap.

To read the full report, open `FeedbackTable` in the console and get the item `pk = <traceId>`. To read the question, search `/rag/audit-retrieval` for the `traceId`, as [Diagnose a user report](operations.md#diagnose-a-user-report) describes.

A record that cannot be delivered goes to the queue `FeedbackNotifyDlq`, as [A thumbs-down email is lost](#a-thumbs-down-email-is-lost) describes.

The Pipe writes errors to its own log group at level `ERROR`, without the record, so no comment text goes into logs.

To stop the emails, run `aws pipes stop-pipe --name <pipe name>`. To start them again, run `aws pipes start-pipe --name <pipe name>`. The name is in the CloudFormation resources of `RagRetrievalStack` (`FeedbackNotify`).

To see the flow, open the diagram, and to watch it step by step, open the animation.

??? example "A thumbs-down flows to the alarm inbox"

    <div role="region" aria-label="A thumbs-down flows to the alarm inbox. Scroll horizontally to read the diagram." tabindex="0" style="overflow-x: auto;">
      <a href="assets/slides/feedback-flow.png"><img src="assets/slides/feedback-flow.png" alt="A thumbs-down flows to the alarm inbox" style="width: 1200px; max-width: none;"></a>
    </div>

??? example "Steps of a thumbs-down email"

    ![A thumbs-down goes from the feedback table through the Pipe to the alarm inbox](assets/slides/feedback-flow.gif)
