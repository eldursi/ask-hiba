# Personal data and retention

In order to answer questions about personal data, retention and EU residency, we list every kind of data the system stores, where it lives and how long it stays. We took the retention values and names from the code and the infrastructure files of this repository, except the rules on deletion, readers, approval and unmasking in the last section, which come from a recorded decision that the last section links. The retention values are the values set in the code, not measured values, and the names are CDK construct IDs (the names used in the code), to which CloudFormation adds the stack prefix and a hash to form the real name of each resource.

## Where personal data goes

In the diagram, a red border marks a store that holds personal data, and a blue border marks data in transit to a service that this repo does not store.

??? example "Where personal data goes"

    ```mermaid
    %%{init: {"flowchart": {"wrappingWidth": 200, "nodeSpacing": 30, "rankSpacing": 30}}}%%
    flowchart TD
      Q(["Question from the reader"]) --> L["Query Lambda, eu-west-1"]
      L --> A["Audit log: question and source IP, 1 month"]
      L --> B["Bedrock, EU Regions: prompt and answer, not stored by this repo"]
      L --> RR["Bedrock Rerank, eu-central-1: question and passages, only with rerankerModelArn"]
      L --> F["Feedback table: verdict and comment, no source IP, 30 days"]
      F --> E["Thumbs-down email to the alarm inbox: comment, kept by the inbox"]
      L --> C["Conversation table: last questions and answers, unreadable after 24 h, deleted later"]
      B --> I["Invocation log, only if invocationLogging=on: 1 month"]
      classDef personal stroke:#c53030,stroke-width:3px
      classDef transit stroke:#2b6cb0,stroke-width:3px
      class A,F,I,E,C personal
      class B,RR transit
    ```

## EU residency

EU residency means the data stays in the EU. For each call, the table below gives the Region it runs in. An inference profile is a setting that lets Bedrock pick a Region for a call, and a reranker is a model that puts the found passages in a better order.

| Call or resource | Region(s) | When | Decision |
|---|---|---|---|
| Both stacks (groups of AWS resources) | eu-west-1 | Always | `assertEuWest1`, rule 1 of `AGENTS.md` |
| Model calls | Any EU Region of the `eu.` profile; not strictly eu-west-1 | Always: `eu.` inference profiles, or application profiles whose destination Regions the deploy check accepts | `assertEuModelArn`, `infra/model-region-check.ts` |
| Question embedding and `QueryVectors` (question text) | eu-west-1: the Knowledge Base's own embedding model and the S3 Vectors index | Always (the only retriever, D-235) | `infra/retrieval-stack.ts` |
| Rerank (question text and retrieved passages) | eu-central-1: the only EU Region with Rerank | Only with context `rerankerModelArn` set (no default) | Rerank is not in eu-west-1 (note A) |
| Grounding guardrail (question, answer, cited passages) | eu-central-1, eu-west-1, eu-west-3 or eu-north-1 | Always: the Standard tier needs the EU guardrail profile `eu.guardrail.v1:0` (D-291) | Standard grounding is not available without a profile |
| Input-output guardrail (question, answer) | Another EU Region is possible | Context `guardrailTier=standard`: the EU guardrail profile `eu.guardrail.v1:0` | The default `classic` keeps it in eu-west-1 |
| Bedrock model invocation logging | eu-west-1, log group `/rag/bedrock-invocations` | Only with context `invocationLogging=on` (opt-in; off by default) | Opt-in (note B) |

Notes on the table:

- A. The production config accepts the reranker settings, but the production model Region check does not resolve the reranker ARN.
- B. The invocation logging construct writes the log group, which the row "Bedrock model invocation logs" below describes. An account setting can exist outside this repo. In the dev account, `GetModelInvocationLoggingConfiguration` in eu-west-1 returned no configuration. `[VERIFY: read it in the production account.]`

| Note | Code |
|---|---|
| A | `infra/model-region-check.ts` |
| B | `InvocationLoggingConstruct` in `infra/constructs/invocation-logging-construct.ts`, wired in `infra/retrieval-stack.ts` |

## Inventory

| Data class | Where it lives (construct, Region) | Retention as configured | Writes | Reads |
|---|---|---|---|---|
| Question text (`queryText`) | Audit record in log group `/rag/audit-retrieval` (`AuditLogGroup`, `RagRetrievalStack`, eu-west-1); in transit to Bedrock (note 17) | 1 month (`RetentionDays.ONE_MONTH`) | Query Lambda role (`QueryFn`, `AuditLogGroup.grantWrite`) | Only the Owner's AWS role (D-236) |
| Answers | Returned to the User. The audit record holds no answer text (note 1). The answer text is also kept in `ConversationTable` (next row). | Not stored apart from `ConversationTable`; the audit fields follow the 1-month rule | Query Lambda | The User |
| Conversation questions and answers | DynamoDB `ConversationTable` (`RagRetrievalStack`, eu-west-1): the last questions and answers of each session (`conversationWindowTurns`), with the question, the answer and the cited passages (notes 15 and 16) | `ttl` 24 hours after the latest write (`DynamoConversationStore`); no point-in-time recovery (note 16) | Query Lambda (`PutItem` only) | Query Lambda (`GetItem` only), for the next follow-up; no `Query` or `Scan` |
| Feedback comments | DynamoDB `FeedbackTable` (`RagRetrievalStack`, eu-west-1) (note 2) | `ttl` 30 days at write (`DynamoFeedback`, `RETENTION_SECONDS`); TTL deletion is asynchronous, so items can outlive 30 days | Query Lambda (`PutItem` only) | Only the Owner's AWS role, through the console or when collecting new Evaluation set cases (D-238); the Pipe `FeedbackNotify` for the thumbs-down email (note 3) |
| Citation snippets | Returned in the response; the text lives in the corpus bucket and the vector index, and a copy sits in `ConversationTable` (notes 4 and 16) | Corpus copy: not stored outside the corpus. Conversation copy: as the conversation row | Query Lambda | The User |
| Source copies in S3 | `CorpusBucket` (`RagIngestionStack`, eu-west-1), prefixes `gitlab/` and `confluence/`; SSE-S3, public access blocked, SSL enforced (note 5) | Versioned; old versions 30 days (note 6) | GitLab and Confluence importer Lambdas and their cleanup Lambdas (`GitLabImport`, `ConfluenceImport`, both `ImporterLambda`) | Same Lambdas, and the Knowledge Base role (`S3VectorsKb/KbRole`, read on the indexed prefixes) |
| Vectors and chunk text | S3 Vectors bucket and index plus the Knowledge Base `rag-s3v-kb` (`S3VectorsKbConstruct`, eu-west-1) | None; follows the source objects through the ingestion job. Removal policy follows the stack. | Knowledge Base ingestion job (`KbRole`) | Query Lambda through `QueryVectors` |
| Metadata files | Metadata objects beside each document under `gitlab/` and `confluence/` in `CorpusBucket` (`ingestion/core/metadata.ts`) | Same as the source copies; deleted with their document | Importer Lambdas | Knowledge Base role |
| State files | One object per project or space under `ingestion-state/<source>/` in `CorpusBucket`, outside every indexed prefix; no document text, no title and no user data (note 18) | No TTL; the 30-day rule for old versions applies; cleanup deletes the file of a project or space that left the allowlist | Importer Lambdas and the cleanup Lambda; each source writes only its own prefix | The same Lambdas |
| Source lock and last complete sync | DynamoDB SystemStateTable (CDK id `FreshnessTable`): the [source lock](../domain-model.md) `lock#<source>` and the Last complete sync | The source lock carries a fixed `lockExpiresAt`; a run deletes it when releasing is safe, and otherwise it stays for the next schedule (note 19) | The sync machines and their Lambdas (note 19) | The acceptance Lambda; `FinaliseResult`; the query Lambda reads the source records before each answer |
| Index requests | SQS queue `IndexSource/Requests` (`index-machine.ts`): one message per source import. It holds 5 keys (source, import id, snapshot time, 2 booleans), no corpus text. | 14 days (`retentionPeriod`); the consumer deletes a message once it starts the run | ImportSource (`SendIndexRequest`) | The consumer Lambda (`IndexSource/Consumer`, `ingestion/handlers/index-consumer.ts`) |
| Audit records | Log group `/rag/audit-retrieval` (note 7) | 1 month | Query Lambda | Humans with CloudWatch Logs read access; the metric filters and dashboard in `ObservabilityConstruct`; the Owner's weekly saved query "RAG unanswered questions", read in the console only. Only the Owner's AWS role reads the log group (D-236). |
| Cost counter and Spend stop | DynamoDB SystemStateTable (`RagIngestionStack`): `count#<date>`, `spend-stop` | `ttl`; daily counters expire after 2 days (`COUNTER_TTL_DAYS`, `src/implementations/dynamo/dynamo-cost-guard.ts`) | Query Lambda, only keys `count#*`; Budget watcher Lambda (`CostControl`), only `spend-stop` | Query Lambda |
| Model prompts and completions at Bedrock | Sent from the query Lambda to Bedrock; the model call runs in an EU Region through the `eu.` profile (note 8) | Not stored by this repo unless `invocationLogging=on`; Bedrock keeps no invocation log unless the account enables one | Query Lambda role | Bedrock service |
| Bedrock model invocation logs | Off by default, and off in dev. Only with `invocationLogging=on`: log group `/rag/bedrock-invocations` (`InvocationLoggingConstruct`, `RagRetrievalStack`, eu-west-1) (note 9) | 1 month (`RetentionDays.ONE_MONTH`); KMS key with rotation; a data protection policy masks (note 10) | Bedrock, through the `DeliveryRole` (only Bedrock in this account can assume it) | Humans with CloudWatch Logs read access (masked unless they hold `logs:Unmask`). Only the Owner's AWS role holds `logs:Unmask` (D-236). |
| Answer-quality Eval judge data | Only when an Owner runs `pnpm run eval:score --judge agentcore` (note 11) | Not stored by this repo. AWS retention of on-demand `Evaluate` input `[VERIFY: AWS docs do not say; needs an AWS answer]`. | `eval/score-cli.ts` with Owner credentials (`bedrock-agentcore:Evaluate`) | Owner |
| CloudWatch logs (operational) | One log group per Lambda and state machine (`opsLogGroup`, `infra/constructs/log-retention.ts`): query, importers, cleanup, consumer, acceptance, finalise Lambdas, Budget watcher, the 2 sync machines (level ERROR), the Pipe `FeedbackNotify` (level ERROR, without the record: no `traceId`, comment or IP), KB logs | 1 month, `DESTROY` | The function or service itself | Humans with CloudWatch Logs read access |
| Scheduled evaluation results | Only with `--context evalSchedule` (dev): log group `RunnerLogs` (`EvaluationScheduleConstruct`, `RagRetrievalStack`, eu-west-1). Each run logs one `eval-run` line with every Evaluation set Question's answer text, citation snippets and audit record (`infra/lambdas/eval-runner/index.ts`) | 1 month, `DESTROY` (`opsLogGroup`) | The eval runner Lambda | Humans with CloudWatch Logs read access |
| Dead-letter queues | 3 SQS queues that hold messages that could not be processed, none with corpus or feedback text (note 20) | 14 days each (`retentionPeriod`) | EventBridge Scheduler, SQS and the Pipe `FeedbackNotify`, each after its retries (note 20) | Owner |
| Secrets | Secrets Manager: `GitlabToken`, `ConfluenceToken`, and `ProxySecret` in `secret-header` mode | Until replaced; `removalPolicy` follows the stack | Owner by `put-secret-value`; CDK for the first `ProxySecret` value | Importer Lambdas; the query Lambda for `ProxySecret` |

## Notes on the inventory

### 1. Answers

The audit record holds the outcome, the cited page URLs (or the S3 URI when a page has no `url`), the context usage, the retrieved keys and the steps, but not the answer text. Before the answer is returned, the input-output guardrail masks 6 types of personal data in it. We do not mask names, emails, phone numbers and usernames, so those values from the corpus appear in answers.

| What | Where it lives |
|---|---|
| Audit fields | `citedUris`, `retrievedSources`, `steps` |
| Decision on the mask | [D-125](../decision-log.md#d-125) |

### 2. Feedback item

An item holds the trace id, the verdict, a timestamp, and an optional category and comment, and it holds no source IP. The category is one of 4 fixed keys and is allowed only with the verdict `down`. It holds no free text, and it has the same table and the same 30-day `ttl` as the comment.

| What | Where it lives |
|---|---|
| Decision | D-268 |
| Fields | `traceId`, `category` (`not-factually-correct`, `outdated`, `missing-source`, `other`), `comment` |

### 3. Feedback notification

The Pipe `FeedbackNotify`, an EventBridge Pipe that reads the DynamoDB stream of the feedback table (DynamoDB keeps the stream for 24 hours), sends one email for each thumbs-down report to the address behind the ops topic, which we call the alarm inbox. The email copies 4 fields from the item into the body as JSON: the trace id, the timestamp, the category and the comment. It never copies the question text, and there is no SMS. The email is a copy outside the 30-day rule: it sits in an inbox this repo does not control, and it cannot be edited later. There is no daily cap counter.

The pipe error log (level ERROR) holds the error, not the record. A failed record leaves only its stream position in the dead-letter queue, which keeps it for 14 days `[VERIFY]`. The EventBridge Pipes pages on error handling and on DynamoDB stream sources say that a stream source can send failed events to an SQS dead-letter queue, but they do not say whether the message holds the record or only its position. One forced pipe failure in dev and a read of the queue message would confirm it.

To see the flow of a thumbs-down to the alarm inbox, read [Feedback emails](../RUNBOOK.md#feedback-emails).

| What | Where it lives |
|---|---|
| Decision | D-270 |
| Resources | the Pipe `FeedbackNotify`, `FeedbackTable`, `OpsAlerts`, `FeedbackNotifyDlq` |
| Fields | `traceId`, `timestamp`, `category`, `comment` |
| AWS documentation | [error handling](https://docs.aws.amazon.com/eventbridge/latest/userguide/eb-pipes-error-troubleshooting.html), [DynamoDB sources](https://docs.aws.amazon.com/eventbridge/latest/userguide/eb-pipes-dynamodb.html) |

### 4. Citation snippets

The audit record stores source URIs, because a snippet would copy document text into a second store.

| What | Where it lives |
|---|---|
| Audit record | `src/modules/interfaces/audit-log.ts` |

### 5. Confluence pages

We store them as rendered HTML, so a user mention appears as the person's display name.

### 6. S3 retention

The current object stays until the SHA-checked sync deletes it (a removal marker). An overwritten or deleted object then stays as an old (noncurrent) version for 30 days, so a withdrawn document is fully gone from S3 only 30 days after that deletion. The removal policy is `RETAIN` in production, and `DESTROY` with `autoDeleteObjects` in dev.

| What | Where it lives |
|---|---|
| Old version expiry | `noncurrentVersionExpiration` |

### 7. Audit fields

We treat the whole audit log group as personal data, because a User can type personal data into a question, and in mode `none` anyone with the URL can call the API.

- About the question, the record holds a timestamp, the source IP, the Question text, the outcome, the status, the Trace
  id, the cited URIs, the retrieved keys, the steps, the latency in ms and the context usage percent.
- About the session, a question in a conversation adds a SHA-256 hash of the session id, a flag for a restarted session and a flag
  for an owner mismatch, which means that a user other than the one who started the session sent its id. We never store the raw id. The record also holds 2 more flags with no text: whether the retrieval fell back from hybrid (keyword plus vector) search to vector-only search, and whether the session save failed.
- About errors, the record holds the name of the error and a note that says why API Gateway refused the request. The error detail
  field holds the internal failure text that the response withholds: the raw AWS error message, which can name an account
  id, a role ARN or a Knowledge Base id. A separate status-read failure field holds the raw AWS error message when the
  index age cannot be read, and answering continues with an unknown age.

| What | Where it lives |
|---|---|
| Audit fields | `retrievedSources`, `steps`, `sessionHash`, `sessionRestarted`, `sessionOwnerMismatch`, `hybridFallback`, `sessionSaveFailed`, `errorKind`, `note`, `errorDetail`, `indexReadError`, `latencyMs`, `contextUsagePercent` |

### 8. Bedrock calls

Each question makes one call that embeds the question. An optional rerank call follows in eu-central-1, with the question and the passages, and only when a reranker is configured. Then one call generates the answer, and the input-output guardrail runs in that same call. A follow-up adds one more generation call that rewrites the question with the earlier questions and answers. Every answer also goes to the guardrail grounding check, and the Non-answer check sends the question and the answer to a generation call.

| What | Where it lives |
|---|---|
| Calls and settings | `InvokeModel`, `Rerank`, `rerankerModelArn`, `Converse`, `ApplyGuardrail`, `BedrockNonAnswerCheck` |

### 9. Invocation log content

The log is off in dev because it cannot be limited to this app. The setting is one per account and Region, so it also logs the Bedrock calls of other workloads in that account. Each record holds the full prompt (question and retrieved passages) and the answer before the guardrail masks them, plus token counts.

### 10. Invocation log masking

The data protection policy masks names, emails, addresses, IP addresses, UK phone and national insurance numbers, card numbers and keys for readers without `logs:Unmask`. Masking starts at ingestion and is not retroactive.

### 11. Eval judge data

The judge is off by default, and CI does not run it. For each answered Evaluation set case, the scorer sends the question, our answer and the cited passages (the sample corpus) to the AgentCore evaluation as 3 hand-built spans. It then makes 4 calls per case: Faithfulness, Correctness, ResponseRelevance and Refusal.

The scorer calls eu-west-1, and the built-in Eval judges run in 6 EU Regions. The call returns the scores, labels and explanations in its response, and the scorer prints them and writes no file. The results page says that online evaluation results go to CloudWatch Logs and metrics, but it does not say what AWS keeps after an on-demand `Evaluate` call `[VERIFY]`.

| What | Where it lives |
|---|---|
| Code and call | `eval/agentcore-judges.ts`, `Evaluate` |
| Online results log group | `/aws/bedrock-agentcore/evaluations/results/<online-evaluation-config-id>` |
| AWS documentation | [judge Regions](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/evaluations-cross-region-inference.html), [results page](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/results-and-output.html) |

### 12. Session storage in the browser

The browser keeps the session value and the questions and answers it shows in memory only, and nothing goes into browser storage. No conversation is stored at Bedrock, and the system does not use `RetrieveAndGenerate` sessions.

### 13. "New conversation"

The button in the widget only stops using the session. It does not delete the item in `ConversationTable`, and the item expires by TTL.

### 14. Session readers

In mode `secret-header` the session belongs to one signed-in User. The User gets a signed session id, not the raw id, and a signed session id that another User sends starts a new session. In mode `none` the identity header can be forged. There, per-user session privacy is impossible: whoever holds the id can continue the conversation. The backend plugin never logs the session value. These rules apply to the `ConversationTable` session id.

| What | Where it lives |
|---|---|
| Decisions | [D-122](../decision-log.md#d-122), [ADR-0020](../adr/0020-the-api-is-public-unless-a-shared-secret-header-protects-it.md) |

### 15. Conversation questions and answers

The table keeps one item per session with the last questions and answers (setting `conversationWindowTurns`). For each question, the item holds the question text and the final answer text with its `[n]` citation markers. This text is personal data, because a User can type personal data into a question. The stored question is the original text, not the rewritten one. The table uses the default DynamoDB encryption. A failed save serves the answer and sets `sessionSaveFailed` on the audit record.

### 16. Cited passages in the conversation

An answered question stores the raw text of its cited passages: at most 5 per question, for the last 3 answered questions, 60,000 bytes in all, and at most 300,000 bytes for the whole item. The next follow-up sends at most 5 distinct earlier passages to the model (newest question first), and the guardrail grounding check receives only the passages the new answer cites.

Each write sets `ttl` again, so a conversation that keeps citing a passage keeps it. There is no absolute limit, and no removal when the source page is withdrawn. We accept this for an internal tool. A read ignores an expired, missing or invalid `ttl`, so the next question starts a new session, and TTL deletion is asynchronous. A page withdrawn from the corpus stays in an active conversation until that expiry.

| What | Where it lives |
|---|---|
| Decision | D-290 |
| Field | `earlierPassages` |

### 17. Other copies of the question

The question text is also kept in `ConversationTable` (row "Conversation questions and answers") and, with `evalSchedule`, in `RunnerLogs` (row "Scheduled evaluation results"). Those rows give their own retention and readers, and the row "Question text" covers the audit record only.

### 18. State files

The file holds paths, ids, content hashes (SHA-256), S3 ETags (the version tags that S3 gives each object), versions, the documents the importer held back and the reason for each, failure records, the point where a paused listing resumes, and the owner mark, which holds the Lambda invocation that works on the project or space and the time until which no other invocation can take it over.

| What | Where it lives |
|---|---|
| File | `ingestion-state/<source>/<URL-encoded project or space>.json` |
| Key | `stateKey` in `ingestion/core/state.ts` |
| Writes | `ImportBatch` calls |

### 19. Source lock writers

A run leaves the source lock in place after a timeout, an abort or an uncertain indexing result, for the next schedule. These steps write the lock. ImportSource is the state machine that imports a source, and IndexSource is the state machine that starts and follows the indexing job for an import. The acceptance Lambda is the Lambda of IndexSource that both state machines call to take the lock. It writes the lock when it accepts an import and when it hands the import to IndexSource. ImportSource writes it when it marks the import as draining and when it releases it. IndexSource writes it when it records the index job. FinaliseResult, the IndexSource step that handles the final outcome of the indexing job, writes it when it commits the result and deletes the lock.

| What | Where it lives |
|---|---|
| Acceptance Lambda, on accepting an import | `acquireImport` |
| Acceptance Lambda, on the hand-over to IndexSource | `acceptIndexRequest` |
| ImportSource steps | `MarkDraining`, `Release` |
| IndexSource step | `RecordIndexJob` |
| Finalise step | `FinaliseResult` |

### 20. Dead-letter queues

A dead-letter queue is a queue that holds messages that could not be processed. Each of the 3 queues catches one kind of failed message:

- The schedule queue holds a schedule event that EventBridge Scheduler could not deliver after its retries.
- The index request queue holds an index request that the consumer received 5 times without success.
- The feedback queue holds the stream position of a record that the Pipe could not deliver, after 2 retries or 1 hour (note 3). `[VERIFY: the Pipes docs do not describe the DLQ message body; needs one forced failure]`

| Queue | Where it lives |
|---|---|
| `ImportSource/ScheduleDlq` | `import-machine.ts` |
| `IndexSource/Dlq` | `index-machine.ts` |
| `FeedbackNotifyDlq` | `feedback-notify-construct.ts` |

### Who asked

No record holds the identity of a single user. The `x-rag-user` header from the Backstage plugin is a SHA-256 hash of the user entity ref, and the hash cannot be turned back into the user name. In mode `secret-header` the query Lambda reads `x-rag-user` to sign the session id, and it stores neither the header nor the signed session id.

## Deletion, access and review of sources

### How personal data is deleted

Deletion is by automatic expiry, and no request-based deletion exists. Audit records and operational logs expire after 1 month, feedback after 30 days, and conversation questions and answers 24 hours after the last question and answer. TTL deletion is asynchronous, so an item can outlive its expiry.

A withdrawn source document leaves the index when the next sync successfully indexes its deletion.

The urgent removal procedure deletes the source page, removes stored objects when required, starts a sync by hand and checks a new answer. To follow that procedure, read [Withdrawn content](../operations.md#withdrawn-content).

Existing conversations can keep cited passages until they expire.

### Who reads the data

Only the Owner's AWS role reads the audit logs, the feedback table and the corpus bucket. The repository does not define the role: the Deployer creates it as [3. Hand over](../deploy/hand-over.md#create-the-owners-aws-role) describes.

### Approval of indexed sources

Once a project or space is configured for import, nobody approves it again: no separate approval exists, and it stays indexed while it is configured for import.

### Who can unmask the invocation log

Only the Owner's AWS role holds `logs:Unmask`, for the Bedrock invocation logs. This repository enables the logs only when `invocationLogging=on` (row "Bedrock model invocation logs").

| What | Where it lives |
|---|---|
| Decision on deletion, readers, approval and unmasking | [D-236](../decision-log.md#d-236) |
| Decision on indexed sources | D-269 |
