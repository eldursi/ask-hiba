# 1. Prepare the deploy

This page takes you from the first message to the Owner to a filled and valid `deployment/production.json`. Nothing on this page changes the AWS account, and each step that you carry out gives a result you can check. Do the steps in order. When a step gives a result this page does not describe, stop and report, as the [deployer guide](../deployer-guide.md) says.

The steps are:

1. Read what we deploy.
2. Ask the Owner the questions.
3. Check the AWS account.
4. Prepare the sources and their tokens.
5. Fill the deployment file.
6. Check the file on your machine.

Then go to [2. Deploy](deploy.md).

## What you need on your machine

| Tool | Used for |
|---|---|
| A clone of this repository | The deployment file, the scripts and the evaluation commands |
| Node.js 24 and pnpm | The structure check, the quick check and the 3 evaluation commands |
| AWS CLI v2 | The `aws` commands of this guide, when you hold a signed-in session; otherwise the person with AWS admin rights runs them |
| `curl` | The calls to the API and to the Atlassian site |

## What we deploy

This section describes what the deploy creates, so that you can recognise it in the review later.

We deploy exactly 2 stacks to eu-west-1, and the deploy job refuses any other list. A stack is a group of AWS resources that CloudFormation creates and updates together. The production deploy runs only in GitLab CI, the company GitLab pipeline, and never from a laptop.

| Stack | What it holds |
|---|---|
| `RagIngestionStack` | The sync: the importers, the 2 sync machines, the corpus bucket, SystemStateTable, the vector index, the Knowledge Base and their alarms |
| `RagRetrievalStack` | Answering: the question API, the query function, the feedback and conversation tables and their alarms |

The question API is a `REGIONAL` REST API that accepts TLS 1.2 or 1.3 only, and a first deploy creates it that way. You read its URL from the stack output that starts with `QueryApiEndpoint` after the deploy.

The system answers with hybrid search, which searches the vector index with keywords and vectors together. Therefore the index must be in the mode `ENHANCED`, and a new vector bucket starts in that mode. CloudFormation cannot yet turn on the keyword search or set the tier of the grounding guardrail. As a result, the first review shows 2 custom resources, each with its own Lambda function, as additions:

| Custom resource | What it does |
|---|---|
| `TextSearchConfig` | Turns on the keyword search on the vector index |
| `GroundingGuardrail` | Creates the grounding guardrail on the Standard tier |

The account can hold other teams' API Gateway APIs and Bedrock workloads, and the stacks change no setting that applies to the whole account. They do not set the API Gateway CloudWatch logging role (`cloudWatchRole: false`). They also do not turn on Bedrock model invocation logging: only the dev context `invocationLogging=on` does that, and the production file has no key for it, so a production deploy leaves it as it is. When the account already has a Cost Anomaly monitor for AWS services, the stack subscribes to it and creates no second one (step "Check the AWS account" below).

The production job deploys with `--context env=prod`, which turns on 2 protections:

- Termination protection on both stacks, so an accidental `cdk destroy` fails.
- `RETAIN` on every data store: the corpus bucket, SystemStateTable, the S3 Vectors bucket and index, the Knowledge Base, and the feedback and conversation tables. A stack replacement then keeps the data. `RETAIN` is not a backup. The 2 secrets that hold the source tokens also have `RETAIN`.

The API runs in access mode `none` by default, with no authentication, and the first Owner question below decides the mode. [ADR-0020](../adr/0020-the-api-is-public-unless-a-shared-secret-header-protects-it.md) gives the risk of `none` and how the other mode, `secret-header`, works.

### Where the AWS commands run

Each `aws` command in this guide needs a signed-in session for the company account. If you have none, give the command to the person with AWS admin rights. That person runs it in AWS CloudShell, the terminal inside the AWS console, in the Region eu-west-1, and pastes back the full output.

## Ask the Owner the questions

These questions give you every value that does not follow from a rule. Send them to the Owner in 1 message, before anything else. Each answer fills the setting named after it.

1. "Do you accept, in writing, that anyone who learns the API address can read every indexed page?" This sets `apiProtection`.
   - A written yes: use `none`, the default.
   - Anything else: use `secret-header`. The API then accepts only requests that carry the shared secret, which the Backstage backend plugin sends in the header `x-rag-shared-secret`.
   - If the company protects its other APIs in another way, such as IAM, a private API or a login, stop and report. This repository has no third mode.
2. "Which GitLab projects may the system index? Give each full path, for example `acme/platform/handbook`." This sets `gitlabProjects`. A group is not enough. The system needs at least 1 source, GitLab, Confluence or both, and a source you do not use stays unset.
3. "Which Confluence space keys may the system index? What is the site name, the part before `.atlassian.net`?" This sets `confluenceSpaces`. Skip this question if the company uses GitLab only.
4. "Who creates the GitLab token and the Confluence token, and who puts them into AWS after the deploy?" Also ask:
   - "Is the Confluence token a scoped API token or a classic API token?" The default is scoped. The type decides `confluenceBaseUrl`.
   - "What is the email address of the Confluence service account?" It goes into the Confluence secret after the deploy.
5. "How many questions per day may the whole company ask? What monthly spend in USD may stop the service?" This sets `dailyCap` and `monthlyBudgetUsd`.
6. "Which email address receives alarms, and who reads it?" This sets `opsAlertEmail`.
7. "What is the 12-digit account id? Who has AWS admin access to it? Who can sign in to the AWS Organizations management account?" This sets `expectedAccountId`. The person with AWS admin rights does the steps that an agent cannot do, and creates the AWS identity that the CI deploy jobs use, as "The AWS identity" in [2. Deploy](deploy.md#the-aws-identity) describes.
8. "Who reads the deploy diff and gives the written yes? Who clicks the 2 manual jobs, `deployment:review` and `deployment:production`?" The person who gives the yes is the Owner. The Owner and the person who clicks `deployment:production` must be allowed on the `production` environment. `deployment:review` needs only the right to run pipelines on the protected branch.
9. "Which company GitLab project, by full path, will hold this repository? Does it exist already? Who has the Maintainer role in it? Where do I get a clone of this repository?" Then ask the person who runs the runners for the runner facts. A runner is the machine that runs the CI jobs.
   - Which tags does the runner have? Does it accept untagged jobs?
   - Is the runner protected, so that it runs only jobs on protected branches?
   - Are the AWS credentials protected CI/CD variables, or does the runner have its own AWS role? If they are short-lived credentials, who sets fresh ones before each run of the 2 deploy jobs?
   - If the runner is an EC2 machine, is the instance metadata hop limit 2 or more?
10. "Who owns the Backstage deployment?" Ask this in every mode. After the deploy, this person, the Backstage owner, installs the 2 HIBA plugins in Backstage, sets the API URL in the Backstage configuration and gives you the demo page. In `secret-header` mode, this person also gives the shared secret to Backstage.
11. "Which sign-in, for example an IAM Identity Center group, may use the Owner's AWS role?" The hand-over creates this role for the Owner, and the role trusts only that sign-in.

In the same message, tell the Owner what comes after the deploy: once a sync has completed, you draft candidate questions from the indexed pages, the Owner approves them 1 by 1 and sets the pass marks after the first run, as [Company evaluation set](company-evaluation-set.md) describes.

Do not ask anything else. Every other value in this guide follows from a rule.

## Check the AWS account

These checks confirm that the account can take the deploy. Do each one and write down every value, because the deployment file uses them.

1. Confirm the account id.

   ```bash
   aws sts get-caller-identity --query Account --output text
   ```

   It prints the account id from Owner answer 7.

2. Confirm Bedrock model access. Serverless models are available by default, so no model needs to be turned on. Claude Haiku 4.5 still needs 2 things in this account, and the person with AWS admin rights does both:
   1. Submit the Anthropic use case form once, unless the organization already submitted it. The form is in the Bedrock console, Region eu-west-1, page Model catalog, on the page of Claude Haiku 4.5.
   2. Make the first call. In the Bedrock console, Region eu-west-1, page Model catalog, open Claude Haiku 4.5 in the playground and send 1 message. The first call starts the model's AWS Marketplace subscription for the account. It needs Marketplace rights, which the stack's roles do not have. The subscription can take up to 15 minutes [VERIFY: not measured in the company account].

   Titan Text Embeddings V2 is an Amazon model and needs neither step. Then run:

   ```bash
   aws bedrock get-foundation-model-availability --region eu-west-1 --model-id anthropic.claude-haiku-4-5-20251001-v1:0 \
     --query '[authorizationStatus,entitlementAvailability,agreementAvailability.status]' --output text
   aws bedrock get-foundation-model-availability --region eu-west-1 --model-id amazon.titan-embed-text-v2:0 \
     --query '[authorizationStatus,entitlementAvailability,agreementAvailability.status]' --output text
   ```

   Each command prints `AUTHORIZED AVAILABLE AVAILABLE` [VERIFY: the agreement status of Titan Text Embeddings V2 is not measured; report the 3 values it prints]. If the Haiku line does not after 15 minutes, stop and report.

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

   - It prints your account id: this is the management account.
   - It prints another id: this is a member account.
   - It fails with `AWSOrganizationsNotInUseException`: this is a standalone account.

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

6. Check the Lambda concurrency of the account. The stacks reserve Lambda instances: 20 for the query function and, for each importer, its `concurrency` setting, which is 1 by default. AWS also keeps 100 instances unreserved. Therefore the account limit must be at least 20, plus the GitLab importer concurrency, plus the Confluence importer concurrency, plus 100. With the defaults that is 122. A new AWS account can have a lower quota than the default 1,000, and AWS raises it with use. AWS does not publish the starting value, so read it:

   ```bash
   aws lambda get-account-settings --region eu-west-1 \
     --query "AccountLimit.[ConcurrentExecutions,UnreservedConcurrentExecutions]" --output text
   ```

   The second number must be at least the sum above, which is 122 with the defaults. If it is lower, the person with AWS admin rights requests a quota increase in Service Quotas, AWS Lambda, "Concurrent executions". Wait for it before the deploy, or the deploy fails.

## Prepare the sources and their tokens

This step settles what each source imports and makes sure its token exists. Production needs at least 1 text source: a GitLab scope, a Confluence scope or both. If the Owner names none in answers 2 and 3, stop and report. Do these steps for each source the Owner named. A source you do not use keeps its empty list and its placeholder URL, and its secret keeps its placeholder value. The placeholder URLs are the values in the repository file: `https://gitlab.example.invalid/replace-me` for GitLab and `https://example.atlassian.net` for Confluence.

1. Set the lists. List only projects and spaces that every employee can already read, because everyone with access to Backstage can read what is indexed.
   - `gitlabProjects` is a JSON list of full project paths from Owner answer 2, as they appear in the project's web address after the host, for example `["acme/platform/handbook", "acme/team-x/runbooks"]`. A group path is not enough.
   - `confluenceSpaces` is a JSON list of space keys from Owner answer 3, for example `["ENG", "OPS"]`. A space key is the short key in a space's web address (`/wiki/spaces/ENG/...`), not the space name.
   - Lists of hundreds of entries need no other step. If synth later refuses a list as too large, stop and report. The size limits are in the [configuration reference](configuration-reference.md#long-project-and-space-lists).
2. Set the base URLs. A list and its URL go together: a list with the placeholder URL, or a real URL with an empty list, fails the review.
   - `gitlabBaseUrl` is the root address of the GitLab that holds the projects. Take a project's web address and cut everything after the host. Do not add `/api/v4`, because the code adds it. On gitlab.com it is `https://gitlab.com`.
   - `confluenceBaseUrl` depends on the token type from Owner answer 4, and the wrong form gives HTTP 401 in every sync. For a scoped API token, the default, run `curl -s https://<site>.atlassian.net/_edge/tenant_info`. It prints `{"cloudId":"<uuid>"}`, and you set `https://api.atlassian.com/ex/confluence/<uuid>`. If it prints no JSON, stop and report, and do not guess an id. For a classic API token, set `https://<site>.atlassian.net`.
3. Leave the import rate as it is. Without the `sourceImport` key, GitLab runs at 200 requests a minute and Confluence at 300, each with concurrency 1. Set the key only when the Owner gives other numbers, for example `"sourceImport": {"gitlab": {"concurrency": 3}}`. At the default rates, synth refuses a GitLab concurrency above 4 and a Confluence concurrency above 12. A higher concurrency also raises the account minimum of the Lambda concurrency check above. The [configuration reference](configuration-reference.md#import-rate-and-concurrency) gives the rule.
4. Have the tokens created. The person named in Owner answer 4 creates them, and they stay with that person until they go into AWS after the deploy. Do not read, print or store a token yourself.
   - GitLab: the token that [The GitLab token](../sources-and-tokens.md#the-gitlab-token) describes, with its role and scope.
   - Confluence: the token that [The Confluence token](../sources-and-tokens.md#the-confluence-token) describes, with its scopes. Also note the service account's email.

The person who creates the tokens confirms that the token of each configured source exists and has the role and scopes of those sections. No check before the deploy proves that a host, path, space key or token is real. Only the first sync proves it, in [3. Hand over](hand-over.md).

## Fill the deployment file

This step turns the answers and checks into the 1 file you deploy. You fill it in a clone of this repository, from the place the Owner named in answer 9. The repository's own remote is on GitHub, and its pipeline file `.gitlab-ci.yml` runs only in the company GitLab project, so in [2. Deploy](deploy.md) you push this clone there. Edit only `deployment/production.json`, and never put a token in it. Replace each `<…>` by the rule below the block. Every key the file accepts, with its range and default, is in the [configuration reference](configuration-reference.md).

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
| `expectedAccountId` and `<ACCOUNT_ID>` | Owner answer 7, confirmed by the account id check |
| `modelArn` | The `eu.` profile ARN from the model profile check, or the company's tagged application inference profile ARN |
| `embeddingModelArn` | Keep the value in the repository file, Titan Text Embeddings V2, unless the Owner names another model |
| `dailyCap` | Owner answer 5 |
| `allowedOrigins` | Always `[]` |
| `gitlabProjects`, `gitlabBaseUrl`, `confluenceSpaces`, `confluenceBaseUrl`, `sourceImport` | The step "Prepare the sources and their tokens", or the unused-source values below |
| `opsAlertEmail` | Owner answer 6 |
| `apiProtection` | Owner answer 1 |
| `monthlyBudgetUsd` | Owner answer 5, but at least the budget rule below |
| `dailyBudgetUsd` | The budget rule below |
| `organizationManagementAccount`, `anomalyMonitorArn` | Only as the Cost Anomaly monitor check says |

The following rules decide the values that need more than a lookup.

- For a source you do not use, write exactly the values of the repository file, because the review treats a source with a list and a placeholder URL, or a real URL and an empty list, as half-configured and fails:

  | Unused source | Keys |
  |---|---|
  | GitLab | `"gitlabProjects": []` and `"gitlabBaseUrl": "https://gitlab.example.invalid/replace-me"` |
  | Confluence | `"confluenceSpaces": []` and `"confluenceBaseUrl": "https://example.atlassian.net"` |


- `embeddingModelArn` is required and has no default in the code. It must be a foundation-model ARN in eu-west-1 whose output has 1024 dimensions. A later change replaces the Knowledge Base, and every document must be indexed again, so set it once before the first deploy.
- The repository file holds a `dailyCap` of 125, which is about 25 daily Users x 5, with a `monthlyBudgetUsd` of 263. If the User count changes, use daily Users x 5.
- The budgets follow the table below. A monthly budget under the rule turns on the Spend stop before the Daily question cap is reached.

  | Key | Rule | Keep the default value when |
  |---|---|---|
  | `monthlyBudgetUsd` | At least `dailyCap` x 30 x 0.07, rounded up | The result is 84 or less (the default is 84) |
  | `dailyBudgetUsd` | `dailyCap` x 0.07, rounded up | The result is 20 or less (the default is 20) |

- Leave `conversationWindowTurns` out. The default is 6: a follow-up keeps and sends the latest 6 turns. Set a value from 1 to 20 only if the Owner asks, because a larger window costs more per follow-up question.
- The 0.07 USD in the budget rule covers a follow-up with at most 3 earlier turns. With 6 turns, the worst case is 0.101 USD a question [VERIFY: a derived cost; the repository holds no source for it]. Therefore, if every question is a long follow-up, the Spend stop can stop answers before the month ends. The Owner accepted this risk. Do not change the rule.
- Leave `syncSchedulesEnabled` out for the first deploy. You add `true` in [3. Hand over](hand-over.md), after a manual sync with the real tokens completes. Until then the sync schedules of the configured sources stay off.
- The grounding guardrail always uses the Standard tier, and `guardrailTier` controls only the input-output guardrail. After the deploy, the job reads the published grounding guardrail back and fails if it is not Standard, `READY` and numbered, or if its filter or threshold differs from `groundingThreshold`.
- Keep the other values as shown, and leave every other optional key out. Never set `rerankerModelArn` or `guardrailTier` for the first production deploy.

## Check the file on your machine

This step proves that the file has the right shape before anyone reviews it. These commands make no AWS call.

```bash
./scripts/toolchain-check.sh
pnpm install --frozen-lockfile
pnpm run deploy:validate --config deployment/production.json
```

The toolchain check prints 1 `PASS` or `FAIL` line per tool, with the fix under each `FAIL`. This step needs the `node`, `pnpm` and (after the install) `cdk` lines to pass. A `FAIL` on `python`, the docs packages or `aws` does not block this step, and the check then exits with a non-zero code: read only the lines of the tools named here. The `aws` fix text suggests `brew install awscli`, which fits macOS only; on Linux or CloudShell, AWS CLI v2 is already there or comes from the AWS installer.

The last command prints `Deployment configuration is structurally valid (sha256 …)`. A refusal names the key to fix. The structure check accepts placeholders and an unset source; the review in the next phase applies the full rules.

Next: [2. Deploy](deploy.md).

## Related pages

- [Configuration reference](configuration-reference.md): every setting, with its range and default.
- [Sources and tokens](../sources-and-tokens.md): what each source needs.
- [Deployer guide](../deployer-guide.md): the entry page of Deploy.

All pages: [docs home](../index.md).
