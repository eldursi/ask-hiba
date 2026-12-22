# Change a running system

In order to change the 2 stacks after the first deploy, we run the review and the deploy again with a changed revision or a changed `deployment/production.json`. A new version, a new source and a new chat model each take that route. When a step gives a result that this guide does not describe, we stop and report, as the [deployment guide](../deployer-guide.md) says. To recover from a failed deploy step, use [When a deploy step fails](when-a-step-fails.md).

## Deploy a new version to stacks that exist

In order to deploy a newer revision of the repository, or a changed `deployment/production.json`, to the existing stacks, we run the review and the deploy again. An example is turning on the sync schedules. The one-time setup steps in [3. Verify and go live](hand-over.md) are not repeated.

1. Check the preconditions.
   - Both stacks show `CREATE_COMPLETE` or `UPDATE_COMPLETE`, with the commands of step 7 of [Run the deploy](deploy.md#run-the-deploy).
   - `deployment/production.json` holds `embeddingModelArn` with the value of the last deploy. The key is required and the code has no default, so without it `deploy:validate` and `deployment:review` fail and name the key. A different value replaces the Knowledge Base, and every document must be indexed again.
   - The cost tag is Active. Once the stacks exist, the review refuses to write its artifact while it reads the tag as inactive, and [3. Verify and go live](hand-over.md#activate-the-cost-tag) activates it.
   - `pnpm run deploy:validate --config deployment/production.json` prints `Deployment configuration is structurally valid`.
2. Merge the change to the protected branch and run `deployment:review`, as in steps 2 to 4 of [Run the deploy](deploy.md#run-the-deploy).
3. Read the diff. It can update resources in place, and a change to the API creates a new API Gateway deployment, which replaces the old one.
   - Stop and report when the diff replaces or destroys anything the change did not intend, above all the Knowledge Base, a data source, the vector index, a table or a bucket. The [release checks](../release-checks.md) name the 2 replacements to look for first: API-1, the REST API, and FB-1, the feedback table.
4. Record written approval of the diff, then run `deployment:production`, as in steps 6 and 7 of [Run the deploy](deploy.md#run-the-deploy).
   - The job is green and both stacks show `UPDATE_COMPLETE`. The job reads the grounding guardrail back and fails if it is wrong.
5. Read the API URL with the command below. It must equal the value of `rag.apiBaseUrl` in the Backstage `app-config.yaml`, without the last `/`. If it differs, the Backstage owner from [item 10](prepare.md#decisions-and-values-to-settle) updates `rag.apiBaseUrl`, as the Backstage plugin guide describes. The guide is `frontend/packages/backstage-plugin-rag/README.md`.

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

In order to add a GitLab project or a Confluence space to a system that runs, we add its path or key to `deployment/production.json` and deploy.

1. Confirm the full project path (`group/subgroup/project`) or the space key. Every employee must be able to read that project or space, as [Sources and tokens](../sources-and-tokens.md) says.
2. Confirm that the source token reaches the new project or space. A GitLab token needs the Reporter role on the project, and a group token must be on a group that holds it. Without that, the next sync fails with HTTP 401 or 403 and the log shows `RAG_INGEST_PROJECT_STALE`.
3. If the source has no entry yet, for example Confluence on a system that started with GitLab only, put the token into its secret before the deploy that adds the first entry, as [3. Verify and go live](hand-over.md#put-the-tokens-into-their-secrets) shows. When `syncSchedulesEnabled` is on in `deployment/production.json`, the deploy creates the schedule of the source at once. While the secret holds its placeholder, each run of that schedule sends the email "RAG sync: import failed".
4. On a new branch, add the path to `gitlabProjects` or the key to `confluenceSpaces` in `deployment/production.json`. For the first entry of a source, also replace its placeholder base URL, as [1. Prepare](prepare.md#prepare-the-sources-and-their-tokens) shows. Run `pnpm run deploy:validate --config deployment/production.json`.
5. Deploy as [Deploy a new version to stacks that exist](#deploy-a-new-version-to-stacks-that-exist) describes.
6. Start the ImportSource step function for that source by hand, as [Start a sync by hand](../operations.md#start-a-sync-by-hand) shows, or wait for its schedule.
7. Read the importer Lambda's log, as step 2 of "Run the first sync" in [3. Verify and go live](hand-over.md#run-the-first-sync) shows. The last `RAG_INGEST_SCOPE_DONE` line of the new project or space must show `"status":"complete"` and `"partial":false`.

## Change the chat model

In order to move the answer model to another model, we change `modelArn` in `deployment/production.json` and deploy. A model change replaces the tagged copy of the model profile and changes the answers, so you review the diff and evaluate the new model.

1. Check that the new model works in the account, with steps 2 and 3 of "Check the AWS account" in [1. Prepare](prepare.md#check-the-aws-account). Those steps check the model access and an `eu.` system inference profile in the state `ACTIVE`. We have used only Claude Haiku 4.5, so we do not know whether another model answers well. Step 6 runs the [Evaluation](../glossary.md#evaluation), our set of questions with expected answers, to measure it.
2. On a new branch, set `modelArn` to the new profile ARN. The parser accepts only an inference-profile or application-inference-profile ARN in eu-west-1, and it refuses the ARN of a system profile that does not start with `eu.`. Run `pnpm run deploy:validate --config deployment/production.json`, and a refusal names the key.
3. Add the new profile ARN to `bedrock:GetInferenceProfile` on the CI identity, in the table of [The AWS identity](deploy.md#the-aws-identity). Without it, the model Region check of `deployment:review` fails.
4. Deploy as [Deploy a new version to stacks that exist](#deploy-a-new-version-to-stacks-that-exist) describes. The diff replaces the generation profile of `RagRetrievalStack` with a new one. Its name holds a hash of the source ARN of the model profile. The model Region check in the review log must list only EU Regions, and it refuses any other Region.
5. After the deploy, run "Check that the model profile has the cost tag" and the quick check in [3. Verify and go live](hand-over.md#check-that-the-model-profile-has-the-cost-tag). The first command must print the new profile ARN.
6. Run the Evaluation and calibrate `groundingThreshold`, as steps 5 and 7 of [Company evaluation set](company-evaluation-set.md) describe, and record the result in writing.
