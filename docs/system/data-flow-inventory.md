# Data-flow inventory

This page lists every kind of data the system stores, where it lives and how long it stays, so that the owner and the deployer can answer questions about personal data, retention and EU residency.
The owner answered every open item (see [Owner answers](#owner-answers)). We took every other cell from the code and the infrastructure files of this repository.

Two limits apply to the values on this page.

- The retention values are the values set in the code. They are not measured values.
- The names are CDK construct IDs, which are the names used in the code. CloudFormation adds the stack prefix and a hash to the real name of each resource.

Where it lives: `infra/ingestion-stack.ts`, `infra/retrieval-stack.ts`, `infra/constructs/`, `src/implementations/` and `ingestion/`. The owner's answers are recorded in [D-236](../decision-log.md#d-236).

## Where personal data goes

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 200, "nodeSpacing": 30, "rankSpacing": 30}}}%%
flowchart TD
  Q(["Question from the reader"]) --> L["Query Lambda, eu-west-1"]
  L --> A["Audit log: question and source IP, 1 month"]
  L --> B["Bedrock, EU Regions: prompt and answer, not stored by this repo"]
  L --> RR["Bedrock Rerank, eu-central-1: question and passages, only with rerankerModelArn"]
  L --> F["Feedback table: verdict and comment, no source IP, 30 days"]
  F --> E["Thumbs-down email to the alarm inbox: comment, kept by the inbox"]
  L --> C["Conversation table: last 6 turns, unreadable after 24 h, deleted later"]
  B --> I["Invocation log, only if invocationLogging=on: 1 month"]
  classDef personal stroke:#c53030,stroke-width:3px
  classDef transit stroke:#2b6cb0,stroke-width:3px
  class A,F,I,E,C personal
  class B,RR transit
```

A red border marks a store that holds personal data. A blue border marks data in transit to a service that this repo does not store. The rows below give the sources.

## EU residency

EU residency means the data stays in the EU. The table below states the Region or Regions of each call.
An inference profile is a setting that lets Bedrock pick a Region for a call. A reranker is a model that puts the found passages in a better order.

| Call or resource | Region(s) | When | Decision |
|---|---|---|---|
| Both stacks (groups of AWS resources) | eu-west-1 | Always | `assertEuWest1`, rule 1 of `AGENTS.md` |
| Model calls | Any EU Region of the `eu.` profile; not strictly eu-west-1 | Always: `eu.` inference profiles, or application profiles whose destination Regions the deploy check accepts | `assertEuModelArn`, `infra/model-region-check.ts`; ADR-0017 accepted risk 5 |
| Question embedding and `QueryVectors` (question text) | eu-west-1: the Knowledge Base's own embedding model and the S3 Vectors index | Always (the only retriever, D-235) | `infra/retrieval-stack.ts` |
| Rerank (Question text and retrieved passages) | eu-central-1: the only EU Region with Rerank | Only with context `rerankerModelArn` set (no default) | Rerank is not in eu-west-1 (note 1) |
| Grounding guardrail (question, answer, cited passages) | eu-central-1, eu-west-1, eu-west-3 or eu-north-1 | Always: the Standard tier needs the EU guardrail profile `eu.guardrail.v1:0` (D-291) | Standard grounding is not available without a profile |
| Input-output guardrail (question, answer) | Another EU Region is possible | Context `guardrailTier=standard`: the EU guardrail profile `eu.guardrail.v1:0` | The default `classic` keeps it in eu-west-1 |
| Bedrock model invocation logging | eu-west-1, log group `/rag/bedrock-invocations` | Only with context `invocationLogging=on` (opt-in; off by default) | Opt-in (note 2) |

1. The production config accepts the reranker settings, but the production model Region check does not
   yet resolve the reranker ARN (`infra/model-region-check.ts`).
2. `InvocationLoggingConstruct` (`infra/constructs/invocation-logging-construct.ts`, wired in
   `infra/retrieval-stack.ts`) writes the log group. See the row "Bedrock model invocation logs" below.
   An account setting can exist outside this repo. In the dev account, `GetModelInvocationLoggingConfiguration` in
   eu-west-1 returned no configuration. `[VERIFY: read it in the production account.]`

## Inventory

Each row is 1 kind of data, and the numbered notes under the table hold the detail.

| Data class | Where it lives (construct, Region) | Retention as configured | Writes | Reads |
|---|---|---|---|---|
| Question text (`queryText`) | Audit record in log group `/rag/audit-retrieval` (`AuditLogGroup`, `RagRetrievalStack`, eu-west-1); in transit to Bedrock. Also kept in `ConversationTable` (row "Conversation turns") and, with `evalSchedule`, in `RunnerLogs` (row "Scheduled evaluation results"); those rows give their own retention and readers. The retention and readers here cover the audit record. | 1 month (`RetentionDays.ONE_MONTH`) | Query Lambda role (`QueryFn`, `AuditLogGroup.grantWrite`) | Only the Owner's AWS role (owner rule, D-236). This repo defines no such role. |
| Answers | Returned to the User. The audit record holds no answer text (note 1). The answer text is also kept in `ConversationTable` (next row). | Not stored apart from `ConversationTable`; the audit fields follow the 1-month rule | Query Lambda | The User |
| Conversation turns | DynamoDB `ConversationTable` (`RagRetrievalStack`, eu-west-1): 1 item per session, the last 6 turns (setting `conversationWindowTurns`, 1 to 20). Each turn holds the question text and the final answer text with its `[n]` citation markers (note 15). An answered turn also holds the raw text of the passages it cited, capped (D-290; note 16) | `ttl` 24 hours after the latest write (`DynamoConversationStore`); an active conversation that keeps citing a passage keeps it longer, with no absolute limit (D-290). A read ignores an expired, missing or invalid `ttl`, so the next turn starts a new session. TTL deletion is asynchronous. No point-in-time recovery | Query Lambda (`PutItem` only) | Query Lambda (`GetItem` only), for the next follow-up. No `Query` or `Scan`. |
| Feedback comments | DynamoDB `FeedbackTable` (`RagRetrievalStack`, eu-west-1) (note 2) | `ttl` 30 days at write (`DynamoFeedback`, `RETENTION_SECONDS`); TTL deletion is asynchronous, so items can outlive 30 days | Query Lambda (`PutItem` only) | Owner through the console, or when collecting new Evaluation set cases. Only the Owner's AWS role reads it (D-238). An EventBridge Pipe reads the table stream and sends 1 email to `OpsAlerts` for each thumbs-down (D-270; note 3). |
| Citation snippets | Returned in the response; the text lives in the corpus bucket and the vector index (note 4). The cited passage text is also copied into `ConversationTable` (previous row, note 16) | Corpus copy: not stored outside the corpus. Conversation copy: as the conversation row, 24 h after the latest write, then deleted later by TTL. A page withdrawn from the corpus stays in an active conversation until that expiry (accepted, D-290) | Query Lambda | The User |
| Source copies in S3 | `CorpusBucket` (`RagIngestionStack`, eu-west-1), prefixes `gitlab/` and `confluence/`; SSE-S3, public access blocked, SSL enforced (note 5) | Versioned; old versions 30 days (note 6) | GitLab and Confluence importer Lambdas and their cleanup Lambdas (`GitLabImport`, `ConfluenceImport`, both `SourceImportConstruct`) | Same Lambdas, and the Knowledge Base role (`S3VectorsKb/KbRole`, read on the indexed prefixes) |
| Vectors and chunk text | S3 Vectors bucket and index plus the Knowledge Base `rag-s3v-kb` (`S3VectorsKbConstruct`, eu-west-1) | None; follows the source objects through the ingestion job. Removal policy follows the stack. | Knowledge Base ingestion job (`KbRole`) | Query Lambda through `QueryVectors` |
| Metadata files | Metadata objects beside each document under `gitlab/` and `confluence/` in `CorpusBucket` (`ingestion/core/metadata.ts`) | Same as the source copies; deleted with their document | Importer Lambdas | Knowledge Base role |
| State files | 1 object per project or space under `ingestion-state/<source>/<URL-encoded project or space>.json` in `CorpusBucket`, outside every indexed prefix (`stateKey`, `ingestion/core/state.ts`). The file holds paths, ids, content hashes (SHA-256), S3 ETags, versions, held-back and failure records, a paused listing and the owner mark. It holds no document text, no title and no user data | No TTL; the 30-day rule for old versions applies; cleanup deletes the file of a project or space that left the allowlist | Importer Lambdas and the cleanup Lambda (`ImportBatch` calls); each source writes only its own prefix | The same Lambdas |
| Source lock and last complete sync | DynamoDB SystemStateTable (CDK id `FreshnessTable`): the [source lock](../04_domain_model.md) `lock#<source>` and the Last complete sync | The source lock carries a fixed `lockExpiresAt`; a run deletes it when releasing is safe; after a timeout, an abort or an uncertain indexing result it stays for the next schedule | The acceptance Lambda (`acquireImport`, hand-over to IndexSource); the ImportSource native states `MarkDraining` and `Release`; the IndexSource native state `RecordIndexJob`; `FinaliseResult` (commit and delete) | The acceptance Lambda; `FinaliseResult`; the query Lambda reads the source records before each answer |
| Index requests | SQS queue `IndexSource/Requests` (`index-source-construct.ts`): 1 message per source import. It holds 5 keys (source, import id, snapshot time, 2 booleans), no corpus text. | 14 days (`retentionPeriod`); the consumer deletes a message once it starts the run | ImportSource (`SendIndexRequest`) | The consumer Lambda (`IndexSource/Consumer`, `ingestion/handlers/index-consumer.ts`) |
| Audit records | Log group `/rag/audit-retrieval` (note 7) | 1 month | Query Lambda | Humans with CloudWatch Logs read access; the metric filters and dashboard in `ObservabilityConstruct`; the Owner's weekly saved query "RAG unanswered questions", read in the console only. Only the Owner's AWS role reads it (owner rule, D-236). |
| Cost counter and Spend stop | DynamoDB SystemStateTable (`RagIngestionStack`): `count#<date>`, `spend-stop` | `ttl`; daily counters expire after 2 days (`COUNTER_TTL_DAYS`, `src/implementations/dynamo/dynamo-cost-guard.ts`) | Query Lambda, only keys `count#*`; Budget watcher Lambda (`CostControl`), only `spend-stop` | Query Lambda |
| Model prompts and completions at Bedrock | Sent from the query Lambda to Bedrock; the model call runs in an EU Region through the `eu.` profile (note 8) | Not stored by this repo unless `invocationLogging=on`; Bedrock keeps no invocation log unless the account enables one | Query Lambda role | Bedrock service |
| Bedrock model invocation logs | **Off by default, and off in dev.** Only with `invocationLogging=on`: log group `/rag/bedrock-invocations` (`InvocationLoggingConstruct`, `RagRetrievalStack`, eu-west-1) (note 9) | 1 month (`RetentionDays.ONE_MONTH`); KMS key with rotation; a data protection policy masks (note 10) | Bedrock, through the `DeliveryRole` (only Bedrock in this account can assume it) | Humans with CloudWatch Logs read access (masked unless they hold `logs:Unmask`). Only the Owner's AWS role holds `logs:Unmask` (owner rule, D-236). |
| Answer-quality Eval judge data | Only when an Owner runs `pnpm run eval:score --judge agentcore` (note 11) | Not stored by this repo. AWS retention of on-demand `Evaluate` input `[VERIFY: AWS docs do not say; needs an AWS answer]`. | `eval/score.ts` with Owner credentials (`bedrock-agentcore:Evaluate`) | Owner |
| CloudWatch logs (operational) | 1 log group per Lambda and state machine (`opsLogGroup`, `infra/constructs/log-retention.ts`): query, importers, cleanup, consumer, acceptance, finalise Lambdas, Budget watcher, the 2 sync machines (level ERROR), the Pipe `FeedbackNotify` (level ERROR, without the record: no `traceId`, comment or IP), API access logs, KB logs | 1 month, `DESTROY` | The function or service itself | Humans with CloudWatch Logs read access |
| Scheduled evaluation results | Only with `--context evalSchedule` (dev): log group `RunnerLogs` (`EvaluationScheduleConstruct`, `RagRetrievalStack`, eu-west-1). Each run logs 1 `eval-run` line with every Evaluation set Question's answer text, citation snippets and audit record (`infra/lambdas/eval-runner/index.ts`) | 1 month, `DESTROY` (`opsLogGroup`) | The eval runner Lambda | Humans with CloudWatch Logs read access |
| Dead-letter queues | 3 SQS queues, none with corpus or feedback text. `ImportSource/ScheduleDlq` (`import-source-construct.ts`) holds failed schedule events. `IndexSource/Dlq` (`index-source-construct.ts`) holds an index request that failed 5 receives. `FeedbackNotifyDlq` (`feedback-notify-construct.ts`) holds the stream position of a failed record (note 3) `[VERIFY: the Pipes docs do not describe the DLQ message body; needs 1 forced failure]`. | 14 days each (`retentionPeriod`) | EventBridge Scheduler, after its retries fail; SQS, after 5 failed receives of an index request; the Pipe `FeedbackNotify`, after 2 retries or 1 hour | Owner |
| Secrets | Secrets Manager: `GitlabToken`, `ConfluenceToken`, and `ProxySecret` in `secret-header` mode | Until replaced; `removalPolicy` follows the stack | Owner by `put-secret-value`; CDK for the first `ProxySecret` value | Importer Lambdas; the query Lambda for `ProxySecret` |

Notes on the table:

1. **Answers.** The audit record holds the outcome, the cited page URLs (or the S3 URI when a page has no `url`), the context usage, the retrieved keys and the steps. It does not hold the answer text.
   Before the answer is returned, the input-output guardrail masks 6 types of personal data in it. Names, emails, phone numbers and usernames are not masked, so those values from the corpus appear in answers. This is an owner decision ([D-125](../decision-log.md#d-125)).
   Where it lives: `citedUris`, `retrievedSources`, `steps`.
2. **Feedback item.** An item holds the trace id, the verdict, a timestamp, and an optional category and comment. It holds no source IP (D-268).
   The category is 1 of 4 fixed keys and is allowed only with the verdict `down`. It holds no free text, and it has the same table and the same 30-day `ttl` as the comment.
   Where it lives: `traceId`, `category` (`not-factually-correct`, `outdated`, `missing-source`, `other`), `comment`.
3. **Feedback notification.** A pipe reads the feedback table stream, which DynamoDB keeps for 24 hours. For each thumbs-down report it sends 1 email to the alarm inbox. The email copies 4 fields from the item into the body as JSON: the trace id, the timestamp, the category and the comment. It never copies the question text (owner decision; no SMS).
   The email is a copy outside the 30-day rule. It sits in an inbox this repo does not control, and it cannot be edited later. The owner accepts this. There is no daily cap counter.
   The pipe error log (level ERROR) holds the error, not the record (D-270).
   A failed record leaves only its stream position in the dead-letter queue for 14 days `[VERIFY]`.
   The EventBridge Pipes pages on error handling and on DynamoDB stream sources say that a stream source can send failed events to an SQS dead-letter queue. They do not say whether the message holds the record or only its position. Proof needs 1 forced pipe failure in dev and a read of the queue message.
   Where it lives: the Pipe `FeedbackNotify`, `FeedbackTable`, `OpsAlerts`, `FeedbackNotifyDlq`, the fields `traceId`, `timestamp`, `category` and `comment`,
   [error handling](https://docs.aws.amazon.com/eventbridge/latest/userguide/eb-pipes-error-troubleshooting.html),
   [DynamoDB sources](https://docs.aws.amazon.com/eventbridge/latest/userguide/eb-pipes-dynamodb.html).


    <div role="region" aria-label="A thumbs-down flows to the alarm inbox. Scroll horizontally to read the diagram." tabindex="0" style="overflow-x: auto;">
      <a href="../assets/slides/feedback-flow.png"><img src="../assets/slides/feedback-flow.png" alt="A thumbs-down flows to the alarm inbox" style="width: 1200px; max-width: none;"></a>
    </div>

    Scroll horizontally or open the image to read the diagram.

    [View the steps](../assets/slides/feedback-flow.gif)



4. **Citation snippets.** The audit record stores source URIs, because a snippet would copy document text into a second store.
   Where it lives: `src/modules/interfaces/audit-log.ts`.
5. **Confluence pages.** We store them as rendered HTML, so a user mention appears as the person's display name.
6. **S3 retention.** The current object stays until the SHA-checked sync deletes it (a removal marker). An overwritten or deleted object then stays as an old (noncurrent) version for 30 days. Therefore a withdrawn document is fully gone from S3 only 30 days after that deletion.
   The removal policy is `RETAIN` in production, and `DESTROY` with `autoDeleteObjects` in dev.
   Where it lives: `noncurrentVersionExpiration`.
7. **Audit fields.** The record holds a timestamp, the source IP, the Question text, the outcome, the status, the Trace id, the cited URIs, the retrieved keys and the steps. A conversation turn adds 3 fields: a hash of the session id, a flag for a restarted session and a flag for an owner mismatch. The hash is a SHA-256 of the session id, and we never store the raw id. Two more fields hold no text: whether the hybrid search fell back, and whether the session save failed. The record also holds the error kind, a note that says why the edge refused a request, the latency in ms and the context usage percent. The error detail field (`errorDetail`) holds the internal failure text that the response withholds: the raw AWS error message, which can name an account id, a role ARN or a Knowledge Base id. A separate status-read failure field holds the raw AWS error message when the index age cannot be read; answering continues with an unknown age.
   Where it lives: `retrievedSources`, `steps`, `sessionHash`, `sessionRestarted`, `sessionOwnerMismatch`, `hybridFallback`, `sessionSaveFailed`, `errorKind`, `note`, `errorDetail`, `indexReadError`, `latencyMs`, `contextUsagePercent`.
8. **Bedrock calls.** Each question makes 1 call that embeds the question. An optional rerank call follows in eu-central-1, with the question and the passages, and only when a reranker is configured. Then 1 call generates the answer, and the input-output guardrail runs in that same call. A follow-up adds 1 more generation call that rewrites the question with the earlier turns. Every answer also sends the grounding check. The Non-answer check sends the question and the answer to a generation call.
   Where it lives: `InvokeModel`, `Rerank`, `rerankerModelArn`, `Converse`, `ApplyGuardrail`, `BedrockNonAnswerCheck`.
9. **Invocation log content.** The log is off in dev because the owner found that it cannot be limited to this app. Each record holds the full prompt (question and retrieved passages) and the answer, **before** the guardrail masks them, plus token counts. The setting is 1 per account and Region, so it also logs the Bedrock calls of other workloads in that account.
10. **Invocation log masking.** The data protection policy masks names, emails, addresses, IP addresses, UK phone and national insurance numbers, card numbers and keys for readers without `logs:Unmask`. Masking starts at ingestion and is not retroactive.
11. **Eval judge data.** The judge is off by default, and CI does not run it. For each answered Evaluation set case, the scorer sends the question, our answer and the cited passages (the sample corpus) to the AgentCore evaluation as 3 hand-built spans. That makes 4 calls per case: Faithfulness, Correctness, ResponseRelevance and Refusal.
    The scorer calls eu-west-1, and the built-in Eval judges run in 6 EU Regions. The call returns the scores, labels and explanations in its response. The scorer prints them and writes no file.
    The results page says that online evaluation results go to CloudWatch Logs and metrics. It does not say what AWS keeps after an on-demand `Evaluate` call `[VERIFY]`.
    Where it lives: `eval/agentcore-judges.ts`, `Evaluate`,
    `/aws/bedrock-agentcore/evaluations/results/<online-evaluation-config-id>`,
    [judge Regions](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/evaluations-cross-region-inference.html),
    [results page](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/results-and-output.html).
12. **Session storage in the browser.** The browser keeps the session value and the turns it shows in memory only, and nothing goes into browser storage. No conversation is stored at Bedrock. The system does not use `RetrieveAndGenerate` sessions.
13. **"New conversation".** The button in the widget only stops using the session. It does not delete the item in `ConversationTable`, and the item expires by TTL.
14. **Session readers.** In mode `secret-header` the session belongs to 1 signed-in User ([D-122](../decision-log.md#d-122)). The User gets a signed session id, not the raw id, and a signed session id that another User sends starts a new session.
    In mode `none` the identity header can be forged. There, per-user session privacy is impossible: whoever holds the id can continue the conversation (ADR-0019).
    The backend plugin never logs the session value. These rules apply to the `ConversationTable` session id.
15. **Conversation turns.** Turn text is personal data, because a User can type personal data into a question. The stored question is the original text, not the rewritten one. The table uses the default DynamoDB encryption. A failed save serves the answer and sets `sessionSaveFailed` on the audit record.
16. **Cited passages in the conversation.** An answered turn stores the raw text of its cited passages: at most 5 per turn, for the last 3 answered turns, 60,000 bytes in all, and at most 300,000 bytes for the whole item. The next follow-up sends at most 5 distinct earlier passages to the model (`earlierPassages`, newest turn first). The grounding check receives only the passages the new answer cites.
    Each write sets `ttl` again, so a conversation that keeps citing a passage keeps it. There is no absolute limit, and no removal when the source page is withdrawn. We accept this for an internal tool (D-290).

Other notes:

- `ConversationTable` keeps question, answer and cited passage text for 24 hours after the latest turn. After that the item is unreadable, and DynamoDB TTL deletes it later.
- The audit log keeps the raw source IP and the Question text, and the Question text is the most sensitive field. A User can type personal data into a question, and the API is public (ADR-0019). Therefore we treat the audit log group as personal data. The field is described in `src/modules/interfaces/audit-log.ts`.
- Feedback keeps the free-text `comment` for 30 days. It stores no source IP.
- No record holds the identity of a single user. The `x-rag-user` header from the Backstage plugin is a SHA-256 hash of the user entity ref, and a hash is a one-way scramble of the real value.
- In mode `secret-header` the query Lambda reads `x-rag-user` to sign the session id. It stores neither the header nor the signed session id.

## Owner answers

The owner answered all 4 open items ([D-236](../decision-log.md#d-236)).

1. **Deletion SLA (answered).** Deletion is by automatic expiry, and no request-based deletion exists. Audit records and operational logs expire after 1 month, feedback after 30 days, and conversation turns 24 hours after the last turn. TTL deletion is asynchronous, so an item can outlive its expiry. A withdrawn source document leaves the index when the next sync successfully indexes its deletion. The urgent removal procedure deletes the source page, removes stored objects when required, starts a sync by hand and checks a new answer. Existing conversations can keep cited passages until they expire. The [RUNBOOK](../RUNBOOK.md#withdrawn-content) gives the procedure.
2. **Access role for humans (answered).** Only the Owner's AWS role reads the audit logs, the feedback table and the corpus bucket. No such role exists in this repo. The Deployer creates it.
3. **Source recertification (answered).** There is none. No separate approval exists, and a project or space stays indexed while it is configured for import (D-269).
4. **Who may hold `logs:Unmask` (answered).** Only the Owner's AWS role, for the Bedrock invocation logs. This repository enables the logs only when `invocationLogging=on` (row "Bedrock model invocation logs").
