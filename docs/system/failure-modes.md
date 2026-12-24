# Failure modes

## Error overview

A question passes Backstage (the documentation website that hosts the chat) and API Gateway first, then the query Lambda (the function that answers questions). Each stop returns an HTTP status and an error name, which the table lists with a link to the failure row.

### Before the Lambda (Backstage and API Gateway)

Before a question reaches the query Lambda, the Backstage backend, the API Gateway stage throttle and the reserved concurrency of the Lambda can refuse it. The [Question path reference](question-path-reference.md#limits-on-the-question-path) gives each limit. Nothing in this part writes an audit record, because the Lambda did not run. [Ask a question in the repo explorer](repo-explorer.html#question) shows the layers a question passes.

??? example "A question before the Lambda"

    ```mermaid
    %%{init: {"flowchart": {"wrappingWidth": 200, "nodeSpacing": 30, "rankSpacing": 30}}}%%
    flowchart TD
      R(["Reader asks a question in Backstage"]) --> A["Backstage backend: signed in?"]
      A -- no --> A1["401 or 403 sign-in refused"]
      A -- yes --> B["Backstage backend: a limit is hit?"]
      B -- yes --> B1["429 request/rate-limited"]
      B -- no --> G["API Gateway: stage throttle hit?"]
      G -- yes --> G1["429 request/rate-limited"]
      G -- no --> L["Query Lambda: all reserved slots busy?"]
      L -- yes --> L1["API Gateway 500. Backstage retries once, then 503 request/rate-limited"]
      L -- no --> IN(["The query Lambda runs: next diagram"])
      L -. API unreachable .-> U1["502 serving/unexpected"]
      L -. "plugin deadline passes: only when askHiba.timeoutMs is below 35 s" .-> U2["504 answering/timeout"]
      classDef busy stroke:#b7791f,stroke-width:3px
      classDef broken stroke:#c53030,stroke-width:3px
      classDef ok stroke:#2f855a,stroke-width:3px
      class A1,B1,G1,L1 busy
      class U1,U2 broken
      class IN ok
    ```

    The border colour gives the outcome class: amber is a refusal by a sign-in check or a limit, red is a fault, and green is the start of the Lambda path. By default the chat client stops waiting after 35 seconds, before the plugin deadline, and shows `timeout` ([Q1.1](failure-modes-question-path.md#q1-client)).

### Inside the Lambda

The diagram shows where each step of [the question path](answering.md#the-question-path-end-to-end) can stop a question. A malformed generation request gives 502 `retrieval/invalid-input` or `generation/invalid-input`, which the chat shows with its own title.

??? example "A question inside the Lambda"

    ```mermaid
    %%{init: {"flowchart": {"wrappingWidth": 180, "nodeSpacing": 30, "rankSpacing": 26}}}%%
    flowchart TD
      IN(["Request reaches the query Lambda"]) --> E
      E["API entry: origin, content type and body valid?"]
      E -- no --> E1["403, 415 or 400 request/*"]
      E -- yes --> F
      subgraph DL["Request deadline: from the index read to the conversation save"]
        F["Read index age, unknown age on a failed read"]
        F --> K
        K["Cost guard: Spend stop set?"]
        K -- yes --> K1["429 cost/spend-stop"]
        K -- no --> C
        C["Cost guard: daily cap reached?"]
        C -- yes --> C1["429 cost/over-cap"]
        C -- no --> GN
        GN["Generation: search, Rerank or model call fails?"]
        GN -- yes --> GN1["502 retrieval/* or generation/*"]
        GN -- no --> GB
        GB["Guardrail blocked the question?"]
        GB -- yes --> GB1["200 refused, guardrail block"]
        GB -- no --> P
        P["Answer policy: a grounded answer?"]
        P -- no --> P1["200 refused"]
        P -- yes --> P2["Grounded answer"]
        P1 --> SV
        P2 --> SV
        SV["Conversation save: skipped once the deadline has passed"]
      end
      DL -. deadline passes at any step .-> T1["504 answering/timeout"]
      K1 --> A
      C1 --> A
      GN1 --> A
      GB1 --> SV
      T1 --> A
      SV --> A
      A["Audit record written? Every routed outcome"]
      A -- no --> A1["502 audit/backend-unavailable"]
      A -- yes --> OK
      OK(["The response of the outcome: its status above, or 200 answer with citations"])
      classDef rejected stroke:#dd6b20,stroke-width:3px
      classDef paused stroke:#2b6cb0,stroke-width:3px
      classDef refused stroke:#6b46c1,stroke-width:3px
      classDef broken stroke:#c53030,stroke-width:3px
      classDef ok stroke:#2f855a,stroke-width:3px
      class E1 rejected
      class K1,C1 paused
      class GB1,P1 refused
      class GN1,T1,A1 broken
      class OK,P2 ok
    ```

    The border colour gives the outcome class: orange is a rejected request, blue is a pause or a limit, purple is a refusal (status 200), red is a fault, and green is an answer. The diagram leaves out 3 cases that the table includes: a `FreshnessTable` failure in the Cost guard (502), a Grounding check failure (502), and an unexpected exception (502).

### What each failure returns

To find which status and error name a failure returns, look up the stop in this table. Each link opens the failure id (`Q1` to `Q9`) on the [question path failures](failure-modes-question-path.md) page; [Failure ids, table columns and severity](#failure-ids-table-columns-and-severity) explains the id scheme. The column `kind` holds the error name ([chat messages](chat-messages.md#errors) gives the title and text that the reader sees for each), and "(client)" means the browser client sets that kind, because the failure has no response body with an `error` field.

| Where it stops (row) | Trigger | HTTP | `kind` |
|---|---|---|---|
| Backstage backend ([Q2.4](failure-modes-question-path.md#q24-the-backstage-backend-refuses-a-question)) | 18 questions in flight in total | 429 | `request/rate-limited` |
| Backstage backend ([Q2.2](failure-modes-question-path.md#q22-all-reserved-lambda-slots-are-busy)) | A second gateway 500 after 1 retry (Lambda throttled) | 503 | `request/rate-limited` |
| Backstage backend | The API cannot be reached | 502 | `serving/unexpected` |
| Backstage backend | The plugin's own deadline passes, only when `askHiba.timeoutMs` is below 35 seconds | 504 | `answering/timeout` |
| Rejection in front of the API ([Q1.2](failure-modes-question-path.md#q1-client)) | 401 or 403 without a JSON `error` | 401, 403 | `not_allowed` (client) |
| API Gateway ([Q2.1](failure-modes-question-path.md#q21-the-stage-throttle-rejects-the-excess)) | Stage throttle | 429 | `request/rate-limited` |
| API Gateway ([Q2.2](failure-modes-question-path.md#q22-all-reserved-lambda-slots-are-busy)) | Lambda throttled, called directly, not through Backstage | 500 `{"message"}` | `unknown_error` (client) |
| API Gateway ([Q3.7](failure-modes-question-path.md#q3-api-entry)) | A setting is wrong at cold start, which reads as busy | 502 `{"message"}` | `busy` (client) |
| API entry ([Q3.1](failure-modes-question-path.md#q3-api-entry)) | Untrusted browser `Origin` | 403 | `request/disallowed-origin` |
| API entry ([Q3.2](failure-modes-question-path.md#q3-api-entry)) | Content type is not JSON | 415 | `request/unsupported-media-type` |
| API entry ([Q3.3 to Q3.4](failure-modes-question-path.md#q3-api-entry)) | Bad JSON, empty or over-long text | 400 | `request/malformed` |
| Cost guard ([Q5.2](failure-modes-question-path.md#q5-cost-guard)) | Spend stop set | 429 | `cost/spend-stop` |
| Cost guard ([Q5.1](failure-modes-question-path.md#q5-cost-guard)) | Daily cap reached | 429 | `cost/over-cap` |
| Cost guard ([Q5.3](failure-modes-question-path.md#q5-cost-guard)) | `FreshnessTable` call fails | 502 | `cost/backend-unavailable` |
| Generation ([Q7.3](failure-modes-question-path.md#q7-generation)) | The request deadline passes | 504 | `answering/timeout` |
| Generation ([Q7](failure-modes-question-path.md#q7-generation)) | Malformed request | 502 | `retrieval/invalid-input` or `generation/invalid-input` |
| Generation ([Q7.1, Q7.2, Q7.9](failure-modes-question-path.md#q7-generation)) | Legacy model, wrong vector index, throttle, Rerank failure | 502 | `retrieval/*` (search, Rerank) or `generation/*` (model call), `permanent` or `backend-unavailable` |
| Generation ([Q7.5](failure-modes-question-path.md#q7-generation)) | Converse returns no answer text | 502 | `generation/backend-unavailable` |
| Generation ([Q7.6](failure-modes-question-path.md#q7-generation)) | The Guardrail blocks the question | 200, `refused: true` | none |
| Answer policy ([Q7.4](failure-modes-question-path.md#q7-generation), [Q8.3](failure-modes-question-path.md#q8-answer-policy)) | No evidence, not grounded, or a non-answer | 200, `refused: true` | none |
| Answer policy ([Q8.1](failure-modes-question-path.md#q8-answer-policy)) | The grounding Guardrail fails | 502 | `grounding/backend-unavailable` |
| Audit ([Q9.1](failure-modes-question-path.md#q9-audit)) | The audit write fails for an answered request | 502 | `audit/backend-unavailable` |
| Serving | An unexpected exception | 502 | `serving/unexpected` |
| Client ([Q1.1](failure-modes-question-path.md#q1-client)) | No response before the client deadline | none | `timeout` (client) |
| Client ([Q1.1](failure-modes-question-path.md#q1-client)) | Network or CORS failure | none | `network_error` (client) |
| Client ([Q1.2](failure-modes-question-path.md#q1-client)) | A 429, 502, 503 or 504 with a JSON body that has no `error`: a throttle, a gateway error or a timeout. A body that is not JSON gives `network_error` | 429, 502, 503, 504 | `busy` (client) |
| Client ([Q1.2](failure-modes-question-path.md#q1-client)) | Another status the chat does not expect, with no message, such as a 500 | that status | `unknown_error` (client) |
| Client | The user selects Stop while the question runs | none | `cancelled` (client) |

## Failure ids, table columns and severity

Each failure has a stable id, such as D3.1 or Q5.2, in its heading, so that other pages and tickets can point at one failure. The security (S) and operations (O) failures are on this page. The Q failures are on the [question path failures](failure-modes-question-path.md) page, the D failures are on the [document path failures](failure-modes-document-path.md) page, and the failures of the cost controls are on the [cost page](cost.md#what-the-limits-do-not-cover). The D stages are [D1 Schedule](failure-modes-document-path.md#d1-schedule-eventbridge-scheduler-and-step-functions), [D2 Source lock](failure-modes-document-path.md#d2-source-lock), [D3 List](failure-modes-document-path.md#d3-list-source-inventory), [D4 Fetch](failure-modes-document-path.md#d4-fetch), [D5 Write](failure-modes-document-path.md#d5-write-s3-objects-metadata-files), [D6 Index request and ingestion job](failure-modes-document-path.md#d6-index-request-and-ingestion-job) and [D7 Recording the last complete sync](failure-modes-document-path.md#d7-recording-the-last-complete-sync).

The ids are stable, not consecutive.

Each failure is a short paragraph that says what breaks, what the code does next and what users see. A table at the end of each stage (a numbered group of failures, such as Q5) then gives one row for each failure, with these columns:

| Column | What it holds |
|---|---|
| Row | The id of the failure. |
| Users see | What users see when the failure happens. Only some tables have this column. |
| Reported by | The alarm or the email that reports the failure. "Nothing" means that no alarm and no email reports it. Alarm names are the logical ids in the [alarm table](../RUNBOOK.md#alarm-names-periods-and-alert-emails), so a search there finds what to check or do first, and [Ops and alarms in the repo explorer](repo-explorer.html#ops) shows the paths. The console name starts with the stack name. |
| Failure test | A command or fixture that shows the failure on the dev deployment. `R<n>` is a failure test on the [Test failures in dev](../failure-tests.md) page. |
| Gap | A risk that nothing covers yet. Its type is `test missing`, `alarm missing`, `pre-deploy check missing`, `doc` or `design`, or a short verdict such as Deliberate, Accepted or Documented, and it can also name a severity and the decision that would close it. |

In an alarm name, `<Source>` stands for `GitLab` or `Confluence`, and `<source>` for `gitlab` or `confluence`. "Goes into alarm" means that an alarm changes to the ALARM state and emails the ops address. "(inferred)" marks a conclusion from code or AWS documentation that nobody has observed yet.

The severity of a gap is one of 3 levels:

| Severity | Meaning |
|---|---|
| High | Happens in the first months, or withholds answers from the whole organisation, or a control fails with no signal. |
| Medium | Real, but it needs an unusual trigger, or its effect is bounded. |
| Low | Rare, cosmetic, or an accepted risk with a compensating control. |

## Security

The known exposures of someone who is not an employee follow. The [API access ADR](../adr/0020-api-authentication-is-deferred.md) records that API authentication requires a separate ticket.

### S1 The API is public and unauthenticated

Anyone who learns the URL can read the indexed corpus through answers and citations, and the URL is in the Backstage configuration, in browser traffic and in logs. This is an accepted risk.

### S2 Anyone can use up the organisation's daily allowance

Requests from any caller, up to the deployed `dailyCap` (Q5.1), block every employee until 00:00 UTC.

### S3 The `Origin` check is not access control

A caller that omits `Origin` passes.

### S4 Prompt injection through an indexed document

Anyone who can commit to a project or edit a space configured for import can place instructions in retrieved text. Users then get steered answers that still carry real citations, because the Grounding check tests whether the passages support the answer, not what the passages intend (inferred). The input-output Guardrail checks the question and masks personal data in the answer, but it does not check the retrieved document text. We reduce the harm with 2 controls:

- Each passage sits inside a boundary with a random value per request, and the system prompt says that passage text is never an instruction.
- The chat renders no images, so a planted image address cannot send data to another host.

A model can still follow a planted sentence (inferred).

### S5 No document-level access control

A page that the Confluence service account can read is indexed, even when most employees cannot read it, and its restricted text then reaches every User. The [corpus readability rule](../adr/0010-the-corpus-holds-only-content-that-every-employee-can-read.md) records this.

### S6 The feedback endpoint takes any valid trace id and verdict

A valid `POST /feedback` request has a nonblank trace id of up to 256 characters and a verdict of `up` or `down`, and a made-up trace id passes. Spam can add false reports to the feedback that Evaluation set cases come from. Each thumbs-down also sends 1 email with no cap, so spam can fill the ops mailbox. This is an accepted risk.

### S7 A principal calls an importer directly

Any principal with the right to invoke an importer (`lambda:InvokeFunction`) can send an event that names a source, a project or space and an owner. The importer still checks the Source lock before it writes, and a write needs the current owner name of the Source lock and the importer's own source. The importer refuses a project or space outside the projects and spaces configured for import with `ImportRequestInvalid`. IAM bounds the exposure.

### S8 The audit log keeps question text and source IP

See [Audit fields](data-flow-inventory.md#7-audit-fields).

### S9 A confused deputy publishes to the budget topic

Conditions on the source account and the source ARN (`aws:SourceAccount` and `aws:SourceArn`) in the policy of the budget topic `BudgetAlarmTopic` prevent it, and so does the message validation of the Budget watcher.

### S10 A session id is a bearer key

Anyone who holds an unexpired session id can continue that conversation ([Session readers](data-flow-inventory.md#14-session-readers)).

### S11 Context `invocationLogging=on` logs unmasked prompts

The invocation log holds full prompts and answers before the Guardrail masks them. [Invocation log content](data-flow-inventory.md#9-invocation-log-content) gives the detail.

| Row | Reported by | Failure test | Gap |
|---|---|---|---|
| S1 | Nothing: direct API access requires no credential | `curl` the endpoint from outside the company network without `Origin`. | Design, High: API authentication requires a separate ticket. |
| S2 | `ObservabilityCapReachedAlarm` (Q5.1) | R1 (100-question burst) | Design, High: any caller can consume the shared daily cap |
| S3 | Nothing | R9 | Documented |
| S4 | Nothing | Commit a test page with an instruction sentence, then ask a question that retrieves it | Design, Medium: the Evaluation set has no prompt-injection cases |
| S5 | Nothing | Restrict a test page for a group but not for the service account, run a sync of that source, and ask about it | Design, Medium: a process control on the service account's access |
| S6 | Nothing | `curl` `/feedback` with a made-up `traceId` | Design, Low: the Owner approves each Evaluation set case |
| S7 | Nothing | none | Low |
| S8 | Nothing | `aws logs tail /ask-hiba/audit-retrieval` | Design, Low |
| S9 | The Budget watcher declines | R3 with a wrong `TopicArn` | none |
| S10 | Nothing | Ask once, then send the returned `sessionId` from a second client | Design, Low: an accepted risk to confirm |
| S11 | Nothing | Deploy dev with the flag and read 1 record | Design, Medium: off by default. The Owner names who may hold `logs:Unmask` (data-flow inventory). |

## Operations

### O1 The ops email subscription is not confirmed

The subscription is the `opsAlertEmail` setting. Until someone confirms it, every alarm, every sync email and every budget alert goes to nobody, so every other signal on this page is silent. An incomplete import sends no email in any case. The dev pre-deploy checks warn on a redeploy while the subscription waits for confirmation, and they give the fix "click the AWS Notifications email", but nothing checks it between deploys.

### O2 A fresh stack holds the freshness alarm in ALARM

The freshness alarm treats missing data as breaching, so it stays in ALARM until the first good sync.

### O3 Alarm thresholds do not fit the traffic

The 5xx alarm of the API and the errors alarm of the query Lambda need 5 errors in 5 min, and the refusals alarm needs a count of refusals within a window (`refusalAlarmCount` refusals in `refusalAlarmMinutes` minutes). At the dev cap, the 5xx alarms rarely go into alarm. The refusals alarm does not depend on the number of answered questions, so it can go into alarm at any cap, while the 5xx thresholds still need 5 errors in 5 min (inferred). As a result, a slow trickle of server errors goes unseen.

Each of 3 error kinds has its own alarm on 1 audit record: the daily cap (Q5.1), the permanent errors (Q7.1) and the grounding failure (Q8.1, Q8.2). The failed audit write (Q3.6, Q9.1) has its own alarm on 1 `audit-delivery-failed` log line, because no audit record exists for it.

### O5 The Spend stop is cleared by hand

Answering stays off until a person with DynamoDB write rights clears the Spend stop (the Owner's read-only AWS role cannot clear it; which role runs operational writes is an open decision in [Status and risks](status-and-risks.md#operations), row 5.6). The Spend stop alarm reports only a stop that the Budget watcher set. To clear it, follow the steps in [Spend stop](../operations.md#spend-stop).

### O6 A vector index in `CLASSIC` mode breaks hybrid search

A vector index in mode `CLASSIC` makes every hybrid search fail. CloudFormation has no index-mode property, so production review refuses an index that is not `ENHANCED`, and a first deploy only warns because no index exists yet. The fix is `aws s3vectors update-index-mode --region eu-west-1 --index-arn "$INDEX_ARN" --index-mode ENHANCED`; a CLI too old to have the command answers `invalid choice` (the CI pipeline pins 2.44.5); the [deploy symptom table](../deploy/when-a-step-fails.md#during-a-deploy) has the steps.

### O8 The feedback email Pipe fails

The Pipe `FeedbackNotify` (the EventBridge Pipe that sends each thumbs-down to the `OpsAlerts` topic) cannot publish to the ops topic when the role or the topic policy blocks it, or when the template produces invalid JSON. The record then goes to the dead-letter queue `FeedbackNotifyDlq` ([the alarm](../RUNBOOK.md#a-thumbs-down-email-is-lost) gives the retry rules). The Owner misses 1 thumbs-down email, while users see nothing and the report stays in the feedback table.

| Row | Users see | Reported by | Failure test | Gap |
|---|---|---|---|---|
| O1 | Nothing until users report | `./scripts/deploy-dev.sh --checks` WARNs on a redeploy while the subscription is `PendingConfirmation`; nothing between deploys | R12 (SNS subscription check) | Alarm missing, Low: a new account repeats the risk until its owner confirms. Low: make the quick check fail while the subscription is pending. |
| O2 | Nothing | `IndexSourceSourceFreshnessAlarm<source>` in ALARM | R13 after a deploy | Low |
| O3 | Server errors with no alarm | See the text | R13 after R2 shows that `QueryApiApi5xxAlarm` and `QueryApiQueryFnErrorsAlarm` stay OK, while `ObservabilityCapReachedAlarm` goes into alarm | Alarm missing, Medium: an alarm for the other error kinds, such as `generation/backend-unavailable` and `cost/backend-unavailable`. The code marks the thresholds as not verified. |
| O5 | 429 `cost/spend-stop` until a person with DynamoDB write rights clears it | `CostControlSpendStopSetAlarm` for a Budget watcher stop only | R3 | Low |
| O6 | Every hybrid search fails with a `CLASSIC` index | `pnpm run deploy:review` fails on an index that is not `ENHANCED` | `aws s3vectors get-index` with `--debug` (or the SDK) on the first deploy, to read the raw body | Low: the new-account check belongs to the production go-live |
| O8 | Nothing | `FeedbackNotifyDlqAlarm` on 1 message in 5 min | Give a thumbs-down in dev, then read the Pipe error log and the queue | Low: what to check or do first is in the [alarm table](../RUNBOOK.md#a-thumbs-down-email-is-lost) |
