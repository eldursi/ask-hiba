# Personal data and retention

HIBA stores or sends personal data to the places below, and each store keeps it for a set time. The retention values are the values set in the code, not measured values, and the names are CDK construct IDs, to which CloudFormation adds the stack prefix and a hash.

## Where personal data goes

In the diagram, a red border marks a store that holds personal data, and a blue border marks data in transit to a service that this repo does not store.

??? example "Where personal data goes"

    ```mermaid
    %%{init: {"flowchart": {"wrappingWidth": 200, "nodeSpacing": 30, "rankSpacing": 30}}}%%
    flowchart TD
      Q(["Question from the reader"]) --> BP["Backstage backend plugin"]
      BP --> GW["Query API, Amazon API Gateway"]
      GW --> L["Query Lambda, eu-west-1"]
      L --> A["Audit log: question and source IP, 30 days"]
      L --> B["Bedrock, EU Regions: prompt and answer, not stored by this repo"]
      L --> RR["Bedrock Rerank, eu-central-1: question and passages, when rerankerModelArn is set"]
      L --> F["Feedback table: verdict and comment, no source IP, 30 days"]
      F --> E["Thumbs-down email to the alarm inbox: comment, kept by the inbox"]
      L --> C["Conversation table: last questions and answers, unreadable after 24 h, deleted later"]
      B --> I["Invocation log, only if invocationLogging=on: 30 days"]
      classDef personal stroke:#c53030,stroke-width:3px
      classDef transit stroke:#2b6cb0,stroke-width:3px
      class A,F,I,E,C personal
      class B,RR transit
    ```

## EU residency

The table gives the Region of each call. An inference profile is a setting that lets Bedrock pick a Region for a call, and a reranker is a model that puts the found passages in a better order.

| Call or resource | Region(s) | When | Remark |
|---|---|---|---|
| Both stacks (groups of AWS resources) | eu-west-1 | Always | The stack code refuses another Region at synth |
| Model calls | Any EU Region of the `eu.` profile; not strictly eu-west-1 | Always: `eu.` inference profiles, or application profiles whose destination Regions the deploy check accepts | The synth check refuses an inference-profile ARN with a geography prefix other than `eu`, and the deploy check refuses a destination Region outside the EU |
| Question embedding and `QueryVectors` (question text) | eu-west-1: the Knowledge Base's own embedding model and the S3 Vectors index | Always (the only retriever) | |
| Rerank (question text and retrieved passages) | eu-central-1: the only EU Region with Rerank | On every question that returns passages, when context `rerankerModelArn` is set. The code has no default, and the deploys set it | Rerank is not in eu-west-1 (note A) |
| Grounding Guardrail (question, answer, cited passages) | eu-central-1, eu-west-1, eu-west-3 or eu-north-1 | Always: the Standard tier needs the EU Guardrail profile `eu.guardrail.v1:0` | Standard grounding is not available without a profile |
| Input-output Guardrail (question, answer) | Another EU Region is possible | Context `guardrailTier=standard`: the EU Guardrail profile `eu.guardrail.v1:0` | The default `classic` keeps it in eu-west-1 |
| Bedrock model invocation logging | eu-west-1, log group `/ask-hiba/bedrock-invocations` | Only with context `invocationLogging=on` (opt-in; off by default) | Opt-in (note B) |

Notes on the table:

- A. The production model Region check validates the reranker ARN as a foundation-model ARN in eu-central-1.
- B. The invocation logging setup creates the log group, which the row "Bedrock model invocation logs" below describes. An account setting can exist outside this repo.
  We have not read it in the production account.

## Inventory


### Questions, answers and feedback

| Data class | Where it lives (construct, Region) | Retention as configured | Writes | Reads |
|---|---|---|---|---|
| Question text | Audit record in log group `/ask-hiba/audit-retrieval` (`AuditLogGroup`, `AskHibaRetrievalStack`, eu-west-1); in transit to Bedrock (note 8) | 30 days | Query Lambda role (`QueryFn`), which has write access to the log group | Any principal in the account with CloudWatch Logs read permission (see the row "Audit records"). The account's IAM setup decides who has that permission, and the repository does not record it ([Status and risks](status-and-risks.md)). |
| Answers | Returned to the User. The audit record holds no answer text (note 1). The answer text is also kept in `ConversationTable` (next row). | Not stored apart from `ConversationTable`; the audit fields are kept for 30 days | Query Lambda | The User |
| Conversation questions and answers | DynamoDB `ConversationTable` (`AskHibaRetrievalStack`, eu-west-1): the last questions and answers of each conversation (`conversationWindowTurns`), with the question, the answer and the cited passages (notes 15 and 16) | `ttl` 24 hours after the latest write; no point-in-time recovery (note 16) | Query Lambda (`PutItem` only) | Query Lambda (`GetItem` only), for the next follow-up; no `Query` or `Scan` (notes 12 to 14 cover the browser session, the "New conversation" button and who can read a session) |
| Feedback comments | DynamoDB `FeedbackTable` (`AskHibaRetrievalStack`, eu-west-1) (note 2) | `ttl` 30 days at write; TTL deletion is asynchronous, so items can outlive 30 days. In production the table has point-in-time recovery, so deleted items stay restorable | Query Lambda (`PutItem` only) | Only the Owner's AWS role, through the console or when collecting new Evaluation set cases; the Pipe `FeedbackNotify` for the thumbs-down email (note 3) |
| Citation snippets | Returned in the response; the text lives in the Corpus bucket and the vector index, and a copy sits in `ConversationTable` (notes 4 and 16) | Corpus copy: not stored outside the corpus. Conversation copy: as the conversation row | Query Lambda | The User |
| Audit records | Log group `/ask-hiba/audit-retrieval` (note 7) | 30 days | Query Lambda | Any principal in the account with CloudWatch Logs read permission, because the log group has no resource policy and no KMS key (the account's IAM setup decides who has that permission, and the repository does not record it, see [Status and risks](status-and-risks.md));  the eval runner Lambda in dev with `evalSchedule` (`logs:FilterLogEvents`); the metric filters and dashboard of the observability setup; the Owner's weekly saved query "ask-hiba unanswered questions (run for 7 days)", read in the console only. |
| Model prompts and completions at Bedrock | Sent from the query Lambda to Bedrock; the model call runs in an EU Region through the `eu.` profile (note 8) | Not stored by this repo unless `invocationLogging=on`; Bedrock keeps no invocation log unless the account enables one | Query Lambda role | Bedrock service |
| Bedrock model invocation logs | Off by default. Only with `invocationLogging=on`: log group `/ask-hiba/bedrock-invocations` (`AskHibaRetrievalStack`, eu-west-1) (note 9) | 30 days; KMS key with rotation; a data protection policy masks (note 10) | Bedrock, through the `DeliveryRole` (only Bedrock in this account can assume it) | Humans with CloudWatch Logs read access (masked unless they hold `logs:Unmask`). Only the Owner's AWS role holds `logs:Unmask`. |
| Answer-quality Eval judge data | Only when an Owner runs `pnpm run eval:score --judge agentcore` (note 11) | Not stored by this repo. [Status and risks](status-and-risks.md#personal-data-and-retention) records the AWS retention of on-demand `Evaluate` input. | The scorer with Owner credentials (`bedrock-agentcore:Evaluate`) | Owner |
| Scheduled evaluation results | Only with `--context evalSchedule` (dev): log group `RunnerLogs` (`AskHibaRetrievalStack`, eu-west-1). Each run logs one `eval-run` line with every Evaluation set question's answer text, citation snippets and audit record | 30 days, `DESTROY` | The eval runner Lambda | Humans with CloudWatch Logs read access |

### Corpus and sync

| Data class | Where it lives (construct, Region) | Retention as configured | Writes | Reads |
|---|---|---|---|---|
| Source copies in S3 | `CorpusBucket` (`AskHibaIngestionStack`, eu-west-1), prefixes `gitlab/` and `confluence/`; SSE-S3, public access blocked, SSL enforced (note 5) | Versioned; old versions 30 days (note 6) | GitLab and Confluence importer Lambdas and their cleanup Lambdas (`GitLabImport`, `ConfluenceImport`) | Same Lambdas, and the Knowledge Base role (`S3VectorsKb/KbRole`, read on the indexed prefixes) |
| Vectors and chunk text | S3 Vectors bucket and index plus the Knowledge Base `ask-hiba-docs` (eu-west-1) | None; follows the source objects through the ingestion job. Removal policy follows the stack. | Knowledge Base ingestion job (`KbRole`) | Query Lambda through `QueryVectors` |
| Metadata files | Metadata objects beside each document under `gitlab/` and `confluence/` in `CorpusBucket` | Same as the source copies; deleted with their document | Importer Lambdas | Knowledge Base role |
| State files | One object per project or space under `ingestion-state/<source>/` in `CorpusBucket`, outside every indexed prefix; no document text, but paths and, during a paused Confluence import, page titles (note 18) | No TTL; the 30-day rule for old versions applies; cleanup deletes the file of a project or space that left the allowlist | Importer Lambdas and the cleanup Lambda; each source writes only its own prefix | The same Lambdas |
| Source lock and last complete sync | `FreshnessTable`: the [Source lock](../glossary.md#source-lock) `lock#<source>` and the last complete sync | The Source lock carries a fixed `lockExpiresAt`; a run deletes it when releasing is safe, and otherwise it stays for the next schedule ([the Source lock and its recovery](sync-lock-state-and-limits.md#the-source-lock-and-its-recovery)) | The sync machines and their Lambdas | The acceptance Lambda; `FinaliseResult`; the query Lambda reads the source records before each answer |
| Index requests | SQS queue `IndexSource/Requests`: one message per source import. It holds 5 keys (source, import id, snapshot time, 2 booleans), no corpus text. | 14 days (`retentionPeriod`); the consumer deletes a message once it starts the run | ImportSource (`SendIndexRequest`) | The consumer Lambda (`IndexSource/Consumer`) |
| Dead-letter queues | 3 SQS queues that hold messages that could not be processed, none with corpus or feedback text (note 19) | 14 days each (`retentionPeriod`) | EventBridge Scheduler, SQS and the Pipe `FeedbackNotify`, each after its retries (note 19) | Owner |
| Secrets | Secrets Manager: `GitlabToken`, `ConfluenceToken` | Until replaced; `removalPolicy` follows the stack | Owner by `put-secret-value` | Importer Lambdas |

### Counters and operational logs

| Data class | Where it lives (construct, Region) | Retention as configured | Writes | Reads |
|---|---|---|---|---|
| Cost counter and Spend stop | `FreshnessTable` (`AskHibaIngestionStack`): `count#<date>`, `spend-stop` | `ttl`; daily counters expire after 2 days | Query Lambda, only keys `count#*`; Budget watcher Lambda (`CostControl`), only `spend-stop` | Query Lambda |
| CloudWatch logs (operational) | One log group per Lambda and state machine: query, importers, cleanup, consumer, acceptance, finalise Lambdas, Budget watcher, the 2 sync machines (level ERROR), the Pipe `FeedbackNotify` (level ERROR, without the record: no `traceId`, comment or IP), the Knowledge Base ingestion log | 30 days, `DESTROY` | The function or service itself | Humans with CloudWatch Logs read access |
| X-Ray traces | API Gateway tracing is on for the query API stage. We do not state that a trace segment is free of personal data ([Status and risks](status-and-risks.md#personal-data-and-retention)). | Set by X-Ray, not by this repo | API Gateway | Humans with X-Ray read access |

## Notes on the inventory

### 1. Answers

The audit record holds the outcome, the cited page URLs (or the S3 URI when a page has no URL), the context usage, the retrieved keys and the steps, but not the answer text. Before the answer is returned, the input-output Guardrail masks 6 types of personal data in it. We do not mask names, emails, phone numbers and usernames, so those values from the corpus appear in answers.

### 2. Feedback item

An item holds the trace id, the verdict, a timestamp, and an optional category and comment, and it holds no source IP. The category is one of 4 fixed keys (`not-factually-correct`, `outdated`, `missing-source`, `other`) and is allowed only with the verdict `down`. It holds no free text, and it has the same table and the same 30-day `ttl` as the comment.

### 3. Feedback notification

Each thumbs-down email copies 4 fields (`traceId`, timestamp, `category` and `comment`) from `FeedbackTable` into the alarm inbox through `FeedbackNotify` and `OpsAlerts`. [Feedback emails](../RUNBOOK.md#feedback-emails) gives the full flow.

The email never copies the question text, and there is no SMS. Because the email sits in an external inbox, it outlives the table's 30-day TTL and cannot be edited later.

The Pipe reads the DynamoDB stream of `FeedbackTable`, and DynamoDB keeps each stream record, comment included, for 24 hours.

### 4. Citation snippets

The audit record stores source URIs, because a snippet would copy document text into a second store.

### 5. Confluence pages

We store them as rendered HTML, so a user mention appears as the person's display name.

### 6. S3 retention

The current object stays until the SHA-checked sync deletes it. An overwritten or deleted object then stays as an old (noncurrent) version for 30 days, so a withdrawn document is fully gone from S3 only 30 days after that deletion. The removal policy is `RETAIN` in production, and `DESTROY` with `autoDeleteObjects` in dev.

### 7. Audit fields

We treat the whole audit log group as personal data, because a User can type personal data into a question, and anyone with the URL can call the API.

- About the question, the record holds a timestamp, the source IP, the question text, the outcome, the status, the Trace
  id, the cited URIs, the retrieved keys, the steps, the latency in ms and the context usage percent.
- About the conversation, a question in a conversation adds a SHA-256 hash of the session id, a flag for a restarted conversation. We never store the raw id. The record also holds 2 more flags with no text: whether the retrieval fell back from hybrid (keyword plus vector) search to vector-only search, and whether the session save failed.
- About errors, the record holds the name of the error and a note that says why the query Lambda refused the request, such as a disallowed origin, an unsupported content type or a body it cannot read. The error detail
  field holds the internal failure text that the response withholds: the raw AWS error message, which can name an account
  id, a role ARN or a Knowledge Base id. A separate status-read failure field holds the raw AWS error message when the
  index age cannot be read, and answering continues with an unknown age.

### 8. Bedrock calls

One call embeds the question. When a reranker model is set, which the deploys do, and the search returns passages, a rerank call in eu-central-1 receives the question and the passages.

The input-output Guardrail runs inside the call that generates the answer.

A follow-up adds one call that rewrites the question with the earlier questions and answers, and the Non-answer check, when configured, sends the question and the answer to a generation call after grounding passed.

A question with no passages and no earlier cited passage is refused without a model call, and an answer with no text, no passages or no resolvable citation is refused before the Grounding check.

[Calls per question](cost.md#calls-per-question) lists the calls on each path.

### 9. Invocation log content

The log is off by default because it cannot be limited to this app. The setting is one per account and Region, so it also logs the Bedrock calls of other workloads in that account. Each record holds the full prompt (question and retrieved passages) and the answer before the Guardrail masks them, plus token counts.

With `RETAIN`, the custom resource omits `DeleteModelInvocationLoggingConfiguration` on removal. With `DESTROY`, it calls that API. [Status and risks](status-and-risks.md#personal-data-and-retention) records what happens to log delivery after a retained stack is removed.

### 10. Invocation log masking

The data protection policy masks personal data on read for readers without `logs:Unmask`. Masking starts at ingestion and is not retroactive.

??? note "Masked entity types"

    The policy masks names, emails, addresses, IP addresses, UK phone and national insurance numbers, card numbers and keys.

### 11. Eval judge data

The Eval judge is off by default and CI does not run it. How long AWS keeps on-demand `Evaluate` inputs is unknown; [Status and risks](status-and-risks.md#personal-data-and-retention) records it.

### 12. Session storage in the browser

The browser keeps the session id and the questions and answers it shows in memory only, and nothing goes into browser storage. No conversation is stored at Bedrock.

### 13. "New conversation"

The button only makes the widget stop using the conversation. It does not delete the item in `ConversationTable`, which expires by TTL.

### 14. Session readers

Anyone holding a conversation session ID can continue that conversation. The backend plugin never logs the session value. The reasons are in [API authentication is deferred](../adr/0020-api-authentication-is-deferred.md).

### 15. Conversation questions and answers

The table keeps one item per conversation with the last questions and answers (setting `conversationWindowTurns`). For each question, the item holds the question text and the final answer text with its `[n]` citation markers.

This text is personal data, because a User can type personal data into a question. The stored question is the original text, not the rewritten one.

The table uses the default DynamoDB encryption. A failed save serves the answer and sets `sessionSaveFailed` on the audit record.

### 16. Cited passages in the conversation

An answered question stores the raw text of its cited passages: at most 5 per question, for the last 3 answered questions, 60,000 bytes in all, and at most 300,000 bytes for the whole item. The next follow-up sends at most 5 distinct earlier passages to the model (newest question first), and the Grounding check receives only the passages the new answer cites.

Each write sets `ttl` again, so a conversation that keeps citing a passage keeps it. There is no absolute limit, and no removal when the source page is withdrawn.

A read ignores an expired, missing or invalid `ttl`, so the next question starts a new conversation, and TTL deletion is asynchronous.

A page withdrawn from the corpus stays in an active conversation until that expiry.

### 17. Other copies of the question

The question text is also kept in `ConversationTable` and, with `evalSchedule`, in `RunnerLogs` (see their rows).

### 18. State files

State files hold no document text. They hold paths, hashes and sync metadata under `ingestion-state/<source>/<URL-encoded project or space>.json` in `CorpusBucket`, and while a Confluence import of the space is paused part-way, the file also holds the title of each page found so far. A GitLab path or a Confluence page title can contain a person's name.

??? note "Fields stored in each state file"

    Each state file holds paths, ids, content hashes (SHA-256), S3 ETags, versions, held-back records and reasons, failure records, paused-listing cursors, and the Owner mark (which holds the Lambda invocation and expiry for that scope). Only the importer and cleanup Lambdas for that source write it.

### 19. Dead-letter queues

A dead-letter queue is a queue that holds messages that could not be processed. Each of the 3 queues catches one kind of failed message:

- The schedule queue, `ImportSource/ScheduleDlq`, holds a schedule event that EventBridge Scheduler could not deliver after its retries.
- The index request queue, `IndexSource/Dlq`, holds an index request that the consumer received 5 times without success.
- The feedback queue, `FeedbackNotifyDlq`, holds the stream position of a record that the Pipe could not deliver, after 2 retries or 1 hour (note 3). The Pipes docs do not describe the message body, and we have not forced a failure to read one.

### Who asked

The AWS query path receives no user identity. Backstage request logs use a hash of the signed-in user entity ref for local correlation. Query audit records store a session hash rather than the session ID.

## Deletion, access and review of sources

### How personal data is deleted

Deletion is by automatic expiry, at the retention in the inventory above, and no request-based deletion exists. TTL deletion is asynchronous, so an item can outlive its expiry.

A withdrawn source document leaves the index when the next sync successfully indexes its deletion.

The urgent removal procedure deletes the source page, removes stored objects when required, starts a sync by hand and checks a new answer; see [Withdrawn content](../operations.md#withdrawn-content).

Existing conversations can keep cited passages until they expire.
