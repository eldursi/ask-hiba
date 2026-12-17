# Operations

This page holds the procedures we run on the deployed system, from reading an audit record and stopping spend to a rollback, a recovery and a teardown. When an alarm fires, start at the [alarms page](RUNBOOK.md) instead: its first action links here when a procedure is needed.

The page serves the dev and the production deployment. 2 stacks run: `RagIngestionStack` holds the sync and `RagRetrievalStack` answers questions. The [system map](system/system-map.md#stacks) lists what each stack owns. The company account is deployed through the [deployer guide](deployer-guide.md).

## Before you run a command

This section sets up the shell that every command on this page assumes. The page records no account ids or URLs, so we read them from the outputs of our own stacks, and we work in the AWS Region eu-west-1 (Ireland):

```bash
export AWS_PROFILE=<your rag-system profile>   # deploy only Rag* stacks
export AWS_REGION=eu-west-1 AWS_DEFAULT_REGION=eu-west-1
```

A dev account can also hold another project's stacks. The rule for that case is in [Update the dev account](deploy-dev-from-a-laptop.md#rules-that-protect-the-account).

## Diagnose a user report

This section explains how we find and read the audit record behind a user report. The system writes an audit record for every `/query` request, including the requests that the API entry rejects. The records go to the CloudWatch log group `/rag/audit-retrieval` and stay there for 30 days. To link a user report to its record, we search by `traceId`.

The kinds of request behave differently when the audit write fails, and this matters when a record is missing:

| Request | If the audit write fails, the user gets | A missing record means |
|---|---|---|
| Answered | The audit error (502 `audit/backend-unavailable`) instead of the answer: the request is refused | A real defect: every delivered answer has a record |
| Rejected at the API entry: a disallowed origin, a wrong content type, a malformed body | The rejection as usual: best effort | Nothing: the request can still have arrived |
| Refused by API Gateway: throttle, Lambda throttle, cold-start failure, or a future protection layer | No Lambda ran, so no record is written | Normal. Read the API Gateway metrics (`4XX`, `5XX`, `Latency`) in CloudWatch. The stack keeps no API Gateway log. |
| Refused by the Backstage backend plugin: 429 with `Retry-After: 5` | The API never saw it | Normal. Search the Backstage backend log for `rag request limited` (hashed user only). |

The API entry ignores an audit failure on purpose, so that a flood of malformed requests cannot turn an audit-store problem into a 500 outage. In front of the Lambda, the API Gateway stage throttle is 3 requests per second with a burst of 10. The Backstage limits are 1 question in flight per user, 10 per minute per user (burst 5), and 18 in flight in total. The [failure modes error overview](system/failure-modes.md#error-overview) shows what each failure returns.

Where it lives: the log group retention is `RetentionDays.ONE_MONTH`, the refusal of an answered request is in `query-handler.ts`, and the best-effort rule for rejected requests is `AUDIT_FAILURE_POLICY` of the serving module.

### A thumbs-down report

A thumbs-down report is negative feedback from a user, and we read the audit record of its `traceId`. The record carries `sourceIp`, `queryText`, `outcome`, `status`, `traceId` and `errorDetail`. `errorDetail` holds the internal failure message, which the response deliberately withholds. For an answer, the record also carries `citedUris` and `contextUsagePercent`. `citedUris` are page URLs, or the S3 URI when a page has no `url`, so we match a cited page to the retrieved sources by `retrievedSources[].key` and do not compare strings with `citedUris`. These 2 fields tell the 2 failure modes apart:

| What you see | What it means |
|---|---|
| `citedUris` are the wrong documents | A retrieval problem, not a generation problem. Check the corpus, the embedding and the deprecation filter |
| `citedUris` are the right documents | A generation problem. The model had the evidence and misread it |
| `contextUsagePercent` very low | The answer used a small share of the retrieved passages. Check the ranking and the number of results |
| `citedUris` empty on an answer | It answered without citing anything; check `AnswerPolicy` and the refusal path |

The record deliberately holds no text snippets, because the URI identifies the document. Copying document text into a second store would give that text a second retention policy.

### A refusal with the block text

A user who sees the guardrail block message met a guardrail block, not a missing answer. The [chat messages page](system/chat-messages.md#guardrail-block-outside-what-i-can-answer) shows its title and text. The audit record has `outcome: refused` and a step `guardrail-intervened/input`, which means the question was blocked as a prompt attack or as harmful content. A fair question that was blocked is a false positive: we read the `queryText`, then change the filter strength, and a deploy cuts a new guardrail version. No alarm fires for 1 block, but `ObservabilityRefusalsAlarm` fires when many questions are refused.

Where it lives: the strengths are `INPUT_CONTENT_FILTERS` and `PROMPT_ATTACK_STRENGTH` in `infra/constructs/query-guardrails.ts`.

### A follow-up question

A turn that ran in a conversation also carries `sessionHash`, `sessionRestarted` and `sessionOwnerMismatch`. The session is an item in `ConversationTable`, and `sessionHash` is the SHA-256 of the session id, so the record never holds the id. To find every turn of 1 conversation:

1. Take the `sessionId` that the user's browser received.
2. In mode `secret-header`, keep only the part before the `~`.
3. Hash it: `printf '%s' '<session id>' | shasum -a 256`.
4. Search `/rag/audit-retrieval` for that hash.

The flags then say what happened to the turn:

- `sessionRestarted: true` means the turn did not continue the earlier conversation, because the id expired or does not belong to the User.
- `sessionOwnerMismatch: true` means the session id was signed for another user or under an old shared secret. The reader sees no message (failure mode Q7.14).
- `sessionSaveFailed: true` means the answer was served but the turn was not saved, so the next follow-up lacks it (failure mode Q7.17).

### The index status read and the retriever

2 more fields explain an answer that looks normal but used a fallback. `indexReadError` holds the raw failure message when the status table could not be read, and the answer then continues with an unknown index age. `hybridFallback: true` means the full-text field was not ready, so the search ran vector-only (failure mode Q7.15). Many records with it after a deploy mean that the field is still building.

## Spend stop

This section says how we stop spending on questions. 3 controls exist, and none of them stops everything:

| Control | Stops | Does not stop | Set | Reset | User sees |
|---|---|---|---|---|---|
| Spend stop (SystemStateTable, `pk=spend-stop`) | Every `/query` before paid work | Ingestion (the sync, its embeddings and ingestion jobs) | `put-item` below, or the Budget watcher at 100 % of the monthly budget | `delete-item` below, by hand only | 429 `cost/spend-stop` |
| Disable the sync schedules | New ImportSource runs (1 per source) at 03:00 and 12:00 UTC | A run already in progress; answering | `update-schedule --state DISABLED` in [Stop the sync](#stop-the-sync) | The same command with `--state ENABLED` | Nothing at once; `index.stale: true` after 48 h |
| Stop a run | 1 running ImportSource or IndexSource run | Its Knowledge Base ingestion job | `stop-execution` in [Stop the sync](#stop-the-sync) | Start a new run | As for the schedule |

The cost guard is the code that limits spending, and on every question it reads a DynamoDB item with `pk=spend-stop`. DynamoDB is the AWS key-value database. The Spend stop has 2 states, and the guard reads the item the same way on every question:

- Off: the item is absent, its `engaged` field is absent, or `engaged` is exactly `false`.
- Engaged: any other value, such as `true` or a string.

```bash
# SystemStateTable keeps the CDK id FreshnessTable, so the lookup matches that id.
SYSTEM_STATE_TABLE=$(aws cloudformation describe-stack-resources --stack-name RagIngestionStack \
  --query "StackResources[?ResourceType=='AWS::DynamoDB::Table' && contains(LogicalResourceId,'FreshnessTable')].PhysicalResourceId" --output text)
# ENGAGE (stops /query spend - NOT ingestion, see below):
aws dynamodb put-item --table-name "$SYSTEM_STATE_TABLE" \
  --item '{"pk":{"S":"spend-stop"},"engaged":{"BOOL":true},"engagedBy":{"S":"<you> - <reason>"}}'
# RESET (resume):
aws dynamodb delete-item --table-name "$SYSTEM_STATE_TABLE" --key '{"pk":{"S":"spend-stop"}}'
# CHECK (is it engaged right now?) - no output at all means NOT engaged, which is also what a
# replaced table looks like. --consistent-read because the guard reads it that way.
aws dynamodb get-item --table-name "$SYSTEM_STATE_TABLE" \
  --key '{"pk":{"S":"spend-stop"}}' --consistent-read --query 'Item.engaged.BOOL'
```

While the Spend stop is engaged, `/query` returns HTTP 429 `cost/spend-stop`, and the chat shows the spending limit message from the [chat messages page](system/chat-messages.md#errors). Two budgets watch the spending, and only the monthly one acts:

- The monthly budget (ACTUAL 100 % of `monthlyBudgetUsd`: default 84 USD, production 263 USD) engages the Spend stop by itself, through the Budget watcher Lambda.
- The monthly budget also sends alerts to `OpsAlerts` at ACTUAL 50 %, ACTUAL 80 % and FORECASTED 100 %. These do not engage the Spend stop.
- The daily budget (`dailyBudgetUsd`, default 20 USD) and the Cost Anomaly subscription only send an alert to `OpsAlerts`, the shared notification topic for the Owner.
- We reset the Spend stop by hand to resume.

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 200, "nodeSpacing": 30, "rankSpacing": 26}}}%%
flowchart TD
  S(["AWS spend"]) --> T["Is the project cost-allocation tag active?"]
  T -- no --> N["The budgets see 0 USD: nothing fires, the Budget watcher never runs"]
  T -- yes --> M["Monthly budget at 100 % ACTUAL?"]
  M -- yes --> BR["Budgets SNS topic, then the Budget watcher Lambda"]
  BR --> KS["Spend stop item engaged"]
  KS --> U["429 cost/spend-stop, until an Owner resets it"]
  T -- yes --> D["Daily budget or Cost Anomaly"]
  D --> E["Email to OpsAlerts only: nothing stops"]
  classDef broken stroke:#c53030,stroke-width:3px
  classDef paused stroke:#2b6cb0,stroke-width:3px
  class N broken
  class U paused
```

The cost guard checks the Spend stop on each question, so the Spend stop stops answering only. The sync keeps running on its schedule, and it keeps paying for embeddings and ingestion jobs. An embedding is a list of numbers that stands for the meaning of a text, and an ingestion job reads the documents into the Knowledge Base. As a result, in a runaway-cost incident the Spend stop alone leaves the ingestion spend running until the next scheduled sync finishes, and [Stop the sync](#stop-the-sync) stops that part.

We engage the Spend stop by hand and do not wait for the automatic path. The command requires access to the correct table and a successful DynamoDB write. We read the item back with the check above, and if the write or the read fails, we stop and report the AWS error.

The automatic path does not work at first, because the budget filters on a cost-allocation tag. Until someone activates the `project` tag in Billing, that filter matches no spend, so the alarm never fires and the Budget watcher never runs. Activation is not retroactive. A new tag key can take up to 24 hours to appear on the Cost allocation tags page, and the tag key appears only after a tagged resource exists, so we cannot activate the tag before the first deploy. Cost Explorer shows an activation after up to 24 more hours. The cost tag check in [Release checks](release-checks.md) proves that the automatic path is live. Until that check has passed, we assume the automatic Budget watcher does not exist and stop spending with the command above.

Where it lives: the read is `readSpendStop` in `src/implementations/dynamo/dynamo-cost-guard.ts`. The tag is `user:project$rag-system`. The reasoning is in [ADR-0007](adr/0007-one-org-wide-daily-cap-spend-stop-and-budgets.md), and the activation step is [Activate the cost tag](deploy/hand-over.md#activate-the-cost-tag) in production and Step 14 of [Set up a new dev account](new-dev-account.md) in dev.

## Stop the sync

This section stops ingestion spend and ingestion writes, which the Spend stop leaves running. No single command stops ingestion, so we do these steps:

1. Disable the schedule of each source (the first part of the block below).
2. List the ImportSource and IndexSource runs that are in progress (`ImportSourceMachine`, `IndexSourceMachine`).
3. Stop each run with `stop-execution`. Disabling the schedule does not stop a run in flight.
4. List the child executions of a stopped ImportSource run (1 per project or space) and stop any that still run. Step Functions aborts the Map Run, and its running children, when the parent stops, so this step is a check ([AWS docs: Troubleshooting issues in Step Functions](https://docs.aws.amazon.com/step-functions/latest/dg/troubleshooting.html)).
5. Stop the Knowledge Base ingestion job of a stopped IndexSource run (`aws bedrock-agent stop-ingestion-job`).
6. Re-enable the schedules when the cost cause is fixed. The corpus does not update while a schedule is off. Run the same `update-schedule` command with `--state ENABLED`.

```bash
# The sync fires twice daily (03:00 and 12:00 UTC) from 1 EventBridge Scheduler schedule per source.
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
for M in ImportSourceMachine IndexSourceMachine; do
  SM=$(aws stepfunctions list-state-machines \
    --query "stateMachines[?contains(name,'$M')].stateMachineArn" --output text)
  aws stepfunctions list-executions --state-machine-arn "$SM" --status-filter RUNNING
done
aws stepfunctions stop-execution --execution-arn "<execution-arn>"
# Step 4: the child executions of 1 stopped ImportSource run.
for RUN in $(aws stepfunctions list-map-runs --execution-arn "<execution-arn>" --query 'mapRuns[].mapRunArn' --output text); do
  aws stepfunctions list-executions --map-run-arn "$RUN" --status-filter RUNNING --query 'executions[].executionArn' --output text
done
```

Stop if reading a schedule fails. Keep each temporary file until you re-enable that schedule, then remove it.

A stop part-way leaves some state behind. The source lock is the claim that 1 run holds on 1 source.

- The source lock stays in place until a later schedule recovers it, as [Source lock and manual syncs](#source-lock-and-manual-syncs) describes.
  - After a stopped ImportSource run, the source is skipped until the lock expires and drains ([When the next import can run](system/failure-modes.md#when-the-next-import-can-run)).
  - After a stopped IndexSource run, the next schedule recovers the source once its ingestion job is not active.
- The run advances no last complete sync. A last complete sync records when a source was last captured and fully indexed. The index turns stale after 48 hours, and every answer carries `index.stale: true`, but answering keeps working.
- A stopped IndexSource run leaves its Knowledge Base ingestion job running (step 5).
- If we do not re-enable the schedule, the index stops updating and every user gets an ageing index.

## Daily question cap

This section explains the cap on the number of questions for the whole organisation each day, and when we raise it. The day is the UTC day (Coordinated Universal Time).

| Setting | Default | Dev | Production | Where you set it |
|---|---|---|---|---|
| `dailyCap` | 40 | 40 (the default) | 125 | Context `dailyCap` |

- The cap is shared. It is a hard ceiling that all users share, not a limit per person, so 1 User can use all of it. We raise it only after we review the measured cost in tokens and the fairness.
- Each question counts 1 against the cap when it passes the Spend stop check, before the model runs. A question that the system then refuses to answer still counts. A question refused because the cap or the Spend stop is on does not count.
- Over the cap, the API returns HTTP 429 `cost/over-cap`, and `ObservabilityCapReachedAlarm` fires on the first request over the cap.
- The counter resets itself each day, because the date is part of its key.

Where it lives: the counter is the item `pk=count#<YYYY-MM-DD>` in SystemStateTable, with a 2-day `ttl`. The default is `DEFAULT_DAILY_CAP` in `contracts/query-settings.ts`, and the production value is in `deployment/production.json`. The decision is [ADR-0007](adr/0007-one-org-wide-daily-cap-spend-stop-and-budgets.md).

## Withdrawn content

This section says which withdrawn content leaves the index by itself and how we remove the rest. 3 terms help:

- Cleanup by prefix removes a scope that left the configured list. It deletes the documents under the scope's prefix and then its state file, under an owner mark.
- A removal marker deletes a document from S3, and its vectors can remain until a successful Knowledge Base ingestion job.
- A metadata file is a small JSON file next to each document that holds its metadata.

| Case | Removed by the next sync? | Signal | Action |
|---|---|---|---|
| Deleted at the source: a GitLab file deleted or renamed, or a Confluence page gone from every configured space | Yes: marked removed, even when that run is otherwise incomplete. Its vectors stay until a Knowledge Base ingestion job ends `COMPLETE`. | The email "RAG sync: index failed", when the Knowledge Base ingestion job fails | None. If the removal cannot wait, confirm that the ingestion job ended `COMPLETE`, or use the procedure below. |
| Marked deprecated: front matter `deprecated: true`, or the Confluence `deprecated` label, even when only the label changed | Yes: the sync rewrites the metadata file, and retrieval drops the document. The space listing reads the labelled pages, so a label-only change is fetched. | none | None |
| A newer version is held back: not UTF-8 text, a metadata file that is malformed or over the size cap, or a read that failed in 3 runs | Not cited: the old object stays, but its metadata file turns `deprecated: true`. | `GitLabImportHeldBackAlarm` (`HeldBackDocuments-<source>`) | Fix the document at the source. |
| A project or space cannot be listed: private, archived, unreadable to the token, or a GitLab project with an empty repository | No: it is marked unreadable and keeps its text, and answers look normal. | `GitLabImportStaleProjectAlarm` (`StaleProjects-<source>`), `index.partial` | The procedure below |
| A removal marker deleted the S3 object | Not yet: the vectors stay until a Knowledge Base ingestion job ends `COMPLETE`. | The job status | Confirm `COMPLETE`. The next scheduled run starts a new job even when the source has not changed. |

The cleanup Lambda writes 2 log lines and stops on 1 error, and each one has a fixed meaning:

- `<source> cleanup deferred scope <scope>`: another call holds the live owner mark of the scope. Cleanup skips it and the run ends with `CleanupDeferred` (see [Sync failure emails](RUNBOOK.md#sync-failure-emails)). The next scheduled import cleans it.
- `<source> cleanup ignores state key <key>`: a file under `ingestion-state/<source>/` has a name that no scope writes. Cleanup does not touch it, so we delete it by hand.
- A removed scope whose state file is corrupt stops the cleanup with `StateCorruptError`, and we [reset that scope](#reset-1-scope).

### Urgent removal

We use this procedure when a project, a space or a file must leave the answers before the next sync would remove it:

1. Delete the page at the source, or remove its project or space from the configured list when another of that source remains.

   - 1 file: delete it at the source and keep its project or space configured. No configuration deploy is needed.
   - A project or space, with another of the same source remaining: remove it from `gitlabProjects` or `confluenceSpaces` and deploy.
   - The final project or space of a source: stop and report to the Developer. Do not deploy this removal. The deploy removes that source's workflow branch, so the later ImportSource step cannot run for it. Production also rejects an empty source list with a real base URL, and it rejects a configuration with no sources even when both base URLs are placeholders. This procedure does not support that case.

   For a supported project or space removal, deploy as follows. In development, change `gitlabProjects` (or `confluenceSpaces`) in your `$CTX` array and run `./scripts/deploy-dev.sh --deploy $CTX`. Each deploy replaces the whole configuration, so pass the rest of `$CTX` too, as [Deploy](deploy-dev-from-a-laptop.md#deploy) explains. In production, use the reviewed GitLab CI path:

   1. Remove the project or space in `deployment/production.json` on a new branch and push it.
   2. Open a merge request. The Owner reviews it and merges it to the protected branch.
   3. On the protected-branch pipeline, run `deployment:review`, read the diff, and get the Owner's written yes.
   4. In the review diff, check that only the intended changes appear: the importer's bundled list and the sync machines change. The source must retain its workflow branch. If the diff removes that branch or either sync machine, stop.
   5. Run `deployment:production`.
2. If the removal cannot wait, delete the objects under the corpus bucket. GitLab keys look like `gitlab/<group>/<project>/<path>`, and Confluence keys look like `confluence/<SPACE>/...`. Each document body has a `<key>.metadata.json` metadata file, and we delete both.

   ```bash
   CORPUS_BUCKET=$(aws cloudformation describe-stack-resources --stack-name RagIngestionStack \
     --query "StackResources[?ResourceType=='AWS::S3::Bucket' && contains(LogicalResourceId,'CorpusBucket')].PhysicalResourceId" --output text)
   aws s3 ls "s3://$CORPUS_BUCKET/gitlab/<group>/<project>/" --recursive   # check the list first
   aws s3 rm "s3://$CORPUS_BUCKET/gitlab/<group>/<project>/" --recursive
   ```

3. [Start a sync by hand](#start-a-sync-by-hand) for that source; the schedules can be off.
4. Confirm that the Knowledge Base ingestion job ended `COMPLETE`, not `FAILED` or `STOPPED`. A deleted S3 object keeps its vectors (the stored lists of numbers that the search uses) until an ingestion job succeeds, so a missing S3 object alone does not prove that the vectors are gone. A failed or stopped job sends the email "RAG sync: index failed". Start another sync to retry the job even when the source has not changed.
5. Ask a question about the withdrawn text in a new conversation and check that the answer does not use it. Check S3 too, and record the proof. Existing conversations can keep cited passages until they expire, so this check uses a new conversation.

If every answer must stop during the incident, we use the [Spend stop](#spend-stop) and clear it before the verification question. It does not retract delivered answers, delete stored passages, or cancel work already in progress.

Where it lives: the production checks are `assertDeployableProductionConfig` in `infra/deployment-config.ts`, the configured branches are in `infra/ingestion-stack.ts`, the branch choice is `SelectSource` in `infra/constructs/import-machine.ts`, and the stored passage limits are in `src/modules/conversation/turn-caps.ts`.

### Withdrawn content that a sync does not remove

2 cases keep withdrawn text in the index while answers look normal, and the table above marks them No and Not yet.

- A project or space becomes private, archived or unreadable to the token. The importer marks it unreadable and keeps its documents, which every employee can read. An alarm names it, and a log line gives the reason. A reason with HTTP 401, 403 or 404 can be an access revocation, so we ask the content owner the same day. If the project or space is not readable by all employees, we follow the urgent removal procedure above, and we report the unsupported case to the Developer if it is the final project or space of that source. For a supported removal, the next import's cleanup deletes its documents, metadata files and state file (cleanup by prefix), and the next ingestion job removes its vectors. When the text must go before that, we use the urgent removal procedure first.
- A removal marker deletes the S3 object, but the vectors stay until a Knowledge Base ingestion job ends `COMPLETE`.

For both, we use the urgent removal procedure above. The sync handles the excluded edit and the label-only `deprecated` change by itself.

Where it lives:

- The alarm is `GitLabImportStaleProjectAlarm` (`StaleProjects-<source>`), and the log line is `RAG_INGEST_PROJECT_STALE`.
- The list settings are `gitlabProjects` and `confluenceSpaces`.
- The readability rule is [ADR-0010](adr/0010-index-only-employee-readable-corpus.md).
- D-74 and D-265 record the decision to keep an unreadable scope.

## Reset 1 scope

We reset a scope after a `StateCorruptError` or a repeated `CorpusWriteRefused`. A scope is 1 project or 1 space, and it has a state file and documents. A reset deletes both, so the next run imports the scope from nothing and the Knowledge Base embeds its documents again, which costs embeddings. The state file is `ingestion-state/<source>/<URL-encoded scope>.json`, and the documents sit under `gitlab/<project>/` or `confluence/<space>/`.

1. Pause the sync: disable the 2 schedules (context `syncSchedulesEnabled` set to `false` and a deploy, or in the console).
2. Wait until the source is drained: no ImportSource or IndexSource run is open for it, and no `lock#<source>` item exists.
3. Delete the scope's objects under its prefix, then its state file (the commands below).
4. Resume the schedule. Start ImportSource for the source once and watch it to the end.

```bash
CORPUS_BUCKET=$(aws cloudformation describe-stack-resources --stack-name RagIngestionStack \
  --query "StackResources[?ResourceType=='AWS::S3::Bucket' && contains(LogicalResourceId,'CorpusBucket')].PhysicalResourceId" --output text)
aws s3 ls "s3://$CORPUS_BUCKET/ingestion-state/<source>/"                      # find the state file first
aws s3 rm "s3://$CORPUS_BUCKET/<source>/<scope>/" --recursive --dryrun         # list exactly what goes
aws s3 rm "s3://$CORPUS_BUCKET/<source>/<scope>/" --recursive                  # the same command, without --dryrun
aws s3 rm "s3://$CORPUS_BUCKET/ingestion-state/<source>/<encoded scope>.json"
```

To reset a whole source, we pause the sync, wait until it is drained, delete its state prefix and its corpus prefix, and then run 1 full sync, as for a first run. The source is `gitlab` or `confluence`, and its corpus prefix is `gitlab/` or `confluence/`.

Where it lives: the state file key is built in `ingestion/aws/state-store.ts`.

## Start a sync by hand

This section brings the corpus up to date outside the schedule. To import again and re-index, we start ImportSource for each source, which is the normal way. ImportSource owns the source and imports, a usable import sends an index request, the request starts IndexSource for that source, and IndexSource records the last complete sync:

```bash
# Derived here: this is a section an Owner jumps straight to.
SM=$(aws stepfunctions list-state-machines \
  --query "stateMachines[?contains(name,'ImportSourceMachine')].stateMachineArn" --output text)
for SOURCE in gitlab confluence; do
  aws stepfunctions start-execution --state-machine-arn "$SM" \
    --name "manual-$SOURCE-$(date -u +%Y%m%dT%H%M%SZ)" --input "{\"source\":\"$SOURCE\"}"
done
```

We use a unique run name, and the input is the source name. The run continues from the saved state files. It answers `Skipped` while another run, or a timed-out or stopped run, still holds the source lock, and [Source lock and manual syncs](#source-lock-and-manual-syncs) says when a new run can take the lock over.

To re-index the existing S3 content only, for example after we regenerate metadata files, we start the ingestion job directly. This does not advance a last complete sync, and it takes no lock, so we read [Source lock and manual syncs](#source-lock-and-manual-syncs) first:

```bash
KB=<kb id>; DS=$(aws bedrock-agent list-data-sources --knowledge-base-id $KB \
  --query "dataSourceSummaries[?contains(name,'gitlab')].dataSourceId" --output text)
aws bedrock-agent start-ingestion-job --knowledge-base-id $KB --data-source-id $DS
# poll: aws bedrock-agent get-ingestion-job --knowledge-base-id $KB --data-source-id $DS --ingestion-job-id <id> --query 'ingestionJob.statistics'
```

- The metadata files of the development seed corpus are plain committed files that sit next to their pages, and no script generates them. If we change a page in the sample corpus, we edit its metadata file by hand and set `modified_at` to the Unix time in seconds of the page `date:` (00:00 UTC). A test in the normal check fails when a committed metadata file is over the size limits.
- In the job statistics, `numberOfMetadataDocumentsScanned` equals the number of documents. A value of `0` means that the metadata files are missing, and then freshness and citations get worse.

Where it lives: the folder is `sample-corpus/`, the files are `sample-corpus/**/*.metadata.json`, and the test is `ingestion/core/metadata-size-budget.test.ts`, which `pnpm run check` runs.

## Replay an index request

We use this after `IndexSourceDlqAlarm`. Redrive is denied, and a run name is never reused, so we start a new IndexSource run with the same request:

```bash
# REQUEST: the DLQ message body.
REQUEST='<index request JSON>'
SM=$(aws stepfunctions list-state-machines \
  --query "stateMachines[?contains(name,'IndexSourceMachine')].stateMachineArn" --output text)
aws stepfunctions start-execution --state-machine-arn "$SM" \
  --name "replay-$(date -u +%Y%m%dT%H%M%SZ)" --input "{\"request\":$REQUEST}"
```

- A replay works only while the import that sent the request still owns the source lock, which is the DLQ case. An expired import that no run took over still hands over. Any other owner, or a free record, ends the replay with `LockLost`, because the request can be older than the S3 content.
- Do not replay a failed IndexSource run. Its acceptance moved the lock to `index#<old run>`, or the run freed it, so a replay always ends with `LockLost`. To retry a failed index run, we [start ImportSource](#start-a-sync-by-hand) for that source again, which rewrites only changed content and sends a fresh request.
- After a DLQ replay, delete the message from `IndexSourceDlq`.

Where it lives: the check is `takeOver` in `ingestion/aws/source-lock.ts`, and the queue design is [ADR-0022](adr/0022-queue-driven-ingestion-after-each-source-import.md).

## Source lock and manual syncs

We read this section before any manual ingestion, because the source lock decides whether a run may write. Each source has 1 source lock: a record in SystemStateTable that names its owner, either an import run or an index run. 1 hold lasts from the import to the end of its indexing job.

```mermaid
stateDiagram-v2
  [*] --> Free
  Free --> Import: AcquireImport
  Import --> Index: AcceptIndexRequest
  Import --> Draining: MarkDraining, an importer call may still run
  Import --> Free: Release at once, invalid or all-unreadable result, or send failed
  Draining --> Free: Release after 960 s
  Index --> Free: FinaliseResult commits or releases
  Index --> Index: outcome unknown, lock kept, 1 email
  Import --> Import: a new run takes over after expiry plus 960 s
  Draining --> Import: a new run takes over after drainUntil
  Index --> Import: a new run takes over, no active job
  Import: Import, owner import#run
  Draining: Draining, draining true and drainUntil set
  Index: Index, owner index#run
```

- `AcquireImport` is the ownership check at each schedule. It takes a free record as `import#<run>`.
- A failed import releases the record. When an importer call can still run, the import first marks the record `draining` and waits 960 s (16 minutes), so that no importer call of the run can still write.
- A usable import sends its index request and keeps the record, and IndexSource moves the same record to `index#<run>`. FinaliseResult removes it after the Knowledge Base job ends, and a commit removes it in the same transaction as the last complete sync. As a result, no import writes to a source while its job reads it.
- A takeover never passes through "Free", because the new run replaces the old owner with 1 conditional write.
- Expiry is fixed and never renewed. An import lock expires 45,000 s from the start of the execution (12 h plus 30 min for the queue), and an index lock expires 86,400 s from the IndexSource start. The execution timeout of an import is 43,200 s.
- A run that finds the record held skips. It ends in the state `Skipped`, writes nothing and sends no email. To see which run owns the record, read the `lock#<source>` item.
- A skipped source is normal while another run owns it, for example during a long first import. It is not a failure to retry, because that run finishes the work.

ImportSource starts twice a day for each source, at 03:00 and 12:00 UTC, when the schedules are on. A manual run at any time is safe, because the ownership check decides. This command shows what runs now:

```bash
for M in ImportSourceMachine IndexSourceMachine; do
  SM=$(aws stepfunctions list-state-machines \
    --query "stateMachines[?contains(name,'$M')].stateMachineArn" --output text)
  aws stepfunctions list-executions --state-machine-arn "$SM" --status-filter RUNNING
done
```

Redrive is denied on both machines, because a redrive resets the machine timeout, which breaks the fixed lock expiry. The deployer attaches the managed policy `SyncNoRedrive` to the Owner's roles, and it denies redrive on both machines and on their Map child executions. The ImportSource Distributed Map role gets no redrive permission either. We start a new run instead.

### Recovery is automatic

A run that ended without its release leaves its record, for example after a timeout, an abort, a failed release or a failed `MarkDraining`. The next schedule inspects the record once, and we do not delete it:

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 200, "nodeSpacing": 30, "rankSpacing": 26}}}%%
flowchart TD
  S(["AcquireImport finds a held record"]) --> E{"Did the owner execution end?"}
  E -- "no" --> K["Skip this schedule"]
  E -- "yes" --> T{"Owner type"}
  T -- "index run" --> B{"Bedrock: is the recorded job, or any active job, still running?"}
  B -- "running, or the read failed" --> K
  B -- "no running job" --> R["Recover ownership with 1 conditional write"]
  T -- "import run" --> D{"Past expiry plus 960 s drain, or drain finished?"}
  D -- "no" --> K
  D -- "yes" --> R
```

- A running owner (`RUNNING` or `PENDING_REDRIVE`) always causes a skip. Nothing stops an execution or a job.
- An ended index run does not need its 24-hour expiry to pass. The check reads the job that the record names (`GetIngestionJob` on `indexJobId`), and a record without it lists the active jobs. A failed Bedrock read skips, and the next schedule tries again.
- An ended import run needs its expiry plus 960 s ([When the next import can run](system/failure-modes.md#when-the-next-import-can-run)). With the schedules at 03:00 and 12:00 UTC, the sync usually resumes with the 03:00 UTC run of the next day.
- `ExecutionDoesNotExist` counts as an ended owner only after the record's `lockExpiresAt`, because a just-started run can read so.
- The owner accepted 1 risk: Bedrock can show an earlier job only after a takeover, and that job can overlap later import writes. No step repeats an uncertain start.
- Never release a record by hand while its job runs. If an Owner must, use a conditional delete that matches the observed `lockOwner`, after the owning execution ended and its job ended or was definitively refused.

```bash
# Sets SYSTEM_STATE_TABLE if it is empty, so this block runs on its own.
SYSTEM_STATE_TABLE="${SYSTEM_STATE_TABLE:-$(aws cloudformation describe-stack-resources --stack-name RagIngestionStack \
  --query "StackResources[?ResourceType=='AWS::DynamoDB::Table' && contains(LogicalResourceId,'FreshnessTable')].PhysicalResourceId" --output text)}"

aws dynamodb get-item --table-name "$SYSTEM_STATE_TABLE" \
  --key '{"pk":{"S":"lock#gitlab"}}' --consistent-read
```

### A very large cleanup

The cleanup of removed projects or spaces has no call cap, so a very large cleanup can reach the Step Functions 25,000-event history limit. The run then fails, sends no index request and does not release. Saved progress survives, and the next schedule resumes it after the lock expiry and the drain. This run sends no email, which is the second case of a failed sync with no email in [Sync failure emails](RUNBOOK.md#sync-failure-emails), and the owner accepted that risk.

### A manual ingestion job

The 2 ways to start work on a source do different things:

| Command | Imports from the source? | Takes the source lock? | Moves the last complete sync? | Use it to |
|---|---|---|---|---|
| Start ImportSource | Yes | Yes | Yes: IndexSource records it | Refresh from the source |
| `start-ingestion-job` | No: it re-indexes what is already in S3 and never runs the importers | No | No | Re-index the existing S3 content, for example after you regenerate metadata files |

A manual `start-ingestion-job` takes no lock, and `AcquireImport` checks Bedrock only for an `index#` holder. As a result, a scheduled import can write while the manual job reads. Before a manual job, we therefore disable the schedules and confirm that no `lock#<source>` item exists.

Where it lives:

- The item is `lock#<source>`, and the owner is `import#<run>` or `index#<run>`.
- The code is `ingestion/aws/source-lock.ts`, with `acquireImport` for the takeover and the safe-recovery check.
- The settings are `SYNC_SCHEDULE_HOURS_UTC` and `syncSchedulesEnabled`.
- The policy check is in the [deployer guide](deployer-guide.md).
- The queue design is [ADR-0022](adr/0022-queue-driven-ingestion-after-each-source-import.md).
- The lock design is D-265, and the accepted risks are [D-287](decision-log.md#d-287).

## Rotate the shared secret

This section applies only in API mode `secret-header`. By default the API runs in the mode `none`, which the owner accepted: it has no authentication, so anyone with the URL can read the corpus. The setting `--context apiProtection=secret-header` protects the API instead. In that mode, the query Lambda accepts only requests whose `x-rag-shared-secret` header equals the `ProxySecret` secret in `RagRetrievalStack`, and all other requests get 403 `request/forbidden`. The quick-check script, the live evaluation and the opt-in scheduled evaluation send no header, so they get 403 in this mode.

Rotation works as follows. Each Lambda execution environment reads the secret on the first request that needs it, and it keeps the first successful read until the environment is recycled. A failed read is not kept, so the next request tries again. After `put-secret-value`, the warm environments, which are the ones already running, still accept only the old value, and new environments accept only the new value. Expect 403 errors until every warm environment has recycled and Backstage holds the new value. Backstage is the developer portal that shows the chat. AWS states no exact maximum life for a warm environment, but Lambda ends each one "every few hours", even under constant use ([AWS docs: Understanding the Lambda execution environment lifecycle](https://docs.aws.amazon.com/lambda/latest/dg/lambda-runtime-environment.html)).

1. Write the new value to a file, then run `put-secret-value` (the commands below).
2. Right after it, set the new `rag.sharedSecret` in Backstage and restart its backend.

We plan a rotation as a short outage of the chat. Session ids are signed with a key derived from this secret, and until a warm environment recycles, it still accepts session ids signed under the old secret. After the rotation, a conversation that was open before it starts a new session instead of continuing. The window has no fixed length, because the secret has no cache TTL, only the life of the environment.

```mermaid
%%{init: {"sequence": {"wrap": true, "width": 120, "actorMargin": 20, "noteMargin": 6, "messageMargin": 22}}}%%
sequenceDiagram
  participant Op as Owner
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
  Note over BS,C: an open conversation starts a new session (session id signed under the old secret)
```

```bash
SECRET_ARN=$(aws cloudformation describe-stack-resources --stack-name RagRetrievalStack \
  --query "StackResources[?ResourceType=='AWS::SecretsManager::Secret' && contains(LogicalResourceId,'ProxySecret')].PhysicalResourceId" --output text)
aws secretsmanager put-secret-value --secret-id "$SECRET_ARN" --secret-string file://<file with the bare value>
```

Where it lives: the matching failure rows are Q3.0, O7 and Q7.14 in [failure modes](system/failure-modes.md). The decision for both modes is [ADR-0020](adr/0020-api-protection-none-or-secret-header.md). The quick-check script is `scripts/quick-check.mjs`.

## Deploy a change

This section points to the 2 deploy paths. Production goes only through GitLab CI, as the [deployer guide](deployer-guide.md) describes. A dev account uses the laptop script only, as [Update the dev account](deploy-dev-from-a-laptop.md) describes. The script always passes the model ARN, because without it every `/query` gets HTTP 502. After a deploy, we run the [quick check](#quick-check).

Where it lives: the script is `./scripts/deploy-dev.sh`, the setting is `modelArn`, and the reason is in the laptop guide section "Why `deploy-dev.sh` is the only laptop path".

## Quick check

A quick check is a short check that the main paths of the system work, and we run it after a deploy with `RAG_BASE_URL=".../prod/" pnpm run quick-check`. It runs 7 checks. A grounded question returns HTTP 200, is not refused and has at least 1 citation, and the response carries `latencyMs` and `traceId`. An unanswerable question gets a refusal, and a request with empty text gets 400. `POST /feedback` accepts a verdict. When a check fails, the command exits with a non-zero code.

The script reports a failure as follows, which we tested against a local server that returns a fixed status:

- Status `403` gives exit code 1 and the message *"the API refused the request (access denied; API mode `secret-header` refuses a client without the header) - not a deploy failure"*.
- Status `502` gives exit code 1 and the message *"a backend failure - check the query Lambda logs and the traceId"*.
- A missing `RAG_BASE_URL` gives exit code 2, and the message names the variable.

We repeat this test the same way if `quick-check.mjs` changes. For manual calls, a Bruno collection holds ready-made requests to `/query` and `/feedback`. The jobs that CI runs on every change are listed in the [GitLab CI pipeline](ci-pipeline.md#job-graph).

Where it lives: the check script is `scripts/quick-check.mjs`, the collection is in `bruno/rag-system/`, and `bruno/README.md` explains it.

## Roll back

This section undoes a bad deploy. We roll back the answering stack only. The corpus and the ingestion state have no 1-step rollback, so for them we fix the source and start a sync again:

| Situation | Action | Time | Caveat |
|---|---|---|---|
| Bad `/query` behaviour | Redeploy `RagRetrievalStack` at the previous commit, or set `modelArn` (or another context value) back to its old value | The deployment time varies | Production uses reviewed GitLab CI; dev uses the laptop script. |
| Corpus and ingestion state | Fix the source, then start a sync again. Do not redeploy the previous revision. | The next sync | There is no 1-step rollback for the corpus. `RETAIN` on a table is not a backup. |

### Roll back in dev

In dev we redeploy `RagRetrievalStack` from the last good commit:

1. Find the last good commit and check it out:

   ```bash
   git log --oneline -10
   git switch --detach <last-good-commit>
   pnpm install --frozen-lockfile
   ```

2. Preview, then deploy only `RagRetrievalStack` with the same `$CTX`. The `--exclusively` flag tells CDK not to deploy `RagIngestionStack`, on which it depends.

   ```bash
   DEPLOY_STACKS=RagRetrievalStack ./scripts/deploy-dev.sh $CTX --exclusively
   DEPLOY_STACKS=RagRetrievalStack ./scripts/deploy-dev.sh --deploy $CTX --exclusively
   ```

3. Run the [quick check](#quick-check), then go back to the default branch:

   ```bash
   git switch main
   ```

The rollback worked when the quick check prints `QUICK CHECK OK`. If the deploy fails, stop and report the first error.

### Roll back in production

The CI jobs deploy both stacks at the reviewed revision, so in production we roll back with a revert commit:

1. Revert the bad commit on a new branch and push it:

   ```bash
   git switch -c revert-<bad-commit> main
   git revert <bad-commit>
   git push -u origin revert-<bad-commit>
   ```

2. Open a merge request. The Owner reviews it and merges it to the protected branch.
3. On the protected-branch pipeline, run `deployment:review`, read the diff, get the Owner's written yes, then run `deployment:production`, as the deploy steps of the [deployer guide](deployer-guide.md) describe.
4. Ask 1 question that an indexed page answers, as the checks after the deploy in the [deployer guide](deployer-guide.md) describe.

No old API endpoint exists to roll back to. When the API URL changes, we update `rag.apiBaseUrl` in the Backstage host config, as `frontend/packages/backstage-plugin-rag/README.md` describes.

For the corpus and the ingestion state, the next sync brings the S3 objects and the sync state forward to the correct state. If we doubt the integrity of the corpus, we set the [Spend stop](#spend-stop) first, because it blocks every answer. Then we investigate, and answering stays closed until we clear the Spend stop on purpose. We test the snapshot and rebuild procedure that we really plan to rely on.

## Recover

This section covers the cases where a resource is lost or must be replaced, which a rollback does not fix.

### Recover a table

Production uses point-in-time recovery (PITR: a continuous DynamoDB backup that restores a new table to an earlier moment) for `FeedbackTable` and SystemStateTable. `ConversationTable` does not need it:

| Table | If you lost it |
| --- | --- |
| SystemStateTable (CDK id `FreshnessTable`) | PITR restores the Spend stop, last complete syncs and locks to a new table. A re-sync rebuilds only the last complete syncs. Daily counters carry a TTL and self-correct. See the warning below. |
| `FeedbackTable` | PITR restores verdicts that still exist within its 35-day window. Raw verdicts carry a 30-day TTL by design, so nothing older exists to restore. |
| `ConversationTable` | Open conversations restart. Each item expires 24 h after its last turn anyway. |

For production, we stop and report. We do not delete state files or stacks without an approved recovery plan.

Replacing SystemStateTable silently disengages the Spend stop. The Spend stop is 1 row in that table: a missing row means that `/query` spend is allowed, and a malformed row blocks answering. A fresh deploy has never written that row, so a missing row after a rebuild is dangerous because nothing reports an error. The cause is usually a `cdk diff` that shows a replacement. `RETAIN` keeps the old table and gives us a new empty one, and a new sync writes only last complete syncs and does not restore the Spend stop. Therefore, before any deploy that replaces this table, we check whether the Spend stop is engaged. After the deploy, we engage it again and confirm that it reads back. The row is SystemStateTable, `pk='spend-stop'`.

### Replace the Knowledge Base in dev

Some settings of the Knowledge Base and the index can be set only once, and changing them means destroying and recreating the resources. Suppose we change the non-filterable keys of the S3 Vectors index, or anything else that forces the Knowledge Base to be replaced. The deploy then fails with `409 AlreadyExists` on the fixed Knowledge Base name. We delete the index with `aws s3vectors delete-index --vector-bucket-name <B> --index-name <I>`. We do not use `delete-vectors`, because it needs an explicit `--keys` list. Then we run `cdk destroy RagIngestionStack` and deploy fresh. This is safe in development. The list of settings is in `AGENTS.md` under "Cannot change in place".

### Replace the Knowledge Base in production

In production the dev procedure fails, because the protections work as designed. `RagIngestionStack` deploys with `terminationProtection: true`, so `cdk destroy` is refused until we disable the protection. Every stateful resource also has `RemovalPolicy.RETAIN`, so a destroy or a replacement orphans these resources instead of deleting them. An orphaned resource stays in AWS but belongs to no stack. This includes the Knowledge Base, which is the 1 resource with a fixed name (`rag-s3v-kb`), and a retained Knowledge Base with that fixed name is exactly what causes `409 AlreadyExists`. So "deploy fresh" hits the same error that the procedure tries to avoid. The corpus bucket, the vector bucket and the index use names that CloudFormation generates, so they do not collide.

Before this sequence, we identify the resources and their contents and confirm a tested backup and recovery plan. The Owner must authorize deletion, and we stop if the contents or the recovery plan are unknown. This procedure is a maintenance window and a manual cleanup:

1. Set the [Spend stop](#spend-stop).
2. Disable termination protection on the stack.
3. Delete the vector index as in dev.
4. Run `cdk destroy`.
5. Delete the orphaned Knowledge Base by hand with `aws bedrock-agent delete-knowledge-base --knowledge-base-id <id>`. Also delete any other retained resource whose name the fresh deploy needs.
6. Deploy.
7. Run 1 full sync.
8. Verify the stored objects, clear the Spend stop and ask a verification question.

## Weekly report

This section explains the weekly report, which lists selected unanswered questions for investigation. They are the questions the system refused with a `no-evidence` or `non-answer-check` step, and the report leaves out refusals that also carry a `guardrail-intervened` step. The Owner runs it by hand every Monday in the CloudWatch console:

1. Open CloudWatch, Logs Insights, "Queries", and choose "RAG unanswered questions (run for 7 days)".
2. Set the time range to the last 7 days. A saved query keeps no time range, so you must set it.
3. Run it. It selects the log group `/rag/audit-retrieval` itself.

Each row is 1 question, in lower case and trimmed. `asks` is how many times people asked it, and `lastAsked` is the latest time. The rows are refused questions with a `no-evidence` step (no cited passage) or a `non-answer-check` step (the model judged the passages insufficient). The step can follow session or rewrite steps, and refusals with a `guardrail-intervened/*` step are not in the list.

A high `asks` count means a real gap. A question that holds 2 or more asks in 1 sentence is a multi-part question. Refused multi-part questions are the proof the Owner needs to reopen the decision that no answer path runs an agentic loop, so we note them for the Owner. Then we act on each gap:

- If the answer is missing from the docs, we send the question to the content owner of the project or space. The content owner adds or fixes the page, and the next sync indexes it.
- If the page exists but the system still refuses, we add an evaluation set case for the question and look at retrieval.

The result shows question text, so we read it in the console only and do not copy it into email, chat or a file. The log group keeps records for 1 month, and the report has no schedule, export or dashboard widget.

Where it lives: the evaluation set is `eval/evaluation_set.json`, and the agentic loop decision is D-142.

## Tear down

This section removes the dev stacks. A plain `cdk destroy` stops with `DELETE_FAILED` on `RagIngestionStack`, for 2 reasons. AWS deletes a vector bucket only when it is empty. Additionally, each Knowledge Base data source has the deletion policy `DELETE`, so deleting it first deletes its vectors from the index, and once the index is gone, that step fails with "Unable to delete data from vector store". Therefore we set each data source to keep its data, delete the index (which empties the bucket), and then destroy the stacks. `delete-vectors` is the wrong tool here, because it requires `--keys` and has no delete-all option.

```bash
# 1. the Knowledge Base, its data sources, the vector bucket and its index
KB=$(aws cloudformation describe-stack-resources --stack-name RagIngestionStack \
  --query "StackResources[?ResourceType=='AWS::Bedrock::KnowledgeBase'].PhysicalResourceId | [0]" --output text)
aws bedrock-agent list-data-sources --knowledge-base-id "$KB" --query "dataSourceSummaries[].dataSourceId" --output text
aws s3vectors list-vector-buckets
aws s3vectors list-indexes --vector-bucket-name <BUCKET_NAME>

# 2. for each data source id: set the deletion policy to RETAIN (update-data-source needs the full definition)
aws bedrock-agent get-data-source --knowledge-base-id "$KB" --data-source-id <DATA_SOURCE_ID> \
  --query "dataSource.{knowledgeBaseId:knowledgeBaseId,dataSourceId:dataSourceId,name:name,dataSourceConfiguration:dataSourceConfiguration,vectorIngestionConfiguration:vectorIngestionConfiguration}" \
  > ds.json
aws bedrock-agent update-data-source --cli-input-json file://ds.json --data-deletion-policy RETAIN \
  --query "dataSource.dataDeletionPolicy" --output text

# 3. delete the index - this is what empties the bucket
aws s3vectors delete-index --vector-bucket-name <BUCKET_NAME> --index-name <INDEX_NAME>

# 4. now the stacks can go. RetrievalStack first: it depends on IngestionStack.
#    Pass the same settings as the deploy (the CTX array), so the app synthesizes.
pnpm exec cdk destroy RagRetrievalStack RagIngestionStack --force $CTX

# 5. 2 log groups come back after the destroy, with no retention: the Lambda behind each AwsCustomResource
#    (hybrid search settings, grounding guardrail) logs its delete call after CloudFormation removed the group.
#    List them, then delete exactly the names listed.
aws logs describe-log-groups --log-group-name-prefix Rag --query "logGroups[].logGroupName" --output text
aws logs delete-log-group --log-group-name <NAME>
```

The teardown worked when `aws cloudformation describe-stacks --query "Stacks[?starts_with(StackName,'Rag')]"` prints `[]`, and `aws s3vectors list-vector-buckets` and the step 5 list print nothing.

The corpus S3 bucket empties itself in development (`autoDeleteObjects`), and production uses `RETAIN`. Never destroy a stack whose name does not start with `Rag`, and never destroy a stack that holds real data. If a stack still gets stuck, we open its CloudFormation Events tab, which names the 1 resource that blocked the stack. Leave the `CDKToolkit` stack, because every later deploy to the account needs it.

## Related pages

- [Failure modes](system/failure-modes.md): what can fail and how to probe it.
- [Personal data and retention](system/data-flow-inventory.md): which personal data we keep and for how long.
- [Alarms](RUNBOOK.md): the entry page of Operate.

All pages: [docs home](index.md).
