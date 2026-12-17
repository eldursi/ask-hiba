# 2. Deploy through GitLab CI

This page takes you from a valid deployment file to 2 created stacks. You start it after [1. Prepare](prepare.md), with the Owner's answers and a `deployment/production.json` that passes the structure check. When a step gives a result this page does not describe, stop and report, as the [deployer guide](../deployer-guide.md) says.

The 2 deploy jobs are manual: a person clicks Run on each in the GitLab pipeline page. The review job writes the file `deployment-review.json`, and the deploy job deploys only what that file names, including a hash of the synthesized templates. Therefore the Owner's yes applies to exactly the diff the Owner read.

```mermaid
flowchart TD
  S["Set up the GitLab project"] --> A["Steps 1 to 3: push, merge,<br/>5 validation jobs green"]
  A --> B["Step 4: run deployment:review"]
  B --> C["Steps 5 and 6: read the diff,<br/>get a written yes within 1 day"]
  C --> D["Step 7: run deployment:production"]
  D --> E["3. Hand over"]
  D -.->|"fails"| F["When a deploy step fails"]
```

## Set up the GitLab project

This section prepares the company GitLab project, because the pipeline file `.gitlab-ci.yml` cannot set these things itself. A person with the Maintainer role in that project, from Owner answer 9, does it.

### The runner

The jobs need a runner that is a Docker executor and can reach these hosts:

| Host | Used by |
|---|---|
| `docker.io` | Every job, for its image |
| `registry.npmjs.org` | Every Node job, and the audit service that the `dependency-audit` job asks |
| `awscli.amazonaws.com` | The 2 deploy jobs, which install AWS CLI v2 |
| `deb.debian.org` | The 2 deploy jobs, which run `apt-get` |
| `pypi.org` and `files.pythonhosted.org` | The `documentation` job, which runs `pip install` |

If the company sends npm traffic through its own registry, that registry must answer `pnpm audit`. If the `dependency-audit` job fails with a network or 404 error, stop and report.

No job in `.gitlab-ci.yml` has `tags:`. Therefore, in Settings, CI/CD, Runners, the runner must show "Run untagged jobs". If no such runner exists, stop and report, because adding `tags:` is a change to `.gitlab-ci.yml`.

### The project settings

1. Check that the default branch is protected, in Settings, Repository, Protected branches. GitLab protects the default branch when it creates a project. The Owner merges to it in step 2 of "Run the deploy" below.
2. Create a protected environment named `production`, with the people from Owner answer 8.
3. Add the CI/CD variables in the table below.

| Variable | Value | Settings |
|---|---|---|
| `DEPLOYMENT_ENABLED` | `true` | Protected. Without it the 2 deploy jobs do not exist. If it is not protected, the deploy job appears on every branch. |
| `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_SESSION_TOKEN` | Short-lived credentials for the AWS identity below, when the runner has no role of its own. These are the standard names that the AWS CLI and CDK read. | Protected, so that only jobs on protected branches receive them |
| `EVAL_OBSERVATIONS` | Leave it unset | Optional. When set, it holds the path of an observations file from a live Evaluation run, and the `eval-gate` job scores it. The job reports the score and blocks nothing, whether the variable is set or not. |

### The AWS identity

The 2 deploy jobs need an AWS identity in the account `<ACCOUNT_ID>`. The person with AWS admin rights, from Owner answer 7, creates it with the rights in the table below. Give it to the jobs in 1 of 2 ways:

- As short-lived credentials in protected CI/CD variables. Then only jobs on protected branches receive them. Short-lived credentials expire, so fresh ones must be in the variables before each run of `deployment:review` and of `deployment:production`, also for each later deploy. Owner answer 9 names who sets them.
- As a role that the runner already has. Then every job on that runner receives the role, on every branch. To limit this, the runner admin marks the runner as protected. On an EC2 runner, the instance metadata hop limit must be 2 or more, because only then do the Docker containers reach the instance role.

The pipeline file defines no OIDC (`id_tokens`) block. If the company requires one, stop and report.

The identity needs these rights. `<Q>` is the bootstrap qualifier from the CDK bootstrap check, `hnb659fds`.

| Right | Resource | Job that needs it | Why |
|---|---|---|---|
| `sts:GetCallerIdentity` | `*` | both | Checks that the job is in `expectedAccountId`. |
| `sts:AssumeRole` | `arn:aws:iam::<ACCOUNT_ID>:role/cdk-<Q>-deploy-role-<ACCOUNT_ID>-eu-west-1` | both | `cdk diff` and `cdk deploy` act through this bootstrap role. |
| `sts:AssumeRole` | `arn:aws:iam::<ACCOUNT_ID>:role/cdk-<Q>-file-publishing-role-<ACCOUNT_ID>-eu-west-1` | both | Uploads the Lambda code and the templates. |
| `sts:AssumeRole` | `arn:aws:iam::<ACCOUNT_ID>:role/cdk-<Q>-lookup-role-<ACCOUNT_ID>-eu-west-1` | both | CDK reads the deployed template through it when it cannot use the deploy role. |
| `bedrock:GetInferenceProfile` | The `modelArn` profile, and the `nonAnswerCheckModelArn` profile when it is set | `deployment:review` | The model Region check. |
| `cloudformation:DescribeStacks` | `arn:aws:cloudformation:eu-west-1:<ACCOUNT_ID>:stack/RagIngestionStack/*` and `.../stack/RagRetrievalStack/*` | `deployment:review` | Finds out if the stacks exist. Required: without it, the cost tag and index mode checks only warn, so the review passes while the cost tag is inactive. |
| `cloudformation:ListStackResources` | `arn:aws:cloudformation:eu-west-1:<ACCOUNT_ID>:stack/RagIngestionStack/*` | `deployment:review` | Finds the vector index. Without it, every review after the first deploy fails with `vector index mode is unreadable`. |
| `s3vectors:GetIndex` | `arn:aws:s3vectors:eu-west-1:<ACCOUNT_ID>:bucket/*/index/*` | `deployment:review` | Reads the index mode. Without it, a review after the first deploy fails. |
| `ce:ListCostAllocationTags` | `*` (Region us-east-1) | `deployment:review` | Reads the cost tag status. Without it, the cost tag check only warns. |
| `cloudformation:ListStackResources` | `arn:aws:cloudformation:eu-west-1:<ACCOUNT_ID>:stack/RagRetrievalStack/*` | both | Finds the query function for the grounding guardrail read-back. In the review job a failure only warns; in the deploy job it fails the job. |
| `lambda:GetFunctionConfiguration` | `arn:aws:lambda:eu-west-1:<ACCOUNT_ID>:function:RagRetrievalStack-*` | both | Reads `GUARDRAIL_ID` and `GUARDRAIL_VERSION` of the query function. |
| `bedrock:GetGuardrail` | `arn:aws:bedrock:eu-west-1:<ACCOUNT_ID>:guardrail/*` | both | Reads the published grounding guardrail version and checks its tier. |

The image-publishing role is not needed, and the 5 validation jobs need no AWS rights.

The header of `.gitlab-ci.yml` says that the destination project is still a placeholder. It is a comment, GitLab ignores it, and you do not edit it.

## Run the deploy

These steps take the filled file through review and approval into the account.

1. Put this repository into the company GitLab. Push your clone from [1. Prepare](prepare.md#fill-the-deployment-file) to the GitLab project from Owner answer 9. If the project does not exist, the Owner creates it and gives you access. Push `main` before you commit the filled file, so that `main` still holds the placeholder file:

   ```bash
   git remote add company <URL of the company GitLab project>
   git push company main
   ```

   Then make sure the settings of "Set up the GitLab project" above are in place.
   - The pipeline of `main` starts and shows the 5 validation jobs.
   - If `DEPLOYMENT_ENABLED` is set already, this pipeline also shows the 2 manual deploy jobs. Do not run them: `deployment:review` fails on the placeholder values, which is expected.
2. Commit the configuration. Put the filled `deployment/production.json` on a new branch, push the branch to `company` and open a merge request. The Owner reviews it and merges it to the protected branch.
   - The pipeline of your branch shows 5 green jobs.
   - The 2 deploy jobs do not appear on this branch. That is on purpose.
3. Open the pipeline of the protected branch. After the merge, GitLab runs the same 5 jobs on the protected branch.
   - You see 5 green jobs, and the jobs `deployment:review` and `deployment:production` show as manual. If they are missing, check that `DEPLOYMENT_ENABLED` is available to this pipeline, is protected and equals `true`, and that the pipeline is the protected-branch pipeline, not a merge-request pipeline.
   - If a validation job fails, stop and report. The pipeline file is checked only by local tests until it runs in a real GitLab.
4. Run `deployment:review` by clicking Run on it.
   - You see a green job. The log shows the model Region check report and the diff, and the job has the artifact `deployment-review.json`.
   - The log also shows 1 line about the vector index mode. Before the first deploy it is a `WARN` (`no index yet`). After the first deploy it must be `PASS vector index mode is ENHANCED`. A `FAIL` stops the review: see [When a deploy step fails](when-a-step-fails.md).
   - The log also shows the cost tag check. Before the first deploy, an inactive cost tag is a `WARN`.
5. Read the whole diff in the job log.
   - The diff names only `RagIngestionStack` and `RagRetrievalStack`, and every resource is an addition. In a new account nothing is replaced or destroyed. If anything is, stop and report.
   - When the stacks exist already, follow "Deploy a new version to stacks that exist" below instead.
6. Get the approval. Send the diff to the Owner and wait for a written yes.
   - The review artifact expires 1 day after the review job ran. Get the yes and run the next step within that day. After that, run the review again and send the new diff.
   - You hold that yes for this pipeline.
7. Run `deployment:production`. A person that the `production` environment allows clicks Run. If that person is you, click only after the yes. This click is the approval: CDK does not ask again. The first deploy takes 15 to 30 minutes [VERIFY: no production deploy has run; the figure is an estimate].

   The job is green, and each command prints `CREATE_COMPLETE`:

   ```bash
   aws cloudformation describe-stacks --stack-name RagIngestionStack --region eu-west-1 --query "Stacks[0].StackStatus" --output text
   aws cloudformation describe-stacks --stack-name RagRetrievalStack --region eu-west-1 --query "Stacks[0].StackStatus" --output text
   ```

   If the job fails, or a stack does not show `CREATE_COMPLETE`, follow [When a deploy step fails](when-a-step-fails.md#a-first-deploy-fails). Do not delete anything yourself.

Both stacks exist now. Next: [3. Hand over](hand-over.md).

## Deploy a new version to stacks that exist

Use this list when both stacks exist and you deploy a newer revision of the repository or a changed `deployment/production.json`, for example to turn on the sync schedules. The one-time steps of the hand-over are not repeated.

1. Check the preconditions.
   - Both stacks show `CREATE_COMPLETE` or `UPDATE_COMPLETE`, with the commands of step 7 above.
   - `deployment/production.json` holds `embeddingModelArn` with the value of the last deploy. The key is required and the code has no default, so without it `deploy:validate` and `deployment:review` fail and name the key. A different value replaces the Knowledge Base, and every document must be indexed again.
   - The cost tag is Active. Once the stacks exist, the review refuses to write its artifact while the tag is inactive. [3. Hand over](hand-over.md#activate-the-cost-tag) activates it.
   - `pnpm run deploy:validate --config deployment/production.json` prints `Deployment configuration is structurally valid`.
2. Merge the change to the protected branch and run `deployment:review`, as in steps 2 to 4 above.
3. Read the diff. It can update resources in place, and a new `AWS::ApiGateway::Deployment` replaces the old one on every API change.
   - Stop and report when the diff replaces or destroys anything the change did not intend, above all the Knowledge Base, a data source, the vector index, a table or a bucket. The [release checks](../release-checks.md) API-1 and FB-1 name the 2 replacements to look for first.
4. Get the Owner's written yes, then run `deployment:production`, as in steps 6 and 7 above.
   - The job is green and both stacks show `UPDATE_COMPLETE`. The job reads the grounding guardrail back and fails if it is wrong.
5. Check the API URL. Read it with the command below. It must equal the value of `rag.apiBaseUrl` in the Backstage `app-config.yaml`, without the last `/`. If it differs, the Backstage owner updates `rag.apiBaseUrl` as the Backstage plugin guide in the repository describes: `frontend/packages/backstage-plugin-rag/README.md`.

   ```bash
   aws cloudformation describe-stacks --region eu-west-1 --stack-name RagRetrievalStack \
     --query "Stacks[0].Outputs[?starts_with(OutputKey,'QueryApiEndpoint')].OutputValue | [0]" --output text
   ```

6. Run the quick check with a question that worked before, as [3. Hand over](hand-over.md#ask-1-question-and-run-the-quick-check) shows. The check exits 0.
7. Check the alarms and the email with the commands of [3. Hand over](hand-over.md#check-the-alarms-and-the-alert-email).
   - No alarm is in `ALARM` that was not in `ALARM` before the deploy.
   - The alarms send to the topic `OpsAlerts`, which the deploy does not replace, so the email subscription stays. Confirm that the subscription check prints an ARN, not `PendingConfirmation`.
8. Check Backstage. Ask 1 question on the Backstage demo page. Backstage shows an answer with at least 1 citation.

## Add a project or a space

Use this list to add a GitLab project or a Confluence space to a system that runs. The Owner names the path or the key.

1. Get the full project path (`group/subgroup/project`) or the space key from the Owner. Both must be readable by every employee, as [Sources and tokens](../sources-and-tokens.md) says.
2. Confirm with the person who holds the token that the token reaches the new project or space. A GitLab token needs the Reporter role on the project, and a group token must be on a group that holds it. Without that, the next sync fails with HTTP 401 or 403 and the log shows `RAG_INGEST_PROJECT_STALE`.
3. If the source has no entry yet, for example Confluence on a system that started with GitLab only, put the token into its secret before the run that adds the first entry, as [3. Hand over](hand-over.md#put-the-tokens-into-their-secrets) shows. With `syncSchedulesEnabled` on, the run creates the schedule of the source at once, and the schedule sends "RAG sync: import failed" every time it fires while the secret holds its placeholder.
4. On a new branch, add the path to `gitlabProjects` or the key to `confluenceSpaces` in `deployment/production.json`. For the first entry of a source, also replace its placeholder base URL, as [1. Prepare](prepare.md#prepare-the-sources-and-their-tokens) shows. Run `pnpm run deploy:validate --config deployment/production.json`.
5. Deploy as "Deploy a new version to stacks that exist" above describes, with the Owner's written yes.
6. Start ImportSource for that source by hand, as [Start a sync by hand](../operations.md#start-a-sync-by-hand) shows, or wait for the schedule. Then read the importer log as step 2 of "Run the first sync" in [3. Hand over](hand-over.md#run-the-first-sync) shows. The last `RAG_INGEST_SCOPE_DONE` line of the new project or space must show `"status":"complete"` and `"partial":false`.

## Change the chat model

Use this list to move the answer model to another model. The setting is `modelArn` in `deployment/production.json`. A model change replaces the tagged copy of the model profile and changes the answers, so the Owner approves it.

1. Check that the new model works in the account, with the checks of step 2 and 3 of "Check the AWS account" in [1. Prepare](prepare.md#check-the-aws-account): the model access, and an `eu.` system inference profile in the state `ACTIVE`. Whether a model other than Claude Haiku 4.5 answers well is unknown [VERIFY: only Claude Haiku 4.5 is proven]; the Evaluation in step 6 measures it.
2. On a new branch, set `modelArn` to the new profile ARN. The parser accepts only an inference-profile or application-inference-profile ARN in eu-west-1, and it refuses an ARN of a system profile that does not start with `eu.`. Run `pnpm run deploy:validate --config deployment/production.json`; a refusal names the key.
3. Ask the person with AWS admin rights to add the new profile ARN to the right `bedrock:GetInferenceProfile` of the CI identity, in the table in "The AWS identity" above. Without it, the model Region check of `deployment:review` fails.
4. Deploy as "Deploy a new version to stacks that exist" above describes. The diff replaces the generation profile of `RagRetrievalStack` with a new one whose name holds a hash of the new source. The model Region check in the review log must list only EU Regions, and it refuses any other Region.
5. After the deploy, run "Check that the model profile has the cost tag" and the quick check in [3. Hand over](hand-over.md#check-that-the-model-profile-has-the-cost-tag). The first command must print the new profile ARN.
6. Run the Evaluation and calibrate `groundingThreshold`, as steps 5 and 7 of [Company evaluation set](company-evaluation-set.md) describe. The Owner confirms the result in writing.

## Related pages

- [3. Hand over](hand-over.md): the next phase.
- [GitLab CI pipeline](../ci-pipeline.md): what each CI job does.
- [Company evaluation set](company-evaluation-set.md): the Evaluation after a model change.
- [When a deploy step fails](when-a-step-fails.md): the lookup for a step that does not give its result.
- [Deployer guide](../deployer-guide.md): the entry page of Deploy.

All pages: [docs home](../index.md).
