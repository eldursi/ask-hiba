# Set up a new dev account

> This page is for a new dev AWS account only. Never use it for the company account: that starts at the [deployer guide](deployer-guide.md). All other pages start at the [docs home](index.md).

A fresh clone and a new dev AWS account need a one-time setup, and a coding agent or a person can follow this page from top to bottom. We prepare the machine and the account first, then deploy, and last we prove that the deploy works. This page holds every step of the first deploy; some steps link to [Update the dev account](deploy-dev-from-a-laptop.md) for the detail of a command. After the first deploy, each later deploy uses that page alone. The rules that protect the account are on that page and apply here too.

Run every command from the repo root, in 1 zsh terminal. Every step gives a result that a command can check. A step marked HUMAN ONLY needs a person with AWS admin rights. Report any point where you had to guess, ask or read code.

## Who does what

A developer implements tickets, runs measurements, pushes the code and deploys to a dev account. A deployer follows this page: it configures and deploys to a dev account from a fresh clone, and it edits no code, test, infrastructure, script or doc. The company account starts at the [deployer guide](deployer-guide.md).

The deployer stops and reports when a step fails and the fix needs a code change, or when the page leaves it to guess, to ask or to read code. The report holds the step number, the command and its full output. The developer then makes the fix.

## Settings you set

The deployer edits no file in the repository. It sets the values below as environment variables or as `--context key=value` arguments to `./scripts/deploy-dev.sh`, and nothing else is edited.

| Setting | Where it goes | Value | Where to get it |
|---|---|---|---|
| `expectedAccountId` | `EXPECTED_ACCOUNT_ID`, or `--context expectedAccountId=...` | The 12-digit id of the new account. | The person with AWS admin rights. |
| `opsAlertEmail` | `OPS_ALERT_EMAIL`, or `--context opsAlertEmail=...` | The address that receives alarms. | The person with AWS admin rights. |
| Model profile id | `MODEL_PROFILE_ID` | Leave unset. The script default is the `eu.` profile of Claude Haiku 4.5. | Do not change it unless the developer says so. |
| Embedding model ARN | `EMBEDDING_MODEL_ARN` | Leave unset. Dev takes `embeddingModelArn` from `cdk.json` (Titan Text Embeddings V2). A different value replaces the Knowledge Base. | Nothing to do. |
| Model ARN | `MODEL_ARN` | Leave unset. The script reads the `eu.` profile ARN from Bedrock; CDK makes the tagged copy. | Nothing to do (see Step 7). |
| `dailyCap` | `--context dailyCap=N` | Daily limit of questions; every question counts. Unset, the code default applies (see the [configuration reference](deploy/configuration-reference.md#required-context-keys)). | Leave unset unless the person with AWS admin rights gives a number. |
| AWS profile | `AWS_PROFILE` | The profile for the new account. | The person with AWS admin rights. |
| `anomalyMonitorArn` (optional) | `--context anomalyMonitorArn=...` | The ARN of the account's existing AWS-services Cost Anomaly monitor. | Only when the pre-deploy checks in Step 9 FAIL on the anomaly check; its `fix:` line prints the value. The stack then subscribes OpsAlerts to that monitor and creates none. |

The first deploy of a new account sets no source (`gitlabProjects`, `confluenceSpaces`) and never `env=prod`. It sets only `groundingThreshold=0.6`, as Step 9 shows. Sources must be employee-readable. The setting `apiProtection` stays at its default `none` for this page, because the quick check sends no secret header. Production deploys run only in GitLab CI.

### Optional settings

The settings below belong after this page. Set each one only when the person with AWS admin rights asks. The [configuration reference](deploy/configuration-reference.md) gives the range, the default and the effect of each.

- `apiProtection=secret-header`: the API refuses requests without the shared secret header. The steps are under "After this page".
- `conversationWindowTurns=N`: how many of the latest turns a follow-up session keeps.
- `--context refusalAlarmCount=N` and `--context refusalAlarmMinutes=N`: when the refusals alarm emails.
- `evalSchedule=<EventBridge schedule expression>`: a scheduled Evaluation run, which can spend the whole Daily question cap.
- `rerankerModelArn=<foundation-model ARN in eu-central-1>`: a Rerank step in eu-central-1.
- `guardrailTier=standard`: the Standard tier for the input-output guardrail.
- `invocationLogging=on`: Bedrock model invocation logging. The account and Region hold only 1 such configuration, so the deploy replaces any existing one and overwrites the logging setting of another workload in the account. Nothing reports it. The log also holds unmasked prompts and answers.

### Account conventions

A dev account has few conventions, and the deployer labels the answers it still needs.

- DEPLOYER-FILL, account conventions: tags, name prefixes, KMS keys, log retention, the permissions boundary and the CDK bootstrap qualifier: none apply to a dev account. Report any that you meet. For the company account, the [deployer guide](deployer-guide.md) answers these.
- DEPLOYER-FILL, alert destination: 1 email address from the person with AWS admin rights. The company account answers this in the [deployer guide](deployer-guide.md).
- DEPLOYER-FILL, CI: this page does not use CI. The company account uses CI as the [deployer guide](deployer-guide.md) describes.

### What a no-source deploy gives you

A deploy with no GitLab project uploads a small sample corpus (`sample-corpus/`) to the corpus bucket. Nothing indexes it when no source exists, so Step 13 starts 1 Knowledge Base ingestion job by hand. After that job, `/query` answers questions about the sample pages.

Because no sync has run, every answer reports the index age as unknown (`updatedAt: null`, `stale: true`). Real answers need a configured source and 1 completed sync: see [Write your settings](deploy-dev-from-a-laptop.md#write-your-settings), the real-sources variant.

## Part 1: Prepare the machine

This part gets the code onto your machine and proves that the tools and the checks work before you touch the account.

### Step 1: Clone the default branch

```bash
git clone <REPO-URL>
cd rag-system
```

`<REPO-URL>` comes from the person with AWS admin rights.

`ls scripts/deploy-dev.sh scripts/toolchain-check.sh` lists both files.

### Step 2: Check the toolchain

```bash
./scripts/toolchain-check.sh
```

Each FAIL line prints its fix. If the only FAIL is `cdk`, run `pnpm install --frozen-lockfile` and run the toolchain check again.

The toolchain check exits 0 and prints no `FAIL` line.

### Step 3: Run the checks

Run these one at a time. They do not touch AWS.

```bash
pnpm install --frozen-lockfile
pnpm run check
zensical build --strict
```

All 3 commands exit 0. Record the test count that `pnpm run check` prints.

## Part 2: Prepare the account

This part signs in to the new account and sets up what the deploy needs from it: the inputs, model access and the CDK bootstrap.

### Step 4: Sign in to the new account

Sign in as in [Update the dev account](deploy-dev-from-a-laptop.md#sign-in), with `AWS_PROFILE=<PROFILE>` for the new account.

The deploying principal needs broad create rights (CloudFormation, IAM, S3, Bedrock, DynamoDB, Lambda, API Gateway, Step Functions, Secrets Manager, SNS, Budgets). For a dev account an AWS admin role is simplest. A least-privilege deploy policy is an open item.

`aws sts get-caller-identity --query Account --output text` prints the 12-digit account id that the person with AWS admin rights gave you.

### Step 5: Set the deploy inputs

A new account has no alert subscription to read, so type the values:

```bash
export EXPECTED_ACCOUNT_ID=<12-digit account id from the person with AWS admin rights>
export OPS_ALERT_EMAIL=<alert address from the person with AWS admin rights>
```

Use the same values in every later command. The script reads these variables when you pass no `--context` argument. It passes `OPS_ALERT_EMAIL` on to CDK as `--context opsAlertEmail=...`, because CDK ignores the variable. If you also pass `--context opsAlertEmail=...` with a different value, the script stops before CDK and names both settings. It never prints the address.

`echo "$EXPECTED_ACCOUNT_ID $OPS_ALERT_EMAIL"` prints both values.

### Step 6: HUMAN ONLY: Bedrock model access and the Anthropic use case

The person with AWS admin rights does this in the AWS console. An agent cannot.

1. Sign in to the new account. Select region **Europe (Ireland) eu-west-1**.
2. Open **Amazon Bedrock**, then **Model catalog**.
3. Submit the Anthropic use case form once for the account (Model catalog, Anthropic), unless the organization already submitted it.
4. Open **Claude Haiku 4.5** in the playground and send 1 message. Serverless models need no access request, but the first call starts the model's AWS Marketplace subscription for the account. Titan Text Embeddings V2 is an Amazon model and needs neither step.
5. Wait until both models are available. The subscription can take up to 15 minutes.

Without both models, the Knowledge Base cannot be created and every answer fails.

This command prints `AUTHORIZED AVAILABLE AVAILABLE` for each of the 2 model ids:

```bash
aws bedrock get-foundation-model-availability --region eu-west-1 --model-id anthropic.claude-haiku-4-5-20251001-v1:0 \
  --query '[authorizationStatus,entitlementAvailability,agreementAvailability.status]' --output text
aws bedrock get-foundation-model-availability --region eu-west-1 --model-id amazon.titan-embed-text-v2:0 \
  --query '[authorizationStatus,entitlementAvailability,agreementAvailability.status]' --output text
```

The pre-deploy checks in Step 9 check the use case too.

### Step 7: The tagged model profile (CDK makes it)

Model calls through the plain `eu.` profile carry no `project` tag, so the budget cannot see their spend. `RagRetrievalStack` fixes this itself by copying the `eu.` profile into an application inference profile (a copy of a model profile that carries your own tags) with the tag `project=rag-system`. There is nothing to do here, and you must not create a profile by hand.

After the first deploy (Step 11), check the copy. Its name is `RagRetrievalStack-generation-<hash>`:

```bash
aws bedrock list-inference-profiles --region eu-west-1 --type-equals APPLICATION
aws bedrock list-tags-for-resource --region eu-west-1 --resource-arn <the RagRetrievalStack-generation-... ARN> --query "tags[?key=='project'].value" --output text
```

The second command prints `rag-system`.

### Step 8: Bootstrap the CDK

```bash
pnpm exec cdk bootstrap aws://$EXPECTED_ACCOUNT_ID/eu-west-1
```

Bootstrap creates IAM roles, so it needs AWS admin rights. Apply the bootstrap qualifier from the account conventions above, if any. Bootstrap is once per account and Region.

This command prints `CREATE_COMPLETE` or `UPDATE_COMPLETE`:

```bash
aws cloudformation describe-stacks --stack-name CDKToolkit --region eu-west-1 --query "Stacks[0].StackStatus" --output text
```

## Part 3: Deploy

This part checks the inputs, previews the change and deploys the 2 stacks.

### Step 9: Run the pre-deploy checks

First set `CTX` with the no-source variant of [Write your settings](deploy-dev-from-a-laptop.md#write-your-settings). In a new account that holds no AWS-services Cost Anomaly monitor, the `anomalyMonitorArn` line resolves to `None`. Leave that line out, because the stack would pass `None` on as the monitor ARN:

```bash
CTX=(
  --context groundingThreshold=0.6
)
```

Then run `./scripts/deploy-dev.sh --checks $CTX` ([Run the pre-deploy checks](deploy-dev-from-a-laptop.md#run-the-pre-deploy-checks)). The script reads the inputs from Step 5. It prints one `PASS`, `FAIL` or `WARN` line per check, with a `fix:` line under each FAIL. All checks are reads except 1 model probe per model:

- The lifecycle check reads `aws bedrock get-foundation-model` for each base model. A `LEGACY` model is a FAIL: Bedrock can refuse it even when its availability says `AVAILABLE`. The fix is to choose an ACTIVE model and deploy with `MODEL_PROFILE_ID=eu.<model>`.
- The probe sends 1 `aws bedrock-runtime converse` call with `maxTokens` 1 to the inference profile. It costs about 1 output token. A refused call is a FAIL that shows the Bedrock message.
- If the account forbids model calls, set `CHECKS_SKIP_MODEL_PROBE=1`. The probe line is then a `WARN`.
- The anomaly check reads `aws ce get-anomaly-monitors`. An account holds only 1 AWS-services Cost Anomaly monitor. If one exists and neither `anomalyMonitorArn` nor `organizationManagementAccount=true` is set, the check is a FAIL. The fix line prints the flag to use. If the role cannot call Cost Explorer, the line is a `WARN`.
- The alert check finds the `OpsAlerts` topic. Before the first deploy it is a `PASS` ("first deploy"). After it, the line is a `WARN` until the person with AWS admin rights confirms the email (Step 12).

The last line is `pre-deploy checks: all checks passed` and the exit code is 0. Each model shows a `lifecycle ACTIVE` line and a `probe of ... answered` line. One `WARN` for the cost-allocation tag is expected before the first deploy. After the first deploy the same line is a `FAIL` until Step 14 is done. The anomaly line is a `PASS` (or a `WARN` when Cost Explorer is denied), and a `FAIL` only when the account already holds a monitor and none is configured.

### Step 10: Preview

Run the preview, `./scripts/deploy-dev.sh $CTX` ([Preview](deploy-dev-from-a-laptop.md#preview)). With no flag, the script runs `cdk diff` and creates nothing. If Step 9 told you to pass an existing monitor, add it to every `deploy-dev.sh` command through `CTX`.

The command prints the model Region check, then a list of resources to create. Stop if the list shows a stack other than `RagIngestionStack` or `RagRetrievalStack`, or any resource it replaces or destroys. In a new account there is nothing to replace.

### Step 11: Deploy. HUMAN ONLY: approve the security prompt

Run the deploy, `./scripts/deploy-dev.sh --deploy $CTX` ([Deploy the change](deploy-dev-from-a-laptop.md#deploy-the-change)). The script runs the pre-deploy checks again and stops on a FAIL. Then it deploys with `--require-approval any-change`. CDK pauses and asks before it creates IAM or security changes. The deployer reads the change and answers `y`. An agent must not answer for the deployer. The `--yes` rule on that page applies.

The deploy takes 15 to 30 minutes. If it fails, read the first error and check both stack states. Resolve any rollback or retained-resource issue before you retry. Stop and report if the recovery is unclear.

Both commands print `CREATE_COMPLETE`:

```bash
aws cloudformation describe-stacks --stack-name RagIngestionStack --region eu-west-1 --query "Stacks[0].StackStatus" --output text
aws cloudformation describe-stacks --stack-name RagRetrievalStack --region eu-west-1 --query "Stacks[0].StackStatus" --output text
```

### Step 12: HUMAN ONLY: confirm the alert email

AWS sends a subscription confirmation to `OPS_ALERT_EMAIL`. The person with AWS admin rights opens the email and clicks the link. Until then the alarms have nowhere to go.

This command prints a subscription ARN and not `PendingConfirmation`:

```bash
aws sns list-subscriptions --region eu-west-1 --query "Subscriptions[?Endpoint=='$OPS_ALERT_EMAIL'].SubscriptionArn" --output text
```

## Part 4: Prove it

This part indexes the sample corpus, asks questions against it and records the result.

### Step 13: Index the sample corpus, then run the quick check

First, start 1 Knowledge Base ingestion job for the sample corpus and wait until it completes (1 to 3 minutes):

```bash
aws cloudformation list-stack-resources --region eu-west-1 --stack-name RagIngestionStack \
  --query "StackResourceSummaries[?ResourceType=='AWS::Bedrock::KnowledgeBase'].[LogicalResourceId,PhysicalResourceId]" --output table
```

Set `KB` to the Knowledge Base ID from this stack. List its data sources, then set `DS` to the GitLab data source ID. Stop if either list has no match or the correct target is unclear.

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

Run the last command again until the status is `COMPLETE`. Then run the [quick check](deploy-dev-from-a-laptop.md#quick-check) once.

The ingestion job status is `COMPLETE`, `numberOfNewDocumentsIndexed` is 11 and `numberOfDocumentsFailed` is 0, and the quick check prints `QUICK CHECK OK`.

### Step 14: HUMAN ONLY: activate the cost-allocation tag

The budget filters on the `project` tag. Until the tag is active, the budget matches no spend and protects nothing. Only the AWS Organizations management account, or a standalone account, can activate it.

1. Open **Billing and Cost Management**, then **Cost allocation tags**, then **User-defined**.
2. Select `project`, then **Activate**.

The CLI does the same: `aws ce update-cost-allocation-tags-status --region us-east-1 --cost-allocation-tags-status TagKey=project,Status=Active`.

If it answers "Tag keys not found: project", the tag key has not reached Billing yet. That takes up to 24 hours after the first tagged resource exists. Try again the next day. After activation, allow up to 24 hours more before tagged spend appears.

This command prints `Active` (run it after the delay):

```bash
aws ce list-cost-allocation-tags --tag-keys project --region us-east-1 --query "CostAllocationTags[0].Status" --output text
```

### Step 15: Record the result

Report to the developer, for each of Steps 1 to 14: the date, the command and its output. List every point where you had to guess, ask a question or read code. Write "none" if there was no such point.

The report has an entry for every step and the guess list.

---

## When something goes wrong

This table covers the first deploy of a new account. For a later deploy, see [Update the dev account](deploy-dev-from-a-laptop.md).

| What you see | Meaning | Action |
|---|---|---|
| Pre-deploy checks `FAIL` | An account input is missing. | Run the `fix:` line, or report if it needs the person with AWS admin rights. |
| `Unable to resolve AWS account` | No usable credentials. | Step 4. |
| `Environment ... has not been bootstrapped` | Step 8 ran against another account. | Run Step 8 again. |
| The diff shows a replace or destroy | You are not in an empty account. | Stop. Check Step 4. |
| Deploy fails on a Bedrock resource | Model access is missing. | Step 6, then run Step 11 again. |
| The deploy waits at the IAM approval prompt, or stops, in a shell with no terminal | The script passes `--require-approval any-change` unless you give `--yes`, and CDK cannot ask without a terminal. Nothing reports the wait. | A person reads the Step 10 diff. Then run Step 11 again with `--yes`. |
| `... must stay in the EU: use an eu. inference profile` | `MODEL_ARN` names a profile outside the EU. Synth stops before the deploy starts. | Leave `MODEL_ARN` unset, or report. |
| Deploy fails with `Specified ReservedConcurrentExecutions for function decreases account's UnreservedConcurrentExecution below its minimum value` | The account's Lambda concurrency limit is under 20 + the `concurrency` of each importer + 100, which is 122 with the defaults. A new account can have a lower limit than the default 1,000, and the pre-deploy checks do not read it. | Read the limit with `aws lambda get-account-settings --query 'AccountLimit.[ConcurrentExecutions,UnreservedConcurrentExecutions]'`. The person with AWS admin rights requests a quota increase. Then run Step 11 again. |
| `Cannot update export ... in use by RagRetrievalStack` | A replaced resource is still imported. | [The recovery](deploy-dev-from-a-laptop.md#when-a-deploy-fails-on-an-export-in-use). |
| A fix needs a code change | Outside the deployer role. | Stop and report. |

If the account, the region, the stack list or the diff is not what you expect, stop before you run `--deploy`.

## What it costs

The guards are described in the [operations procedures](operations.md): the Spend stop holds the budgets, and the cost cap holds the Daily question cap. The monthly budget works only after Step 14. Until the tag is active, nothing sets the Spend stop.

## Tear down

Follow "Tear down" in the [operations procedures](operations.md#tear-down): set each data source to keep its data, delete the S3 Vectors index, destroy the 2 stacks, then delete the 2 log groups that come back. Never destroy a stack that holds real data.

## After this page

This section lists the work that follows a working dev account.

- Backstage. Install the 2 Backstage plugins by following the plugin README, and give Backstage the API address that the retrieval stack prints. The README is `frontend/packages/backstage-plugin-rag/README.md`, and the setting is `rag.apiBaseUrl`, which takes the `QueryApiEndpoint` output. To check the plugins first, run `pnpm install --frozen-lockfile` in `frontend/`, then `pnpm run test && pnpm run pack:check`.
- Optional: the secret header. Do this only when the person with AWS admin rights asks for it. The steps, the 403 effect on the quick check and the rotation are in the [operations procedures](operations.md#rotate-the-shared-secret), "Rotate the shared secret".
- Sources and tokens. The Owner decides which employee-readable sources to connect. Tokens go into Secrets Manager only, through a file, never as a command argument: see [Sources and tokens](sources-and-tokens.md#put-a-token-into-its-secret). [Write your settings](deploy-dev-from-a-laptop.md#write-your-settings) has the deploy settings. With real sources the 2 sync machines exist, and a GitLab project also turns the sample corpus off. Their schedules stay off until `--context syncSchedulesEnabled=true`. Set it only after a manual sync with real tokens completes.
- Production. Follow the [deployer guide](deployer-guide.md).
- Access. A green deploy is not a decision to open access. The checks before access opens are in the [release checks](release-checks.md).

## Where it lives

The prose above keeps names to a minimum. These are the exact references.

| Topic | Reference |
|---|---|
| Unauthenticated API and no IP allowlist | ADR-0020 |
| Secret header protection | ADR-0020 |
| Cost-allocation tag and budget | ADR-0007 |
| Conversation window | D-273 |
| Guardrail tier | D-291 |
| Index age unknown with no source | D-206 |
| Sync machines absent with no source | `infra/ingestion-stack.ts` |
| Stacks and what each holds | [services.md](system/services.md) |
| The guide test | `tests/deploy-guide.test.ts` |

## Related pages

- [Update the dev account](deploy-dev-from-a-laptop.md): deploy and test a change in dev.
- [Operations procedures](operations.md): the procedures on the deployed system.
- [When you change something](when-you-change-something.md): the entry page of Develop.

All pages: [docs home](index.md).
