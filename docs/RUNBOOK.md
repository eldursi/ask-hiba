# Operations Runbook - RAG System (S3 Vectors engine)

> **Start page for the company account: `DEPLOYER.md` (repo root).** This page is for the Owner: each alarm, what it means, the first action, and teardown. It does not deploy the company account.

> **Alarm fired? Start here.**
>
> 1. Find the alarm name in the table under [Alarms & audit](#alarms-audit). Do the first action in its row.
> 2. Spend is out of control? Use the [Spend stop](#spend-stop-blocks-all-query-spend).
> 3. A source page must disappear now? Use the [Content pause](#content-pause-blocks-every-answer), then the urgent removal procedure under [Withdrawn content](#withdrawn-content).
> 4. A source token was rejected (HTTP 401)? Replace it: `DEPLOYER.md` section 4, step 9 (repo root). The `GitLabImportStaleProjectAlarm` row in the alarm table names it.
> 5. A sync email arrived ("RAG sync: import failed" or "index failed")? Find its `error` in [Sync failure emails](#sync-failure-emails).
> 6. A user reports an error title or status? Find it in the [error overview](system/failure-modes.md#error-overview).

> **Console names.** The AWS console names contain the CDK ids plus generated parts, not the plain names we use in prose. `ImportSourceMachine` is the ImportSource
> state machine and `IndexSourceMachine` is IndexSource. `GitLabImportFn` and `ConfluenceImportFn`
> are the importer Lambdas, and `IndexSourceFinaliseFn` is the FinaliseResult Lambda.

This page explains how we run the deployed system, from a deploy and a quick check through incidents to teardown.
We wrote it for a development deployment in the AWS Region eu-west-1 (Ireland). It records no account ids or URLs, so read them from the outputs of your own stacks. A stack is one group of AWS
resources that CloudFormation deploys together. First-time setup is in `DEPLOYER.md`. The account-sharing rule below applies to the dev
account only. The commands assume this setup:

```bash
export AWS_PROFILE=<your rag-system profile>   # may share its account with another project - deploy ONLY Rag* stacks
export AWS_REGION=eu-west-1 AWS_DEFAULT_REGION=eu-west-1
```

> **Account-sharing rule (dev account only):** rag-system and project-agent are 2 separate projects that share
> ONE AWS account. Deploy or destroy only the **`Rag*`** stacks (`RagIngestionStack`,
> `RagRetrievalStack`). Never touch `IngestionStack`, `AgentStack`, `AuthStack`, `WebStack` or `DocsStack`.

## What's deployed
2 stacks run: `RagIngestionStack` (ingestion) and `RagRetrievalStack` (answering). The ids change on each recreate, so we read them live from the stack outputs. The [services page](system/services.md#stacks) lists what each stack owns.

## Deploy a change
Production goes only through GitLab CI, and [`DEPLOYER.md`](deployer-guide.md) section 4 describes that path. A dev account uses the laptop script only, as [deploy from a laptop](deploy-dev-from-a-laptop.md) describes. The script always passes the model ARN. Without it every `/query` gets HTTP 502. After a deploy, we run the quick check below.

Where it lives: the script is `./scripts/deploy-dev.sh`, the setting is `modelArn`, and the reason is in the guide section "Why `deploy-dev.sh` is the only laptop path".

## Verify (quick check)
A quick check is a short check that the main paths of the system work. We run it with `RAG_BASE_URL=".../prod/" pnpm run quick-check`.
It runs 7 checks. A grounded question returns HTTP 200, is not refused and has at least 1 citation, and the response carries `latencyMs` and `traceId`.
An unanswerable question gets an honest refusal, and a request with empty text gets 400. `POST /feedback` accepts a verdict. When a check fails, the command exits with a non-zero code.

For manual calls, a Bruno collection holds ready-made requests to `/query` and `/feedback`. The check script is `scripts/quick-check.mjs`, the collection is in `bruno/rag-system/`, and `bruno/README.md` explains it.

**CI verification jobs (`stage: validate` in `.gitlab-ci.yml`).** CI means continuous integration:
the automatic checks that the pipeline defines for every change. The pipeline is defined but has never run. The jobs are `backend`,
`eval-gate`, `documentation`, `frontend` and `dependency-audit`. Each job can run by hand with the command in its definition.
A test, `tests/doc-drift.test.ts`, fails if a job is missing from this list.

**How the quick check reports a failure.** We tested the script against a local server that returns a fixed status, and these are the results:

- Status `403` gives exit code 1 and the message *"the API refused the request (access denied; API mode `secret-header` refuses a client without the header) - not a
  deploy failure"*.
- Status `502` gives exit code 1 and the message *"a backend failure - check the query Lambda logs and the
  traceId"*.
- A missing `RAG_BASE_URL` gives exit code 2, and the message names the variable.

We repeat this test the same way if `quick-check.mjs` changes.

## Spend stop (blocks all `/query` spend)
**Which control stops what.** 4 controls exist. None of them stops everything.

| Control | Stops | Does not stop | Set | Reset | User sees |
|---|---|---|---|---|---|
| Spend stop (SystemStateTable, `pk=spend-stop`) | Every `/query` before paid work | Ingestion (the sync, its embeddings and ingestion jobs) | `put-item` below, or the Budget watcher at 100 % of the monthly budget | `delete-item` below, by hand only | 429 `cost/spend-stop`, title "Paused: spending limit" |
| Content pause (SystemStateTable, `pk=content-pause`) | Every answer path | Ingestion; answers already delivered | `content-pause pause` ([next section](#content-pause-blocks-every-answer)) | `content-pause resume` with the 2 verified flags and a reference | 503 `content/paused`, title "Paused for a content fix" |
| Disable the sync schedules | New ImportSource runs (1 per source) at 03:00 and 12:00 UTC | A run already in progress; answering | `update-schedule --state DISABLED` below | The same command with `--state ENABLED` | Nothing at once; `index.stale: true` after 48 h |
| Stop a run | 1 running ImportSource or IndexSource run | Its Knowledge Base ingestion job | `stop-execution` below | Start a new run | As for the schedule |

The cost guard is the code that limits spending. On every question, it reads a DynamoDB item with `pk=spend-stop`.
DynamoDB is the AWS key-value database. The switch has 2 states, and the guard reads the item the same way on every question.

- **Off:** the item is absent, its `engaged` field is absent, or `engaged` is exactly `false`.
- **Engaged:** any other value, such as `true` or a string.

Where it lives: the read is `readSpendStop` in `src/implementations/dynamo/dynamo-cost-guard.ts`.

```bash
# SystemStateTable keeps the CDK id FreshnessTable (ADR-0024), so the lookup matches that id.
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

While the switch is engaged, `/query` returns **HTTP 429 `cost/spend-stop`**,
and the chat shows the title "Paused: spending limit". Two budgets watch the spending, and only the monthly one acts:

- The monthly budget (ACTUAL 100 % of `monthlyBudgetUsd`: default 84 USD, production 263 USD)
  engages the switch by itself, through the Budget watcher Lambda.
- The monthly budget also sends alerts to OpsAlerts at ACTUAL 50 %, ACTUAL 80 % and FORECASTED 100 %. These do not engage the switch.
- The daily budget (`dailyBudgetUsd`, default 20 USD) and the Cost Anomaly subscription only send an
  alert to OpsAlerts, the shared notification topic for the Owner.
- You must reset the switch by hand to resume.

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 200, "nodeSpacing": 30, "rankSpacing": 26}}}%%
flowchart TD
  S(["AWS spend"]) --> T["Is the project cost-allocation tag active?"]
  T -- no --> N["The budgets see 0 USD: nothing fires, the Budget watcher never runs"]
  T -- yes --> M["Monthly budget at 100 % ACTUAL?"]
  M -- yes --> BR["Budgets SNS topic, then the Budget watcher Lambda"]
  BR --> KS["Spend stop item engaged"]
  KS --> U["429 Paused: spending limit, until an Owner resets it"]
  T -- yes --> D["Daily budget or Cost Anomaly"]
  D --> E["Email to OpsAlerts only: nothing stops"]
  classDef broken stroke:#c53030,stroke-width:3px
  classDef paused stroke:#2b6cb0,stroke-width:3px
  class N broken
  class U paused
```

> **The Spend stop does not stop ingestion, and ingestion is the more expensive half.**

The cost guard checks the switch on each question, so the switch stops answering only. The sync workflow keeps running on its schedule,
and it keeps paying for embeddings and ingestion jobs. (An embedding is a list of numbers that stands for the meaning of a text.
An ingestion job reads the documents into the Knowledge Base.) The Content pause does not stop the sync either: it blocks every answer path,
and no sync code reads the `content-pause` item. As a result, in a runaway-cost incident the Spend stop alone leaves the larger spend running until the next
scheduled sync finishes.

**To stop ingestion.** There is no single switch, so we do these steps:

1. Disable the schedule of each source (the first part of the block below).
2. List the ImportSource and IndexSource runs that are in progress (`ImportSourceMachine`, `IndexSourceMachine`).
3. Stop each run with `stop-execution`. Disabling the schedule does not stop a run in flight.
4. List the child executions of a stopped ImportSource run (1 per project or space) and stop any that still run.
   Step Functions aborts the Map Run, and its running children, when the parent stops (AWS docs: Troubleshooting
   issues in Step Functions, https://docs.aws.amazon.com/step-functions/latest/dg/troubleshooting.html;
   live dev test: run `gitlab-l7-001003` stopped at 00:10:07, its Map Run was `ABORTED` about 8 s later with
   `running` 0 and `aborted` 1). So this step is a check.
5. Stop the Knowledge Base ingestion job of a stopped IndexSource run (`aws bedrock-agent stop-ingestion-job`).
6. **Re-enable the schedules when the cost cause is fixed.** The corpus does not update while a schedule
   is off. Run the same `update-schedule` command with `--state ENABLED`.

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

**Effects of a stop part-way.** A stop leaves some state behind. The source lock is the claim that one run holds on one source.

- The source lock stays in place until a later schedule recovers it (see "Concurrent-sync safety").
  - A stopped ImportSource run: the source is skipped until the lock's expiry plus 960 s, about 12 h 46 min after that run started.
  - A stopped IndexSource run: the next schedule recovers the source once its ingestion job is not active.
- The run advances no last complete sync. A last complete sync records when a source was last captured and fully indexed.
  The index turns stale after 48 hours, and every answer carries `index.stale: true`. Answering keeps working.
- A stopped IndexSource run leaves its Knowledge Base ingestion job running (step 5).
- If we do not re-enable the schedule, every user gets an ageing index. We then trade a cost incident for a freshness incident.

> **Engage the switch by hand. Do not wait for the automatic path.**

The command requires access to the correct table and a successful DynamoDB write. Read the item back
with the check above. If the write or read fails, stop and report the AWS error.

The automatic path does not work at first. The budget filters on a cost-allocation tag. Until someone **activates** the `project` tag in Billing,
that filter matches **no spend**. Then the alarm never fires, and the Budget watcher never runs.
Activation is not retroactive and takes up to 48 hours. We cannot activate the tag before the
first deploy, because the tag key appears only after a tagged resource exists.

Step 3 of the operational-readiness drill below proves that the automatic path is live. **Until that
drill has passed, assume the automatic Budget watcher does not exist, and stop spending with the command above.**

Where it lives: the tag is `user:project$rag-system`. The reasoning is in
[ADR-0018](adr/0018-scope-the-daily-budget-to-this-projects-cost-allocation-tag.md), and the activation step is
Step 14 of `docs/deploy-dev-from-a-laptop.md`.

## Content pause (blocks every answer)

The Content pause is separate from the Spend stop, and we use it to block every answer while an urgent removal is pending.
Within the freshness check, only the Content pause blocks answering. A missing, partial or old last complete sync does not block answering.
Instead, the answer carries `index: { updatedAt, stale, partial }`, and the user interface warns the reader.

- The pause does not retract answers that were already delivered.
- It does not promise to cancel a request that is already running.
- It is an Owner action, not an HTTP endpoint.

**"Verified" has a precise meaning.** How a source run ends decides its last complete sync:

```mermaid
stateDiagram-v2
  [*] --> RunEnds
  RunEnds --> Verified: job COMPLETE with 0 document failures, and a complete import
  RunEnds --> VerifiedPartial: a project or space unreadable, or a document excluded
  RunEnds --> NotMovedNoEmail: a listed file could not be read
  RunEnds --> NotMovedEmail: import failed, job failed, documents failed, start rejected, or lock kept
  VerifiedPartial: Verified, partial true
  NotMovedNoEmail: Not moved, no email
  NotMovedEmail: Not moved, 1 email
  NotMovedNoEmail --> Stale: after indexWarnAfterHours, default 48
  NotMovedEmail --> Stale: after indexWarnAfterHours, default 48
  Verified --> [*]
  VerifiedPartial --> [*]
  Stale --> [*]
```

- **Verified.** The branch records a last complete sync only when the ingestion job it started reached
  `COMPLETE` with zero document failures, and the importer reported a complete import. (The importer is
  the code that copies documents from the source into S3.)
- **A listed file could not be read.** The run indexes what it could read and leaves the last complete sync alone.
  It sends no email. The indexing job runs and releases the source lock with no freshness change.
  This repeats for at most 2 runs. In the 3rd failed run, the importer holds the file back, and the import then counts
  as complete, with `partial: true` (see "A document is held back" below).
  The source freshness alarm fires after about 22 hours. After `indexWarnAfterHours` (default 48), the index
  reports `stale: true`.
- **The run failed.** A failed import, a failed or partly failed job, a rejected start, or a kept lock moves nothing
  and sends 1 email. See [Sync failure emails](#sync-failure-emails).
- **A project or space cannot be listed at all.** Examples are a 404, a 403, or a revoked token for 1 project.
  The project or space is marked unreadable and keeps every document. The run completes, and the last complete sync advances with
  `partial: true`. When every project or space of the source is unreadable, the run instead fails with `ListingUnavailable` and the last complete sync does not advance. Its old text keeps answering with `stale: false`. Only
  `index.partial` and `StaleProjects-<source>` show the problem.
- **A document is held back.** A document is held back when it is not UTF-8 text, when its metadata file is over the size cap, or when it failed to read in 3 runs.
  The run completes, and the last complete sync advances with `partial: true`. Retrieval drops that document (see the table above).
  `partial` stays true until the document is fixed at the source, and `HeldBackDocuments-<source>` shows which source.
  - There is no size cap on a body.
  - Each import reads a document held back with the reason `unread-3-runs` again, so a fix
    at the source is picked up by the next run. A retry that fails again writes no new `RAG_INGEST_HELD_BACK` line.
  - The other held-back documents stay skipped until their version at the source changes. They are the ones that are not UTF-8 text, have a malformed metadata file, or have a metadata file over the size cap.
- **What a call reports.** The ingestion writes 1 `RAG_INGEST_SCOPE_DONE` line per call. It holds paths, ids and counts, never document text.
- **A call found the keys of a dead call.** The new call fetches the keys of the
  batch that was writing when an earlier call died, and writes them again. It
  deletes nothing and does not block indexing. There is no alarm and no action: the log line shows that a crash happened.

Where it lives: the indexing job and lock release are in `infra/constructs/index-source-construct.ts`. The line
`RAG_INGEST_SCOPE_DONE` has the fields `source`, `projectOrSpace`, the result (`status`, plus `partial`, `retryAfterSeconds` or `error`), `calls`, `http429`, `rateRemaining`, `stateBytes`, `written`, `removed`, `unread` and `heldBack`.
The recovery line is `RAG_INGEST_RECOVERED`, and it names the scope and the keys.

### Withdrawn content

Some withdrawn content leaves the index by itself and some needs the procedure below, and the table sorts the cases. Three terms help.
Cleanup by prefix removes a scope that left the
configured list: it deletes the documents under the scope's prefix and then its state file, under an owner mark. A removal marker deletes a document
from S3, and its vectors can remain until a successful Knowledge Base ingestion job. A metadata file is a small
JSON file next to each document that holds its metadata.

| Case | Removed by the next sync? | Signal | Action |
|---|---|---|---|
| **Deleted at the source:** a GitLab file deleted or renamed, or a Confluence page gone from every configured space | Yes: marked removed, even when that run is otherwise incomplete. Its vectors stay until a Knowledge Base ingestion job ends `COMPLETE`. | The email "RAG sync: index failed", when the Knowledge Base ingestion job fails | None. If the removal cannot wait, confirm that the ingestion job ended `COMPLETE`, or use the procedure below. |
| **Marked deprecated:** front matter `deprecated: true`, or the Confluence `deprecated` label, even when only the label changed | Yes: the sync rewrites the metadata file, and retrieval drops the document. The space listing reads the labelled pages, so a label-only change is fetched. | none | None |
| **A newer version is held back:** not UTF-8 text, a metadata file that is malformed or over the size cap, or a read that failed in 3 runs | Not cited: the old object stays, but its metadata file turns `deprecated: true`. | `GitLabImportHeldBackAlarm` (`HeldBackDocuments-<source>`) | Fix the document at the source. |
| **A project or space cannot be listed:** private, archived or unreadable to the token | **No:** it is marked unreadable and keeps its text, and answers look normal. | `GitLabImportStaleProjectAlarm` (`StaleProjects-<source>`), `index.partial` | The procedure below |
| **A removal marker deleted the S3 object** | **Not yet:** the vectors stay until a Knowledge Base ingestion job ends `COMPLETE`. | The job status | Confirm `COMPLETE`. The next scheduled run starts a new job even when the source has not changed. |

The cleanup Lambda writes 2 log lines and stops on 1 error, and each one has a fixed meaning:

- `<source> cleanup deferred scope <scope>`: another call holds the live owner mark of the scope. Cleanup skips it and the run ends with
  `CleanupDeferred` (see [Sync failure emails](#sync-failure-emails)). The next scheduled import cleans it.
- `<source> cleanup ignores state key <key>`: a file under `ingestion-state/<source>/` has a name that no scope writes. Cleanup does not
  touch it. Delete it by hand.
- A removed scope whose state file is corrupt stops the cleanup with `StateCorruptError`. Reset that scope ("Reset 1 scope").

**Urgent removal of a project, space or file:**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 200, "nodeSpacing": 30, "rankSpacing": 26}}}%%
flowchart TD
  P["1. Set the pause"] --> C{"Removing the final project or space of this source?"}
  C -- yes --> H["Keep the pause set and report the unsupported step"]
  C -- no --> A["2. Remove the project or space from the allowlist and deploy. For 1 file, delete it at the source"]
  A --> D["3. Delete its S3 objects and metadata files"]
  D --> S["4. Start ImportSource for that source"]
  S --> J["Knowledge Base ingestion job ended COMPLETE?"]
  J -- "no: FAILED or STOPPED" --> W["IndexSource Notify: index failed. The next ImportSource run starts a new job"]
  W --> J
  J -- yes --> V["5. Check S3. Retrieval verification while paused has no documented procedure"]
  V --> H
```

1. Set the pause with the command below. Latch it first, before you investigate or remove documents.
2. Check which removal applies before changing the configuration:
   - **1 file:** delete it at the source and keep its project or space configured. No configuration deploy is needed.
   - **A project or space, with another of the same source remaining:** remove it from `gitlabProjects` or `confluenceSpaces` and deploy.
   - **The final project or space of a source:** stop and report to the Developer. Keep the Content pause set and do not deploy this removal. The deploy removes that source's workflow branch, so the later ImportSource step cannot run for it. Production also rejects an empty source list with a real base URL, and it rejects a configuration with no sources even when both base URLs are placeholders. This procedure does not support that case.

   For a supported project or space removal, deploy as follows.
   In development, change `gitlabProjects` (or `confluenceSpaces`) in your `$CTX` array and run `./scripts/deploy-dev.sh --deploy $CTX`.
   Each deploy replaces the whole configuration: the script adds only `env`, `modelArn`, the alert email from `OPS_ALERT_EMAIL` and the non-answer check model, so a command without the rest of `$CTX` drops the other source, `anomalyMonitorArn` and the other settings.
   In production, use the reviewed GitLab CI path:

   1. Remove the project or space in `deployment/production.json` on a new branch and push it.
   2. Open a merge request. The Owner reviews it and merges it to the protected branch.
   3. On the protected-branch pipeline, run `deployment:review`, read the diff, and get the Owner's written yes.
   4. In the review diff, check that only the intended changes appear: the importer's bundled list and the sync machines change. The source must retain its workflow branch. If the diff removes that branch or either sync machine, stop.
   5. Run `deployment:production`.
3. If the removal cannot wait, delete the objects under the corpus bucket. GitLab keys look like
   `gitlab/<group>/<project>/<path>`. Confluence keys look like `confluence/<SPACE>/...`. Each document body
   has a `<key>.metadata.json` metadata file. Delete both.

   ```bash
   CORPUS_BUCKET=$(aws cloudformation describe-stack-resources --stack-name RagIngestionStack \
     --query "StackResources[?ResourceType=='AWS::S3::Bucket' && contains(LogicalResourceId,'CorpusBucket')].PhysicalResourceId" --output text)
   aws s3 ls "s3://$CORPUS_BUCKET/gitlab/<group>/<project>/" --recursive   # check the list first
   aws s3 rm "s3://$CORPUS_BUCKET/gitlab/<group>/<project>/" --recursive
   ```

4. Start ImportSource for that source (see "Start a sync by hand" below); the schedules can be off. Check these things:
    - The importer marked removed the keys. The system never writes a marked removed key again.
    - The Knowledge Base ingestion job of that run ended `COMPLETE`, not `FAILED` or `STOPPED`. A deleted S3
      object keeps its vectors (the stored lists of numbers that the search uses) until an ingestion job
      succeeds. A missing S3 object alone does not prove that the vectors are gone.
    - A job that ends `FAILED` or `STOPPED` ends IndexSource in `Notify` (email "RAG sync: index failed").
      The next ImportSource run (scheduled at 03:00 or 12:00 UTC, or started by hand) starts a new job even when
      the source has not changed. That job removes the vectors.
5. Check S3 and record the proof. Retrieval verification remains unresolved: this repository documents no procedure for checking the hybrid search while the Content pause is set. A request to `/query` returns 503 `content/paused` before retrieval. That response proves the pause works, not that withdrawn passages are absent. Keep the pause set and report the missing verification procedure to the Developer.
6. Do not resume until a supported retrieval verification procedure is documented and the Owner has verified removal. The `resume` command below records the 2 verification flags (`--s3-verified`, `--semantic-verified`) and a reference; it does not perform either check. Do not clear the pause to make a verification question possible.

Where these limits live: `assertDeployableProductionConfig` in `infra/deployment-config.ts`, the configured branches in `infra/ingestion-stack.ts`, `SelectSource` in `infra/constructs/import-source-construct.ts`, and `Router.steps` in `src/modules/router/router.ts`.

```bash
SYSTEM_STATE_TABLE=$(aws cloudformation describe-stack-resources --stack-name RagIngestionStack \
  --query "StackResources[?ResourceType=='AWS::DynamoDB::Table' && contains(LogicalResourceId,'FreshnessTable')].PhysicalResourceId" --output text)

# Latch first, before investigating/removing sensitive documents.
pnpm run content-pause pause --table "$SYSTEM_STATE_TABLE" --by <your-name> --reason "<removal or incident reason>"

# Blocked until a supported retrieval verification procedure is documented and completed.
# Only after S3 and the hybrid search have EACH been checked and the proof is recorded.
# The reference identifies that verification.
pnpm run content-pause resume --table "$SYSTEM_STATE_TABLE" --by <your-name> \
  --s3-verified --semantic-verified \
  --verification-reference "<incident/verification reference>"
```

We have tested the current code only on a development machine, and we have not run it in the destination
account. Keep the pause set until a live drill in the destination account proves the removal for each source.

**Read the latch directly.** A latch is a saved on/off flag that stays set until someone clears it.
This check works from any machine, and we run it after any table replacement (see Rollback). Empty output
means the system is NOT paused:

```bash
# Sets SYSTEM_STATE_TABLE if it is empty, so this block runs on its own.
SYSTEM_STATE_TABLE="${SYSTEM_STATE_TABLE:-$(aws cloudformation describe-stack-resources --stack-name RagIngestionStack \
  --query "StackResources[?ResourceType=='AWS::DynamoDB::Table' && contains(LogicalResourceId,'FreshnessTable')].PhysicalResourceId" --output text)}"

aws dynamodb get-item --table-name "$SYSTEM_STATE_TABLE" \
  --key '{"pk":{"S":"content-pause"}}' --consistent-read --query 'Item.engaged.BOOL'
```

**Confirm that the pause took effect.** While the pause is set, `/query` returns **HTTP 503
`content/paused`** on every request. We check for that code. If we check for the wrong one during an
incident, we wrongly decide that a working control has failed. The table shows the code, title and text of each state that a user can see.

| What is on | HTTP | `kind` | UI title | Text the user reads |
|---|---|---|---|---|
| Content pause | 503 | `content/paused` | Paused for a content fix | Ask the docs is paused while a page is removed. Please try again later. |
| Spend stop | 429 | `cost/spend-stop` | Paused: spending limit | Ask the docs has reached its spending limit and is not answering right now. |
| Daily question cap reached | 429 | `cost/over-cap` | Daily limit reached | Ask the docs has reached its daily question limit. It resets tomorrow. |
| Shared-secret refusal (mode `secret-header`) | 403 | `request/forbidden` | Access refused | Ask the docs refused this request. If you use Backstage, sign in again. |
| Busy: a Backstage limit or the stage throttle (not an Owner control) | 429 (Backstage: 503 after a second gateway 500) | `request/rate-limited` | Ask the docs is busy | Ask the docs is busy. Try again in a few seconds. |
| An ageing last complete sync (not a control) | 200 | none | The answer, with `index.stale: true` | The answer |

The pause deliberately does not use the 429 code of the Daily question cap. A grounding Refusal reads "I couldn't find an answer to this in the docs." A judged non-answer shows the model's own reply, counted as refused.
The [failure modes error overview](system/failure-modes.md#error-overview) lists every error and title.

Where it lives: the titles are in `errorTitle` (`frontend/packages/backstage-plugin-rag/src/chat/types.ts`). The texts are in `messageForError` (`src/modules/serving/handler.ts`) and, for `request/forbidden`, in `ragErrorMessage` (`frontend/packages/backstage-plugin-rag/src/chat/errors.ts`).
The refusal text is `REFUSAL_TEXT`, and the counting of a judged non-answer is decision D-294.

> **A second removal does NOT inherit the verification of the first one.**
> The `pause` command clears `resumedAt`, `resumedBy`, `resumeVerification`, `s3Verified`
> and `semanticVerified` from the item. Every time, re-check S3 and
> the hybrid search (the flag keeps its name, `--semantic-verified`), and supply a fresh `--verification-reference`.
> Retrieval verification while paused remains unresolved as described above; keep the pause set until that check is supported and complete.

### Withdrawn content that a sync does not remove

2 cases keep withdrawn text in the index while answers look normal. The table above marks them **No** and
**Not yet**.

- **A project or space becomes private, archived or unreadable to the token.** The importer marks it unreadable and keeps its
  documents, which every employee can read. An alarm names it, and a log line gives the reason.
  A reason with HTTP 401, 403 or 404 can be an access revocation. We ask the content owner the same day.
  If the project or space is not readable by all employees, follow the urgent removal procedure above. Keep the pause set and report the unsupported case if it is the final project or space of that source.
  For a supported removal, the next import's cleanup deletes its documents, metadata files and state file (cleanup by prefix), and the next ingestion job removes its vectors.
  When the text must go before that, we use the urgent page removal procedure first.
- **A removal marker deletes the S3 object, but the vectors stay** until a Knowledge Base ingestion job ends `COMPLETE`.

For both, we use the urgent page removal procedure above. The sync handles the excluded edit and the
label-only `deprecated` change by itself.

Where it lives: the alarm is `GitLabImportStaleProjectAlarm` (`StaleProjects-<source>`), and the log line is `RAG_INGEST_PROJECT_STALE`.
The list settings are `gitlabProjects` and `confluenceSpaces`.

The readability rule is ADR-0010. D-74 and D-265 record the decision to keep an unreadable scope.

## Cost cap
The system limits the number of questions for the whole organisation each day (UTC day: Coordinated Universal Time).

| Setting | Default | Dev | Production | Where you set it |
|---|---|---|---|---|
| `dailyCap` | 40 (`DEFAULT_DAILY_CAP`, `contracts/query-settings.ts`) | 40 (the default) | 125 (`deployment/production.json`) | Context `dailyCap` (ADR-0005, ADR-0007) |

- **Shared, not per user.** It is a hard ceiling that all users share, not a fair-use limit per person.
  One User can use all of it. We raise it only after we review the measured cost in tokens and the fairness.
- **Every question counts.** The cost guard adds 1 for each question it admits, before any paid work.
- **Over the cap:** the API returns HTTP 429 `cost/over-cap`, title "Daily limit reached", and `ObservabilityCapReachedAlarm`
  fires on the first request over the cap (see below).
- **Counter reset:** the counter resets itself each day, because the date is part of its key.

Where it lives: the counter is the item `pk=count#<YYYY-MM-DD>` in SystemStateTable, with a 2-day `ttl`. The value comes from `DEFAULT_DAILY_CAP` in `contracts/query-settings.ts` and, in production, from `deployment/production.json`. The decisions are ADR-0005 and ADR-0007.

## API protection secret (`secret-header` mode only)
By default the API runs in the mode `none`, which the owner accepted: it has no authentication, so anyone with the URL can
read the corpus. The setting `--context apiProtection=secret-header` protects the API instead.
In that mode, the query Lambda accepts only requests whose `x-rag-shared-secret` header equals the
`ProxySecret` secret in `RagRetrievalStack`, and all other requests get 403 `request/forbidden`.
The quick-check script, the live evaluation and the opt-in scheduled evaluation send no header, so they get
403 in this mode.

**Rotation.** Each Lambda execution environment reads the secret on the first request that needs it, and
keeps the first successful read (a failed read is not kept, so the next request tries again) until the environment is recycled. After `put-secret-value`, the warm environments
(the ones that are already running) still accept only the old value, and new environments accept only
the new value. Expect 403 errors until every warm environment has recycled and Backstage holds the
new value. (Backstage is the developer portal that shows the chat.) AWS states no exact maximum life for a
warm environment, but Lambda ends each one "every few hours", even under constant use (AWS docs: Understanding the Lambda execution environment lifecycle, https://docs.aws.amazon.com/lambda/latest/dg/lambda-runtime-environment.html). Right after `put-secret-value`, we set the new `rag.sharedSecret` in
Backstage and restart its backend. We plan a rotation as a short outage of the chat.

Session ids are signed with a key derived from this secret. Until a warm environment recycles,
it still accepts session ids signed under the old secret. After the rotation, a conversation that was open before
it starts a new session instead of continuing. The window has no fixed length: the secret has no cache
TTL, only the life of the environment.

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

The [failure modes page](system/failure-modes.md) holds the matching rows Q3.0, O7 and Q7.14. The decisions are ADR-0019 for mode `none` and ADR-0020 for mode `secret-header`. The quick-check script is `scripts/quick-check.mjs`.

```bash
SECRET_ARN=$(aws cloudformation describe-stack-resources --stack-name RagRetrievalStack \
  --query "StackResources[?ResourceType=='AWS::SecretsManager::Secret' && contains(LogicalResourceId,'ProxySecret')].PhysicalResourceId" --output text)
aws secretsmanager put-secret-value --secret-id "$SECRET_ARN" --secret-string file://<file with the bare value>
```

## Alarms & audit
- Operations alarms go to the shared **`OpsAlerts`** SNS topic, which lives in `RagIngestionStack`. SNS is the
  AWS Simple Notification Service, which sends the alert emails. The alarms cover API 5xx errors (server-side failures),
  Lambda errors and throttles, and Runs that timed out or were stopped. They also cover Lambda p95 latency (the time that
  95 % of requests stay under) and messages visible in a dead-letter queue (a queue that holds messages
  that could not be processed). A failed Run sends its own email instead of an alarm.
  Production configuration requires `opsAlertEmail`, and AWS still requires the recipient to confirm the email
  subscription. `./scripts/deploy-dev.sh --checks` shows a warning while the subscription is
  `PendingConfirmation`.
- The table lists all 32 alarms, 1 row per alarm. The Alarm column gives the logical id without its
  8-character suffix. The console name is `<stack>-<logical id>-<suffix>`, so we search the console for
  the id in the table. A `GitLabImport...` alarm belongs to the GitLab importer and a `ConfluenceImport...` alarm belongs to
  the Confluence importer. Most alarms fire on the first event (a count of 1 or
  more in 5 minutes), and the row says so when the trigger is different.
  A test, `tests/architecture/alarm-names.architecture.test.ts`, fails when an alarm has no row here. The decision behind the sync email is ADR-0022.

  | Alarm | Meaning | First action |
  |---|---|---|
  | `ObservabilityCapReachedAlarm` | The Daily question cap is spent: an audit record has `errorKind = cost/over-cap`. Every user gets 429 until 00:00 UTC. | Check `/rag/audit-retrieval` for the senders (`sourceIp`). Raise `dailyCap` only after a cost review (note 1). |
  | `ObservabilityPermanentRetrievalErrorsAlarm` | Every question fails with 502 `retrieval/permanent`, for example a Legacy or revoked model or a missing vector index. | Read `errorDetail` in the audit record. Fix `modelArn`, or redeploy both stacks so `VECTOR_INDEX_ARN` names the index. |
  | `ObservabilityGroundingUnavailableAlarm` | The grounding check itself fails: an audit record has `errorKind = grounding/backend-unavailable` (the guardrail is missing, the GROUNDING filter did not run, or `ApplyGuardrail` errors). Every answer path fails with 502 and no answer goes out unchecked. | Read `errorDetail` in the audit record. Check the query Lambda env `GUARDRAIL_ID` and `GUARDRAIL_VERSION`. Run `GetGuardrail` with that version: status `READY`, tier `STANDARD`, a `GROUNDING` filter with action `BLOCK`. The AWS CLI 2.36 omits the tier field: use the SDK or the console. Then read the log group of the `GroundingGuardrail` custom resource (`QueryApiGroundingGuardrailLogs*`) and the last CloudFormation events of `RagRetrievalStack`. |
  | `ObservabilityAuditDeliveryFailedAlarm` | The query Lambda could not write an audit record (`audit-delivery-failed`). An answered question then got the audit error instead of the answer. | Read the log line in the query Lambda's log group. Check that `/rag/audit-retrieval` exists. Many lines in a row: treat it as an outage. |
  | `ObservabilityRefusalRateAlarm` | 50 % or more of the questions in 1 hour were refused (at least 5 questions). | Check the source freshness alarms and the last sync. Read `steps` in the refused audit records (note 2). After a deploy, see "Rollback". |
  | `ObservabilityBedrockThrottlesAlarm` | Bedrock refused 5 or more model calls in 5 minutes for a rate limit. It counts every model in the Region, including the other project's. | Check `QueryApiApi5xxAlarm`. If users are affected, compare the load with the Bedrock quotas in Service Quotas. |
  | `QueryApiApi5xxAlarm` | The API returned 5 or more server errors (5xx) in 5 minutes. Users see failed answers. | Read the audit records with `status` 500 to 504 and their `errorKind` (note 3). After a deploy, see "Rollback". |
  | `QueryApiQueryFnErrorsAlarm` | The query Lambda failed 5 or more times in 5 minutes: a crash, a timeout, or a start-up configuration error. | Read the query Lambda's log. A start-up error names the missing setting: fix it and redeploy `RagRetrievalStack`. Otherwise see "Rollback". |
  | `QueryApiQueryFnThrottlesAlarm` | All 20 reserved query Lambda instances were busy. API Gateway returns HTTP 500, so `QueryApiApi5xxAlarm` usually fires too (note 4). | Check `/rag/audit-retrieval` for the senders (`sourceIp`). Real demand: report it, because more concurrency is a code change. |
  | `QueryApiQueryFnDurationAlarm` | The slowest 5 % of questions took 20 s or more over 5 minutes (80 % of the 25 s timeout). Timeouts come next. | Check `ObservabilityBedrockThrottlesAlarm`. Open an X-Ray trace of a slow request to see which call was slow. |
  | `CostControlSpendStopSetAlarm` | The Budget watcher set the Spend stop at 100 % of the monthly budget. Every question gets 429 `cost/spend-stop`. | Confirm the spend in the Billing console. Reset only after a cost review: see "Spend stop" above. |
  | `CostControlBudgetWatcherErrorsAlarm` | The Budget watcher Lambda failed. A budget breach may then not engage the Spend stop. | Read the Budget watcher's log. During a breach, engage the Spend stop by hand. Report the error to the Developer. |
  | `CostControlBudgetWatcherUnrecognisedAlarm` | The Budget watcher could not identify a message as a Budgets notification (`RAG_BUDGET_WATCHER_UNRECOGNISED`). The Spend stop did **not** engage. | Read the log line. If it was a real breach, engage the Spend stop by hand. Report the new message shape to the Developer. |
  | `FeedbackNotifyDlqAlarm` | A thumbs-down email failed 3 times or was over 1 hour old, so the email is lost. Users are not affected. The report stays in `FeedbackTable`. | Read the message in `FeedbackNotifyDlq` and the Pipe error log (note 5). See "Feedback emails" below. |
  | `GitLabImportErrorsAlarm` | The GitLab importer Lambda failed: `LockLost`, `StateCorruptError`, `ScopeOwned`, `CorpusWriteRefused`, a start-up error, or a timeout. The import fails (note 6). | Read the importer log and the "import failed" email. Follow the `error` row in [Sync failure emails](#sync-failure-emails). |
  | `ConfluenceImportErrorsAlarm` | The Confluence importer Lambda failed. Causes as for GitLab (note 6). | As for `GitLabImportErrorsAlarm`. |
  | `GitLabImportDurationAlarm` | A GitLab importer call ran 840 s or more of its 900 s timeout: it ran past its stop point (note 7). | Act only if `GitLabImportErrorsAlarm` fires with it (a timeout). Then report the `RAG_INGEST_SCOPE_DONE` and `REPORT Duration` lines to the Developer. |
  | `ConfluenceImportDurationAlarm` | A Confluence importer call ran 840 s or more of its 900 s timeout: it ran past its stop point (note 7). | As for `GitLabImportDurationAlarm`. |
  | `GitLabImportStaleProjectAlarm` | A GitLab project could not be listed; it keeps its documents. When every project failed, often a rejected token (HTTP 401), the import failed too (note 8). | Read `RAG_INGEST_PROJECT_STALE` in the importer log: it names the project and the reason. For 401, replace the token: `DEPLOYER.md` section 4, step 9. |
  | `ConfluenceImportStaleProjectAlarm` | A Confluence space could not be listed; it keeps its documents. When every space failed, often a rejected token (HTTP 401), the import failed too (note 8). | As for `GitLabImportStaleProjectAlarm`. |
  | `GitLabImportHeldBackAlarm` | A GitLab document was held back: not UTF-8, a metadata file malformed or over the cap, or unread in 3 runs. Retrieval drops it. Metric: `HeldBackDocuments-gitlab`. | Read `RAG_INGEST_HELD_BACK` in the importer log; fix the document at the source. |
  | `ConfluenceImportHeldBackAlarm` | A Confluence document was held back, as for GitLab. Metric: `HeldBackDocuments-confluence`. | As for `GitLabImportHeldBackAlarm`. |
  | `S3VectorsKbKbIngestionFailureAlarm` | An ingestion job could not index 1 or more documents (`number_of_resources_failed` above 0). The job can still end `COMPLETE`. | Run `aws bedrock-agent get-ingestion-job` and read the failure reasons. Fix the document at the source, then start ImportSource. |
  | `ImportSourceTimedOutExecutionsAlarm` | An ImportSource run hit its 12-hour timeout. No email went out. Its source lock stays until its expiry plus 960 s (note 9). | Read the last child executions in the run history. Do not redrive: redrive is denied (`SyncNoRedrive`). |
  | `ImportSourceAbortedExecutionsAlarm` | Someone stopped an ImportSource run. Its source lock and the old last complete sync stay (note 9). | Confirm the stop was intended. Stop any child execution that still runs ("To stop ingestion", step 4). |
  | `ImportSourceScheduleDlqAlarm` | EventBridge Scheduler could not start ImportSource for a source. The event is in the dead-letter queue `ScheduleDlq`. | Read the message in the queue; it holds the error, usually a permission or deploy problem. Fix it, then start ImportSource by hand. |
  | `IndexSourceTimedOutExecutionsAlarm` | An IndexSource run hit its 24-hour timeout. Its ingestion job may still run; its source lock stays until the next schedule reads Bedrock. | Read "Concurrent-sync safety" below. Do not redrive (denied). |
  | `IndexSourceAbortedExecutionsAlarm` | Someone stopped an IndexSource run. Its source lock and the old last complete sync stay; its ingestion job may still run. | Stop the ingestion job, or leave it: the next schedule skips while a job of that source is active. |
  | `IndexSourceDlqAlarm` | An index request reached `IndexSourceDlq`: the consumer could not start IndexSource in 5 tries. The import still holds the source lock. | Read the message and the consumer log. Fix the cause, then follow "Replay an index request" below. |
  | `IndexSourceQueueAgeAlarm` | An index request has waited over 1 hour in `IndexSourceRequests`: the consumer is not running. The import lock expires 45,000 s after the import started. | Read the consumer log and its event source mapping; fix it. The waiting requests then run. |
  | `IndexSourceSourceFreshnessAlarmgitlab` | No verified last complete sync for GitLab in about 22 hours. It also fires on a fresh stack before the first sync. | Check the last ImportSource and IndexSource runs in the Step Functions console and any sync email. Repeated `Skipped`: see "Concurrent-sync safety". |
  | `IndexSourceSourceFreshnessAlarmconfluence` | No verified last complete sync for Confluence in about 22 hours. It also fires on a fresh stack before the first sync. | As for `IndexSourceSourceFreshnessAlarmgitlab`. |

  Notes on the alarm table:

    1. `ObservabilityCapReachedAlarm`: anonymous traffic in mode `none` points to mode `secret-header` (ADR-0020).
    2. `ObservabilityRefusalRateAlarm`: a stale or broken index, a changed prompt or a changed guardrail can cause it.
       `steps` holds the refusal reason (`guardrail-intervened/input`, `no-evidence`, `non-answer-check`, `grounding:*`;
       `handler.ts` `toAuditRecord`). `retrievedSources` holds only the retrieved keys, scores and a `cited` flag.
    3. `QueryApiApi5xxAlarm`: no audit record means the Lambda did not run or did not finish start-up. A Lambda throttle
       (500) or a cold-start failure (502) writes none. Then read the query Lambda's log and check `QueryApiQueryFnThrottlesAlarm`.
    4. `QueryApiQueryFnThrottlesAlarm`: the stage burst does not stop a sudden parallel burst. The Backstage backend retries
       that 500 once, then returns 503. One heavy sender in mode `none` points to mode `secret-header` (ADR-0020).
    5. `FeedbackNotifyDlqAlarm`: read the message in `FeedbackNotifyDlq`. It holds the stream position, not the reason.
       The reason is in the Pipe error log group (level `ERROR`). A permission error points to the Pipe role or the
       `OpsAlerts` topic policy. Missed reports stay in `FeedbackTable` for 30 days: look for items with
       `verdict = down` by `timestamp`.
    6. `GitLabImportErrorsAlarm`: a Lambda error makes the child execution `unsafe`. ImportSource then marks the lock
       draining, waits 960 s, releases it, emails "RAG sync: import failed" and ends in `ImportFailed`. Each project or
       space keeps its own state file, and the next schedule resumes. A rejected token (HTTP 401) does **not** fire this
       alarm: the listing fails without a Lambda error (note 8).
    7. `GitLabImportDurationAlarm`: an importer call stops when 120 s of its 900 s are left (`TIME_MARGIN_MS`), so a
       call with more work runs about 780 s. The alarm fires at 840 s, so it fires only when 1 step overran the margin
       (D-266; read from the code, not yet seen live). Real danger: 1 step of 25 documents that takes longer
       than 120 s, so the call times out. The fix is a code change (`BATCH_SIZE` or the time margin), not a setting.
    8. `GitLabImportStaleProjectAlarm`: 1 project or space unreadable gives a partial import, and answers carry
       `index.partial: true`. Every project or space unreadable gives the email "RAG sync: import failed" with
       `ListingUnavailable`; the lock is released at once. If the project was withdrawn on purpose, follow "Withdrawn content" above.
    9. `ImportSourceTimedOutExecutionsAlarm`, `ImportSourceAbortedExecutionsAlarm`: the next schedule recovers the lock only
       after the expiry (45,000 s from the run's start) plus the 960 s drain: about 12 h 46 min after that run started.
       Each project or space resumes from its state file.

- **Expect `SourceFreshnessAlarm-<source>` to fire on a fresh stack. This is not a fault.**

  ```mermaid
  %%{init: {"flowchart": {"wrappingWidth": 200, "nodeSpacing": 30, "rankSpacing": 26}}}%%
  flowchart TD
    A(["Last good sync recorded the Last complete sync"]) --> B["About 22 h later: the source freshness alarm goes to ALARM"]
    F(["Fresh stack: no last complete sync yet"]) --> B
    B --> C["48 h: every answer carries index.stale true"]
    C --> D(["First completed sync: the alarm clears and sends an OK email"])
  ```

    - The alarm watches for silence, so it treats missing data as a breach. Before the first successful
      sync, there is no last complete sync to see.
    - The code derives the window of about 22 hours from the longest gap between
      scheduled runs (15 h), a healthy run (4 h) and a margin. Nobody wrote the number down by hand.
    - Answers start carrying `index.stale: true` at 48 hours, so an alarm at about 22 hours gives roughly 26 hours of warning. The delay is deliberate.
    - The alarm also has an OK action, so the recovery email arrives in the same channel.
    - If we investigate this alarm before any sync has completed, we investigate an alarm that works correctly.

    Where it lives: the settings are `treatMissingData: BREACHING` (`infra/constructs/index-source-construct.ts`), `FRESHNESS_ALARM_WINDOW_HOURS` and `HEALTHY_RUN_HOURS` (`infra/constructs/sync-timing.ts`) and `indexWarnAfterHours` (`contracts/query-settings.ts`). The helper that sets the OK action is `opsAlarm`.
- The system writes an audit record for every `/query` request, including requests rejected at the
  API entry. The records go to the CloudWatch log group **`/rag/audit-retrieval`** and stay there for
  **30 days** (`RetentionDays.ONE_MONTH`). To link a user report to its record, we search by `traceId`.

  **The kinds of request behave differently when the audit write fails, and this matters when a record is missing.**

  | Request | If the audit write fails, the user gets | A missing record means |
  |---|---|---|
  | Answered | The audit error (502 `audit/backend-unavailable`) instead of the answer: the request is **refused** (`handler.ts`, ADR-0019) | A real defect: every delivered answer has a record |
  | Rejected at the API entry: a disallowed origin, a wrong content type, a malformed body | The rejection as usual: **best effort** (`AUDIT_FAILURE_POLICY` of the serving module) | Nothing: the request may still have arrived |
  | Refused by API Gateway: throttle, Lambda throttle, cold-start failure, or a future protection layer | No Lambda ran, so no record is written | Normal. Read the API Gateway execution logs. |
  | Refused by the Backstage backend plugin: 429 with `Retry-After: 5` | The API never saw it | Normal. Search the Backstage backend log for `rag request limited` (hashed user only). |

    - The API entry ignores an audit failure on purpose, so that a flood of malformed requests cannot turn an
      audit-store problem into a 500 outage.
    - The stage throttle is 3 requests per second, burst 10.
    - The Backstage limits are 1 question in flight per user, 10 per minute per user (burst 5), and 18 in flight in total.
    - The [failure modes error overview](system/failure-modes.md#error-overview) shows what each failure returns.

  **Feedback emails.** A new thumbs-down sends 1 email to `OpsAlerts`, the alarm inbox.
  The email subject is always "AWS Notification Message". A mail rule can match `"report": "thumbs-down"` in the body. The decision is D-270.


  <div role="region" aria-label="A thumbs-down flows to the alarm inbox. Scroll horizontally to read the diagram." tabindex="0" style="overflow-x: auto;">
    <a href="assets/slides/feedback-flow.png"><img src="assets/slides/feedback-flow.png" alt="A thumbs-down flows to the alarm inbox" style="width: 1200px; max-width: none;"></a>
  </div>

  Scroll horizontally or open the image to read the diagram.

  [View the steps](assets/slides/feedback-flow.gif)




    - The stream of `FeedbackTable` feeds the EventBridge Pipe `FeedbackNotify`. Only items with
      `verdict = down` pass the filter, and the Pipe publishes 1 message per report to `OpsAlerts`.
      In a dev test, the email arrived in about 1 minute.
    - The body is JSON: `{"report": "thumbs-down", "traceId", "timestamp", "category", "comment"}`.
      A missing `category` or `comment` is `""`. The email never shows an IP address or the question.
      Feedback stores no IP address.
    - A repeated thumbs-down on the same answer sends another email. There is no daily cap.
    - To read the full report, open `FeedbackTable` in the console and get the item `pk = <traceId>`.
      To read the question, search `/rag/audit-retrieval` for the `traceId` (see the next point).
    - A record that fails 3 tries, or is older than 1 hour, goes to the queue `FeedbackNotifyDlq`, which keeps it for 14 days.
      The report itself stays in `FeedbackTable`, and the alarm `FeedbackNotifyDlqAlarm` fires on 1 message.
    - The Pipe writes errors to its own log group at level `ERROR`, without the record, so no comment text goes into logs.
    - To stop the emails, run `aws pipes stop-pipe --name <pipe name>`. To start them again, run
      `aws pipes start-pipe --name <pipe name>`. The name is in the CloudFormation resources of `RagRetrievalStack`
      (`FeedbackNotify`).

  **Diagnosing a 👎 report.** A 👎 report is negative feedback from a user. The audit record carries
  `sourceIp`, `queryText`, `outcome`, `status`, `traceId` and `errorDetail`. (`errorDetail`
  holds the AWS message or the pause reason, which the response deliberately withholds.) For an
  answer, the record also carries `citedUris` and `contextUsagePercent`. `citedUris` are page URLs
  (the S3 URI only when a page has no `url`); match a cited page to the retrieved sources by
  `retrievedSources[].key`, not by comparing strings with `citedUris`. These 2 fields let you
  tell the 2 failure modes apart:

  | what you see | what it means |
  |---|---|
  | `citedUris` are the **wrong documents** | retrieval, not generation. Check the corpus, the embedding, the deprecation filter |
  | `citedUris` are the **right documents** | generation. The model had the evidence and misread it |
  | `contextUsagePercent` very low | the answer leant on a fraction of what was retrieved - often a breadth or ranking problem |
  | `citedUris` empty on an answer | it answered without citing anything; check `AnswerPolicy` and the refusal path |

  **A refusal with the block text.** A user who sees the title "Outside what I can answer" above the text
  "I can't help with this request." met a guardrail block, not a missing answer. The audit record has `outcome: refused` and a step `guardrail-intervened/input`, which means the question was
  blocked as a prompt attack or as harmful content. A fair question that was blocked is a false positive. Read the
  `queryText`, then change the filter strength. A deploy cuts a new guardrail version. No alarm fires for
  one block, but `ObservabilityRefusalRateAlarm` fires when many questions are refused.

  Where it lives: the strengths are `INPUT_CONTENT_FILTERS` and `PROMPT_ATTACK_STRENGTH` in `infra/constructs/query-guardrails.ts`.

  The record deliberately does **not** hold text snippets. The URI identifies the document. Copying
  document text into a second store would give that text a second retention policy.

  **A follow-up question.** A turn that ran in a conversation session also
  carries `sessionHash`, `sessionRestarted` and `sessionOwnerMismatch`. The session is an item in
  `ConversationTable`. `sessionHash` is
  the SHA-256 of the session id; the record never holds the id. To find every turn of 1 conversation:

    1. Take the `sessionId` that the user's browser received.
    2. In mode `secret-header`, keep only the part before the `~`.
    3. Hash it: `printf '%s' '<session id>' | shasum -a 256`.
    4. Search `/rag/audit-retrieval` for that hash.

    - `sessionRestarted: true` means the turn did not continue the earlier conversation (an expired id, or
      a session id that does not belong to the User).
    - `sessionOwnerMismatch: true` means the session id was signed for another user or under an old shared secret.
      The reader sees no message (failure mode Q7.14).
    - `sessionSaveFailed: true` means the answer was served, but the turn was not saved. The next follow-up
      lacks it (Converse path, failure mode Q7.17).

  **The retriever.** `hybridFallback: true` on a Converse-path record means the full-text field was not ready, so the search ran vector-only (failure
  mode Q7.15). Many records with it after a deploy mean the field is still building.

## Weekly report: questions the corpus cannot answer
The weekly report lists selected unanswered questions for investigation: questions the system refused with a `no-evidence` or `non-answer-check` step. It leaves out refusals that also carry a `guardrail-intervened` step. The RAG service owner (a role, not a person) runs it by hand every Monday in the CloudWatch console.

1. Open CloudWatch, Logs Insights, "Queries", and choose "RAG unanswered questions (run for 7 days)".
2. Set the time range to the last 7 days. A saved query keeps no time range, so you must set it.
3. Run it. It selects the log group `/rag/audit-retrieval` itself.

How to read it:
- Each row is 1 question (lower case, trimmed). `asks` is how many times people asked it. `lastAsked` is the latest time.
- The rows are refused questions with a `no-evidence` step (no cited passage) or a `non-answer-check` step
  (the model judged the passages insufficient). The step can follow session or rewrite steps. Refusals with a
  `guardrail-intervened/*` step are not in the list.
- A high `asks` count means a real gap. A question that holds 2 or more asks in 1 sentence is a multi-part question.
  Refused multi-part questions are the proof the Owner needs to reopen the decision that no answer path runs an agentic loop (D-142), so we note them for the Owner.

From a gap to a fix:
- The answer is missing from the docs: send the question to the Content owner of the project or space. The Content owner adds or fixes the page. The next sync indexes it.
- The page exists but the system still refuses: add an evaluation set case for the question and look at retrieval. The evaluation set is `eval/evaluation_set.json`.

Privacy: the result shows question text. Read it in the console only. Do not copy it into email, chat or a file.
The log group keeps records for 1 month. The report has no schedule, export or dashboard widget.

## Operational-readiness drill (destination account only)

The code sets up the controls below, but **this runbook is not proof that anyone has tested
them**. Before Users get access, the Owner records the date, the person who acted, the command output and
any failed step for each item. The drill does not promise any response time or out-of-hours cover.

1. Replace `opsAlertEmail` in `deployment/production.json` and deploy through the reviewed GitLab
   path. Then confirm that the SNS subscription is not `PendingConfirmation`. Trigger one
   harmless test alarm, and check that it arrives through the configured channel.
2. Check that every target CloudWatch audit and operations log group has `RetentionInDays=30`.
   Check that `FeedbackTable` has TTL (time to live: automatic expiry of old items) enabled on the
   `ttl` attribute. DynamoDB deletes expired items later, not at an exact time. So check that a
   short-lived test record becomes eligible for deletion. Do not claim that deletion happens at
   exactly 30 days.
3. Confirm that the `user:project$rag-system` filter appears on both deployed budgets (monthly and
   daily). Use Billing or Cost Explorer data to show that the spend of the target account is
   attributed to that tag.
4. Set the Content pause. Then run the documented recovery exercise on a disposable test source that
   is configured for import (a canary). First, save a snapshot of the sync state and the documents. Then test
   the restore and the re-index. Then verify S3 and the hybrid search before you
   resume. `RETAIN` is not a backup or a restore procedure.
5. Test the Budget watcher and the Content pause separately. Record what each one cannot do.
   Neither cancels work that the system has already accepted. Neither retracts an answer that was
   already delivered. Neither stops ingestion.

We keep access closed if we cannot show proof for any drill item. The production configuration
deliberately rejects the checked-in recipient `replace-me@example.invalid` before review or deploy.

## Concurrent-sync safety - read before any manual ingestion

Each source has 1 source lock. The lock is a record in SystemStateTable that names its owner,
either an import run or an index run. 1 hold lasts from the import to the
end of its indexing job.

Where it lives: the item is `lock#<source>`, the owner is `import#<run>` or `index#<run>`, and the code is `ingestion/aws/source-lock.ts`. The decisions are ADR-0022 and D-265.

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
- A failed import releases the record. When an importer call may still run, the import first marks the record `draining`
  and waits 960 s (16 minutes), so that no importer call of the run can still write.
- A usable import sends its index request and keeps the record, and IndexSource moves the same record to `index#<run>`.
  FinaliseResult removes it after the Knowledge Base job ends, and a commit removes it in the same transaction as the
  last complete sync. As a result, no import writes to a source while its job reads it.
- A takeover never passes through "Free", because the new run replaces the old owner with 1 conditional write (`acquireImport` in `source-lock.ts`).
- Expiry is fixed and never renewed. An import lock expires 45,000 s from the start of the execution (12 h plus 30 min for the queue), and an index lock expires 86,400 s from
  the IndexSource start. The execution timeout of an import is 43,200 s.
- A run that finds the record held **skips**. It ends in the state `Skipped`, writes nothing and sends no
  email. To see which run owns the record, read the `lock#<source>` item.
- **A skipped source is normal while another run owns it**, for example during a long first import. It is
  not a failure to retry, because that run finishes the work.

ImportSource starts twice a day for each source, at 03:00 and 12:00 UTC, when the
schedules are on. A manual run at any time is safe, because the ownership check decides. The setting names are `SYNC_SCHEDULE_HOURS_UTC` and `syncSchedulesEnabled`. This command shows what runs now:

```bash
for M in ImportSourceMachine IndexSourceMachine; do
  SM=$(aws stepfunctions list-state-machines \
    --query "stateMachines[?contains(name,'$M')].stateMachineArn" --output text)
  aws stepfunctions list-executions --state-machine-arn "$SM" --status-filter RUNNING
done
```

**Redrive is denied on both machines.** A redrive resets the machine timeout, which
breaks the fixed lock expiry. The deployer attaches a managed policy, `SyncNoRedrive`, to the Owner's roles (`DEPLOYER.md`), and it holds the deny.
The ImportSource Distributed Map role does not get `states:RedriveExecution` either ([D-287](decision-log.md#d-287)). Start a new run instead.

**Recovery is automatic.** A run that ended without its release (a timeout, an abort, a failed release, a failed
`MarkDraining`) leaves its record. The next schedule inspects it once, and we do not delete it:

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
- An ended index run does not need its 24-hour expiry to pass. The check reads the job that the record names (`GetIngestionJob` on `indexJobId`),
  and a record without it lists the active jobs. A failed Bedrock read skips, and the next schedule tries again.
- An ended import run needs its expiry plus 960 s, which is about 12 h 46 min after that run started. With the schedules at
  03:00 and 12:00 UTC, the sync usually resumes with the 03:00 UTC run of the next day.
- `ExecutionDoesNotExist` counts as an ended owner only after the record's `lockExpiresAt`, because a just-started run can read so.
- **Accepted risk (owner):** Bedrock can show an earlier job only after a takeover. That job can overlap later import
  writes. No step repeats an uncertain start.
- Never release a record by hand while its job runs. If an Owner must, use a conditional delete that matches the
  observed `lockOwner`, after the owning execution ended and its job ended or was definitively refused.

```bash
# Sets SYSTEM_STATE_TABLE if it is empty, so this block runs on its own.
SYSTEM_STATE_TABLE="${SYSTEM_STATE_TABLE:-$(aws cloudformation describe-stack-resources --stack-name RagIngestionStack \
  --query "StackResources[?ResourceType=='AWS::DynamoDB::Table' && contains(LogicalResourceId,'FreshnessTable')].PhysicalResourceId" --output text)}"

aws dynamodb get-item --table-name "$SYSTEM_STATE_TABLE" \
  --key '{"pk":{"S":"lock#gitlab"}}' --consistent-read
```

**Limit: a very large cleanup.** The cleanup of removed projects or spaces has no call cap. A very large cleanup can
reach the Step Functions 25,000-event history limit. The run then fails, sends no index request and does not release.
Saved progress survives, and the next schedule resumes it after the lock expiry and the drain.
This run sends no email. The owner accepted that risk ([D-287](decision-log.md#d-287)), and "Accepted risk: a failed sync with no email" below describes it.

The next 2 commands do **different** things:

| Command | Imports from the source? | Takes the source lock? | Moves the last complete sync? | Use it to |
|---|---|---|---|---|
| Start ImportSource | Yes | Yes | Yes: IndexSource records it | Refresh from the source |
| `start-ingestion-job` | No: it re-indexes what is **already in S3** and never runs the importers | No | No | Re-index the existing S3 content, for example after you regenerate metadata files |

A manual `start-ingestion-job` takes no lock, and `AcquireImport` checks Bedrock only for an `index#` holder (the safe-recovery check in `source-lock.ts`).
As a result, a scheduled import can write while the manual job reads. Before a manual job,
we disable the schedules and confirm that no `lock#<source>` item exists.

## Sync failure emails

A failed Run sends 1 email, and no alarm repeats it. The email holds the `source`, the `error` and the run, and the `error` field names the cause.
The other source is never affected. Unless a row says otherwise, the next scheduled run retries by itself.

- An import that fails ends in `ImportFailed`, with the subject "RAG sync: import failed" and the state `NotifyFailure`.
- An index run that fails ends in `IndexFailed`, with the subject "RAG sync: index failed" and the state `Notify`.

The decision behind the single email is ADR-0022.

**Accepted risk: a failed sync with no email.** The owner accepted this ([D-287](decision-log.md#d-287)).
In 2 rare cases a failed sync sends no email:

- The `NotifyFailure` SNS publish itself fails after its retries.
- A very large cleanup reaches the 25,000-event history limit (see "Limit: a very large cleanup").

The source freshness alarm still fires after about 22 hours (`FRESHNESS_ALARM_WINDOW_HOURS`). No failed-execution alarm
exists. The SNS and SQS steps have no `TimeoutSeconds` of their own.

**"RAG sync: import failed"**

| `error` | Meaning | Source lock | First action |
|---|---|---|---|
| `ListingUnavailable` | No project or space could be listed, most often a rejected token (HTTP 401). `GitLabImportStaleProjectAlarm` fires with it. | Released at once | Read `RAG_INGEST_PROJECT_STALE` in the importer log. For 401, replace the token (`DEPLOYER.md` section 4, step 9), then start ImportSource. |
| `StateCorruptError` | 1 state file does not parse, has an unknown shape, or names another scope. A child that hits it returns `unsafe`. Every run fails the same way until it is fixed. A removed scope with a corrupt state file also stops the cleanup with this error. | Released after the 960 s drain | Find the project or space in the importer log. Reset that scope ("Reset 1 scope" below), then start ImportSource. |
| `LockLost` | An importer call or the cleanup found another owner, an expired lock, or the `draining` mark. The child returns `unsafe`. | Released after the drain, if this run still owns it | Nothing when another run owns the source. Otherwise wait for the next schedule. |
| `ScopeOwned` | An importer call or the cleanup found a live owner mark of another call on the same project or space, or a state write was refused (another writer, or an answer that was lost). The child returns `unsafe`. | Released after the drain | Nothing: the owner mark expires before the next schedule, and the next call reads the state file as it is. |
| `CorpusWriteRefused` | A conditional write or delete of a document object was refused, and the importer could not adopt the stored bytes (they differ from the new bytes). The child returns `unsafe`. | Released after the drain | Find the key in the importer log. Check for a second writer on the corpus bucket (a manual upload, an older run). The next call reads the object again; reset the scope if it repeats. |
| `ImportRequestInvalid` | An importer call got a bad event: a source that is not this Lambda's, an owner that does not start with `import#`, or a project or space that is not in the bundled list. The child returns `unsafe`. | Released after the drain | Read the importer log. A list change needs a redeploy (D-121); a call from outside ImportSource is not expected. |
| `CleanupUnsafe` | Cleanup found a removed project or space whose name overlaps a configured one (one is a `/`-prefix of the other). | Released after the drain | Report it to the Developer with the cleanup Lambda log. The cleanup Lambda has no alarm. |
| `CleanupDeferred` | Cleanup finished, but it skipped at least 1 removed scope because another call holds a live owner mark on it. Removed content may still sit in the corpus, so no index request is sent. | Released after the drain | Nothing: the next scheduled import cleans the scope after the owner mark expires. |
| `InvalidImportResult` | A child or the cleanup returned a result of an unknown shape. | Released (after the drain when a child returned it) | Report it to the Developer with the execution history. |
| A timeout, such as `Sandbox.Timedout`, or another Lambda error | An importer call, the cleanup or the Map failed. `GitLabImportErrorsAlarm` fires for an importer error. | Released after the drain | Read the importer log; see alarm note 7. The next run resumes from the state files. |
| An error from `AcquireImport` | The ownership check failed before any import (acceptance Lambda `IndexSourceAcceptFn`). | Released at once, if it was taken | Read the acceptance Lambda log. |
| An SQS error | `SendIndexRequest` failed after 3 retries. If the message did arrive, an "index failed: `LockLost`" email follows. | Released at once | Check the queue and its permissions. |
| `error` ends with `(MarkDraining failed with <error name>: the source lock stays held until its expiry plus 960 s)`, after the original error | `MarkDraining` failed, so there is no wait and no release. | Kept until expiry plus 960 s, about 12 h 46 min after the run started | Nothing at once: the sync resumes after that time. Do not delete the lock (note below). |

`DocumentReadFailed` is not an email. A child returns it as a result when a listed document stayed unread (below 3 runs). The import is then incomplete, so the index request goes out with `importComplete: false` and the Last complete sync does not move. A document that fails in 3 runs is held back instead (`RAG_INGEST_HELD_BACK`, reason `unread-3-runs`).

**"RAG sync: index failed"**

| `error` | Meaning | Source lock | First action |
|---|---|---|---|
| `RequestRejected` | The index request does not have the 5 valid keys, or names an unknown source. Nothing was written. | Untouched | Fix the sender; replay with a valid request. |
| `LockLost` | Another owner holds the source, or the lock is free. A newer import, a 2nd run for the same import, or an import that released after a failed send. | Untouched | Nothing: the next import covers this content. |
| `startRejected` | Bedrock refused the start, and no job of this source is active. A throttling, conflict or quota refusal fails after 3 retries 300 s apart; a validation, access-denied or resource-not-found refusal fails at once. Any other start error is `uncertainStart` (below). | Released | Read the IndexSource execution history; fix the permission or data source, then start ImportSource. |
| `jobFailed` | The job ended `FAILED` or `STOPPED`. The last complete sync did not move. | Released | `aws bedrock-agent get-ingestion-job` for the failure reasons. |
| `documentsFailed` | The job ended `COMPLETE` with failed documents. The last complete sync did not move. | Released | `aws bedrock-agent get-ingestion-job` for the failure reasons; fix the document at the source. |
| `uncertainStart`, `unreadableStatus`, `activeJob` or `inspectionFailed` | The job outcome is unknown. | **Kept** for the next schedule | Nothing at once. The next schedule reads Bedrock once: an active job skips; no active job recovers the lock. |
| A DynamoDB error from `RecordIndexJob` | The job started, but its id was not written on the lock. | **Kept** | Nothing at once. The next schedule lists the active jobs of that source and recovers the lock when none runs. |
| A Lambda error from `FinaliseResult` | The final step failed after 3 retries. | **Kept** | Read the FinaliseResult Lambda log (`IndexSourceFinaliseFn`). The next schedule recovers the lock as above. |

**Reset 1 scope.** We reset a scope after a `StateCorruptError` or a repeated `CorpusWriteRefused`. A scope is 1 project or 1 space, and it has a state file and documents.
A reset deletes both, so the next run imports the scope from nothing and
the Knowledge Base embeds its documents again, which costs embeddings. The state file
is `ingestion-state/<source>/<URL-encoded scope>.json` (`ingestion/aws/state-store.ts`), and the documents sit under
`gitlab/<project>/` or `confluence/<space>/`.

1. Pause the sync: disable the 2 schedules (context `syncSchedulesEnabled` set to `false` and a deploy, or in the console). Do not use the Content pause: it blocks every answer.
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

**Do not delete a kept lock while an importer call may still run.** After a failed `MarkDraining`, the record has no
`draining` mark, so a late importer call can still pass its owner check until the expiry.

A successful commit whose freshness metric failed is not an email. The log has `RAG_SYNC_METRIC_FAILED` and the result has
`metricPublished: false`. The data is correct, but the freshness alarm can fire falsely once.

## Replay an index request

We use this after `IndexSourceDlqAlarm`. Redrive is denied, and a run name is never reused, so we start a new
run with the same request (the decision is ADR-0022):

```bash
# REQUEST: the DLQ message body.
REQUEST='<index request JSON>'
SM=$(aws stepfunctions list-state-machines \
  --query "stateMachines[?contains(name,'IndexSourceMachine')].stateMachineArn" --output text)
aws stepfunctions start-execution --state-machine-arn "$SM" \
  --name "replay-$(date -u +%Y%m%dT%H%M%SZ)" --input "{\"request\":$REQUEST}"
```

- A replay works only while the import that sent the request still owns the source lock, which is the DLQ case. An expired
  import that no run took over still hands over. Any other owner, or a free record, ends the replay with `LockLost`,
  because the request may be older than the S3 content. The check is `takeOver` in `source-lock.ts`.
- **Do not replay a failed IndexSource run.** Its acceptance moved the lock to `index#<old run>`, or the run freed it,
  so a replay always ends with `LockLost`. To retry a failed index run, start ImportSource for that source again
  ("Start a sync by hand"), which rewrites only changed content and sends a fresh request.
- After a DLQ replay, delete the message from `IndexSourceDlq`.

To start ImportSource by hand, we use a unique run name, and the input is the source name:

```bash
SM=$(aws stepfunctions list-state-machines \
  --query "stateMachines[?contains(name,'ImportSourceMachine')].stateMachineArn" --output text)
aws stepfunctions start-execution --state-machine-arn "$SM" \
  --name "manual-gitlab-$(date -u +%Y%m%dT%H%M%SZ)" --input '{"source":"gitlab"}'
```

- The run continues from the saved state files.
- It answers `Skipped` while another run, or a timed-out or stopped run, still holds the source lock. "Recovery is automatic" above says when a new run can take the lock over.

<a id="re-ingest-refresh-the-corpus"></a>
## Start a sync by hand

To import again **and** re-index, start ImportSource for each source. This is the normal way to bring the Corpus up to date.
ImportSource owns the source and imports; a usable import sends an index request, which starts
IndexSource for that source; IndexSource records the last complete sync:

```bash
# Derived here: this is a section an Owner jumps straight to.
SM=$(aws stepfunctions list-state-machines \
  --query "stateMachines[?contains(name,'ImportSourceMachine')].stateMachineArn" --output text)
for SOURCE in gitlab confluence; do
  aws stepfunctions start-execution --state-machine-arn "$SM" \
    --name "manual-$SOURCE-$(date -u +%Y%m%dT%H%M%SZ)" --input "{\"source\":\"$SOURCE\"}"
done
```

To re-index the existing S3 content only (for example after you regenerate metadata files), start the
ingestion job directly. This does **not** advance a last complete sync:

```bash
KB=<kb id>; DS=$(aws bedrock-agent list-data-sources --knowledge-base-id $KB \
  --query "dataSourceSummaries[?contains(name,'gitlab')].dataSourceId" --output text)
aws bedrock-agent start-ingestion-job --knowledge-base-id $KB --data-source-id $DS
# poll: aws bedrock-agent get-ingestion-job --knowledge-base-id $KB --data-source-id $DS --ingestion-job-id <id> --query 'ingestionJob.statistics'
```
- The metadata files of the development seed corpus are plain committed files that sit next to their pages, and no script generates them.
  If we change a page in the sample corpus, we edit its metadata file by hand and set `modified_at` to the Unix time in seconds of the page `date:` (00:00 UTC).
  A test checks that every committed metadata file fits the size limits, and `pnpm run check` runs it.
- In the job statistics, `numberOfMetadataDocumentsScanned` should equal
  the number of documents. A value of `0` means that the metadata files are missing, and then freshness and
  citations get worse.

Where it lives: the folder is `sample-corpus/`, the files are `sample-corpus/**/*.metadata.json`, and the test is `ingestion/tests/metadata-size-budget.test.ts`.

## Rollback

| Situation | Action | Time | Caveat |
|---|---|---|---|
| Bad `/query` behaviour | Redeploy `RagRetrievalStack` at the previous commit, or set `modelArn` (or another context value) back to its old value | The deployment time varies | Production uses reviewed GitLab CI; dev uses the laptop deploy guide. There is 1 engine and no engine switch to roll back to. |
| Corpus and ingestion state | Fix the source, then start a sync again. Do not redeploy the previous revision. | The next sync | There is no one-step rollback for the Corpus. `RETAIN` on a table is not a backup. |

**Roll back bad `/query` behaviour in dev.** Follow [Roll back a bad deploy](deploy-dev-from-a-laptop.md#roll-back-a-bad-deploy) in the laptop guide.

**Roll back bad `/query` behaviour in production.** The CI jobs deploy both stacks at the reviewed revision, so we
roll back with a revert commit:

1. Revert the bad commit on a new branch and push it:

   ```bash
   git switch -c revert-<bad-commit> main
   git revert <bad-commit>
   git push -u origin revert-<bad-commit>
   ```

2. Open a merge request. The Owner reviews it and merges it to the protected branch.
3. On the protected-branch pipeline, run `deployment:review`, read the diff, get the Owner's written yes, then run
   `deployment:production` ([`DEPLOYER.md`](deployer-guide.md), section 4, steps 4 to 7).
4. Ask 1 question that an indexed page answers ([`DEPLOYER.md`](deployer-guide.md), section 5, check 3).

- **API URL change.** No old endpoint exists to roll back to. When the API URL changes, we update `rag.apiBaseUrl` in the Backstage host config, as `frontend/packages/backstage-plugin-rag/README.md` describes.
- **Corpus and ingestion state.** The next sync brings the S3 objects and the sync state
  forward to the correct state. If we doubt the integrity of the corpus, we set the Content pause
  first (it blocks every answer, see above). Then we investigate, and answering stays closed until we resume it
  on purpose. We test the snapshot and rebuild procedure that we really plan to rely on.
- **How to recover each table.** Production uses point-in-time recovery (PITR: a
  continuous DynamoDB backup that restores a new table to an earlier moment) for `FeedbackTable`
  and SystemStateTable. `ConversationTable` does not need it:

  | Table | If you lost it |
  | --- | --- |
  | SystemStateTable (CDK id `FreshnessTable`) | PITR restores the Content pause, the Spend stop, last complete syncs and locks to a new table. A re-sync rebuilds only the last complete syncs. Daily counters carry a TTL and self-correct. **See the warning below.** |
  | `FeedbackTable` | PITR restores verdicts that still exist within its 35-day window. Raw verdicts carry a 30-day TTL by design, so nothing older exists to restore. |
  | `ConversationTable` | Open conversations restart. Each item expires 24 h after its last turn anyway. |

  For production, stop and report. Do not delete state files or stacks without an approved recovery plan.

- **WARNING - replacing SystemStateTable silently DISENGAGES both latched controls.** Each of the
  2 safety latches is a single row in that table. Both treat a missing row as "not engaged":

  | Latch | Row | Absent means |
  | --- | --- | --- |
  | Content pause | SystemStateTable, `pk='content-pause'` | answering allowed |
  | Spend stop | SystemStateTable, `pk='spend-stop'` | `/query` spend allowed |

  This default is correct. A fresh deploy has never written either row, and both latches
  block on a malformed row. It is also why a missing row after a REBUILD is
  dangerous, because nothing reports an error. The cause is usually a `cdk diff` that shows a
  **replacement**, not a manual delete. `RETAIN` keeps the old table and gives us a new empty one.
  A new sync writes only last complete syncs and restores neither latch.
  **Before any deploy that replaces this table, check whether each latch is engaged.
  After the deploy, engage it again and confirm that it reads back.**

## Known operational caveats
- **A metadata file that is too large is excluded before it reaches Bedrock.** The alarms
  `GitLabImportHeldBackAlarm` and `ConfluenceImportHeldBackAlarm` fire, and answers carry
  `index.partial: true`. The cause is usually a long **URL or title**. **Fix it at the source.** We shorten the
  title or path, or remove that document from the configured scope. The cap is 1 KB and 35 keys per vector, and the importer holds a document back at 921 bytes and 30 keys.
  The rule is in `AGENTS.md` under "Cannot change in place", and `ingestion/tests/metadata-size-budget.test.ts` tests the margin.
- **Dev reset.** Some settings of the Knowledge Base and the index can be set only once, and changing them means destroying and recreating the resources.
  Suppose we change the non-filterable keys of the S3 Vectors index
  (or anything else that forces the Knowledge Base to be replaced). The deploy then fails with
  `409 AlreadyExists` on the fixed Knowledge Base name. We delete the index with
  `aws s3vectors delete-index --vector-bucket-name <B> --index-name <I>`. We do not use `delete-vectors`,
  because it needs an explicit `--keys` list. Then we run `cdk destroy RagIngestionStack` and deploy
  fresh. This is safe in development. The list of settings is in `AGENTS.md` under "Cannot change in place".
- **Production recovery.** The dev procedure does not work as written, because the protections work
  correctly. `RagIngestionStack` deploys with `terminationProtection: true`, so `cdk destroy` is
  **refused** until we disable the protection. Every stateful resource also has
  `RemovalPolicy.RETAIN`, so a destroy or a replacement **orphans** these resources instead of
  deleting them. (An orphaned resource stays in AWS but belongs to no stack.) This includes
  the Knowledge Base, which is the one resource with a **fixed name** (`rag-s3v-kb`), and a retained
  Knowledge Base with that fixed name is exactly what causes `409 AlreadyExists`. So "deploy fresh"
  hits the same error that the procedure tries to avoid. The corpus bucket, the vector bucket and
  the index use names that CloudFormation generates, so they do not collide.
  Before this sequence, we identify the resources and their contents and confirm a tested backup and recovery plan.
  The Owner must authorize deletion. Stop if the contents or recovery plan are unknown.
  **Production sequence:**

    1. Pause answering (urgent page removal, above).
    2. Disable termination protection on the stack.
    3. Delete the vector index as above.
    4. Run `cdk destroy`.
    5. **Delete the orphaned Knowledge Base by hand** with
       `aws bedrock-agent delete-knowledge-base --knowledge-base-id <id>`. Also delete any other
       retained resource whose name the fresh deploy needs.
    6. Deploy.
    7. Run one full sync.
    8. Verify, then resume.

  The system keeps retained data *on purpose*. Deleting it is a deliberate act that needs its own
  proof, so we do not rush it. This procedure is a maintenance window **and** a manual cleanup.
- **A state file that does not parse stops the scope, and the failed child fails the import.** Each importer keeps 1 state
  file per project or space in the corpus bucket. A file in another shape, or one that names another scope, raises `StateCorruptError`. The import of the
  source then fails, every run, until that scope is reset, as [Sync failure emails](#sync-failure-emails) describes. To reset a whole
  source, we pause the sync, wait until it is drained, delete its state prefix and its corpus prefix, and then run 1 full sync, as for a first run.

  Where it lives: the state file is `ingestion-state/<source>/<URL-encoded scope>.json`, where the source is `gitlab` or `confluence`. The corpus prefix is `gitlab/` or `confluence/`.

## Known limits (not yet seen live)

- **A first GitLab sync of about 960 projects is slow.** ImportSource
  runs 1 child execution per project, and each child calls the importer until its project is done. Each project or space
  saves its own state file. The time depends on the import settings and we have not
  measured it. Each importer call paces at `requestsPerMinute / concurrency`, so a higher `concurrency` does not raise the
  source's request rate. A first import that hits the 12-hour ImportSource timeout resumes from the saved state files,
  after the lock expiry plus 960 s (about 12 h 46 min after it started).
  Confluence runs in its own execution, so it keeps syncing.
- **A follow-up can be refused when the question is vague.** In a dev test, "Who should I contact
  first in that process?" was refused by the non-answer check step (`NO_ANSWER`), although the runbook names the
  escalation path, while "What is its escalation path?" answered in context. Before production, we ask a
  question, then a follow-up with the first answer's `sessionId` in the header `x-rag-session-id`. The test passes when the
  second answer is in context and has at least 1 citation.
- **The query role still grants `bedrock:InvokeModelWithResponseStream`, although nothing streams.** We remove the grant, deploy dev and ask 1 grounded question.
- **Concurrent follow-ups can lose a turn after a second write conflict.** The store retries the first
  conflict once.

Where it lives: the import settings are `sourceImport.gitlab` (`requestsPerMinute`, `concurrency`). The failure modes are D3.10 and Q7.18 in `docs/system/failure-modes.md`.
The vague-follow-up finding is decision D-205, and the streaming grant is in `infra/constructs/query-api-construct.ts`.

## Teardown (dev)
AWS deletes a vector bucket only when the bucket is **empty**, and after any ingestion the bucket is not
empty. So a plain `cdk destroy` stops with `DELETE_FAILED` on `RagIngestionStack`. We delete the index
first, because this empties the bucket. (`delete-vectors` is the wrong tool here. It requires
`--keys` and has no delete-all option, so we would have to list every vector.)

```bash
# 1. find the vector bucket and the index inside it
aws s3vectors list-vector-buckets
aws s3vectors list-indexes --vector-bucket-name <BUCKET_NAME>

# 2. delete the index - this is what empties the bucket
aws s3vectors delete-index --vector-bucket-name <BUCKET_NAME> --index-name <INDEX_NAME>

# 3. now the stacks can go. RetrievalStack first: it depends on IngestionStack.
pnpm exec cdk destroy RagRetrievalStack RagIngestionStack
```
The corpus S3 bucket empties itself in development (`autoDeleteObjects`), and production uses `RETAIN`.
Never destroy a stack whose name does not start with `Rag`. If a stack still gets stuck, we open its
CloudFormation **Events** tab, which names the one resource that blocked the stack.

## Appendix: probe recipes

The failure ids (D, Q, P, C, S, O) refer to [failure modes](system/failure-modes.md).

Run these against the **dev** account only. Every answered question costs model tokens and 1 of
the daily allowance.

**R0. Setup.** Run once per shell.

```bash
export AWS_REGION=eu-west-1
res() { aws cloudformation describe-stack-resources --stack-name "$1" \
  --query "StackResources[?ResourceType=='$2' && starts_with(LogicalResourceId,'$3')].PhysicalResourceId | [0]" --output text; }
API="$(aws cloudformation describe-stacks --stack-name RagRetrievalStack \
  --query "Stacks[0].Outputs[?starts_with(OutputKey,'QueryApiEndpoint')].OutputValue | [0]" --output text)"
STATE="$(res RagIngestionStack AWS::DynamoDB::Table FreshnessTable)"   # SystemStateTable; the CDK id stays FreshnessTable
GITLAB_FN="$(res RagIngestionStack AWS::Lambda::Function GitLabImportFn)"
GITLAB_SECRET="$(res RagIngestionStack AWS::SecretsManager::Secret GitlabToken)"
SYNC_SM="$(res RagIngestionStack AWS::StepFunctions::StateMachine ImportSourceMachine)"   # input {"source":"gitlab"}; its index request starts IndexSource
OPS_TOPIC="$(res RagIngestionStack AWS::SNS::Topic OpsAlerts)"
WATCHER_FN="$(res RagRetrievalStack AWS::Lambda::Function CostControlBudgetWatcher)"
BUDGET_TOPIC="$(res RagRetrievalStack AWS::SNS::Topic CostControlBudgetAlarmTopic)"
ACCOUNT="$(aws sts get-caller-identity --query Account --output text)"
TODAY="$(date -u +%F)"
# One question: $1 is the JSON body, the rest goes to curl.
q() { local body="$1"; shift; curl -sS -w ' HTTP %{http_code}\n' -X POST "${API}query" \
  -H 'content-type: application/json' -d "$body" "$@"; }
audit() { aws logs tail /rag/audit-retrieval --since 10m --format short; }
```

**R1. 100-question burst.** Shows the stage throttle, reserved concurrency and the cap.

```bash
seq 100 | xargs -P 20 -I{} curl -s -o /dev/null -w '%{http_code}\n' -X POST "${API}query" \
  -H 'content-type: application/json' \
  -d '{"text":"How do I request annual leave?"}' | sort | uniq -c
```

Expected: `200` until the day's count reaches the deployed `dailyCap` (Q5.1), then `429` (`cost/over-cap`). Any `5xx` is Q2.2 or Q7.2.

**R2. DynamoDB conditional failure on a seeded counter.**

Use an isolated dev account. Stop all other query traffic for the full probe and restore. Confirm the
account and the deployed `dailyCap` before proceeding. Do not run this probe across 00:00 UTC. A concurrent
request or a UTC date change makes the saved counter unsafe to restore. If any command fails, stop and
restore the saved item before allowing query traffic again.

1. Read the existing item into a private temporary file. Check that the command succeeds before continuing.

```bash
umask 077
R2_BACKUP=$(mktemp "${TMPDIR:-/tmp}/rag-counter.XXXXXXXX")
aws dynamodb get-item --table-name "$STATE" --consistent-read \
  --key "{\"pk\":{\"S\":\"count#$TODAY\"}}" --query Item --output json > "$R2_BACKUP"
cat "$R2_BACKUP"  # An absent item is null. Keep this file until the restore is verified.
```

2. Set `DEV_DAILY_CAP` to the deployed dev cap. Seed the counter at that value, then ask 1 question.
   Check that `TODAY` is still the current UTC date. The response must be 429 with `cost/over-cap`.

```bash
aws dynamodb put-item --table-name "$STATE" \
  --item "{\"pk\":{\"S\":\"count#$TODAY\"},\"count\":{\"N\":\"$DEV_DAILY_CAP\"}}"
q '{"text":"How do I request annual leave?"}'
```

3. Restore the original item from the file. If the file contains `null`, delete the seeded item instead.
   Read the counter again and compare it with the saved file. Only then remove the file and resume traffic.

```bash
if [ "$(cat "$R2_BACKUP")" = "null" ]; then
  aws dynamodb delete-item --table-name "$STATE" --key "{\"pk\":{\"S\":\"count#$TODAY\"}}"
else
  aws dynamodb put-item --table-name "$STATE" --item "file://$R2_BACKUP"
fi
aws dynamodb get-item --table-name "$STATE" --consistent-read \
  --key "{\"pk\":{\"S\":\"count#$TODAY\"}}" --query Item --output json
```

**R3. A Budgets notification.** Direct invoke of the Budget watcher with a synthetic SNS record.

```bash
printf '{"Records":[{"EventSource":"aws:sns","Sns":{"TopicArn":"%s","Message":"AWS Budget Notification November 18, 2026\\nAWS Account %s\\nYou have exceeded the budgeted amount for budget: probe."}}]}' \
  "$BUDGET_TOPIC" "$ACCOUNT" > budget-event.json
aws lambda invoke --function-name "$WATCHER_FN" --cli-binary-format raw-in-base64-out \
  --payload file://budget-event.json watcher-out.json
q '{"text":"How do I request annual leave?"}'      # 429, kind cost/spend-stop; SpendStopSetAlarm
aws dynamodb delete-item --table-name "$STATE" --key '{"pk":{"S":"spend-stop"}}'   # restore (RUNBOOK)
```

For C3, replace `AWS Budget Notification` with other text: the Budget watcher declines and logs
`budget-notification-not-engaged`. For S9, replace the topic ARN: the Budget watcher declines.

**R4. A bad token.** Write the bad value to a file; never put it on the command line.

```bash
umask 077; printf '{"token":"glpat-invalid-probe"}' > bad-token.json
aws secretsmanager put-secret-value --secret-id "$GITLAB_SECRET" --secret-string file://bad-token.json
rm -P bad-token.json
aws stepfunctions start-execution --state-machine-arn "$SYNC_SM" --name "probe-badtoken-$(date +%s)" \
  --input '{"source":"gitlab"}'
```

Expected: every child returns `failed` with `ListingUnavailable`, because no project can be listed. No importer
Lambda fails. ImportSource releases the source lock at once, with no drain, sends 1 email ("RAG sync: import failed",
error `ListingUnavailable`) and ends in `ImportFailed`. `GitLabImportStaleProjectAlarm` fires; `GitLabImportErrorsAlarm`
does not. Confluence runs in its own execution and is not affected. `lock#gitlab` is absent afterwards.
Restore: put the real token with the `read -rs` procedure in `docs/13_connecting_data_sources.md`.

**R5. Concurrent runs.**

```bash
aws stepfunctions start-execution --state-machine-arn "$SYNC_SM" --name "probe-a-$(date +%s)" --input '{"source":"gitlab"}'
sleep 10
aws stepfunctions start-execution --state-machine-arn "$SYNC_SM" --name "probe-b-$(date +%s)" --input '{"source":"gitlab"}'
```

Expected: run B ends at `Skipped`, because run A still runs and owns `lock#gitlab`, and sends no email.

**R6. An expired source lock.** The record needs the name and the ARN of an ImportSource execution that has
ended, for example an earlier R5 run. A record without `executionArn` makes `AcquireImport` fail (`source-lock.ts`
`safeToRecover` reads it), so the run ends in `ImportFailed`, not in a recovery.

```bash
OLD_NAME=<name of an ended ImportSource execution>
OLD_ARN=<its execution ARN>
aws dynamodb put-item --table-name "$STATE" --condition-expression 'attribute_not_exists(pk)' --item \
  "{\"pk\":{\"S\":\"lock#gitlab\"},\"lockOwner\":{\"S\":\"import#$OLD_NAME\"},\"executionArn\":{\"S\":\"$OLD_ARN\"},\"lockExpiresAt\":{\"S\":\"2026-01-01T00:00:00Z\"},\"acquiredAt\":{\"S\":\"2025-12-31T11:30:00Z\"}}"
aws stepfunctions start-execution --state-machine-arn "$SYNC_SM" --name "probe-expired-$(date +%s)" --input '{"source":"gitlab"}'
```

Expected [VERIFY, not run on the D-265 design]: the owner execution ended and the expiry plus 960 s has passed, so
`AcquireImport` takes the record over with 1 conditional write. Repeat with `lockExpiresAt` 1 hour in the future:
the run ends in `Skipped`. Restore: delete `lock#gitlab` only while `lockOwner` is still `import#$OLD_NAME`
(`--condition-expression 'lockOwner = :o'`).

**R7. A last complete sync older than 48 h.**

```bash
aws dynamodb get-item --table-name "$STATE" --key '{"pk":{"S":"source#gitlab"}}' > last-sync-backup.json
aws dynamodb put-item --table-name "$STATE" --item \
  '{"pk":{"S":"source#gitlab"},"snapshotCapturedAt":{"S":"2026-11-15T03:00:00Z"},"indexedAt":{"S":"2026-11-15T03:30:00Z"},"jobId":{"S":"probe"},"partial":{"BOOL":false}}'
q '{"text":"How do I request annual leave?"}'      # 200, index.stale true
```

Restore: put the item from `last-sync-backup.json` back, or let the next good sync overwrite it.

**R8. A Content pause.**

```bash
pnpm run content-pause pause --table "$STATE" --by probe --reason "failure-mode probe"
q '{"text":"How do I request annual leave?"}'      # 503, kind content/paused
```

Restore: `pnpm run content-pause resume` with the 2 verified flags and a reference
(`scripts/content-pause.ts` usage text).

**R9. API entry probes.**

```bash
q '{"text":"hi"}' -H 'Origin: https://evil.example'             # 403 request/disallowed-origin
curl -sS -X POST "${API}query" -H 'content-type: text/plain' -d 'hi'   # 415
q '{bad'                                                           # 400 invalid JSON body
q "{\"text\":\"$(head -c 5000 /dev/zero | tr '\0' a)\"}"           # 400 text exceeds 4000 characters
curl -sS -X POST "${API}query" -H 'content-type: application/json' -d '{"text":" "}'    # 400 missing required field: text
q '{"text":"How do I request annual leave?"}'         # repeated request: run twice
q '{"text":"How do I request annual leave?"}'         # 2 audit records, 2 allowances
audit
```

**R10. An unversioned exact row.** No longer applies: there is no exact table (D-268).

**R11. GitLab content fixtures.** These need a real allowlisted test project and a valid token,
which dev did not have on 2026-11-18. Commit each file, then run R5.

```bash
head -c 1100000 /dev/urandom | base64 > big.md                       # a large file: written, no size cap (D4.1)
printf '# Caf\xe9\n\nLatin-1 body.\n' > latin1.md                     # not UTF-8: held back (D4.2)
{ printf -- '---\ntitle: '; head -c 1100 /dev/zero | tr '\0' t; printf '\n---\n# Long title\n'; } > long-title.md   # metadata file over 1 KB (D5.1)
```

**R12. SNS subscription check.**

```bash
aws sns list-subscriptions-by-topic --topic-arn "$OPS_TOPIC" \
  --query 'Subscriptions[].[Protocol,SubscriptionArn]' --output text
```

`PendingConfirmation` in place of an ARN means no alarm reaches anyone (O1).

**R13. Alarm state.**

```bash
aws cloudwatch describe-alarms --state-value ALARM --query 'MetricAlarms[].AlarmName' --output text
```

**R14. Account concurrency.**

```bash
aws lambda get-account-settings --query 'AccountLimit.[ConcurrentExecutions,UnreservedConcurrentExecutions]'
```

The query Lambda reserves 20. Lambda refuses a reservation that leaves under 100 unreserved
([AWS docs](https://docs.aws.amazon.com/lambda/latest/dg/configuration-concurrency.html), read 2026-12-03). Live dev,
2026-12-03: `ConcurrentExecutions` 400, `UnreservedConcurrentExecutions` 378. [VERIFY: run this in the production
account.]
