# Set up a new dev account

!!! warning "Dev accounts only"
    These steps set up a new dev AWS account. Never use them for the production account, which is deployed from the [deployment guide](deployer-guide.md).

If you are new to the code, read [Developer getting started](developer-getting-started.md) first: it covers the clone, the toolchain and the checks.

In order to deploy HIBA to a new dev AWS account from a fresh clone, we do a one-time setup: we prepare the machine and the account first, then deploy, and last we index the sample corpus and check that the deploy answers. Some steps link to [Update the dev account](deploy-dev-from-a-laptop.md) for the detail of a command, and that guide also holds the rules that protect the account, which apply here too. After the first deploy, each later deploy follows Update the dev account alone.

Run every command from the repo root, in one zsh terminal. Every step gives a result that a command can check, and a step marked HUMAN ONLY needs a person with AWS admin rights. Report any point where you had to guess, ask or read code.

## Settings you set

This setup edits no file in the repository: we set the values below as environment variables or as `--context key=value` arguments to `./scripts/deploy-dev.sh`.

| Setting | Where it goes | Value | Where to get it |
|---|---|---|---|
| `expectedAccountId` | `EXPECTED_ACCOUNT_ID`, or `--context expectedAccountId=...` | The 12-digit id of the new account. | The person with AWS admin rights. |
| `opsAlertEmail` | `OPS_ALERT_EMAIL`, or `--context opsAlertEmail=...` | The address that receives alarms. | The person with AWS admin rights. |
| `dailyCap` | `--context dailyCap=N` | Daily question cap; every question counts. Unset, the code default applies ([configuration reference](deploy/configuration-reference.md#required-context-keys)). | Leave unset unless the person with AWS admin rights gives a number. |
| AWS profile | `AWS_PROFILE` | The profile for the new account. | The person with AWS admin rights. |
| `anomalyMonitorArn` (optional) | `--context anomalyMonitorArn=...` | The ARN of the account's existing AWS-services Cost Anomaly monitor. | Only when the pre-deploy checks in Step 8 FAIL on the anomaly check; its `fix:` line prints the value. The stack subscribes `OpsAlerts` to that monitor and creates none. |

The first deploy of a new account sets no source (`gitlabProjects`, `confluenceSpaces`) and sets only `groundingThreshold=0.6`, as Step 8 shows. We run production deploys only in GitLab CI, so this setup never sets `env=prod`. The setting `apiProtection` stays at its default `none` during this setup, because the quick check sends no secret header.

Do not set `invocationLogging=on` before you check that no other workload in the dev account uses model invocation logging. An account and Region hold only 1 model invocation logging configuration, so the deploy replaces any existing one and overwrites the logging setting of another workload in the account, and nothing reports it. The setting also logs prompts and answers unmasked.

??? note "Dev account conventions (`DEPLOYER-FILL`)"

    A dev account has few conventions; mark any unexpected account rule with `DEPLOYER-FILL`:

    - Tags, name prefixes, KMS keys, log retention, permissions boundaries and custom CDK bootstrap qualifiers do not apply to a dev account. Report any that you meet (DEPLOYER-FILL). For production conventions, read the [deployment guide](deployer-guide.md).
    - The alert destination is one email address from the person with AWS admin rights (DEPLOYER-FILL).
    - This setup does not use CI (DEPLOYER-FILL).

### What a no-source deploy gives you

A deploy with no GitLab project uploads a small sample corpus (`sample-corpus/`) to the corpus bucket. Nothing indexes it when no source exists, so Step 13 starts one Knowledge Base ingestion job by hand, and after that job `/query` answers questions about the sample pages.

Because no sync has run, every answer reports the index age as unknown (`updatedAt: null`, `stale: true`). Real answers need a configured source and one completed sync. To set that up, use the real-sources variant of [Write your settings](deploy-dev-from-a-laptop.md#write-your-settings).

## Part 1: Prepare the machine

Before touching AWS, we clone the repo, check the toolchain and run the local checks, all as [Developer getting started](developer-getting-started.md#set-up-the-machine) describes.

### Step 1: Clone the default branch

Clone the repo and go into it, as in [Set up the machine](developer-getting-started.md#set-up-the-machine). `<REPO-URL>` comes from the person with AWS admin rights. Check: `ls scripts/deploy-dev.sh scripts/toolchain-check.sh` lists both files.

### Step 2: Check the toolchain

Run `./scripts/toolchain-check.sh`, as in [Set up the machine](developer-getting-started.md#set-up-the-machine). The `cdk` and python packages lines fail on a fresh clone until Step 3. After Step 3, re-run it and confirm 0 `FAIL` lines.

### Step 3: Run the checks

Install the Node and Python dependencies and run the 5 commands of [Set up the machine](developer-getting-started.md#set-up-the-machine) and [Run the green checkpoint](developer-getting-started.md#run-the-green-checkpoint), one at a time (no AWS calls). All 5 exit 0. Record the test count that `pnpm run check` prints.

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

The person with AWS admin rights does this in the AWS console; an agent cannot. They submit the Anthropic use case form, make the first Claude Haiku 4.5 call in the playground and check that both models are available, as item 2 of [Check the AWS account](deploy/prepare.md#check-the-aws-account) describes. Without both models, the Knowledge Base cannot be created and every answer fails. The pre-deploy checks in Step 8 check the use case too.

### Step 7: Bootstrap the CDK

```bash
pnpm exec cdk bootstrap aws://$EXPECTED_ACCOUNT_ID/eu-west-1
```

Bootstrap creates IAM roles in the account, so it needs AWS admin rights. It runs once per account and Region. If the account conventions above name a bootstrap qualifier, apply it. Check the result as item 4 of [Check the AWS account](deploy/prepare.md#check-the-aws-account) describes: the stack status is `CREATE_COMPLETE` or `UPDATE_COMPLETE`.

## Part 3: Deploy

We check the inputs, preview the change and deploy the 2 stacks, `RagIngestionStack` and `RagRetrievalStack` ([AWS resources](system/aws-resources.md)).

Each git branch deploys its own copy, so the 2 stack names carry a suffix made from your branch name: `RagIngestionStack-<suffix>` and `RagRetrievalStack-<suffix>` (the suffix, the overrides and the cost of a copy are in [One copy per branch](deploy-dev-from-a-laptop.md#one-copy-per-branch)). The preview prints the names on its `Stacks:` line. Set `SUFFIX`, `INGESTION_STACK` and `RETRIEVAL_STACK` in the terminal with the commands of [One copy per branch](deploy-dev-from-a-laptop.md#one-copy-per-branch) before the commands below.

Another copy in the same account changes Step 8: the account then already holds the AWS-services Cost Anomaly monitor, so pass its ARN as `anomalyMonitorArn` in `CTX`.

### Step 8: Run the pre-deploy checks

First set `CTX` with the no-source variant of [Write your settings](deploy-dev-from-a-laptop.md#write-your-settings). In a new account that holds no AWS-services Cost Anomaly monitor, the `anomalyMonitorArn` line resolves to `None`. Leave that line out, because the stack would pass `None` on as the monitor ARN:

```bash
CTX=(
  --context groundingThreshold=0.6
)
```

Then run `./scripts/deploy-dev.sh --checks $CTX`, as in [Run the pre-deploy checks](deploy-dev-from-a-laptop.md#run-the-pre-deploy-checks). The script reads the inputs from Step 5 and prints one `PASS`, `FAIL` or `WARN` line per check, with a `fix:` line under each FAIL. All checks are reads except one model probe per model:

- A `LEGACY` model is a FAIL: choose an ACTIVE model and deploy with `MODEL_PROFILE_ID=eu.<model>`.
- If the account forbids model calls, set `CHECKS_SKIP_MODEL_PROBE=1`, and the probe line is then a `WARN`.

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

We index the sample corpus and ask questions against it.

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

The CLI command, the "Tag keys not found" answer and the check that prints `Active` are in [Activate the cost tag](deploy/hand-over.md#activate-the-cost-tag).

---

## When something goes wrong

In order to recover from a failed first deploy, find what you see in the table below and follow its action. For a later deploy, the failures are on [Update the dev account](deploy-dev-from-a-laptop.md).

| What you see | Meaning | Action |
|---|---|---|
| Pre-deploy checks `FAIL` | An account input is missing. | Run the `fix:` line, or report if it needs the person with AWS admin rights. |
| `Unable to resolve AWS account` | No usable credentials. | Step 4. |
| `Environment ... has not been bootstrapped` | Step 7 ran against another account. | Run Step 7 again. |
| The diff replaces or destroys a resource | You are not in an empty account. | Stop. Check Step 4. |
| Deploy fails on a Bedrock resource | Model access is missing. | Step 6, then run Step 10 again. |
| The deploy waits at the IAM approval prompt, or stops, in a shell with no terminal | The script passes `--require-approval any-change` unless you give `--yes`, and CDK cannot ask without a terminal. Nothing reports the wait. | A person reads the Step 9 diff. Then run Step 10 again with `--yes`. |
| `... must stay in the EU: use an eu. inference profile` | `MODEL_ARN` names a profile outside the EU. Synth stops before the deploy starts. | Leave `MODEL_ARN` unset, or report. |
| Deploy fails with `Specified ReservedConcurrentExecutions for function decreases account's UnreservedConcurrentExecution below its minimum value` | The account's Lambda concurrency limit is under 20 + the `concurrency` of each importer + 100 ([configuration reference](deploy/configuration-reference.md#import-rate-and-concurrency)). A new account can have a lower limit than the usual account default, and the pre-deploy checks do not read it. | Read the limit with `aws lambda get-account-settings --query 'AccountLimit.[ConcurrentExecutions,UnreservedConcurrentExecutions]'`. The person with AWS admin rights requests a quota increase. Then run Step 10 again. |
| `Cannot update export ... in use by RagRetrievalStack` | A replaced resource is still imported. | [The recovery](deploy-dev-from-a-laptop.md#when-a-deploy-fails-on-an-export-in-use). |
| A fix needs a code change | Outside a config-only deploy. | Stop and report. |

If the account, the Region, the stack list or the diff is not what you expect, stop before you run `--deploy`.

## Once the dev account works

- Install the 2 Backstage plugins by following the plugin README, and give Backstage the API address that the retrieval stack prints. The README is `frontend/packages/backstage-plugin-rag/README.md`, and the setting is `rag.apiBaseUrl`, which takes the `QueryApiEndpoint` output. To check the plugins first, run `pnpm install --frozen-lockfile` in `frontend/`, then `pnpm run test && pnpm run pack:check`.
- Add the secret header only when the person with AWS admin rights asks for it. The steps, the way the quick check returns HTTP 403 once the header is required, and the rotation of the secret are under "Rotate the shared secret" in the [operations procedures](operations.md#rotate-the-shared-secret).
- The Owner chooses which employee-readable sources to connect. Tokens go into Secrets Manager only, through a file, never as a command argument, as [Sources and tokens](sources-and-tokens.md#put-a-token-into-its-secret) describes, and [Write your settings](deploy-dev-from-a-laptop.md#write-your-settings) has the deploy settings.
- Opening access is a separate decision. To see the checks that come before access opens, read the [release checks](release-checks.md).
