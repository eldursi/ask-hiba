# Deploy through GitLab CI

To create `AskHibaIngestionStack` and `AskHibaRetrievalStack`, start from a deployment file that passes `pnpm run deploy:validate`, as [Prepare the deploy](prepare.md) shows.

[Rebuild the production stacks under the service name](rename-cutover.md) also uses this page. When a step fails, read [When a deploy step fails](when-a-step-fails.md).

The pipeline has 2 manual jobs. `deployment:review` shows the diff and writes the file `deployment-review.json`. `deployment:production` deploys only what that file names, so your review applies to exactly the diff you read.

You click Run on each job in the GitLab pipeline page.

??? example "The deploy steps in order"

    ```mermaid
    flowchart TD
      S["Set up the GitLab project"] --> A["Steps 1 to 3: push, merge,<br/>6 validation jobs green"]
      A --> B["Step 4: run deployment:review"]
      B --> C["Steps 5 and 6: read the diff,<br/>record approval within 1 day"]
      C --> D["Step 7: run deployment:production"]
      D --> E["3. Verify and go live"]
      D -.->|"fails"| F["When a deploy step fails"]
      D -.->|"review file expired after 1 day"| B
    ```

## Set up the GitLab project

A person with the Maintainer role in the company GitLab project, which [Decisions and values to settle](prepare.md#decisions-and-values-to-settle) records, sets up the runner, the project settings and the CI/CD variables, because `.gitlab-ci.yml` cannot set these itself.

### The runner

GitLab needs a runner that uses the Docker executor, so that it runs each job in a Docker container. The runner must reach the hosts below, and each row is 1 host:

| Host | Used by |
|---|---|
| `docker.io` | Every job, for its image |
| `registry.npmjs.org` | Every Node job, and the audit service that the `dependency-audit` job asks |
| `awscli.amazonaws.com` | The 2 deploy jobs, which install AWS CLI v2 |
| `deb.debian.org` | The 2 deploy jobs, which run `apt-get` |
| `pypi.org` and `files.pythonhosted.org` | The `documentation` and `cfn-lint` jobs, which run `pip install` |

If the company sends npm traffic through its own registry, that registry must answer `pnpm audit`.

If the `dependency-audit` job fails with a network or 404 error, stop and report.

No job in `.gitlab-ci.yml` has `tags:`. Therefore, in Settings, CI/CD, Runners, confirm an active Docker-executor runner is online and shows "Run untagged jobs" (and "Protected" if it carries an AWS role).

If no such runner exists, stop and report, because adding `tags:` is a change to `.gitlab-ci.yml`.

### The project settings

1. Check that the default branch is protected, in Settings, Repository, Protected branches. Both manual jobs run only on the default branch, one at a time (`resource_group: production`).
2. Create a protected environment named `production`, with the people that [Decisions and values to settle](prepare.md#decisions-and-values-to-settle) names as allowed to deploy to production.
3. Add the CI/CD variables in the table below, where each row is 1 variable.

| Variable | Value | Settings |
|---|---|---|
| `DEPLOYMENT_ENABLED` | `true` | Protected, so that only protected branches and tags receive it. The deploy jobs appear only on the default branch, because their rules require it. |
| `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_SESSION_TOKEN` | Short-lived credentials for the AWS identity below, when the runner has no role of its own. These are the standard names that the AWS CLI and CDK read. | Protected, so that only jobs on protected branches receive them |
| `EVAL_OBSERVATIONS` | Leave it unset | Optional. When set, `eval-gate` scores that observations file and reports without blocking ([GitLab CI pipeline](../ci-pipeline.md)). |

Confirm in GitLab that `main` is protected, that `production` appears under Settings → CI/CD → Protected environments with only the people settled in the decisions, and that `DEPLOYMENT_ENABLED` is `true` and Protected (with any `AWS_*` variables also Protected and `EVAL_OBSERVATIONS` unset).

### The AWS identity

The person with AWS admin rights, whom [Decisions and values to settle](prepare.md#decisions-and-values-to-settle) names, creates an AWS identity in the account with the rights in the table below. The 2 deploy jobs get it in 1 of 2 ways:

- As short-lived credentials in protected CI/CD variables, which only jobs on protected branches receive. They expire, so fresh ones must be in the variables before each run of `deployment:review` and of `deployment:production`, including each later deploy.
  The person that [Decisions and values to settle](prepare.md#decisions-and-values-to-settle) confirms for the runner sets them.
- As a role that the runner already has. Then every job on that runner receives the role, on every branch, so the runner admin must mark the runner as protected.

On an EC2 runner, set the instance metadata hop limit to 2 or more. With a lower limit, Docker containers cannot reach the instance role and the jobs get no credentials.

The pipeline file defines no OIDC (`id_tokens`) block. If the company requires one, stop and report.

The identity needs the rights below for the checks that [Run the same checks locally](../ci-pipeline.md#run-the-same-checks-locally) lists and for the deploy itself. In the table, `<Q>` is the bootstrap qualifier from the CDK bootstrap check, `hnb659fds`, and a bootstrap role is a role that the CDK bootstrap creates in the account. Each row is 1 right.

| Right | Resource | Job that needs it | Why |
|---|---|---|---|
| `sts:GetCallerIdentity` | `*` | both | Checks that the job is in `expectedAccountId`. |
| `sts:AssumeRole` | `arn:aws:iam::<ACCOUNT_ID>:role/cdk-<Q>-deploy-role-<ACCOUNT_ID>-eu-west-1` | both | `cdk diff` and `cdk deploy` act through this bootstrap role. |
| `sts:AssumeRole` | `arn:aws:iam::<ACCOUNT_ID>:role/cdk-<Q>-file-publishing-role-<ACCOUNT_ID>-eu-west-1` | both | Uploads the Lambda code and the templates. |
| `sts:AssumeRole` | `arn:aws:iam::<ACCOUNT_ID>:role/cdk-<Q>-lookup-role-<ACCOUNT_ID>-eu-west-1` | both | CDK reads the deployed template through it when it cannot use the deploy role. |
| `bedrock:GetInferenceProfile` | The `modelArn` profile, and the `nonAnswerCheckModelArn` profile when it is set | `deployment:review` | The check that the model profile points only to EU Regions. |
| `cloudformation:DescribeStacks` | `arn:aws:cloudformation:eu-west-1:<ACCOUNT_ID>:stack/AskHibaIngestionStack/*` and `.../stack/AskHibaRetrievalStack/*` | `deployment:review` | Finds out if the stacks exist. The right is required: without it, the cost tag check and the index mode check only warn, so the review passes while the cost tag is inactive. |
| `cloudformation:ListStackResources` | `arn:aws:cloudformation:eu-west-1:<ACCOUNT_ID>:stack/AskHibaIngestionStack/*` | `deployment:review` | Finds the vector index, so the job can read its mode. Without it, every review after the first deploy fails with `vector index mode could not be read`. |
| `s3vectors:GetIndex` | `arn:aws:s3vectors:eu-west-1:<ACCOUNT_ID>:bucket/*/index/*` | `deployment:review` | Reads the index mode. Without it, a review after the first deploy fails. |
| `ce:ListCostAllocationTags` | `*` (Region us-east-1) | `deployment:review` | Reads whether the cost tag is active. Without it, the cost tag check only warns. |
| `cloudformation:ListStackResources` | `arn:aws:cloudformation:eu-west-1:<ACCOUNT_ID>:stack/AskHibaRetrievalStack/*` | both | Finds the query function, so the job can read back the grounding Guardrail that it uses. In the review job a failure only warns; in the deploy job it fails the job. |
| `lambda:GetFunctionConfiguration` | `arn:aws:lambda:eu-west-1:<ACCOUNT_ID>:function:AskHibaRetrievalStack-*` | both | Reads `GUARDRAIL_ID` and `GUARDRAIL_VERSION` of the query function. |
| `bedrock:GetGuardrail` | `arn:aws:bedrock:eu-west-1:<ACCOUNT_ID>:guardrail/*` | both | Reads the published grounding Guardrail version and checks its tier. |

The CDK bootstrap image-publishing role is not needed.

Confirm that `aws sts get-caller-identity --query Account --output text` with those credentials prints `<ACCOUNT_ID>`.

Read every `WARN` line of the review log and fix the missing right before the deploy.

## Run the deploy

1. Push your clone from [Prepare the deploy](prepare.md#fill-the-deployment-file) to the company GitLab project that [Decisions and values to settle](prepare.md#decisions-and-values-to-settle) records, creating the project first if it does not exist. Push `main` before you commit the filled file, so that `main` still holds the placeholder file:

   ```bash
   git remote add company <URL of the company GitLab project>
   git push company main
   ```

   Then make sure the settings of "Set up the GitLab project" above are in place. The pipeline of `main` starts and shows the 6 validation jobs.

   If `DEPLOYMENT_ENABLED` is set already, the pipeline also shows the 2 manual deploy jobs. Do not run them yet, because `deployment:review` fails while `main` holds the placeholder file.
2. Put the filled `deployment/production.json` on a new branch, push the branch to `company`, open a merge request, review it and merge it to the protected branch.
   - The pipeline of your branch shows 6 green jobs and no deploy jobs, because the deploy jobs run only on the default branch.
3. Open the pipeline of the protected branch, which runs the same 6 jobs after the merge.
   - You see 6 green jobs, and the jobs `deployment:review` and `deployment:production` show as manual. If they are missing, check that `DEPLOYMENT_ENABLED` is available to this pipeline, is protected and equals `true`, and that the pipeline is the protected-branch pipeline, not a merge-request pipeline.
   - If a validation job fails, stop and report, because local tests are the only check of the pipeline file before it runs in the company GitLab.
4. Run `deployment:review` by clicking Run on it.
   - The job is green. The log shows the model Region check report and the diff, and the job has the artifact `deployment-review.json`.
   - Before the first deploy, 3 lines are a `WARN`:
     - the vector index mode line (`no index yet`)
     - an inactive cost tag
     - the grounding Guardrail check (`no AskHibaRetrievalStack yet (first deploy)`)
   - After the first deploy the index mode line must be `PASS vector index mode is ENHANCED`.
   - A `FAIL` stops the review. Read [When a deploy step fails](when-a-step-fails.md).
5. Read the whole diff in the job log.
   - The diff names only `AskHibaIngestionStack` and `AskHibaRetrievalStack`, and every resource is an addition.
   - When no stack of these names exists, nothing is replaced or destroyed. If anything is, stop and report.
   - When the stacks exist already, follow [Deploy a new version to stacks that exist](change-a-running-system.md#deploy-a-new-version-to-stacks-that-exist) instead.
6. Record a person's written approval of the diff for this pipeline. If an agent ran `deployment:review`, send the diff to the Owner and wait for a written yes. An agent must not approve a diff or click `deployment:production`.
   - The review artifact expires 1 day after the review job ran.
   - Record approval and run the next step within that day. After that, run the review again and check the new diff.
7. Run `deployment:production`: a person allowed on the `production` environment clicks Run. That click is the deploy trigger, because CDK does not ask again, so click only after a person has checked and approved the diff.

   The first deploy is estimated at 15 to 30 minutes. After the deploy, the job reads the published grounding Guardrail back and fails when any of these holds:

   - It has no published version number.
   - Its status is not `READY`.
   - Its tier is not Standard.
   - Its filter count is not 1.
   - Its filter does not match `groundingThreshold`.
   - Its cross-Region profile is not `eu.guardrail.v1:0`.

   The job is green, and each command prints `CREATE_COMPLETE`:

   ```bash
   aws cloudformation describe-stacks --stack-name AskHibaIngestionStack --region eu-west-1 --query "Stacks[0].StackStatus" --output text
   aws cloudformation describe-stacks --stack-name AskHibaRetrievalStack --region eu-west-1 --query "Stacks[0].StackStatus" --output text
   ```

   - Once both stacks show `CREATE_COMPLETE`, continue to [Verify and go live](hand-over.md). [Change a running system](change-a-running-system.md) covers later deploys.
   - If the job fails, or a stack does not show `CREATE_COMPLETE`, do not delete anything yourself. To see what to do, read [When a deploy step fails](when-a-step-fails.md#a-first-deploy-fails).
