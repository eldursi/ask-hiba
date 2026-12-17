# Update the dev account

!!! warning "Dev accounts only"
    A laptop deploys to a dev account only. Never deploy the company account from a laptop: the company account starts at the [deployer guide](deployer-guide.md).

In order to update a dev AWS account from a laptop, a developer or a coding agent deploys the new code, tests it and, when a deploy goes wrong, recovers the account. You use this after the first deploy, when the account already holds the 2 stacks, `RagIngestionStack` and `RagRetrievalStack`. A new account, or one without the stacks, starts at [Set up a new dev account](new-dev-account.md), which holds every step of the first deploy, and every later deploy then follows the steps below.

Run every command from the repo root, in one zsh terminal. Every step gives a result that a command can check, and if a check fails, you stop at that step. If you want the checks run for you, the [wizard](#try-it-with-the-wizard), a script that walks you through a test stage by stage, runs them.

## Rules that protect the account

In order to keep a laptop from touching anything but the dev stacks, you follow these rules in every command here and in [Set up a new dev account](new-dev-account.md).

- The dev deploy script is the only deploy path. Do not run `cdk deploy` or `pnpm run deploy:production` yourself.
- Production deploys run only in GitLab CI. Do not set `GITLAB_CI`.
- Deploy only `RagIngestionStack` and `RagRetrievalStack`. The script names them. Never use `--all`. The optional docs stack is the one exception, and it also goes through the script.
- Use a dev or sandbox account. Do not index company data in it.
- The dev account also holds stacks of another project. Deploy or destroy only the stacks whose names start with `Rag`, and never touch the others. The other project's stacks are `IngestionStack`, `AgentStack`, `AuthStack`, `WebStack` and `DocsStack`.
- Everything deploys to eu-west-1. The code refuses any other region.

The retrieval stack, the CloudFormation stack that holds the query API and its Lambda, needs the model ARN on every deploy. Without it the query Lambda, the function that answers questions, fails when it starts, with `missing required env var: MODEL_ARN`. The dev deploy script always passes the model ARN, and it passes extra `--context key=value` arguments on to CDK, which is why the script is the only laptop path.

| What | Exact name |
|---|---|
| The retrieval stack | `RagRetrievalStack` |
| The model ARN setting | `modelArn` |
| The dev deploy script | `./scripts/deploy-dev.sh` |

## Deploy a change

When you have new code, for example after you pull, you deploy it to the account whose stacks already exist.

Each deploy replaces the whole configuration. CDK does not remember the settings of the last deploy, so a value that you leave out goes back to its default. The script adds only these settings itself:

- `env`
- `modelArn`
- `embeddingModelArn`, only when `EMBEDDING_MODEL_ARN` is set
- the alert email, from `OPS_ALERT_EMAIL`
- the non-answer check model

You write the rest of the settings once, as `$CTX`, the list of `--context` settings in [Write your settings](#write-your-settings) below, and you pass the same settings every time. A command that leaves out part of `$CTX` drops the source settings, `anomalyMonitorArn` and the other settings it omits. For example, a deploy without the source settings deletes the 2 sync machines: the ImportSource step function, which imports one source, and the IndexSource step function, which indexes what the import wrote.

### Sign in

Sign in again whenever a command says the credentials expired.

```bash
aws login
export AWS_PROFILE=default AWS_REGION=eu-west-1 AWS_DEFAULT_REGION=eu-west-1
aws sts get-caller-identity --query Account --output text
```

The last command prints the 12-digit account id. If CDK later says `Unable to resolve AWS account`, run `eval "$(aws configure export-credentials --profile default --format env)"`.

### Set the deploy inputs

In order to keep the alert email out of your typing, the commands read it from the live subscription, and they print it only as `alert email loaded`.

```bash
export EXPECTED_ACCOUNT_ID=$(aws sts get-caller-identity --query Account --output text)
TOPIC=$(aws sns list-topics --query "Topics[?contains(TopicArn,'RagIngestionStack-OpsAlerts')].TopicArn | [0]" --output text)
export OPS_ALERT_EMAIL=$(aws sns list-subscriptions-by-topic --topic-arn "$TOPIC" \
  --query "Subscriptions[?Protocol=='email'].Endpoint | [0]" --output text)
[ "$OPS_ALERT_EMAIL" != None ] && [ -n "$OPS_ALERT_EMAIL" ] && echo "alert email loaded"
```

The last command prints `alert email loaded`. If it prints nothing, stop: without the email the deploy deletes the alert subscription.

### Write your settings

You write the settings of the account once, as a zsh array, with the values that the account had at its last deploy, and you pick one of the 3 variants. Each variant sets `groundingThreshold=0.6`, the production value; without it, the stack uses the code default.

The mock variant replaces GitLab and Confluence with 2 small fake sources. It needs no token and no `confluenceBaseUrl`, and the stack creates no real token secret. The allowlist must name the mock project and space. Because the mock cannot combine with `syncSchedulesEnabled=true`, you start each sync by hand.

```bash
CTX=(
  --context anomalyMonitorArn=$(aws ce get-anomaly-monitors --region us-east-1 \
    --query "AnomalyMonitors[?MonitorType=='DIMENSIONAL' && MonitorDimension=='SERVICE'].MonitorArn | [0]" --output text)
  --context groundingThreshold=0.6
  --context sourceMock=true
  --context gitlabProjects=meridian/handbook
  --context confluenceSpaces=ENG
)
```

To make the mock slower or make it ask for a retry, add `--context sourceMockSlowGitlab=true`, `--context sourceMockLatencyMs=<ms>` or `--context sourceMockRetryAfterSeconds=<s>` to the array. The [configuration reference](deploy/configuration-reference.md) lists these settings.

The real-sources variant uses only projects and spaces that every employee can read. Before you write it, put each token into its secret, as [Put a token into its secret](sources-and-tokens.md#put-a-token-into-its-secret) describes, and do not paste a token in the terminal.

```bash
CTX=(
  --context anomalyMonitorArn=$(aws ce get-anomaly-monitors --region us-east-1 \
    --query "AnomalyMonitors[?MonitorType=='DIMENSIONAL' && MonitorDimension=='SERVICE'].MonitorArn | [0]" --output text)
  --context groundingThreshold=0.6
  --context gitlabProjects=<group/project,group/project>      # leave out if no GitLab source
  --context confluenceSpaces=<KEY,KEY>                        # leave out if no Confluence source
  --context confluenceBaseUrl=https://api.atlassian.com/ex/confluence/<cloudId>   # only with confluenceSpaces; a classic token uses https://<site>.atlassian.net
)
```

The no-source variant keeps only the `anomalyMonitorArn` and `groundingThreshold` lines, and the deploy then uploads the sample corpus. To see what that deploy gives you, read [What a no-source deploy gives you](new-dev-account.md#what-a-no-source-deploy-gives-you).

- `anomalyMonitorArn`: an account holds 1 AWS-services Cost Anomaly monitor, and the stack subscribes to the existing one. Without the setting, the pre-deploy checks fail with `the account already holds an AWS-services Cost Anomaly monitor`.
- A source setting creates the 2 sync machines. With no source, the stack has no sync machines, by design.
- With a GitLab project set, the deploy does not upload the sample corpus. Without the source mock, the stack creates both token secrets, also for a source with nothing configured. With the mock, it creates only the mock's 2 secrets.

To check the array, run `print -l -- $CTX`: it shows `anomalyMonitorArn=arn:aws:ce::...`, not `None`, and a real-sources array has no `sourceMock` line.

### Run the pre-deploy checks

Before you deploy, the pre-deploy checks read the account and the settings, and each FAIL line has a `fix:` line under it.

```bash
./scripts/deploy-dev.sh --checks $CTX
```

The last line is `pre-deploy checks: all checks passed`.

### Preview

In order to see what a deploy would change, the preview runs `cdk diff`, and it changes nothing.

```bash
./scripts/deploy-dev.sh $CTX
```

Read the diff and check that it holds nothing you did not expect. Stop if it destroys or replaces a resource you did not expect; a missing source setting shows as the sync machines being destroyed.

### Deploy the change

The deploy takes 15 to 30 minutes. CDK asks for approval before CloudFormation applies IAM or security changes, so read the change and answer `y`.

```bash
./scripts/deploy-dev.sh --deploy $CTX
```

In an agent session no terminal is attached and CDK cannot ask, so add `--yes` after you have read the preview diff.

### Check the result

```bash
aws cloudformation describe-stacks --query "Stacks[?starts_with(StackName,'Rag')].[StackName,StackStatus]" --output text
aws stepfunctions list-state-machines --query "stateMachines[].name" --output text
```

Both stacks show `UPDATE_COMPLETE`, or `CREATE_COMPLETE` on a first deploy. With a source set, the second command lists the ImportSource and IndexSource machines, which AWS names `RagIngestionStack-import-source` and `RagIngestionStack-index-source`. Then run the steps in [Test a deployed account](#test-a-deployed-account).

## When a deploy fails on an export in use

A deploy that replaces a resource of the ingestion stack fails with `Cannot update export ... in use by RagRetrievalStack` when the retrieval stack still reads that resource, for example the SystemStateTable, CDK id `FreshnessTable`, after a key change. The full message is:

```text
Cannot update export RagIngestionStack:ExportsOutputRef<name> as it is in use by RagRetrievalStack
```

CloudFormation refuses the change and rolls `RagIngestionStack` back, so nothing changes. Deploying the stacks in another order does not help, because `RagRetrievalStack` depends on `RagIngestionStack` and the ingestion stack always deploys first.

The recovery below is for dev only. In the company account, stop and report, as the [deployer guide](deployer-guide.md) describes.

1. Check the Spend stop, the stop that makes HIBA refuse every question because spend is too high. A replaced SystemStateTable starts without it.

   ```bash
   SYSTEM_STATE_TABLE=$(aws cloudformation describe-stack-resources --stack-name RagIngestionStack \
     --query "StackResources[?ResourceType=='AWS::DynamoDB::Table' && contains(LogicalResourceId,'FreshnessTable')].PhysicalResourceId" --output text)
   aws dynamodb get-item --table-name "$SYSTEM_STATE_TABLE" --key '{"pk":{"S":"spend-stop"}}'
   ```

   The get-item command prints nothing when no Spend stop is set. If it prints an engaged item, set the Spend stop again after step 3, as "Spend stop" in the [operations procedures](operations.md) describes.

2. Delete `RagRetrievalStack`, which removes the import. The delete also removes the query API, the conversation and feedback tables, and the `/rag/audit-retrieval` log group, while `RagIngestionStack` keeps the corpus and the Knowledge Base.

   ```bash
   aws cloudformation wait stack-rollback-complete --stack-name RagIngestionStack
   aws cloudformation delete-stack --stack-name RagRetrievalStack
   aws cloudformation wait stack-delete-complete --stack-name RagRetrievalStack
   ```

3. Run the steps from [Run the pre-deploy checks](#run-the-pre-deploy-checks) to [Check the result](#check-the-result) again with the same `$CTX`.

   Both stacks show `UPDATE_COMPLETE` or `CREATE_COMPLETE`. The API URL is new, so read it again as in the [quick check](#quick-check), and update the Bruno `baseUrl` and any Backstage `rag.apiBaseUrl`.

## Go back to no source

In order to go back to no source, you deploy with only the anomaly monitor and the grounding threshold in `$CTX`, and the deploy destroys the 2 sync machines.

```bash
CTX=(
  --context anomalyMonitorArn=$(aws ce get-anomaly-monitors --region us-east-1 \
    --query "AnomalyMonitors[?MonitorType=='DIMENSIONAL' && MonitorDimension=='SERVICE'].MonitorArn | [0]" --output text)
  --context groundingThreshold=0.6
)
./scripts/deploy-dev.sh $CTX
./scripts/deploy-dev.sh --deploy $CTX
```

Then `aws stepfunctions list-state-machines --query "stateMachines[].name" --output text` lists no ImportSource or IndexSource machine.

## Roll back a bad deploy

When `/query` behaves badly after a deploy, you redeploy `RagRetrievalStack`, the answering stack, from the last good commit. This rolls back the answering stack only. To repair the corpus or the ingestion state, fix the source and start a sync again, as "Roll back" in the [operations procedures](operations.md#roll-back) describes.

1. Find the last good commit and check it out.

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

3. Run the [quick check](#quick-check), then go back to the default branch.

   ```bash
   git switch main
   ```

If the deploy fails, stop and report the first error. When the quick check passes, it prints `QUICK CHECK OK`.

## Test a deployed account

In order to check a deployed dev account, run the quick check after each deploy, and also run the Bruno collection and a sync when you changed query or sync code.

### Quick check

The quick check asks 2 questions that count against the daily question cap, the number of questions the whole organisation may ask each UTC day, so run it once. With the mock, first [run a sync](#run-a-sync), so that the mock pages are in the index.

1. Set the 2 questions. The default grounded question is about the sample corpus, which the deploy does not upload when a GitLab project or the mock is set. With the mock, use these:

   ```bash
   export RAG_QUICK_CHECK_GROUNDED_Q="How long is each team on call?"
   export RAG_QUICK_CHECK_OUT_OF_CORPUS_Q="What is the capital of France?"
   ```

   With real sources, use a question that your indexed corpus answers and one that it does not answer. With no source, leave both unset.

2. Read the API URL and run the check.

   ```bash
   export RAG_BASE_URL=$(aws cloudformation describe-stacks --region eu-west-1 --stack-name RagRetrievalStack \
     --query "Stacks[0].Outputs[?starts_with(OutputKey,'QueryApiEndpoint')].OutputValue | [0]" --output text)
   pnpm run quick-check
   ```

   The output ends with the lines below, and the numbers after `citations=` and `latencyMs=` can differ. A repository test checks these lines against the quick check script.

<!-- EXPECTED-QUICK-CHECK-RESULT -->
```text
PASS  grounded /query returns 200 - status=200
PASS  grounded answer is NOT refused - refused=false
PASS  grounded answer has >=1 citation - citations=1
PASS  response v2 envelope present (latencyMs/traceId) - latencyMs=4547 traceId=<id>
PASS  out-of-corpus /query is refused - refused=true status=200
PASS  empty text -> 400 - status=400
PASS  POST /feedback accepts a verdict (200) - status=200
Guarded attempts consumed by this run: 2 (org-wide daily cap defaults to 40)
QUICK CHECK OK
```

If you leave the questions unset against a real corpus, 2 checks fail, the not-refused check and the citation check, because the document was never indexed. The `grounded answer is NOT refused` line then says "the endpoint ANSWERED and chose to refuse, so the deploy works". The refusal is correct, because the corpus holds no document that answers the sample question.

The mock sources hold these pages:

- GitLab `README.md`: "The team ships every Tuesday". GitLab `docs/onboarding.md`: laptop on day 1, buddy for 2 weeks.
- Confluence "Engineering overview": 4 teams. Confluence "On-call rota": each team is on call 1 week at a time.

Any other result means a real fault, and these are the common ones:

- A transport error or a `status=404` means that the URL is wrong or the stack is not ready.
- A `status=429` means that the Daily question cap is spent, so wait for the next UTC day.
- A `status=403` means that something in front of the API refuses the request, so report it. API Gateway itself has no IP allowlist, so a 403 with no body comes from a proxy in front of it.
- When `grounded answer is NOT refused` fails with "the endpoint ANSWERED and chose to refuse", the index holds no page that answers the question. For the sample corpus, the Knowledge Base ingestion job, which copies the sample documents into the index, did not complete. [Set up a new dev account](new-dev-account.md) starts that job in the step "Index the sample corpus, then run the quick check". For a source, no sync completed.
- A `status=502` with a `traceId` on the `response v2 envelope present` line means that the API ran and a step failed. The audit record for that `traceId` names the step in `errorKind` and the cause in `errorDetail`:

  ```bash
  aws logs filter-log-events --region eu-west-1 --log-group-name /rag/audit-retrieval \
    --filter-pattern '"<traceId>"' --query "events[].message" --output text
  ```

  An `errorKind` that ends in `*/backend-unavailable`, for example `generation/backend-unavailable` with "Bedrock is unable to process your request.", is a temporary AWS fault, so run the check again. For any other value, or the same value again, report the record.
- A `status=502` with no `traceId` means that the query Lambda did not start. Read its log and report the first error line:

  ```bash
  QUERY_FN=$(aws lambda list-functions --region eu-west-1 \
    --query "Functions[?contains(FunctionName,'QueryFn')].FunctionName | [0]" --output text)
  LOG_GROUP=$(aws lambda get-function-configuration --region eu-west-1 --function-name "$QUERY_FN" \
    --query LoggingConfig.LogGroup --output text)
  aws logs tail "$LOG_GROUP" --region eu-west-1 --since 30m | grep -i error
  ```

- For any other `FAIL` lines, report the full output.

### Run the Bruno collection

The Bruno collection calls the API by hand with a fixed set of requests. To run it, set `baseUrl` in `bruno/rag-system/environments/dev.bru` to the printed `$RAG_BASE_URL`, then run `bru run --env dev`, as [Call the API by hand](call-the-api-by-hand.md#run-the-collection-with-the-bruno-cli) describes.

Every request passes, except that with the mock the grounded and identifier requests can fail, because they ask about the sample pages.

### Run a sync

A sync needs a source. You start ImportSource for one source, ImportSource sends an index request to the index request queue, and the queue starts the IndexSource run named `<source>-<run name>`. To start the run and read both runs, use the commands of step 1 of [Run the first sync](deploy/hand-over.md#run-the-first-sync), which work the same in dev. If you want to start both sources at once, [Start a sync by hand](operations.md#start-a-sync-by-hand) gives the command.

Both runs print `SUCCEEDED`. If a run prints `FAILED`, stop and read the [alarm runbook](RUNBOOK.md).

### Run the evaluation

In order to score the deployed system, the Evaluation asks every case of the evaluation set to the deployed `/query` and scores the citations and the refusals. It reports a result and blocks nothing, and each case uses 1 unit of the daily question cap.

1. Use the `RAG_BASE_URL` of the quick check, and set `EVAL_OBSERVATIONS_OUT` to the file that keeps the run. The command sets `RAG_AUDIT_LOG_GROUP` so that the run reads each audit record too, which needs `logs:FilterLogEvents` on the log group; leave it out to skip that.

   ```bash
   RAG_AUDIT_LOG_GROUP=/rag/audit-retrieval EVAL_OBSERVATIONS_OUT=run.json pnpm run eval:live
   ```

2. Score the file.

   ```bash
   pnpm run eval:score --observations run.json
   ```

   The exit code is 0 at the pass marks, 1 below a pass mark and 2 when the run is inconclusive.

The sample cases and pass marks are placeholders. To see the options, such as the optional judges, read `eval/AGENTS.md`.

## Try it with the wizard

The wizard script, `scripts/try-it.sh`, walks you through a test of HIBA, the question-answering system, in the shared dev AWS account in `eu-west-1`, one stage at a time. Each stage first says in one sentence what it does, then runs, shows the lines its result depends on and says PASS or FAIL with the reason. At the end the wizard prints a summary table and the number of questions it spent.

Before you start:

- Sign in to the dev account with the AWS CLI.
- Set `EXPECTED_ACCOUNT_ID` to the 12-digit dev account id. The wizard stops at once if you are signed in to another account.
- You need `aws`, `curl` and `python3`. Stage 6 also needs the Bruno command line tool, `bru`.

Then run it from the repo root:

```bash
AWS_PROFILE=<your dev profile> EXPECTED_ACCOUNT_ID=<dev account id> ./scripts/try-it.sh
```

The wizard waits for Enter after each stage, and you can stop it at any time with Ctrl-C. To run it without stops, add `--yes`, and the wizard then uses the suggested questions and answers No to the optional sync stage.

The whole organisation shares a daily question cap, and each call to `POST /query` that passes the checks of whether we have stopped spending for the month and whether we have reached the daily question limit is 1 question. Stage 1 reads the cap from the deployed query Lambda and shows it. After the cap, the API answers 429 until midnight UTC. A normal run spends 8 questions: 4 in stages 2 to 4 and 4 in the Bruno run.

| Stage | What it does | PASS means |
| --- | --- | --- |
| 1 | Checks who you are signed in as and finds the API address (the `QueryApiEndpoint` output of `RagRetrievalStack`). | You are in account `EXPECTED_ACCOUNT_ID`, and the API address exists. |
| 2 | Asks a question about the docs. You can type your own. | HTTP 200, the API answered (`refused: false`) and cited at least 1 document. It also shows `index.stale`: `true` means the docs have not been refreshed for a while. |
| 3 | Asks "What is the capital of France?". The docs cannot answer this. | HTTP 200, `refused: true` and 0 citations. A refusal is the safe result when the docs do not hold the answer. |
| 4 | Sends one question twice. It reads the daily counter in the system state table after each call. | Both calls got HTTP 200, and the counter moved the way the code says. The API does not remove duplicates: each call spends 1 question, even for the same question. |
| 5 | Reads the audit log (`/rag/audit-retrieval`, the record kept of every question) for the questions of stages 2 and 3. | Both records exist. It shows each record's `traceId`, `citedUris` and a short summary of `retrievedSources` (the passages the search found). |
| 6 | Runs the Bruno collection (`bru run --env dev`). | All requests passed. The run spends 4 questions. |
| 7 | Lists every alarm whose name starts with `Rag`, with its state. | The alarms exist. The table shows which alarms fire (`ALARM`). The [alarm runbook](RUNBOOK.md) says what each alarm means. |
| 8 | Optional, asks y/N first. Starts 1 ImportSource run for GitLab and checks it every 10 seconds for up to 3 minutes. | ImportSource ended `SUCCEEDED`. The wizard prints the list of states the run went through. On a failure it also prints the error. |

Stage 8 starts the sync that copies the docs into S3. ImportSource then sends an index request, and IndexSource indexes the documents. With the source mock the run ends in time. With a real source the run can still be running when the 3 minutes end, and the wizard then reports FAIL with the message that the run is still running. Read both runs as described in [Run a sync](#run-a-sync).

Stages 1 to 7 only read from AWS, apart from the questions they spend and stage 6: the Bruno collection writes 2 feedback items, and its thumbs-down request sends 1 email. Stage 8 starts 1 ImportSource run for GitLab, and its index request starts 1 IndexSource run, `gitlab-<run name>`. The wizard never prints a secret.

## Publish the docs site to dev

In order to read the docs site in the dev account, we publish it to a private S3 bucket behind CloudFront, the AWS content delivery service. The optional stack `RagDocsStack` does this. It exists only when its flag is set, so a plain `cdk synth` is unaffected. The docs site deploys to dev only, because the production deploy accepts only `RagIngestionStack` and `RagRetrievalStack`.

| What | Exact name |
|---|---|
| The flag | `docsStack=true` |
| How CloudFront reads the bucket | CloudFront Origin Access Control |

1. Build the site into `site/`. With the flag set and no `site/` folder, synth fails. The build needs the docs tools, which `python3 -m pip install -r requirements-docs.txt` installs.

   ```bash
   zensical build --strict
   ```

2. Preview, then deploy only `RagDocsStack` through the dev script. Pass your `$CTX` as well, because the pre-deploy checks read `anomalyMonitorArn` from it.

   ```bash
   DEPLOY_STACKS=RagDocsStack ./scripts/deploy-dev.sh $CTX --context docsStack=true
   DEPLOY_STACKS=RagDocsStack ./scripts/deploy-dev.sh --deploy $CTX --context docsStack=true
   ```

3. Read the site URL.

   ```bash
   aws cloudformation describe-stacks --region eu-west-1 --stack-name RagDocsStack \
     --query "Stacks[0].Outputs[?contains(OutputKey,'Url')].OutputValue | [0]" --output text
   ```

To remove the stack, run `pnpm exec cdk destroy RagDocsStack --context docsStack=true`. In dev its bucket empties itself.

## Where it lives

| Topic | Reference |
|---|---|
| Employee-readable sources only | ADR-0010 |
| Sync machines absent with no source | `infra/ingestion-stack.ts` |
| Query Lambda settings and their context keys | `contracts/query-settings.ts` |
| Stacks and what each holds | [services.md](system/services.md) |
| Sync flow and real-source details | [sources-and-tokens.md](sources-and-tokens.md) |
| Quick check lines test | `tests/deploy-guide.test.ts` |
| The wizard script | `scripts/try-it.sh` |
| The docs stack | `DocsStack` in `infra/docs-stack.ts` |
| The flag that creates the docs stack | `docsStack=true`; a plain `cdk synth` without it is unaffected |
