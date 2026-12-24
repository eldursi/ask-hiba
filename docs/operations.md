# Operations

In order to keep the deployed system running in dev and in production, we follow the procedures below. When an alarm fires, we start at the [alarms page](RUNBOOK.md). Each deployment has 2 stacks, `AskHibaIngestionStack` (the sync) and `AskHibaRetrievalStack` (answering), described in the [AWS architecture](system/architecture.md#the-ingestion-and-retrieval-stacks). The procedures cover reading the audit record, the Spend stop, stopping and replaying a sync, removing withdrawn content, the source lock and the weekly checks. To roll back, recover or delete stacks, use [Roll back, recover and delete](operations-change-and-recover.md).

The production account is deployed through the [deployment guide](deployer-guide.md). To delete the `AskHiba` stacks, follow [Delete the production stacks](operations-change-and-recover.md#delete-the-production-stacks).

## Before you run a command

Every operational command below assumes the same shell. We record no account ids or URLs here, so we read them from the outputs of our own stacks, and we work in the AWS Region eu-west-1 (Ireland):

```bash
export AWS_PROFILE=<your ask-hiba profile>   # deploy only AskHiba* stacks
export AWS_REGION=eu-west-1 AWS_DEFAULT_REGION=eu-west-1
```

In a dev branch copy the stacks and the audit log group carry the suffix of the branch. Set `$INGESTION_STACK`, `$RETRIEVAL_STACK`, `$AUDIT_LOG_GROUP` and, where a procedure uses it, `$SUFFIX` (the suffix of the branch) first, as [One copy per branch](deploy-dev-from-a-laptop.md#one-copy-per-branch) shows. In production and in a copy without a suffix, these lines give the fixed names:

```bash
INGESTION_STACK=${INGESTION_STACK:-AskHibaIngestionStack}
RETRIEVAL_STACK=${RETRIEVAL_STACK:-AskHibaRetrievalStack}
AUDIT_LOG_GROUP=${AUDIT_LOG_GROUP:-/ask-hiba/audit-retrieval}
```

The write actions in the procedures below are not on the read-only Owner AWS role, and which role runs them is open ([Status and risks](system/status-and-risks.md#operations), row 5.6).

## Diagnose a user report

The system writes an audit record for every `/query` request, including the requests that the API entry rejects, and keeps the records in the CloudWatch log group `/ask-hiba/audit-retrieval` for 30 days. To link a user report to its record, we search by `traceId`. When a record is missing, the kind of request matters, because the kinds behave differently when the audit write fails:

| Request | If the audit write fails, the user gets | A missing record means |
|---|---|---|
| Answered | The audit error (502 `audit/backend-unavailable`) instead of the answer: the request is refused | A real defect: every delivered answer has a record |
| Rejected at the API entry: a disallowed origin, a wrong content type, a malformed body | The rejection as usual: best effort | Nothing: the request can still have arrived |
| Blocked by API Gateway: throttle, Lambda throttle, cold-start failure, or a future protection layer | No Lambda ran, so no record is written | Normal. Read the API Gateway metrics (`4XXError`, `5XXError`, `Latency`) in CloudWatch. The stack keeps no API Gateway log. |
| Rate-limited by the Backstage backend plugin: 429 with `Retry-After: 5` | The API never saw it | Normal. Search the Backstage backend log for `ask-hiba request limited` (hashed user only). |

In front of the Lambda sit the API Gateway stage throttle and the Backstage limits, which the [Question path reference](system/question-path-reference.md#limits-on-the-question-path) lists.

### Audit record queries

Run these CloudWatch Logs Insights queries against the audit log group (`$AUDIT_LOG_GROUP`, `/ask-hiba/audit-retrieval` in production) in `eu-west-1` (`logs:StartQuery`, `logs:GetQueryResults`; the Owner's AWS role holds both):

- Find top senders by `sourceIp` (cap or throttle alarms):

  ```text
  stats count(*) as requests by sourceIp | sort requests desc | limit 20
  ```

- Read 5xx errors and their `errorKind` / `errorDetail`:

  ```text
  filter status >= 500 | fields @timestamp, traceId, status, errorKind, errorDetail | sort @timestamp desc | limit 50
  ```

- Read refused questions. The refusal reason can follow session, rewrite or guardrail steps, so read `@message` to see every step:

  ```text
  filter outcome = 'refused' | fields @timestamp, traceId, queryText, @message | sort @timestamp desc | limit 50
  ```

- Look up a single report by `traceId`:

  ```text
  filter traceId = '<traceId>' | fields @timestamp, outcome, status, errorKind, errorDetail, steps.0.type, steps.1.type, citedUris.0, contextUsagePercent
  ```

Logs Insights flattens a list into indexed fields, so `steps` and `citedUris` return no column; use `steps.0.type`, `steps.1.type` and `citedUris.0`, one field for each position you need, or `@message` to read the whole record. The fields `errorKind` and `errorDetail` appear only in a record that has an error, so a missing column there is normal. If a query returns an error, report the exact output.

### A thumbs-down report

A thumbs-down report is negative feedback from a user. We find the audit record of the same question by its trace id and read the outcome, the status and the internal failure message, which the response withholds on purpose. The record carries these fields:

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

A cited URL can differ from the key of a retrieved source, so we match a cited page to the retrieved sources by their key and do not compare strings. `citedUris` and `contextUsagePercent` tell a retrieval problem from a generation problem:

| What you see | What it means |
|---|---|
| `citedUris` are the wrong documents | A retrieval problem. Check the corpus, the embedding and the deprecation filter |
| `citedUris` are the right documents | A generation problem. The model had the evidence and misread it |
| `contextUsagePercent` very low | The answer cites a small share of the retrieved passages. Check the ranking and the number of results |
| `citedUris` empty on an answer | It answered without citing anything; check the code that decides to answer or refuse, and the refusal path |

### A refusal with the block text

A guardrail block message means the Amazon Bedrock Guardrails check blocked the question; it is not a missing answer. The [chat messages page](system/chat-messages.md#guardrail-block-outside-what-i-can-answer) shows its title and text, and the audit record has `outcome: refused` with the step `guardrail-intervened/input`, which means the question was blocked as a prompt attack or as harmful content. A fair question that was blocked is a false positive, and for that case we do these steps:

1. We read the `queryText` in the audit record.
2. We change the filter strength.
3. We deploy, which creates a new guardrail version.

No single block raises an alarm, but `ObservabilityRefusalsAlarm` fires when many questions are refused.

### A follow-up question

The audit record holds `sessionHash`, the SHA-256 of the session id (never the raw id). To find every question of one conversation:

1. Take the `sessionId` that the user's browser received.
2. Hash it: `printf '%s' '<session id>' | shasum -a 256`.
3. Search `/ask-hiba/audit-retrieval` for that hash.

The record then says what happened to the question and its answer:

- A restarted conversation (`sessionRestarted: true`) means the question did not continue the earlier conversation, because the id is malformed, expired or unknown.
- A failed save (`sessionSaveFailed: true`) means the answer was served but the question and answer were not saved, so the next follow-up lacks it ([failure mode Q7.17](system/failure-modes-question-path.md#q717-the-conversation-store-or-the-follow-up-rewrite-fails)).

### The index status read and the retriever

Two audit fields explain an answer that used a fallback. The record shows the raw failure message (`indexReadError`) when the index status could not be read, and the answer then continues with an unknown index age. The record also shows (`hybridFallback: true`) when the full-text field was not ready, so the search ran vector-only (failure mode Q7.15). Many records with it after a deploy mean that the field is still building.

## Spend stop

The [Spend stop](glossary.md#spend-stop) is an item in `FreshnessTable` ([Cost](system/cost.md#daily-question-cap-spend-stop-and-monthly-budget)). Engaging or resetting it needs `cloudformation:DescribeStackResources`, `dynamodb:PutItem`, `dynamodb:DeleteItem` and `dynamodb:GetItem` on `FreshnessTable`. Three controls stop spending, and none of them stops everything:

| Control | Stops | Does not stop | Set | Reset | User sees |
|---|---|---|---|---|---|
| Spend stop (`FreshnessTable`, `pk=spend-stop`) | Every `/query` before paid work | Ingestion (the sync, its embeddings and ingestion jobs) | `put-item` below, or the Budget watcher at 100 % of the monthly budget | `delete-item` below, by hand only | 429 `cost/spend-stop` |
| Disable the sync schedules | New scheduled ImportSource runs (1 per source) | A run already in progress; answering | `update-schedule --state DISABLED` in [Stop the sync](#stop-the-sync) | The same command with `--state ENABLED` | Nothing at once; `index.stale: true` once the index passes `indexWarnAfterHours` |
| Stop a run | One running ImportSource or IndexSource run | Its Knowledge Base ingestion job | `stop-execution` in [Stop the sync](#stop-the-sync) | Start a new run | As for the schedule |

On every question the cost guard reads the DynamoDB item with `pk=spend-stop`. The Spend stop has 2 states:

- Off: the item is absent, its `engaged` field is absent, or `engaged` is exactly `false`.
- Engaged: any other value, such as `true`, `"yes"` or a number, whatever the DynamoDB type.

```bash
# The lookup matches the CDK id FreshnessTable.
FRESHNESS_TABLE=$(aws cloudformation describe-stack-resources --stack-name "$INGESTION_STACK" \
  --query "StackResources[?ResourceType=='AWS::DynamoDB::Table' && contains(LogicalResourceId,'FreshnessTable')].PhysicalResourceId" --output text)
# ENGAGE (stops /query spend - NOT ingestion, see below):
aws dynamodb put-item --table-name "$FRESHNESS_TABLE" \
  --item '{"pk":{"S":"spend-stop"},"engaged":{"BOOL":true},"engagedBy":{"S":"<you> - <reason>"}}'
# RESET (resume):
aws dynamodb delete-item --table-name "$FRESHNESS_TABLE" --key '{"pk":{"S":"spend-stop"}}'
# CHECK (is it engaged right now?) - `null` (`None` with text output) or {"BOOL": false} means NOT
# engaged, and `null` is also what a replaced table looks like. Any other value means engaged. The
# query reads the whole `engaged` attribute because its type is not always BOOL.
# --consistent-read because the guard reads it that way.
aws dynamodb get-item --table-name "$FRESHNESS_TABLE" \
  --key '{"pk":{"S":"spend-stop"}}' --consistent-read --query 'Item.engaged'
```

While the Spend stop is engaged, `/query` returns HTTP 429 `cost/spend-stop`, and the chat shows the spending limit message from the [chat messages page](system/chat-messages.md#errors). Only a person resets it. The [cost page](system/cost.md#daily-question-cap-spend-stop-and-monthly-budget) says which budget alert engages it. The sync keeps paying for embeddings and ingestion jobs until the next scheduled sync finishes; [Stop the sync](#stop-the-sync) stops that part.

We engage the Spend stop by hand and do not wait for the automatic path. We read the item back with the check above, and if the write or the read fails, we stop and report the AWS error.

Until someone activates the `project` cost-allocation tag in Billing, the budget matches no spend and never starts the Budget watcher, as the [cost page](system/cost.md#what-the-limits-do-not-cover) explains. [Activate the cost tag](deploy/hand-over.md#activate-the-cost-tag) gives the step and its waits, and until the cost tag check in [Release checks](release-checks.md) has passed, we assume the automatic Budget watcher does not exist and stop spending with the command above.

## Stop the sync

In order to stop the ingestion spend and the ingestion writes, which the Spend stop leaves running, we stop the sync. No single command stops ingestion, so we do these steps. Set Region `eu-west-1` first ([Before you run a command](#before-you-run-a-command)). The steps need these permissions:

- `scheduler:ListSchedules`, `scheduler:GetSchedule` and `scheduler:UpdateSchedule`.
- `iam:PassRole` on the execution role of the schedule, because `update-schedule` sends the role again ([AWS docs: Using identity-based policies in EventBridge Scheduler](https://docs.aws.amazon.com/scheduler/latest/UserGuide/security_iam_id-based-policy-examples.html)).
- `states:ListStateMachines`, `states:ListExecutions`, `states:ListMapRuns` and `states:StopExecution`.
- `bedrock:StopIngestionJob`.

1. Disable the schedule of each source (the first part of the block below).
2. List the ImportSource and IndexSource runs that are in progress (`AskHibaIngestionStack-import-source`, `AskHibaIngestionStack-index-source`).
3. Stop each run with `stop-execution`. Disabling the schedule does not stop a run in flight.
4. List the runs that ImportSource started for each project or space, and stop any that still run. When ImportSource stops, Step Functions stops these runs too, so this step is a check ([AWS docs: Troubleshooting issues in Step Functions](https://docs.aws.amazon.com/step-functions/latest/dg/troubleshooting.html)).
5. Stop the Knowledge Base ingestion job of a stopped IndexSource run (`aws bedrock-agent stop-ingestion-job`).
6. Confirm no executions remain active: run the `list-executions --status-filter RUNNING` command from [Source lock and manual syncs](#source-lock-and-manual-syncs) and expect empty `executions` lists.
7. Re-enable the schedules when the cost cause is fixed. The corpus does not update while a schedule is off. Run the same `update-schedule` command with `--state ENABLED`.

```bash
# The sync fires from 1 EventBridge Scheduler schedule per source.
for NAME in $(aws scheduler list-schedules \
  --query "Schedules[?contains(Name,'ImportSourceSchedule')].Name" --output text); do
  SCHEDULE_FILE=$(mktemp "${TMPDIR:-/tmp}/ask-hiba-schedule.XXXXXXXX")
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

The filter on `ImportSourceSchedule` assumes that the generated schedule names contain that text; no deployed stack has confirmed it. Stop if reading a schedule fails. Keep each temporary file until you re-enable that schedule, then remove it.

A stop part-way leaves state behind:

- The source lock stays in place until a later schedule recovers it ([Source lock and manual syncs](#source-lock-and-manual-syncs)).
  - After a stopped ImportSource run, the source is skipped until the lock expires ([When the next import can run](system/failure-modes-document-path.md#when-the-next-import-can-run)).
  - After a stopped IndexSource run, the next schedule recovers the source once its ingestion job is not active.
- The run advances no last complete sync. The index then turns stale and every answer carries `index.stale: true`, but answering keeps working.
- A stopped IndexSource run leaves its Knowledge Base ingestion job running (step 5).
- Until we re-enable the schedule, the index does not update.

## Daily question cap

In order to limit the number of questions for the whole organisation each day, we set a daily question cap. The day is the UTC day.

| Setting | Default | Dev | Production | Where you set it |
|---|---|---|---|---|
| `dailyCap` | Code default in the [configuration reference](deploy/configuration-reference.md#required-context-keys) | The code default | The value in `deployment/production.json` | Context `dailyCap` |

- The counter is the item `pk=count#<YYYY-MM-DD>` in `FreshnessTable`, with a 2-day `ttl`. The date is part of the key, so the counter starts again each day.
- All users share one hard ceiling, so one User can use all of it. We raise it only after we review the measured cost and the fairness.
- The [cost page](system/cost.md#daily-question-cap-spend-stop-and-monthly-budget) explains what counts against the cap. Over the cap, the API returns HTTP 429 `cost/over-cap`, and `ObservabilityCapReachedAlarm` fires on the first request over the cap ([the alarm](RUNBOOK.md#the-daily-question-cap-is-spent)).

## Withdrawn content

In order to take withdrawn content out of the answers, we rely on the sync for the cases in the table marked Yes, and we follow the procedure below for the cases that the sync does not remove. A scope (a project or space) tracks its writes through its [State file](glossary.md#state-file), [Owner mark](glossary.md#owner-mark), [Removal marker](glossary.md#removal-marker) and per-document [Metadata file](glossary.md#metadata-file) ([Importing and indexing](system/importing-and-indexing.md)).

| Case | Removed by the next sync? | Signal | Action |
|---|---|---|---|
| Deleted at the source: a GitLab file deleted or renamed, or a Confluence page gone from every configured space | Yes: marked removed, even when that run is otherwise incomplete. Its vectors stay until a Knowledge Base ingestion job ends `COMPLETE`. | The email "ask-hiba sync: index failed", when the Knowledge Base ingestion job fails | None. If the removal cannot wait, confirm that the ingestion job ended `COMPLETE`, or use the procedure below. |
| Marked deprecated: front matter `deprecated: true`, or the Confluence `deprecated` label, even when only the label changed | Yes: the sync rewrites the metadata file, and retrieval drops the document. The space listing reads the labelled pages, so a label-only change is fetched. | none | None |
| A newer version is held back: not UTF-8 text, a metadata file that is malformed or over the size cap, or a read that failed in 3 runs | Not cited: the old object stays, but its metadata file turns `deprecated: true`. | `GitLabImportHeldBackAlarm` or `ConfluenceImportHeldBackAlarm` (`HeldBackDocuments-<source>`) | Fix the document at the source. |
| A project or space cannot be listed: private, archived, unreadable to the token, or a GitLab project with an empty repository | No: it is marked unreadable and keeps its text, and answers look normal. | `GitLabImportStaleProjectAlarm` or `ConfluenceImportStaleProjectAlarm` (`StaleProjects-<source>`), `index.partial` | The procedure below |
| A removal marker deleted the S3 object | Not yet: the vectors stay until a Knowledge Base ingestion job ends `COMPLETE`. | The job status | Confirm `COMPLETE`. The next scheduled run starts a new job even when the source has not changed. |

Cleanup deletes a removed scope's documents and then its state file while holding the owner mark. The cleanup Lambda writes 2 log lines and stops on one error, and each one has a fixed meaning:

- `<source> cleanup deferred scope <scope>`: another call holds the live owner mark of the scope. Cleanup skips it and the run ends with `CleanupDeferred` (see [Sync failure emails](RUNBOOK.md#sync-failure-emails)). The next scheduled import cleans it.
- `<source> cleanup ignores state key <key>`: a file under `ingestion-state/<source>/` has a name that no scope writes. Cleanup does not touch it, so we delete it by hand.
- A removed scope whose state file is corrupt stops the cleanup with `StateCorruptError`, and we [reset that scope](#reset-a-scope-or-a-source).

### Urgent removal

We use this procedure when a project, a space or a file must leave the answers before the next sync would remove it. Deleting objects and triggering a manual sync requires `cloudformation:DescribeStackResources`, `s3:ListBucket` and `s3:DeleteObject` on `CorpusBucket`, plus `states:ListStateMachines`, `states:StartExecution` and `states:DescribeExecution`:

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
4. Confirm that the Knowledge Base ingestion job ended `COMPLETE`, not `FAILED` or `STOPPED`. A deleted S3 object keeps its vectors until an ingestion job succeeds, so a missing S3 object alone does not show that the vectors are gone. A failed or stopped job sends the email "ask-hiba sync: index failed"; start another sync to retry the job even when the source has not changed.
5. Ask a question about the withdrawn text in a new conversation and check that the answer does not use it. Check S3 too, and record the result. Existing conversations can keep cited passages until they expire.

If every answer must stop during the incident, we use the [Spend stop](#spend-stop) and clear it before the verification question. It does not retract delivered answers, delete stored passages, or cancel work already in progress.

## Reset a scope or a source

We reset a scope after a `StateCorruptError` or a repeated `CorpusWriteRefused` ([Importing and indexing](system/importing-and-indexing.md#how-an-importer-call-resumes-after-a-stop)). This needs `cloudformation:DescribeStackResources`, `s3:ListBucket` and `s3:DeleteObject` on `CorpusBucket`, plus schedule-disable and `states:StartExecution` rights. A scope has a [State file](glossary.md#state-file) (`ingestion-state/<source>/<URL-encoded scope>.json`) and documents (`gitlab/<project>/` or `confluence/<space>/`). A reset deletes both, so the next run imports the scope from nothing and the Knowledge Base embeds its documents again, which costs embeddings.

1. Pause the sync: disable the 2 schedules (context `syncSchedulesEnabled` set to `false` and a deploy, or in the console).
2. Wait until no ImportSource or IndexSource run is open for the source and no `lock#<source>` item exists ([Source lock and manual syncs](#source-lock-and-manual-syncs)).
3. Delete the scope's objects under its prefix, then its state file (the commands below).
4. Resume the schedule, then [start ImportSource](#start-a-sync-by-hand) for the source once. Confirm `ImportSource` and `IndexSource` both end `SUCCEEDED` with `"outcome":{"status":"indexed"` and `source#<source>` shows a new `indexedAt`.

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

In order to bring the corpus up to date outside the schedule, start `ImportSource` for each source, which imports changed pages, queues an index request, runs `IndexSource` and updates `indexedAt`. To re-index content already in S3 without calling GitLab or Confluence, start a Knowledge Base ingestion job directly. The [repo explorer](system/repo-explorer.html#sync) shows a sync step by step.

| Command | Imports from the source? | Takes the source lock? | Moves the last complete sync? | Use it to |
|---|---|---|---|---|
| Start `ImportSource` | Yes | Yes | Yes: `IndexSource` records it | Bring the corpus up to date from the source |
| `start-ingestion-job` | No: re-indexes what is already in S3 | No | No | Re-index existing S3 content |

Before starting a sync, set Region `eu-west-1` ([Before you run a command](#before-you-run-a-command)). Starting `ImportSource` needs `states:ListStateMachines`, `states:StartExecution`, `states:DescribeExecution`, `cloudformation:DescribeStackResources` and `dynamodb:GetItem` on `FreshnessTable`. Running `start-ingestion-job` needs `scheduler:ListSchedules`, `scheduler:GetSchedule`, `scheduler:UpdateSchedule`, `iam:PassRole` on the schedule's execution role (passed to `scheduler.amazonaws.com`, because `update-schedule` sends the role again; [AWS docs: Using identity-based policies in EventBridge Scheduler](https://docs.aws.amazon.com/scheduler/latest/UserGuide/security_iam_id-based-policy-examples.html)), `cloudformation:DescribeStackResources`, `dynamodb:GetItem`, `bedrock:ListKnowledgeBases`, `bedrock:ListDataSources`, `bedrock:StartIngestionJob` and `bedrock:GetIngestionJob`.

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
   FRESHNESS_TABLE=$(aws cloudformation describe-stack-resources --stack-name "$INGESTION_STACK" \
     --query "StackResources[?ResourceType=='AWS::DynamoDB::Table' && contains(LogicalResourceId,'FreshnessTable')].PhysicalResourceId" --output text)
   aws dynamodb get-item --table-name "$FRESHNESS_TABLE" \
     --key '{"pk":{"S":"source#gitlab"}}' --consistent-read --query 'Item.indexedAt.S' --output text
   ```

   Expect `IndexSource` status `SUCCEEDED` with `"outcome":{"status":"indexed"` and a new `indexedAt` timestamp. `IndexSource` starts only after the consumer picks up the index request, so at first `describe-execution` can return `ExecutionDoesNotExist`, and it then follows the ingestion job for as long as the job runs. Repeat the command until the status is no longer `RUNNING`.

### Re-index existing S3 content only

A manual `start-ingestion-job` does not lock the source, and the importer's lock check looks only for a job that `IndexSource` started, so a scheduled import can write while the manual job reads.

1. Disable both sync schedules ([Stop the sync](#stop-the-sync)) and confirm no `lock#<source>` item exists ([Source lock and manual syncs](#source-lock-and-manual-syncs)).
2. Look up the Knowledge Base and data source ids, then start the ingestion job:

   ```bash
   KB_ID=$(aws bedrock-agent list-knowledge-bases \
     --query "knowledgeBaseSummaries[?name=='ask-hiba-docs${INGESTION_STACK#AskHibaIngestionStack}'].knowledgeBaseId" --output text)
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

Before replaying, set Region `eu-west-1`, make sure `jq` is installed, and fix the root cause of the consumer failure. This procedure needs `cloudformation:DescribeStackResources`, `sqs:ReceiveMessage`, `sqs:DeleteMessage`, `sqs:GetQueueAttributes`, `states:ListStateMachines`, `states:StartExecution` and `states:DescribeExecution`.

1. Look up the dead-letter queue URL and the `IndexSource` state machine ARN:

   ```bash
   DLQ_URL=$(aws cloudformation describe-stack-resources --stack-name "$INGESTION_STACK" \
     --query "StackResources[?ResourceType=='AWS::SQS::Queue' && contains(LogicalResourceId,'IndexSourceDlq')].PhysicalResourceId" --output text)
   SM=$(aws stepfunctions list-state-machines \
     --query "stateMachines[?name=='$INGESTION_STACK-index-source'].stateMachineArn" --output text)
   ```

2. Read 1 message from `IndexSourceDlq`. The command hides the message for 5 minutes while you start the run (the default is 30 seconds). A standard queue can still deliver a message twice, so agree on one person who replays:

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

   Expect `SUCCEEDED` with `"outcome":{"status":"indexed"` (or `"superseded"` / `"released"` with `"reason":"importIncomplete"`). A `FAILED` run with `LockLost` means the request is out of date and a newer sync covers the source.

??? note "When a replay ends in LockLost"

    A replay works only while the import that sent the request still owns the source lock (or its lock expired and no other run took it over). Do not replay a failed `IndexSource` run: it already took the lock as `index#<old run>` or released it, so a replay ends in `LockLost`. To retry a failed index run, [start ImportSource](#start-a-sync-by-hand) again.

## Source lock and manual syncs

Before any manual ingestion, we check the source lock, because it decides whether a run may write. Each source has one source lock, a record in `FreshnessTable` that names its owner, an import run or an index run. The [Sync lock, state file and limits](system/sync-lock-state-and-limits.md#the-source-lock-and-its-recovery) explains the lock, its expiries and its recovery.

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

The repository names no role that starts or stops a sync by hand. Redrive is denied on both machines and their child executions via `SyncNoRedrive` ([Limits and trade-offs](system/sync-lock-state-and-limits.md#limits-and-trade-offs)); start a new run instead.

### Recovery is automatic

A run that ended without its release leaves its record, for example after a timeout, an abort, a failed release or a failed step that marks the source as being indexed (the state `MarkLockDraining`). The next schedule inspects the record once and recovers it when that is safe, as the [Sync lock, state file and limits](system/sync-lock-state-and-limits.md#the-source-lock-and-its-recovery) describes, so we do not delete it.

- A running owner always causes a skip. Nothing stops an execution or a job.
- An ended import run needs its expiry plus 960 s, as [When the next import can run](system/failure-modes-document-path.md#when-the-next-import-can-run) gives.
- Never release a record by hand while its job runs. If a record must be released by hand, use a conditional delete that matches the observed `lockOwner`, after the owning execution ended and its job ended or was definitively refused.

```bash
# Sets FRESHNESS_TABLE if it is empty, so this block runs on its own.
FRESHNESS_TABLE="${FRESHNESS_TABLE:-$(aws cloudformation describe-stack-resources --stack-name "$INGESTION_STACK" \
  --query "StackResources[?ResourceType=='AWS::DynamoDB::Table' && contains(LogicalResourceId,'FreshnessTable')].PhysicalResourceId" --output text)}"

aws dynamodb get-item --table-name "$FRESHNESS_TABLE" \
  --key '{"pk":{"S":"lock#gitlab"}}' --consistent-read
```

## Review the Non-answer check

The Non-answer check is the model call after the Grounding check that tests whether the reply actually answers the question (refusing when the reply only says the documents hold no answer). In order to review the Non-answer check 30 days after go-live, the Owner needs a count from the audit log. The count holds numbers only, no question text.

1. Take the go-live date, the day Users got access, and do the count 30 days after it. The audit log keeps records for 30 days, so do not wait longer than that.
2. Run this query in CloudWatch Logs Insights on the log group `/ask-hiba/audit-retrieval` in eu-west-1, with the time range from the go-live date to now:

   ```text
   filter outcome = 'answered' or (outcome = 'refused' and @message like /"type":"non-answer-check"/)
   | fields strcontains(@message, '"type":"non-answer-check"') as refusedByCheck
   | stats count(*) as checkCalls, sum(refusedByCheck) as checkRefusals
   ```

3. Report the 2 numbers, `checkCalls` and `checkRefusals`, and the time range. The query returns one row with both numbers.

The check runs on every answered record and on every record that it refused, so those 2 together are its calls. An answered record whose check failed carries the step type `non-answer-check/backend-unavailable` and still counts as a call, not as a refusal. A time range that starts before the first record, or a go-live date that is not the first day of traffic, changes the counts, so report the range you used.

If the query returns an error or a row of 0, report the exact output and stop.

## Weekly report

In order to find the questions the system could not answer, the Owner runs a CloudWatch Logs Insights saved query every Monday, by hand in the CloudWatch console. It lists the questions refused with a `no-evidence` or `non-answer-check` step and leaves out refusals that also carry a `guardrail-intervened` step:

1. Open CloudWatch, Logs Insights, "Queries", and choose "ask-hiba unanswered questions (run for 7 days)".
2. Set the time range to the last 7 days. A saved query keeps no time range, so you must set it.
3. Run it. It selects the log group `/ask-hiba/audit-retrieval` itself.

Each row is one question, in lower case and trimmed. `asks` is how many times people asked it, and `lastAsked` is the latest time. A `no-evidence` step means no cited passage; a `non-answer-check` step means the Non-answer check judged that the reply did not answer the question.

A high `asks` count means a real gap. Refused questions that hold 2 or more separate requests in one sentence (multi-part questions) are the evidence that can reopen the decision that no answer path runs an agentic loop, so we note them for the Owner. Then we act on each gap:

- If the answer is missing from the docs, we send the question to the content owner of the project or space. The content owner adds or fixes the page, and the next sync indexes it.
- If the page exists but the system still refuses, we add an evaluation set case for the question and look at retrieval.

The result shows question text, so we read it in the console only and do not copy it into email, chat or a file. The report has no schedule, export or dashboard widget.
