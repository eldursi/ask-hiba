# Operations

In order to keep the deployed system running in dev and in production, we follow the procedures below. When an alarm fires, we start at the [alarms page](RUNBOOK.md) instead, and what it says to check or do first links here when a procedure is needed.

Each deployment has 2 stacks. A stack is a CloudFormation stack, the set of AWS resources that CloudFormation creates and deletes together. One stack holds the sync, and the other answers questions. Users ask their questions in the chat that Backstage, the company's documentation website, shows, and the stacks below serve that chat. To see what each stack owns, read the [system map](system/system-map.md#the-cloudformation-stacks).

| Stack | What it holds |
|---|---|
| `RagIngestionStack` | The sync |
| `RagRetrievalStack` | The answering of questions |

The company account is deployed through the [deployer guide](deployer-guide.md), and to delete it, follow [Delete the production stacks](#delete-the-production-stacks).

## Before you run a command

Every command on this page assumes the same shell. We record no account ids or URLs here, so we read them from the outputs of our own stacks, and we work in the AWS Region eu-west-1 (Ireland):

```bash
export AWS_PROFILE=<your rag-system profile>   # deploy only Rag* stacks
export AWS_REGION=eu-west-1 AWS_DEFAULT_REGION=eu-west-1
```

A dev account can also hold another project's stacks. The rule for that case is in [Update the dev account](deploy-dev-from-a-laptop.md#rules-that-protect-the-account).

## Diagnose a user report

In order to find out what happened behind a user report, we read its audit record. The system writes an audit record for every `/query` request, including the requests that the API entry rejects, and keeps the records in the CloudWatch log group `/rag/audit-retrieval` for 30 days. To link a user report to its record, we search by `traceId`.

When a record is missing, it matters which kind of request it was, because the kinds behave differently when the audit write fails:

| Request | If the audit write fails, the user gets | A missing record means |
|---|---|---|
| Answered | The audit error (502 `audit/backend-unavailable`) instead of the answer: the request is refused | A real defect: every delivered answer has a record |
| Rejected at the API entry: a disallowed origin, a wrong content type, a malformed body | The rejection as usual: best effort | Nothing: the request can still have arrived |
| Refused by API Gateway: throttle, Lambda throttle, cold-start failure, or a future protection layer | No Lambda ran, so no record is written | Normal. Read the API Gateway metrics (`4XXError`, `5XXError`, `Latency`) in CloudWatch. The stack keeps no API Gateway log. |
| Refused by the Backstage backend plugin: 429 with `Retry-After: 5` | The API never saw it | Normal. Search the Backstage backend log for `rag request limited` (hashed user only). |

The API entry ignores an audit failure on purpose, so that a flood of malformed requests cannot turn an audit-store problem into a 500 outage. In front of the Lambda sit the API Gateway stage throttle and the Backstage limits, which the [Answering page](system/answering.md#limits-on-the-question-path) lists. To see what each failure returns, read the [failure modes error overview](system/failure-modes.md#error-overview).

| What | Where it lives |
|---|---|
| Log group retention | `RetentionDays.ONE_MONTH` |
| Refusal of an answered request | `query-handler.ts` |
| Best-effort rule for rejected requests | `AUDIT_FAILURE_POLICY` of the serving module |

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
| `contextUsagePercent` | For an answer, the share of the context that the retrieved passages filled |
| `retrievedSources[].key` | The key of each retrieved source |

For an answer, the record also carries the cited pages and the share of the context that the answer used. A cited URL can differ from the key of a retrieved source, so we match a cited page to the retrieved sources by their key and do not compare strings. These 2 fields tell a retrieval problem from a generation problem:

| What you see | What it means |
|---|---|
| `citedUris` are the wrong documents | A retrieval problem. Check the corpus, the embedding and the deprecation filter |
| `citedUris` are the right documents | A generation problem. The model had the evidence and misread it |
| `contextUsagePercent` very low | The answer used a small share of the retrieved passages. Check the ranking and the number of results |
| `citedUris` empty on an answer | It answered without citing anything; check the code that decides to answer or refuse, and the refusal path |

The record deliberately holds no text snippets, because the URI identifies the document. Copying document text into a second store would give that text a second retention policy.

### A refusal with the block text

The guardrail is the Amazon Bedrock Guardrails check on the question. A guardrail block message means the guardrail blocked the question; it is not a missing answer. The [chat messages page](system/chat-messages.md#guardrail-block-outside-what-i-can-answer) shows its title and text, and the audit record has `outcome: refused` with the step `guardrail-intervened/input`, which means the question was blocked as a prompt attack or as harmful content. A fair question that was blocked is a false positive, and for that case we do these steps:

1. We read the `queryText` in the audit record.
2. We change the filter strength.
3. We deploy, which creates a new guardrail version.

No single block raises an alarm, but an alarm fires when many questions are refused.

| What | Where it lives |
|---|---|
| Alarm for many refused questions | `ObservabilityRefusalsAlarm` |
| Filter strengths | `INPUT_CONTENT_FILTERS` and `PROMPT_ATTACK_STRENGTH` in `infra/constructs/query-guardrails.ts` |

### A follow-up question

The audit record of a question asked in a conversation shows whether the question started a new conversation, whether the session belonged to another user, and a hash of the session id. The session is an item in the conversation table, and the hash is the SHA-256 of the session id, so the record never holds the id. To find every question of one conversation:

1. Take the `sessionId` that the user's browser received.
2. In mode `secret-header`, keep only the part before the `~`.
3. Hash it: `printf '%s' '<session id>' | shasum -a 256`.
4. Search `/rag/audit-retrieval` for that hash.

The record then says what happened to the question and its answer:

- A restarted session means the question did not continue the earlier conversation, because the id expired or does not belong to the User.
- An owner mismatch means the session id was signed for another user or under an old shared secret. The reader sees no message (failure mode Q7.14).
- A failed save means the answer was served but the question and answer were not saved, so the next follow-up lacks it (failure mode Q7.17).

| What | Where it lives |
|---|---|
| Hash of the session id | `sessionHash` in the audit record |
| The question did not continue the earlier conversation | `sessionRestarted: true` |
| The session belongs to another user or an old shared secret | `sessionOwnerMismatch: true` |
| The question and answer were not saved | `sessionSaveFailed: true` |
| Conversation items | `ConversationTable` |

### The index status read and the retriever

Two audit fields explain an answer that looks normal but used a fallback. The record shows the raw failure message when the index status could not be read, and the answer then continues with an unknown index age. The record also shows when the full-text field was not ready, so the search ran vector-only (failure mode Q7.15). Many records with it after a deploy mean that the field is still building.

| What | Where it lives |
|---|---|
| The index status could not be read | `indexReadError` in the audit record |
| Search fell back to vector-only | `hybridFallback: true` in the audit record |
| The code that decides to answer or refuse | `AnswerPolicy` |

## Spend stop

The Spend stop is an item in the DynamoDB system state table. When actual spend reaches 100 % of the monthly budget, AWS Budgets notifies the Budget watcher Lambda, which sets the Spend stop. ImportSource and IndexSource are the Step Functions state machines that import the documents and index them, and a Knowledge Base ingestion job is the Bedrock job that embeds the documents into the index. The schedules start the ImportSource runs. We have 3 controls that stop spending, and none of them stops everything:

| Control | Stops | Does not stop | Set | Reset | User sees |
|---|---|---|---|---|---|
| Spend stop (SystemStateTable, `pk=spend-stop`) | Every `/query` before paid work | Ingestion (the sync, its embeddings and ingestion jobs) | `put-item` below, or the Budget watcher at 100 % of the monthly budget | `delete-item` below, by hand only | 429 `cost/spend-stop` |
| Disable the sync schedules | New scheduled ImportSource runs (1 per source) | A run already in progress; answering | `update-schedule --state DISABLED` in [Stop the sync](#stop-the-sync) | The same command with `--state ENABLED` | Nothing at once; `index.stale: true` once the index passes `indexWarnAfterHours` |
| Stop a run | One running ImportSource or IndexSource run | Its Knowledge Base ingestion job | `stop-execution` in [Stop the sync](#stop-the-sync) | Start a new run | As for the schedule |

The cost guard is the code that limits spending, and on every question it reads a DynamoDB item with `pk=spend-stop`. The Spend stop has 2 states, and the guard reads the item the same way on every question:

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

While the Spend stop is engaged, `/query` returns HTTP 429 `cost/spend-stop`, and the chat shows the spending limit message from the [chat messages page](system/chat-messages.md#errors). Only the monthly budget engages it by itself, through the Budget watcher Lambda at 100 % of actual spend, and only a person resets it. The other budget alerts send email to `OpsAlerts` and stop nothing, and you will find them listed on [Cost](system/cost.md#daily-question-cap-spend-stop-and-monthly-budget).

The cost guard checks the Spend stop on each question, so the Spend stop stops answering only. The sync keeps running on its schedule, and it keeps paying for embeddings and ingestion jobs. An embedding is a list of numbers that stands for the meaning of a text, and an ingestion job reads the documents into the Knowledge Base. As a result, in a runaway-cost incident the Spend stop alone leaves the ingestion spend running until the next scheduled sync finishes, and [Stop the sync](#stop-the-sync) stops that part.

We engage the Spend stop by hand and do not wait for the automatic path. The command requires access to the correct table and a successful DynamoDB write. We read the item back with the check above, and if the write or the read fails, we stop and report the AWS error.

The automatic path does not work at first, because the budget filters on a cost-allocation tag. Until someone activates the `project` tag in Billing, that filter matches no spend, so the alarm never fires and the Budget watcher never runs. [Activate the cost tag](deploy/hand-over.md#activate-the-cost-tag) gives the step and its waits, and the cost tag check in [Release checks](release-checks.md) shows that the automatic path works. Until that check has passed, we assume the automatic Budget watcher does not exist and stop spending with the command above.

| What | Where it lives |
|---|---|
| The read | `readSpendStop` in `src/implementations/dynamo/dynamo-cost-guard.ts` |
| The tag | `user:project$rag-system` |
| The reasoning | [ADR-0007](adr/0007-3-independent-layers-control-the-cost-of-the-whole-project.md) |
| The activation step | [Activate the cost tag](deploy/hand-over.md#activate-the-cost-tag) in production, and Step 14 of [Set up a new dev account](new-dev-account.md) in dev |

## Stop the sync

In order to stop the ingestion spend and the ingestion writes, which the Spend stop leaves running, we stop the sync. No single command stops ingestion, so we do these steps:

1. Disable the schedule of each source (the first part of the block below).
2. List the ImportSource and IndexSource runs that are in progress (`RagIngestionStack-import-source`, `RagIngestionStack-index-source`).
3. Stop each run with `stop-execution`. Disabling the schedule does not stop a run in flight.
4. List the runs that ImportSource started for each project or space, and stop any that still run. When ImportSource stops, Step Functions stops these runs too, so this step is a check ([AWS docs: Troubleshooting issues in Step Functions](https://docs.aws.amazon.com/step-functions/latest/dg/troubleshooting.html)).
5. Stop the Knowledge Base ingestion job of a stopped IndexSource run (`aws bedrock-agent stop-ingestion-job`).
6. Re-enable the schedules when the cost cause is fixed. The corpus does not update while a schedule is off. Run the same `update-schedule` command with `--state ENABLED`.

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
for M in RagIngestionStack-import-source RagIngestionStack-index-source; do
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
| `dailyCap` | `DEFAULT_DAILY_CAP` | The default | The value in `deployment/production.json` | Context `dailyCap` |

- All users share one hard ceiling, so one User can use all of it. We raise it only after we review the measured cost in tokens and the fairness.
- Each question counts 1 against the cap when it passes the Spend stop check, before the model runs. A question that the system then refuses to answer still counts. A question refused because the cap or the Spend stop is on does not count.
- Over the cap, the API returns HTTP 429 `cost/over-cap`, and `ObservabilityCapReachedAlarm` fires on the first request over the cap.
- The counter resets itself each day, because the date is part of its key.

| What | Where it lives |
|---|---|
| The counter | The item `pk=count#<YYYY-MM-DD>` in SystemStateTable, with a 2-day `ttl` |
| The default | `DEFAULT_DAILY_CAP` in `contracts/query-settings.ts` |
| The production value | `deployment/production.json` |
| The decision | [ADR-0007](adr/0007-3-independent-layers-control-the-cost-of-the-whole-project.md) |

## Withdrawn content

In order to take withdrawn content out of the answers, we rely on the sync for the cases in the table marked Yes, and we follow the procedure below for the cases that the sync does not remove. To follow how content leaves, we use these terms:

- A scope is one GitLab project or Confluence space. Its state file records what the importer has already imported for it, and its owner mark is the lock record that stops 2 calls from cleaning the same scope.
- Cleanup by prefix removes a scope that left the configured list. It deletes the documents under the scope's prefix and then its state file, while it holds the owner mark.
- A removal marker deletes a document from S3, and its vectors can remain until a successful Knowledge Base ingestion job.
- A metadata file is a small JSON file next to each document that holds its metadata.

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

We use this procedure when a project, a space or a file must leave the answers before the next sync would remove it:

1. Delete the page at the source, or remove its project or space from the configured list when another of that source remains.

   - A single file: delete it at the source and keep its project or space configured. No configuration deploy is needed.
   - A project or space, with another of the same source remaining: remove it from `gitlabProjects` or `confluenceSpaces` and deploy.
   - The final project or space of a source: stop and report to the Developer. Do not deploy this removal. The deploy removes that source's workflow branch, so the later ImportSource step cannot run for it. Production also rejects an empty source list with a real base URL, and it rejects a configuration with no sources even when both base URLs are placeholders. This procedure does not support that case.

   For a supported project or space removal, deploy as follows. In development, change `gitlabProjects` (or `confluenceSpaces`) in your `$CTX` array and run `./scripts/deploy-dev.sh --deploy $CTX`. Each deploy replaces the whole configuration, so pass the rest of `$CTX` too, as [Deploy](deploy-dev-from-a-laptop.md#deploy-a-change) explains. In production, use the reviewed GitLab CI path:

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
4. Confirm that the Knowledge Base ingestion job ended `COMPLETE`, not `FAILED` or `STOPPED`. A deleted S3 object keeps its vectors (the stored lists of numbers that the search uses) until an ingestion job succeeds, so a missing S3 object alone does not show that the vectors are gone. A failed or stopped job sends the email "RAG sync: index failed". Start another sync to retry the job even when the source has not changed.
5. Ask a question about the withdrawn text in a new conversation and check that the answer does not use it. Check S3 too, and record the result. Existing conversations can keep cited passages until they expire, so this check uses a new conversation.

If every answer must stop during the incident, we use the [Spend stop](#spend-stop) and clear it before the verification question. It does not retract delivered answers, delete stored passages, or cancel work already in progress.

| What | Where it lives |
|---|---|
| The production checks | `assertDeployableProductionConfig` in `infra/deployment-config.ts` |
| The configured branches | `infra/ingestion-stack.ts` |
| The branch choice | `SelectSource` in `infra/constructs/import-machine.ts` |
| The stored passage limits | `src/modules/conversation/turn-caps.ts` |

### Withdrawn content that a sync does not remove

In 2 cases withdrawn text stays in the index after a sync while answers look normal, and the table above marks them No and Not yet:

- A project or space becomes private, archived or unreadable to the token. The importer marks it unreadable and keeps its documents, which every employee can read. An alarm names it, and a log line gives the reason. [A project or space cannot be listed](RUNBOOK.md#a-project-or-space-cannot-be-listed) says which reasons we raise with the content owner the same day.
  - If the project or space is not readable by all employees, we follow the urgent removal procedure above. We report the unsupported case to the Developer if it is the final project or space of that source.
  - For a supported removal, the next import's cleanup deletes its documents, metadata files and state file (cleanup by prefix), and the next ingestion job removes its vectors.
  - When the text must go before that, we use the urgent removal procedure first.
- A removal marker deletes the S3 object, but the vectors stay until a Knowledge Base ingestion job ends `COMPLETE`.

For both, we use the urgent removal procedure above. The sync handles a held-back new version, whose metadata file turns `deprecated: true`, and the label-only `deprecated` change by itself.

| What | Where it lives |
|---|---|
| The alarm and the log line | `GitLabImportStaleProjectAlarm` or `ConfluenceImportStaleProjectAlarm` (`StaleProjects-<source>`), and `RAG_INGEST_PROJECT_STALE` |
| The list settings | `gitlabProjects` and `confluenceSpaces` |
| The readability rule | [ADR-0010](adr/0010-the-corpus-holds-only-content-that-every-employee-can-read.md) |
| The decision to keep an unreadable scope | [D-74](decision-log.md#d-74) |

## Reset a scope or a source

We reset a scope after a `StateCorruptError` or a repeated `CorpusWriteRefused`. A scope is one project or one space, and it has a state file and documents. A reset deletes both, so the next run imports the scope from nothing and the Knowledge Base embeds its documents again, which costs embeddings. The state file is `ingestion-state/<source>/<URL-encoded scope>.json`, and the documents sit under `gitlab/<project>/` or `confluence/<space>/`.

1. Pause the sync: disable the 2 schedules (context `syncSchedulesEnabled` set to `false` and a deploy, or in the console).
2. Wait until no ImportSource or IndexSource run is open for the source and no `lock#<source>` item exists.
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

To reset a whole source, we pause the sync, wait until no ImportSource or IndexSource run is open for the source and no `lock#<source>` item exists, delete its state prefix and its corpus prefix, and then run one full sync, as for a first run. The source is `gitlab` or `confluence`, and its corpus prefix is `gitlab/` or `confluence/`.

| What | Where it lives |
|---|---|
| The state file key | `ingestion/aws/state-store.ts` |

## Start a sync by hand

In order to bring the corpus up to date outside the schedule, we start ImportSource for each source, which is the normal way to import again and re-index. ImportSource owns the source and imports, a usable import sends an index request, the request starts IndexSource for that source, and IndexSource records the last complete sync:

```bash
# Looks up the ImportSource ARN, so this block runs on its own.
SM=$(aws stepfunctions list-state-machines \
  --query "stateMachines[?name=='RagIngestionStack-import-source'].stateMachineArn" --output text)
for SOURCE in gitlab confluence; do
  aws stepfunctions start-execution --state-machine-arn "$SM" \
    --name "manual-$SOURCE-$(date -u +%Y%m%dT%H%M%SZ)" --input "{\"source\":\"$SOURCE\"}"
done
```

We use a unique run name, and the input is the source name. The run continues from the saved state files. It answers `Skipped` while another run, or a timed-out or stopped run, still holds the source lock, and [Source lock and manual syncs](#source-lock-and-manual-syncs) says when a new run can take the lock over.

To re-index the existing S3 content only, for example after we regenerate metadata files, we start the ingestion job directly. Starting ImportSource and starting an ingestion job do different things:

| Command | Imports from the source? | Takes the source lock? | Moves the last complete sync? | Use it to |
|---|---|---|---|---|
| Start ImportSource | Yes | Yes | Yes: IndexSource records it | Refresh from the source |
| `start-ingestion-job` | No: it re-indexes what is already in S3 and never runs the importers | No | No | Re-index the existing S3 content |

A manual `start-ingestion-job` does not lock the source, and the import's lock check looks only for a running index job that IndexSource started. As a result, a scheduled import can write while the manual job reads. Before a manual job, we therefore disable the schedules and confirm that no `lock#<source>` item exists:

```bash
KB=<kb id>; DS=$(aws bedrock-agent list-data-sources --knowledge-base-id $KB \
  --query "dataSourceSummaries[?contains(name,'gitlab')].dataSourceId" --output text)
aws bedrock-agent start-ingestion-job --knowledge-base-id $KB --data-source-id $DS
# poll: aws bedrock-agent get-ingestion-job --knowledge-base-id $KB --data-source-id $DS --ingestion-job-id <id> --query 'ingestionJob.statistics'
```

- The metadata files of the development seed corpus are plain committed files that sit next to their pages, and no script generates them. If we change a page in the sample corpus, we edit its metadata file by hand and set `modified_at` to the Unix time in seconds of the page `date:` (00:00 UTC). A test in the normal check fails when a committed metadata file is over the size limits.
- In the job statistics, `numberOfMetadataDocumentsScanned` equals the number of documents. A value of `0` means that the metadata files are missing, and then freshness and citations get worse.

| What | Where it lives |
|---|---|
| The sample corpus | The folder `sample-corpus/`, with the files `sample-corpus/**/*.metadata.json` |
| The size test | `ingestion/core/metadata-size-budget.test.ts`, which `pnpm run check` runs |

## Replay an index request

In order to index again an import that IndexSource never received, we replay the index request that landed in `IndexSourceDlq`, the SQS dead-letter queue that holds requests the consumer could not process. This follows `IndexSourceDlqAlarm`. We start a new IndexSource run with the same request, because redrive is denied and a run name is never reused:

```bash
# REQUEST: the dead-letter queue message body.
REQUEST='<index request JSON>'
SM=$(aws stepfunctions list-state-machines \
  --query "stateMachines[?name=='RagIngestionStack-index-source'].stateMachineArn" --output text)
aws stepfunctions start-execution --state-machine-arn "$SM" \
  --name "replay-$(date -u +%Y%m%dT%H%M%SZ)" --input "{\"request\":$REQUEST}"
```

- A replay works only while the import that sent the request still owns the source lock, which is the dead-letter queue case. A replay also works when the import's lock has expired and no other run has taken it over. Any other owner, or a free record, ends the replay with `LockLost`, the state that means the request is out of date, because the request can be older than the S3 content.
- Do not replay a failed IndexSource run. It has already taken the source lock over for itself (the owner becomes `index#<old run>`) or has released it, so the replay finds a lock that the import that sent the request does not hold and ends with `LockLost`. To retry a failed index run, we [start ImportSource](#start-a-sync-by-hand) for that source again, which rewrites only changed content and sends a fresh request.
- After a replay from the dead-letter queue, delete the message from `IndexSourceDlq`.

| What | Where it lives |
|---|---|
| The check | `takeOver` in `ingestion/aws/source-lock.ts` |
| The queue design | [ADR-0022](adr/0022-each-source-import-ends-with-a-queued-index-request.md) |

## Source lock and manual syncs

Before any manual ingestion, we check the source lock, because it decides whether a run may write. Each source has one source lock: a record in SystemStateTable that names its owner, either an import run or an index run, and one hold lasts from the import to the end of its indexing job. To understand the lock, its expiries and its recovery, read the [Importing and indexing page](system/importing-and-indexing.md#the-source-lock-and-its-recovery), and to see the machines that take and release it, see [Sync machines, state by state](system/importing-and-indexing.md#sync-machines-state-by-state).

- A run that finds the record held skips. It ends in the state `Skipped`, writes nothing and sends no email. To see which run owns the record, read the `lock#<source>` item.
- A skipped source is normal while another run owns it, for example during a long first import. It is not a failure to retry, because that run finishes the work.

ImportSource starts twice a day for each source, at 03:00 and 12:00 UTC, when the schedules are on. A manual run at any time is safe, because the ownership check decides. This command shows what runs now:

```bash
for M in RagIngestionStack-import-source RagIngestionStack-index-source; do
  SM=$(aws stepfunctions list-state-machines \
    --query "stateMachines[?name=='$M'].stateMachineArn" --output text)
  aws stepfunctions list-executions --state-machine-arn "$SM" --status-filter RUNNING
done
```

The repository names no role that starts or stops a sync by hand. Redrive is denied on both machines, because a redrive resets the machine timeout, which breaks the fixed lock expiry. A managed policy denies redrive on both machines and on the runs that ImportSource starts for each project or space, and the person with AWS admin rights attaches it to each role that the Owner or the Deployer uses. We start a new run instead.

### Recovery is automatic

A run that ended without its release leaves its record, for example after a timeout, an abort, a failed release or a failed step that marks the source as being indexed (the state `MarkDraining`). The next schedule inspects the record once and recovers it when that is safe, as the [Importing and indexing page](system/importing-and-indexing.md#the-source-lock-and-its-recovery) describes, so we do not delete it.

- A running owner always causes a skip. Nothing stops an execution or a job.
- An ended import run needs its expiry plus 960 s ([When the next import can run](system/failure-modes-document-path.md#when-the-next-import-can-run)). With the schedules at 03:00 and 12:00 UTC, the sync usually resumes with the 03:00 UTC run of the next day.
- Never release a record by hand while its job runs. If a record must be released by hand, use a conditional delete that matches the observed `lockOwner`, after the owning execution ended and its job ended or was definitively refused.

```bash
# Sets SYSTEM_STATE_TABLE if it is empty, so this block runs on its own.
SYSTEM_STATE_TABLE="${SYSTEM_STATE_TABLE:-$(aws cloudformation describe-stack-resources --stack-name RagIngestionStack \
  --query "StackResources[?ResourceType=='AWS::DynamoDB::Table' && contains(LogicalResourceId,'FreshnessTable')].PhysicalResourceId" --output text)}"

aws dynamodb get-item --table-name "$SYSTEM_STATE_TABLE" \
  --key '{"pk":{"S":"lock#gitlab"}}' --consistent-read
```

| What | Where it lives |
|---|---|
| The item and its owner | `lock#<source>`, with the owner `import#<run>` or `index#<run>` |
| The code | `ingestion/aws/source-lock.ts`, with `acquireImport` for the takeover and the safe-recovery check |
| The settings | `SYNC_SCHEDULE_HOURS_UTC` and `syncSchedulesEnabled` |
| The policy `SyncNoRedrive` and the step that attaches it | [Create the Owner's AWS role](deploy/hand-over.md#create-the-owners-aws-role) |
| The queue design | [ADR-0022](adr/0022-each-source-import-ends-with-a-queued-index-request.md) |
| The lock design and its accepted risks | [D-265](decision-log.md#d-265) and [D-287](decision-log.md#d-287) |

## Rotate the shared secret

In order to replace the shared secret that Backstage sends to the API, we rotate the `ProxySecret` secret in AWS Secrets Manager. We rotate it only in API mode `secret-header`, where the query Lambda accepts only requests whose `x-rag-shared-secret` header equals it. The secret sits in `RagRetrievalStack`. The default mode is `none`, with no authentication, and [API protection modes](system/answering.md#api-protection-modes) describes both modes. The quick-check script, the live evaluation and the opt-in scheduled evaluation send no header, so they get 403 in this mode.

Each Lambda execution environment reads the secret on the first request that needs it, and it keeps the first successful read until the environment is recycled. A failed read is not kept, so the next request tries again.

After `put-secret-value`, the warm environments, which are the ones already running, still accept only the old value, and new environments accept only the new value. Expect 403 errors until every warm environment has recycled and Backstage holds the new value.

AWS states no exact maximum life for a warm environment, but Lambda ends each one "every few hours", even under constant use ([AWS docs: Understanding the Lambda execution environment lifecycle](https://docs.aws.amazon.com/lambda/latest/dg/lambda-runtime-environment.html)).

1. Write the new value to a file, then run `put-secret-value` (the commands below).
2. Right after it, set the new `rag.sharedSecret` in Backstage and restart its backend.

We plan a rotation as a short outage of the chat. Session ids are signed with a key derived from this secret, and until a warm environment recycles, it still accepts session ids signed under the old secret. After the rotation, a conversation that was open before it starts a new session instead of continuing. The window has no fixed length, because the secret has no cache TTL, only the life of the environment.

??? example "Rotation, step by step"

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

| What | Where it lives |
|---|---|
| The setting that turns the mode on | `--context apiProtection=secret-header` |
| The matching failure rows | Q3.0, O7 and Q7.14 in [failure modes](system/failure-modes.md) |
| The decision for both modes | [ADR-0020](adr/0020-the-api-is-public-unless-a-shared-secret-header-protects-it.md) |
| The quick-check script | `scripts/quick-check.mjs` |

## Deploy a change

Production deploys go only through GitLab CI, as [2. Deploy](deploy/deploy.md) describes, and a dev account uses only the laptop script, as [Update the dev account](deploy-dev-from-a-laptop.md) describes. The script always passes the model ARN, because without it every `/query` gets HTTP 502. After a deploy, we run the [quick check](#quick-check).

| What | Where it lives |
|---|---|
| The script and the setting | `./scripts/deploy-dev.sh` and `modelArn` |
| The reason | [Rules that protect the account](deploy-dev-from-a-laptop.md#rules-that-protect-the-account) |

## Quick check

A quick check is a short check that the main paths of the system work, and we run it after a deploy with `RAG_BASE_URL=".../prod/" pnpm run quick-check`. Its 7 checks confirm that a grounded question returns HTTP 200, is not refused and has at least 1 citation, that the response carries `latencyMs` and `traceId`, that an unanswerable question gets a refusal, that a request with empty text gets 400 and that `POST /feedback` accepts a verdict. When a check fails, the command exits with a non-zero code.

The script reports a failure as follows, which we tested against a local server that returns a fixed status:

- Status `403` gives exit code 1 and the message *"the API refused the request (access denied; API mode `secret-header` refuses a client without the header) - not a deploy failure"*.
- Status `502` gives exit code 1 and the message *"a backend failure - check the query Lambda logs and the traceId"*.
- A missing `RAG_BASE_URL` gives exit code 2, and the message names the variable.

We repeat this test the same way if `quick-check.mjs` changes. For manual calls, a Bruno collection holds ready-made requests to `/query` and `/feedback`. You will find the jobs that CI runs on every change in the [GitLab CI pipeline](ci-pipeline.md#jobs-and-stages).

| What | Where it lives |
|---|---|
| The check script | `scripts/quick-check.mjs` |
| The Bruno collection | `bruno/rag-system/`, explained in `bruno/README.md` |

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
3. On the protected-branch pipeline, run `deployment:review`, read the diff, get the Owner's written yes, then run `deployment:production`, as [Deploy a new version to stacks that exist](deploy/deploy.md#deploy-a-new-version-to-stacks-that-exist) describes.
4. Ask one question that an indexed page answers, as the last steps of the same section describe.

No old API endpoint exists to roll back to. When the API URL changes, we update `rag.apiBaseUrl` in the Backstage host config, as `frontend/packages/backstage-plugin-rag/README.md` describes.

For the corpus and the ingestion state, the next sync brings the S3 objects and the sync state forward to the correct state. If we doubt the integrity of the corpus, we set the [Spend stop](#spend-stop) first, because it blocks every answer. Then we investigate, and answering stays closed until we clear the Spend stop on purpose. We test the snapshot and rebuild procedure that we plan to rely on.

## Recover

When a resource is lost or must be replaced, a rollback does not fix it, and we use the procedures below.

### Recover a table

Production uses point-in-time recovery (PITR: a continuous DynamoDB backup that restores a new table to an earlier moment) for `FeedbackTable` and SystemStateTable. `ConversationTable` does not need it:

| Table | If you lost it |
| --- | --- |
| SystemStateTable (CDK id `FreshnessTable`) | PITR restores the Spend stop, last complete syncs and locks to a new table. A re-sync rebuilds only the last complete syncs. Daily counters carry a TTL and self-correct. See the warning below. |
| `FeedbackTable` | PITR restores verdicts that still exist within its 35-day window. Raw verdicts carry a 30-day TTL by design, so nothing older exists to restore. |
| `ConversationTable` | Open conversations restart. Each item expires after its last question and answer anyway. |

For production, we stop and report. We do not delete state files or stacks without an approved recovery plan.

Replacing SystemStateTable silently disengages the Spend stop. The Spend stop is one row in that table, SystemStateTable with `pk='spend-stop'`. A missing row means that `/query` spend is allowed, and a malformed row blocks answering.

A fresh deploy has never written that row, so a missing row after a rebuild is dangerous because nothing reports an error. The cause is usually a `cdk diff` that shows a replacement. `RETAIN` keeps the old table and gives us a new empty one, and a new sync writes only last complete syncs and does not restore the Spend stop.

Therefore, before any deploy that replaces this table, we check whether the Spend stop is engaged. After the deploy, we engage it again and confirm that it reads back.

### Replace the Knowledge Base in dev

Some settings of the Knowledge Base and the index can be set only once, and changing them means destroying and recreating the resources. Suppose we change the non-filterable keys of the S3 Vectors index, or anything else that forces the Knowledge Base to be replaced. The deploy then fails with `409 AlreadyExists` on the fixed Knowledge Base name. This procedure is safe in development:

1. Delete the index with `aws s3vectors delete-index --vector-bucket-name <B> --index-name <I>`. Do not use `delete-vectors`, because it needs an explicit `--keys` list.
2. Run `cdk destroy RagIngestionStack`.
3. Deploy fresh.

You will find the list of settings in `AGENTS.md` under "Cannot change in place".

### Replace the Knowledge Base in production

In production the dev procedure fails, because the protections work as designed. `RagIngestionStack` deploys with `terminationProtection: true`, so `cdk destroy` is refused until we disable the protection. Every stateful resource also has `RemovalPolicy.RETAIN`, so a destroy or a replacement orphans these resources instead of deleting them. An orphaned resource stays in AWS but belongs to no stack.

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

Production deploys run only in the protected company GitLab pipeline, and the CDK entry point refuses the production context outside it, so `cdk destroy` is not available for production. The pipeline has no deletion job, and the identity of the deploy jobs holds no right to delete a stack ([The AWS identity](deploy/deploy.md#the-aws-identity) lists its rights). The person with AWS admin rights therefore runs the CloudFormation commands below, as [Clear a failed stack](deploy/when-a-step-fails.md#clear-a-failed-stack) does for a failed first deploy. Adding a deletion job to the pipeline is a code change for the Developer. [VERIFY: which of the 2 paths the company uses is not decided.]

The deletion removes some resources with each stack and retains others:

| Stack | Deleted with the stack | Retained (`RemovalPolicy.RETAIN`) |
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

The stack builders set termination protection and the removal policy for production, and a production guard refuses the production context outside the CI pipeline.

| What | Where it lives |
|---|---|
| Ingestion stack builder, which reads `isProd` | `buildIngestionStack` in `infra/ingestion-stack.ts` |
| Retrieval stack builder, which reads `isProd` | `buildRetrievalStack` in `infra/retrieval-stack.ts` |
| Docs stack builder, which reads `isProd` | `buildDocsStack` in `infra/docs-stack.ts` |
| Production guard | `infra/production-deploy-guard.ts` |

## Review the Non-answer check

The Non-answer check is the step after retrieval where a model judges whether the retrieved passages are enough to answer, and refuses when they are not. In order to review the Non-answer check 1 month after go-live, the Owner needs a count from the audit log. The [owner checklist](owner-checklist.md#the-review-of-the-non-answer-check) says why the review exists. The count holds numbers only, no question text.

1. Take the go-live date, the day Users got access, and do the count 1 month after it. The audit log keeps records for 1 month, so do not wait longer than that.
2. Run this query in CloudWatch Logs Insights on the log group `/rag/audit-retrieval` in eu-west-1, with the time range from the go-live date to now:

   ```
   filter outcome = 'answered' or (outcome = 'refused' and @message like /"type":"non-answer-check"/)
   | fields strcontains(@message, '"type":"non-answer-check"') as refusedByCheck
   | stats count(*) as checkCalls, sum(refusedByCheck) as checkRefusals
   ```

3. Report the 2 numbers, `checkCalls` and `checkRefusals`, and the time range. The query returns one row with both numbers.

The check runs on every answered record and on every record that it refused, so those 2 together are its calls. A record that it refused has a step of type `non-answer-check` in its steps. An answered record whose check failed carries the step type `non-answer-check/backend-unavailable` and still counts as a call, and the query does not count it as a refusal. A time range that starts before the first record, or a go-live date that is not the first day of traffic, changes the counts, so report the range you used.

[VERIFY] The query has not run against a deployed log group. If it returns an error or a row of 0, report the exact output and stop.

## Weekly report

In order to find the questions the system could not answer, the Owner runs a CloudWatch Logs Insights saved query every Monday, by hand in the CloudWatch console. It lists the questions refused with a `no-evidence` or `non-answer-check` step and leaves out refusals that also carry a `guardrail-intervened` step:

1. Open CloudWatch, Logs Insights, "Queries", and choose "RAG unanswered questions (run for 7 days)".
2. Set the time range to the last 7 days. A saved query keeps no time range, so you must set it.
3. Run it. It selects the log group `/rag/audit-retrieval` itself.

Each row is one question, in lower case and trimmed. `asks` is how many times people asked it, and `lastAsked` is the latest time. The rows are refused questions with a `no-evidence` step (no cited passage) or a `non-answer-check` step (the model judged the passages insufficient). The step can follow session or rewrite steps, and refusals with a `guardrail-intervened/*` step are not in the list.

A high `asks` count means a real gap. A question that holds 2 or more asks in one sentence is a multi-part question. Refused multi-part questions are the evidence that can reopen the decision that no answer path runs an agentic loop, so we note them for the Owner. Then we act on each gap:

- If the answer is missing from the docs, we send the question to the content owner of the project or space. The content owner adds or fixes the page, and the next sync indexes it.
- If the page exists but the system still refuses, we add an evaluation set case for the question and look at retrieval.

The result shows question text, so we read it in the console only and do not copy it into email, chat or a file. The report has no schedule, export or dashboard widget.

| What | Where it lives |
|---|---|
| The evaluation set | `eval/evaluation_set.json` |
| The decision that no answer path runs an agentic loop | [D-142](decision-log.md#d-142) |

## Tear down the dev stacks

In order to remove the dev stacks, we empty the vector index before we destroy them, because a plain destroy stops: AWS deletes a vector bucket only when it is empty, and each data source deletes its data when it is deleted. CloudFormation then reports `DELETE_FAILED` on `RagIngestionStack`. In detail, each Knowledge Base data source has the deletion policy `DELETE`, so deleting it first deletes its vectors from the index, and once the index is gone, that step fails with "Unable to delete data from vector store". Therefore we set each data source to keep its data, delete the index (which empties the bucket), and then destroy the stacks. `delete-vectors` is the wrong tool here, because it requires `--keys` and has no delete-all option.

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
#    Pass the same settings as the deploy (the CTX array), so the app synthesises.
pnpm exec cdk destroy RagRetrievalStack RagIngestionStack --force $CTX

# 5. 2 log groups (3 with `invocationLogging=on`) come back after the destroy, with no retention: the Lambda behind each AwsCustomResource
#    (hybrid search settings, grounding guardrail; a third one when context `invocationLogging` is `on`) logs its delete call after CloudFormation removed the group.
#    List them, then delete exactly the names listed.
aws logs describe-log-groups --log-group-name-prefix Rag --query "logGroups[].logGroupName" --output text
aws logs delete-log-group --log-group-name <NAME>
```

After the teardown, `aws cloudformation describe-stacks --query "Stacks[?starts_with(StackName,'Rag')]"` prints `[]`, and `aws s3vectors list-vector-buckets` and the step 5 list print nothing.

The corpus S3 bucket empties itself in development (`autoDeleteObjects`). For production, use [Delete the production stacks](#delete-the-production-stacks). Never destroy a stack whose name does not start with `Rag`, and never destroy a stack that holds real data. If a stack still gets stuck, we open its CloudFormation Events tab, which names the one resource that blocked the stack. Leave the `CDKToolkit` stack, because every later deploy to the account needs it.
