# Update the dev account

!!! warning "Dev accounts only"
    A laptop deploys to a dev account only. Never deploy the company account from a laptop: the company account starts at the [deployment guide](deployer-guide.md).

In order to update a dev AWS account from a laptop, a developer or a coding agent deploys the new code, tests it and, when a deploy goes wrong, recovers the account. You use this after the first deploy, when the account already holds the 2 stacks, the ingestion stack, `RagIngestionStack`, and the answering stack, `RagRetrievalStack`. If the account has no stacks yet, start at [Set up a new dev account](new-dev-account.md), which holds every step of the first deploy.

Run every command from the repo root, in one zsh terminal. Every step gives a result that a command can check, and if a check fails, you stop at that step. If you want the checks run for you, the [wizard](#try-it-with-the-wizard), a script that walks you through a test stage by stage, runs them.

## Rules that protect the account

In order to keep a laptop from touching anything but the dev stacks, you follow these rules in every command here and in [Set up a new dev account](new-dev-account.md).

- The dev deploy script is the only deploy path. It runs CDK, the AWS tool that builds and deploys the stacks. Do not run `cdk deploy` or `pnpm run deploy:production` yourself.
- Production deploys run only in GitLab CI. Do not set `GITLAB_CI`.
- Deploy only `RagIngestionStack` and `RagRetrievalStack`, each with the suffix of your branch copy (see [One copy per branch](#one-copy-per-branch)). The script names them. Never use `--all`. The optional docs stack, which publishes the docs site to dev (see [Publish the docs site to dev](#publish-the-docs-site-to-dev)), is the one exception, and it also goes through the script.
- Use a dev or sandbox account. Do not index company data in it.
- The dev account also holds stacks of another project, and the copies of other branches. Deploy or destroy only the stacks of your own copy, whose names start with `Rag` and end with your suffix, and never touch the others. The other project's stacks are `IngestionStack`, `AgentStack`, `AuthStack`, `WebStack` and `DocsStack`.
- Everything deploys to eu-west-1. The code refuses any other region.

## One copy per branch

In order to let several branches run side by side in 1 dev account, each git branch deploys its own copy of HIBA. A copy has its own stacks, Knowledge Base, vector index, buckets, tables, log groups, guardrails, API and alarms, so a deploy of 1 branch never updates or deletes another branch's copy.

The script `./scripts/deploy-dev.sh` reads the current git branch and turns it into a short suffix of at most 20 characters: lower case letters, digits and single hyphens. When the branch name has other characters or is longer than 20 characters, the suffix ends in a 6-character hash of the full branch name, so `feat/x` and `feat-x` are different copies. The suffix goes after the base name of every fixed name: `RagIngestionStack-<suffix>`, `RagRetrievalStack-<suffix>`, `RagDocsStack-<suffix>`, the Knowledge Base `rag-s3v-kb-<suffix>`, the audit log group `/rag/audit-retrieval-<suffix>`, the query API `rag-query-api-<suffix>`, the 2 guardrails, the 2 sync machines `RagIngestionStack-<suffix>-import-source` and `RagIngestionStack-<suffix>-index-source`, and the CloudWatch metric namespaces (`RagIngestion-<suffix>` and the others), so the alarms of a copy see only the metrics of that copy. Resources that CloudFormation names itself (buckets, tables, roles, functions, secrets) already carry the stack name or a random part. Production has no suffix and keeps its names.

You can override the name:

- `DEPLOYMENT_NAME=<name> ./scripts/deploy-dev.sh ...` names the copy `<name>` instead of the branch. Use it on a detached HEAD, where the script cannot read a branch.
- `DEPLOYMENT_NAME=none ./scripts/deploy-dev.sh ...` deploys the copy without a suffix, with the names of a dev account from before branch copies. Use it to keep updating such a copy.

The script prints `Stacks:` and `Copy:` before the diff, so check the names there. To use the names in the commands of this page, set these variables once per terminal. They give the unsuffixed names when `DEPLOYMENT_NAME=none`.

```bash
SUFFIX=$(pnpm exec tsx infra/deployment-name.ts "${DEPLOYMENT_NAME:-$(git branch --show-current)}")
[ "${DEPLOYMENT_NAME:-}" = none ] && SUFFIX=
INGESTION_STACK=RagIngestionStack${SUFFIX:+-$SUFFIX}
RETRIEVAL_STACK=RagRetrievalStack${SUFFIX:+-$SUFFIX}
AUDIT_LOG_GROUP=/rag/audit-retrieval${SUFFIX:+-$SUFFIX}
```

What a copy shares and what it costs:

- Each copy costs money on its own: a Knowledge Base, an S3 Vectors index, Lambda functions, state machines, a dashboard, alarms and the model calls of its questions. Delete a copy when its branch is merged ([Delete a copy](#delete-a-copy)).
- Each copy has its own settings, its own daily question cap and its own monthly and daily budgets, because each copy sets them in its own `$CTX`. The budgets keep the filter `user:project$rag-system`, so the budget of every copy sees all tagged spend of the account, not only its own. The Spend stop of 1 copy can therefore engage because of the spend of another copy. This is a known effect and the filter does not change.
- An account holds 1 AWS-services Cost Anomaly monitor. The first copy creates it. Every other copy needs `--context anomalyMonitorArn=<arn of that monitor>` in its `$CTX`, or its deploy fails with "Limit exceeded" (the pre-deploy check reports this). Do not delete the copy that created the monitor while other copies subscribe to it.
- Bedrock model invocation logging (context `invocationLogging`) is a setting of the account, not of a copy. Only 1 copy at a time can own it.
- A copy starts with an empty corpus. Run a sync in each copy that needs documents.
- A new copy has no ops topic yet, so [Set the deploy inputs](#set-the-deploy-inputs) cannot read the alert email from it. Set `OPS_ALERT_EMAIL` by hand, or read it from the topic of another copy.

## Deploy a change

In order to deploy new code to an existing dev account, run the 7 steps below in order: [Sign in](#sign-in), [Set the deploy inputs](#set-the-deploy-inputs), [Write your settings](#write-your-settings), [Run the pre-deploy checks](#run-the-pre-deploy-checks), [Preview](#preview), [Deploy the change](#deploy-the-change), and [Check the result](#check-the-result).

Each deploy replaces the whole configuration because CDK does not remember earlier `--context` values. `./scripts/deploy-dev.sh` supplies only `env`, `modelArn`, `embeddingModelArn` (when `EMBEDDING_MODEL_ARN` is set), `opsAlertEmail` (from `OPS_ALERT_EMAIL`) and `nonAnswerCheckModelArn`. Pass all remaining settings in `$CTX` on every deploy, because omitting source settings deletes `ImportSource` and `IndexSource`.

`RagRetrievalStack` requires `modelArn` on every deploy (otherwise the query Lambda fails at cold start with `missing required env var: MODEL_ARN`), which is why `./scripts/deploy-dev.sh` is the only laptop deploy path.

### Sign in

Sign in again whenever a command says the credentials expired.

```bash
aws login
export AWS_PROFILE=default AWS_REGION=eu-west-1 AWS_DEFAULT_REGION=eu-west-1
aws sts get-caller-identity --query Account --output text
```

The last command prints the 12-digit account id. If CDK later says `Unable to resolve AWS account`, run `eval "$(aws configure export-credentials --profile default --format env)"`.

### Set the deploy inputs

In order to pass the alert address to the deploy without typing it, the commands read it from the email subscription of the ops topic, the SNS topic that emails the alert address, and print only `alert email loaded`. The deploy needs it because without it the deploy deletes the alert subscription.

```bash
export EXPECTED_ACCOUNT_ID=$(aws sts get-caller-identity --query Account --output text)
TOPIC=$(aws sns list-topics --query "Topics[?contains(TopicArn,':$INGESTION_STACK-OpsAlerts')].TopicArn | [0]" --output text)
export OPS_ALERT_EMAIL=$(aws sns list-subscriptions-by-topic --topic-arn "$TOPIC" \
  --query "Subscriptions[?Protocol=='email'].Endpoint | [0]" --output text)
[ "$OPS_ALERT_EMAIL" != None ] && [ -n "$OPS_ALERT_EMAIL" ] && echo "alert email loaded"
```

The last command prints `alert email loaded`. If it prints nothing, stop: without the email the deploy deletes the alert subscription. The commands use the variables of [One copy per branch](#one-copy-per-branch). On the first deploy of a new copy no topic exists yet: set `OPS_ALERT_EMAIL` by hand.

### Write your settings

You write the settings of the account once, as a zsh array, with the values that the account had at its last deploy, and you pick one of the 3 variants. Each variant sets `groundingThreshold=0.6`, the production value; without it, the stack uses the code default.

The mock variant replaces GitLab and Confluence with 2 small fake sources. It needs no token and no `confluenceBaseUrl`, and the stack creates no real token secret. The `gitlabProjects` and `confluenceSpaces` settings must name the mock project and space. Because the mock cannot combine with `syncSchedulesEnabled=true`, you start each sync by hand.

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

??? note "Mock fault-injection flags"

    To slow down the mock or force retry responses, add `--context sourceMockSlowGitlab=true`, `--context sourceMockLatencyMs=<ms>` (capped at 20000), or `--context sourceMockRetryAfterSeconds=<s>` to `$CTX`. To see what each setting does, read the [configuration reference](deploy/configuration-reference.md).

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

The no-source variant keeps only the `anomalyMonitorArn` and `groundingThreshold` lines, and the deploy then uploads the sample corpus, the small set of test documents that a no-source deploy uploads. To see what that deploy gives you, read [What a no-source deploy gives you](new-dev-account.md#what-a-no-source-deploy-gives-you).

An account holds 1 AWS-services Cost Anomaly monitor, and the stack subscribes to the existing one through `anomalyMonitorArn`. Without the setting, the pre-deploy checks fail with `the account already holds an AWS-services Cost Anomaly monitor`. A source setting creates the 2 sync machines, and with no source the stack has no sync machines. With a GitLab project set, the deploy does not upload the sample corpus. Without the source mock, the stack creates the GitLab token secret and the Confluence token secret, also for a source with nothing configured. With the mock, it creates only the mock's 2 secrets.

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

When no terminal is attached, for example in an agent session, CDK cannot ask, so add `--yes` after you have read the preview diff.

### Check the result

```bash
aws cloudformation describe-stacks --query "Stacks[?starts_with(StackName,'Rag')].[StackName,StackStatus]" --output text
aws stepfunctions list-state-machines --query "stateMachines[?starts_with(name,'$INGESTION_STACK-')].name" --output text
```

The 2 stacks of your copy show `UPDATE_COMPLETE`, or `CREATE_COMPLETE` on a first deploy; the first command also lists the stacks of other copies. With a source set, the second command lists the ImportSource and IndexSource machines, which AWS names `$INGESTION_STACK-import-source` and `$INGESTION_STACK-index-source` (`RagIngestionStack-import-source` and `RagIngestionStack-index-source` without a suffix). Then run the steps in [Test a deployed account](#test-a-deployed-account).

## Delete a copy

In order to stop paying for a copy whose branch is merged or abandoned, tear down its stacks. Follow "Tear down the dev stacks" in the [operations procedures](operations.md#tear-down-the-dev-stacks) with the names of the copy: replace `RagIngestionStack` and `RagRetrievalStack` in its commands with `$INGESTION_STACK` and `$RETRIEVAL_STACK`, and add `--context deploymentName=$SUFFIX` to the `cdk destroy` command, so that CDK builds the stacks with the names of the copy. If the copy has a docs stack, destroy `RagDocsStack` with the same suffix. Check that every name you delete ends in your suffix. Never delete the stacks of another branch.

## When a deploy fails on an export in use

In order to recover a dev account from a failed deploy, we delete the answering stack and deploy both stacks again. A deploy that replaces a resource of the ingestion stack fails with `Cannot update export ... in use by RagRetrievalStack` when the answering stack still reads that resource. An export is a value that one CloudFormation stack publishes for another stack to read. An example is the SystemStateTable, the DynamoDB table that holds the system state (CDK id `FreshnessTable`), after a key change. The full message is:

```text
Cannot update export RagIngestionStack:ExportsOutputRef<name> as it is in use by RagRetrievalStack
```

CloudFormation refuses the change and rolls `RagIngestionStack` back, so nothing changes. Deploying the stacks in another order does not help, because `RagRetrievalStack` depends on `RagIngestionStack` and the ingestion stack always deploys first.

The recovery below is for dev only. In the company account, stop and report, as the [deployment guide](deployer-guide.md) describes.

1. Check the Spend stop, the stop that makes HIBA block every question when spend is too high. A replaced SystemStateTable starts without it.

   ```bash
   SYSTEM_STATE_TABLE=$(aws cloudformation describe-stack-resources --stack-name "$INGESTION_STACK" \
     --query "StackResources[?ResourceType=='AWS::DynamoDB::Table' && contains(LogicalResourceId,'FreshnessTable')].PhysicalResourceId" --output text)
   aws dynamodb get-item --table-name "$SYSTEM_STATE_TABLE" --key '{"pk":{"S":"spend-stop"}}'
   ```

   The get-item command prints nothing when no Spend stop is set. If it prints an engaged item, set the Spend stop again after step 3, as "Spend stop" in the [operations procedures](operations.md#spend-stop) describes.

2. Wait until `RagIngestionStack` finishes its rollback, then delete `RagRetrievalStack`, so that nothing reads the export any more. The delete also removes the query API, the conversation and feedback tables, and the `/rag/audit-retrieval` log group (with your suffix), while `RagIngestionStack` keeps the corpus and the Knowledge Base, the Bedrock Knowledge Base that builds the vector index.

   ```bash
   aws cloudformation wait stack-rollback-complete --stack-name "$INGESTION_STACK"
   aws cloudformation delete-stack --stack-name "$RETRIEVAL_STACK"
   aws cloudformation wait stack-delete-complete --stack-name "$RETRIEVAL_STACK"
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

When `/query` behaves badly after a deploy, you redeploy `RagRetrievalStack`, the answering stack, from the last good commit with the laptop script; in production we roll back with a revert commit through GitLab CI instead, and the corpus has no rollback in either account, as "Roll back" in the [operations procedures](operations.md#roll-back) describes.

1. Find the last good commit and check it out.

   ```bash
   git log --oneline -10
   git switch --detach <last-good-commit>
   pnpm install --frozen-lockfile
   ```

2. Preview, then deploy only `RagRetrievalStack` with the same `$CTX`. `DEPLOY_STACKS` holds base names, and the script adds the suffix of your copy. The `--exclusively` flag tells CDK not to deploy `RagIngestionStack`, on which it depends.

   ```bash
   DEPLOY_STACKS=RagRetrievalStack ./scripts/deploy-dev.sh $CTX --exclusively
   DEPLOY_STACKS=RagRetrievalStack ./scripts/deploy-dev.sh --deploy $CTX --exclusively
   ```

   If the deploy fails, stop and report the first error.

3. Run the [quick check](#quick-check), then go back to the default branch.

   ```bash
   git switch main
   ```

   The quick check prints `QUICK CHECK OK`.

## Test a deployed account

In order to check a deployed dev account, run the quick check after each deploy, and also run the Bruno collection and a sync when you changed query or sync code.

### Quick check

In order to confirm that the deployed API answers, refuses and accepts feedback correctly, the quick check script, `pnpm run quick-check`, sends requests to `/query` and `/feedback`. It asks 2 questions that count against the daily question cap, so run it once. The daily question cap is the number of questions the whole organisation may ask each UTC day. With the mock, first [run a sync](#run-a-sync), so that the mock pages are in the index.

1. Set the 2 questions. The default grounded question is about the sample corpus, which the deploy does not upload when a GitLab project or the mock is set. With the mock, use these:

   ```bash
   export RAG_QUICK_CHECK_GROUNDED_Q="How long is each team on call?"
   export RAG_QUICK_CHECK_OUT_OF_CORPUS_Q="What is the capital of France?"
   ```

   With real sources, use a question that your indexed corpus answers and one that it does not answer. With no source, leave both unset.

2. Read the API URL and run the check.

   ```bash
   export RAG_BASE_URL=$(aws cloudformation describe-stacks --region eu-west-1 --stack-name "$RETRIEVAL_STACK" \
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
- A `status=429` means that the daily question cap is spent, so wait for the next UTC day.
- A `status=403` means that something in front of the API refuses the request, so report it. API Gateway itself has no IP allowlist, so a 403 with no body comes from a proxy in front of it.
- When `grounded answer is NOT refused` fails with "the endpoint ANSWERED and chose to refuse", the index holds no page that answers the question. For the sample corpus, the Knowledge Base ingestion job, which copies the sample documents into the index, did not complete. [Set up a new dev account](new-dev-account.md) starts that job in the step "Index the sample corpus, then run the quick check". For a source, no sync completed.
- A `status=502` with a `traceId` on the `response v2 envelope present` line means that the API ran and a step failed. The audit record for that `traceId` names the step in `errorKind` and the cause in `errorDetail`:

  ```bash
  aws logs filter-log-events --region eu-west-1 --log-group-name "$AUDIT_LOG_GROUP" \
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

Against the sample corpus, every request passes. Against the dev source mock, all requests pass except `Query - grounded question` and `Query - identifier`, which ask about sample-corpus pages and are expected to fail.

### Run a sync

In order to test a sync against a configured source or the dev source mock, start `ImportSource` for each configured source and check both `ImportSource` and `IndexSource` using the commands in [Start a sync by hand](operations.md#start-a-sync-by-hand) (or step 1 of [Run the first sync](deploy/hand-over.md#run-the-first-sync)).

Confirm `ImportSource` ends `SUCCEEDED` without `"acquired":false` (a skipped run also prints `SUCCEEDED`) and `IndexSource` ends `SUCCEEDED` with `"finalised":{"status":"indexed"`. If either run ends `FAILED`, stop and read the [alarm runbook](RUNBOOK.md).

### Run the evaluation

In order to score the deployed system, the Evaluation asks every case of the evaluation set to the deployed `/query` and scores the citations and the refusals. It reports a result and blocks nothing, and each case uses 1 unit of the daily question cap.

1. Use the `RAG_BASE_URL` of the quick check, and set `EVAL_OBSERVATIONS_OUT` to the file that keeps the run. The command sets `RAG_AUDIT_LOG_GROUP` so that the run reads each audit record too, which needs `logs:FilterLogEvents` on the log group; leave it out to skip that.

   ```bash
   RAG_AUDIT_LOG_GROUP=$AUDIT_LOG_GROUP EVAL_OBSERVATIONS_OUT=run.json pnpm run eval:live
   ```

2. Score the file.

   ```bash
   pnpm run eval:score --observations run.json
   ```

   The exit code is 0 at the pass marks, 1 below a pass mark and 2 when the run is inconclusive.

The sample cases and pass marks are placeholders. To see how to change the cases and pass marks, and to turn on the optional Eval judges, read `eval/AGENTS.md`.

## Try it with the wizard

In order to test HIBA in the shared dev account in `eu-west-1` without typing each command, you run the wizard, which goes through the test one stage at a time. Each stage first says in one sentence what it does, then runs, shows the lines its result depends on and says PASS or FAIL with the reason. At the end the wizard prints a summary table and the number of questions it spent.

Before you start:

- Sign in to the dev account with the AWS CLI.
- Set `EXPECTED_ACCOUNT_ID` to the 12-digit dev account id. The wizard stops at once if you are signed in to another account.
- You need `aws`, `curl` and `python3`. Stage 6 also needs the Bruno command line tool, `bru`.

The wizard tries the copy of the current git branch; set `DEPLOYMENT_NAME=<name>` to try another copy, or `DEPLOYMENT_NAME=none` for the copy without a suffix. Then run it from the repo root:

```bash
AWS_PROFILE=<your dev profile> EXPECTED_ACCOUNT_ID=<dev account id> ./scripts/try-it.sh
```

The wizard waits for Enter after each stage, and you can stop it at any time with Ctrl-C. To run it without stops, add `--yes`, and the wizard then uses the suggested questions and answers No to the optional sync stage.

Each question the wizard sends uses one unit of the daily question cap that the whole organisation shares, and when the cap is reached the API answers 429 until midnight UTC; to see which questions count, read the [cost page](system/cost.md#daily-question-cap-spend-stop-and-monthly-budget). Stage 1 reads the cap from the deployed query Lambda and shows it. A normal run spends 8 questions: 4 in stages 2 to 4 and 4 in the Bruno run.

| Stage | What it does | PASS means |
| --- | --- | --- |
| 1 | Checks who you are signed in as and finds the API address (the `QueryApiEndpoint` output of the retrieval stack of your copy). | You are in account `EXPECTED_ACCOUNT_ID`, and the API address exists. |
| 2 | Asks a question about the docs. You can type your own. | HTTP 200, the API answered (`refused: false`) and cited at least 1 document. It also shows `index.stale`: `true` means the docs have not been synced for a while. |
| 3 | Asks "What is the capital of France?". The docs cannot answer this. | HTTP 200, `refused: true` and 0 citations. A refusal is the safe result when the docs do not hold the answer. |
| 4 | Sends one question twice. It reads the daily counter in the system state table after each call. | Both calls got HTTP 200, and the counter moved the way the code says. The API does not remove duplicates: each call spends 1 question, even for the same question. |
| 5 | Reads the audit log (`/rag/audit-retrieval`, with your suffix, the record kept of every question) for the questions of stages 2 and 3. | Both records exist. It shows each record's `traceId`, `citedUris` and a short summary of `retrievedSources` (the passages the search found). |
| 6 | Runs the Bruno collection (`bru run --env dev`). | All requests passed. The run spends 4 questions. |
| 7 | Lists every alarm whose name starts with `Rag`, with its state; this includes the alarms of other copies. | The alarms exist. The table shows which alarms fire (`ALARM`). The [alarm runbook](RUNBOOK.md) says what each alarm means. |
| 8 | Optional, asks y/N first. Starts 1 ImportSource run for GitLab and checks it every 10 seconds for up to 3 minutes. | ImportSource ended `SUCCEEDED`. The wizard prints the list of states the run went through. On a failure it also prints the error. |

Stage 8 starts the sync that copies the docs into S3. ImportSource then sends an index request, and IndexSource indexes the documents. With the source mock the run ends in time. With a real source the run can still be running when the wizard stops checking, so a FAIL that says the run is still running is expected. Read both runs as in [Run a sync](#run-a-sync) to see how they end.

Stages 1 to 7 only read from AWS, apart from the questions they spend and stage 6: the Bruno collection writes 2 feedback items, and its thumbs-down request sends 1 email. Stage 8 starts 1 ImportSource run for GitLab, and its index request starts 1 IndexSource run, `gitlab-<run name>`. The wizard never prints a secret.

## Publish the docs site to dev

In order to read the docs site in the dev account, we publish it to a private S3 bucket behind CloudFront, the AWS content delivery service. The optional stack `RagDocsStack` does this. It exists only when the flag `docsStack=true` is set, never because a `site/` folder exists, so a plain `cdk synth` is unaffected. There is no stack for the chat, because the chat runs inside Backstage as a plugin. The docs site deploys to dev only, because the production deploy accepts only `RagIngestionStack` and `RagRetrievalStack`.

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
   aws cloudformation describe-stacks --region eu-west-1 --stack-name "RagDocsStack${SUFFIX:+-$SUFFIX}" \
     --query "Stacks[0].Outputs[?contains(OutputKey,'Url')].OutputValue | [0]" --output text
   ```

To remove the stack, run `pnpm exec cdk destroy RagDocsStack-<suffix> --context docsStack=true --context deploymentName=<suffix>`. Without a suffix, run `pnpm exec cdk destroy RagDocsStack --context docsStack=true`. In dev its bucket empties itself.

## Where it lives

| Topic | Reference |
|---|---|
| Employee-readable sources only | ADR-0010 |
| Sync machines absent with no source | `infra/ingestion-stack.ts` |
| Query Lambda settings and their context keys | `contracts/query-settings.ts` |
| Stacks and what each holds | [AWS resources](system/aws-resources.md) |
| Sync flow and real-source details | [sources-and-tokens.md](sources-and-tokens.md) |
| Quick check lines test | `tests/deploy-guide.test.ts` |
| The wizard script | `scripts/try-it.sh` |
| The evaluation guide | `eval/AGENTS.md` |
| The docs stack | `DocsStack` in `infra/docs-stack.ts` |
| The flag that creates the docs stack | `docsStack=true` |
| How CloudFront reads the bucket | CloudFront Origin Access Control |
