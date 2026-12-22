# 2. Deploy through GitLab CI

In order to create the 2 stacks in the company AWS account, we run the filled `deployment/production.json` through the company GitLab pipeline: review the diff, record approval in writing, and start the deploy.
We start from the decisions settled in [Decisions and values to settle](prepare.md#decisions-and-values-to-settle) and from a deployment file that passes the structure check `pnpm run deploy:validate`, as [1. Prepare](prepare.md) shows. When a step gives a result that is not described here, we stop and report, as the [deployment guide](../deployer-guide.md) says. To see what to do when a deploy step fails, read [When a deploy step fails](when-a-step-fails.md).

The 2 manual jobs are `deployment:review`, which shows the diff and writes the file `deployment-review.json`, and `deployment:production`, which deploys only what that file names, including a hash of the synthesised templates, so your review applies to exactly the diff you read. You click Run on each job in the GitLab pipeline page. Besides these, the pipeline runs 6 validation jobs on every branch, such as `cfn-lint`, which validates the synthesised CloudFormation templates against `eu-west-1`, `dependency-audit`, which asks an audit service about the npm packages, and `documentation`, which builds these pages. To see what each CI job does, read the [GitLab CI pipeline](../ci-pipeline.md) page.

We deploy in this order: set up the GitLab project, push the repository and merge the filled file, review the diff, record written approval, and then run the deploy.

??? example "The deploy steps in order"

    ```mermaid
    flowchart TD
      S["Set up the GitLab project"] --> A["Steps 1 to 3: push, merge,<br/>6 validation jobs green"]
      A --> B["Step 4: run deployment:review"]
      B --> C["Steps 5 and 6: read the diff,<br/>record approval within 1 day"]
      C --> D["Step 7: run deployment:production"]
      D --> E["3. Verify and go live"]
      D -.->|"fails"| F["When a deploy step fails"]
    ```

## Set up the GitLab project

In order to let the pipeline run, a person with the Maintainer role in the GitLab project settled in [item 9](prepare.md#decisions-and-values-to-settle) sets up the runner, the project settings and the CI/CD variables, because `.gitlab-ci.yml` cannot set these itself.

### The runner

In order to run the pipeline jobs, GitLab needs a runner that uses the Docker executor, so that it runs each job in a Docker container, and that can reach these hosts:

| Host | Used by |
|---|---|
| `docker.io` | Every job, for its image |
| `registry.npmjs.org` | Every Node job, and the audit service that the `dependency-audit` job asks |
| `awscli.amazonaws.com` | The 2 deploy jobs, which install AWS CLI v2 |
| `deb.debian.org` | The 2 deploy jobs, which run `apt-get` |
| `pypi.org` and `files.pythonhosted.org` | The `documentation` and `cfn-lint` jobs, which run `pip install` |

If the company sends npm traffic through its own registry, that registry must answer `pnpm audit`. If the `dependency-audit` job fails with a network or 404 error, stop and report.

No job in `.gitlab-ci.yml` has `tags:`. Therefore, in Settings, CI/CD, Runners, confirm an active Docker-executor runner is online and shows "Run untagged jobs" (and "Protected" if it carries an AWS role). If no such runner exists, stop and report, because adding `tags:` is a change to `.gitlab-ci.yml`. The 6 validation jobs in step 1 of [Run the deploy](#run-the-deploy) confirm network reachability to `docker.io`, `registry.npmjs.org`, `pypi.org` and `files.pythonhosted.org`. They never reach `awscli.amazonaws.com` or `deb.debian.org`, which only the 2 deploy jobs use, so `deployment:review` is the first job that tests those 2 hosts.

### The project settings

1. Check that the default branch is protected, in Settings, Repository, Protected branches. GitLab protects the default branch when it creates a project. You merge to it in step 2 of "Run the deploy" below. Both manual jobs run only on the default branch, one at a time (`resource_group: production`).
2. Create a protected environment named `production`, with the people settled in [item 8](prepare.md#decisions-and-values-to-settle) as allowed to deploy to production.
3. Add the CI/CD variables in the table below.

| Variable | Value | Settings |
|---|---|---|
| `DEPLOYMENT_ENABLED` | `true` | Protected. Without it the 2 deploy jobs do not exist. If it is not protected, the deploy job appears on every branch. |
| `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_SESSION_TOKEN` | Short-lived credentials for the AWS identity below, when the runner has no role of its own. These are the standard names that the AWS CLI and CDK read. | Protected, so that only jobs on protected branches receive them |
| `EVAL_OBSERVATIONS` | Leave it unset | Optional. When set, `eval-gate` scores that observations file and reports without blocking ([GitLab CI pipeline](../ci-pipeline.md)). |

Confirm the setup in GitLab: `main` appears under Settings → Repository → Protected branches, `production` appears under Settings → CI/CD → Protected environments with only the people settled in item 8, and Settings → CI/CD → Variables shows `DEPLOYMENT_ENABLED` as `true` and Protected (with any `AWS_*` credential variables also Protected and `EVAL_OBSERVATIONS` unset).

### The AWS identity

In order to deploy, the 2 deploy jobs need an AWS identity in the account `<ACCOUNT_ID>`. The person with AWS admin rights from [item 7](prepare.md#decisions-and-values-to-settle) creates it with the rights in the table below. The jobs get the identity in one of 2 ways:

- As short-lived credentials in protected CI/CD variables. Then only jobs on protected branches receive them. Short-lived credentials expire, so fresh ones must be in the variables before each run of `deployment:review` and of `deployment:production`, also for each later deploy, set by the person confirmed in [item 9](prepare.md#decisions-and-values-to-settle).
- As a role that the runner already has. Then every job on that runner receives the role, on every branch, so the runner admin must mark the runner as protected.

On an EC2 runner, set the instance metadata hop limit to 2 or more. With a lower limit, Docker containers cannot reach the instance role and the jobs get no credentials.

The pipeline file defines no OIDC (`id_tokens`) block. If the company requires one, stop and report.

In order to stop a deploy that breaks a rule, `deployment:review` checks that the model profile points only to EU Regions, that the `project` cost-allocation tag is active and that the vector index is in mode `ENHANCED`, and both jobs verify the grounding guardrail. The identity needs the rights below for these checks and for the deploy itself.

In the table, `<Q>` is the bootstrap qualifier from the CDK bootstrap check, `hnb659fds`, and a bootstrap role is a role that the CDK bootstrap creates in the account.

| Right | Resource | Job that needs it | Why |
|---|---|---|---|
| `sts:GetCallerIdentity` | `*` | both | Checks that the job is in `expectedAccountId`. |
| `sts:AssumeRole` | `arn:aws:iam::<ACCOUNT_ID>:role/cdk-<Q>-deploy-role-<ACCOUNT_ID>-eu-west-1` | both | `cdk diff` and `cdk deploy` act through this bootstrap role. |
| `sts:AssumeRole` | `arn:aws:iam::<ACCOUNT_ID>:role/cdk-<Q>-file-publishing-role-<ACCOUNT_ID>-eu-west-1` | both | Uploads the Lambda code and the templates. |
| `sts:AssumeRole` | `arn:aws:iam::<ACCOUNT_ID>:role/cdk-<Q>-lookup-role-<ACCOUNT_ID>-eu-west-1` | both | CDK reads the deployed template through it when it cannot use the deploy role. |
| `bedrock:GetInferenceProfile` | The `modelArn` profile, and the `nonAnswerCheckModelArn` profile when it is set | `deployment:review` | The check that the model profile points only to EU Regions. |
| `cloudformation:DescribeStacks` | `arn:aws:cloudformation:eu-west-1:<ACCOUNT_ID>:stack/RagIngestionStack/*` and `.../stack/RagRetrievalStack/*` | `deployment:review` | Finds out if the stacks exist. The right is required: without it, the cost tag check and the index mode check only warn, so the review passes while the cost tag is inactive. |
| `cloudformation:ListStackResources` | `arn:aws:cloudformation:eu-west-1:<ACCOUNT_ID>:stack/RagIngestionStack/*` | `deployment:review` | Finds the vector index, so the job can read its mode. Without it, every review after the first deploy fails with `vector index mode is unreadable`. |
| `s3vectors:GetIndex` | `arn:aws:s3vectors:eu-west-1:<ACCOUNT_ID>:bucket/*/index/*` | `deployment:review` | Reads the index mode. Without it, a review after the first deploy fails. |
| `ce:ListCostAllocationTags` | `*` (Region us-east-1) | `deployment:review` | Reads whether the cost tag is active. Without it, the cost tag check only warns. |
| `cloudformation:ListStackResources` | `arn:aws:cloudformation:eu-west-1:<ACCOUNT_ID>:stack/RagRetrievalStack/*` | both | Finds the query function, so the job can read back the grounding guardrail that it uses. In the review job a failure only warns; in the deploy job it fails the job. |
| `lambda:GetFunctionConfiguration` | `arn:aws:lambda:eu-west-1:<ACCOUNT_ID>:function:RagRetrievalStack-*` | both | Reads `GUARDRAIL_ID` and `GUARDRAIL_VERSION` of the query function. |
| `bedrock:GetGuardrail` | `arn:aws:bedrock:eu-west-1:<ACCOUNT_ID>:guardrail/*` | both | Reads the published grounding guardrail version and checks its tier. |

The CDK bootstrap image-publishing role is not needed, and the 6 validation jobs need no AWS rights.

Confirm the deploy identity targets the right account by running `aws sts get-caller-identity --query Account --output text` with those credentials and checking it prints `<ACCOUNT_ID>`. Running `deployment:review` in step 4 of [Run the deploy](#run-the-deploy) exercises the rights marked `deployment:review` or `both` in the table above, but a green review does not confirm all 12 rights. A missing right that the table says only warns gives a `WARN` line in the log and a green job. Before the first deploy there is no index and no query function, so the index mode and guardrail reads cannot run. `deployment:production` exercises the guardrail read, and the index mode read runs at the next `deployment:review` after the first deploy. Read every `WARN` line of the review log, and fix the missing right before the deploy (the GitLab CI pipeline has not run live).

??? note "Placeholder comment in `.gitlab-ci.yml`"

    The header of `.gitlab-ci.yml` has a comment saying the destination project is a placeholder. GitLab ignores comments, so leave it as it is.

## Run the deploy

In order to create the 2 stacks, we push the repository to the company GitLab, merge the filled file, review the diff, record approval and deploy.

1. Push your clone from [1. Prepare](prepare.md#fill-the-deployment-file) to the company GitLab project from [item 9](prepare.md#decisions-and-values-to-settle), so that the repository is in the company GitLab. If the project does not exist, create it first. Push `main` before you commit the filled file, so that `main` still holds the placeholder file:

   ```bash
   git remote add company <URL of the company GitLab project>
   git push company main
   ```

   Then make sure the settings of "Set up the GitLab project" above are in place.
   - After the push, the pipeline of `main` starts and shows the 6 validation jobs.
   - If `DEPLOYMENT_ENABLED` is set already, this pipeline also shows the 2 manual deploy jobs. Do not run them yet. `deployment:review` fails here because `main` still holds the placeholder file.
2. Put the filled `deployment/production.json` on a new branch, push the branch to `company`, open a merge request, review it and merge it to the protected branch.
   - The pipeline of your branch shows 6 green jobs.
   - The 2 deploy jobs do not appear on this branch, because `DEPLOYMENT_ENABLED` is protected and only protected branches receive it.
3. Open the pipeline of the protected branch. After the merge, GitLab runs the same 6 jobs on the protected branch.
   - You see 6 green jobs, and the jobs `deployment:review` and `deployment:production` show as manual. If they are missing, check that `DEPLOYMENT_ENABLED` is available to this pipeline, is protected and equals `true`, and that the pipeline is the protected-branch pipeline, not a merge-request pipeline.
   - If a validation job fails, stop and report, because local tests are the only check of the pipeline file before it runs in the company GitLab.
4. Run `deployment:review` by clicking Run on it.
   - You see a green job. The log shows the model Region check report and the diff, and the job has the artifact `deployment-review.json`.
   - The log also shows a line about the vector index mode. Before the first deploy it is a `WARN` (`no index yet`). After the first deploy it must be `PASS vector index mode is ENHANCED`. A `FAIL` stops the review. To see what to do, read [When a deploy step fails](when-a-step-fails.md).
   - The log also shows the cost tag check. Before the first deploy, an inactive cost tag is a `WARN`.
5. Read the whole diff in the job log.
   - The diff names only `RagIngestionStack` and `RagRetrievalStack`, and every resource is an addition. In a new account nothing is replaced or destroyed. If anything is, stop and report.
   - When the stacks exist already, follow "Deploy a new version to stacks that exist" below instead.
6. Record a person's written approval of the diff for this pipeline. If an agent ran `deployment:review`, send the diff to the Owner and wait for a written yes: an agent must not approve a diff or click `deployment:production`.
   - The review artifact expires 1 day after the review job ran. Record approval and run the next step within that day; after that, run the review again and check the new diff.
7. Run `deployment:production`: a person allowed on the `production` environment clicks Run. That click is the deploy trigger, because CDK does not ask again, so click only after a person has checked and approved the diff. The first deploy takes 15 to 30 minutes, an estimate, because no production deploy has run yet.

   The job is green, and each command prints `CREATE_COMPLETE`:

   ```bash
   aws cloudformation describe-stacks --stack-name RagIngestionStack --region eu-west-1 --query "Stacks[0].StackStatus" --output text
   aws cloudformation describe-stacks --stack-name RagRetrievalStack --region eu-west-1 --query "Stacks[0].StackStatus" --output text
   ```

   - Once both stacks show `CREATE_COMPLETE`, continue to [3. Verify and go live](hand-over.md). The sections below cover later deploys, adding sources and changing the model.
   - If the job fails, or a stack does not show `CREATE_COMPLETE`, do not delete anything yourself. To see what to do, read [When a deploy step fails](when-a-step-fails.md#a-first-deploy-fails).

## Deploy a new version to stacks that exist

In order to deploy a newer revision of the repository or a changed `deployment/production.json` to the existing stacks, for example to turn on the sync schedules, run the review and deploy again. The one-time setup steps in [3. Verify and go live](hand-over.md) are not repeated.

1. Check the preconditions.
   - Both stacks show `CREATE_COMPLETE` or `UPDATE_COMPLETE`, with the commands of step 7 above.
   - `deployment/production.json` holds `embeddingModelArn` with the value of the last deploy. The key is required and the code has no default, so without it `deploy:validate` and `deployment:review` fail and name the key. A different value replaces the Knowledge Base, and every document must be indexed again.
   - The cost tag is Active. Once the stacks exist, the review refuses to write its artifact while the tag is inactive. [3. Verify and go live](hand-over.md#activate-the-cost-tag) activates it.
   - `pnpm run deploy:validate --config deployment/production.json` prints `Deployment configuration is structurally valid`.
2. Merge the change to the protected branch and run `deployment:review`, as in steps 2 to 4 above.
3. Read the diff. It can update resources in place, and a change to the API creates a new API Gateway deployment, which replaces the old one.
   - Stop and report when the diff replaces or destroys anything the change did not intend, above all the Knowledge Base, a data source, the vector index, a table or a bucket. The [release checks](../release-checks.md) name the 2 replacements to look for first: API-1, the REST API, and FB-1, the feedback table.
4. Record written approval of the diff, then run `deployment:production`, as in steps 6 and 7 above.
   - The job is green and both stacks show `UPDATE_COMPLETE`. The job reads the grounding guardrail back and fails if it is wrong.
5. Read the API URL with the command below. It must equal the value of `rag.apiBaseUrl` in the Backstage `app-config.yaml`, without the last `/`. If it differs, the Backstage owner from [item 10](prepare.md#decisions-and-values-to-settle) updates `rag.apiBaseUrl` as the Backstage plugin guide in the repository describes (`frontend/packages/backstage-plugin-rag/README.md`).

   ```bash
   aws cloudformation describe-stacks --region eu-west-1 --stack-name RagRetrievalStack \
     --query "Stacks[0].Outputs[?starts_with(OutputKey,'QueryApiEndpoint')].OutputValue | [0]" --output text
   ```

6. Run the quick check, the script that [3. Verify and go live](hand-over.md#ask-1-question-and-run-the-quick-check) describes, with a question that worked before. The check exits 0.
7. Check the alarms and the email with the commands of [3. Verify and go live](hand-over.md#check-the-alarms-and-the-alert-email).
   - No alarm is in `ALARM` that was not in `ALARM` before the deploy.
   - The alarms send to `OpsAlerts`, which the deploy does not replace, so the email subscription stays. Confirm that the subscription check prints an ARN, not `PendingConfirmation`.
8. Ask a question on the Backstage demo page, the page that holds the chat. Backstage shows an answer with at least 1 citation.

## Add a project or a space

In order to add a GitLab project or a Confluence space to a system that runs, add its path or key to `deployment/production.json` and deploy.

1. Confirm the full project path (`group/subgroup/project`) or the space key. Both must be readable by every employee, as [Sources and tokens](../sources-and-tokens.md) says.
2. Confirm that the source token reaches the new project or space. A GitLab token needs the Reporter role on the project, and a group token must be on a group that holds it. Without that, the next sync fails with HTTP 401 or 403 and the log shows `RAG_INGEST_PROJECT_STALE`.
3. If the source has no entry yet, for example Confluence on a system that started with GitLab only, put the token into its secret before the deploy that adds the first entry, as [3. Verify and go live](hand-over.md#put-the-tokens-into-their-secrets) shows. When `syncSchedulesEnabled` is on (set in `deployment/production.json`), the deploy creates the schedule of the source at once. While the secret holds its placeholder, each run of that schedule sends the email "RAG sync: import failed".
4. On a new branch, add the path to `gitlabProjects` or the key to `confluenceSpaces` in `deployment/production.json`. For the first entry of a source, also replace its placeholder base URL, as [1. Prepare](prepare.md#prepare-the-sources-and-their-tokens) shows. Run `pnpm run deploy:validate --config deployment/production.json`.
5. Deploy as "Deploy a new version to stacks that exist" above describes.
6. Start the ImportSource step function for that source by hand as [Start a sync by hand](../operations.md#start-a-sync-by-hand) shows, or wait for its schedule.
7. Read the importer Lambda's log as step 2 of "Run the first sync" in [3. Verify and go live](hand-over.md#run-the-first-sync) shows. The last `RAG_INGEST_SCOPE_DONE` line of the new project or space must show `"status":"complete"` and `"partial":false`.

## Change the chat model

In order to move the answer model to another model, change `modelArn` in `deployment/production.json` and deploy. A model change replaces the tagged copy of the model profile and changes the answers, so review the diff and evaluate the new model carefully.

1. Check that the new model works in the account, with the checks of step 2 and 3 of "Check the AWS account" in [1. Prepare](prepare.md#check-the-aws-account): the model access, and an `eu.` system inference profile in the state `ACTIVE`. We have used only Claude Haiku 4.5, so whether another model answers well is unknown; step 6 runs the [Evaluation](../glossary.md#evaluation), our set of questions with expected answers, to measure it.
2. On a new branch, set `modelArn` to the new profile ARN. The parser accepts only an inference-profile or application-inference-profile ARN in eu-west-1, and it refuses an ARN of a system profile that does not start with `eu.`. Run `pnpm run deploy:validate --config deployment/production.json`; a refusal names the key.
3. Ensure the new profile ARN is added to `bedrock:GetInferenceProfile` on the CI identity in the table in "The AWS identity" above. Without it, the model Region check of `deployment:review` fails.
4. Deploy as "Deploy a new version to stacks that exist" above describes. The diff replaces the generation profile of `RagRetrievalStack` with a new one whose name holds a hash of the source ARN of the model profile. The model Region check in the review log must list only EU Regions, and it refuses any other Region.
5. After the deploy, run "Check that the model profile has the cost tag" and the quick check in [3. Verify and go live](hand-over.md#check-that-the-model-profile-has-the-cost-tag). The first command must print the new profile ARN.
6. Run the Evaluation and calibrate `groundingThreshold`, as steps 5 and 7 of [Company evaluation set](company-evaluation-set.md) describe, and record the result in writing.
