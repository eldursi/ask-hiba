# Failure modes

This page lists where HIBA can fail, what the system does then, what users see, and how we probe each failure on the dev deployment (eu-west-1, Haiku 4.5). It is for the Owner who investigates a failure and for a Developer who changes a path. The first action for each alarm and each sync email is on the [alarms page](../RUNBOOK.md), and the procedures are on the [operations page](../operations.md). The page names no AWS account id and no live API URL, because the probes read them from the stacks.

## Error overview

A question can stop at several points, and the reader sees what each stop returns. The 2 diagrams below follow a question from top to bottom, and the table after them gives 1 row per stop. Each row links to its detailed failure row on the question path page.

### Before the Lambda (Backstage and API Gateway)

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

- Backstage limits questions per user and in total. The API Gateway stage has a throttle, and the query Lambda has a reserved concurrency, which is the number of Lambda instances kept for it. The [architecture reference](architecture.md#limits-on-the-question-path) gives each limit.
- Nothing in this diagram writes an audit record, because the Lambda did not run.

| What | Where it lives |
|---|---|
| The Backstage limits | `createQueryLimiter` in `backstage-plugin-rag-backend/src/router.ts` |
| The Lambda concurrency | `QUERY_RESERVED_CONCURRENCY` in `query-api-construct.ts` |

### Inside the Lambda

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

- The border colour gives the outcome class: orange is a rejected request, blue is a pause or a limit, purple is a refusal (status 200), red is a fault, and green is an answer.
- The diagram leaves out 3 cases that the table includes: a SystemStateTable failure in the cost guard (502), a grounding check failure (502), and an unexpected exception (502).
- A malformed generation request gives 502 `retrieval/invalid-input` or `generation/invalid-input`, which the chat shows with its own title.

### What each failure returns

| Where it stops (row) | Trigger | HTTP | `kind` |
|---|---|---|---|
| Backstage backend ([Q2.4](failure-modes-question-path.md#q2-api-gateway)) | The user already has 1 question in flight | 429 | `request/rate-limited` |
| Backstage backend ([Q2.4](failure-modes-question-path.md#q2-api-gateway)) | The user's bucket is empty | 429 | `request/rate-limited` |
| Backstage backend ([Q2.4](failure-modes-question-path.md#q2-api-gateway)) | 18 questions in flight in total | 429 | `request/rate-limited` |
| Backstage backend ([Q2.2](failure-modes-question-path.md#q2-api-gateway)) | A second gateway 500 after 1 retry (Lambda throttled) | 503 | `request/rate-limited` |
| Backstage backend | The API cannot be reached | 502 | `serving/unexpected` |
| Backstage backend | The plugin's own deadline passes, only when `rag.timeoutMs` is below 35 seconds | 504 | `answering/timeout` |
| Refusal in front of the API ([Q1.2](failure-modes-question-path.md#q1-client)) | 401 or 403 without a JSON `error` | 401, 403 | `not_allowed` (client) |
| API Gateway ([Q2.1](failure-modes-question-path.md#q2-api-gateway)) | Stage throttle | 429 | `request/rate-limited` |
| API Gateway ([Q2.2](failure-modes-question-path.md#q2-api-gateway)) | Lambda throttled, called directly, not through Backstage | 500 `{"message"}` | `unknown_error` (client) |
| API Gateway ([Q3.7](failure-modes-question-path.md#q3-api-entry)) | A setting is wrong at cold start, which reads as busy ([known issue](#known-issues-in-the-error-copy)) | 502 `{"message"}` | `request/rate-limited` (client) |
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

The [chat messages page](chat-messages.md#errors) is the only home of the title and the text that the reader sees for each `kind`. A non-answer shows the model's own reply. The mark "(client)" on a kind means that the browser client sets it, because the body has no `error` field.

| What | Where it lives |
|---|---|
| HTTP status | `ERROR_PRESENTATION` in `src/modules/serving/query-handler.ts` |
| API entry statuses | `makeQueryHandler` in `src/implementations/serving/lambda-handler.ts` |
| API text | `ERROR_PRESENTATION`, and the `reject` calls of the API entry |
| Backstage text | `USER_BUSY`, `USER_RATE`, `ALL_BUSY`, `STILL_BUSY`, `UNREACHABLE`, `TIMED_OUT` in `backstage-plugin-rag-backend/src/router.ts` |
| UI title | `errorTitle` in `frontend/packages/backstage-plugin-rag/src/chat/answer-view-model.ts`; refusal titles in `toAnswerView` (`answer-view-model.ts`) |
| Client text for `timeout` and `not_allowed` | `ragErrorMessage` in `answer-view-model.ts` |
| A non-answer shows the model's own reply | D-294 |
| Client-set kinds | `toRagError`, `isBackendRefusal` and `isBusy` in `client.ts` |

### Known issues in the error copy

This section records 1 mapping in the client that reads wrong to a user. The code behaves as described, and no ticket exists to change it.

A configuration error reads as "busy". A failure at cold start gives an API Gateway 502 whose body has no `error` field, and the client maps a 429, 502, 503 or 504 without `error` to `request/rate-limited`. Therefore a permanent misconfiguration (Q3.7) shows "HIBA is busy" to a direct caller. The Backstage route shows the same text, because the Backstage backend passes a JSON body and its status through unchanged, so the gateway's `{"message": ...}` 502 reaches the client, which maps it to "busy". On the Backstage route, only a non-JSON body becomes `serving/unexpected`, because the backend plugin cannot parse it and answers with its own 502. A direct caller gets `network_error` for a non-JSON body (Q1.2).

| Behaviour | Where it lives |
|---|---|
| The client maps a status to a kind | `toRagError` and `isBusy` in `client.ts` |
| The Backstage backend passes the body through | `callApi` in `router.ts` |
| The tone of the error box | `errorTone` in `answer-view-model.ts` |
| The status and kind of each server error | `ERROR_PRESENTATION` in `query-handler.ts` |

## How to read this page

This section explains the ids and the marks that this page and the 2 path pages use. The document path (D1 to D7) and the question path (Q1 to Q10) each have their own page; the security (S) and operations (O) failures follow on this page. Each failure has a stable id, such as D3.1 or Q5.2, in its heading, because other pages and tickets cite these ids. A few numbers are not used, and the ids keep their numbers so that those citations stay valid. The failures of a deploy are on the deploy pages, and the failures of the cost controls are on the [cost page](cost.md#what-the-limits-do-not-cover).

Each failure is 1 short paragraph that says what breaks, what the code does next and what users see. A table at the end of each stage then gives, for each failure, what reports it, its probe and any open gap. "Nothing" in the "Reported by" column means that no alarm and no email reports the failure. Alarm names are the ids of the [alarm table](../RUNBOOK.md), so a search there finds the first action. `<Source>` in an alarm name stands for `GitLab` or `Confluence`, and `<source>` for `gitlab` or `confluence`. "Goes into alarm" means that an alarm changes to the ALARM state and emails the ops address.

- A probe is a command or fixture that shows the failure on the dev deployment. `R<n>` is a recipe on the [probe recipes](../probe-recipes.md) page.
- A gap is a risk that nothing covers yet. Its type is `test missing`, `alarm missing`, `pre-deploy check missing`, `doc` or `design`. It also names a severity and the decision that would close it.
- "(inferred)" marks a conclusion from code or AWS documentation that nobody has observed yet, and `[VERIFY]` marks a fact that nobody has proved.

The severity of a gap is 1 of 3 levels:

- High: happens in the first months, or withholds answers from the whole organisation, or a control fails with no signal.
- Medium: real, but it needs an unusual trigger, or its effect is bounded.
- Low: rare, cosmetic, or owner-accepted with a compensating control.

## Document path and question path

The failures of the 2 paths each have their own page:

- [Document path](failure-modes-document-path.md) (D1 to D7): the sync, from the schedule to the last complete sync.
- [Question path](failure-modes-question-path.md) (Q1 to Q10): a question, from the chat client to the response.

## Security

This section lists the known exposures. Several are owner-accepted risks of API mode `none`, and mode `secret-header` closes some of them. The [API protection ADR](../adr/0020-the-api-is-public-unless-a-shared-secret-header-protects-it.md) describes both modes.

### S1 The API is public and unauthenticated

Anyone who learns the URL can read the indexed corpus through answers and citations. The URL is in the Backstage configuration, in browser traffic and in logs. The risk is owner-accepted.

### S2 Anyone can use up the organisation's daily allowance

Requests from any caller, up to the deployed `dailyCap` (Q5.1), block every employee until 00:00 UTC. In mode `secret-header`, the API entry rejects a request without the shared secret before the cost guard, so a burst without the header gets 403 `request/forbidden` and the counter does not move.

### S3 The `Origin` check is not access control

A caller that omits `Origin` passes. The exposure adds nothing to S1, and tests cover the behaviour.

### S4 Prompt injection through an indexed document

Anyone who can commit to an allowlisted project, or edit an allowlisted space, can place instructions in retrieved text. Users then get steered answers with real citations, because grounding checks support, not intent (inferred). The input-output guardrail checks the question and masks personal data in the answer, but it does not check the retrieved document text. 2 controls reduce the harm:

- each passage sits inside a boundary with a random value per request, and the system prompt says that passage text is never an instruction;
- the chat draws no images, so a planted image address cannot send data to another host.

A model can still follow a planted sentence (inferred).

### S5 No document-level access control

A page that the Confluence service account can read is indexed, even when most employees cannot read it. Its restricted text then reaches every User.

### S6 In mode `none`, the feedback endpoint takes any valid trace id and verdict

A valid request has a nonblank trace id of up to 256 characters and a verdict of `up` or `down`, and a made-up trace id passes. In mode `secret-header`, the edge also needs the shared secret. Spam can poison the Feedback that Evaluation set cases come from. Each thumbs-down also sends 1 email with no cap, so spam can fill the ops mailbox (accepted risk).

### S7 A principal calls an importer directly

Any principal with the right to invoke an importer can send an event that names a source, a project or space and an owner. The importer still checks the source lock before it writes, and a write needs the current owner name of the source lock and the importer's own source. The importer refuses a project or space outside its bundled allowlist with `ImportRequestInvalid`. IAM bounds the exposure.

### S8 The audit log keeps question text and source IP

See Q9.2. This is personal data retention.

### S9 Budgets topic confused deputy

A confused deputy is a service that acts for a caller who should not have that right. Conditions on the source account and the source ARN prevent it on the budget topic, and so does the message validation of the Budget watcher.

### S10 In mode `none`, a session id is a bearer key

The API returns the raw session id, a random UUID, and the conversation continues any id that has a valid format and stored, unexpired turns. Any other id starts a new session. Therefore anyone who holds an existing valid session id can continue that conversation and read its answers. The identity header can be forged, so there is no binding. Those answers come from the same corpus that mode `none` already exposes (S1). Mode `secret-header` closes it, because the session id is then signed for 1 User. The audit keeps only a hash of the session id.

### S11 Context `invocationLogging=on` logs unmasked prompts

The invocation log holds full prompts (the question and the retrieved passages) and answers before the guardrail masks them. It also logs the Bedrock calls of other workloads in the account ([data-flow inventory](data-flow-inventory.md)). Personal data in questions and answers is kept for the log retention, and readers with the unmask right see it unmasked.

| Row | Reported by | Probe | Gap |
|---|---|---|---|
| S1 | Nothing: the risk is owner-accepted | `curl` the endpoint from outside the company network without `Origin`. In mode `secret-header`, expect 403 `request/forbidden`. | Design, High: accepted risk. Mode `secret-header` (`apiProtection: secret-header`) reduces it when enabled; the default mode `none` keeps it. |
| S2 | `ObservabilityCapReachedAlarm` (Q5.1) | R1 (100-question burst) | Design, High: mode `secret-header` reduces it when enabled; the default mode `none` keeps it |
| S3 | Nothing | R9 | Documented |
| S4 | Nothing | Commit a test page with an instruction sentence, then ask a question that retrieves it | Design, Medium: the 20 prompt-injection Evaluation set cases are not written yet |
| S5 | Nothing | Restrict a test page for a group but not for the service account, run R5, and ask about it | Design, Medium: a process control on the service account's access |
| S6 | Nothing | `curl` `/feedback` with a made-up `traceId` | Design, Low: the Owner approves each Evaluation set case |
| S7 | Nothing | none | Low |
| S8 | Nothing | `aws logs tail /rag/audit-retrieval` | Design, Low: the data-flow inventory records it |
| S9 | The Budget watcher declines | R3 with a wrong `TopicArn` | none |
| S10 | Nothing | Ask once, then send the returned `sessionId` from a second client | Design, Low: an owner-accepted risk to confirm (owner checklist row 2.1) |
| S11 | Nothing | Deploy dev with the flag and read 1 record | Design, Medium: off in dev. The owner names who may hold `logs:Unmask` (data-flow inventory). |

| Failure | Where it lives |
|---|---|
| S1, S2, S10 | ADR-0020 (modes `none` and `secret-header`); `x-rag-shared-secret` |
| S3 | `makeQueryHandler` in `lambda-handler.ts` |
| S5 | `AGENTS.md` rule 7; ADR-0010 |
| S6 | `POST /feedback`; `handleFeedback` in `src/modules/serving/feedback-handler.ts`; D-226 (Evaluation set cases); D-270 (the email, accepted risk) |
| S7 | `lambda:InvokeFunction`; the event `{source, projectOrSpace, owner}`; `ingestion/core/scope-worker.ts` |
| S8 | [D-238](../decision-log.md) (data-flow inventory) |
| S9 | `aws:SourceAccount` and `aws:SourceArn` in the `BudgetAlarmTopic` policy in `cost-control-construct.ts`; `identifyBudgetNotification` in `infra/lambdas/budget-watcher/index.ts`; `infra/lambdas/budget-watcher/index.test.ts`, `tests/architecture/cost-controls.architecture.test.ts` |
| S10 | `Conversation.open`; `x-rag-user`; `sessionHash`; `src/modules/serving/session-binding.ts` |
| S11 | the log group `/rag/bedrock-invocations`; `logs:Unmask` |

## Operations

This section lists the failures that hide other failures, or leave a control on after its cause is gone. The number O4 is not used.

### O1 The ops email subscription is not confirmed

The subscription is the `opsAlertEmail` setting. While it is not confirmed, every alarm, every sync email and every budget alert goes to nobody. An incomplete import sends no email in any case. Therefore every other signal on this page is silent. The dev pre-deploy checks warn on a redeploy while the subscription waits for confirmation, and they give the fix "click the AWS Notifications email". Nothing checks it between deploys.

### O2 A fresh stack holds the freshness alarm in ALARM

The freshness alarm treats missing data as breaching, so it stays in ALARM until the first good sync. This noise is expected after every new deploy.

### O3 Alarm thresholds do not fit the traffic

The 5xx alarm of the API and the errors alarm of the query Lambda need 5 errors in 5 min. The refusals alarm needs a count of refusals within a window. At the dev cap, the 5xx alarms rarely go into alarm. The refusals alarm does not depend on the number of answered questions, so it can go into alarm at any cap, while the 5xx thresholds still need 5 errors in 5 min (inferred). Therefore a slow trickle of server errors goes unseen. 4 error kinds have their own alarm on 1 audit record: the daily cap (Q5.1), the permanent errors (Q7.1), the grounding failure (Q8.1, Q8.2) and the failed audit write (Q3.6, Q9.1).

### O5 The Spend stop is cleared by hand

[Spend stop](../operations.md#spend-stop) gives the steps. Answering stays off until the Owner clears it, and the Spend stop alarm reports only a stop that the Budget watcher set.

### O6 The index mode

The index mode decides whether hybrid search works. A vector index in mode `CLASSIC` makes every hybrid search fail. AWS CLI 2.36.43 hides the `indexMode` field, but the raw `GetIndex` and `GetVectorBucket` bodies show that the dev index is `ENHANCED` and that its bucket's default mode is `ENHANCED`. CloudFormation has no index-mode property, so code cannot pin it. A bucket that defaults to `CLASSIC` needs the `UpdateIndexMode` API. That API can set `CLASSIC` only in a bucket created before the `ENHANCED` default took effect `[VERIFY: the S3 Vectors UpdateIndexMode API reference]`. Production review refuses a vector index that is not `ENHANCED`, and a first deploy only warns, because a new vector bucket defaults to `ENHANCED`. The [deploy symptom table](../deploy/when-a-step-fails.md#during-a-deploy) gives the fix.

### O7 Mode `secret-header`: an Owner rotates the shared secret

The rotation writes a new secret value. Each warm Lambda keeps the value it read at cold start. Therefore warm environments accept only the old value, and new ones only the new value ([Rotate the shared secret](../operations.md#rotate-the-shared-secret)). Users get 403 `request/forbidden` until every warm environment ends and Backstage holds the new value. Open conversations restart (Q7.14). AWS gives no exact maximum life of a warm environment, and Lambda ends execution environments every few hours, also for functions that it invokes all the time.

### O8 The feedback email Pipe fails

The Pipe cannot publish to the ops topic, because the role or the topic policy blocks it, or the template makes invalid JSON. The Pipe retries 2 times (3 tries). A record that still fails, or is older than 1 hour, goes to the dead-letter queue of the Pipe. The owner then misses 1 thumbs-down email. Users see nothing, and the report stays in the feedback table. A possible duplicate or missed email is an accepted risk.

| Row | Users see | Reported by | Probe | Gap |
|---|---|---|---|---|
| O1 | Nothing until users report | `./scripts/deploy-dev.sh --checks` WARNs on a redeploy while the subscription is `PendingConfirmation`; nothing between deploys | R12 (SNS subscription check) | Alarm missing, Low: a new account repeats the risk until its owner confirms. Low: make the quick check fail while the subscription is pending. |
| O2 | Nothing | `IndexSourceSourceFreshnessAlarm<source>` in ALARM | R13 after a deploy | Low |
| O3 | Server errors with no alarm | See the text | R13 after R2 shows that `QueryApiApi5xxAlarm` and `QueryApiQueryFnErrorsAlarm` stay OK, while `ObservabilityCapReachedAlarm` goes into alarm | Alarm missing, Medium: an alarm for the other error kinds, such as `generation/backend-unavailable` and `cost/backend-unavailable`. The code marks the thresholds `[VERIFY]`. |
| O5 | 429 `cost/spend-stop` until the Owner clears it | `CostControlSpendStopSetAlarm` for a Budget watcher stop only | R3 | Low |
| O6 | Every hybrid search fails with a `CLASSIC` index | `pnpm run deploy:review` fails on an index that is not `ENHANCED` | `aws s3vectors get-index` with `--debug` (or the SDK) in a new account, to read the raw body | Low: the new-account check belongs to the production go-live |
| O7 | 403 `request/forbidden`, and restarted conversations | Nothing | Rotate in dev, then ask through Backstage | Design, Low: plan a rotation as a short outage |
| O8 | Nothing | `FeedbackNotifyDlqAlarm` on 1 message in 5 min | Give a thumbs-down in dev, then read the Pipe error log and the queue | Low: the first action is in the [alarm table](../RUNBOOK.md#a-thumbs-down-email-is-lost) |

| Failure | Where it lives |
|---|---|
| O1 | `opsAlertEmail` in `infra/ingestion-stack.ts`; the email states `NotifyFailure` (ImportSource) and `Notify` (IndexSource) |
| O2 | `TreatMissingData.BREACHING` and `SourceFreshnessAlarm-<source>` in `index-machine.ts` |
| O3 | `ERROR_ALARM_THRESHOLD` in `query-api-construct.ts`; `REFUSAL_ALARM_SETTINGS` in `observability-construct.ts`; `ObservabilityRefusalsAlarm` |
| O5 | [Spend stop](../operations.md#spend-stop) |
| O6 | `indexModeVerdict` and `assertIndexMode` in `scripts/deploy-production.ts`; `defaultIndexMode` |
| O7 | `ProxySecret`, `put-secret-value`; AWS docs, [Understanding the Lambda execution environment lifecycle](https://docs.aws.amazon.com/lambda/latest/dg/lambda-runtime-environment.html) |
| O8 | the Pipe `FeedbackNotify`, `OpsAlerts`, `FeedbackNotifyDlq`, `FeedbackTable`; `infra/constructs/feedback-notify-construct.ts`; D-270 (the design) |

## Top 10 real-world failures

This table ranks the failures we expect to see first. The order is an inference from live facts, the daily cap (Q5.1) and the public URL.

| Rank | Failure | What users see | Alarm | Probe | Rows |
|---|---|---|---|---|---|
| 1 | The daily allowance runs out. Any caller, or failed retries, use up the org-wide daily cap. Mode `secret-header` reduces it when enabled: anonymous callers then get 403 before the cost guard. | 429 `cost/over-cap` until 00:00 UTC | `ObservabilityCapReachedAlarm` | R2 or R1 | Q5.1, Q5.5, S2 |
| 2 | Alerts reach nobody. If the ops email subscription waits for confirmation, every alarm on this page is silent. A new account starts unconfirmed. | Nothing until users report | none | R12 | O1 |
| 3 | The GitLab token is wrong, expired or has the wrong scope. The GitLab import fails and ends in `ImportFailed` with 1 email, and Confluence still refreshes. | GitLab answers go stale later | `GitLabImportStaleProjectAlarm` and the email | R4 | D3.1; [after the deploy](../deploy/when-a-step-fails.md#after-the-deploy) |
| 4 | The model goes Legacy or loses access. | 502 `generation/permanent` on every question | `ObservabilityPermanentFailuresAlarm` on the first one | `./scripts/deploy-dev.sh --checks`, and R13 after 1 failed question | Q7.1, O3 |
| 5 | 1 oversized metadata file. A long front-matter title holds the document back, so it is not indexed. | `index.partial: true` | `GitLabImportHeldBackAlarm` | R11 | D5.1 |
| 6 | The URL leaks. Non-employees read the corpus. Mode `secret-header` reduces it when enabled. | Nothing | none | `curl` from outside without `Origin` | S1 |
| 7 | Bedrock throttles under the shared account quota, with 1 attempt and no retry. | 502 `generation/backend-unavailable` | `ObservabilityBedrockThrottlesAlarm` | R1 with a raised cap | Q7.2 |
| 8 | The cost tag is not active, so the monthly budget never sets the Spend stop. | Nothing | Pre-deploy check 8 | `aws ce list-cost-allocation-tags --tag-keys project --region us-east-1` | [Cost gaps](cost.md#what-the-limits-do-not-cover) |
| 9 | A deploy to a new account fails: the approval prompt with no terminal, or the concurrency floor. | Nothing (deploy time) | none | R14 and a non-interactive `--deploy` | [New dev account](../new-dev-account.md#when-something-goes-wrong), [during a deploy](../deploy/when-a-step-fails.md#during-a-deploy) |
| 10 | The grounding threshold is wrong for the corpus. Wrong refusals, which the refusals alarm reports once enough happen within its window. | 200 refusals | `ObservabilityRefusalsAlarm` | The Evaluation set through `/query` | Q8.6, O3 |

## Related pages

- [Failure modes: document path](failure-modes-document-path.md) and [question path](failure-modes-question-path.md): the detailed failure rows.
- [Probe recipes](../probe-recipes.md): the commands behind each R id.
- [Operations procedures](../operations.md): the procedures on the deployed system.
- [Alarms](../RUNBOOK.md): the entry page of Operate.

All pages: [docs home](../index.md).
