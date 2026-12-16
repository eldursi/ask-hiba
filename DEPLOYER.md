# Deployer guide: deploy HIBA to the company AWS account

> This page is for the Deployer of the company account. Read it from top to bottom, and open the pages it links at each step.
>
> - A Developer with a dev account uses [Deploy to a dev account from a laptop][dev-guide]. Never use that page for the company account.
> - The Owner uses the [operations runbook][runbook]. The Developer uses [AGENTS.md][agents].
> - All other pages start at the [docs home][home].

> The API has no authentication in its default mode, `none`, which the owner accepted.
> Anyone who learns its URL can read every indexed page.
> Backstage is the intended route, but it is not an enforced boundary. The alternative is `secret-header`:
> the API then accepts only requests that carry the shared secret that the Backstage backend plugin sends.
> Owner question 1 in section 2 decides the mode.

You configure and deploy. You do not change code. Ask the owner the
questions in section 2 in 1 message, before anything else. Section 8 says when to stop and report.

---

## 1. What you are deploying

This section describes what the deploy creates and where it runs. We deploy to eu-west-1 only, and the
production deploy runs only in GitLab CI (the GitLab pipeline), never from a laptop.

We deploy exactly 2 stacks, `RagIngestionStack` and `RagRetrievalStack`, and the deploy job refuses any
other list. A stack is a group of AWS resources that is created and updated together. The REST API is
`REGIONAL` and accepts TLS 1.2 or 1.3 only. A first deploy creates it that way. Read the API URL
from the stack output `QueryApiEndpoint...` (section 5).

The answer path is Converse with hybrid search, which searches the vector index with keywords and
vectors together. The index must be in mode `ENHANCED`, and a new vector bucket starts in that mode.
2 custom resources appear in the diff, each with its Lambda function, as additions: `TextSearchConfig` turns on the keyword search on the index,
and `GroundingGuardrail` creates the grounding guardrail on the Standard tier. CloudFormation cannot set the keyword search or the grounding tier yet.

### Where the AWS commands run

Each `aws` command on this page needs a signed-in session for the account. If you have none, give
the command to the person with AWS admin rights. The person with AWS admin rights runs it in AWS CloudShell, Region eu-west-1, and pastes back the full
output. CloudShell is the terminal inside the AWS console.

---

## 2. Before you start

### Questions for the owner before you start

Send this list to the owner in 1 message. Each answer fills the setting named in brackets.

1. **API protection** (`apiProtection`). "Do you accept, in writing, that anyone who learns the API
   address can read every indexed page?"
   - Written yes: use `none`, the default.
   - Anything else: use `secret-header`. Then the API accepts only requests that carry the shared
     secret. The Backstage backend plugin sends it in the header `x-rag-shared-secret` (section 4, step 9).
   - If the company protects its other APIs in another way (IAM, a private API, a login), stop
     and report (section 8). This repository has no third mode.
2. **GitLab projects** (`gitlabProjects`). "Which GitLab projects may the system index? Give each full
   path, for example `acme/platform/handbook`." A group is not enough. The system needs at least 1
   source: GitLab, Confluence or both. A source you do not use stays unset.
3. **Confluence spaces** (`confluenceSpaces`). "Which Confluence space keys may the system index?
   What is the site name (the part before `.atlassian.net`)?" Skip this item if the company uses GitLab only.
4. **The tokens.** "Who creates the GitLab token and the Confluence token, and who puts them into
   AWS after the deploy?" Check 5 below lists what each token needs. Also ask:
   - "Is the Confluence token a scoped API token or a classic API token?" The default is scoped. The
     type decides `confluenceBaseUrl`.
   - "What is the email address of the Confluence service account?" It goes into the secret in
     section 4, step 9.
5. **Daily question cap and budget** (`dailyCap`, `monthlyBudgetUsd`). "How many questions per day may the
   whole company ask? What monthly spend in USD may stop the service?"
6. **Alert email** (`opsAlertEmail`). "Which email address receives alarms, and who reads it?"
7. **AWS account** (`expectedAccountId`). "What is the 12-digit account id? Who has AWS admin access to it? Who can sign in to the AWS Organizations management account?" The person with AWS admin rights
   does the steps that an agent cannot do.
8. **Approval.** "Who reads the deploy diff and gives the written yes (the Owner)? Who clicks the 2
   manual jobs, `deployment:review` and `deployment:production`?" The Owner and the person who clicks
   `deployment:production` must be allowed on the `production` environment. `deployment:review` needs only
   the right to run pipelines on the protected branch.
9. **The GitLab project and the runner.** "Which company GitLab project (full path) will hold this
   repository? Does it exist already?" Then the runner facts, from the person who runs the runners
   (a runner is the machine that runs the CI jobs):
   - Which tags does the runner have? Does it accept untagged jobs?
   - Is the runner protected (it runs only jobs on protected branches)?
   - Are the AWS credentials protected CI/CD variables, or does the runner have its own AWS role?
   - If the runner is an EC2 machine: is the instance metadata hop limit 2 or more?
10. **The Backstage owner.** "Who owns the Backstage deployment?" Ask in every mode. This person gives
    you the demo page (section 5, check 9). In `secret-header` mode, this person also gives the shared
    secret to Backstage (section 4, step 9).

Also tell the owner, in the same message, what comes after the deploy: once a sync has completed, you
draft candidates from up to 30 pages and 5 page pairs, then send them to the owner to approve 1 by 1
(section 5, check 8). The owner sets the pass marks after the first run. Scores block nothing unless someone sets the CI variable `EVAL_OBSERVATIONS`, so leave it unset.

Do not ask anything else. Every other value on this page follows from a rule.

### Checks

Do each check below. Write down every value: section 3 uses them.

1. **The AWS account id.**
   - Check: `aws sts get-caller-identity --query Account --output text`
   - Worked when: it prints the account id from owner answer 7.

2. **Bedrock model access.** Serverless models are available by default, so no model needs to be turned on.
   Claude Haiku 4.5 still needs 2 things in this account. The person with AWS admin rights does both:
   1. Submit the Anthropic use case form once, unless the organization already submitted it.
   2. Make the first call. In the Bedrock console, Region eu-west-1, page **Model catalog**, open
      **Claude Haiku 4.5** in the playground and send 1 message. The first call starts the model's AWS Marketplace
      subscription for the account. It needs Marketplace rights, which the stack's roles do not have.
      The subscription can take up to 15 minutes.

   Titan Text Embeddings V2 is an Amazon model and needs neither step.
   - Check: each command prints `AUTHORIZED AVAILABLE AVAILABLE`. If it does not after 15 minutes, stop and
     report (section 8).

     ```bash
     aws bedrock get-foundation-model-availability --region eu-west-1 --model-id anthropic.claude-haiku-4-5-20251001-v1:0 \
       --query '[authorizationStatus,entitlementAvailability,agreementAvailability.status]' --output text
     aws bedrock get-foundation-model-availability --region eu-west-1 --model-id amazon.titan-embed-text-v2:0 \
       --query '[authorizationStatus,entitlementAvailability,agreementAvailability.status]' --output text
     ```

3. **The model (the value of `modelArn`).** Use the `eu.` system profile of Claude Haiku 4.5. It
   sends model calls only to EU Regions. CDK makes a tagged copy of it, so the budgets see model spend.
   - `modelArn` is this text, with your account id:
     `arn:aws:bedrock:eu-west-1:<ACCOUNT_ID>:inference-profile/eu.anthropic.claude-haiku-4-5-20251001-v1:0`
   - Check: `aws bedrock get-inference-profile --region eu-west-1 --inference-profile-identifier eu.anthropic.claude-haiku-4-5-20251001-v1:0 --query "[type,status]" --output text`
   - Worked when: it prints `SYSTEM_DEFINED ACTIVE`.
   - Do not create a profile by hand. If the company already made a tagged application inference
     profile for this model, you may pass its ARN as `modelArn` instead. CDK then uses it unchanged.

4. **The CDK bootstrap.** Bootstrap is a one-time setup per account and Region that CDK needs. It
   needs AWS admin rights, so the person who has them runs it.
   - Check: `aws cloudformation describe-stacks --stack-name CDKToolkit --region eu-west-1 --query "Stacks[0].[StackStatus,Parameters[?ParameterKey=='Qualifier'].ParameterValue | [0]]" --output text`
   - Worked when: it prints `CREATE_COMPLETE hnb659fds` or `UPDATE_COMPLETE hnb659fds`.
   - If the stack does not exist (`Stack with id CDKToolkit does not exist`), the person with AWS admin rights runs
     these 3 commands in a clone of this repository: `corepack enable`, then `pnpm install --frozen-lockfile`,
     then `pnpm exec cdk bootstrap aws://<ACCOUNT_ID>/eu-west-1`.
   - If it prints another qualifier, stop and report (section 8). Using it needs a `cdk.json` change.

5. **The sources and their tokens.** Production needs at least 1 text source: a GitLab
   scope, a Confluence scope or both. If the Owner names none (owner answers 2 and 3), stop and report (section 8).
   - Do steps 1 to 4 of [Connect GitLab and Confluence](#connect-gitlab-and-confluence) in section 3: the lists, the
     base URLs, the rate and the tokens.
   - Check: the person who creates the tokens confirms that the token of each configured source exists and has the
     scopes that step 4 names.
   - Do not read, print or store a token yourself. The tokens go into AWS only after the deploy (section 4, step 9).

6. **Management account and Cost Anomaly monitor.** An account can hold only 1 "AWS services" Cost
   Anomaly monitor. In a member or standalone account, if one exists already, the stack must use it, or the deploy fails.
   - First check: `aws organizations describe-organization --query Organization.MasterAccountId --output text`
     - It prints your account id: this is the **management account**.
     - It prints another id: this is a **member account**.
     - It fails with `AWSOrganizationsNotInUseException`: this is a **standalone account**.
   - Second check:
     `aws ce get-anomaly-monitors --region us-east-1 --query "AnomalyMonitors[?MonitorType=='DIMENSIONAL' && MonitorDimension=='SERVICE'].MonitorArn" --output text`
     - The list is empty: no monitor exists. Leave `anomalyMonitorArn` out. The stack creates the monitor.
     - The list holds an AWS-services monitor: pass its ARN as `anomalyMonitorArn`. In a member or standalone account, if you leave it out,
       the deploy rolls back with `Limit exceeded`. A management account is the exception: its stack creates a different kind of monitor.
   - Then set the keys by this rule:

     | Account | Second check prints | Set |
     |---|---|---|
     | management account | anything | `"organizationManagementAccount": true`. Leave out `anomalyMonitorArn`. |
     | member or standalone | an ARN | `"anomalyMonitorArn": "<that ARN>"`. Leave out `organizationManagementAccount`. |
     | member or standalone | nothing | Leave out both keys. |

7. **The GitLab project and the CI identity.** A person with the Maintainer role sets these in the
   company GitLab project. The pipeline file `.gitlab-ci.yml` cannot set them.
   - **A runner.** It is a Docker executor that can reach `docker.io`, `registry.npmjs.org`,
     `awscli.amazonaws.com`, the Debian package mirror `deb.debian.org` (the deploy jobs run `apt-get`),
     and `pypi.org` with `files.pythonhosted.org` (the documentation job runs `pip install`).
     The `dependency-audit` job asks the audit service of `registry.npmjs.org`. If the company sends npm traffic
     through its own registry, that registry must answer `pnpm audit`; if the job fails with a network or 404 error, stop and report.
   - **Untagged jobs.** No job in `.gitlab-ci.yml` has `tags:`. In **Settings, CI/CD, Runners**, the
     runner must show "Run untagged jobs". If no such runner exists, stop and report: adding `tags:`
     is a change to `.gitlab-ci.yml`.
   - **A protected branch** (the default branch).
   - **A protected environment** named `production`, with the people from owner answer 8.
   - **The CI/CD variable** `DEPLOYMENT_ENABLED` with value `true` and **Protected** ticked. Without
     it, the 2 deploy jobs do not exist. If it is not protected, the deploy job appears on every branch.
   - **An AWS identity** for the 2 deploy jobs, in account `<ACCOUNT_ID>`. Give it in 1 of 2 ways:
     - As short-lived credentials in CI/CD variables with **Protected** ticked. Then only jobs on
       protected branches receive them.
     - As a role that the runner already has. Then every job on that runner receives the role, on
       every branch. To limit this, the runner admin marks the runner as protected.
       On an EC2 runner, the instance metadata hop limit must be 2 or more. Only then do the Docker
       containers reach the instance role.
   - The pipeline file defines no OIDC (`id_tokens`) block. If the company requires one, stop and report.
   - **The rights of the AWS identity.** `<Q>` is the qualifier from check 4 (`hnb659fds`):

     | Right | Resource | Job that needs it | Why |
     |---|---|---|---|
     | `sts:GetCallerIdentity` | `*` | both | Checks that the job is in `expectedAccountId`. |
     | `sts:AssumeRole` | `arn:aws:iam::<ACCOUNT_ID>:role/cdk-<Q>-deploy-role-<ACCOUNT_ID>-eu-west-1` | both | `cdk diff` and `cdk deploy` act through this bootstrap role. |
     | `sts:AssumeRole` | `arn:aws:iam::<ACCOUNT_ID>:role/cdk-<Q>-file-publishing-role-<ACCOUNT_ID>-eu-west-1` | both | Uploads the Lambda code and the templates. |
     | `sts:AssumeRole` | `arn:aws:iam::<ACCOUNT_ID>:role/cdk-<Q>-lookup-role-<ACCOUNT_ID>-eu-west-1` | both | CDK reads the deployed template through it when it cannot use the deploy role. |
     | `bedrock:GetInferenceProfile` | the `modelArn` profile, and the `nonAnswerCheckModelArn` profile when it is set | `deployment:review` | The model Region check. |
     | `cloudformation:DescribeStacks` | `arn:aws:cloudformation:eu-west-1:<ACCOUNT_ID>:stack/RagIngestionStack/*` and `.../stack/RagRetrievalStack/*` | `deployment:review` | Finds out if the stacks exist. Required: without it, the cost-tag and index-mode checks only warn, so the review passes while the cost tag is inactive. |
     | `cloudformation:ListStackResources` | `arn:aws:cloudformation:eu-west-1:<ACCOUNT_ID>:stack/RagIngestionStack/*` | `deployment:review` | Finds the vector index. Without it, every review after the first deploy fails with `vector index mode is unreadable`. |
     | `s3vectors:GetIndex` | `arn:aws:s3vectors:eu-west-1:<ACCOUNT_ID>:bucket/*/index/*` | `deployment:review` | Reads the index mode. Without it, a review after the first deploy fails. |
     | `ce:ListCostAllocationTags` | `*` (Region us-east-1) | `deployment:review` | Reads the cost tag status. Without it, the cost-tag check only warns. |
     | `cloudformation:ListStackResources` | `arn:aws:cloudformation:eu-west-1:<ACCOUNT_ID>:stack/RagRetrievalStack/*` | both | Finds the query Lambda for the grounding guardrail read-back. In the review job a failure only warns; in the deploy job it fails the job. |
     | `lambda:GetFunctionConfiguration` | `arn:aws:lambda:eu-west-1:<ACCOUNT_ID>:function:RagRetrievalStack-*` | both | Reads `GUARDRAIL_ID` and `GUARDRAIL_VERSION` of the query Lambda. |
     | `bedrock:GetGuardrail` | `arn:aws:bedrock:eu-west-1:<ACCOUNT_ID>:guardrail/*` | both | Reads the published grounding guardrail version and checks its tier. |

     The image-publishing role is not needed. The 5 validation jobs need no AWS rights.
   - **The `.gitlab-ci.yml` header** says the destination project is still a placeholder. It is a comment only.
     GitLab ignores it. Do not edit it.

8. **Lambda concurrency in the account.**
   - The stacks reserve Lambda instances: 20 for the query Lambda, and `sourceImport.<source>.concurrency` for each
     importer (default 1, at most 40; section 3, `sourceImport`).
   - AWS keeps 100 instances unreserved. So the account limit must be at least 20 + the gitlab `concurrency` +
     the confluence `concurrency` + 100. With the defaults, that is 122.
   - A new AWS account can have a lower quota than the default 1,000, and AWS raises it with use. AWS does not publish the starting value, so read it with the check below.
   - Check: `aws lambda get-account-settings --region eu-west-1 --query "AccountLimit.[ConcurrentExecutions,UnreservedConcurrentExecutions]" --output text`
   - Worked when: the second number is at least the sum above (before the first deploy). With the defaults, it is 122.
   - If it is lower, the person with AWS admin rights requests a quota increase (Service Quotas, AWS Lambda, "Concurrent
     executions"). Wait for it before the deploy, or the deploy fails.

---

## 3. Settings you may change

Edit only `deployment/production.json`. Fill it as below. Never put a token in it. After the first sync you
also make the 2 company evaluation files, `eval/company/evaluation_set.json` and `eval/company/pass_marks.json`
(section 5, check 8). The folder `eval/company/` does not exist in this repository: you create it in the company copy. Change nothing else in the repository.
Every key the file accepts, with its meaning, range and default, is listed in `deployment/README.md` (in the repository, not on this site). This section says which value to use.

### The file, filled

Replace each `<…>` by the rule below the block.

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
    "gitlabBaseUrl": "https://gitlab.com",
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

- `expectedAccountId` and `<ACCOUNT_ID>`: owner answer 7, confirmed in section 2, check 1.
- `modelArn`: the `eu.` profile ARN from section 2, check 3, or the company's tagged application
  inference profile ARN from the same item.
- `embeddingModelArn`: required, with no default in the code. Keep the value in the repository file (Titan Text Embeddings V2) unless the owner names another model. It must be a foundation-model ARN in eu-west-1 whose output has 1024 dimensions. A change later replaces the Knowledge Base, and every document must be indexed again, so set it once before the first deploy.
- `dailyCap`: owner answer 5. `deployment/production.json` holds 125, which is about 25 daily users x 5,
  with `monthlyBudgetUsd` 263. The code default without a value is 40. If the user count changes, use daily users x 5.
- `allowedOrigins`: always `[]`.
- `gitlabProjects`, `gitlabBaseUrl`, `confluenceSpaces`, `confluenceBaseUrl`, `sourceImport`: follow
  [Connect GitLab and Confluence](#connect-gitlab-and-confluence) below.
- `opsAlertEmail`: owner answer 6.
- `apiProtection`: owner answer 1.
- `monthlyBudgetUsd`: owner answer 5. `dailyBudgetUsd`: from the rule below. A monthly budget under
  the rule turns on the Spend stop before the cap is reached.
- The budgets follow this table:

  | Key | Rule | Keep the default value when |
  |---|---|---|
  | `monthlyBudgetUsd` | At least `dailyCap` x 30 x 0.07, rounded up | The result is 84 or less (the default is 84) |
  | `dailyBudgetUsd` | `dailyCap` x 0.07, rounded up | The result is 20 or less (the default is 20) |
- `organizationManagementAccount`, `anomalyMonitorArn`: add them only as section 2, check 6 says.
- `conversationWindowTurns`: leave it out. The default is 6: a follow-up keeps and sends the latest 6 turns.
  Set a value from 1 to 20 only if an Owner asks. A larger window costs more per follow-up question.
- The 0.07 USD in the budget rule covers a follow-up with at most 3 earlier turns. With 6 turns, the worst case is
  0.101 USD a question. If every question is a long follow-up, the Spend stop can stop answers before the month
  ends. The Owner accepted this risk. Do not change the rule.
- `syncSchedulesEnabled`: leave it out for the first deploy. Add `true` only after a manual sync with the real
  tokens completes (section 5, check 2). Until then the sync schedules of the configured sources stay off.
- The grounding guardrail always uses the Standard tier. `guardrailTier` controls only the input-output
  guardrail. After the deploy, the job reads the published grounding version and fails if it is not Standard,
  READY and numbered, or if its filter or threshold differs from `groundingThreshold`.
- Keep the other values as shown. Leave every other optional key out. Never set
  `rerankerModelArn` or `guardrailTier` for the first production deploy.

Check the file on your machine. These commands make no AWS call:

```bash
./scripts/toolchain-check.sh
pnpm install --frozen-lockfile
pnpm run deploy:validate --config deployment/production.json
```

The toolchain check prints 1 `PASS` or `FAIL` line per tool, with the fix under each `FAIL`. This step needs
the `node` and `pnpm` lines to pass. The `cdk` line passes only after the install.

Worked when: the last command prints `Deployment configuration is structurally valid (sha256 …)`. A refusal names
the key to fix.

No check proves that a host, path, space key or token is real. Only the first sync proves it
(section 5, check 2).

### Connect GitLab and Confluence

Do these steps for each source the Owner named. Steps 1 to 4 come before the deploy, steps 5 to 7 after it.
A source you do not use keeps its empty list and its placeholder URL, and its secret keeps its placeholder value.

1. **Set the lists.** List only projects and spaces that every employee can already read: everyone with access
   to Backstage can read what is indexed.
   - `gitlabProjects`: a JSON list of full project paths from owner answer 2, as they appear in the project's web
     address after the host, for example `["acme/platform/handbook", "acme/team-x/runbooks"]`. A group path is not enough.
   - `confluenceSpaces`: a JSON list of space keys from owner answer 3, for example `["ENG", "OPS"]`. A space key is
     the short key in a space's web address (`/wiki/spaces/ENG/...`), not the space name.
   - Lists of hundreds of entries need no other step. Their size limits are in [Sources and tokens][sources],
     "Long project and space lists".
2. **Set the base URLs.** A list and its URL go together: a list with the placeholder URL, or a real URL with an
   empty list, fails the review.
   - `gitlabBaseUrl`: the root address of the GitLab that holds the projects. Take a project's web address and cut
     everything after the host. Do not add `/api/v4`: the code adds it. On gitlab.com it is `https://gitlab.com`.
   - `confluenceBaseUrl`: depends on the token type (owner answer 4). The wrong form gives HTTP 401 in every sync.
     - Scoped API token (the default): run `curl -s https://<site>.atlassian.net/_edge/tenant_info`. It prints
       `{"cloudId":"<uuid>"}`. Set `https://api.atlassian.com/ex/confluence/<uuid>`. If it prints no JSON, stop and
       report (section 8). Do not guess an id.
     - Classic API token: set `https://<site>.atlassian.net`.
3. **Leave the rate as it is.** Leave `sourceImport` out: GitLab then runs at 200 requests a minute and Confluence at
   300, each with concurrency 1. Set it only when the Owner gives other numbers, for example
   `"sourceImport": {"gitlab": {"concurrency": 3}}`. The limits are in `deployment/README.md` (in the repository, not
   on this site). A higher `concurrency` raises the account minimum in section 2, check 8.
4. **Create the tokens.** The person named in owner answer 4 creates them. They stay with that person until step 5.
   - GitLab: a project access token (1 project) or a group access token on a group that holds every listed project,
     role Reporter, scope `read_api` only. `read_repository` is not enough. A gitlab.com token expires after at most
     365 days; the sync then fails with HTTP 401 until someone replaces it.
   - Confluence: an API token of an Atlassian service account that can read exactly the listed spaces. A scoped token
     needs the scopes `read:space:confluence` and `read:page:confluence`. Also note the service account's email.
5. **Put the tokens into their secrets, after the deploy.** The deploy creates 2 secrets in `RagIngestionStack` with
   a random placeholder value. CloudFormation generates their names, so you find each by its logical id:

   | Source | Logical id | Value (JSON) |
   |---|---|---|
   | GitLab | `GitlabToken` | `{"token":"<token>"}` |
   | Confluence | `ConfluenceToken` | `{"email":"<service account email>","token":"<token>"}` |

   The person with AWS admin rights puts each value in with [Put a token into its secret][token-procedure]
   (section 4, step 9). Worked when: each `put-secret-value` prints a `VersionId`.
6. **Run the first sync and confirm it.** Start ImportSource once per source, as section 5, check 2 says.
   - Worked when: the IndexSource run of the source prints `SUCCEEDED` with `"finalised":{"status":"indexed"`.
   - The importer log holds 1 `RAG_INGEST_SCOPE_DONE` line per importer call. The last line of each project or
     space must show `"status":"complete"` and `"partial":false`. Read the lines for GitLab (for Confluence, use
     `ConfluenceImportFnLogs`):

     ```bash
     LOG_GROUP=$(aws cloudformation describe-stack-resources --region eu-west-1 --stack-name RagIngestionStack \
       --query "StackResources[?ResourceType=='AWS::Logs::LogGroup' && contains(LogicalResourceId,'GitLabImportFnLogs')].PhysicalResourceId" --output text)
     aws logs filter-log-events --region eu-west-1 --log-group-name "$LOG_GROUP" \
       --filter-pattern RAG_INGEST_SCOPE_DONE --query "events[].message" --output text
     ```

   - A `RAG_INGEST_PROJECT_STALE` line, the email "RAG sync: import failed", or the alarm `GitLabImportStaleProjectAlarm`
     (`ConfluenceImportStaleProjectAlarm`) means a path, a key, a URL or a token is wrong, or a GitLab project has an empty repository: section 6 names the fix.
   - Within 4 hours of the run, the freshness alarm of the source (`IndexSourceSourceFreshnessAlarmgitlab` or
     `IndexSourceSourceFreshnessAlarmconfluence`) leaves `ALARM`.
7. **Turn on the schedules.** When every configured source has synced, set `"syncSchedulesEnabled": true` and deploy
   again (section 4, steps 2 to 7). The schedules then run each source at 03:00 and 12:00 UTC.

To remove a project or space later, delete it from its list and deploy. While the source keeps at least 1 other
project or space, the next sync marks the removed documents for removal, and a successful Knowledge Base ingestion
job removes their vectors. Removing the last project or space of a source is unsupported: that deployment has no sync
steps for the source, so no sync marks its documents. For an urgent removal, follow
[Withdrawn content][runbook-withdrawn] in the runbook. To rotate a token, run step 5 again; no deploy is needed.

---

## 4. Deploy through GitLab CI

The 2 deploy jobs are manual: a person clicks **Run** in the GitLab pipeline page for each. The review job
writes `deployment-review.json`, and the deploy job deploys only what that file names, including a hash of the
synthesized templates.

```mermaid
flowchart TD
  A["Steps 1 to 3: push, merge,<br/>5 validation jobs green"] --> B["Step 4: run deployment:review"]
  B --> C["Steps 5 and 6: read the diff,<br/>get a written yes within 1 day"]
  C --> D["Step 7: run deployment:production"]
  D --> E["Steps 9 to 11: Deployer steps<br/>email, tokens, cost tag, Owner role"]
  D -.->|"fails"| F["Step 8: read the first<br/>CREATE_FAILED event"]
```

1. **Put this repository into the company GitLab.** Push this repository to the GitLab project from
   owner answer 9. If the project does not exist, the owner creates it and gives you access. Make its
   default branch protected. Set the CI/CD settings of section 2, check 7.
   - Worked when: the pipeline of the pushed branch starts and shows the 5 validation jobs.

2. **Commit the configuration.** Put the filled `deployment/production.json` on a new branch. Open a
   merge request. The Owner reviews it and merges it to the protected branch.
   - Worked when: the pipeline of your branch shows 5 green jobs.
   - The 2 deploy jobs do not appear on this branch. That is on purpose.

3. **Open the pipeline of the protected branch.** After the merge, GitLab runs the same 5 jobs on
   the protected branch.
   - Worked when: the 5 jobs are green, and the jobs `deployment:review` and `deployment:production`
     show as manual. If they are missing, check that `DEPLOYMENT_ENABLED` is available to this pipeline, is protected and equals `true`, and that the pipeline is the protected-branch pipeline, not a merge-request pipeline.
   - A validation job fails: the pipeline is untested in a real GitLab. Stop and report.

4. **Run `deployment:review`.** Click **Run** on it.
   - Worked when: the job is green, the log shows the model Region check report and the diff, and the
     job has the artifact `deployment-review.json`.
   - The log also shows 1 line about the vector index mode. Before the first deploy it is a `WARN`
     (`no index yet`). After it, it must be `PASS vector index mode is ENHANCED`. A `FAIL` stops the review: see section 6.

5. **Read the diff.** Read the whole diff in the job log.
   - Worked when: it names only `RagIngestionStack` and `RagRetrievalStack`, and every resource is
     an addition. In a new account nothing is replaced or destroyed. If anything is, stop.
   - When the stacks exist already, follow [Deploy a new version to stacks that exist](#deploy-a-new-version-to-stacks-that-exist) instead.

6. **Get the approval.** Send the diff to the Owner (owner answer 8). Wait for a written "yes".
   - The review artifact expires 1 day after the review job ran. Get the "yes" and run step 7
     within that day. After that, run step 4 again and send the new diff.
   - Worked when: you have that "yes" for this pipeline.

7. **Run `deployment:production`.** A person that the `production` environment allows clicks
   **Run**. If that person is you, click only after step 6. This click is the approval: CDK does not
   ask again. The first deploy takes 15 to 30 minutes.
   - Worked when: the job is green, and each command prints `CREATE_COMPLETE`:

     ```bash
     aws cloudformation describe-stacks --stack-name RagIngestionStack --region eu-west-1 --query "Stacks[0].StackStatus" --output text
     aws cloudformation describe-stacks --stack-name RagRetrievalStack --region eu-west-1 --query "Stacks[0].StackStatus" --output text
     ```

8. **If the first deploy fails.** When a stack creation fails, CloudFormation rolls back the stack that failed.
   If both stacks show `CREATE_COMPLETE` and the job still failed, the check after the deploy failed (it reads the grounding
   guardrail back from Bedrock). Do not delete anything: stop and report (section 8) with the job log.
   1. Read the cause. It is the oldest `CREATE_FAILED` event. The command lists events newest first, so `[-1]`
      picks the oldest:

      ```bash
      aws cloudformation describe-stack-events --stack-name <failed stack> --region eu-west-1 \
        --query "StackEvents[?ResourceStatus=='CREATE_FAILED'] | [-1].[LogicalResourceId,ResourceStatusReason]" --output text
      ```

      If it prints `None`, no resource failed. Read the reason on the stack itself:

      ```bash
      aws cloudformation describe-stacks --stack-name <failed stack> --region eu-west-1 \
        --query "Stacks[0].[StackStatus,StackStatusReason]" --output text
      ```

   2. List the resources that stayed after the rollback:

      ```bash
      aws cloudformation describe-stack-events --stack-name <failed stack> --region eu-west-1 \
        --query "StackEvents[?ResourceStatus=='DELETE_SKIPPED'].[LogicalResourceId,PhysicalResourceId]" --output text
      ```

   3. The failed stack now shows `ROLLBACK_COMPLETE`. It has termination protection, so the next deploy cannot
      delete it. Stop and report (section 8) with all outputs. The person with AWS admin rights deletes the
      failed stack and the resources it kept, for example the Knowledge Base `rag-s3v-kb` or the log group
      `/rag/audit-retrieval`, by [Checks before access opens][manual-cdk], "After a failed first production
      deploy". Do not touch a stack that shows `CREATE_COMPLETE`.
   4. If section 6 names the cause, fix `deployment/production.json` as it says, then start again at step 2.
      If the file does not change, start again at step 4.
   5. If the other stack shows `CREATE_COMPLETE`, the review can refuse until the cost tag is Active. Then do
      step 10 first. A new tag key can take up to 24 hours to appear on the Cost allocation tags page.

9. **AWS admin rights only: confirm the email, fill the tokens and, in `secret-header` mode, the shared secret.**
   - AWS sends a "Subscription Confirmation" email to `opsAlertEmail`. The person with AWS admin rights clicks the link.
     Worked when this prints an ARN, not `PendingConfirmation`:
     `aws sns list-subscriptions --region eu-west-1 --query "Subscriptions[?Endpoint=='<alert email>'].SubscriptionArn" --output text`
   - CDK created both token secrets with a random placeholder value. The person with AWS admin rights replaces the
     value of each configured source with the real token, as [Put a token into its secret][token-procedure] describes. The secret of an unused source stays a placeholder.
     The procedure hides the input and passes the token through a file that only the owner can read, so the token never appears as a command argument.
     The Confluence secret also holds the email of the Confluence service account.
   - Worked when: each `put-secret-value` call prints a `VersionId`.
   - Until the tokens are in, no configured source can sync: a sync fails with an error about the empty credentials or with HTTP 401, and sends 1 email, "RAG sync: import failed".
     That is expected.
   - In `secret-header` mode, the Backstage owner (owner answer 10) follows
     `frontend/packages/backstage-plugin-rag/README.md` (in the repository, not on this site), "The API's secret-header mode". Nobody
     prints the value.

10. **AWS admin rights only: activate the cost tag.** The budgets count only spend that carries the tag
    `project`. A person who can sign in to the management account (owner answer 7) does this step
    there. In a standalone account, the person with AWS admin rights does it. Do this step before Users get access. Without
    it the budget sees $0 and the monthly Spend stop never starts.
    1. Wait until the stacks exist. A new tag key can take up to 24 hours to appear on the Cost allocation tags page
       after the first resource with that tag exists.
    2. Run:

       ```bash
       aws ce update-cost-allocation-tags-status --region us-east-1 \
         --cost-allocation-tags-status TagKey=project,Status=Active
       ```

    3. Read `Errors` in the output. `"Errors": []` means the request worked. An entry with
       `TagKeysNotFoundException` means Billing does not know the key `project` yet. Wait some hours
       and run step 2 again, within the 24 hours.
    4. Activation takes effect at once. Cost Explorer shows the change after up to 24 more hours.
    5. Before the first deploy, the pre-deploy checks show a `WARN` for the inactive tag. After the stacks
       exist, they show a `FAIL` until the tag is Active. `pnpm run deploy:review` uses the same
       rule, except that a stack in `ROLLBACK_COMPLETE` does not count as existing: it refuses to write the review while the tag is inactive and the stacks exist. If the CI
       identity cannot read the tag status, the review prints a `WARN` and continues. So always run the
       check below.
    - Worked when this prints `Active`:
      `aws ce list-cost-allocation-tags --tag-keys project --region us-east-1 --query "CostAllocationTags[0].Status" --output text`

11. **AWS admin rights only: create the Owner's AWS role.** Only this role reads the audit logs, the feedback table and
    the corpus bucket, and only this role holds `logs:Unmask` ([personal data and retention][data-flow]). The repository does not define
    the role, so the person with AWS admin rights creates it in IAM, in the account `<ACCOUNT_ID>`, and reports its ARN to the Owner.
    1. Ask the Owner which sign-in (for example an IAM Identity Center group) may assume the role. The role trusts only that sign-in.
    2. Give the role these rights. They cover the read-only commands of the [runbook][runbook] and nothing else. [VERIFY: the repository holds no policy for this role, and we did not check each action against the IAM reference.]

       | Right | Resource | Why |
       |---|---|---|
       | `logs:StartQuery`, `logs:FilterLogEvents`, `logs:GetLogEvents` | The log group `/rag/audit-retrieval` | Audit records, the weekly report and the Non-answer check review |
       | `logs:GetQueryResults` | `*` (this action takes no log group) | Reading the result of a query |
       | `logs:DescribeLogGroups`, `logs:DescribeQueryDefinitions` | `*` (these actions take no log group) | The Logs Insights console and the saved query of the weekly report |
       | `logs:StartQuery`, `logs:FilterLogEvents`, `logs:GetLogEvents`, `logs:Unmask` | The log group `/rag/bedrock-invocations`, only when `invocationLogging` is `on` | Reading the invocation logs without the mask. `logs:Unmask` works only together with the read rights on the same log group |
       | `dynamodb:GetItem`, `dynamodb:Scan`, `dynamodb:DescribeTable` | `FeedbackTable` | Reading the thumbs-down reports, also the missed ones that the runbook finds by `verdict` and `timestamp` |
       | `dynamodb:GetItem` | `SystemStateTable` | Reading the Spend stop and the source locks |
       | `s3:ListBucket`, `s3:GetObject` | The corpus bucket | Reading what the sync stored and the state files |
       | `cloudformation:DescribeStackResources`, `cloudformation:DescribeStacks` | `RagIngestionStack`, `RagRetrievalStack` | Finding the names of the buckets, tables and machines |
       | `states:ListStateMachines`, `states:ListExecutions`, `states:ListMapRuns` | The 2 sync machines, their executions and their Map runs | Checking whether a sync is running |
       | `bedrock:GetIngestionJob`, `bedrock:ListDataSources` | The Knowledge Base | Reading the failure reasons of an ingestion job |
       | `scheduler:ListSchedules`, `scheduler:GetSchedule` | The sync schedules | Reading the state of a schedule |

       The runbook also holds actions that change the system: start a sync, set the Spend stop, delete objects, stop the feedback emails and disable a schedule. This role does not hold them. The runbook is written for the Owner, but the repository does not say which role runs these actions. [VERIFY]

    3. Attach the managed policy `SyncNoRedrive` to the role (section 5, check 5).
    - Worked when: the Owner confirms that they can assume the role and run a query on `/rag/audit-retrieval`.

### Deploy a new version to stacks that exist

Use this list when both stacks exist and you deploy a newer revision of the repository, or a changed
`deployment/production.json`. Steps 9 to 11 above and the one-time checks of section 5 are not repeated.

1. **Preconditions.**
   - Both stacks show `CREATE_COMPLETE` or `UPDATE_COMPLETE` (the commands in step 7 above).
   - `deployment/production.json` holds `embeddingModelArn` with the value of the last deploy. The key is required,
     and the code has no default: without it `deploy:validate` and `deployment:review` fail and name the key. A
     different value replaces the Knowledge Base, and every document must be indexed again.
   - `pnpm run deploy:validate --config deployment/production.json` prints `Deployment configuration is structurally valid`.
2. **Merge and run the review.** Merge the change to the protected branch (steps 2 and 3 above), then run
   `deployment:review` (step 4).
3. **Read the diff.** It may update resources in place. When the stacks come from a revision with the earlier names,
   the diff also shows these changes, and they are expected:
   - `RagRetrievalStack`: the input-output guardrail is renamed `rag-input-output-guardrail` and the REST API is
     renamed `rag-query-api`. Both are updates in place: the guardrail id, its published version, the API id and the
     API URL stay. A new `AWS::ApiGateway::Deployment` replaces the old one, as on every API change.
   - `RagRetrievalStack`: the log group `CostControlCircuitBreakerLogs...` is destroyed with its logs, and
     `CostControlBudgetWatcherLogs...` is added. The alarm `ObservabilityPermanentRetrievalErrorsAlarm...` and its
     metric filter are destroyed, and `ObservabilityPermanentFailuresAlarm...` with its metric filter is added.
   - `RagRetrievalStack`: the API access log group `QueryApiApiAccessLogs...` is destroyed with its logs.
     `QueryApiAccount...` (`AWS::ApiGateway::Account`) and `QueryApiCloudWatchRole...` leave the stack, but their
     deletion policy is `Retain`: the role and the account's API Gateway logging setting stay as they are.
   - `RagRetrievalStack`: the query role loses `bedrock:InvokeModelWithResponseStream`.
   - `RagIngestionStack`: a queue policy `ImportSourceScheduleDlqPolicy...` is added.
   - Stop and report (section 8) when the diff replaces or destroys anything else, above all the Knowledge Base, a data
     source, the vector index, a table or a bucket.
4. **Approve and deploy.** Get the Owner's written yes (step 6), then run `deployment:production` (step 7).
   - Worked when: the job is green and both stacks show `UPDATE_COMPLETE`. The job reads the grounding guardrail back
     and fails if it is wrong.
5. **Check the API URL.** Read it as at the start of section 5 (`RAG_BASE_URL`). It must equal the value of
   `rag.apiBaseUrl` in the Backstage `app-config.yaml`, without the last `/`. If it differs, the Backstage owner updates
   `rag.apiBaseUrl` as `frontend/packages/backstage-plugin-rag/README.md` (in the repository, not on this site) says.
6. **Run the quick check.** Section 5, check 3, with a question that worked before. Worked when: it exits 0.
7. **Check the alarms and the email.** Run the command of section 5, check 4.
   - Worked when: `ObservabilityPermanentFailuresAlarm` is in the list, in `OK` or `INSUFFICIENT_DATA`, and no other
     alarm is in `ALARM` that was not in `ALARM` before the deploy.
   - The alarms send to the topic `OpsAlerts`, which the deploy does not replace, so the email subscription stays.
     Confirm it with the `aws sns list-subscriptions` command of step 9 above: it prints an ARN, not `PendingConfirmation`.
8. **Check Backstage.** Ask 1 question on the Backstage page from section 5, check 9. Worked when: Backstage shows an
   answer with at least 1 citation.

---

## 5. Checks after the deploy

Run these checks after section 4. Each `/query` call that passes the cost guard spends 1 question of the Daily question cap, also when it ends in a refusal.
In mode `secret-header`, the live Evaluation runner cannot send the secret. Complete check 8's setup and
report that the live run remains open.
The full list of checks that must pass before Users get access is on [Checks before access opens][manual-cdk].
First set 2 names that the later checks use: the query function and the API URL. Find the query function in `RagRetrievalStack`:

```bash
aws cloudformation list-stack-resources --region eu-west-1 --stack-name RagRetrievalStack \
  --query "StackResourceSummaries[?ResourceType=='AWS::Lambda::Function' && contains(LogicalResourceId,'QueryFn')].[LogicalResourceId,PhysicalResourceId]" --output table
```

Confirm the table has exactly 1 query function. If it does not, stop and report. Set `QUERY_FN` to its
physical ID, then read the API URL:

```bash
QUERY_FN="<query-function-physical-id>"
RAG_BASE_URL="$(aws cloudformation describe-stacks --region eu-west-1 --stack-name RagRetrievalStack \
  --query "Stacks[0].Outputs[?starts_with(OutputKey,'QueryApiEndpoint')].OutputValue | [0]" --output text)"
```

1. **The model profile has the cost tag.** The query function's `MODEL_ARN` is an
   `application-inference-profile` ARN with the tag `project=rag-system`.

   ```bash
   aws lambda get-function-configuration --region eu-west-1 --function-name "$QUERY_FN" \
     --query "Environment.Variables.MODEL_ARN" --output text
   aws bedrock list-tags-for-resource --region eu-west-1 --resource-arn <MODEL_ARN> --query "tags[?key=='project'].value" --output text
   ```

   - Worked when: the first command prints `arn:aws:bedrock:eu-west-1:<ACCOUNT_ID>:application-inference-profile/<id>`,
     and the second, with that ARN, prints `rag-system`.

2. **A sync completes.** The sync copies the configured pages into the search index. It runs as 2
   state machines: ImportSource (1 run per source) and IndexSource. Start ImportSource once per source,
   after the tokens are in. A first import of about 960 GitLab projects takes hours, plus the
   indexing. No throughput figure is measured yet.

   ```mermaid
   sequenceDiagram
     participant DP as Deployer
     participant EX as ImportSource
     participant Q as SQS queue
     participant CO as Consumer Lambda
     participant IS as IndexSource
     participant KB as Knowledge Base
     DP->>EX: start-execution, input {"source": "gitlab"}
     EX->>EX: AcquireImport, 1 child per project, CleanupRemovedContent
     EX->>Q: SendIndexRequest, 1 message
     Q->>CO: 1 message
     CO->>IS: start, name gitlab-RUN
     IS->>KB: StartIngestionJob, poll every 60 s
     KB-->>IS: COMPLETE
     IS->>IS: FinaliseResult writes the last complete sync
   ```

   Any failure the machine handles ends in 1 email to `OpsAlerts`: "RAG sync: import failed" or "RAG sync: index failed". A machine timeout or a manual stop sends no such email: the alarms `TimedOutExecutionsAlarm` and `AbortedExecutionsAlarm` notify `OpsAlerts` instead.

   ```bash
   RUN="manual-$(date -u +%Y%m%dT%H%M%SZ)"
   IMPORT_SM=$(aws stepfunctions list-state-machines --region eu-west-1 \
     --query "stateMachines[?contains(name,'ImportSourceMachine')].stateMachineArn" --output text)
   INDEX_SM=$(aws stepfunctions list-state-machines --region eu-west-1 \
     --query "stateMachines[?contains(name,'IndexSourceMachine')].stateMachineArn" --output text)
   aws stepfunctions start-execution --region eu-west-1 --state-machine-arn "$IMPORT_SM" \
     --name "$RUN" --input '{"source":"gitlab"}'
   # Later: the ImportSource run first, then the IndexSource run named gitlab-$RUN.
   aws stepfunctions describe-execution --region eu-west-1 --query "[status,output]" --output text \
     --execution-arn "${IMPORT_SM/:stateMachine:/:execution:}:$RUN"
   aws stepfunctions describe-execution --region eu-west-1 --query "[status,output]" --output text \
     --execution-arn "${INDEX_SM/:stateMachine:/:execution:}:gitlab-$RUN"
   ```

   The state machine names start with `ImportSourceMachine` and `IndexSourceMachine`.

   - Worked when: the IndexSource command prints `SUCCEEDED`, and its output holds `"finalised":{"status":"indexed"`.
     That status means the run wrote the last complete sync of the source.
   - `RUNNING` means wait and ask again. `ExecutionDoesNotExist` for IndexSource while ImportSource runs means wait.
   - ImportSource prints `SUCCEEDED` when it skips the run. A skipped run has `"acquired":false` in its output.
     It means another run owns the source, and IndexSource never starts. Wait for the other run to end, then start again.
   - IndexSource also prints `SUCCEEDED` for `"status":"released"` with `"reason":"importIncomplete"`. A document
     could not be read, so the run wrote no last complete sync. Go to section 6, row "A freshness alarm stays in `ALARM`".
   - `FAILED` means go to section 6. Repeat with `{"source":"confluence"}` and a new run name for Confluence.
   - When a sync completes with the real tokens, set `"syncSchedulesEnabled": true` in
     `deployment/production.json` and deploy again. The schedules stay off until then.

3. **1 question gets a cited answer.** Ask a question that an indexed page answers.

   ```bash
   curl -sS -X POST -H 'Content-Type: application/json' \
     -d '{"text":"<a question your indexed pages answer>"}' \
     "${RAG_BASE_URL}query"
   ```

   - Mode `none`. Worked when: the reply has `"refused":false`, at least 1 entry in `citations`,
     and an `index` with `"partial":false`. With `"partial":true`, see section 6.
   - A reply with `"refused":true` and no citations means the index does not hold an answer. Try a
     question copied from an indexed page.
   - Mode `none`: then run the quick check with the question that worked. It also checks that a question
     outside the pages is refused and that a request with empty text is rejected.

     ```bash
     RAG_BASE_URL="$RAG_BASE_URL" RAG_QUICK_CHECK_GROUNDED_Q="<the question that worked>" pnpm run quick-check
     ```

     Worked when: it exits 0. It prints how many questions of the Daily question cap it used; report its summary.
   - Mode `secret-header`. This call sends no secret. Worked when: HTTP 403 with
     `"kind":"request/forbidden"`. Then a User asks the same question in Backstage. Worked when:
     Backstage shows an answer with at least 1 citation.

4. **The alarms exist and the email works.**

   ```bash
   aws cloudwatch describe-alarms --region eu-west-1 --alarm-name-prefix Rag \
     --query 'MetricAlarms[].[AlarmName,StateValue]' --output text
   ```

   - Worked when: the email from section 4, step 9 is confirmed.
   - Some alarms can still be in `ALARM`, and that is expected:
     - A freshness alarm (`IndexSourceSourceFreshnessAlarmgitlab`, `IndexSourceSourceFreshnessAlarmconfluence`)
       before the first completed sync of its source. If it stays in `ALARM` more than 4 hours after check 2
       ended, follow section 6.
   - Any other alarm in `ALARM`: read its row in [operations runbook][runbook], "Alarms & audit", then stop and report.

5. **Redrive is denied.** The stack creates the managed policy `SyncNoRedrive`. It denies
   `states:RedriveExecution` on both sync machines. A redrive resets the machine
   timeout, and the fixed ownership expiry relies on that timeout. Step Functions has no resource policy. So the
   person with AWS admin rights attaches this policy to every role that the Owner or the Deployer uses.
   - Find it: `aws cloudformation describe-stack-resources --region eu-west-1 --stack-name RagIngestionStack --query "StackResources[?contains(LogicalResourceId,'SyncNoRedrive')].PhysicalResourceId" --output text`
   - Worked when: the person with AWS admin rights confirms that the policy is attached to those roles.

6. **The API accepts only TLS 1.2 or newer.** Run checks API-2 and API-4 of the [release checks][release-checks]. Worked when both give their expected result.

7. **A thumbs-down report sends 1 email.** In Backstage, a User clicks thumbs-down, optionally picks a category or
   writes a comment, and clicks "Send report". The thumbs-down alone sends nothing.
   - Worked when: 1 email arrives at `opsAlertEmail` within about 1 minute. [Feedback emails][runbook-feedback] in the runbook describes its subject and body.

8. **The Evaluation over the company pages.** Do this check after check 2 shows `"status":"indexed"` for a source. It
   builds the Evaluation set: questions from the company pages with known good answers, each approved
   by the owner. The evaluation decision says that its scores must block nothing. Scores block nothing unless
   someone sets the CI variable `EVAL_OBSERVATIONS`, so leave it unset. Mode `none` only: in mode
   `secret-header` the runner sends no secret and gets 403. Then do steps 1 to 4, skip step 5, and report that.
   Each case asks 1 question of the Daily question cap. You need `pnpm install` done, `bedrock:InvokeModel` on the
   draft profile and on its model in each EU Region that the profile routes to, and `logs:FilterLogEvents`
   on `/rag/audit-retrieval`.
   1. Copy the indexed pages to your machine. Confluence pages are HTML; the script reads their text.

      ```bash
      CORPUS_BUCKET=$(aws cloudformation describe-stack-resources --region eu-west-1 --stack-name RagIngestionStack \
        --query "StackResources[?ResourceType=='AWS::S3::Bucket' && contains(LogicalResourceId,'CorpusBucket')].PhysicalResourceId" --output text)
      aws s3 sync "s3://$CORPUS_BUCKET/gitlab/" ./company-corpus/gitlab/ --region eu-west-1
      aws s3 sync "s3://$CORPUS_BUCKET/confluence/" ./company-corpus/confluence/ --region eu-west-1
      ```

   2. Draft the candidates. `DRAFT_MODEL_ARN` is the `eu.` Haiku 4.5 inference profile ARN (section 2, check 3).

      ```bash
      DRAFT_MODEL_ARN=<eu. Haiku inference profile ARN> pnpm run eval:draft \
        --corpus company-corpus --pages 30 --pairs 5 --seed 0 --out evaluation-set-candidates.md
      ```

      - Worked when: it prints `wrote evaluation-set-candidates.md: N candidates (K keep, D drop) from P pages and Q pairs`.
      - `--pages 30 --pairs 5` samples up to 30 pages and 5 page pairs, not 30 approved cases. The owner decides the final count.
   3. Send `evaluation-set-candidates.md` to the owner. The owner approves, edits or removes each case.
      Each `expectAnswerContains` must name every fact that must be right: names, numbers, flags.
   4. Write the approved cases into `eval/company/evaluation_set.json`, in the shape of
      `eval/evaluation_set.json`. Copy `eval/pass_marks.json` to `eval/company/pass_marks.json`.
      Commit both files on a new branch, as in section 4, step 2. Never commit `company-corpus/` or the
      candidates file. The pipeline checks the shape of both files.
   5. Run the Evaluation and score it. Both commands use the company files.

      Each case uses 1 question from the shared daily cap. The checked-in production cap is 125. If the set exceeds the remaining allowance, plan multiple UTC days or obtain an approved cap change before the run.

      ```bash
      RAG_BASE_URL="$RAG_BASE_URL" RAG_AUDIT_LOG_GROUP=/rag/audit-retrieval EVAL_OBSERVATIONS_OUT=run.json \
        pnpm run eval:live
      pnpm run eval:score --observations run.json
      ```

      - Worked when: both print 1 line per case and 1 line per category. Exit code 2 (`INCONCLUSIVE`)
        names what was not measured, for example the Daily question cap. Exit 1 is a score below a pass mark: report it.
      - Report the per-category lines to the owner. The owner sets the pass marks from this first run.
   6. Calibrate the grounding threshold. `groundingThreshold` in `deployment/production.json` is 0.6, a
      provisional value: an answer whose grounding score is below it is refused. Send the owner the Refusal
      correctness lines, every approved case that was refused, and every case that was answered with a wrong fact.
      The owner picks the value. Change `groundingThreshold`, deploy as in section 4, and run step 5 again.
      - Worked when: the owner confirms the value in writing.

9. **A Backstage page for the owner's demo.** The owner presents the service live, so the owner
   needs a Backstage page that shows the chat widget. Do this check after a User got a cited
   answer in Backstage (check 3).
   1. Ask the Backstage owner (owner answer 10) for the URL of the page that shows the chat widget.
   2. Ask 1 question on that page that an indexed page answers.
   3. Report to the owner: the page URL, who can open it (sign-in or network), and the question you asked.
   - Worked when: the page shows an answer with at least 1 citation link, and the owner confirms
     that they can open the page from the laptop they present from.
   - Each question in the demo spends 1 question of the Daily question cap. If the owner plans a
     rehearsal and a talk on the same UTC day, tell the owner the cap value.

10. **The full Evaluation run with the AgentCore judges.** Do this check after check 8 approved the company set, in
    mode `none` only (in mode `secret-header` the runner gets 403; report that this run remains open). This is the
    first run that goes from the question to the judged score: the judges were proven against AWS only on fixture
    data. The run uses the company files when `eval/company/` exists, and the sample files otherwise.
    Each case uses 1 question of the Daily question cap, and each answered case makes 4 `Evaluate` calls to
    AgentCore. The question, the answer and the passages go to AgentCore in eu-west-1. You need `pnpm install` done,
    `logs:FilterLogEvents` on `/rag/audit-retrieval` and `bedrock-agentcore:Evaluate`. Check the remaining cap
    first, as in check 8, step 5.
    1. Run the cases against the API, then score the observations with the judges.

       ```bash
       RAG_BASE_URL="$RAG_BASE_URL" RAG_AUDIT_LOG_GROUP=/rag/audit-retrieval EVAL_OBSERVATIONS_OUT=judged-run.json \
         pnpm run eval:live
       pnpm run eval:score --observations judged-run.json --judge agentcore
       ```

    2. Report to the owner the full output, the per-category scores (faithfulness, correctness and relevance next to
       citation recall and refusal correctness) and the exit code of `eval:score`. The owner sets the pass marks.
    - Worked when: `eval:score` prints 1 line per case and 1 line per category, with the judge scores, and exits
      with 0 (every category with a pass mark meets it) or 1 (a category is below its pass mark; report it).
    - Exit code 2 is inconclusive: a case has no answer or no judge verdict, a file cannot be read, or a usage error.
      The output names what was not measured. Report it; do not run again before the owner decides, because a
      run spends the cap again.

Optional, mode `none` only: the Bruno collection, by `bruno/README.md`, "Against
production".

Then run the [release checks][release-checks]. They list the must-pass check ids
(IAM-1, API-2 to API-4, FB-3 and META-1). Last, go through [Checks before access opens][manual-cdk] with the Owner.

Report every command and its output.

---

## 6. When something fails

The alarm names on this page are the middle part of the real name. CloudFormation adds the stack name
before it and a random suffix after it.

| Symptom | Cause | Fix |
|---|---|---|
| `Limit exceeded` on the anomaly monitor | An AWS-services Cost Anomaly monitor exists already | Set `anomalyMonitorArn` (section 2, check 6), then section 4, step 8 |
| The importer log of `gitlab` shows `RAG_INGEST_PROJECT_STALE`, and the email "RAG sync: import failed" names `ListingUnavailable` | The GitLab token is missing, wrong, or lacks `read_api`. A 401 does not fail `ImportBatch`. | Section 4, step 9, then section 5, check 2 |
| The same signs for Confluence | The token type and the `confluenceBaseUrl` form do not match, or a scope is missing | Section 2, check 5 |
| `"partial":true` in `index`, and `RAG_INGEST_PROJECT_STALE` in the importer log names a project or space | The path is wrong. Alarm: `GitLabImportStaleProjectAlarm` (Confluence: `ConfluenceImportStaleProjectAlarm`) | Fix `deployment/production.json`, then section 4, step 2. |
| `"partial":true` in `index`, and `RAG_INGEST_PROJECT_STALE` gives an HTTP 401 or 403 reason | A token cannot read the project or space. Same alarm | Section 4, step 9. |
| `"partial":true` in `index`, and `RAG_INGEST_HELD_BACK` in the importer log names a document | The importer excluded the document. Alarm: `GitLabImportHeldBackAlarm` (Confluence: `ConfluenceImportHeldBackAlarm`) | Report it. The Content owner fixes it at the source. |
| A freshness alarm stays in `ALARM` more than 4 hours after section 5, check 2 ended | That source has no verified last complete sync. The run skipped it (`"acquired":false`), the import was incomplete, or the ingestion job did not end `COMPLETE` with 0 document failures. | Follow the alarm's row in [operations runbook][runbook], "Alarms & audit". If the fix is not a token or a value in `deployment/production.json`, stop and report. |
| 403 `request/forbidden` from Backstage | Backstage has no shared secret, or the wrong one | Section 4, step 9 |
| `ImportBatch` times out for the same project or space on every run (`Task timed out after 900.00 seconds`; `GitLabImportDurationAlarm` fired first) | A large project or space normally does not time out: the importer stops at the time margin, returns `more`, and the next call continues. A hard timeout means 1 operation ran past that margin. The call then ends without a `RAG_INGEST_SCOPE_DONE` line. The catch marks the child `unsafe`, the run waits 960 s, releases the source and sends the email "RAG sync: import failed". | None. The importer saves its progress after each batch in the state file of that project or space (`ingestion-state/<source>/<URL-encoded project or space>.json`), and the next run continues from there. If the same project or space times out 3 runs in a row, stop and report. Include the Lambda `REPORT` lines (they show the duration) and the Step Functions execution history (it shows which call timed out). |
| A deploy to existing stacks fails with `Cannot update export RagIngestionStack:ExportsOutputRef... as it is in use by RagRetrievalStack`, and `RagIngestionStack` shows `UPDATE_ROLLBACK_COMPLETE` | The change replaces a `RagIngestionStack` resource that `RagRetrievalStack` reads, for example SystemStateTable (CDK id `FreshnessTable`) after a key change. CloudFormation refuses to change a used export and rolls back. A first deploy cannot show this. | Stop and report (section 8). Do not delete a stack, because that loses the API URL, and a replaced SystemStateTable loses the Spend stop. The fix is a code change: a 2-step deploy that keeps the old export for 1 deploy. |
| The deploy fails with `Specified ReservedConcurrentExecutions for function decreases account's UnreservedConcurrentExecution below its minimum value` | The account limit is under 20 + both importer `concurrency` values + 100 (section 2, check 8) | Request the quota increase, then deploy again |
| `AWS account mismatch: expected …, got …` | The CI identity is in the wrong account | Fix the CI identity (section 2, check 7) |
| `review artifact was created for a different git revision`, or `<path>/deployment-review.json is not a valid review artifact` | The review is for another revision (first message), or the file is missing or damaged, for example because the GitLab artifact expired after 1 day (second message) | Run section 4, step 4 again |
| `the synthesized templates differ from the reviewed templates` | The templates changed after the review | Run the review job again and approve the new diff |
| The TLS policy update is refused, or `apiStatus` stays `UPDATING` after 30 minutes (`aws apigateway get-rest-api`) | API Gateway is still applying the change, or it refused the policy | Wait 30 minutes and read again. If it stays, stop and report the full output and the CloudFormation event (section 8). Do not delete the API. |
| `deployment:review` fails with `vector index mode is ... not ENHANCED` | The vector index is not in mode `ENHANCED`, so every hybrid search would fail | Stop and report (section 8). The owner changes the index mode; the S3 Vectors `UpdateIndexMode` API changes it in place. No re-ingest is needed. Then run section 4, step 4 again. |
| `FeedbackNotifyDlqAlarm` is in `ALARM` | A thumbs-down email failed 3 times or was over 1 hour old. Users are not affected. | Read the message in `FeedbackNotifyDlq`, the Pipe error log and the row in [operations runbook][runbook]. A permission error means a role or topic policy fault: stop and report, because code would need to change. |
| `S3VectorsKbKbIngestionFailureAlarm`, or failed documents in an ingestion job | The Knowledge Base can refuse the `STRING_LIST` attribute `identifiers` | Read the failure reasons with `aws bedrock-agent get-ingestion-job`. If they name `identifiers`, stop and report them with the document keys: code would need to change. |
| No feedback email arrives within 10 minutes of a sent thumbs-down report | The email subscription is `PendingConfirmation`, the Pipe is not `RUNNING`, or the email failed | Check the subscription of `OpsAlerts` is confirmed (section 4, step 9). Check the feedback Pipe is `RUNNING`. CloudFormation generates its name, so read the name first: `PIPE=$(aws cloudformation list-stack-resources --region eu-west-1 --stack-name RagRetrievalStack --query "StackResourceSummaries[?ResourceType=='AWS::Pipes::Pipe'].PhysicalResourceId" --output text)`, then `aws pipes describe-pipe --region eu-west-1 --name "$PIPE" --query CurrentState`. Check `FeedbackNotifyDlq` and `FeedbackNotifyDlqAlarm`. If both are clear and the subscription is confirmed, stop and report. |

---

## 7. Where the details live

- [Use HIBA from an AI coding tool][ai-tool]: Cursor is the intended coding client, but its connection has not been tested.
  The test gateway is development-only and exists only when a developer deploys it. Production builds refuse it.
  A company gateway needs client identity, access controls and approval before use.
- Agent skill: `skills/ask-hiba/SKILL.md` reads the API URL from `ASK_THE_DOCS_URL` and works only in mode
  `none`. It has no default URL: a User sets `ASK_THE_DOCS_URL` to the URL of the API to ask.
- `frontend/packages/backstage-plugin-rag/README.md` (in the repository, not on this site): the Backstage install and the shared secret (section 4, step 9).
- [Checks before access opens][manual-cdk]: the list of checks before access opens, and the cleanup after a failed first deploy, for the person with AWS admin rights.
- [Sources and tokens][sources]: each source, its token and its settings.
- `deployment/README.md` (in the repository, not on this site): the optional keys of `production.json`.
- [GitLab CI pipeline][ci-pipeline]: each CI job, the rules of the production jobs and the CI check.
- [Operations runbook][runbook]: each alarm and its first action, after the handover.
- [Owner checklist][owner-checklist]: the Owner's open decisions, and the review of the Non-answer check 1 month after go-live.
- The [decision log][decision-log] and the ADRs hold the decisions behind the rules on this page:
  - ADR-0019 and ADR-0020: API mode `none` and API mode `secret-header`.
  - ADR-0010 and D-269: everyone with Backstage access can read what is indexed.
  - D-213: evaluation scores block nothing.
  - D-267: the `sourceImport` rate rule.
  - D-270 and D-271: the thumbs-down email and its trigger.
  - D-273: the conversation window and the budget rule.
  - D-291: the Standard tier of the grounding guardrail and its read-back.
  - D-298: the Non-answer check and its review.

---

## 8. Stop and report when

You change only the values in `deployment/production.json`, the 2 company evaluation files
(`eval/company/evaluation_set.json`, `eval/company/pass_marks.json`), the GitLab project settings, and the AWS
actions this guide lists. Stop and report when anything else would need to change, and when:

- A fix needs a change to code, tests, scripts, `.gitlab-ci.yml`, `cdk.json` or a document.
- The account requires a tag, a name prefix, a KMS key, a permissions boundary or a bootstrap
  qualifier that this page does not list.
- A check gives a result that this page does not describe.
- This page leaves you to guess, to ask, or to read code.

Report: the section and step number, the exact command, and its full output. Do not guess. Do not
work around a refusal.

<!-- Link targets for the reference-style links above. The docs site (docs/deployer-guide.md) redefines them from docs/. -->
[dev-guide]: docs/deploy-dev-from-a-laptop.md
[runbook]: docs/RUNBOOK.md
[runbook-withdrawn]: docs/RUNBOOK.md#withdrawn-content
[runbook-feedback]: docs/RUNBOOK.md#feedback-emails
[agents]: AGENTS.md
[manual-cdk]: docs/checks-before-access.md
[sources]: docs/sources-and-tokens.md
[token-procedure]: docs/sources-and-tokens.md#put-a-token-into-its-secret
[release-checks]: docs/release-checks.md
[ci-pipeline]: docs/ci-pipeline.md
[owner-checklist]: docs/owner-checklist.md
[ai-tool]: docs/connect-ai-coding-tool.md
[decision-log]: docs/decision-log.md
[data-flow]: docs/system/data-flow-inventory.md
[home]: docs/index.md
