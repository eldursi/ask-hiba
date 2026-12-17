# Deploy to a dev account from a laptop

> This page is for a laptop deploy to a dev account only. Never use it for the company account: that starts at the [deployer guide](deployer-guide.md). All other pages start at the [docs home](index.md).

A developer, or a coding agent, deploys HIBA to a dev AWS account from a laptop, and this page walks through it.
We give the copy-and-paste path first. The test steps follow, then the first-time setup of a new account, and the background comes last.

Run every command from the repo root, in 1 zsh terminal. Every step ends with a **Worked when** line that a command can check.
If a check fails, stop at that step. A guided option exists: run `scripts/try-it.sh` (see `scripts/README-try-it.md`, in the repository, not on this site).

Pick your case:

- **The stacks `RagIngestionStack` and `RagRetrievalStack` exist:** go to [Deploy](#deploy).
- **A new account:** do [First-time setup of a new account](#first-time-setup-of-a-new-account) (Steps 1 to 8), then Deploy.

---

## Deploy

Use this section when both stacks exist, for example after you pull new code.

Each deploy replaces the whole configuration. CDK does not remember the `--context` values of the last deploy.
A value that you leave out goes back to its default.
The script adds only `env`, `modelArn`, `embeddingModelArn` (only when `EMBEDDING_MODEL_ARN` is set), the alert email from `OPS_ALERT_EMAIL` and the non-answer check model, so a command without the rest of `$CTX` drops the other source, `anomalyMonitorArn` and the other settings.
A deploy without the source settings, for example, deletes the 2 sync machines (ImportSource and IndexSource). Pass the same settings every time.

1. Sign in. When a command says the credentials expired, sign in again.

   ```bash
   aws login
   export AWS_PROFILE=default AWS_REGION=eu-west-1 AWS_DEFAULT_REGION=eu-west-1
   aws sts get-caller-identity --query Account --output text
   ```

   **Worked when:** the last command prints the 12-digit account id. If CDK later says
   `Unable to resolve AWS account`, run `eval "$(aws configure export-credentials --profile default --format env)"`.

2. Set the deploy inputs. This reads the alert email from the live subscription, so you do not type it. The
   commands print the email only as `alert email loaded`.

   ```bash
   export EXPECTED_ACCOUNT_ID=$(aws sts get-caller-identity --query Account --output text)
   TOPIC=$(aws sns list-topics --query "Topics[?contains(TopicArn,'RagIngestionStack-OpsAlerts')].TopicArn | [0]" --output text)
   export OPS_ALERT_EMAIL=$(aws sns list-subscriptions-by-topic --topic-arn "$TOPIC" \
     --query "Subscriptions[?Protocol=='email'].Endpoint | [0]" --output text)
   [ "$OPS_ALERT_EMAIL" != None ] && [ -n "$OPS_ALERT_EMAIL" ] && echo "alert email loaded"
   ```

   **Worked when:** the last command prints `alert email loaded`. If it prints nothing, stop: without the email the
   deploy deletes the alert subscription.

3. Write down your settings once, as a zsh array. Use the values that the account had at its last deploy.
   Pick 1 of the 3 variants. Each sets `groundingThreshold=0.6`, the production value; without it, the stack uses the default 0.7.

   Mock sources. The mock replaces GitLab and Confluence with 2 small fake sources. It needs no token and no
   `confluenceBaseUrl`, and the stack creates no real token secret. The allowlist must name the mock project and space. The mock cannot combine with
   `syncSchedulesEnabled=true`, so you start each sync by hand.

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

   Optional mock switches: add `--context sourceMockSlowGitlab=true`, `--context sourceMockLatencyMs=<ms>` (maximum 20000),
   or `--context sourceMockRetryAfterSeconds=<s>` to the array.

   Real sources. Use only projects and spaces that every employee can read. Put each token into its secret first, as
   [Put a token into its secret](sources-and-tokens.md#put-a-token-into-its-secret) describes. Do not paste a token in the terminal.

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

   No source. Keep only the `anomalyMonitorArn` and `groundingThreshold` lines. The deploy uploads the sample corpus (see
   [What a no-source deploy gives you](#what-a-no-source-deploy-gives-you)).

   - `anomalyMonitorArn`: an account holds 1 AWS-services Cost Anomaly monitor, and the stack subscribes to the
     existing one. Without the setting, the pre-deploy checks fail with
     `the account already holds an AWS-services Cost Anomaly monitor`.
   - A source setting creates the 2 sync machines. With no source, the stack has no sync machines, by design.
   - With a GitLab project set, the deploy does not upload the sample corpus. Without the source mock, the stack creates both token secrets, also for a source with nothing configured. With the mock, it creates only the mock's 2 secrets.

   **Worked when:** `print -l -- $CTX` shows `anomalyMonitorArn=arn:aws:ce::...`, not `None`. A real-sources array has no `sourceMock` line.

4. Run the pre-deploy checks:

   ```bash
   ./scripts/deploy-dev.sh --checks $CTX
   ```

   **Worked when:** the last line is `pre-deploy checks: all checks passed`. A FAIL line has a `fix:` line under it.

5. Preview. This runs `cdk diff` and changes nothing:

   ```bash
   ./scripts/deploy-dev.sh $CTX
   ```

   **Worked when:** you read the diff and it has no surprise. Stop if it destroys or replaces a resource you did not
   expect. A missing source setting shows as the sync machines being destroyed.

6. Deploy. CDK asks before IAM or security changes; read the change and answer `y`. It takes 15 to 30 minutes.

   ```bash
   ./scripts/deploy-dev.sh --deploy $CTX
   ```

   With no terminal attached (an agent session), CDK cannot ask. After you read the Step 5 diff, add `--yes`.

7. Check the result:

   ```bash
   aws cloudformation describe-stacks --query "Stacks[?starts_with(StackName,'Rag')].[StackName,StackStatus]" --output text
   aws stepfunctions list-state-machines --query "stateMachines[].name" --output text
   ```

   **Worked when:** both stacks show `UPDATE_COMPLETE` (`CREATE_COMPLETE` on a first deploy). With a source set, the second command lists
   the ImportSource and IndexSource machines (`ImportSourceMachine...` and `IndexSourceMachine...` in AWS). Then run the [Test](#test) steps.

### If step 6 fails with "Cannot update export ... in use by RagRetrievalStack"

The full message is `Cannot update export RagIngestionStack:ExportsOutputRef<name> as it is in use by RagRetrievalStack`.
It appears when the change replaces a `RagIngestionStack` resource that `RagRetrievalStack` reads, for example SystemStateTable
(CDK id `FreshnessTable`) after a key change. CloudFormation refuses the change and rolls `RagIngestionStack` back. Nothing changed.
Deploying the stacks in another order does not help, because `RagRetrievalStack` depends on
`RagIngestionStack` and the ingestion stack always deploys first.

Dev only. In the company account, stop and report (section 6 of the [deployer guide](deployer-guide.md)).

1. Check the Spend stop. A replaced SystemStateTable starts without it:

   ```bash
   SYSTEM_STATE_TABLE=$(aws cloudformation describe-stack-resources --stack-name RagIngestionStack \
     --query "StackResources[?ResourceType=='AWS::DynamoDB::Table' && contains(LogicalResourceId,'FreshnessTable')].PhysicalResourceId" --output text)
   aws dynamodb get-item --table-name "$SYSTEM_STATE_TABLE" --key '{"pk":{"S":"spend-stop"}}'
   ```

   **Worked when:** the get-item command prints nothing (no Spend stop is set). If it prints an engaged item, set the Spend stop again after
   step 3 ([RUNBOOK.md](RUNBOOK.md), "Spend stop").

2. Delete `RagRetrievalStack`. This removes the import. It also deletes the query API, the conversation and feedback
   tables, and the `/rag/audit-retrieval` log group. `RagIngestionStack` keeps the corpus and the Knowledge Base.

   ```bash
   aws cloudformation wait stack-rollback-complete --stack-name RagIngestionStack
   aws cloudformation delete-stack --stack-name RagRetrievalStack
   aws cloudformation wait stack-delete-complete --stack-name RagRetrievalStack
   ```

3. Run steps 4 to 7 again with the same `$CTX`.

   **Worked when:** both stacks show `UPDATE_COMPLETE` or `CREATE_COMPLETE`. The API URL is new: read it again
   ([Test, Quick check](#quick-check)), and update the Bruno `baseUrl` and any Backstage `rag.apiBaseUrl`.

### Go back to no source

A deploy with the anomaly monitor only destroys the 2 sync machines.

```bash
CTX=(
  --context anomalyMonitorArn=$(aws ce get-anomaly-monitors --region us-east-1 \
    --query "AnomalyMonitors[?MonitorType=='DIMENSIONAL' && MonitorDimension=='SERVICE'].MonitorArn | [0]" --output text)
  --context groundingThreshold=0.6
)
./scripts/deploy-dev.sh $CTX
./scripts/deploy-dev.sh --deploy $CTX
```

**Worked when:** `aws stepfunctions list-state-machines --query "stateMachines[].name" --output text` lists no ImportSource or IndexSource machine.

### Roll back a bad deploy

This section redeploys `RagRetrievalStack` from the last good commit when `/query` behaves badly after a deploy.
We roll back the answering stack only: for the corpus and the ingestion state, fix the source and start a sync again
([RUNBOOK.md](RUNBOOK.md), "Rollback").

1. Find the last good commit and check it out:

   ```bash
   git log --oneline -10
   git switch --detach <last-good-commit>
   pnpm install --frozen-lockfile
   ```

2. Preview, then deploy only `RagRetrievalStack` with the same `$CTX`. The `--exclusively` flag tells CDK not to
   deploy `RagIngestionStack`, on which it depends.

   ```bash
   DEPLOY_STACKS=RagRetrievalStack ./scripts/deploy-dev.sh $CTX --exclusively
   DEPLOY_STACKS=RagRetrievalStack ./scripts/deploy-dev.sh --deploy $CTX --exclusively
   ```

3. Run the [quick check](#quick-check), then go back to the default branch:

   ```bash
   git switch main
   ```

**Worked when:** the quick check prints `QUICK CHECK OK`. If the deploy fails, stop and report the first error.

---

## Test

Run the quick check after each deploy. Run the Bruno collection and a sync when you changed query or sync code.

### Quick check

The check asks 2 questions that count against the daily question cap (default 40). Run it once.
With the mock, run [A sync](#a-sync) first, so that the mock pages are in the index.

1. Set the 2 questions. The default grounded question is about the sample corpus, which the deploy does not upload
   when a GitLab project or the mock is set. With the mock, use these:

   ```bash
   export RAG_QUICK_CHECK_GROUNDED_Q="How long is each team on call?"
   export RAG_QUICK_CHECK_OUT_OF_CORPUS_Q="What is the capital of France?"
   ```

   With real sources, use a question your indexed corpus answers and 1 it certainly does not. With no source, leave
   both unset.

2. Read the API URL and run the check.

   ```bash
   export RAG_BASE_URL=$(aws cloudformation describe-stacks --region eu-west-1 --stack-name RagRetrievalStack \
     --query "Stacks[0].Outputs[?starts_with(OutputKey,'QueryApiEndpoint')].OutputValue | [0]" --output text)
   pnpm run quick-check
   ```

   **Worked when:** the output ends with the lines below. The numbers after `citations=` and `latencyMs=`
   can differ. A repository test checks these lines against the quick check script.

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

Left unset against a real corpus, 2 checks fail (not refused, citations), because the document was never indexed.
The `grounded answer is NOT refused` line then says "the endpoint ANSWERED and chose to refuse, so the deploy works" and says the corpus most likely cannot answer this question.
The mock content is:

- GitLab `README.md`: "The team ships every Tuesday". GitLab `docs/onboarding.md`: laptop on day 1, buddy for 2 weeks.
- Confluence "Engineering overview": 4 teams. Confluence "On-call rota": each team is on call 1 week at a time.

Any other result means a real fault. The common ones are these:

- A transport error or a `status=404`: the URL is wrong or the stack is not ready.
- A `status=429`: the Daily question cap is spent. Wait for the next UTC day.
- A `status=403`: something in front of the API refuses the request. Report it. API Gateway itself
  has no IP allowlist, so a 403 with no body comes from a proxy in front of it.
- `grounded answer is NOT refused` fails with "the endpoint ANSWERED and chose to refuse": the index holds no page that answers
  the question. For the sample corpus, the Knowledge Base ingestion job (Step 13) did not complete. For a source, no sync completed.
- A `status=502` with a `traceId` on the envelope line: the API ran and a step failed. The audit record for that
  `traceId` names the step in `errorKind` and the cause in `errorDetail`:

  ```bash
  aws logs filter-log-events --region eu-west-1 --log-group-name /rag/audit-retrieval \
    --filter-pattern '"<traceId>"' --query "events[].message" --output text
  ```

  A `*/backend-unavailable` kind, for example `generation/backend-unavailable` with "Bedrock is unable to process
  your request.", is a temporary AWS fault: run the check again. Any other kind, or the same kind again: report the record.
- A `status=502` with no `traceId`: the query Lambda did not start. Read its log and report the first error line:

  ```bash
  QUERY_FN=$(aws lambda list-functions --region eu-west-1 \
    --query "Functions[?contains(FunctionName,'QueryFn')].FunctionName | [0]" --output text)
  LOG_GROUP=$(aws lambda get-function-configuration --region eu-west-1 --function-name "$QUERY_FN" \
    --query LoggingConfig.LogGroup --output text)
  aws logs tail "$LOG_GROUP" --region eu-west-1 --since 30m | grep -i error
  ```

- Different `FAIL` lines: report the full output.

### Bruno

1. Put the API URL in the dev environment. Keep the trailing slash. Do not commit the file.

   ```bash
   echo "$RAG_BASE_URL"
   ${EDITOR:-nano} bruno/rag-system/environments/dev.bru
   ```

   **Worked when:** `baseUrl` in `dev.bru` equals the printed URL.

2. Run the collection. It uses 4 questions of the daily cap.

   ```bash
   cd bruno/rag-system && bru run --env dev; cd ../..
   ```

   **Worked when:** every request passes. With the mock, the grounded and identifier requests ask about the sample pages,
   so they can fail. That is expected.

### A sync

A sync needs a source. ImportSource reads 1 source and sends an index request to a queue. The queue starts IndexSource,
which runs as `<source>-<run name>`. [Sources and tokens](sources-and-tokens.md#how-the-sync-flows) describes the flow and the real-source details.

1. Start ImportSource for GitLab with a named run.

   ```bash
   RUN="manual-$(date -u +%Y%m%dT%H%M%SZ)"
   IMPORT_SM=$(aws stepfunctions list-state-machines \
     --query "stateMachines[?contains(name,'ImportSourceMachine')].stateMachineArn" --output text)
   INDEX_SM=$(aws stepfunctions list-state-machines \
     --query "stateMachines[?contains(name,'IndexSourceMachine')].stateMachineArn" --output text)
   aws stepfunctions start-execution --state-machine-arn "$IMPORT_SM" \
     --name "$RUN" --input '{"source":"gitlab"}'
   ```

   **Worked when:** the command prints an `executionArn`.

2. Check both runs. Run this again until both print `SUCCEEDED`.

   ```bash
   aws stepfunctions describe-execution --query status --output text \
     --execution-arn "${IMPORT_SM/:stateMachine:/:execution:}:$RUN"
   aws stepfunctions describe-execution --query status --output text \
     --execution-arn "${INDEX_SM/:stateMachine:/:execution:}:gitlab-$RUN"
   ```

   **Worked when:** both lines print `SUCCEEDED`. `RUNNING` means wait. `ExecutionDoesNotExist` for IndexSource
   while ImportSource runs also means wait. `FAILED` means stop and read [RUNBOOK.md](RUNBOOK.md).

3. Repeat step 1 with a new `RUN` and the input `{"source":"confluence"}`. The IndexSource run is then `confluence-$RUN`.

---

## First-time setup of a new account

A fresh clone and a new dev AWS account need a one-time setup, and a coding agent or a person can follow it from top to bottom.
Steps 1 to 8 prepare the machine and the account. Steps 9 to 12 then deploy with the [Deploy](#deploy) commands, and Steps 13 to 15 prove that the deploy works.

A step marked HUMAN ONLY needs a person with AWS admin rights. Report any point where you had to guess, ask or read code.

### Roles

| Role | Does | Does not |
|---|---|---|
| **Developer** (the developer machine, with dev AWS access) | Implements the tickets, runs measurements, pushes the code, and deploys to a dev account. | Deploy to a new account that a Deployer sets up. |
| **Deployer** (this guide, dev account only) | Configures and deploys to a dev account from a fresh clone. The company account starts at the [deployer guide](deployer-guide.md). | Edit code, tests, infrastructure, scripts or docs. |

The deployer stops and reports when a step fails and the fix needs a code change. The report holds the step
number, the command and its full output, and the developer makes the fix.

The deployer also stops and reports when the guide leaves it to guess, to ask, or to read code. Each
such point becomes a fix in this guide.

### Deployer-editable settings

The deployer edits no file in the repository. Instead, it sets the values below as environment variables or as
`--context key=value` arguments to `./scripts/deploy-dev.sh`, and nothing else is edited.

| Setting | Where it goes | Value | Where to get it |
|---|---|---|---|
| `expectedAccountId` | `EXPECTED_ACCOUNT_ID`, or `--context expectedAccountId=...` | The 12-digit id of the new account. | The person with AWS admin rights. |
| `opsAlertEmail` | `OPS_ALERT_EMAIL`, or `--context opsAlertEmail=...` | The address that receives alarms. | The person with AWS admin rights. |
| Model profile id | `MODEL_PROFILE_ID` | Leave unset. The script default is the `eu.` profile of Claude Haiku 4.5. | Do not change it unless the Developer says so. |
| Embedding model ARN | `EMBEDDING_MODEL_ARN` | Leave unset. Dev takes `embeddingModelArn` from `cdk.json` (Titan Text Embeddings V2). A different value replaces the Knowledge Base. | Nothing to do. |
| Model ARN | `MODEL_ARN` | Leave unset. The script reads the `eu.` profile ARN from Bedrock; CDK makes the tagged copy. | Nothing to do (Step 7). |
| `dailyCap` | `--context dailyCap=N` | Daily limit of questions; every question counts. Default 40. | Leave unset unless the person with AWS admin rights gives a number. |
| AWS profile | `AWS_PROFILE` | The profile for the new account. | The person with AWS admin rights. |
| `anomalyMonitorArn` (optional) | `--context anomalyMonitorArn=...` | The ARN of the account's existing AWS-services Cost Anomaly monitor. | Only when the Step 9 pre-deploy checks FAIL on the anomaly check; its `fix:` line prints the value. Effect: the stack subscribes OpsAlerts to that monitor and creates none. |

The settings below are optional and belong after this guide. Set each one only when the person with AWS admin rights asks:

- `apiProtection=secret-header`: the API refuses requests without the shared secret header.
  Steps under "After this guide".
- `conversationWindowTurns=N` (1 to 20, default 6): how many of the latest turns a follow-up session keeps
  and sends to the model. A larger window costs more per follow-up question.
- `--context refusalAlarmCount=N` (1 to 100, default 3) and `--context refusalAlarmMinutes=N` (1 to 1440, default 15):
  the alarm emails when N questions are refused within that many minutes, however many were answered.
- `evalSchedule=<EventBridge schedule expression>`, for example `rate(1 day)`: a scheduled
  evaluation run through `/query`. Each run asks every evaluation case, so it can spend the
  whole Daily question cap. Unset means no schedule. In `secret-header` mode its requests get 403.
- `rerankerModelArn=<foundation-model ARN in eu-central-1>`: it adds
  a Rerank step, which sends the question and the retrieved passages to eu-central-1, the only EU
  Region with Rerank. The deploy-time model Region check does not resolve this ARN yet. A production config refuses any other Region.
- `guardrailTier=standard`: the input-output guardrail uses the Standard tier and the EU guardrail profile
  `eu.guardrail.v1:0`, so its check can run in another EU Region. Unset means `classic`. The grounding
  guardrail is always Standard through that profile, whatever this value is.
- `embeddingModelArn=<foundation-model ARN in eu-west-1>`: the model that turns text into vectors.
  Dev takes it from `cdk.json`, which holds Titan Text Embeddings V2; `EMBEDDING_MODEL_ARN` overrides it for `scripts/deploy-dev.sh`. Production requires it in `deployment/production.json`, with no default in the code. Cannot change in place: a change later replaces the
  Knowledge Base and every document must be indexed again. The model must output 1024 dimensions.

The first deploy of a new account sets no `gitlabProjects`, `confluenceSpaces`, `env=prod` or other context value.
Sources must be employee-readable. The setting `apiProtection` stays at its default `none` for this guide, because the quick check sends no
secret header. Production deploys run only in GitLab CI.

Account conventions for a dev account:

- **DEPLOYER-FILL: account conventions.** Tags, name prefixes, KMS keys, log retention, the permissions boundary and the CDK bootstrap qualifier: none apply to a dev account. Report any that you meet. For the company account, section 2 of the [deployer guide](deployer-guide.md) answers these.
- **DEPLOYER-FILL: alert destination.** 1 email address from the person with AWS admin rights. The company account answers this in section 2 of the [deployer guide](deployer-guide.md).
- **DEPLOYER-FILL: CI.** This guide does not use CI. The company account uses CI as sections 2 and 4 of the [deployer guide](deployer-guide.md) describe.

### What a no-source deploy gives you

A deploy with no GitLab project uploads a small sample corpus (`sample-corpus/`)
to the corpus bucket. Nothing indexes it when no source exists, so Step 13 starts 1 Knowledge Base ingestion job
by hand. After that job, `/query` answers questions about the sample pages.

Because no sync has run, every answer reports the index age as unknown (`updatedAt: null`, `stale: true`).
Real answers need a configured source and 1 completed sync: see
[Deploy](#deploy), Step 3, "Real sources".

## Part 1: Prepare the machine

### Step 1: Clone the default branch

```bash
git clone <REPO-URL>
cd rag-system
```

`<REPO-URL>` comes from the person with AWS admin rights.

**Worked when:** `ls scripts/deploy-dev.sh scripts/toolchain-check.sh` lists both files.

### Step 2: Check the toolchain

```bash
./scripts/toolchain-check.sh
```

Each FAIL line prints its fix. If the only FAIL is `cdk`, run `pnpm install --frozen-lockfile` and run
the toolchain check again.

**Worked when:** the toolchain check exits 0 and prints no `FAIL` line.

### Step 3: Run the checks

Run these one at a time. They do not touch AWS.

```bash
pnpm install --frozen-lockfile
pnpm run check
zensical build --strict
```

**Worked when:** all 3 commands exit 0. Record the test count that `pnpm run check` prints.

## Part 2: Prepare the account

### Step 4: Sign in to the new account

Sign in as in [Deploy](#deploy), Step 1, with `AWS_PROFILE=<PROFILE>` for the new account.

The deploying principal needs broad create rights (CloudFormation, IAM, S3, Bedrock, DynamoDB,
Lambda, API Gateway, Step Functions, Secrets Manager, SNS, Budgets). For a dev account an
AWS admin role is simplest. A least-privilege deploy policy is an open item.

**Worked when:** `aws sts get-caller-identity --query Account --output text` prints the 12-digit account id that the person with AWS admin rights gave you.

### Step 5: Set the deploy inputs

A new account has no alert subscription to read, so type the values:

```bash
export EXPECTED_ACCOUNT_ID=<12-digit account id from the person with AWS admin rights>
export OPS_ALERT_EMAIL=<alert address from the person with AWS admin rights>
```

Use the same values in every later command. The script reads these variables when you pass no
`--context` argument. It passes `OPS_ALERT_EMAIL` on to CDK as `--context opsAlertEmail=...`, because CDK
ignores the variable. If you also pass `--context opsAlertEmail=...` with a different value, the script stops
before CDK and names both settings. It never prints the address.

**Worked when:** `echo "$EXPECTED_ACCOUNT_ID $OPS_ALERT_EMAIL"` prints both values.

### Step 6: HUMAN ONLY: Bedrock model access and the Anthropic use case

The person with AWS admin rights does this in the AWS console. An agent cannot.

1. Sign in to the new account. Select region **Europe (Ireland) eu-west-1**.
2. Open **Amazon Bedrock**, then **Model catalog**.
3. Submit the Anthropic use case form once for the account (Model catalog, Anthropic), unless the organization already submitted it.
4. Open **Claude Haiku 4.5** in the playground and send 1 message. Serverless models need no access request, but the
   first call starts the model's AWS Marketplace subscription for the account. Titan Text Embeddings V2 is an Amazon model and needs neither step.
5. Wait until both models are available. The subscription can take up to 15 minutes.

Without both models, the Knowledge Base cannot be created and every answer fails.

**Worked when:** this command prints `AUTHORIZED AVAILABLE AVAILABLE` for each of the 2 model ids:

```bash
aws bedrock get-foundation-model-availability --region eu-west-1 --model-id anthropic.claude-haiku-4-5-20251001-v1:0 \
  --query '[authorizationStatus,entitlementAvailability,agreementAvailability.status]' --output text
aws bedrock get-foundation-model-availability --region eu-west-1 --model-id amazon.titan-embed-text-v2:0 \
  --query '[authorizationStatus,entitlementAvailability,agreementAvailability.status]' --output text
```

The pre-deploy checks in Step 9 check the use case too.

### Step 7: The tagged model profile (CDK makes it)

Model calls through the plain `eu.` profile carry no `project` tag, so the budget cannot see their
spend. `RagRetrievalStack` fixes this itself by copying the `eu.` profile into an application
inference profile (a copy of a model profile that carries your own tags) with the tag
`project=rag-system`. There is nothing to do here, and you must not create a profile by hand.

After the first deploy (Step 11), check the copy. Its name is `RagRetrievalStack-generation-<hash>`:

```bash
aws bedrock list-inference-profiles --region eu-west-1 --type-equals APPLICATION
aws bedrock list-tags-for-resource --region eu-west-1 --resource-arn <the RagRetrievalStack-generation-... ARN> --query "tags[?key=='project'].value" --output text
```

**Worked when:** the second command prints `rag-system`.

### Step 8: Bootstrap the CDK

```bash
pnpm exec cdk bootstrap aws://$EXPECTED_ACCOUNT_ID/eu-west-1
```

Bootstrap creates IAM roles, so it needs AWS admin rights. Apply the bootstrap qualifier from the
account conventions above, if any. Bootstrap is once per account and Region.

**Worked when:** this command prints `CREATE_COMPLETE` or `UPDATE_COMPLETE`:

```bash
aws cloudformation describe-stacks --stack-name CDKToolkit --region eu-west-1 --query "Stacks[0].StackStatus" --output text
```

## Part 3: Deploy

### Step 9: Run the pre-deploy checks

First set `CTX` with the "No source" variant of [Deploy](#deploy), Step 3. In a new account that holds no
AWS-services Cost Anomaly monitor, the `anomalyMonitorArn` line resolves to `None`. Leave that line out, because the
stack would pass `None` on as the monitor ARN:

```bash
CTX=(
  --context groundingThreshold=0.6
)
```

Then run `./scripts/deploy-dev.sh --checks $CTX` ([Deploy](#deploy), Step 4). The script reads the inputs from Step 5. It prints one `PASS`, `FAIL` or `WARN` line per check,
with a `fix:` line under each FAIL. All checks are reads except 1 model probe per model:

- The lifecycle check reads `aws bedrock get-foundation-model` for each base model. A `LEGACY` model
  is a FAIL: Bedrock can refuse it even when its availability says `AVAILABLE`. The fix is to choose
  an ACTIVE model and deploy with `MODEL_PROFILE_ID=eu.<model>`.
- The probe sends 1 `aws bedrock-runtime converse` call with `maxTokens` 1 to the inference profile.
  It costs about 1 output token. A refused call is a FAIL that shows the Bedrock message.
- If the account forbids model calls, set `CHECKS_SKIP_MODEL_PROBE=1`. The probe line is then a `WARN`.
- The anomaly check reads `aws ce get-anomaly-monitors`. An account holds only 1 AWS-services Cost
  Anomaly monitor. If one exists and neither `anomalyMonitorArn` nor `organizationManagementAccount=true`
  is set, the check is a FAIL. The fix line prints the flag to use. If the role cannot call Cost
  Explorer, the line is a `WARN`.
- The alert check finds the `OpsAlerts` topic. Before the first deploy it is a `PASS` ("first
  deploy"). After it, the line is a `WARN` until the person with AWS admin rights confirms the email (Step 12).

**Worked when:** the last line is `pre-deploy checks: all checks passed` and the exit code is 0. Each model
shows a `lifecycle ACTIVE` line and a `probe of ... answered` line. One `WARN` for the cost-allocation
tag is expected before the first deploy. After the first deploy the same line is a `FAIL` until
Step 14 is done. The anomaly line is a `PASS` (or a `WARN` when Cost Explorer is denied),
and a `FAIL` only when the account already holds a monitor and none is configured.

### Step 10: Preview

Run the preview, `./scripts/deploy-dev.sh $CTX` ([Deploy](#deploy), Step 5). With no flag, the script runs `cdk diff` and creates nothing.
If Step 9 told you to pass an existing monitor, add it to every `deploy-dev.sh` command through `CTX`.

**Worked when:** it prints the model Region check, then a list of resources to create. Stop if the
list shows a stack other than `RagIngestionStack` or `RagRetrievalStack`, or any resource it replaces
or destroys. In a new account there is nothing to replace.

### Step 11: Deploy. HUMAN ONLY: approve the security prompt

Run the deploy, `./scripts/deploy-dev.sh --deploy $CTX` ([Deploy](#deploy), Step 6). The script runs the pre-deploy checks again and stops on a FAIL. Then it deploys with
`--require-approval any-change`. CDK pauses and asks before it creates IAM or security changes. The
Deployer reads the change and answers `y`. An agent must not answer for the Deployer. The `--yes` rule in Deploy, Step 6 applies.

The deploy takes 15 to 30 minutes. If it fails, read the first error and check both stack states.
Resolve any rollback or retained-resource issue before you retry. Stop and report if the recovery is unclear.

**Worked when:** both commands print `CREATE_COMPLETE`:

```bash
aws cloudformation describe-stacks --stack-name RagIngestionStack --region eu-west-1 --query "Stacks[0].StackStatus" --output text
aws cloudformation describe-stacks --stack-name RagRetrievalStack --region eu-west-1 --query "Stacks[0].StackStatus" --output text
```

### Step 12: HUMAN ONLY: confirm the alert email

AWS sends a subscription confirmation to `OPS_ALERT_EMAIL`. The person with AWS admin rights opens the email and clicks the
link. Until then the alarms have nowhere to go.

**Worked when:** this command prints a subscription ARN and not `PendingConfirmation`:

```bash
aws sns list-subscriptions --region eu-west-1 --query "Subscriptions[?Endpoint=='$OPS_ALERT_EMAIL'].SubscriptionArn" --output text
```

## Part 4: Prove it

### Step 13: Index the sample corpus, then run the quick check

First, start 1 Knowledge Base ingestion job for the sample corpus and wait until it completes (1 to 3 minutes):

```bash
aws cloudformation list-stack-resources --region eu-west-1 --stack-name RagIngestionStack \
  --query "StackResourceSummaries[?ResourceType=='AWS::Bedrock::KnowledgeBase'].[LogicalResourceId,PhysicalResourceId]" --output table
```

Set `KB` to the Knowledge Base ID from this stack. List its data sources, then set `DS` to the GitLab
data source ID. Stop if either list has no match or the correct target is unclear.

```bash
KB="<knowledge-base-id>"
aws bedrock-agent list-data-sources --region eu-west-1 --knowledge-base-id "$KB" \
  --query 'dataSourceSummaries[].[name,dataSourceId]' --output table
DS="<gitlab-data-source-id>"
JOB=$(aws bedrock-agent start-ingestion-job --region eu-west-1 --knowledge-base-id "$KB" \
  --data-source-id "$DS" --query ingestionJob.ingestionJobId --output text)
aws bedrock-agent get-ingestion-job --region eu-west-1 --knowledge-base-id "$KB" --data-source-id "$DS" \
  --ingestion-job-id "$JOB" --query 'ingestionJob.[status,statistics]'
```

Run the last command again until the status is `COMPLETE`. Then run the [quick check](#quick-check) once.

**Worked when:** the ingestion job status is `COMPLETE`, `numberOfNewDocumentsIndexed` is 11 and
`numberOfDocumentsFailed` is 0, and the quick check prints `QUICK CHECK OK`.

### Step 14: HUMAN ONLY: activate the cost-allocation tag

The budget filters on the `project` tag. Until the tag is active, the budget matches no spend and
protects nothing. Only the AWS Organizations management account, or a standalone account,
can activate it.

1. Open **Billing and Cost Management**, then **Cost allocation tags**, then **User-defined**.
2. Select `project`, then **Activate**.

The CLI does the same:
`aws ce update-cost-allocation-tags-status --region us-east-1 --cost-allocation-tags-status TagKey=project,Status=Active`.

If it answers "Tag keys not found: project", the tag key has not reached Billing yet. That takes up
to 24 hours after the first tagged resource exists. Try again the next day. After activation, allow
up to 24 hours more before tagged spend appears.

**Worked when:** this command prints `Active` (run it after the delay):

```bash
aws ce list-cost-allocation-tags --tag-keys project --region us-east-1 --query "CostAllocationTags[0].Status" --output text
```

### Step 15: Record the result

Report to the developer, for each of Steps 1 to 14: the date, the command and its output. List every
point where you had to guess, ask a question or read code. Write "none" if there was no such point.

**Worked when:** the report has an entry for every step and the guess list.

---

## Background, limits and trade-offs

### Rules that protect the account

- The dev deploy script is the only deploy path. Do not run `cdk deploy` or
  `pnpm run deploy:production` yourself.
- Production deploys run only in GitLab CI. Do not set `GITLAB_CI`.
- Deploy only `RagIngestionStack` and `RagRetrievalStack`. The script names them. Never use `--all`.
  The optional docs stack is the 1 exception, and it also goes through the script (see "Publish the docs site").
- Use a dev or sandbox account. Do not index company data in it.
- The dev account can hold another project's stacks (`IngestionStack`, `AgentStack`, `AuthStack`, `WebStack` and `DocsStack`). Deploy or destroy only the `Rag*` stacks, and never touch the others.
- Everything deploys to eu-west-1. The code refuses any other region.

### Why `deploy-dev.sh` is the only laptop path

`RagRetrievalStack` needs `modelArn` on every deploy, or the query Lambda fails at cold start
(`missing required env var: MODEL_ARN`). `./scripts/deploy-dev.sh` always passes it, and it passes extra
`--context key=value` arguments on to CDK. The query Lambda settings and the stacks are listed in
[Where it lives](#where-it-lives).

### When something goes wrong

| What you see | Meaning | Action |
|---|---|---|
| Pre-deploy checks `FAIL` | An account input is missing. | Run the `fix:` line, or report if it needs the person with AWS admin rights. |
| `Unable to resolve AWS account` | No usable credentials. | Step 4. |
| `Environment ... has not been bootstrapped` | Step 8 ran against another account. | Run Step 8 again. |
| The diff shows a replace or destroy | You are not in an empty account. | Stop. Check Step 4. |
| Deploy fails on a Bedrock resource | Model access is missing. | Step 6, then run Step 11 again. |
| `Cannot update export ... in use by RagRetrievalStack` | A replaced resource is still imported. | [The recovery above](#if-step-6-fails-with-cannot-update-export-in-use-by-ragretrievalstack). |
| A fix needs a code change | Outside the deployer role. | Stop and report. |

If the account, the region, the stack list or the diff is not what you expect, stop before you run
`--deploy`.

### What it costs

The guards are described in the [runbook](RUNBOOK.md): the [Spend stop](RUNBOOK.md#spend-stop-blocks-all-query-spend) holds the budgets, and [Cost cap](RUNBOOK.md#cost-cap) holds the Daily question cap.
The monthly budget works only after Step 14. Until the tag is active, nothing sets the Spend stop.

### Tear down

Follow [RUNBOOK.md](RUNBOOK.md), "Teardown (dev)": set each data source to keep its data, delete the S3 Vectors
index, destroy the 2 stacks, then delete the 2 log groups that come back. Never destroy a stack that holds real data.

### After this guide

- Backstage. Install the 2 Backstage plugins with
  the README at `frontend/packages/backstage-plugin-rag/README.md`. Set `rag.apiBaseUrl` to the
  `QueryApiEndpoint` output. To check the plugins first, run `pnpm install --frozen-lockfile` in
  `frontend/`, then `pnpm run test && pnpm run pack:check`.
- Optional: the secret header. Do this only when the person with AWS admin rights asks for it. The
  steps, the 403 effect on the quick check and the rotation are in [RUNBOOK.md](RUNBOOK.md), "API protection secret".
- Sources and tokens. The Owner decides which employee-readable sources to connect.
  Tokens go into Secrets Manager only, through a file, never as a command argument:
  see [sources-and-tokens.md](sources-and-tokens.md), "Put a token into its secret".
  [Deploy](#deploy), Step 3, has the deploy settings. With real sources the 2 sync machines exist; a GitLab project also turns the sample corpus off.
  Their schedules stay off until `--context syncSchedulesEnabled=true`; set it only after a manual sync with real tokens completes.
- Production. Follow the [deployer guide](deployer-guide.md).
- Access. A green deploy is not a decision to open access. The checks before access opens are in
  [checks-before-access.md](checks-before-access.md), "Checks before access opens".

### Test MCP gateway (optional)

A test MCP gateway lets an AI agent (Claude Code, Cursor, Kiro) ask HIBA through the tool `ask_the_docs`.

1. Add it: `./scripts/deploy-dev.sh --deploy $CTX --context mcpGateway=true`. Pass your `$CTX` too: each deploy replaces the whole configuration ([Deploy](#deploy)).
2. Read the MCP URL from the stack output whose key starts with `McpGatewayGatewayUrl` in `RagRetrievalStack`.
3. Add the URL to Cursor (`.cursor/mcp.json`) or Kiro (`.kiro/settings/mcp.json`) as a remote MCP server.
4. Remove it: deploy again with `$CTX` and without the flag.

To connect a tool, see [Use HIBA from an AI coding tool](connect-ai-coding-tool.md).
Anyone with the URL can ask (no sign-in), the same as the API URL. A production build refuses the flag.

### Publish the docs site (S3 and CloudFront)

The optional stack `RagDocsStack` exists only when the explicit flag `docsStack=true` is set, never
because a build folder exists, so a plain `cdk synth` is unaffected. It serves a private S3 bucket through
CloudFront Origin Access Control. There is no hosted chat UI: the chat runs only inside Backstage.
The docs site deploys to dev only: the production deploy accepts only `RagIngestionStack` and `RagRetrievalStack`.

1. Build the site into `site/`. With the flag set and no `site/` folder, synth fails.

   ```bash
   zensical build --strict
   ```

2. Preview, then deploy only `RagDocsStack` through the dev script. Pass your `$CTX` too, because the pre-deploy
   checks read `anomalyMonitorArn` from it.

   ```bash
   DEPLOY_STACKS=RagDocsStack ./scripts/deploy-dev.sh $CTX --context docsStack=true
   DEPLOY_STACKS=RagDocsStack ./scripts/deploy-dev.sh --deploy $CTX --context docsStack=true
   ```

3. Read the site URL:

   ```bash
   aws cloudformation describe-stacks --region eu-west-1 --stack-name RagDocsStack \
     --query "Stacks[0].Outputs[?contains(OutputKey,'Url')].OutputValue | [0]" --output text
   ```

To remove the stack, run `pnpm exec cdk destroy RagDocsStack --context docsStack=true`. In dev its bucket empties itself.

### Where it lives

The prose above keeps names to a minimum. These are the exact references.

| Topic | Reference |
|---|---|
| Employee-readable sources only | ADR-0010 |
| Unauthenticated API and no IP allowlist | ADR-0019 |
| Secret header protection | ADR-0020 |
| Cost-allocation tag and budget | ADR-0018 |
| Conversation window | D-273 |
| Guardrail tier | D-291 |
| Index age unknown with no source | D-206 |
| Test MCP gateway | D-207 |
| Sync machines absent with no source | `infra/ingestion-stack.ts` |
| Query Lambda settings and their context keys | `contracts/query-settings.ts` |
| Stacks and what each holds | [services.md](system/services.md) |
| Sync flow and real-source details | [sources-and-tokens.md](sources-and-tokens.md) |
| Quick check lines test | `tests/deploy-guide.test.ts` |

All pages: [docs home](index.md).
