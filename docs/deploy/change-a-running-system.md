# Change a running system

A new version, a new source and a new chat model each run the review and the deploy again with a changed revision or a changed `deployment/production.json`.

To recover from a failed deploy step, use [When a deploy step fails](when-a-step-fails.md).

## Deploy a new version to stacks that exist

Turning on the sync schedules is an example. The one-time setup steps in [Verify and go live](hand-over.md) are not repeated.

1. Check the preconditions.
   - Both stacks show `CREATE_COMPLETE` or `UPDATE_COMPLETE`, with the commands of step 7 of [Run the deploy](deploy.md#run-the-deploy).
   - `deployment/production.json` holds `embeddingModelArn` with the value of the last deploy. The key is required, and a different value replaces the Knowledge Base, so every document must be indexed again ([Fill the deployment file](prepare.md#fill-the-deployment-file)).
   - The cost tag is Active. Once the stacks exist, the review refuses to write its artifact while it reads the tag as inactive, and [Verify and go live](hand-over.md#activate-the-cost-tag) activates it.
   - `pnpm run deploy:validate --config deployment/production.json` prints `Deployment configuration is structurally valid`.
2. Merge the change to the protected branch and run `deployment:review`, as in steps 2 to 4 of [Run the deploy](deploy.md#run-the-deploy).
3. Read the diff. It can update resources in place. A change to the API creates a new API Gateway deployment, which replaces the old one.
   - Stop and report when the diff replaces or destroys anything the change did not intend, above all the Knowledge Base, a data source, the vector index, a table or a bucket. The [release checks](../release-checks.md) name the 2 replacements to look for first: API-1, the REST API, and FB-1, the feedback table.
4. Record written approval of the diff, then run `deployment:production`, as in steps 6 and 7 of [Run the deploy](deploy.md#run-the-deploy).
   - The job is green and both stacks show `UPDATE_COMPLETE`. The job reads the grounding Guardrail back, and it fails if the Guardrail is wrong.
5. Read the API URL with the command below. It must equal the value of `askHiba.apiBaseUrl` in the Backstage `app-config.yaml`, without the last `/`. If it differs, the Backstage owner, named in [Decisions and values to settle](prepare.md#decisions-and-values-to-settle), updates `askHiba.apiBaseUrl`, as the Backstage plugin guide, `frontend/packages/backstage-plugin-ask-hiba/README.md`, describes.

   ```bash
   aws cloudformation describe-stacks --region eu-west-1 --stack-name AskHibaRetrievalStack \
     --query "Stacks[0].Outputs[?starts_with(OutputKey,'QueryApiEndpoint')].OutputValue | [0]" --output text
   ```

6. Run the quick check, the script that [Verify and go live](hand-over.md#ask-a-question-and-run-the-quick-check) describes, with a question that worked before. The check exits 0.
7. Check the alarms and the email with the commands of [Verify and go live](hand-over.md#check-the-alarms-and-the-alert-email).
   - No alarm is in `ALARM` that was not in `ALARM` before the deploy.
   - The alarms send to `OpsAlerts`, which the deploy does not replace, so the email subscription stays. Confirm that the subscription check prints an ARN, not `PendingConfirmation`.
8. Ask a question on the Backstage demo page. It shows an answer with at least 1 citation.

## Add a project or a space

1. Confirm the full project path (`group/subgroup/project`) or the space key. Every employee must be able to read that project or space, as [Sources and tokens](../sources-and-tokens.md) says.
2. Confirm that the source token reaches the new project or space. A GitLab token needs the Reporter role on the project, and a group token must be on a group that holds it. Without that, the next sync fails with HTTP 401 or 403, and the log shows `ASK_HIBA_INGEST_PROJECT_STALE`.
3. If the source has no entry yet, for example Confluence on a system that started with GitLab only, put the token into its secret before the deploy that adds the first entry, as [Verify and go live](hand-over.md#put-the-tokens-into-their-secrets) shows. When `syncSchedulesEnabled` is on in `deployment/production.json`, the deploy creates the schedule of the source at once. While the secret holds its placeholder, each run of that schedule sends the email "ask-hiba sync: import failed".
4. On a new branch, add the path to `gitlabProjects` or the key to `confluenceSpaces` in `deployment/production.json`. For the first entry of a source, also replace its placeholder base URL, as [Prepare the deploy](prepare.md#prepare-the-sources-and-their-tokens) shows. Run `pnpm run deploy:validate --config deployment/production.json`.
5. Deploy as [Deploy a new version to stacks that exist](#deploy-a-new-version-to-stacks-that-exist) describes.
6. Start the ImportSource step function for that source by hand, as [Start a sync by hand](../operations.md#start-a-sync-by-hand) shows, or wait for its schedule.
7. Read the importer Lambda's log, as step 2 of "Run the first sync" in [Verify and go live](hand-over.md#run-the-first-sync) shows. The last `ASK_HIBA_INGEST_SCOPE_DONE` line of the new project or space must show `"status":"complete"` and `"partial":false`.

## Change the chat model

Change `modelArn` in `deployment/production.json` and deploy. The change replaces the tagged copy of the model profile.

1. Check that the new model works in the account, with steps 2 and 3 of "Check the AWS account" in [Prepare the deploy](prepare.md#check-the-aws-account). Those steps check the model access and an `eu.` system inference profile in the state `ACTIVE`.
   Step 6 runs the [Evaluation](../glossary.md#evaluation), our set of questions with expected answers, to measure whether the new model answers well. [Checks to run after the rebuild](../system/status-and-risks.md#checks-to-run-after-the-rebuild) records that only Claude Haiku 4.5 has been used.
2. On a new branch, set `modelArn` to the new profile ARN. The parser accepts only an inference-profile or application-inference-profile ARN in eu-west-1, and it refuses the ARN of a system profile that does not start with `eu.`.
   Run `pnpm run deploy:validate --config deployment/production.json`. If it refuses, the message names the key.
3. Add the new profile ARN to `bedrock:GetInferenceProfile` on the CI identity, in the table of [The AWS identity](deploy.md#the-aws-identity). Without it, the model Region check of `deployment:review` fails.
4. Deploy as [Deploy a new version to stacks that exist](#deploy-a-new-version-to-stacks-that-exist) describes. The diff replaces the generation profile of `AskHibaRetrievalStack` with a new one. Its name holds a hash of the source ARN of the model profile.
   The model Region check in the review log must list only EU Regions, and it refuses any other Region.
5. After the deploy, run "Check that the model profile has the cost tag" and the quick check in [Verify and go live](hand-over.md#check-that-the-model-profile-has-the-cost-tag). The first command must print the new profile ARN.
6. Run the Evaluation and calibrate `groundingThreshold`, as steps 5 and 7 of [Company evaluation set](company-evaluation-set.md) describe, and record the result in writing.
