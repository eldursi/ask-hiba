# Operations

In order to keep the deployed system running in dev and in production, we follow the procedures below. When an alarm fires, we start at the [alarms page](RUNBOOK.md) instead, and what it says to check or do first links here when a procedure is needed.

Each deployment has 2 stacks. A stack is a CloudFormation stack, the set of AWS resources that CloudFormation creates and deletes together. One stack holds the sync, and the other answers questions. Users ask their questions in the chat that Backstage shows, and the stacks below serve that chat. To see what each stack owns, read the [system map](system/system-map.md#the-cloudformation-stacks).

| Stack | What it holds |
|---|---|
| `RagIngestionStack` | The sync |
| `RagRetrievalStack` | The answering of questions |

The company account is deployed through the [deployment guide](deployer-guide.md), and to delete it, follow [Delete the production stacks](#delete-the-production-stacks).

## Before you run a command

Every operational command below assumes the same shell. We record no account ids or URLs here, so we read them from the outputs of our own stacks, and we work in the AWS Region eu-west-1 (Ireland):

```bash
export AWS_PROFILE=<your rag-system profile>   # deploy only Rag* stacks
export AWS_REGION=eu-west-1 AWS_DEFAULT_REGION=eu-west-1
```

In a dev branch copy the stacks and the audit log group carry the suffix of the branch. Set `$INGESTION_STACK`, `$RETRIEVAL_STACK` and `$AUDIT_LOG_GROUP` first, as [One copy per branch](deploy-dev-from-a-laptop.md#one-copy-per-branch) shows. In production and in a copy without a suffix, these lines give the fixed names:

```bash
INGESTION_STACK=${INGESTION_STACK:-RagIngestionStack}
RETRIEVAL_STACK=${RETRIEVAL_STACK:-RagRetrievalStack}
AUDIT_LOG_GROUP=${AUDIT_LOG_GROUP:-/rag/audit-retrieval}
```

A dev account can also hold another project's stacks. The rule for that case is in [Update the dev account](deploy-dev-from-a-laptop.md#rules-that-protect-the-account).

## Diagnose a user report

In order to find out what happened behind a user report, we read its audit record. The system writes an audit record for every `/query` request, including the requests that the API entry rejects, and keeps the records in the CloudWatch log group `/rag/audit-retrieval` for 30 days. To link a user report to its record, we search by `traceId`.

When a record is missing, it matters which kind of request it was, because the kinds behave differently when the audit write fails:

| Request | If the audit write fails, the user gets | A missing record means |
|---|---|---|
| Answered | The audit error (502 `audit/backend-unavailable`) instead of the answer: the request is refused | A real defect: every delivered answer has a record |
| Rejected at the API entry: a disallowed origin, a wrong content type, a malformed body | The rejection as usual: best effort | Nothing: the request can still have arrived |
| Blocked by API Gateway: throttle, Lambda throttle, cold-start failure, or a future protection layer | No Lambda ran, so no record is written | Normal. Read the API Gateway metrics (`4XXError`, `5XXError`, `Latency`) in CloudWatch. The stack keeps no API Gateway log. |
| Rate-limited by the Backstage backend plugin: 429 with `Retry-After: 5` | The API never saw it | Normal. Search the Backstage backend log for `rag request limited` (hashed user only). |

The API entry ignores an audit failure on purpose, so that a flood of malformed requests cannot turn an audit-store problem into a 500 outage. In front of the Lambda sit the API Gateway stage throttle and the Backstage limits, which the [Question path reference](system/question-path-reference.md#limits-on-the-question-path) lists. To see what each failure returns, read the [failure modes error overview](system/failure-modes.md#error-overview).

### Audit record queries

Run these CloudWatch Logs Insights queries against the audit log group (`$AUDIT_LOG_GROUP`, `/rag/audit-retrieval` in production) in `eu-west-1` (`logs:StartQuery`, `logs:GetQueryResults`; the Owner's AWS role holds both):

- Find top senders by `sourceIp` (cap or throttle alarms):

  ```text
  stats count(*) as requests by sourceIp | sort requests desc | limit 20
  ```

- Read 5xx errors and their `errorKind` / `errorDetail`:

  ```text
  filter status >= 500 | fields @timestamp, traceId, status, errorKind, errorDetail | sort @timestamp desc | limit 50
  ```

- Read refused questions and their `steps`:

  ```text
  filter outcome = 'refused' | fields @timestamp, traceId, steps.0.type, steps.1.type, queryText | sort @timestamp desc | limit 50
  ```

- Look up a single report by `traceId`:

  ```text
  filter traceId = '<traceId>' | fields @timestamp, outcome, status, errorKind, errorDetail, steps.0.type, steps.1.type, citedUris.0, contextUsagePercent
  ```

All 4 queries ran on `/rag/audit-retrieval` in dev on 2026-12-22 over 10 records. Logs Insights flattens a list into indexed fields, so `steps` and `citedUris` return no column; use `steps.0.type`, `steps.1.type` and `citedUris.0`, one field for each position you need, or `@message` to read the whole record. The fields `errorKind` and `errorDetail` appear only in a record that has an error, and no such record was read, so a missing column there is normal. If a query returns an error, report the exact output.

### A thumbs-down report

A thumbs-down report is negative feedback from a user. We find the audit record of the same question by its trace id and read the outcome, the status and the internal failure message, which the response withholds on purpose. The record carries these fields, and the table names each one:

| Field | What it holds |
|---|---|
| `sourceIp` | The caller's IP address |
| `queryText` | The question |
| `outcome`, `status` | The result and the HTTP status |
| `traceId` | The id that the thumbs-down report also carries |
| `errorDetail` | The internal failure message |
| `citedUris` | For an answer, the page URLs that it cites, or the S3 URI when a page has no `url` |
| `contextUsagePercent` | For an answer, the cited retrieved passages divided by all retrieved passages, times 100 and rounded; `0` on a refusal |
| `retrievedSources[].key` | The key of each retrieved source |

For an answer, the record also carries the cited pages and the share of the retrieved passages that the answer cites. A cited URL can differ from the key of a retrieved source, so we match a cited page to the retrieved sources by their key and do not compare strings. These 2 fields tell a retrieval problem from a generation problem:

| What you see | What it means |
|---|---|
| `citedUris` are the wrong documents | A retrieval problem. Check the corpus, the embedding and the deprecation filter |
| `citedUris` are the right documents | A generation problem. The model had the evidence and misread it |
| `contextUsagePercent` very low | The answer cites a small share of the retrieved passages. Check the ranking and the number of results |
| `citedUris` empty on an answer | It answered without citing anything; check the code that decides to answer or refuse, and the refusal path |

The record deliberately holds no text snippets, because the URI identifies the document. Copying document text into a second store would give that text a second retention policy.

### A refusal with the block text

The guardrail is the Amazon Bedrock Guardrails check on the question. A guardrail block message means the guardrail blocked the question; it is not a missing answer. The [chat messages page](system/chat-messages.md#guardrail-block-outside-what-i-can-answer) shows its title and text, and the audit record has `outcome: refused` with the step `guardrail-intervened/input`, which means the question was blocked as a prompt attack or as harmful content. A fair question that was blocked is a false positive, and for that case we do these steps:

1. We read the `queryText` in the audit record.
2. We change the filter strength.
3. We deploy, which creates a new guardrail version.

No single block raises an alarm, but `ObservabilityRefusalsAlarm` fires when many questions are refused.

### A follow-up question

The audit record of a question asked in a conversation shows whether the question started a new conversation, whether the conversation belonged to another user, and a hash of the session id. Each conversation is stored as one item in `ConversationTable`, and the hash is the SHA-256 of the session id, so the record never holds the raw id. To find every question of one conversation:

1. Take the `sessionId` that the user's browser received.
2. In mode `secret-header`, keep only the part before the `~`.
3. Hash it: `printf '%s' '<session id>' | shasum -a 256`.
4. Search `/rag/audit-retrieval` for that hash.

The record then says what happened to the question and its answer:

- A restarted conversation means the question did not continue the earlier conversation, because the id expired or does not belong to the User.
- An owner mismatch means the session id was signed for another user or under an old shared secret. The reader sees no message ([failure mode Q7.14](system/failure-modes-question-path.md#q714-a-session-id-from-another-user-does-not-open)).
- A failed save means the answer was served but the question and answer were not saved, so the next follow-up lacks it ([failure mode Q7.17](system/failure-modes-question-path.md#q717-the-conversation-store-or-the-follow-up-rewrite-fails)).

| What | Where it lives |
|---|---|
| Hash of the session id | `sessionHash` in the audit record |
| The question did not continue the earlier conversation | `sessionRestarted: true` |
| The conversation belongs to another user or an old shared secret | `sessionOwnerMismatch: true` |
| The question and answer were not saved | `sessionSaveFailed: true` |
| Conversation items | `ConversationTable` |

### The index status read and the retriever

Two audit fields explain an answer that looks normal but used a fallback. The record shows the raw failure message when the index status could not be read, and the answer then continues with an unknown index age. The record also shows when the full-text field was not ready, so the search ran vector-only (failure mode Q7.15). Many records with it after a deploy mean that the field is still building.

| What | Where it lives |
|---|---|
| The index status could not be read | `indexReadError` in the audit record |
| Search fell back to vector-only | `hybridFallback: true` in the audit record |

## Spend stop

The [Spend stop](glossary.md#spend-stop) is an item in `SystemStateTable` ([Cost](system/cost.md#daily-question-cap-spend-stop-and-monthly-budget)). Engaging or resetting it requires `cloudformation:DescribeStackResources`, `dynamodb:PutItem`, `dynamodb:DeleteItem` and `dynamodb:GetItem` on `SystemStateTable` (not on the read-only Owner AWS role). Three controls stop spending, and none of them stops everything:

| Control | Stops | Does not stop | Set | Reset | User sees |
|---|---|---|---|---|---|
| Spend stop (SystemStateTable, `pk=spend-stop`) | Every `/query` before paid work | Ingestion (the sync, its embeddings and ingestion jobs) | `put-item` below, or the Budget watcher at 100 % of the monthly budget | `delete-item` below, by hand only | 429 `cost/spend-stop` |
| Disable the sync schedules | New scheduled ImportSource runs (1 per source) | A run already in progress; answering | `update-schedule --state DISABLED` in [Stop the sync](#stop-the-sync) | The same command with `--state ENABLED` | Nothing at once; `index.stale: true` once the index passes `indexWarnAfterHours` |
| Stop a run | One running ImportSource or IndexSource run | Its Knowledge Base ingestion job | `stop-execution` in [Stop the sync](#stop-the-sync) | Start a new run | As for the schedule |

On every question the cost guard reads the DynamoDB item with `pk=spend-stop`. The Spend stop has 2 states:

- Off: the item is absent, its `engaged` field is absent, or `engaged` is exactly `false`.
- Engaged: any other value, such as `true` or a string.

```bash
# SystemStateTable keeps the CDK id FreshnessTable, so the lookup matches that id.
SYSTEM_STATE_TABLE=$(aws cloudformation describe-stack-resources --stack-name "$INGESTION_STACK" \
  --query "StackResources[?ResourceType=='AWS::DynamoDB::Table' && contains(LogicalResourceId,'FreshnessTable')].PhysicalResourceId" --output text)
# ENGAGE (stops /query spend - NOT ingestion, see below):
aws dynamodb put-item --table-name "$SYSTEM_STATE_TABLE" \
  --item '{"pk":{"S":"spend-stop"},"engaged":{"BOOL":true},"engagedBy":{"S":"<you> - <reason>"}}'
# RESET (resume):
aws dynamodb delete-item --table-name "$SYSTEM_STATE_TABLE" --key '{"pk":{"S":"spend-stop"}}'
# CHECK (is it engaged right now?) - `null` (`None` with text output) means NOT engaged, which is
# also what a replaced table looks like. --consistent-read because the guard reads it that way.
aws dynamodb get-item --table-name "$SYSTEM_STATE_TABLE" \
  --key '{"pk":{"S":"spend-stop"}}' --consistent-read --query 'Item.engaged.BOOL'
```

While the Spend stop is engaged, `/query` returns HTTP 429 `cost/spend-stop`, and the chat shows the spending limit message from the [chat messages page](system/chat-messages.md#errors). Only a person resets it. The [cost page](system/cost.md#daily-question-cap-spend-stop-and-monthly-budget) explains which budget alert engages it and which alerts only send email.

The Spend stop stops answering only, as the table shows. The sync keeps paying for embeddings (lists of numbers that stand for the meaning of a text) and ingestion jobs until the next scheduled sync finishes, and [Stop the sync](#stop-the-sync) stops that part.

We engage the Spend stop by hand and do not wait for the automatic path. The command requires access to the correct table and a successful DynamoDB write. We read the item back with the check above, and if the write or the read fails, we stop and report the AWS error.

Until someone activates the `project` cost-allocation tag in Billing, the budget matches no spend and never starts the Budget watcher, as the [cost page](system/cost.md#what-the-limits-do-not-cover) explains. [Activate the cost tag](deploy/hand-over.md#activate-the-cost-tag) gives the step and its waits, and until the cost tag check in [Release checks](release-checks.md) has passed, we assume the automatic Budget watcher does not exist and stop spending with the command above.

| What | Where it lives |
|---|---|
| The tag | `user:project$rag-system` |
| The reasoning | [ADR-0007](adr/0007-3-independent-layers-control-the-cost-of-the-whole-project.md) |
| The activation step | [Activate the cost tag](deploy/hand-over.md#activate-the-cost-tag) in production, and Step 14 of [Set up a new dev account](new-dev-account.md) in dev |

## Stop the sync

In order to stop the ingestion spend and the ingestion writes, which the Spend stop leaves running, we stop the sync. No single command stops ingestion, so we do these steps.

Set Region `eu-west-1` first ([Before you run a command](#before-you-run-a-command)). The steps need these permissions:

- `scheduler:ListSchedules`, `scheduler:GetSchedule` and `scheduler:UpdateSchedule`.
- `iam:PassRole` on the execution role of the schedule, because `update-schedule` sends the role again ([AWS docs: Using identity-based policies in EventBridge Scheduler](https://docs.aws.amazon.com/scheduler/latest/UserGuide/security_iam_id-based-policy-examples.html)).
- `states:ListStateMachines`, `states:ListExecutions`, `states:ListMapRuns` and `states:StopExecution`.
- `bedrock:StopIngestionJob`.

We have not checked this list action by action on a deployed stack. The Owner's read-only AWS role holds none of these write permissions. Which role stops a sync is open in [Status and risks](system/status-and-risks.md#operations) (row 5.6).

1. Disable the schedule of each source (the first part of the block below).
2. List the ImportSource and IndexSource runs that are in progress (`RagIngestionStack-import-source`, `RagIngestionStack-index-source`).
3. Stop each run with `stop-execution`. Disabling the schedule does not stop a run in flight.
4. List the runs that ImportSource started for each project or space, and stop any that still run. When ImportSource stops, Step Functions stops these runs too, so this step is a check ([AWS docs: Troubleshooting issues in Step Functions](https://docs.aws.amazon.com/step-functions/latest/dg/troubleshooting.html)).
5. Stop the Knowledge Base ingestion job of a stopped IndexSource run (`aws bedrock-agent stop-ingestion-job`).
6. Confirm no executions remain active: run the `list-executions --status-filter RUNNING` command from [Source lock and manual syncs](#source-lock-and-manual-syncs) and expect empty `executions` lists.
7. Re-enable the schedules when the cost cause is fixed. The corpus does not update while a schedule is off. Run the same `update-schedule` command with `--state ENABLED`.

```bash
# The sync fires from 1 EventBridge Scheduler schedule per source.
for NAME in $(aws scheduler list-schedules \
  --query "Schedules[?contains(Name,'ImportSourceSchedule')].Name" --output text); do
  SCHEDULE_FILE=$(mktemp "${TMPDIR:-/tmp}/rag-schedule.XXXXXXXX")
  # update-schedule replaces the whole schedule, so it repeats every field with the new state.
  aws scheduler get-schedule --name "$NAME" --output json > "$SCHEDULE_FILE" && \
  aws scheduler update-schedule --name "$NAME" --state DISABLED \
    --schedule-expression "$(jq -r .ScheduleExpression "$SCHEDULE_FILE")" \
    --schedule-expression-timezone UTC --flexible-time-window Mode=OFF \
    --target "$(jq -c .Target "$SCHEDULE_FILE")"
  echo "$NAME saved in $SCHEDULE_FILE"
done

# A run already in flight is not stopped by disabling its schedule:
for M in $INGESTION_STACK-import-source $INGESTION_STACK-index-source; do
  SM=$(aws stepfunctions list-state-machines \
    --query "stateMachines[?name=='$M'].stateMachineArn" --output text)
  aws stepfunctions list-executions --state-machine-arn "$SM" --status-filter RUNNING
done
aws stepfunctions stop-execution --execution-arn "<execution-arn>"
# Step 4: the runs that 1 stopped ImportSource run started.
for RUN in $(aws stepfunctions list-map-runs --execution-arn "<execution-arn>" --query 'mapRuns[].mapRunArn' --output text); do
  aws stepfunctions list-executions --map-run-arn "$RUN" --status-filter RUNNING --query 'executions[].executionArn' --output text
done
```

Stop if reading a schedule fails. Keep each temporary file until you re-enable that schedule, then remove it.

A stop part-way leaves state behind: the source lock (the claim that one run holds on one source), the last complete sync, and the Knowledge Base ingestion job:

- The source lock stays in place until a later schedule recovers it, as [Source lock and manual syncs](#source-lock-and-manual-syncs) describes.
  - After a stopped ImportSource run, the source is skipped until the lock expires ([When the next import can run](system/failure-modes-document-path.md#when-the-next-import-can-run)).
  - After a stopped IndexSource run, the next schedule recovers the source once its ingestion job is not active.
- The run advances no last complete sync. A last complete sync records when a source was last captured and fully indexed. The index then turns stale, and every answer carries `index.stale: true`, but answering keeps working.
- A stopped IndexSource run leaves its Knowledge Base ingestion job running (step 5).
- If we do not re-enable the schedule, the index stops updating and every user gets an ageing index.

## Daily question cap

In order to limit the number of questions for the whole organisation each day, we set a daily question cap. The day is the UTC day (Coordinated Universal Time).

| Setting | Default | Dev | Production | Where you set it |
|---|---|---|---|---|
| `dailyCap` | Code default in the [configuration reference](deploy/configuration-reference.md#required-context-keys) | The code default | The value in `deployment/production.json` | Context `dailyCap` |

- All users share one hard ceiling, so one User can use all of it. We raise it only after we review the measured cost in tokens and the fairness.
- The [cost page](system/cost.md#daily-question-cap-spend-stop-and-monthly-budget) explains what counts against the cap. Over the cap, the API returns HTTP 429 `cost/over-cap`, and `ObservabilityCapReachedAlarm` fires on the first request over the cap ([the alarm](RUNBOOK.md#the-daily-question-cap-is-spent)).

| What | Where it lives |
|---|---|
| The counter | The item `pk=count#<YYYY-MM-DD>` in SystemStateTable, with a 2-day `ttl`. The date is part of the key, so the counter starts again each day. |
| The decision | [ADR-0007](adr/0007-3-independent-layers-control-the-cost-of-the-whole-project.md) |

## Withdrawn content

In order to take withdrawn content out of the answers, we rely on the sync for the cases in the table marked Yes, and we follow the procedure below for the cases that the sync does not remove. Each project or space (scope) tracks its writes through its [State file](glossary.md#state-file), [Owner mark](glossary.md#owner-mark), [Removal marker](glossary.md#removal-marker) and per-document [Metadata file](glossary.md#metadata-file) ([Importing and indexing](system/importing-and-indexing.md)). Cleanup by prefix deletes a removed scope's documents and then its state file while holding the owner mark.

| Case | Removed by the next sync? | Signal | Action |
|---|---|---|---|
| Deleted at the source: a GitLab file deleted or renamed, or a Confluence page gone from every configured space | Yes: marked removed, even when that run is otherwise incomplete. Its vectors stay until a Knowledge Base ingestion job ends `COMPLETE`. | The email "RAG sync: index failed", when the Knowledge Base ingestion job fails | None. If the removal cannot wait, confirm that the ingestion job ended `COMPLETE`, or use the procedure below. |
| Marked deprecated: front matter `deprecated: true`, or the Confluence `deprecated` label, even when only the label changed | Yes: the sync rewrites the metadata file, and retrieval drops the document. The space listing reads the labelled pages, so a label-only change is fetched. | none | None |
| A newer version is held back: not UTF-8 text, a metadata file that is malformed or over the size cap, or a read that failed in 3 runs | Not cited: the old object stays, but its metadata file turns `deprecated: true`. | `GitLabImportHeldBackAlarm` or `ConfluenceImportHeldBackAlarm` (`HeldBackDocuments-<source>`) | Fix the document at the source. |
| A project or space cannot be listed: private, archived, unreadable to the token, or a GitLab project with an empty repository | No: it is marked unreadable and keeps its text, and answers look normal. | `GitLabImportStaleProjectAlarm` or `ConfluenceImportStaleProjectAlarm` (`StaleProjects-<source>`), `index.partial` | The procedure below |
| A removal marker deleted the S3 object | Not yet: the vectors stay until a Knowledge Base ingestion job ends `COMPLETE`. | The job status | Confirm `COMPLETE`. The next scheduled run starts a new job even when the source has not changed. |

The cleanup Lambda writes 2 log lines and stops on one error, and each one has a fixed meaning:

- `<source> cleanup deferred scope <scope>`: another call holds the live owner mark of the scope. Cleanup skips it and the run ends with `CleanupDeferred` (see [Sync failure emails](RUNBOOK.md#sync-failure-emails)). The next scheduled import cleans it.
- `<source> cleanup ignores state key <key>`: a file under `ingestion-state/<source>/` has a name that no scope writes. Cleanup does not touch it, so we delete it by hand.
- A removed scope whose state file is corrupt stops the cleanup with `StateCorruptError`, and we [reset that scope](#reset-a-scope-or-a-source).

### Urgent removal

We use this procedure when a project, a space or a file must leave the answers before the next sync would remove it. Deleting objects and triggering a manual sync requires `cloudformation:DescribeStackResources`, `s3:ListBucket` and `s3:DeleteObject` on `CorpusBucket`, plus `states:ListStateMachines`, `states:StartExecution` and `states:DescribeExecution` (not on the read-only Owner AWS role):

1. Delete the page at the source, or remove its project or space from the configured list when another of that source remains.

   - A single file: delete it at the source and keep its project or space configured. No configuration deploy is needed.
   - A project or space, with another of the same source remaining: remove it from `gitlabProjects` or `confluenceSpaces` and deploy.
   - The final project or space of a source: stop and report to the Developer. Do not deploy this removal. The deploy removes that source's workflow branch, so the later ImportSource step cannot run for it. Production also rejects an empty source list with a real base URL, and it rejects a configuration with no sources even when both base URLs are placeholders. This procedure does not support that case.

   For a supported project or space removal, deploy as follows. In development, change `gitlabProjects` (or `confluenceSpaces`) in your `$CTX` array and run `./scripts/deploy-dev.sh --deploy $CTX`. Each deploy replaces the whole configuration, so pass the rest of `$CTX` too, as [Deploy](deploy-dev-from-a-laptop.md#deploy-a-change) explains. In production, use the reviewed GitLab CI path:

   1. Remove the project or space in `deployment/production.json` on a new branch and push it.
   2. Open a merge request. The Owner reviews it and merges it to the protected branch.
   3. On the protected-branch pipeline, run `deployment:review`, read the diff, and record written approval.
   4. In the review diff, check that only the intended changes appear: the importer's bundled list and the sync machines change. The source must retain its workflow branch. If the diff removes that branch or either sync machine, stop.
   5. Run `deployment:production`.
2. If the removal cannot wait, delete the objects under the corpus bucket. GitLab keys look like `gitlab/<group>/<project>/<path>`, and Confluence keys look like `confluence/<SPACE>/...`. Each document body has a `<key>.metadata.json` metadata file, and we delete both.

   ```bash
   CORPUS_BUCKET=$(aws cloudformation describe-stack-resources --stack-name "$INGESTION_STACK" \
     --query "StackResources[?ResourceType=='AWS::S3::Bucket' && contains(LogicalResourceId,'CorpusBucket')].PhysicalResourceId" --output text)
   aws s3 ls "s3://$CORPUS_BUCKET/gitlab/<group>/<project>/" --recursive   # check the list first
   aws s3 rm "s3://$CORPUS_BUCKET/gitlab/<group>/<project>/" --recursive
   ```

3. [Start a sync by hand](#start-a-sync-by-hand) for that source; the schedules can be off.
4. Confirm that the Knowledge Base ingestion job ended `COMPLETE`, not `FAILED` or `STOPPED`. A deleted S3 object keeps its vectors (the stored lists of numbers that the search uses) until an ingestion job succeeds, so a missing S3 object alone does not show that the vectors are gone. A failed or stopped job sends the email "RAG sync: index failed". Start another sync to retry the job even when the source has not changed.
5. Ask a question about the withdrawn text in a new conversation and check that the answer does not use it. Check S3 too, and record the result. Existing conversations can keep cited passages until they expire, so this check uses a new conversation.

If every answer must stop during the incident, we use the [Spend stop](#spend-stop) and clear it before the verification question. It does not retract delivered answers, delete stored passages, or cancel work already in progress.

### Withdrawn content that a sync does not remove

For the 2 cases marked No or Not yet in the table above (an unreadable project or space, or a deleted S3 object whose Ingestion job has not yet completed), use the urgent removal procedure above. When a project or space becomes unreadable, [A project or space cannot be listed](RUNBOOK.md#a-project-or-space-cannot-be-listed) lists which causes to raise with the content owner the same day; if it is no longer employee-readable, follow urgent removal (or report to the Developer if it is the last scope of that source).

| What | Where it lives |
|---|---|
| The alarm and the log line | `GitLabImportStaleProjectAlarm` or `ConfluenceImportStaleProjectAlarm` (`StaleProjects-<source>`), and `RAG_INGEST_PROJECT_STALE` |
| The list settings | `gitlabProjects` and `confluenceSpaces` |
| The readability rule | [ADR-0010](adr/0010-the-corpus-holds-only-content-that-every-employee-can-read.md) |

## Reset a scope or a source

We reset a scope after a `StateCorruptError` or a repeated `CorpusWriteRefused` ([Importing and indexing](system/importing-and-indexing.md#how-an-importer-call-resumes-after-a-stop)). This requires `cloudformation:DescribeStackResources`, `s3:ListBucket` and `s3:DeleteObject` on `CorpusBucket`, plus schedule-disable and `states:StartExecution` rights (not on the read-only Owner AWS role). A scope is one project or one space, with a [State file](glossary.md#state-file) (`ingestion-state/<source>/<URL-encoded scope>.json`) and documents (`gitlab/<project>/` or `confluence/<space>/`). A reset deletes both, so the next run imports the scope from nothing and the Knowledge Base embeds its documents again, which costs embeddings.

1. Pause the sync: disable the 2 schedules (context `syncSchedulesEnabled` set to `false` and a deploy, or in the console).
2. Wait until no ImportSource or IndexSource run is open for the source and no `lock#<source>` item exists ([Source lock and manual syncs](#source-lock-and-manual-syncs)).
3. Delete the scope's objects under its prefix, then its state file (the commands below).
4. Resume the schedule, then [start ImportSource](#start-a-sync-by-hand) for the source once. Confirm `ImportSource` and `IndexSource` both end `SUCCEEDED` with `"finalised":{"status":"indexed"` and `source#<source>` shows a new `indexedAt`.

```bash
CORPUS_BUCKET=$(aws cloudformation describe-stack-resources --stack-name "$INGESTION_STACK" \
  --query "StackResources[?ResourceType=='AWS::S3::Bucket' && contains(LogicalResourceId,'CorpusBucket')].PhysicalResourceId" --output text)
aws s3 ls "s3://$CORPUS_BUCKET/ingestion-state/<source>/"                      # find the state file first
aws s3 rm "s3://$CORPUS_BUCKET/<source>/<scope>/" --recursive --dryrun         # list exactly what goes
aws s3 rm "s3://$CORPUS_BUCKET/<source>/<scope>/" --recursive                  # the same command, without --dryrun
aws s3 rm "s3://$CORPUS_BUCKET/ingestion-state/<source>/<encoded scope>.json"
```

To reset a whole source, we pause the sync, wait until no ImportSource or IndexSource run is open for the source and no `lock#<source>` item exists, delete its state prefix and its corpus prefix, and then run one full sync, as for a first run. The source is `gitlab` or `confluence`, and its corpus prefix is `gitlab/` or `confluence/`.

## Start a sync by hand

In order to bring the corpus up to date outside the schedule, start `ImportSource` for each source, which imports changed pages, queues an index request, runs `IndexSource` and updates `indexedAt`. To re-index content already in S3 without calling GitLab or Confluence, start a Knowledge Base ingestion job directly.

| Command | Imports from the source? | Takes the source lock? | Moves the last complete sync? | Use it to |
|---|---|---|---|---|
| Start `ImportSource` | Yes | Yes | Yes: `IndexSource` records it | Bring the corpus up to date from the source |
| `start-ingestion-job` | No: re-indexes what is already in S3 | No | No | Re-index existing S3 content |

Before starting a sync, set Region `eu-west-1` ([Before you run a command](#before-you-run-a-command)). Starting `ImportSource` needs `states:ListStateMachines`, `states:StartExecution`, `states:DescribeExecution`, `cloudformation:DescribeStackResources` and `dynamodb:GetItem` on `SystemStateTable`. Starting `start-ingestion-job` needs `scheduler:ListSchedules`, `scheduler:GetSchedule`, `scheduler:UpdateSchedule`, `iam:PassRole` on the schedule's execution role (passed to `scheduler.amazonaws.com`, because `update-schedule` sends the role again; [AWS docs: Using identity-based policies in EventBridge Scheduler](https://docs.aws.amazon.com/scheduler/latest/UserGuide/security_iam_id-based-policy-examples.html)), `cloudformation:DescribeStackResources`, `dynamodb:GetItem`, `bedrock:ListKnowledgeBases`, `bedrock:ListDataSources`, `bedrock:StartIngestionJob` and `bedrock:GetIngestionJob`. The Owner's read-only AWS role holds none of these write permissions; which role runs manual syncs is open in [Status and risks](system/status-and-risks.md#operations) (row 5.6).

### Full sync via ImportSource

1. Look up both state machine ARNs and start `ImportSource` with a unique execution name for each configured source (`gitlab`, `confluence`, or both):

   ```bash
   IMPORT_SM=$(aws stepfunctions list-state-machines \
     --query "stateMachines[?name=='$INGESTION_STACK-import-source'].stateMachineArn" --output text)
   INDEX_SM=$(aws stepfunctions list-state-machines \
     --query "stateMachines[?name=='$INGESTION_STACK-index-source'].stateMachineArn" --output text)
   RUN="manual-gitlab-$(date -u +%Y%m%dT%H%M%SZ)"
   aws stepfunctions start-execution --state-machine-arn "$IMPORT_SM" \
     --name "$RUN" --input '{"source":"gitlab"}'
   ```

   Replace `gitlab` with `confluence` for Confluence. The run resumes from saved state files and ends `Skipped` (`"acquired":false`) while another run still holds the source lock ([Source lock and manual syncs](#source-lock-and-manual-syncs)).

2. Confirm `ImportSource` succeeded and acquired the lock:

   ```bash
   aws stepfunctions describe-execution --execution-arn "${IMPORT_SM/:stateMachine:/:execution:}:$RUN" \
     --query '[status,output]' --output text
   ```

   Expect `SUCCEEDED` and an output without `"acquired":false`. Straight after the start the status is `RUNNING`, and an import can run for hours, so repeat the command until the status is no longer `RUNNING`.

3. Confirm `IndexSource` indexed the import and updated `source#<source>`:

   ```bash
   aws stepfunctions describe-execution --execution-arn "${INDEX_SM/:stateMachine:/:execution:}:gitlab-$RUN" \
     --query '[status,output]' --output text
   SYSTEM_STATE_TABLE=$(aws cloudformation describe-stack-resources --stack-name "$INGESTION_STACK" \
     --query "StackResources[?ResourceType=='AWS::DynamoDB::Table' && contains(LogicalResourceId,'FreshnessTable')].PhysicalResourceId" --output text)
   aws dynamodb get-item --table-name "$SYSTEM_STATE_TABLE" \
     --key '{"pk":{"S":"source#gitlab"}}' --consistent-read --query 'Item.indexedAt.S' --output text
   ```

   Expect `IndexSource` status `SUCCEEDED` with `"finalised":{"status":"indexed"` and a new `indexedAt` timestamp. `IndexSource` starts only after the consumer picks up the index request, so at first `describe-execution` can return `ExecutionDoesNotExist`, and it then follows the ingestion job for as long as the job runs. Repeat the command until the status is no longer `RUNNING`.

### Re-index existing S3 content only

A manual `start-ingestion-job` does not lock the source, and the importer's lock check looks only for a job that `IndexSource` started, so a scheduled import can write while the manual job reads. We have not run this procedure on a deployed stack.

1. Disable both sync schedules ([Stop the sync](#stop-the-sync)) and confirm no `lock#<source>` item exists ([Source lock and manual syncs](#source-lock-and-manual-syncs)).
2. Look up the Knowledge Base and data source ids, then start the ingestion job:

   ```bash
   KB_ID=$(aws bedrock-agent list-knowledge-bases \
     --query "knowledgeBaseSummaries[?name=='rag-s3v-kb'].knowledgeBaseId" --output text)
   DS_ID=$(aws bedrock-agent list-data-sources --knowledge-base-id "$KB_ID" \
     --query "dataSourceSummaries[?contains(name,'gitlab')].dataSourceId" --output text)
   JOB_ID=$(aws bedrock-agent start-ingestion-job --knowledge-base-id "$KB_ID" --data-source-id "$DS_ID" \
     --query 'ingestionJob.ingestionJobId' --output text)
   ```

3. Poll the job until it finishes, then re-enable the sync schedules (`--state ENABLED`):

   ```bash
   aws bedrock-agent get-ingestion-job --knowledge-base-id "$KB_ID" --data-source-id "$DS_ID" \
     --ingestion-job-id "$JOB_ID" --query 'ingestionJob.[status,statistics]'
   ```

   Expect status `COMPLETE`, `numberOfDocumentsFailed` equal to `0`, and `numberOfMetadataDocumentsScanned` equal to the number of scanned documents (a `0` means metadata files are missing).

??? note "Development seed corpus metadata files"

    The metadata files of the development seed corpus are plain committed files next to their pages, with no generator script. When changing a page in the sample corpus, edit its metadata file by hand and set `modified_at` to the Unix time in seconds of the page `date:` (00:00 UTC). `pnpm run check` fails when a committed metadata file exceeds the size limit.

## Replay an index request

In order to index an import that `IndexSource` never received after `IndexSourceDlqAlarm`, read the failed request from `IndexSourceDlq` and start a new `IndexSource` execution with it (redrive is denied and run names are never reused).

Before replaying, set Region `eu-west-1`, make sure `jq` is installed, and fix the root cause of the consumer failure. This procedure needs `cloudformation:DescribeStackResources`, `sqs:ReceiveMessage`, `sqs:DeleteMessage`, `sqs:GetQueueAttributes`, `states:ListStateMachines`, `states:StartExecution` and `states:DescribeExecution`. Role assignment is open in [Status and risks](system/status-and-risks.md#operations) (row 5.6). Live DLQ replay has not been tested on a deployed stack.

1. Look up the dead-letter queue URL and the `IndexSource` state machine ARN:

   ```bash
   DLQ_URL=$(aws cloudformation describe-stack-resources --stack-name "$INGESTION_STACK" \
     --query "StackResources[?ResourceType=='AWS::SQS::Queue' && contains(LogicalResourceId,'IndexSourceDlq')].PhysicalResourceId" --output text)
   SM=$(aws stepfunctions list-state-machines \
     --query "stateMachines[?name=='$INGESTION_STACK-index-source'].stateMachineArn" --output text)
   ```

2. Read 1 message from `IndexSourceDlq`. The queue hides a received message for 30 seconds by default, so the command hides it for 5 minutes while you start the run. This lowers the chance that a second person receives and replays the same message, but a standard queue can still deliver a message twice, so agree on one person who replays:

   ```bash
   MSG=$(aws sqs receive-message --queue-url "$DLQ_URL" --max-number-of-messages 1 --visibility-timeout 300 --output json)
   REQUEST=$(printf '%s' "$MSG" | jq -r '.Messages[0].Body')
   RECEIPT=$(printf '%s' "$MSG" | jq -r '.Messages[0].ReceiptHandle')
   printf '%s\n' "$REQUEST"
   ```

3. Start a new `IndexSource` run with that request:

   ```bash
   RUN="replay-$(date -u +%Y%m%dT%H%M%SZ)"
   aws stepfunctions start-execution --state-machine-arn "$SM" \
     --name "$RUN" --input "{\"request\":$REQUEST}"
   ```

4. When `start-execution` prints an `executionArn`, delete the handled message from `IndexSourceDlq` and confirm the queue is empty. Delete it now and not after the outcome, because `IndexSource` can run for hours and the message becomes visible again once the 5 minutes pass:

   ```bash
   aws sqs delete-message --queue-url "$DLQ_URL" --receipt-handle "$RECEIPT"
   aws sqs get-queue-attributes --queue-url "$DLQ_URL" --attribute-names ApproximateNumberOfMessages
   ```

   Expect `ApproximateNumberOfMessages` equal to `0` (when no other messages wait), and `IndexSourceDlqAlarm` returns to `OK` after 1 quiet 5-minute period. If `start-execution` failed, do not delete the message.

5. Check the execution outcome, and repeat the command until the status is no longer `RUNNING`:

   ```bash
   aws stepfunctions describe-execution --execution-arn "${SM/:stateMachine:/:execution:}:$RUN" \
     --query '[status,output]' --output text
   ```

   Expect `SUCCEEDED` with `"finalised":{"status":"indexed"` (or `"superseded"` / `"released"` with `"reason":"importIncomplete"`). A `FAILED` run with `LockLost` means the request is out of date and a newer sync covers the source.

??? note "When a replay ends in LockLost"

    A replay works only while the import that sent the request still owns the source lock (or its lock expired and no other run took it over). Do not replay a failed `IndexSource` run: it already took the lock as `index#<old run>` or released it, so a replay ends in `LockLost`. To retry a failed index run, [start ImportSource](#start-a-sync-by-hand) again.

| What | Where it lives |
|---|---|
| The queue design | [ADR-0022](adr/0022-each-source-import-ends-with-a-queued-index-request.md) |

## Source lock and manual syncs

Before any manual ingestion, we check the source lock, because it decides whether a run may write. Each source has one source lock, a record in SystemStateTable that names its owner, either an import run or an index run. To understand the lock, its expiries and its recovery, read the [Sync reference](system/sync-reference.md#the-source-lock-and-its-recovery), and to see the machines that take and release it, see [Sync machines, state by state](system/sync-reference.md#sync-machines-state-by-state).

- A run that finds the record held skips. It ends in the state `Skipped`, writes nothing and sends no email. To see which run owns the record, read the `lock#<source>` item.
- A skipped source is normal while another run owns it, for example during a long first import. It is not a failure to retry, because that run finishes the work.

ImportSource starts twice a day for each source, at 03:00 and 12:00 UTC, when the schedules are on. A manual run at any time is safe, because the ownership check decides. This command shows what runs now:

```bash
for M in $INGESTION_STACK-import-source $INGESTION_STACK-index-source; do
  SM=$(aws stepfunctions list-state-machines \
    --query "stateMachines[?name=='$M'].stateMachineArn" --output text)
  aws stepfunctions list-executions --state-machine-arn "$SM" --status-filter RUNNING
done
```

The repository names no role that starts or stops a sync by hand. Redrive is denied on both machines and their child executions via `SyncNoRedrive` ([Limits and trade-offs](system/sync-reference.md#limits-and-trade-offs)); start a new run instead.

### Recovery is automatic

A run that ended without its release leaves its record, for example after a timeout, an abort, a failed release or a failed step that marks the source as being indexed (the state `MarkDraining`). The next schedule inspects the record once and recovers it when that is safe, as the [Sync reference](system/sync-reference.md#the-source-lock-and-its-recovery) describes, so we do not delete it.

- A running owner always causes a skip. Nothing stops an execution or a job.
- An ended import run needs its expiry plus 960 s, as [When the next import can run](system/failure-modes-document-path.md#when-the-next-import-can-run) gives.
- Never release a record by hand while its job runs. If a record must be released by hand, use a conditional delete that matches the observed `lockOwner`, after the owning execution ended and its job ended or was definitively refused.

```bash
# Sets SYSTEM_STATE_TABLE if it is empty, so this block runs on its own.
SYSTEM_STATE_TABLE="${SYSTEM_STATE_TABLE:-$(aws cloudformation describe-stack-resources --stack-name "$INGESTION_STACK" \
  --query "StackResources[?ResourceType=='AWS::DynamoDB::Table' && contains(LogicalResourceId,'FreshnessTable')].PhysicalResourceId" --output text)}"

aws dynamodb get-item --table-name "$SYSTEM_STATE_TABLE" \
  --key '{"pk":{"S":"lock#gitlab"}}' --consistent-read
```

| What | Where it lives |
|---|---|
| The item and its owner | `lock#<source>`, with the owner `import#<run>` or `index#<run>` |
| The setting that turns the schedules on or off | `syncSchedulesEnabled` |
| The policy `SyncNoRedrive` and the step that attaches it | [Create the Owner's AWS role](deploy/hand-over.md#create-the-owners-aws-role) |
| The queue design | [ADR-0022](adr/0022-each-source-import-ends-with-a-queued-index-request.md) |

## Rotate the shared secret

In order to replace the shared secret that Backstage sends in `x-rag-shared-secret`, write a new bare string value to `ProxySecret` in `RagRetrievalStack` and update `rag.sharedSecret` in Backstage. This applies only in API protection mode `secret-header` ([API protection modes](system/answering.md#api-protection-modes)).

Before rotating the secret, confirm mode `secret-header` is deployed, set Region `eu-west-1`, and coordinate with the Backstage owner. This procedure needs `cloudformation:DescribeStackResources` and `secretsmanager:PutSecretValue` on `ProxySecret` (role assignment is open in [Status and risks](system/status-and-risks.md#operations), row 5.6). Plan rotation as a short chat outage: warm Lambda environments keep the old secret until AWS recycles them, so users see 403 `request/forbidden` and open conversations restart during the overlap window. Live rotation in `secret-header` mode has not been tested on a deployed stack.

1. Look up `ProxySecret`, generate a new bare secret (no JSON wrapper, no trailing newline) in a private temporary file outside the repository, and upload it:

   ```bash
   SECRET_ARN=$(aws cloudformation describe-stack-resources --stack-name "$RETRIEVAL_STACK" \
     --query "StackResources[?ResourceType=='AWS::SecretsManager::Secret' && contains(LogicalResourceId,'ProxySecret')].PhysicalResourceId" --output text)
   umask 077
   SECRET_FILE=$(mktemp "${TMPDIR:-/tmp}/rag-shared-secret.XXXXXXXX")
   openssl rand -hex 32 | tr -d '\n' > "$SECRET_FILE"
   aws secretsmanager put-secret-value --secret-id "$SECRET_ARN" --secret-string "file://$SECRET_FILE"
   ```

   Expect `put-secret-value` to print a new `VersionId`.

2. Pass the new value from `$SECRET_FILE` to the Backstage owner over your secret channel, then remove the temporary file (`rm -P "$SECRET_FILE"` on macOS, or `shred -u "$SECRET_FILE"` on Linux/CloudShell).
3. The Backstage owner sets `rag.sharedSecret` to the new value and restarts the Backstage backend.
4. Confirm recovery after warm Lambda environments recycle: ask a question in Backstage and expect a cited answer (HTTP 200), and confirm `/rag/audit-retrieval` shows no new `request/forbidden` records. Do not use `pnpm run quick-check` for this check, because it sends no `x-rag-shared-secret` header and always gets 403 in mode `secret-header`.

??? note "Why warm Lambda environments return 403 during rotation"

    Each query Lambda execution environment reads `ProxySecret` once on the first request that needs it and caches that successful read until AWS recycles the environment (AWS states no exact maximum life, noting environments recycle "every few hours", [AWS docs: Understanding the Lambda execution environment lifecycle](https://docs.aws.amazon.com/lambda/latest/dg/lambda-runtime-environment.html)). Failed reads are not cached. Because session ids are signed with a key derived from `ProxySecret`, open conversations from before the rotation start a new conversation after it.

??? example "Rotation, step by step"

    ```mermaid
    %%{init: {"sequence": {"wrap": true, "width": 120, "actorMargin": 20, "noteMargin": 6, "messageMargin": 22}}}%%
    sequenceDiagram
      participant Op as Authorised role
      participant SM as Secrets Manager
      participant BS as Backstage
      participant W as Warm Lambda
      participant C as Cold Lambda
      Op->>SM: put-secret-value (new value)
      Note over W: keeps the old value until it recycles
      Op->>BS: set rag.sharedSecret, restart the backend
      BS->>W: request with the new value
      W-->>BS: 403 request/forbidden
      BS->>C: request with the new value
      C->>SM: read the secret at cold start
      C-->>BS: 200
      Note over BS,C: an open conversation starts a new conversation (session id signed under the old secret)
    ```

| What | Where it lives |
|---|---|
| The setting that turns the mode on | `--context apiProtection=secret-header` |
| The matching failure rows | Q3.0, O7 and Q7.14 in [failure modes](system/failure-modes.md) |
| The decision for both modes | [ADR-0020](adr/0020-the-api-is-public-unless-a-shared-secret-header-protects-it.md) |

## Deploy a change

Production deploys go only through GitLab CI, as [2. Deploy](deploy/deploy.md) describes, and a dev account uses only the laptop script, as [Update the dev account](deploy-dev-from-a-laptop.md) describes. The script always passes the model ARN, because without it every `/query` gets HTTP 502. After a deploy, we run the [quick check](#quick-check).

| What | Where it lives |
|---|---|
| The script and the setting | `./scripts/deploy-dev.sh` and `modelArn` |
| The reason | [Rules that protect the account](deploy-dev-from-a-laptop.md#rules-that-protect-the-account) |

## Quick check

A quick check verifies that the main paths of the system work after a deploy with `RAG_BASE_URL=".../prod/" pnpm run quick-check`. Its 7 checks confirm that a grounded question returns HTTP 200 with at least 1 citation, `latencyMs` and `traceId`, that an unanswerable question gets a refusal, that empty text gets 400, and that `POST /feedback` accepts a verdict. When a check fails, the command exits with a non-zero code. For manual calls, a Bruno collection holds ready-made requests to `/query` and `/feedback`. You will find the jobs that CI runs on every change in the [GitLab CI pipeline](ci-pipeline.md#jobs-and-stages).

??? note "How quick-check reports HTTP failures"

    Verified against a local server returning fixed status codes:

    - Status `403` gives exit code 1 and *"the API refused the request (access denied; API mode `secret-header` refuses a client without the header) - not a deploy failure"*.
    - Status `502` gives exit code 1 and *"a backend failure - check the query Lambda logs and the traceId"*.
    - A missing `RAG_BASE_URL` gives exit code 2 and names the variable.

## Roll back

In order to undo a bad deploy, we roll back the answering stack only. The corpus and the ingestion state have no 1-step rollback, so for them we fix the source and start a sync again:

| Situation | Action | Time | Caveat |
|---|---|---|---|
| Bad `/query` behaviour | Redeploy `RagRetrievalStack` at the previous commit, or set `modelArn` (or another context value) back to its old value | The deployment time varies | Production uses reviewed GitLab CI; dev uses the laptop script. |
| Corpus and ingestion state | Fix the source, then start a sync again. Do not redeploy the previous revision. | The next sync | There is no 1-step rollback for the corpus. `RETAIN` on a table is not a backup. |

### Roll back in dev

In dev we redeploy only `RagRetrievalStack` from the last good commit with the laptop script, as [Roll back a bad deploy](deploy-dev-from-a-laptop.md#roll-back-a-bad-deploy) describes step by step.

### Roll back in production

The CI jobs deploy both stacks at the reviewed revision, so in production we roll back with a revert commit:

1. Revert the bad commit on a new branch and push it to the company GitLab project, the remote `company` from step 1 of [2. Deploy](deploy/deploy.md):

   ```bash
   git switch -c revert-<bad-commit> main
   git revert <bad-commit>
   git push -u company revert-<bad-commit>
   ```

2. Open a merge request. The Owner reviews it and merges it to the protected branch.
3. On the protected-branch pipeline, run `deployment:review`, read the diff, record written approval, then run `deployment:production`, as [Deploy a new version to stacks that exist](deploy/change-a-running-system.md#deploy-a-new-version-to-stacks-that-exist) describes.
4. Ask one question that an indexed page answers, as the last steps of the same section describe.

No old API endpoint exists to roll back to. When the API URL changes, we update `rag.apiBaseUrl` in the Backstage host config, as `frontend/packages/backstage-plugin-rag/README.md` describes.

For the corpus and the ingestion state, the next sync brings the S3 objects and the sync state forward to the correct state. If we doubt the integrity of the corpus, we set the [Spend stop](#spend-stop) first, because it blocks every answer. Then we investigate, and answering stays closed until we clear the Spend stop on purpose. We test the snapshot and rebuild procedure that we plan to rely on.

## Recover

When a resource is lost or must be replaced, a rollback does not fix it, and we use the procedures below.

### Recover a table

In order to restore lost items from `SystemStateTable` or `FeedbackTable`, use DynamoDB point-in-time recovery (PITR, enabled in production only). `ConversationTable` has no PITR.

| Table | If you lost it |
| --- | --- |
| SystemStateTable (CDK id `FreshnessTable`) | PITR restores the Spend stop, last complete syncs and locks to a new table. A re-sync rebuilds only the last complete syncs. Daily counters carry a TTL and self-correct. |
| `FeedbackTable` | PITR restores verdicts within its 35-day window (raw verdicts carry a 30-day TTL). |
| `ConversationTable` | Open conversations restart; each item expires after 24 hours anyway. |

!!! warning "Replacing SystemStateTable silently disengages the Spend stop"

    A missing `pk='spend-stop'` row allows `/query` spend with no error, and a fresh sync writes only last complete syncs. Before any deploy or recovery that replaces `SystemStateTable`, check whether the Spend stop is engaged; afterwards, re-engage it and confirm `get-item --consistent-read` prints `true` ([Spend stop](#spend-stop)).

Before restoring a table, set Region `eu-west-1` and get Owner approval before changing production tables. This procedure needs `cloudformation:DescribeStackResources`, `dynamodb:DescribeContinuousBackups`, `dynamodb:RestoreTableToPointInTime` on the source table, `dynamodb:DescribeTable`, plus `dynamodb:GetItem` and `dynamodb:PutItem` on `SystemStateTable` (role assignment is open in [Status and risks](system/status-and-risks.md#operations), row 5.6). The restore writes the data into the new table with the permissions of the AWS identity that starts it, so that identity also needs `dynamodb:PutItem`, `dynamodb:UpdateItem`, `dynamodb:DeleteItem`, `dynamodb:GetItem`, `dynamodb:Query`, `dynamodb:Scan` and `dynamodb:BatchWriteItem` on the restored table, and must keep them until the restore ends ([AWS docs: Using IAM with DynamoDB backup and restore](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/backuprestore_IAM.html)).

A restored table does not carry over the Time to Live (TTL), DynamoDB Streams or PITR settings of the source table ([AWS docs: Restoring a DynamoDB table to a point in time](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/PointInTimeRecovery.Tutorial.html)). On a restored `SystemStateTable` the daily counters no longer expire, and on a restored `FeedbackTable` the 30-day TTL of the verdicts and the stream that `FeedbackNotify` reads are both off until someone sets them again.

We have not run steps 1 to 3 on a deployed stack, so if a step gives a result that is not described here, stop and report the exact output.

1. Confirm PITR is enabled and inspect its restorable window:

   ```bash
   TABLE_NAME=$(aws cloudformation describe-stack-resources --stack-name "$INGESTION_STACK" \
     --query "StackResources[?ResourceType=='AWS::DynamoDB::Table' && contains(LogicalResourceId,'FreshnessTable')].PhysicalResourceId" --output text)
   aws dynamodb describe-continuous-backups --table-name "$TABLE_NAME" \
     --query 'ContinuousBackupsDescription.PointInTimeRecoveryDescription.[PointInTimeRecoveryStatus,EarliestRestorableDateTime,LatestRestorableDateTime]'
   ```

   For `FeedbackTable`, query `RagRetrievalStack` with `contains(LogicalResourceId,'FeedbackTable')`. Expect `ENABLED`.

2. Restore to a **new** table (DynamoDB PITR cannot overwrite a table in place):

   ```bash
   aws dynamodb restore-table-to-point-in-time \
     --source-table-name "$TABLE_NAME" \
     --target-table-name "${TABLE_NAME}-restored-$(date -u +%Y%m%dT%H%M%SZ)" \
     --use-latest-restorable-time
   ```

   To restore to a specific moment inside the window, replace `--use-latest-restorable-time` with `--restore-date-time "<YYYY-MM-DDTHH:MM:SSZ>"`.

3. Confirm the restored table reaches `ACTIVE`:

   ```bash
   aws dynamodb describe-table --table-name "<restored-table-name>" \
     --query 'Table.[TableStatus,ItemCount]' --output text
   ```

   Expect `ACTIVE`.

4. Stop and report in production before cutover. CloudFormation still points the stacks' Lambdas, Step Functions and `FeedbackNotify` stream at the original table name and ARN. Cutting the stacks over to a restored table (or copying items back and re-attaching `FeedbackTable`'s stream) has no tested procedure in this repository (unverified; tracked in [Release checks](release-checks.md#point-11-a-restore-and-re-index-drill)). Do not delete state files or stacks without an approved recovery plan.

### Replace the Knowledge Base in dev

Some settings of the Knowledge Base and the index can be set only once, so changing them forces replacement and fails a normal deploy with `409 AlreadyExists` on the fixed Knowledge Base name (`AGENTS.md`, "Cannot change in place"). This procedure is for development only.

1. Set each Knowledge Base data source to the data deletion policy `RETAIN`, then delete the vector index, as steps 1 to 3 of [Tear down the dev stacks](#tear-down-the-dev-stacks) show. Do not skip `RETAIN`: each data source has the policy `DELETE`, and after the index is gone the destroy then fails with "Unable to delete data from vector store" and leaves the stack `DELETE_FAILED`. Do not use `delete-vectors`, because it needs an explicit `--keys` list.
2. Destroy both stacks with the same `CTX` array used at deploy time. `$SUFFIX`, `$INGESTION_STACK` and `$RETRIEVAL_STACK` are the names of your branch copy ([One copy per branch](deploy-dev-from-a-laptop.md#one-copy-per-branch)); the `--context deploymentName` option makes CDK build the stacks with those names. `cdk destroy` of the ingestion stack also selects the retrieval stack, which depends on it, so we name both and pass `--force`:

   ```bash
   pnpm exec cdk destroy $RETRIEVAL_STACK $INGESTION_STACK --force $CTX --context deploymentName=$SUFFIX
   ```

3. Deploy fresh with `./scripts/deploy-dev.sh --deploy $CTX`.
4. Confirm `$INGESTION_STACK` reaches `CREATE_COMPLETE` and `aws bedrock-agent list-knowledge-bases --query "knowledgeBaseSummaries[?name=='rag-s3v-kb${SUFFIX:+-$SUFFIX}'].status" --output text` prints `ACTIVE`.

### Replace the Knowledge Base in production

In production the dev procedure fails, because the protections work as designed. `RagIngestionStack` deploys with termination protection on, so `cdk destroy` is refused until we disable the protection. Every stateful resource also has the removal policy `RETAIN`, so a destroy or a replacement orphans these resources instead of deleting them. An orphaned resource stays in AWS but belongs to no stack.

The Knowledge Base is the only retained resource of this stack with a fixed name (`rag-s3v-kb`). A retained Knowledge Base with that name is exactly what causes `409 AlreadyExists`, so "deploy fresh" hits the same error that the procedure tries to avoid. The corpus bucket, the vector bucket and the index use names that CloudFormation generates, so they do not collide. The retained audit log group `/rag/audit-retrieval` of `RagRetrievalStack` also has a fixed name.

Before this sequence, we identify the resources and their contents and confirm a tested backup and recovery plan. The Owner must authorise deletion, and we stop if the contents or the recovery plan are unknown. The replacement needs a maintenance window and a manual cleanup:

1. Set the [Spend stop](#spend-stop).
2. Disable termination protection on the stack, as [Delete the production stacks](#delete-the-production-stacks) shows.
3. Delete the vector index as in dev.
4. Run `cdk destroy`.
5. Delete the orphaned Knowledge Base by hand with `aws bedrock-agent delete-knowledge-base --knowledge-base-id <id>`. Also delete any other retained resource whose name the fresh deploy needs.
6. Deploy.
7. Run one full sync.
8. Verify the stored objects, clear the Spend stop and ask a verification question.

## Delete the production stacks

We delete the production stacks on purpose. A deletion is not a rollback and not a way to recreate a resource; for those, use [Roll back](#roll-back) and [Replace the Knowledge Base in production](#replace-the-knowledge-base-in-production). The Owner must approve the deletion in writing, and we stop and report if the Owner has not.

Production deploys run only in the protected company GitLab pipeline, and the CDK entry point refuses the production context outside it, so `cdk destroy` is not available for production. The pipeline has no deletion job, and the identity of the deploy jobs holds no right to delete a stack ([The AWS identity](deploy/deploy.md#the-aws-identity) lists its rights). The person with AWS admin rights therefore runs the CloudFormation commands below, as [Clear a failed stack](deploy/when-a-step-fails.md#clear-a-failed-stack) does for a failed first deploy. Adding a deletion job to the pipeline is a code change for the Developer, and we have not decided which of the 2 paths the company uses.

The deletion removes some resources with each stack and retains others:

| Stack | Deleted with the stack | Retained (`RETAIN`) |
|---|---|---|
| `RagRetrievalStack` | The API, the query Lambda, the guardrails, the Pipe, the secret `ProxySecret` and the alarms | `ConversationTable`, `FeedbackTable`, the log group `/rag/audit-retrieval`, and with `invocationLogging=on` the log group `/rag/bedrock-invocations` and its KMS key |
| `RagIngestionStack` | The sync machines, the schedules, the Lambdas, the queues, the `OpsAlerts` topic, the alarms and the log groups of the Lambdas | The corpus bucket, SystemStateTable (CDK id `FreshnessTable`), the secrets `GitlabToken` and `ConfluenceToken`, the vector bucket, the vector index, the Knowledge Base with its data sources and its role |
| `RagDocsStack` (only when context `docsStack=true` deployed it) | The distribution | The docs bucket |

Retained resources keep costing money and keep their data, which includes personal data in the audit log and the feedback table ([Personal data and retention](system/data-flow-inventory.md)). Delete them by hand only when the Owner approves, because `RETAIN` is not a backup.

1. Get the Owner's written approval, and record which retained resources stay and which go.
2. [Stop the sync](#stop-the-sync) so that no run or ingestion job is in progress.
3. Turn off termination protection on each stack that exists:

   ```bash
   for STACK in RagRetrievalStack RagIngestionStack RagDocsStack; do
     aws cloudformation update-termination-protection --no-enable-termination-protection \
       --stack-name "$STACK" --region eu-west-1
   done
   ```

   A stack that does not exist returns an error: skip it.
4. Delete `RagRetrievalStack` first, because it imports values from `RagIngestionStack`, then `RagIngestionStack`, then `RagDocsStack` if it exists. Wait for each delete to finish:

   ```bash
   aws cloudformation delete-stack --stack-name RagRetrievalStack --region eu-west-1
   aws cloudformation wait stack-delete-complete --stack-name RagRetrievalStack --region eu-west-1
   aws cloudformation delete-stack --stack-name RagIngestionStack --region eu-west-1
   aws cloudformation wait stack-delete-complete --stack-name RagIngestionStack --region eu-west-1
   ```

   If a stack ends in `DELETE_FAILED`, open its CloudFormation Events tab, which names the resource that blocked it, and report it.
5. Check that the stacks are gone and list what stays:

   ```bash
   aws cloudformation describe-stacks --region eu-west-1 --query "Stacks[?starts_with(StackName,'Rag')].StackName"
   aws bedrock-agent list-knowledge-bases --region eu-west-1 --query "knowledgeBaseSummaries[?name=='rag-s3v-kb']"
   aws s3vectors list-vector-buckets --region eu-west-1
   aws dynamodb list-tables --region eu-west-1
   aws logs describe-log-groups --region eu-west-1 --log-group-name-prefix /rag/
   ```

6. Delete a retained resource only after the Owner approves it. Delete the data sources before the index, because deleting a data source removes its vectors from the index:
   1. `aws bedrock-agent delete-data-source` for each data source, then `aws bedrock-agent delete-knowledge-base --knowledge-base-id <id>`.
   2. `aws s3vectors delete-index --vector-bucket-name <B> --index-name <I>`, then `aws s3vectors delete-vector-bucket --vector-bucket-name <B>`.
   3. The corpus bucket keeps old versions, so remove every object version and delete marker (the console action "Empty" does it), then `aws s3api delete-bucket`.
   4. `aws dynamodb delete-table --table-name <name>` for SystemStateTable, `FeedbackTable` and `ConversationTable`.
   5. `aws secretsmanager delete-secret --secret-id <name> --recovery-window-in-days 7` for `GitlabToken` and `ConfluenceToken`.
   6. `aws logs delete-log-group --log-group-name /rag/audit-retrieval`, and the same for `/rag/bedrock-invocations` if it exists. Then `aws kms schedule-key-deletion --key-id <id> --pending-window-in-days 7` for the invocation log key.
   7. Delete the Knowledge Base role in IAM and the docs bucket if they exist.

Leave the `CDKToolkit` stack, because every later deploy to the account needs it. Never delete a stack whose name does not start with `Rag`.

## Review the Non-answer check

The Non-answer check is the model call after the Grounding check that tests whether the reply actually answers the question (refusing when the reply only says the documents hold no answer). In order to review the Non-answer check 30 days after go-live, the Owner needs a count from the audit log. The [owner actions](system/status-and-risks.md#the-review-of-the-non-answer-check) says why the review exists. The count holds numbers only, no question text.

1. Take the go-live date, the day Users got access, and do the count 30 days after it. The audit log keeps records for 30 days, so do not wait longer than that.
2. Run this query in CloudWatch Logs Insights on the log group `/rag/audit-retrieval` in eu-west-1, with the time range from the go-live date to now:

   ```text
   filter outcome = 'answered' or (outcome = 'refused' and @message like /"type":"non-answer-check"/)
   | fields strcontains(@message, '"type":"non-answer-check"') as refusedByCheck
   | stats count(*) as checkCalls, sum(refusedByCheck) as checkRefusals
   ```

3. Report the 2 numbers, `checkCalls` and `checkRefusals`, and the time range. The query returns one row with both numbers.

The check runs on every answered record and on every record that it refused, so those 2 together are its calls. A record that it refused has a step of type `non-answer-check` in its steps. An answered record whose check failed carries the step type `non-answer-check/backend-unavailable` and still counts as a call, and the query does not count it as a refusal. A time range that starts before the first record, or a go-live date that is not the first day of traffic, changes the counts, so report the range you used.

The query ran in dev on 2026-12-22 over 10 records and returned `checkCalls` 7 and `checkRefusals` 1. If it returns an error or a row of 0, report the exact output and stop.

## Weekly report

In order to find the questions the system could not answer, the Owner runs a CloudWatch Logs Insights saved query every Monday, by hand in the CloudWatch console. It lists the questions refused with a `no-evidence` or `non-answer-check` step and leaves out refusals that also carry a `guardrail-intervened` step:

1. Open CloudWatch, Logs Insights, "Queries", and choose "RAG unanswered questions (run for 7 days)".
2. Set the time range to the last 7 days. A saved query keeps no time range, so you must set it.
3. Run it. It selects the log group `/rag/audit-retrieval` itself.

Each row is one question, in lower case and trimmed. `asks` is how many times people asked it, and `lastAsked` is the latest time. The rows are refused questions with a `no-evidence` step (no cited passage) or a `non-answer-check` step (the Non-answer check judged that the reply did not answer the question). The step can follow session or rewrite steps, and refusals with a `guardrail-intervened/*` step are not in the list.

A high `asks` count means a real gap. A question that holds 2 or more asks in one sentence is a multi-part question. Refused multi-part questions are the evidence that can reopen the decision that no answer path runs an agentic loop, so we note them for the Owner. Then we act on each gap:

- If the answer is missing from the docs, we send the question to the content owner of the project or space. The content owner adds or fixes the page, and the next sync indexes it.
- If the page exists but the system still refuses, we add an evaluation set case for the question and look at retrieval.

The result shows question text, so we read it in the console only and do not copy it into email, chat or a file. The report has no schedule, export or dashboard widget.

## Tear down the dev stacks

In order to remove the dev stacks cleanly without hitting `DELETE_FAILED` on the vector bucket, set each Knowledge Base data source to `RETAIN`, delete the vector index, destroy both stacks, and delete the leftover custom-resource log groups. For a branch copy, set `$SUFFIX`, `$INGESTION_STACK` and `$RETRIEVAL_STACK` first, as [One copy per branch](deploy-dev-from-a-laptop.md#one-copy-per-branch) shows, and delete only names that end in your suffix. For production, use [Delete the production stacks](#delete-the-production-stacks). Never destroy a stack whose name does not start with `Rag`, never destroy a stack that holds real data, and leave `CDKToolkit`.

1. Look up the Knowledge Base, its data sources, the vector bucket and its index:

   ```bash
   KB=$(aws cloudformation describe-stack-resources --stack-name "$INGESTION_STACK" \
     --query "StackResources[?ResourceType=='AWS::Bedrock::KnowledgeBase'].PhysicalResourceId | [0]" --output text)
   aws bedrock-agent list-data-sources --knowledge-base-id "$KB" --query "dataSourceSummaries[].dataSourceId" --output text
   aws s3vectors list-vector-buckets
   aws s3vectors list-indexes --vector-bucket-name <BUCKET_NAME>
   ```

2. For each data source id, set the data deletion policy to `RETAIN`:

   ```bash
   aws bedrock-agent get-data-source --knowledge-base-id "$KB" --data-source-id <DATA_SOURCE_ID> \
     --query "dataSource.{knowledgeBaseId:knowledgeBaseId,dataSourceId:dataSourceId,name:name,dataSourceConfiguration:dataSourceConfiguration,vectorIngestionConfiguration:vectorIngestionConfiguration}" \
     > ds.json
   aws bedrock-agent update-data-source --cli-input-json file://ds.json --data-deletion-policy RETAIN \
     --query "dataSource.dataDeletionPolicy" --output text
   ```

   Expect `RETAIN`.

3. Delete the vector index (this empties the vector bucket):

   ```bash
   aws s3vectors delete-index --vector-bucket-name <BUCKET_NAME> --index-name <INDEX_NAME>
   ```

4. Destroy the retrieval stack first (it depends on the ingestion stack), passing the same `CTX` array used at deploy time and the suffix of your copy:

   ```bash
   pnpm exec cdk destroy $RETRIEVAL_STACK $INGESTION_STACK --force $CTX --context deploymentName=$SUFFIX
   ```

5. List and delete the leftover custom-resource log groups (2 by default, 3 with `invocationLogging=on`):

   ```bash
   for PREFIX in $INGESTION_STACK $RETRIEVAL_STACK; do
     aws logs describe-log-groups --log-group-name-prefix "$PREFIX" --query "logGroups[].logGroupName" --output text
   done
   aws logs delete-log-group --log-group-name <NAME>
   ```

6. Confirm the teardown is complete: `aws cloudformation describe-stacks --query "Stacks[?starts_with(StackName,'Rag')].StackName"` lists no stack of your copy, `aws s3vectors list-vector-buckets` prints an empty `vectorBuckets` list, and the loop of step 5 prints only log groups of other copies, or nothing.

??? note "Why the vector index must be deleted before cdk destroy"

    AWS deletes an S3 vector bucket only when it is empty, while each Knowledge Base data source defaults to deletion policy `DELETE`, which fails with "Unable to delete data from vector store" if the index is deleted first. Setting each data source to `RETAIN`, deleting the index, and then destroying the stacks avoids `DELETE_FAILED`. `delete-vectors` is not used because it requires an explicit `--keys` list. In dev, `CorpusBucket` empties itself (`autoDeleteObjects`). If a stack still gets stuck, check its CloudFormation Events tab.
