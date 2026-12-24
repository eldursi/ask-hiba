# Prepare the deploy

To start the deploy with a valid `deployment/production.json`, settle the decisions below, check the AWS account and prepare the sources and their tokens.

## What you need on your machine

Each row is 1 tool.

| Tool | Used for |
|---|---|
| A clone of this repository | The deployment file and the scripts |
| Node.js 24 and pnpm | The structure check and the evaluation commands |
| AWS CLI v2 | The `aws` commands of this guide |
| `curl` | The calls to the API and to the Atlassian site |

## Where the AWS commands run

Each `aws` command in this guide needs a signed-in session for the production account. If you have none, give the command to the person with AWS admin rights.

That person runs it in AWS CloudShell, the terminal inside the AWS console, in the Region eu-west-1. Then they paste back the full output.

The commands in "Check the AWS account" need the read right of each command, named after the command for the identity (`aws sts get-caller-identity` needs `sts:GetCallerIdentity`, `aws ce get-anomaly-monitors` needs `ce:GetAnomalyMonitors`).

The `cdk bootstrap` command needs AWS admin rights.

<a id="ask-the-owner-the-questions"></a>
## Decisions and values to settle

A person confirms these items before anything else. An agent sends the items to the Owner in 1 message and waits for the answers. It must not decide them itself.

1. Record, in writing, whether the company accepts that anyone who learns the API address can read every indexed page. API authentication requires a separate ticket.
   - If the company requires authentication before deployment, stop and report.
2. List each full GitLab project path to import, for example `acme/platform/handbook` (`gitlabProjects`). A group is not enough.
   - The system needs at least 1 source: GitLab, Confluence or both.
   - A source you do not use stays unset.
3. List each Confluence space key to import (`confluenceSpaces`) and note the site name, the part before `.atlassian.net`. Skip this item if the company uses GitLab only.
4. Confirm who creates the GitLab token and the Confluence token and puts them into AWS after the deploy, plus:
   - Whether the Confluence token is a scoped API token (the default) or a classic API token. The type decides `confluenceBaseUrl`.
   - The email address of the Confluence service account, which goes into the Confluence secret after the deploy.
5. Decide how many questions per day the whole company may ask and what monthly spend in USD may stop the service (`dailyCap` and `monthlyBudgetUsd`).
6. Choose the email address that receives alarms and confirm who reads it (`opsAlertEmail`).
7. Confirm the 12-digit AWS account id, who has AWS admin access to it, and who can sign in to the AWS Organizations management account (`expectedAccountId`).
   - A person with AWS admin rights runs any admin-only steps.
   - That person also creates the AWS identity that the CI deploy jobs use, as [The AWS identity](deploy.md#the-aws-identity) in Deploy through GitLab CI describes.
8. Confirm who reviews the deploy diff and who clicks the 2 manual jobs, `deployment:review` and `deployment:production`.
   - Whoever clicks `deployment:production` must be allowed on the `production` environment.
   - `deployment:review` needs only the right to run pipelines on the protected branch.
9. Confirm the full path of the company GitLab project that will hold this repository, whether it exists already, who has the Maintainer role in it, and where to clone this repository from.
   - Also confirm the runner details (a runner is the machine that runs the CI jobs):
     - which tags the runner has, and whether it accepts untagged jobs
     - whether the runner is protected, so that it runs only jobs on protected branches
     - whether the AWS credentials are protected CI/CD variables or the runner has its own AWS role (and if they are short-lived credentials, who refreshes them before each run of the 2 deploy jobs)
10. Confirm who runs the Backstage deployment. After the deploy, the Backstage owner does 3 things:
    - installs the 2 HIBA plugins in Backstage
    - sets the API URL in Backstage configuration
    - provides the demo page URL
11. Confirm which sign-in (for example an IAM Identity Center group) may assume the read-only Owner AWS role created in [Verify and go live](hand-over.md#create-the-owners-aws-role).

After the first sync completes, you also draft candidate questions, approve each case and set pass marks, as [Company evaluation set](company-evaluation-set.md) describes.

Every other value in this guide follows from a rule.

## Check the AWS account

Write down every value, because the deployment file uses them.

1. Confirm the account id.

   ```bash
   aws sts get-caller-identity --query Account --output text
   ```

   It prints the account id that you settled in the decisions above.

2. Confirm Bedrock model access. Serverless models are available by default, so no model needs to be turned on.

   The person with AWS admin rights does 3 things in this account. Claude Haiku 4.5 needs the first 2, and Cohere Rerank 3.5 needs the third:
   1. Submit the Anthropic use case form once, unless the organisation already submitted it. The form is in the Bedrock console, Region eu-west-1, page Model catalog, on the page of Claude Haiku 4.5.
   2. Make the first call. In the Bedrock console, Region eu-west-1, page Model catalog, open Claude Haiku 4.5 in the playground and send 1 message.
      - The first call starts the model's AWS Marketplace subscription for the account.
      - It needs Marketplace rights, which the stack's roles do not have.
      - The subscription can take up to 15 minutes.
   3. Enable Cohere Rerank 3.5 in Region eu-central-1, because the production file sets it as the reranker (`rerankerModelArn` in the file below). Cohere is a third-party provider, so Bedrock starts an AWS Marketplace subscription for the account.

      The person who creates it needs `aws-marketplace:Subscribe`, `aws-marketplace:Unsubscribe` and `aws-marketplace:ViewSubscriptions`. We create the agreement with the AWS CLI. First list the offers and copy the `offerToken` value of the offer:

      ```bash
      aws bedrock list-foundation-model-agreement-offers --region eu-central-1 --model-id cohere.rerank-v3-5:0
      ```

      Then create the agreement with that token:

      ```bash
      aws bedrock create-foundation-model-agreement --region eu-central-1 --model-id cohere.rerank-v3-5:0 --offer-token <OFFER_TOKEN>
      ```

      The availability check below shows when the agreement is active. Without it, the Rerank step fails with `AccessDeniedException`, and every question in production returns a 502 error.

   Titan Text Embeddings V2 is an Amazon model and needs none of these steps.

   Then run:

   ```bash
   aws bedrock get-foundation-model-availability --region eu-west-1 --model-id anthropic.claude-haiku-4-5-20251001-v1:0 \
     --query '[authorizationStatus,entitlementAvailability,agreementAvailability.status]' --output text
   aws bedrock get-foundation-model-availability --region eu-west-1 --model-id amazon.titan-embed-text-v2:0 \
     --query '[authorizationStatus,entitlementAvailability,agreementAvailability.status]' --output text
   aws bedrock get-foundation-model-availability --region eu-central-1 --model-id cohere.rerank-v3-5:0 \
     --query '[authorizationStatus,entitlementAvailability,agreementAvailability.status]' --output text
   ```

   Each command prints `AUTHORIZED AVAILABLE AVAILABLE`. Report the 3 values that the Titan Text Embeddings V2 command prints in the production account.

   If the Haiku line does not print `AUTHORIZED AVAILABLE AVAILABLE` after 15 minutes, stop and report.

3. Confirm the answer model profile. We use the `eu.` system inference profile of Claude Haiku 4.5, which sends model calls only to EU Regions.

   CDK makes a tagged copy of it, so that the budgets see the model spend. Its ARN, with your account id, is the value of `modelArn`:

   ```text
   arn:aws:bedrock:eu-west-1:<ACCOUNT_ID>:inference-profile/eu.anthropic.claude-haiku-4-5-20251001-v1:0
   ```

   ```bash
   aws bedrock get-inference-profile --region eu-west-1 --inference-profile-identifier eu.anthropic.claude-haiku-4-5-20251001-v1:0 \
     --query "[type,status]" --output text
   ```

   It prints `SYSTEM_DEFINED ACTIVE`. Do not create a profile by hand.

   If the company already made a tagged application inference profile for this model, you can pass its ARN as `modelArn` instead. CDK then uses it unchanged.

4. Confirm the CDK bootstrap. Bootstrap is the one-time setup per account and Region that CDK needs.

   It needs AWS admin rights, so the person who has them runs it.

   ```bash
   aws cloudformation describe-stacks --stack-name CDKToolkit --region eu-west-1 \
     --query "Stacks[0].[StackStatus,Parameters[?ParameterKey=='Qualifier'].ParameterValue | [0]]" --output text
   ```

   It prints `CREATE_COMPLETE hnb659fds` or `UPDATE_COMPLETE hnb659fds`.
   - If the stack does not exist (`Stack with id CDKToolkit does not exist`), the person with AWS admin rights bootstraps the account.
     - This needs a clone of this repository on a machine where the `node` and `pnpm` lines of `./scripts/toolchain-check.sh` show `PASS`.
     - The person runs these 3 commands in the clone (Corepack installs the pinned pnpm version): `corepack enable`, then `pnpm install --frozen-lockfile`, then `pnpm exec cdk bootstrap aws://<ACCOUNT_ID>/eu-west-1`.
   - If it prints another qualifier, stop and report. Using it needs a `cdk.json` change.

5. Find the account type and the Cost Anomaly monitor. An account can hold only 1 Cost Anomaly monitor for AWS services.

   In a member or standalone account where one exists already, the stack must use it, or the deploy fails. First find the account type:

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

   An empty result means no monitor exists, and the stack creates one. An ARN means a monitor for AWS services exists.

   In a member or standalone account, the deploy then rolls back with `Limit exceeded` unless you pass that ARN. A management account is the exception, because its stack creates a different kind of monitor.

   Write down the keys this table gives. Each row is 1 account case:

   | Account | The second command prints | Set |
   |---|---|---|
   | Management account | Anything | `"organizationManagementAccount": true`. Leave out `anomalyMonitorArn`. |
   | Member or standalone | An ARN | `"anomalyMonitorArn": "<that ARN>"`. Leave out `organizationManagementAccount`. |
   | Member or standalone | Nothing | Leave out both keys. |

6. Check the Lambda concurrency of the account. The stacks reserve Lambda instances: 20 for the query function and, for each importer, its `concurrency` setting, which is configurable. AWS also keeps 100 instances unreserved.

   Therefore the unreserved concurrency of the account must be at least 20, plus the GitLab importer concurrency, plus the Confluence importer concurrency, plus 100. The [configuration reference](configuration-reference.md#import-rate-and-concurrency) gives each default concurrency.

   A new AWS account can have a lower quota than the default 1,000, so read it:

   ```bash
   aws lambda get-account-settings --region eu-west-1 \
     --query "AccountLimit.[ConcurrentExecutions,UnreservedConcurrentExecutions]" --output text
   ```

   The first number is the account limit. The second number, the unreserved concurrency, must be at least the sum above.

   If it is lower, the person with AWS admin rights requests a quota increase in Service Quotas, AWS Lambda, "Concurrent executions". Wait for it before the deploy, or the deploy fails.

## Prepare the sources and their tokens

Production needs at least 1 source. If neither `gitlabProjects` nor `confluenceSpaces` is set in the decisions above, stop and report.

For each configured source:

1. Set the lists, `gitlabProjects` and `confluenceSpaces`, from the decisions above. List only projects and spaces that every employee can already read.
   - [Sources and tokens](../sources-and-tokens.md) gives the path and key forms.
   - [Production needs at least 1 source](../sources-and-tokens.md#production-needs-at-least-1-source) shows which list and URL combinations are accepted.
   - If synth later refuses a list as too large, stop and report. The limits are in the [configuration reference](configuration-reference.md#long-project-and-space-lists).
2. Set the base URLs, `gitlabBaseUrl` and `confluenceBaseUrl`, as [Add or remove spaces](../sources-and-tokens.md#add-or-remove-spaces) describes. The wrong `confluenceBaseUrl` form for the token type that you settled in the decisions above gives HTTP 401 in every sync.
   - If the command that reads the cloud id prints no JSON, stop and report, and do not guess an id.
3. Create and verify the tokens: [The GitLab token](../sources-and-tokens.md#the-gitlab-token) and [The Confluence token](../sources-and-tokens.md#the-confluence-token) (note the service account's email). The person who creates the tokens, settled in the decisions above, creates them.
   - That person keeps them out of files, Git and shell history until they go into AWS Secrets Manager after the deploy.
   - If you are an agent, do not read, print or store a token yourself.

Leave `sourceImport` out unless you need non-default import rates or concurrency (for example `"sourceImport": {"gitlab": {"concurrency": 3}}`).

Synth refuses concurrency above the rate cap in the [configuration reference](configuration-reference.md#import-rate-and-concurrency). Higher concurrency raises the Lambda concurrency minimum that the Lambda concurrency check above gives.

Only the first sync in [Verify and go live](hand-over.md) tests the full project and space lists in AWS.

## Fill the deployment file

Fill the deployment file in a clone of this repository from the source that you settled in the decisions above. The CI pipeline runs only in the company GitLab project, so in [Deploy through GitLab CI](deploy.md) you push this clone there.

Edit only `deployment/production.json`, and never put a token in it. Replace each `<…>` by the rule below the block.

Every key the file accepts, with its range and default, is in the [configuration reference](configuration-reference.md).

```json
{
  "schemaVersion": 2,
  "environment": "prod",
  "expectedAccountId": "<ACCOUNT_ID>",
  "region": "eu-west-1",
  "targetStacks": ["AskHibaIngestionStack", "AskHibaRetrievalStack"],
  "context": {
    "docsSite": true,
    "embeddingModelArn": "arn:aws:bedrock:eu-west-1::foundation-model/amazon.titan-embed-text-v2:0",
    "rerankerModelArn": "arn:aws:bedrock:eu-central-1::foundation-model/cohere.rerank-v3-5:0",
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
    "monthlyBudgetUsd": <MONTHLY_BUDGET>
  }
}
```

Each row of the table below gives the value of 1 key or of a group of keys.

| Key | Value |
|---|---|
| `expectedAccountId` and `<ACCOUNT_ID>` | The account id that you settled in the decisions above, confirmed by the account id check |
| `modelArn` | The `eu.` profile ARN from the model profile check, or the company's tagged application inference profile ARN |
| `embeddingModelArn` | Keep the value in the repository file, Titan Text Embeddings V2, unless you choose another model |
| `rerankerModelArn` | Keep the value in the repository file, Cohere Rerank 3.5 in eu-central-1, which turns reranking on |
| `docsSite` | Always `true`; it serves the documentation site, and both production jobs need the built site artifact |
| `allowedOrigins` | Always `[]` |
| `gitlabProjects`, `gitlabBaseUrl`, `confluenceSpaces`, `confluenceBaseUrl`, `sourceImport` | The step "Prepare the sources and their tokens", or the unused-source values below |
| `monthlyBudgetUsd` | The monthly budget that you settled in the decisions above, but at least the budget rule below |
| `dailyBudgetUsd` | The budget rule below |
| `organizationManagementAccount`, `anomalyMonitorArn` | Only as the Cost Anomaly monitor check says |

The following rules decide the values that need more than a lookup.

- For a source you do not use, write exactly the values of the repository file. The review treats a source with a list and a placeholder URL, or a real URL and an empty list, as half-configured and fails. Each row is 1 unused source:

  | Unused source | Keys |
  |---|---|
  | GitLab | `"gitlabProjects": []` and `"gitlabBaseUrl": "https://gitlab.example.invalid/replace-me"` |
  | Confluence | `"confluenceSpaces": []` and `"confluenceBaseUrl": "https://example.atlassian.net"` |

- `embeddingModelArn` is required and has no default in the code. It must be a foundation-model ARN in eu-west-1 whose output has 1024 dimensions.

  A later change replaces the Knowledge Base, and every document must be indexed again, so set it once before the first deploy.
- The repository file sets `dailyCap` to 5 questions for each employee who asks on a day. If the number of daily users changes, set `dailyCap` to 5 times that number.
- Set the budgets by the rules below. A budget below the rule can reach 100 % of actual spend before the Daily question cap, and then the Spend stop closes `/query`. [Cost](../system/cost.md#daily-question-cap-spend-stop-and-monthly-budget) explains the 0.07 USD per-question factor. Each row is 1 budget key:

  | Key | Rule | Keep the default value when |
  |---|---|---|
  | `monthlyBudgetUsd` | At least `dailyCap` x 30 x 0.07, rounded up | The result is 84 or less |
  | `dailyBudgetUsd` | `dailyCap` x 0.07, rounded up | The result is 20 or less |

- Leave `syncSchedulesEnabled` out for the first deploy. You add `true` in [Verify and go live](hand-over.md), after a manual sync with the real tokens completes.

  Until then the sync schedules of the configured sources stay off.
- Keep the other values as shown, and leave every other optional key out (`conversationWindowTurns` included). Never set `guardrailTier` for the first production deploy.

  Production reranks every question, so the first question needs the Cohere Rerank 3.5 access from [Check the AWS account](#check-the-aws-account) step 2.

## Check the file on your machine

Run these commands on your machine to check the shape of the file before anyone reviews it.

```bash
./scripts/toolchain-check.sh
pnpm install --frozen-lockfile
pnpm run deploy:validate --config deployment/production.json
```

The `node` and `pnpm` lines of the toolchain check must pass, and the `cdk` line after the install. The Python lines matter only to build the documentation, so a `FAIL` there does not block this step.

The last command prints `Deployment configuration is structurally valid (sha256 …)`. If the check refuses the file, the message names the key to fix.

The structure check accepts placeholders and an unset source. The full review is in [Deploy through GitLab CI](deploy.md).

## What we deploy

The review shows 2 stacks that GitLab CI deploys to `eu-west-1`. [AWS resources](../system/aws-resources.md) lists them.

The review also shows 2 custom resources (`TextSearchConfig` and `GroundingGuardrail`), each with its own Lambda function. CloudFormation cannot yet turn on keyword search for the index or set the grounding Guardrail to the Standard tier.

The vector index must be in mode `ENHANCED`, and `deployment:review` refuses any other mode once the index exists.

The stacks change no account-wide setting. `cloudWatchRole: false` leaves the API Gateway CloudWatch logging role untouched, and Bedrock model invocation logging stays off.

When the account already has a Cost Anomaly monitor for AWS services, passing its `anomalyMonitorArn` subscribes to it without creating a second monitor.

The account-wide security services (CloudTrail, GuardDuty, Security Hub and IAM Access Analyzer) are the account owner's decision.
