# 1. Prepare the deploy

In order to start the deploy with a filled and valid `deployment/production.json`, settle the configuration decisions below, check the AWS account, prepare the sources and their tokens, and fill the file. Prepare deploys no HIBA stack, though the account checks can perform one-time prerequisites when absent: starting the Claude AWS Marketplace subscription, running `cdk bootstrap` for `CDKToolkit`, or requesting a Lambda concurrency quota increase. Do the steps in order, verify each result, and stop and report any unexpected output as the [deployment guide](../deployer-guide.md) says.

## What you need on your machine

| Tool | Used for |
|---|---|
| A clone of this repository | The deployment file, the scripts and the evaluation commands |
| Node.js 24 and pnpm | The structure check, the quick check and the 3 evaluation commands |
| AWS CLI v2 | The `aws` commands of this guide, when you hold a signed-in session; otherwise the person with AWS admin rights runs them |
| `curl` | The calls to the API and to the Atlassian site |

## Where the AWS commands run

Each `aws` command in this guide needs a signed-in session for the company account. If you have none, give the command to the person with AWS admin rights. That person runs it in AWS CloudShell, the terminal inside the AWS console, in the Region eu-west-1, and pastes back the full output.

In order to run the commands in "Check the AWS account", the identity needs the read rights in the table. Each right belongs to the AWS API that 1 command calls. The `cdk bootstrap` command needs AWS admin rights.

| Command | AWS API it calls |
|---|---|
| `aws sts get-caller-identity` | `sts:GetCallerIdentity` |
| `aws bedrock get-foundation-model-availability` | `bedrock:GetFoundationModelAvailability` |
| `aws bedrock get-inference-profile` | `bedrock:GetInferenceProfile` |
| `aws cloudformation describe-stacks` (`CDKToolkit`) | `cloudformation:DescribeStacks` |
| `aws organizations describe-organization` | `organizations:DescribeOrganization` |
| `aws ce get-anomaly-monitors` | `ce:GetAnomalyMonitors` |
| `aws lambda get-account-settings` | `lambda:GetAccountSettings` |

<a id="ask-the-owner-the-questions"></a>
## Decisions and values to settle

In order to settle every value that does not follow from a rule, a person confirms these 11 items before anything else. If an agent prepares the deploy, send these 11 items to the Owner in one message and wait for the answers: an agent must not decide them itself. Each item fills the setting named after it.

1. Decide whether you accept, in writing, that anyone who learns the API address can read every indexed page (`apiProtection`):
   - If you record a written yes, use `none`, the default.
   - Otherwise, use `secret-header`. The API then accepts only requests that carry the shared secret, which the Backstage backend plugin sends in the header `x-rag-shared-secret`.
   - If the company protects its other APIs in another way, such as IAM, a private API or a login, stop and report. This repository has no third mode.
2. List each full GitLab project path to import, for example `acme/platform/handbook` (`gitlabProjects`). A group is not enough. The system needs at least one source, GitLab, Confluence or both, and a source you do not use stays unset.
3. List each Confluence space key to import and note the site name, the part before `.atlassian.net` (`confluenceSpaces`). Skip this item if the company uses GitLab only.
4. Confirm who creates the GitLab token and the Confluence token and puts them into AWS after the deploy, plus:
   - Whether the Confluence token is a scoped API token (the default) or a classic API token. The type decides `confluenceBaseUrl`.
   - The email address of the Confluence service account, which goes into the Confluence secret after the deploy.
5. Decide how many questions per day the whole company may ask and what monthly spend in USD may stop the service (`dailyCap` and `monthlyBudgetUsd`).
6. Choose the email address that receives alarms and confirm who reads it (`opsAlertEmail`).
7. Confirm the 12-digit AWS account id, who has AWS admin access to it, and who can sign in to the AWS Organizations management account (`expectedAccountId`). A person with AWS admin rights runs any admin-only steps and creates the AWS identity that the CI deploy jobs use, as "The AWS identity" in [2. Deploy](deploy.md#the-aws-identity) describes.
8. Confirm who reviews the deploy diff and who clicks the 2 manual jobs, `deployment:review` and `deployment:production`. Whoever clicks `deployment:production` must be allowed on the `production` environment; `deployment:review` needs only the right to run pipelines on the protected branch.
9. Confirm the full path of the company GitLab project that will hold this repository, whether it exists already, who has the Maintainer role in it, and where to clone this repository from. Also confirm the runner details (a runner is the machine that runs the CI jobs):
   - Which tags the runner has, and whether it accepts untagged jobs.
   - Whether the runner is protected, so that it runs only jobs on protected branches.
   - Whether the AWS credentials are protected CI/CD variables or the runner has its own AWS role (and if they are short-lived credentials, who refreshes them before each run of the 2 deploy jobs).
   - If the runner is an EC2 machine, whether the instance metadata hop limit is 2 or more.
10. Confirm who runs the Backstage deployment in every mode. After the deploy, the Backstage owner installs the 2 HIBA plugins in Backstage, sets the API URL in Backstage configuration and provides the demo page URL. In `secret-header` mode, the Backstage owner also configures the shared secret in Backstage.
11. Confirm which sign-in (for example an IAM Identity Center group) may assume the read-only Owner AWS role created in [3. Verify and go live](hand-over.md#create-the-owners-aws-role).

After the first sync completes, you will also draft candidate questions from the indexed pages, approve each case and set pass marks after the first run, as [Company evaluation set](company-evaluation-set.md) describes. Every other value in this guide follows from a rule.

## Check the AWS account

In order to confirm that the account can take the deploy, do each of these checks and write down every value, because the deployment file uses them.

1. Confirm the account id.

   ```bash
   aws sts get-caller-identity --query Account --output text
   ```

   It prints the account id from item 7 above.

2. Confirm Bedrock model access. Serverless models are available by default, so no model needs to be turned on. Claude Haiku 4.5 still needs 2 things in this account, and the person with AWS admin rights does both:
   1. Submit the Anthropic use case form once, unless the organisation already submitted it. The form is in the Bedrock console, Region eu-west-1, page Model catalog, on the page of Claude Haiku 4.5.
   2. Make the first call. In the Bedrock console, Region eu-west-1, page Model catalog, open Claude Haiku 4.5 in the playground and send one message. The first call starts the model's AWS Marketplace subscription for the account. It needs Marketplace rights, which the stack's roles do not have. The subscription can take up to 15 minutes, a figure that we have not measured in the company account.

   Titan Text Embeddings V2 is an Amazon model and needs neither step. Then run:

   ```bash
   aws bedrock get-foundation-model-availability --region eu-west-1 --model-id anthropic.claude-haiku-4-5-20251001-v1:0 \
     --query '[authorizationStatus,entitlementAvailability,agreementAvailability.status]' --output text
   aws bedrock get-foundation-model-availability --region eu-west-1 --model-id amazon.titan-embed-text-v2:0 \
     --query '[authorizationStatus,entitlementAvailability,agreementAvailability.status]' --output text
   ```

   Each command prints `AUTHORIZED AVAILABLE AVAILABLE`. Report the 3 values that the Titan Text Embeddings V2 command prints in the company account. If the Haiku line does not print `AUTHORIZED AVAILABLE AVAILABLE` after 15 minutes, stop and report.

3. Confirm the answer model profile. We use the `eu.` system inference profile of Claude Haiku 4.5, which sends model calls only to EU Regions. CDK makes a tagged copy of it, so that the budgets see the model spend. Its ARN, with your account id, is the value of `modelArn`:

   ```text
   arn:aws:bedrock:eu-west-1:<ACCOUNT_ID>:inference-profile/eu.anthropic.claude-haiku-4-5-20251001-v1:0
   ```

   ```bash
   aws bedrock get-inference-profile --region eu-west-1 --inference-profile-identifier eu.anthropic.claude-haiku-4-5-20251001-v1:0 \
     --query "[type,status]" --output text
   ```

   It prints `SYSTEM_DEFINED ACTIVE`. Do not create a profile by hand. If the company already made a tagged application inference profile for this model, you can pass its ARN as `modelArn` instead, and CDK then uses it unchanged.

4. Confirm the CDK bootstrap. Bootstrap is the one-time setup per account and Region that CDK needs. It needs AWS admin rights, so the person who has them runs it.

   ```bash
   aws cloudformation describe-stacks --stack-name CDKToolkit --region eu-west-1 \
     --query "Stacks[0].[StackStatus,Parameters[?ParameterKey=='Qualifier'].ParameterValue | [0]]" --output text
   ```

   It prints `CREATE_COMPLETE hnb659fds` or `UPDATE_COMPLETE hnb659fds`.
   - If the stack does not exist (`Stack with id CDKToolkit does not exist`), the person with AWS admin rights bootstraps the account. This needs a clone of this repository on a machine with Node.js 24 and pnpm: the `node` and `pnpm` lines of `./scripts/toolchain-check.sh` must show `PASS`. Corepack is the Node.js tool that installs the pinned pnpm version. The person runs these 3 commands in the clone: `corepack enable`, then `pnpm install --frozen-lockfile`, then `pnpm exec cdk bootstrap aws://<ACCOUNT_ID>/eu-west-1`.
   - If it prints another qualifier, stop and report. Using it needs a `cdk.json` change.

5. Find the account type and the Cost Anomaly monitor. An account can hold only 1 Cost Anomaly monitor for AWS services. In a member or standalone account where one exists already, the stack must use it, or the deploy fails. First find the account type:

   ```bash
   aws organizations describe-organization --query Organization.MasterAccountId --output text
   ```

   - If it prints your account id, this is the management account.
   - If it prints another id, this is a member account.
   - If it fails with `AWSOrganizationsNotInUseException`, this is a standalone account.

   Then look for a monitor:

   ```bash
   aws ce get-anomaly-monitors --region us-east-1 \
     --query "AnomalyMonitors[?MonitorType=='DIMENSIONAL' && MonitorDimension=='SERVICE'].MonitorArn" --output text
   ```

   An empty result means no monitor exists, and the stack creates one. An ARN means a monitor for AWS services exists. In a member or standalone account, the deploy then rolls back with `Limit exceeded` unless you pass that ARN. A management account is the exception, because its stack creates a different kind of monitor. Write down the keys this table gives:

   | Account | The second command prints | Set |
   |---|---|---|
   | Management account | Anything | `"organizationManagementAccount": true`. Leave out `anomalyMonitorArn`. |
   | Member or standalone | An ARN | `"anomalyMonitorArn": "<that ARN>"`. Leave out `organizationManagementAccount`. |
   | Member or standalone | Nothing | Leave out both keys. |

6. Check the Lambda concurrency of the account. The stacks reserve Lambda instances: 20 for the query function and, for each importer, its `concurrency` setting, which is configurable. AWS also keeps 100 instances unreserved, and the account limit must leave them free. Therefore the account limit must be at least 20, plus the GitLab importer concurrency, plus the Confluence importer concurrency, plus 100. The [configuration reference](configuration-reference.md#import-rate-and-concurrency) gives each default concurrency. A new AWS account can have a lower quota than the default 1,000, and AWS raises it with use. AWS does not publish the starting value, so read it:

   ```bash
   aws lambda get-account-settings --region eu-west-1 \
     --query "AccountLimit.[ConcurrentExecutions,UnreservedConcurrentExecutions]" --output text
   ```

   The second number must be at least the sum above. If it is lower, the person with AWS admin rights requests a quota increase in Service Quotas, AWS Lambda, "Concurrent executions". Wait for it before the deploy, or the deploy fails.

## Prepare the sources and their tokens

In order to settle what each source imports and make sure its token exists, do these steps for each configured source. Production needs at least 1 source: GitLab projects, Confluence spaces or both. If neither list is set in items 2 and 3 above, stop and report. A source you do not use keeps its empty list and its placeholder URL. The AWS secret that holds its token keeps its placeholder value.

1. Set the lists. List only projects and spaces that every employee can already read, because everyone with access to Backstage can read what is indexed.
   - `gitlabProjects` is a JSON list of full project paths from item 2 above, as they appear in the project's web address after the host, for example `["acme/platform/handbook", "acme/team-x/runbooks"]`. A group path is not enough.
   - `confluenceSpaces` is a JSON list of space keys from item 3 above, for example `["ENG", "OPS"]`. A space key is the short key in a space's web address (`/wiki/spaces/ENG/...`), not the space name.
   - Lists of hundreds of entries need no other step. If synth later refuses a list as too large, stop and report. The size limits are in the [configuration reference](configuration-reference.md#long-project-and-space-lists).
2. Set the base URLs. A list and its URL go together: a list with the placeholder URL, or a real URL with an empty list, fails the review.
   - `gitlabBaseUrl` is the root address of the GitLab that holds the projects. Take a project's web address and cut everything after the host. Do not add `/api/v4`, because the code adds it. On gitlab.com it is `https://gitlab.com`.
   - `confluenceBaseUrl` depends on the token type from item 4 above, and the wrong form gives HTTP 401 in every sync. [Add or remove spaces](../sources-and-tokens.md#add-or-remove-spaces) gives the form for each token type and the command that reads the cloud id of a scoped token. If that command prints no JSON, stop and report, and do not guess an id.
3. Create and verify the tokens. The person named in item 4 above creates them and keeps them out of files, Git and shell history until they go into AWS Secrets Manager after the deploy. If you are an agent, do not read, print or store a token yourself.
   - For GitLab, create and test the token described in [The GitLab token](../sources-and-tokens.md#the-gitlab-token).
   - For Confluence, create and test the token described in [The Confluence token](../sources-and-tokens.md#the-confluence-token), and note the service account's email.

Leave `sourceImport` out unless you need non-default import rates or concurrency (for example `"sourceImport": {"gitlab": {"concurrency": 3}}`). Synth refuses concurrency above the rate cap in the [configuration reference](configuration-reference.md#import-rate-and-concurrency), and higher concurrency raises the Lambda concurrency minimum in step 6 above.

Confirm that each configured source's token passes its verification check. Only the first sync in [3. Verify and go live](hand-over.md) tests the full project and space lists in AWS.

## Fill the deployment file

In order to turn the decisions and checks into the one file you deploy, fill the deployment file in a clone of this repository from the source noted in item 9 above. The repository's own remote is on GitHub and its CI pipeline, defined in `.gitlab-ci.yml`, runs only in the company GitLab project, so in [2. Deploy](deploy.md) you push this clone there.

You edit only one file, `deployment/production.json`, and never put a token in it. Replace each `<…>` by the rule below the block. Every key the file accepts, with its range and default, is in the [configuration reference](configuration-reference.md).

```json
{
  "schemaVersion": 2,
  "environment": "prod",
  "expectedAccountId": "<ACCOUNT_ID>",
  "region": "eu-west-1",
  "targetStacks": ["RagIngestionStack", "RagRetrievalStack"],
  "context": {
    "embeddingModelArn": "arn:aws:bedrock:eu-west-1::foundation-model/amazon.titan-embed-text-v2:0",
    "modelArn": "arn:aws:bedrock:eu-west-1:<ACCOUNT_ID>:inference-profile/eu.anthropic.claude-haiku-4-5-20251001-v1:0",
    "dailyCap": <DAILY_CAP>,
    "allowedOrigins": [],
    "gitlabProjects": ["<group>/<subgroup>/<project>"],
    "gitlabBaseUrl": "<GITLAB_BASE_URL>",
    "confluenceSpaces": ["<SPACE_KEY>"],
    "confluenceBaseUrl": "https://api.atlassian.com/ex/confluence/<CLOUD_ID>",
    "groundingThreshold": 0.6,
    "numberOfResults": 12,
    "suppressDeprecated": true,
    "opsAlertEmail": "<ALERT_EMAIL>",
    "apiProtection": "<none or secret-header>",
    "monthlyBudgetUsd": <MONTHLY_BUDGET>
  }
}
```

| Key | Value |
|---|---|
| `expectedAccountId` and `<ACCOUNT_ID>` | Item 7 above, confirmed by the account id check |
| `modelArn` | The `eu.` profile ARN from the model profile check, or the company's tagged application inference profile ARN |
| `embeddingModelArn` | Keep the value in the repository file, Titan Text Embeddings V2, unless you choose another model |
| `dailyCap` | Item 5 above |
| `allowedOrigins` | Always `[]` |
| `gitlabProjects`, `gitlabBaseUrl`, `confluenceSpaces`, `confluenceBaseUrl`, `sourceImport` | The step "Prepare the sources and their tokens", or the unused-source values below |
| `opsAlertEmail` | Item 6 above |
| `apiProtection` | Item 1 above |
| `monthlyBudgetUsd` | Item 5 above, but at least the budget rule below |
| `dailyBudgetUsd` | The budget rule below |
| `organizationManagementAccount`, `anomalyMonitorArn` | Only as the Cost Anomaly monitor check says |

The following rules decide the values that need more than a lookup.

- For a source you do not use, write exactly the values of the repository file, because the review treats a source with a list and a placeholder URL, or a real URL and an empty list, as half-configured and fails:

  | Unused source | Keys |
  |---|---|
  | GitLab | `"gitlabProjects": []` and `"gitlabBaseUrl": "https://gitlab.example.invalid/replace-me"` |
  | Confluence | `"confluenceSpaces": []` and `"confluenceBaseUrl": "https://example.atlassian.net"` |

- `embeddingModelArn` is required and has no default in the code. It must be a foundation-model ARN in eu-west-1 whose output has 1024 dimensions. A later change replaces the Knowledge Base, and every document must be indexed again, so set it once before the first deploy.
- The repository file sets `dailyCap` to 5 questions for each employee who asks on a day, and `monthlyBudgetUsd` by the budget rule below. If the number of daily users changes, set `dailyCap` to 5 times that number. The defaults are in the [configuration reference](configuration-reference.md).
- Set the budgets by the rules below ([Cost](../system/cost.md#daily-question-cap-spend-stop-and-monthly-budget) explains the 0.07 USD per-question factor. A budget below the rule can reach 100 % of actual spend before the Daily question cap is reached, and then the Spend stop closes `/query`):

  | Key | Rule | Keep the default value when |
  |---|---|---|
  | `monthlyBudgetUsd` | At least `dailyCap` x 30 x 0.07, rounded up | The result is 84 or less |
  | `dailyBudgetUsd` | `dailyCap` x 0.07, rounded up | The result is 20 or less |

- Leave `conversationWindowTurns` out unless you intentionally want a wider follow-up window ([configuration reference](configuration-reference.md)), because a larger window costs more per follow-up question.
- Leave `syncSchedulesEnabled` out for the first deploy. You add `true` in [3. Verify and go live](hand-over.md), after a manual sync with the real tokens completes. Until then the sync schedules of the configured sources stay off.
- The grounding guardrail always uses the Standard tier, and `guardrailTier` controls only the input-output guardrail, the separate guardrail that the query function applies to the model call. After the deploy, the job reads the published grounding guardrail back and checks that the guardrail has a published version number, that the status is `READY`, that the tier is Standard, and that its filter and threshold match `groundingThreshold`. The deploy fails when one check fails.
- Keep the other values as shown, and leave every other optional key out. Never set `rerankerModelArn` or `guardrailTier` for the first production deploy.

## Check the file on your machine

In order to check that the file has the right shape before anyone reviews it, run these commands on your machine.

```bash
./scripts/toolchain-check.sh
pnpm install --frozen-lockfile
pnpm run deploy:validate --config deployment/production.json
```

The toolchain check prints one `PASS` or `FAIL` line per tool, with the fix under each `FAIL`. This step needs the `node` and `pnpm` lines to pass, and the `cdk` line after the install. A `FAIL` on `python`, the python packages or `aws` does not block this step, although the check then exits with a non-zero code, so read only the lines of the tools named here.

??? note "Non-macOS `aws` tool fix text"

    The `aws` fix text suggests `brew install awscli`, which fits macOS only. On Linux or CloudShell, AWS CLI v2 is already installed or comes from the AWS installer.

The last command prints `Deployment configuration is structurally valid (sha256 …)`. A refusal names the key to fix. The structure check accepts placeholders and an unset source, and once it passes you move on to the full review in [2. Deploy through GitLab CI](deploy.md).

## What we deploy

In order to run HIBA, GitLab CI deploys 2 stacks (`RagIngestionStack` for sync and storage, `RagRetrievalStack` for the `REGIONAL` TLS 1.2/1.3 question API and answering) to `eu-west-1` ([AWS resources](../system/aws-resources.md)). The production job deploys with `--context env=prod`, which turns on 2 protections:

- Termination protection on both stacks, so an accidental `cdk destroy` fails.
- `RETAIN` on the data stores, secrets, Knowledge Base resources and audit log group (`/rag/audit-retrieval`), so a stack replacement keeps them. `RETAIN` is not a backup. [Clear a failed stack](when-a-step-fails.md#clear-a-failed-stack) holds the full list of retained resources.

??? note "Custom resources and account-wide settings shown in the review"

    The system answers with hybrid search, which searches the vector index with keywords and vectors together, so the index must be in mode `ENHANCED`. A new vector bucket starts in that mode, and `deployment:review` refuses any other mode once the index exists. CloudFormation cannot yet turn on keyword search for the index or set the grounding guardrail to the Standard tier. Therefore `deployment:review` shows 2 custom resources (`TextSearchConfig` and `GroundingGuardrail`), each with its own Lambda function.

    The stacks add no `CDKMetadata` resource, and every resource and IAM grant has an active caller. The account-wide security services (CloudTrail, GuardDuty, Security Hub and IAM Access Analyzer) protect the whole AWS account, so whoever runs the account decides on them.

    The stacks change no account-wide setting: `cloudWatchRole: false` leaves the API Gateway CloudWatch logging role untouched, and Bedrock model invocation logging stays off (the dev-only context `invocationLogging=on` has no key in `deployment/production.json`). When the account already has a Cost Anomaly monitor for AWS services, passing its `anomalyMonitorArn` subscribes to it without creating a second monitor.
