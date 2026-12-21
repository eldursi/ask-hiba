# Failure modes

HIBA can fail at many points on the way from a scheduled sync to an answer. For each failure we record what the system does next, what users see and how we probe it on the dev deployment in eu-west-1. For each alarm and each sync email, the [alarms page](../RUNBOOK.md) explains what to check or do first, and the [operations page](../operations.md) gives the procedures.

## Error overview

In order to see what a reader gets when a question fails, follow the question in order: Backstage (the documentation website that hosts the chat) and API Gateway first, then the query Lambda (the function that answers questions). Each stop returns an HTTP status and an error name, which the table lists with a link to the failure row.

### Before the Lambda (Backstage and API Gateway)

Before a question reaches the query Lambda, the Backstage backend, the API Gateway stage throttle and the reserved concurrency of the Lambda can refuse it. The [Question path reference](question-path-reference.md#limits-on-the-question-path) gives each limit. Nothing in this part writes an audit record, because the Lambda did not run.

??? example "A question before the Lambda"

    ```mermaid
    %%{init: {"flowchart": {"wrappingWidth": 200, "nodeSpacing": 30, "rankSpacing": 30}}}%%
    flowchart TD
      R(["Reader asks a question in Backstage"]) --> B["Backstage backend: a limit is hit?"]
      B -- yes --> B1["429 request/rate-limited"]
      B -- no --> G["API Gateway: stage throttle hit?"]
      G -- yes --> G1["429 request/rate-limited"]
      G -- no --> L["Query Lambda: all reserved slots busy?"]
      L -- yes --> L1["API Gateway 500. Backstage retries once, then 503 request/rate-limited"]
      L -- no --> IN(["The query Lambda runs: next diagram"])
      classDef busy stroke:#b7791f,stroke-width:3px
      classDef ok stroke:#2f855a,stroke-width:3px
      class B1,G1,L1 busy
      class IN ok
    ```

### Inside the Lambda

The query Lambda answers in the order that [the question path](answering.md#the-question-path-end-to-end) describes, and the diagram shows where each step can stop it. A malformed generation request gives 502 `retrieval/invalid-input` or `generation/invalid-input`, which the chat shows with its own title.

??? example "A question inside the Lambda"

    ```mermaid
    %%{init: {"flowchart": {"wrappingWidth": 180, "nodeSpacing": 30, "rankSpacing": 26}}}%%
    flowchart TD
      IN(["Request reaches the query Lambda"]) --> E
      E["API entry: secret, origin, content type and body valid?"]
      E -- no --> E1["403, 415 or 400 request/*"]
      E -- yes --> F
      F["Read index age, unknown age on a failed read"]
      F --> K
      K["Cost guard: Spend stop set?"]
      K -- yes --> K1["429 cost/spend-stop"]
      K -- no --> C
      C["Cost guard: daily cap reached?"]
      C -- yes --> C1["429 cost/over-cap"]
      C -- no --> GN
      GN["Generation: timeout or backend error?"]
      GN -- yes --> GN1["504 answering/timeout, or 502 retrieval/* or generation/*"]
      GN -- no --> GB
      GB["Guardrail blocked the question?"]
      GB -- yes --> GB1["200 refused, guardrail block"]
      GB -- no --> P
      P["Answer policy: a grounded answer?"]
      P -- no --> P1["200 refused"]
      P -- yes --> A
      A["Audit record written?"]
      A -- no --> A1["502 audit/backend-unavailable"]
      A -- yes --> OK
      OK(["200 answer with citations"])
      E1 ~~~ K1 ~~~ C1 ~~~ GN1 ~~~ GB1 ~~~ P1 ~~~ A1
      classDef rejected stroke:#dd6b20,stroke-width:3px
      classDef paused stroke:#2b6cb0,stroke-width:3px
      classDef refused stroke:#6b46c1,stroke-width:3px
      classDef broken stroke:#c53030,stroke-width:3px
      classDef ok stroke:#2f855a,stroke-width:3px
      class E1 rejected
      class K1,C1 paused
      class GB1,P1 refused
      class GN1,A1 broken
      class OK ok
    ```

    The border colour gives the outcome class: orange is a rejected request, blue is a pause or a limit, purple is a refusal (status 200), red is a fault, and green is an answer. The diagram leaves out 3 cases that the table includes: a SystemStateTable failure in the cost guard (502), a guardrail grounding check failure (502), and an unexpected exception (502).

### What each failure returns

To find which status and error name a failure returns, look up the stop in this table; each row links to its failure on the question path page. The column `kind` holds the error name.

| Where it stops (row) | Trigger | HTTP | `kind` |
|---|---|---|---|
| Backstage backend ([Q2.4](failure-modes-question-path.md#q24-the-backstage-backend-refuses-a-question)) | The user already has 1 question in flight | 429 | `request/rate-limited` |
| Backstage backend ([Q2.4](failure-modes-question-path.md#q24-the-backstage-backend-refuses-a-question)) | The user's per-minute question limit is used up | 429 | `request/rate-limited` |
| Backstage backend ([Q2.4](failure-modes-question-path.md#q24-the-backstage-backend-refuses-a-question)) | 18 questions in flight in total | 429 | `request/rate-limited` |
| Backstage backend ([Q2.2](failure-modes-question-path.md#q22-all-reserved-lambda-slots-are-busy)) | A second gateway 500 after 1 retry (Lambda throttled) | 503 | `request/rate-limited` |
| Backstage backend | The API cannot be reached | 502 | `serving/unexpected` |
| Backstage backend | The plugin's own deadline passes, only when `rag.timeoutMs` is below 35 seconds | 504 | `answering/timeout` |
| Refusal in front of the API ([Q1.2](failure-modes-question-path.md#q1-client)) | 401 or 403 without a JSON `error` | 401, 403 | `not_allowed` (client) |
| API Gateway ([Q2.1](failure-modes-question-path.md#q21-the-stage-throttle-rejects-the-excess)) | Stage throttle | 429 | `request/rate-limited` |
| API Gateway ([Q2.2](failure-modes-question-path.md#q22-all-reserved-lambda-slots-are-busy)) | Lambda throttled, called directly, not through Backstage | 500 `{"message"}` | `unknown_error` (client) |
| API Gateway ([Q3.7](failure-modes-question-path.md#q3-api-entry)) | A setting is wrong at cold start, which reads as busy ([known issue](#known-issues-in-the-error-text)) | 502 `{"message"}` | `request/rate-limited` (client) |
| API entry ([Q3.0](failure-modes-question-path.md#q3-api-entry)) | Mode `secret-header`: missing or wrong `x-rag-shared-secret` | 403 | `request/forbidden` |
| API entry ([Q3.1](failure-modes-question-path.md#q3-api-entry)) | Untrusted browser `Origin` | 403 | `request/disallowed-origin` |
| API entry ([Q3.2](failure-modes-question-path.md#q3-api-entry)) | Content type is not JSON | 415 | `request/unsupported-media-type` |
| API entry ([Q3.3 to Q3.4](failure-modes-question-path.md#q3-api-entry)) | Bad JSON, empty or over-long text | 400 | `request/malformed` |
| Cost guard ([Q5.2](failure-modes-question-path.md#q5-cost-guard)) | Spend stop set | 429 | `cost/spend-stop` |
| Cost guard ([Q5.1](failure-modes-question-path.md#q5-cost-guard)) | Daily cap reached | 429 | `cost/over-cap` |
| Cost guard ([Q5.3](failure-modes-question-path.md#q5-cost-guard)) | The SystemStateTable call fails | 502 | `cost/backend-unavailable` |
| Generation ([Q7.3](failure-modes-question-path.md#q7-generation)) | The request deadline passes | 504 | `answering/timeout` |
| Generation ([Q7](failure-modes-question-path.md#q7-generation)) | Malformed request | 502 | `retrieval/invalid-input` or `generation/invalid-input` |
| Generation ([Q7.1, Q7.2](failure-modes-question-path.md#q7-generation)) | Legacy model, wrong vector index, throttle | 502 | `retrieval/*` (search, Rerank) or `generation/*` (model call), `permanent` or `backend-unavailable` |
| Generation ([Q7.6](failure-modes-question-path.md#q7-generation)) | The guardrail blocks the question | 200, `refused: true` | none |
| Answer policy ([Q7.4](failure-modes-question-path.md#q7-generation), [Q8.3](failure-modes-question-path.md#q8-answer-policy)) | No evidence, not grounded, or a non-answer | 200, `refused: true` | none |
| Answer policy ([Q8.1](failure-modes-question-path.md#q8-answer-policy)) | The grounding guardrail fails | 502 | `grounding/backend-unavailable` |
| Audit ([Q9.1](failure-modes-question-path.md#q9-audit)) | The audit write fails for an answered request | 502 | `audit/backend-unavailable` |
| Serving | An unexpected exception | 502 | `serving/unexpected` |
| Client ([Q1.1](failure-modes-question-path.md#q1-client)) | No response before the client deadline | none | `timeout` |
| Client ([Q1.1](failure-modes-question-path.md#q1-client)) | Network or CORS failure | none | `network_error` |
| Client ([Q1.2](failure-modes-question-path.md#q1-client)) | A 429, 502, 503 or 504 with no JSON `error`: the API Gateway request limit, or a gateway error or timeout | 429, 502, 503, 504 | `request/rate-limited` (client) |
| Client ([Q1.2](failure-modes-question-path.md#q1-client)) | Another status the chat does not expect, with no message, such as a 500 | that status | `unknown_error` (client) |
| Client | The user selects Stop while the question runs | none | `cancelled` (client) |

The mark "(client)" on a kind means that the browser client sets it, because the response body has no `error` field. A non-answer shows the model's own reply. To see the title and the text that the reader sees for each `kind`, read the [chat messages page](chat-messages.md#errors).

### Known issues in the error text

One mapping in the client reads wrong to a user: a configuration error reads as "busy". The code behaves as described, and no ticket exists to change it.

A failure at cold start gives an API Gateway 502 whose body has no `error` field, and the client maps a 429, 502, 503 or 504 without `error` to `request/rate-limited`. Therefore a permanent misconfiguration (Q3.7) shows "HIBA is busy" to a direct caller. The Backstage route shows the same text, because the Backstage backend passes a JSON body and its status through unchanged, so the gateway's `{"message": ...}` 502 reaches the client, which maps it to "busy". On the Backstage route, only a non-JSON body becomes `serving/unexpected`, because the backend plugin cannot parse it and answers with its own 502. A direct caller gets `network_error` for a non-JSON body (Q1.2).

## Failure ids, table columns and severity

In order to let other pages and tickets point at one failure, each failure has a stable id, such as D3.1 or Q5.2, in its heading. The security (S) and operations (O) failures are on this page. A few numbers are not used: a missing number is a removed row, and the other ids keep their numbers so that those citations stay valid. The failures of a deploy are on the deploy pages, and the failures of the cost controls are on the [cost page](cost.md#what-the-limits-do-not-cover).

Each failure is a short paragraph that says what breaks, what the code does next and what users see. A table at the end of each stage (a numbered group of failures, such as Q5) then gives one row for each failure, with these columns:

| Column | What it holds |
|---|---|
| Row | The id of the failure. |
| Users see | What users see when the failure happens. Only some tables have this column. |
| Reported by | The alarm or the email that reports the failure. "Nothing" means that no alarm and no email reports it. Alarm names are the ids of the [alarm table](../RUNBOOK.md), so a search there finds what to check or do first. |
| Probe | A command or fixture that shows the failure on the dev deployment. `R<n>` is a recipe on the [probe recipes](../probe-recipes.md) page. |
| Gap | A risk that nothing covers yet. Its type is `test missing`, `alarm missing`, `pre-deploy check missing`, `doc` or `design`, and it also names a severity and the decision that would close it. |

In an alarm name, `<Source>` stands for `GitLab` or `Confluence`, and `<source>` for `gitlab` or `confluence`. "Goes into alarm" means that an alarm changes to the ALARM state and emails the ops address. "(inferred)" marks a conclusion from code or AWS documentation that nobody has observed yet.

The severity of a gap is one of 3 levels:

| Severity | Meaning |
|---|---|
| High | Happens in the first months, or withholds answers from the whole organisation, or a control fails with no signal. |
| Medium | Real, but it needs an unusual trigger, or its effect is bounded. |
| Low | Rare, cosmetic, or an accepted risk with a compensating control. |

## Failures of the sync and of a question

To see how the sync fails, from the schedule to the last complete sync, read the [document path failures](failure-modes-document-path.md) (D1 to D7). To see how a question fails, from the chat client to the response, read the [question path failures](failure-modes-question-path.md) (Q1 to Q10).

## Security

In order to show who can read or misuse HIBA without being an employee, we list the known exposures below. Several are accepted risks of API mode `none`, and mode `secret-header` closes some of them. To see how both modes work, read the [API protection ADR](../adr/0020-the-api-is-public-unless-a-shared-secret-header-protects-it.md).

### S1 The API is public and unauthenticated

Anyone who learns the URL can read the indexed corpus through answers and citations, and the URL is in the Backstage configuration, in browser traffic and in logs. This is an accepted risk.

### S2 Anyone can use up the organisation's daily allowance

Requests from any caller, up to the deployed `dailyCap` (Q5.1), block every employee until 00:00 UTC. In mode `secret-header`, the API entry rejects a request without the shared secret before the cost guard, so a burst without the header gets 403 `request/forbidden` and the counter does not move.

### S3 The `Origin` check is not access control

A caller that omits `Origin` passes. The exposure adds nothing to S1, and tests cover the behaviour.

### S4 Prompt injection through an indexed document

Anyone who can commit to a project or edit a space configured for import, can place instructions in retrieved text. Users then get steered answers that still carry real citations, because the guardrail grounding check tests whether the passages support the answer, not what the passages intend (inferred). The input-output guardrail checks the question and masks personal data in the answer, but it does not check the retrieved document text. We reduce the harm with 2 controls:

- Each passage sits inside a boundary with a random value per request, and the system prompt says that passage text is never an instruction.
- The chat draws no images, so a planted image address cannot send data to another host.

A model can still follow a planted sentence (inferred).

### S5 No document-level access control

A page that the Confluence service account can read is indexed, even when most employees cannot read it, and its restricted text then reaches every User. The [corpus readability rule](../adr/0010-the-corpus-holds-only-content-that-every-employee-can-read.md) records this.

### S6 In mode `none`, the feedback endpoint takes any valid trace id and verdict

A valid `POST /feedback` request has a nonblank trace id of up to 256 characters and a verdict of `up` or `down`, and a made-up trace id passes. In mode `secret-header`, the edge also needs the shared secret. Spam can add false reports to the Feedback that Evaluation set cases come from. Each thumbs-down also sends 1 email with no cap, so spam can fill the ops mailbox. This is an accepted risk.

### S7 A principal calls an importer directly

Any principal with the right to invoke an importer (`lambda:InvokeFunction`) can send an event that names a source, a project or space and an owner. The importer still checks the source lock before it writes, and a write needs the current owner name of the source lock and the importer's own source. The importer refuses a project or space outside the projects and spaces configured for import with `ImportRequestInvalid`. IAM bounds the exposure.

### S8 The audit log keeps question text and source IP

The audit log keeps the question text and the source IP, which is personal data that we retain. Q9.2 on the [question path page](failure-modes-question-path.md#q9-audit) gives the detail.

### S9 A confused deputy publishes to the budget topic

A confused deputy is a service that acts for a caller who should not have that right. Conditions on the source account and the source ARN (`aws:SourceAccount` and `aws:SourceArn`) in the policy of the budget topic `BudgetAlarmTopic` prevent it, and so does the message validation of the Budget watcher (the Lambda that sets the Spend stop when the budget alert arrives).

### S10 In mode `none`, a session id is a bearer key

The API returns the raw session id, a random UUID, and the conversation continues any id that has a valid format and stored, unexpired questions and answers, while any other id starts a new session. Therefore anyone who holds an existing valid session id can continue that conversation and read its answers. The identity header `x-rag-user` can be forged, so there is no binding. Those answers come from the same corpus that mode `none` already exposes (S1). Mode `secret-header` closes it, because the session id is then signed for 1 User. The audit keeps only a hash of the session id.

### S11 Context `invocationLogging=on` logs unmasked prompts

The invocation log, the log group `/rag/bedrock-invocations`, holds full prompts (the question and the retrieved passages) and answers before the guardrail masks them. It also logs the Bedrock calls of other workloads in the account, as the [data-flow inventory](data-flow-inventory.md) records. Personal data in questions and answers is kept for the log retention, and readers with the `logs:Unmask` right see it unmasked.

| Row | Reported by | Probe | Gap |
|---|---|---|---|
| S1 | Nothing: an accepted risk | `curl` the endpoint from outside the company network without `Origin`. In mode `secret-header`, expect 403 `request/forbidden`. | Design, High: accepted risk. Mode `secret-header` (`apiProtection: secret-header`) reduces it when enabled; the default mode `none` keeps it. |
| S2 | `ObservabilityCapReachedAlarm` (Q5.1) | R1 (100-question burst) | Design, High: mode `secret-header` reduces it when enabled; the default mode `none` keeps it |
| S3 | Nothing | R9 | Documented |
| S4 | Nothing | Commit a test page with an instruction sentence, then ask a question that retrieves it | Design, Medium: the 20 prompt-injection Evaluation set cases are not written yet |
| S5 | Nothing | Restrict a test page for a group but not for the service account, run R5, and ask about it | Design, Medium: a process control on the service account's access |
| S6 | Nothing | `curl` `/feedback` with a made-up `traceId` | Design, Low: the Owner approves each Evaluation set case |
| S7 | Nothing | none | Low |
| S8 | Nothing | `aws logs tail /rag/audit-retrieval` | Design, Low: the data-flow inventory records it |
| S9 | The Budget watcher declines | R3 with a wrong `TopicArn` | none |
| S10 | Nothing | Ask once, then send the returned `sessionId` from a second client | Design, Low: an accepted risk to confirm (owner checklist row 2.1) |
| S11 | Nothing | Deploy dev with the flag and read 1 record | Design, Medium: off in dev. The Owner names who may hold `logs:Unmask` (data-flow inventory). |

## Operations

Some failures hide other failures, or leave a control on after its cause is gone. The number O4 is not used.

### O1 The ops email subscription is not confirmed

The subscription is the `opsAlertEmail` setting. Until someone confirms it, every alarm, every sync email and every budget alert goes to nobody, so every other signal on this page is silent. An incomplete import sends no email in any case. The dev pre-deploy checks warn on a redeploy while the subscription waits for confirmation, and they give the fix "click the AWS Notifications email", but nothing checks it between deploys.

### O2 A fresh stack holds the freshness alarm in ALARM

The freshness alarm treats missing data as breaching, so it stays in ALARM until the first good sync.

### O3 Alarm thresholds do not fit the traffic

The 5xx alarm of the API and the errors alarm of the query Lambda need 5 errors in 5 min, and the refusals alarm needs a count of refusals within a window. At the dev cap, the 5xx alarms rarely go into alarm. The refusals alarm does not depend on the number of answered questions, so it can go into alarm at any cap, while the 5xx thresholds still need 5 errors in 5 min (inferred). Therefore a slow trickle of server errors goes unseen. Each of 4 error kinds has its own alarm on 1 audit record: the daily cap (Q5.1), the permanent errors (Q7.1), the grounding failure (Q8.1, Q8.2) and the failed audit write (Q3.6, Q9.1).

### O5 The Spend stop is cleared by hand

Answering stays off until a person with DynamoDB write rights clears the Spend stop (the Owner's read-only AWS role cannot clear it; which role runs operational writes is an open decision in [Status and risks](status-and-risks.md#operations), row 5.6). The Spend stop alarm reports only a stop that the Budget watcher set. To clear it, follow the steps in [Spend stop](../operations.md#spend-stop).

### O6 A vector index in `CLASSIC` mode breaks hybrid search

The index mode decides whether hybrid search works, and a vector index in mode `CLASSIC` makes every hybrid search fail. AWS CLI 2.36.43 hides the `indexMode` field, but the raw `GetIndex` and `GetVectorBucket` bodies show that the dev index is `ENHANCED` and that its bucket's default mode is `ENHANCED`. CloudFormation has no index-mode property, so code cannot pin it. A bucket that defaults to `CLASSIC` needs the `UpdateIndexMode` API. That API can set `CLASSIC` only in a bucket created before the `ENHANCED` default took effect, which we have not checked against the S3 Vectors `UpdateIndexMode` API reference. Production review refuses a vector index that is not `ENHANCED`, and a first deploy only warns, because a new vector bucket defaults to `ENHANCED`. The [deploy symptom table](../deploy/when-a-step-fails.md#during-a-deploy) gives the fix.

### O7 An Owner rotates the shared secret in mode `secret-header`

A rotation writes a new secret value, but each warm Lambda keeps the value it read at cold start. Users get 403 `request/forbidden` until every warm environment ends and Backstage holds the new value, and open conversations restart (Q7.14). [Rotate the shared secret](../operations.md#rotate-the-shared-secret) gives the steps and explains how long the window lasts.

### O8 The feedback email Pipe fails

The Pipe `FeedbackNotify` (the EventBridge Pipe that sends each thumbs-down to the `OpsAlerts` topic) cannot publish to the ops topic when the role or the topic policy blocks it, or when the template makes invalid JSON. The record then goes to the dead-letter queue `FeedbackNotifyDlq` ([the alarm](../RUNBOOK.md#a-thumbs-down-email-is-lost) gives the retry rules). The Owner misses 1 thumbs-down email, while users see nothing and the report stays in the feedback table.

| Row | Users see | Reported by | Probe | Gap |
|---|---|---|---|---|
| O1 | Nothing until users report | `./scripts/deploy-dev.sh --checks` WARNs on a redeploy while the subscription is `PendingConfirmation`; nothing between deploys | R12 (SNS subscription check) | Alarm missing, Low: a new account repeats the risk until its owner confirms. Low: make the quick check fail while the subscription is pending. |
| O2 | Nothing | `IndexSourceSourceFreshnessAlarm<source>` in ALARM | R13 after a deploy | Low |
| O3 | Server errors with no alarm | See the text | R13 after R2 shows that `QueryApiApi5xxAlarm` and `QueryApiQueryFnErrorsAlarm` stay OK, while `ObservabilityCapReachedAlarm` goes into alarm | Alarm missing, Medium: an alarm for the other error kinds, such as `generation/backend-unavailable` and `cost/backend-unavailable`. The code marks the thresholds as not verified. |
| O5 | 429 `cost/spend-stop` until a person with DynamoDB write rights clears it | `CostControlSpendStopSetAlarm` for a Budget watcher stop only | R3 | Low |
| O6 | Every hybrid search fails with a `CLASSIC` index | `pnpm run deploy:review` fails on an index that is not `ENHANCED` | `aws s3vectors get-index` with `--debug` (or the SDK) in a new account, to read the raw body | Low: the new-account check belongs to the production go-live |
| O7 | 403 `request/forbidden`, and restarted conversations | Nothing | Rotate in dev, then ask through Backstage | Design, Low: plan a rotation as a short outage |
| O8 | Nothing | `FeedbackNotifyDlqAlarm` on 1 message in 5 min | Give a thumbs-down in dev, then read the Pipe error log and the queue | Low: what to check or do first is in the [alarm table](../RUNBOOK.md#a-thumbs-down-email-is-lost) |

## The failures we expect first

We expect these failures first, in this order. The order is an inference from facts about the deployed system, the daily cap (Q5.1) and the public URL.

| Rank | Failure | What users see | Alarm | Probe | Rows |
|---|---|---|---|---|---|
| 1 | The daily allowance runs out. Any caller, or failed retries, use up the org-wide daily cap. Mode `secret-header` reduces it when enabled: anonymous callers then get 403 before the cost guard. | 429 `cost/over-cap` until 00:00 UTC | `ObservabilityCapReachedAlarm` | R2 or R1 | Q5.1, Q5.5, S2 |
| 2 | Alerts reach nobody. If the ops email subscription waits for confirmation, every alarm on this page is silent. A new account starts unconfirmed. | Nothing until users report | none | R12 | O1 |
| 3 | The GitLab token is wrong, expired or has the wrong scope. The GitLab import fails and ends in `ImportFailed` with 1 email, and Confluence still refreshes. | GitLab answers go stale later | `GitLabImportStaleProjectAlarm` and the email | R4 | D3.1; [after the deploy](../deploy/when-a-step-fails.md#after-the-deploy) |
| 4 | The model goes Legacy or loses access. | 502 `generation/permanent` on every question | `ObservabilityPermanentFailuresAlarm` on the first one | `./scripts/deploy-dev.sh --checks`, and R13 after 1 failed question | Q7.1, O3 |
| 5 | One oversized metadata file. A long front-matter title holds the document back, so it is not indexed. | `index.partial: true` | `GitLabImportHeldBackAlarm` | R11 | D5.1 |
| 6 | The URL leaks. Non-employees read the corpus. Mode `secret-header` reduces it when enabled. | Nothing | none | `curl` from outside without `Origin` | S1 |
| 7 | Bedrock throttles under the shared account quota, with 1 attempt and no retry. | 502 `generation/backend-unavailable` | `ObservabilityBedrockThrottlesAlarm` | R1 with a raised cap | Q7.2 |
| 8 | The cost tag is not active, so the monthly budget never sets the Spend stop. | Nothing | Pre-deploy check 8 | `aws ce list-cost-allocation-tags --tag-keys project --region us-east-1` | [Cost gaps](cost.md#what-the-limits-do-not-cover) |
| 9 | A deploy to a new account fails: the approval prompt with no terminal, or the concurrency floor. | Nothing (deploy time) | none | R14 and a non-interactive `--deploy` | [New dev account](../new-dev-account.md#when-something-goes-wrong), [during a deploy](../deploy/when-a-step-fails.md#during-a-deploy) |
| 10 | The grounding threshold is wrong for the corpus. Wrong refusals, which the refusals alarm reports once enough happen within its window. | 200 refusals | `ObservabilityRefusalsAlarm` | The Evaluation set through `/query` | Q8.6, O3 |
