# When a deploy step fails

In order to recover from a deploy step that does not give its expected result, find the symptom in the tables below, apply the fix it names, and go back to the step you came from. If the fix is not a value in `deployment/production.json`, a token or an AWS action named here, stop and report, as the [deployer guide](../deployer-guide.md) says.

CloudFormation builds each real alarm name from the stack name, the alarm name and a random suffix, so the alarm names on this page omit the stack name and the suffix.

## A first deploy fails

When a stack creation fails, CloudFormation rolls back the stack that failed. A production stack keeps some resources after a rollback, and some of them have fixed names, so a second deploy fails while they exist. In order to get a second deploy to work, read the cause, list the resources the rollback kept, and ask the person with AWS admin rights to clear the failed stack.

If both stacks show `CREATE_COMPLETE` and the job still failed, the deploy job ended by reading the grounding guardrail back from Bedrock, and that read failed. The grounding guardrail is the Bedrock guardrail that checks that an answer is grounded in its sources. Do not delete anything. Stop and report with the job log.

Otherwise:

1. Read the cause. It is the oldest `CREATE_FAILED` event. The command lists events newest first, so `[-1]` picks the oldest:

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

3. Report all outputs to the Owner and the person with AWS admin rights, then wait for step 4. The failed stack now shows `ROLLBACK_COMPLETE`. It has termination protection, so the next deploy cannot delete it. Do not touch a stack that shows `CREATE_COMPLETE`.
4. The person with AWS admin rights clears the failed stack, as "Clear a failed stack" below describes.
5. If the tables below name the cause, fix `deployment/production.json` as they say, then start again at step 2 of [Run the deploy](deploy.md#run-the-deploy). If the file does not change, start again at step 4 (`deployment:review`).
6. If the other stack shows `CREATE_COMPLETE`, the review can refuse until the cost tag is Active. Then activate the cost tag first, as [3. Hand over](hand-over.md#activate-the-cost-tag) describes. A new tag key can take up to 24 hours to appear on the Cost allocation tags page.

### Clear a failed stack

In order to let the next deploy create the stack again, the person with AWS admin rights deletes the failed stack and, after the checks below and the Owner's decision, the kept resources that have fixed names. This procedure clears a stack whose first deploy failed; to remove working production stacks on purpose, follow [Delete the production stacks](../operations.md#delete-the-production-stacks) instead. After a rollback, these resources stay in production because the production stacks set `RemovalPolicy.RETAIN` on them:

| Stack | Resources kept in production |
|---|---|
| `RagIngestionStack` | `CorpusBucket`, SystemStateTable (logical id `FreshnessTable`), the S3 Vectors `VectorBucket` and `VectorIndex`, the Knowledge Base role, the Knowledge Base `rag-s3v-kb` and its data sources, `GitlabToken`, `ConfluenceToken` |
| `RagRetrievalStack` | `FeedbackTable`, `ConversationTable` (it holds question text), the log group `/rag/audit-retrieval` |

A second deploy fails while the Knowledge Base, its data sources and the audit log group exist, because their names are fixed. The ImportSource step function (the Step Functions state machine that imports each source's projects or spaces and then sends the index request) and the IndexSource step function (the state machine that starts the index run) also have fixed names, but the stack deletes them with itself, so they do not block a second deploy. The other kept resources get generated names, so a second deploy creates new ones beside the old ones. The fixed names are:

| Resource | Fixed name |
|---|---|
| Knowledge Base | `rag-s3v-kb` |
| Data sources | `rag-s3v-kb-s3-<prefix>-sem` |
| Audit log group | `/rag/audit-retrieval` |
| ImportSource step function (deleted with its stack) | `RagIngestionStack-import-source` |
| IndexSource step function (deleted with its stack) | `RagIngestionStack-index-source` |

Before deletion, identify each retained resource and verify its contents. If it contains data or its contents are unknown, stop and get the Owner's decision. Confirm the backup and recovery plan before you delete any retained resource. Then:

1. Turn off termination protection on the failed stack, then delete it:

   ```bash
   aws cloudformation update-termination-protection --no-enable-termination-protection --stack-name <failed stack> --region eu-west-1
   aws cloudformation delete-stack --stack-name <failed stack> --region eu-west-1
   ```

2. Delete the kept resources with a fixed name, only after the checks and the Owner's decision above.
3. The Deployer starts again at step 2 of [Run the deploy](deploy.md#run-the-deploy).

## During a deploy

In order to find the fix for a failure during the deploy, look up the symptom you see in the review job, the deploy job or CloudFormation.

| Symptom | Cause | Fix |
|---|---|---|
| `Limit exceeded` on the anomaly monitor | A Cost Anomaly monitor for AWS services exists already | Set `anomalyMonitorArn` as the Cost Anomaly monitor check in [1. Prepare](prepare.md#check-the-aws-account) says, then clear the failed stack as "A first deploy fails" above describes |
| The deploy fails with `Specified ReservedConcurrentExecutions for function decreases account's UnreservedConcurrentExecution below its minimum value` | The account limit is under 20 + the `concurrency` values of both importer Lambdas (one per source) + 100 | Request the quota increase, as the Lambda concurrency check in [1. Prepare](prepare.md#check-the-aws-account) says, then deploy again |
| Synth (the CDK template build) or `deploy:validate` stops with `... must stay in the EU: use an eu. inference profile` | A model ARN in `deployment/production.json` is not an `eu.` inference profile. The check runs before any AWS call, so the deploy cannot start. | Set an `eu.` profile ARN, then commit the configuration again |
| The review diff (the reviewed change) replaces a data source, the vector index or the Knowledge Base, or a deploy fails with 409 on the Knowledge Base name | A change touched a setting that cannot change in place: chunking, the index dimension or metric, `nonFilterableMetadataKeys`, or the embedding model. The replacement collides with the fixed Knowledge Base name, so the result is a failed deploy or an empty index. | Stop and report. Do not approve the diff. |
| `AWS account mismatch: expected …, got …` | The identity that CI uses to call AWS is in the wrong account | Fix the CI identity, as "The AWS identity" in [2. Deploy](deploy.md#the-aws-identity) says |
| `review artifact was created for a different git revision`, or `<path>/deployment-review.json is not a valid review artifact` | The review is for another revision (first message), or the file is missing or damaged, for example because the GitLab artifact expired after 1 day (second message) | Run `deployment:review` again |
| `the synthesized templates differ from the reviewed templates` | The templates changed after the review | Run the review job again and approve the new diff |
| The TLS policy update is refused, or `apiStatus` stays `UPDATING` after 30 minutes (`aws apigateway get-rest-api`) | API Gateway is still applying the change, or it refused the policy | Wait 30 minutes and read again. If it stays, stop and report the full output and the CloudFormation event. Do not delete the API. |
| `deployment:review` fails with `vector index mode is ... not ENHANCED` | The vector index is not in mode `ENHANCED`, so every search that combines keyword and vector matching would fail | Stop and report. The Owner changes the index mode; the S3 Vectors `UpdateIndexMode` API changes it in place, and no re-ingest is needed. Then run `deployment:review` again. |
| A deploy to existing stacks fails with `Cannot update export RagIngestionStack:ExportsOutputRef... as it is in use by RagRetrievalStack`, and `RagIngestionStack` shows `UPDATE_ROLLBACK_COMPLETE` | The change replaces a `RagIngestionStack` resource that `RagRetrievalStack` reads, for example SystemStateTable (logical id `FreshnessTable`) after a key change. CloudFormation refuses to change a used export and rolls back. A first deploy cannot show this. | Stop and report. Do not delete a stack, because that loses the API URL, and a replaced SystemStateTable loses the Spend stop, the DynamoDB item that makes every question get refused with HTTP 429. The fix is a code change: a 2-step deploy that keeps the old export for 1 deploy. |

## After the deploy

In order to find the fix for a failure after the deploy, look up the symptom you see in the hand-over checks, in the first sync or in an alarm.

| Symptom | Cause | Fix |
|---|---|---|
| The log of the importer Lambda for `gitlab` (the Lambda that copies a source's pages into the Corpus bucket) shows `RAG_INGEST_PROJECT_STALE`, the email "RAG sync: import failed" names `ListingUnavailable`, and `GitLabImportStaleProjectAlarm` is in `ALARM` | The GitLab token is missing, wrong, or lacks `read_api`. The deploy creates the secret with a placeholder. No check tests the token before the first sync, so the deploy looks healthy until the first run gets 401 or 403. The HTTP 401 does not fail `ImportBatch`, the step of the ImportSource step function that imports one project or space, so the signs are the log line, the alarm and the email. | Put the token in again, as [3. Hand over](hand-over.md#put-the-tokens-into-their-secrets) describes, then run the first sync again |
| The same signs for Confluence | The token type and the `confluenceBaseUrl` form do not match, or a scope is missing | Check the URL form and the scopes in [1. Prepare](prepare.md#prepare-the-sources-and-their-tokens) |
| `"partial":true` in `index`, and `RAG_INGEST_PROJECT_STALE` in the importer log names a project or space | The path is wrong. Alarm: `GitLabImportStaleProjectAlarm` (Confluence: `ConfluenceImportStaleProjectAlarm`) | Fix `deployment/production.json`, then deploy again |
| `"partial":true` in `index`, and `RAG_INGEST_PROJECT_STALE` gives an HTTP 401 or 403 reason | A token cannot read the project or space. Same alarm | Put the token in again, as [3. Hand over](hand-over.md#put-the-tokens-into-their-secrets) describes |
| `"partial":true` in `index`, and `RAG_INGEST_PROJECT_STALE` gives the reason "the project has no default branch (an empty repository)" | The GitLab project has no commit yet. Same alarm | Ask the project owner to push a first commit, or remove the project from `gitlabProjects` and deploy again |
| `"partial":true` in `index`, and `RAG_INGEST_HELD_BACK` in the importer log names a document | The importer excluded the document. Alarm: `GitLabImportHeldBackAlarm` (Confluence: `ConfluenceImportHeldBackAlarm`) | Report it. The Content owner fixes it at the source. |
| A freshness alarm stays in `ALARM` more than 4 hours after the first sync ended (a generous wait buffer; exact `ALARM` to `OK` clear latency is unmeasured, and this is distinct from the ~22-hour silence window that raises the alarm) | That source has no verified last complete sync. The run skipped the source (`"acquired":false`, because the source lock, which lets only one sync of that source run at a time, was held), the import was incomplete, or the ingestion job did not end `COMPLETE` with 0 document failures. | Follow the alarm's row in the [alarm runbook](../RUNBOOK.md#sync-alarms). If the fix is not a token or a value in `deployment/production.json`, stop and report. |
| `ImportBatch` times out for the same project or space on every run | One operation ran past the importer's time margin | See "An import times out on the same project every run" below |
| 403 `request/forbidden` from Backstage | Backstage has no shared secret, or the wrong one | The Backstage owner sets the shared secret again, as [3. Hand over](hand-over.md#give-the-api-url-to-the-backstage-owner) describes |
| `FeedbackNotifyDlqAlarm` is in `ALARM` | A thumbs-down email failed 3 times or was over 1 hour old. Users are not affected. | Read the message in `FeedbackNotifyDlq`, the error log of the Pipe (the EventBridge Pipe that sends the feedback email) and the alarm's row in the [alarm runbook](../RUNBOOK.md#feedback-alarm). A permission error means a role or topic policy fault: stop and report, because code would need to change. |
| `S3VectorsKbKbIngestionFailureAlarm`, or failed documents in an ingestion job | The Knowledge Base can refuse the `STRING_LIST` attribute `identifiers` | Read the failure reasons with `aws bedrock-agent get-ingestion-job`, with the Knowledge Base, data source and ingestion job ids that the release check [META-1](../release-checks.md#meta-1-no-knowledge-base-document-failed) looks up. If they name `identifiers`, stop and report them with the document keys: code would need to change. |
| No feedback email arrives within 10 minutes of a sent thumbs-down report | The email subscription is `PendingConfirmation`, the Pipe is not `RUNNING`, or the email failed | See "No feedback email arrives" below |

### An import times out on the same project every run

A large project or space does not time out in the usual case: the importer stops at its time margin, returns `more`, and the ImportSource step function calls it again, so the next call continues. If one operation runs past that margin, Lambda ends the call with `Task timed out after 900.00 seconds`, after `GitLabImportDurationAlarm` went into alarm, and the call ends without a `RAG_INGEST_SCOPE_DONE` line. The ImportSource step function catches the timeout and marks the import step of that project or space `unsafe`, because the timed-out call can still be writing. The run then waits 960 s, releases the source and sends the email "RAG sync: import failed".

You need to do nothing for a single timeout. The importer saves its progress after each batch in the state file of that project or space, the file in the Corpus bucket that records what was imported, and the next run continues from there. The path of the state file is:

| File | Path in the Corpus bucket |
|---|---|
| State file of a project or space | `ingestion-state/<source>/<URL-encoded project or space>.json` |

If the same project or space times out 3 runs in a row, stop and report. Include the Lambda `REPORT` lines, which show the duration, and the Step Functions execution history, which shows which call timed out.

### No feedback email arrives

In order to find where the thumbs-down email stops, check each step of its path in order: the feedback table stream starts the Pipe, the Pipe publishes to the `OpsAlerts` topic, and the topic emails the alert address.

1. Check that the feedback Pipe is `RUNNING`. CloudFormation generates its name, so read the name first:

   ```bash
   PIPE=$(aws cloudformation list-stack-resources --region eu-west-1 --stack-name RagRetrievalStack \
     --query "StackResourceSummaries[?ResourceType=='AWS::Pipes::Pipe'].PhysicalResourceId" --output text)
   aws pipes describe-pipe --region eu-west-1 --name "$PIPE" --query CurrentState
   ```

2. Check `FeedbackNotifyDlq` and `FeedbackNotifyDlqAlarm`.
3. Check that the subscription of `OpsAlerts` is confirmed, with the command in [3. Hand over](hand-over.md#confirm-the-alert-email).
4. If the Pipe is `RUNNING`, the queue and alarm are clear and the subscription is confirmed, stop and report.

## Stop, roll back or delete production

In order to keep production in the state we reviewed, stop and investigate, and do not continue, when any of these differ from the reviewed values:

- the account and the Region
- the stacks
- the model ARN
- the allowed origins
- the configured sources
- the diff

To stop answering, use the [Spend stop](../operations.md#spend-stop), which refuses every question until a person clears it. When you doubt the integrity of the corpus, pause ingestion. Before you delete anything, roll back as [Roll back](../operations.md#roll-back) describes.

Do not destroy production resources to recreate them. The `RETAIN` removal policy is not a backup, so test a re-index or a manual restore before you rely on a kept resource to recover. To delete production on purpose, follow [Delete the production stacks](../operations.md#delete-the-production-stacks).
