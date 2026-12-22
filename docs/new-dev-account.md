# Set up a new dev account

!!! warning "Dev accounts only"
    These steps set up a new dev AWS account. Never use them for the company account, which is deployed from the [deployment guide](deployer-guide.md).

If you are new to the code, read [Developer getting started](developer-getting-started.md) first: it covers the clone, the toolchain and the checks.

In order to deploy HIBA to a new dev AWS account from a fresh clone, we do a one-time setup: we prepare the machine and the account first, then deploy, and last we index the sample corpus and check that the deploy answers. A coding agent or a person can follow the steps from top to bottom, and together they cover the whole first deploy. Some steps link to [Update the dev account](deploy-dev-from-a-laptop.md) for the detail of a command, and that guide also holds the rules that protect the account, which apply here too. After the first deploy, each later deploy follows Update the dev account alone.

Run every command from the repo root, in one zsh terminal. Every step gives a result that a command can check, and a step marked HUMAN ONLY needs a person with AWS admin rights. Report any point where you had to guess, ask or read code.

## Who does what

A Developer implements tickets, runs measurements, pushes the code and deploys to a dev account. An Owner (or an agent running a config-only setup) follows these steps to configure and deploy to a dev account from a fresh clone, without editing code, tests, infrastructure, scripts or docs. The company account starts at the [deployment guide](deployer-guide.md).

Stop and report when a step fails and the fix needs a code change, or when the steps leave you to guess, ask or read code. The report holds the step number, the command and its full output, and the Developer then makes the fix.

## Settings you set

This setup edits no file in the repository, setting the values below as environment variables or as `--context key=value` arguments to `./scripts/deploy-dev.sh`.

| Setting | Where it goes | Value | Where to get it |
|---|---|---|---|
| `expectedAccountId` | `EXPECTED_ACCOUNT_ID`, or `--context expectedAccountId=...` | The 12-digit id of the new account. | The person with AWS admin rights. |
| `opsAlertEmail` | `OPS_ALERT_EMAIL`, or `--context opsAlertEmail=...` | The address that receives alarms. | The person with AWS admin rights. |
| Model profile id | `MODEL_PROFILE_ID` | Leave unset. The script default is the `eu.` profile of Claude Haiku 4.5. | Do not change it unless the Developer says so. |
| Embedding model ARN | `EMBEDDING_MODEL_ARN` | Leave unset. Dev takes `embeddingModelArn` from `cdk.json` (Titan Text Embeddings V2). A different value replaces the Knowledge Base. | Nothing to do. |
| Model ARN | `MODEL_ARN` | Leave unset. The script reads the `eu.` profile ARN from Bedrock; CDK makes the tagged copy. | Nothing to do (verified in Step 11). |
| `dailyCap` | `--context dailyCap=N` | Daily question cap; every question counts. Unset, the code default applies ([configuration reference](deploy/configuration-reference.md#required-context-keys)). | Leave unset unless the person with AWS admin rights gives a number. |
| AWS profile | `AWS_PROFILE` | The profile for the new account. | The person with AWS admin rights. |
| `anomalyMonitorArn` (optional) | `--context anomalyMonitorArn=...` | The ARN of the account's existing AWS-services Cost Anomaly monitor. | Only when the pre-deploy checks in Step 8 FAIL on the anomaly check; its `fix:` line prints the value. The stack subscribes `OpsAlerts` to that monitor and creates none. |

The first deploy of a new account sets no source (`gitlabProjects`, `confluenceSpaces`) and sets only `groundingThreshold=0.6`, as Step 8 shows. We run production deploys only in GitLab CI, so this setup never sets `env=prod`. The setting `apiProtection` stays at its default `none` during this setup, because the quick check sends no secret header.

Do not set `invocationLogging=on` before you check that no other workload in the dev account uses model invocation logging. An account and Region hold only 1 model invocation logging configuration, so the deploy replaces any existing one and overwrites the logging setting of another workload in the account, and nothing reports it. The setting also logs prompts and answers unmasked.

??? note "Optional settings (after the first deploy)"

    Set these only when the person with AWS admin rights asks ([configuration reference](deploy/configuration-reference.md)):

    - `apiProtection=secret-header`: refuse requests without the shared secret header ([Once the dev account works](#once-the-dev-account-works)).
    - `conversationWindowTurns=N`: how many recent questions and answers a follow-up conversation keeps.
    - `--context refusalAlarmCount=N` and `--context refusalAlarmMinutes=N`: refusals alarm threshold and window.
    - `evalSchedule=<EventBridge schedule expression>`: scheduled Evaluation run (can use the whole Daily question cap).
    - `rerankerModelArn=<foundation-model ARN in eu-central-1>`: adds Rerank in eu-central-1.
    - `guardrailTier=standard`: Standard tier for the input-output guardrail.

??? note "Dev account conventions (`DEPLOYER-FILL`)"

    A dev account has few conventions; mark any unexpected account rule with `DEPLOYER-FILL`:

    - Tags, name prefixes, KMS keys, log retention, permissions boundaries and custom CDK bootstrap qualifiers do not apply to a dev account. Report any that you meet (DEPLOYER-FILL). For production conventions, read the [deployment guide](deployer-guide.md).
    - The alert destination is one email address from the person with AWS admin rights (DEPLOYER-FILL).
    - This setup does not use CI (DEPLOYER-FILL).

### What a no-source deploy gives you

A deploy with no GitLab project uploads a small sample corpus (`sample-corpus/`) to the corpus bucket. Nothing indexes it when no source exists, so Step 13 starts one Knowledge Base ingestion job by hand, and after that job `/query` answers questions about the sample pages.

Because no sync has run, every answer reports the index age as unknown (`updatedAt: null`, `stale: true`). Real answers need a configured source and one completed sync. To set that up, use the real-sources variant of [Write your settings](deploy-dev-from-a-laptop.md#write-your-settings).

## Part 1: Prepare the machine

Before touching AWS, clone the repo, check the toolchain and run the local green checkpoint ([Developer getting started](developer-getting-started.md#set-up-the-machine) explains each tool).

### Step 1: Clone the default branch

```bash
git clone <REPO-URL>
cd rag-system
```

`<REPO-URL>` comes from the person with AWS admin rights. Check: `ls scripts/deploy-dev.sh scripts/toolchain-check.sh` lists both files.

### Step 2: Check the toolchain

```bash
./scripts/toolchain-check.sh
```

Each `FAIL` line prints its fix (`cdk`, the documentation packages and the `cfn-lint` packages fail on a fresh clone until Step 3). After Step 3, re-run `./scripts/toolchain-check.sh` and confirm 0 `FAIL` lines.

### Step 3: Run the checks

Install Node, documentation and CloudFormation linter dependencies, then run the checks one at a time (no AWS calls):

```bash
pnpm install --frozen-lockfile
python3 -m pip install -r requirements-docs.txt
python3 -m pip install -r requirements-cfn.txt
pnpm run check
pnpm run lint:cfn
zensical build --strict
```

All 6 commands exit 0. Record the test count that `pnpm run check` prints.

## Part 2: Prepare the account

We sign in to the new account and set up what the deploy needs from it: the inputs, model access and the CDK bootstrap.

### Step 4: Sign in to the new account

Sign in as in [Update the dev account](deploy-dev-from-a-laptop.md#sign-in), with `AWS_PROFILE=<PROFILE>` for the new account.

The deploying principal needs broad create rights (CloudFormation, IAM, S3, Bedrock, DynamoDB, Lambda, API Gateway, Step Functions, Secrets Manager, SNS, Budgets). For a dev account an AWS admin role is simplest, and a least-privilege deploy policy is outstanding.

`aws sts get-caller-identity --query Account --output text` prints the 12-digit account id that the person with AWS admin rights gave you.

### Step 5: Set the deploy inputs

A new account has no alert subscription to read, so type the values:

```bash
export EXPECTED_ACCOUNT_ID=<12-digit account id from the person with AWS admin rights>
export OPS_ALERT_EMAIL=<alert address from the person with AWS admin rights>
```

Use the same values in every later command. The script reads these variables when you pass no `--context` argument, and it passes `OPS_ALERT_EMAIL` on to CDK as `--context opsAlertEmail=...`, because CDK ignores the variable. If you also pass `--context opsAlertEmail=...` with a different value, the script stops before CDK and names both settings. It never prints the address.

`echo "$EXPECTED_ACCOUNT_ID $OPS_ALERT_EMAIL"` prints both values.

### Step 6: HUMAN ONLY: Bedrock model access and the Anthropic use case

The person with AWS admin rights does this in the AWS console; an agent cannot.

1. Sign in to the new account, and select the Region **Europe (Ireland) eu-west-1**.
2. Open **Amazon Bedrock**, then **Model catalog**.
3. Submit the Anthropic use case form once for the account (Model catalog, Anthropic), unless the organisation already submitted it.
4. Open **Claude Haiku 4.5** in the playground and send one message. Serverless models need no access request, but the first call starts the model's AWS Marketplace subscription for the account. Titan Text Embeddings V2 is an Amazon model and needs neither step.
5. Wait until both models are available. The subscription can take up to 15 minutes.

Without both models, the Knowledge Base cannot be created and every answer fails.

This command prints `AUTHORIZED AVAILABLE AVAILABLE` for each of the 2 model ids:

```bash
aws bedrock get-foundation-model-availability --region eu-west-1 --model-id anthropic.claude-haiku-4-5-20251001-v1:0 \
  --query '[authorizationStatus,entitlementAvailability,agreementAvailability.status]' --output text
aws bedrock get-foundation-model-availability --region eu-west-1 --model-id amazon.titan-embed-text-v2:0 \
  --query '[authorizationStatus,entitlementAvailability,agreementAvailability.status]' --output text
```

The pre-deploy checks in Step 8 check the use case too.

### Step 7: Bootstrap the CDK

```bash
pnpm exec cdk bootstrap aws://$EXPECTED_ACCOUNT_ID/eu-west-1
```

Bootstrap creates IAM roles in the account, so it needs AWS admin rights. It runs once per account and Region. If the account conventions above name a bootstrap qualifier, apply it.

This command prints `CREATE_COMPLETE` or `UPDATE_COMPLETE`:

```bash
aws cloudformation describe-stacks --stack-name CDKToolkit --region eu-west-1 --query "Stacks[0].StackStatus" --output text
```

## Part 3: Deploy

We check the inputs, preview the change and deploy the 2 stacks, `RagIngestionStack` and `RagRetrievalStack` ([AWS resources](system/aws-resources.md)).

Each git branch deploys its own copy, so the 2 stack names carry a suffix made from your branch name: `RagIngestionStack-<suffix>` and `RagRetrievalStack-<suffix>` (the suffix, the overrides and the cost of a copy are in [One copy per branch](deploy-dev-from-a-laptop.md#one-copy-per-branch)). The preview prints the names on its `Stacks:` line. Set these variables in the terminal before the commands below; they are the commands of that section:

```bash
SUFFIX=$(pnpm exec tsx infra/deployment-name.ts "${DEPLOYMENT_NAME:-$(git branch --show-current)}")
[ "${DEPLOYMENT_NAME:-}" = none ] && SUFFIX=
INGESTION_STACK=RagIngestionStack${SUFFIX:+-$SUFFIX}
RETRIEVAL_STACK=RagRetrievalStack${SUFFIX:+-$SUFFIX}
```

Another copy in the same account changes Step 8: the account then already holds the AWS-services Cost Anomaly monitor, so pass its ARN as `anomalyMonitorArn` in `CTX`.

### Step 8: Run the pre-deploy checks

First set `CTX` with the no-source variant of [Write your settings](deploy-dev-from-a-laptop.md#write-your-settings). In a new account that holds no AWS-services Cost Anomaly monitor, the `anomalyMonitorArn` line resolves to `None`. Leave that line out, because the stack would pass `None` on as the monitor ARN:

```bash
CTX=(
  --context groundingThreshold=0.6
)
```

Then run `./scripts/deploy-dev.sh --checks $CTX`, as in [Run the pre-deploy checks](deploy-dev-from-a-laptop.md#run-the-pre-deploy-checks). The script reads the inputs from Step 5 and prints one `PASS`, `FAIL` or `WARN` line per check, with a `fix:` line under each FAIL. All checks are reads except one model probe per model:

- The lifecycle check reads `aws bedrock get-foundation-model` for each base model. A `LEGACY` model is a FAIL: Bedrock can refuse it even when its availability says `AVAILABLE`. The fix is to choose an ACTIVE model and deploy with `MODEL_PROFILE_ID=eu.<model>`.
- The probe sends one `aws bedrock-runtime converse` call with `maxTokens` 1 to the inference profile, which costs about 1 output token. A refused call is a FAIL that shows the Bedrock message.
- If the account forbids model calls, set `CHECKS_SKIP_MODEL_PROBE=1`, and the probe line is then a `WARN`.
- The anomaly check reads `aws ce get-anomaly-monitors`. An account holds only 1 AWS-services Cost Anomaly monitor. If one exists and neither `anomalyMonitorArn` nor `organizationManagementAccount=true` is set, the check is a FAIL, and its fix line prints the flag to use. If the role cannot call Cost Explorer, the line is a `WARN`.
- The alert check finds the `OpsAlerts` topic. Before the first deploy it is a `PASS` ("first deploy"). After it, the line is a `WARN` until the person with AWS admin rights confirms the email (Step 12).

The last line is `pre-deploy checks: all checks passed`, the exit code is 0, and each model shows a `lifecycle ACTIVE` line and a `probe of ... answered` line. One `WARN` for the cost-allocation tag is expected before the first deploy, and after the first deploy the same line is a `FAIL` until Step 14 is done. The anomaly line is a `PASS`, or a `WARN` when Cost Explorer is denied, and it is a `FAIL` only when the account already holds a monitor and none is configured.

### Step 9: Preview

Run the preview, `./scripts/deploy-dev.sh $CTX`, as in [Preview](deploy-dev-from-a-laptop.md#preview). With no flag, the script runs `cdk diff` and creates nothing. If Step 8 told you to pass an existing monitor, add it to every `deploy-dev.sh` command through `CTX`.

The command prints the model Region check, then a list of resources to create. Stop if the list shows a stack other than `$INGESTION_STACK` or `$RETRIEVAL_STACK`, or any resource it replaces or destroys. In a new account there is nothing to replace.

### Step 10: HUMAN ONLY: deploy and approve the security prompt

Run the deploy, `./scripts/deploy-dev.sh --deploy $CTX`, as in [Deploy the change](deploy-dev-from-a-laptop.md#deploy-the-change). The script runs the pre-deploy checks again and stops on a FAIL, and then it deploys with `--require-approval any-change`: CDK pauses and asks before it creates IAM or security changes. A person reads the change and answers `y`; an agent must not answer for them. The `--yes` rule on Update the dev account applies.

The deploy takes 15 to 30 minutes. If it fails, read the first error and check both stack states, then resolve any rollback or retained-resource issue before you retry. Stop and report if the recovery is unclear.

Both commands print `CREATE_COMPLETE`:

```bash
aws cloudformation describe-stacks --stack-name "$INGESTION_STACK" --region eu-west-1 --query "Stacks[0].StackStatus" --output text
aws cloudformation describe-stacks --stack-name "$RETRIEVAL_STACK" --region eu-west-1 --query "Stacks[0].StackStatus" --output text
```

### Step 11: Check the tagged model profile

Model calls through the plain `eu.` profile carry no `project` tag, so `RagRetrievalStack` copies the `eu.` profile into a tagged application inference profile (`$RETRIEVAL_STACK-generation-<hash>`) with `project=rag-system`. Do not create a profile by hand; verify the deployed copy:

```bash
aws bedrock list-inference-profiles --region eu-west-1 --type-equals APPLICATION
aws bedrock list-tags-for-resource --region eu-west-1 --resource-arn <the ARN of the $RETRIEVAL_STACK-generation-... profile> --query "tags[?key=='project'].value" --output text
```

The second command prints `rag-system`.

### Step 12: HUMAN ONLY: confirm the alert email

AWS sends a subscription confirmation to `OPS_ALERT_EMAIL`, and the person with AWS admin rights opens the email and clicks the link. Until then the alarms have nowhere to go.

This command prints a subscription ARN and not `PendingConfirmation`:

```bash
aws sns list-subscriptions --region eu-west-1 --query "Subscriptions[?Endpoint=='$OPS_ALERT_EMAIL'].SubscriptionArn" --output text
```

## Part 4: Index the sample corpus and check the answers

We index the sample corpus, ask questions against it and record the result.

### Step 13: Index the sample corpus, then run the quick check

First, start one Knowledge Base ingestion job for the sample corpus and wait until it completes (1 to 3 minutes):

```bash
aws cloudformation list-stack-resources --region eu-west-1 --stack-name "$INGESTION_STACK" \
  --query "StackResourceSummaries[?ResourceType=='AWS::Bedrock::KnowledgeBase'].[LogicalResourceId,PhysicalResourceId]" --output table
```

Set `KB` to the Knowledge Base ID from this stack, list its data sources, and then set `DS` to the GitLab data source ID. Stop if either list has no match or the correct target is unclear.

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

Run the last command again until the status is `COMPLETE`, and then run the [quick check](deploy-dev-from-a-laptop.md#quick-check) once.

The ingestion job status is `COMPLETE`, `numberOfNewDocumentsIndexed` is 11 and `numberOfDocumentsFailed` is 0, and the quick check prints `QUICK CHECK OK`.

### Step 14: HUMAN ONLY: activate the cost-allocation tag

The budget filters on the `project` tag. Until the tag is active, the budget matches no spend and protects nothing. Only the AWS Organizations management account, or a standalone account, can activate it.

1. Open **Billing and Cost Management**, then **Cost allocation tags**, then **User-defined**.
2. Select `project`, then **Activate**.

The CLI does the same: `aws ce update-cost-allocation-tags-status --region us-east-1 --cost-allocation-tags-status TagKey=project,Status=Active`.

If it answers "Tag keys not found: project", the tag key has not reached Billing yet, which takes up to 24 hours after the first tagged resource exists. Try again the next day. After activation, allow up to 24 hours more before tagged spend appears.

This command prints `Active` (run it after the delay):

```bash
aws ce list-cost-allocation-tags --tag-keys project --region us-east-1 --query "CostAllocationTags[0].Status" --output text
```

### Step 15: Record the result

Report to the Developer, for each of Steps 1 to 14, the date, the command and its output. List every point where you had to guess, ask a question or read code, and write "none" if there was no such point.

The report has an entry for every step and the guess list.

---

## When something goes wrong

In order to recover from a failed first deploy, find what you see in the table below and follow its action. For a later deploy, the failures are on [Update the dev account](deploy-dev-from-a-laptop.md).

| What you see | Meaning | Action |
|---|---|---|
| Pre-deploy checks `FAIL` | An account input is missing. | Run the `fix:` line, or report if it needs the person with AWS admin rights. |
| `Unable to resolve AWS account` | No usable credentials. | Step 4. |
| `Environment ... has not been bootstrapped` | Step 7 ran against another account. | Run Step 7 again. |
| The diff shows a replace or destroy | You are not in an empty account. | Stop. Check Step 4. |
| Deploy fails on a Bedrock resource | Model access is missing. | Step 6, then run Step 10 again. |
| The deploy waits at the IAM approval prompt, or stops, in a shell with no terminal | The script passes `--require-approval any-change` unless you give `--yes`, and CDK cannot ask without a terminal. Nothing reports the wait. | A person reads the Step 9 diff. Then run Step 10 again with `--yes`. |
| `... must stay in the EU: use an eu. inference profile` | `MODEL_ARN` names a profile outside the EU. Synth stops before the deploy starts. | Leave `MODEL_ARN` unset, or report. |
| Deploy fails with `Specified ReservedConcurrentExecutions for function decreases account's UnreservedConcurrentExecution below its minimum value` | The account's Lambda concurrency limit is under 20 + the `concurrency` of each importer + 100 ([configuration reference](deploy/configuration-reference.md#import-rate-and-concurrency)). A new account can have a lower limit than the usual account default, and the pre-deploy checks do not read it. | Read the limit with `aws lambda get-account-settings --query 'AccountLimit.[ConcurrentExecutions,UnreservedConcurrentExecutions]'`. The person with AWS admin rights requests a quota increase. Then run Step 10 again. |
| `Cannot update export ... in use by RagRetrievalStack` | A replaced resource is still imported. | [The recovery](deploy-dev-from-a-laptop.md#when-a-deploy-fails-on-an-export-in-use). |
| A fix needs a code change | Outside a config-only deploy. | Stop and report. |

If the account, the Region, the stack list or the diff is not what you expect, stop before you run `--deploy`.

## Cost guards in a dev account

Each copy costs money on its own, and every copy's budgets see all spend tagged `project=rag-system` in the account ([One copy per branch](deploy-dev-from-a-laptop.md#one-copy-per-branch)). A dev account has the same monthly budget, Spend stop and daily question cap as production, but until Step 14 activates the cost-allocation tag, the budget matches no spend and never sets the Spend stop. To see how these limits work together, read the [cost page](system/cost.md#daily-question-cap-spend-stop-and-monthly-budget), and to set the Spend stop by hand, follow the [operations procedures](operations.md#spend-stop).

## Tear down

In order to remove HIBA from a dev account, follow "Tear down the dev stacks" in the [operations procedures](operations.md#tear-down-the-dev-stacks), which sets each data source to keep its data, deletes the S3 Vectors index, destroys the 2 stacks and then deletes the 2 log groups that come back. Use the names of your copy, as [Delete a copy](deploy-dev-from-a-laptop.md#delete-a-copy) says, and never destroy the stacks of another branch or a stack that holds real data.

## Once the dev account works

- Install the 2 Backstage plugins by following the plugin README, and give Backstage the API address that the retrieval stack prints. The README is `frontend/packages/backstage-plugin-rag/README.md`, and the setting is `rag.apiBaseUrl`, which takes the `QueryApiEndpoint` output. To check the plugins first, run `pnpm install --frozen-lockfile` in `frontend/`, then `pnpm run test && pnpm run pack:check`.
- Add the secret header only when the person with AWS admin rights asks for it. The steps, the way the quick check returns HTTP 403 once the header is required, and the rotation of the secret are under "Rotate the shared secret" in the [operations procedures](operations.md#rotate-the-shared-secret).
- The Owner chooses which employee-readable sources to connect. Tokens go into Secrets Manager only, through a file, never as a command argument, as [Sources and tokens](sources-and-tokens.md#put-a-token-into-its-secret) describes, and [Write your settings](deploy-dev-from-a-laptop.md#write-your-settings) has the deploy settings.
- With real sources the 2 sync step functions, which import the sources on a schedule, exist, and a GitLab project also turns the sample corpus off.
- The schedules of the sync step functions stay off until `--context syncSchedulesEnabled=true`, which you set only after a manual sync with real tokens completes.
- To deploy production, follow the [deployment guide](deployer-guide.md).
- Opening access is a separate decision. To see the checks that come before access opens, read the [release checks](release-checks.md).

## Where it lives

| Topic | Reference |
|---|---|
| Unauthenticated API and no IP allowlist | ADR-0020 |
| Secret header protection | ADR-0020 |
| Cost-allocation tag and budget | ADR-0007 |
| Conversation window | `conversationWindowTurns` in `contracts/query-settings.ts` |
| Guardrail tier | context `guardrailTier` |
| Sync step functions absent with no source | `infra/ingestion-stack.ts` |
| Stacks and what each holds | [AWS resources](system/aws-resources.md) |
| The guide test | `tests/deploy-guide.test.ts` |
