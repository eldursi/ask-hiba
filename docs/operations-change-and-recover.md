# Roll back, recover and delete

The procedures below undo a bad deploy, recover a table or the Knowledge Base, and delete the stacks of a deployment. They use the shell setup of [Before you run a command](operations.md#before-you-run-a-command), and the urgent actions, such as the [Spend stop](operations.md#spend-stop) and [stopping the sync](operations.md#stop-the-sync), are on [Operations](operations.md).

## Roll back

Roll back the answering stack only in order to undo a bad deploy. The corpus and the ingestion state have no 1-step rollback, so for them fix the source and start a sync again:

| Situation | Action | Time | Caveat |
|---|---|---|---|
| Bad `/query` behaviour | Redeploy `AskHibaRetrievalStack` at the previous commit, or set `modelArn` (or another context value) back to its old value | The deployment time varies | Production uses reviewed GitLab CI; dev uses the laptop script. |
| Corpus and ingestion state | Fix the source, then start a sync again. Do not redeploy the previous revision. | The next sync | There is no 1-step rollback for the corpus. `RETAIN` on a table is not a backup. |

### Roll back in dev

In dev, redeploy `AskHibaRetrievalStack` from the last good commit, as [Roll back a bad deploy](deploy-dev-from-a-laptop.md#roll-back-a-bad-deploy) describes.

### Roll back in production

The CI jobs deploy both stacks at the reviewed revision, so in production you roll back with a revert commit:

1. Revert the bad commit on a new branch and push it to the company GitLab project, the remote `company` from step 1 of [Deploy through GitLab CI](deploy/deploy.md):

   ```bash
   git switch -c revert-<bad-commit> main
   git revert <bad-commit>
   git push -u company revert-<bad-commit>
   ```

2. Open a merge request. The Owner reviews it and merges it to the protected branch.
3. On the protected-branch pipeline, run `deployment:review`, read the diff, record written approval, then run `deployment:production`, as [Deploy a new version to stacks that exist](deploy/change-a-running-system.md#deploy-a-new-version-to-stacks-that-exist) describes.
4. Ask one question that an indexed page answers, as the last steps of the same section describe.

When the API URL changes, update `askHiba.apiBaseUrl` in the Backstage host config, as `frontend/packages/backstage-plugin-ask-hiba/README.md` describes.

If you doubt the integrity of the corpus, set the [Spend stop](operations.md#spend-stop) first, because it blocks every answer, then investigate; answering stays closed until you clear the Spend stop on purpose.

## Recover

When a resource is lost or must be replaced, a rollback does not fix it, so use the procedures below.

### Recover a table

Use DynamoDB point-in-time recovery (PITR, enabled in production only) in order to restore lost items from `FreshnessTable` or `FeedbackTable`. `ConversationTable` has no PITR.

| Table | If you lost it |
| --- | --- |
| `FreshnessTable` | PITR restores the Spend stop, last complete syncs and locks to a new table. A re-sync rebuilds only the last complete syncs. Daily counters carry a TTL and self-correct. |
| `FeedbackTable` | PITR restores verdicts within its 35-day window (raw verdicts carry a 30-day TTL). |
| `ConversationTable` | Open conversations restart; each item expires after 24 hours anyway. |

!!! warning "Replacing `FreshnessTable` silently disengages the Spend stop"

    A missing `pk='spend-stop'` row allows `/query` spend with no error, and a fresh sync writes only last complete syncs. Before any deploy or recovery that replaces `FreshnessTable`, check whether the Spend stop is engaged; afterwards, re-engage it and confirm `get-item --consistent-read` prints `{"BOOL": true}` ([Spend stop](operations.md#spend-stop)).

Before restoring a table, set Region `eu-west-1` and get Owner approval before changing production tables.

The procedure needs these permissions:

| Where | Permissions |
|---|---|
| The procedure | `cloudformation:DescribeStackResources`, `dynamodb:DescribeContinuousBackups`, `dynamodb:RestoreTableToPointInTime` on the source table, `dynamodb:DescribeTable`, plus `dynamodb:GetItem` and `dynamodb:PutItem` on `FreshnessTable` |
| The restored table | `dynamodb:PutItem`, `dynamodb:UpdateItem`, `dynamodb:DeleteItem`, `dynamodb:GetItem`, `dynamodb:Query`, `dynamodb:Scan` and `dynamodb:BatchWriteItem` |

The restore writes the data into the new table with the permissions of the AWS identity that starts it, so that identity needs the permissions of the second row and must keep them until the restore ends ([AWS docs: Using IAM with DynamoDB backup and restore](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/backuprestore_IAM.html)).

A restored table does not carry over the Time to Live (TTL), DynamoDB Streams or PITR settings of the source table ([AWS docs: Restoring a DynamoDB table to a point in time](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/PointInTimeRecovery.Tutorial.html)). On a restored `FreshnessTable` the daily counters no longer expire, and on a restored `FeedbackTable` the 30-day TTL of the verdicts and the stream that `FeedbackNotify` reads are both off until someone sets them again.

If a step gives a result that is not described here, stop and report the exact output.

1. Confirm PITR is enabled and inspect its restorable window:

   ```bash
   TABLE_NAME=$(aws cloudformation describe-stack-resources --stack-name "$INGESTION_STACK" \
     --query "StackResources[?ResourceType=='AWS::DynamoDB::Table' && contains(LogicalResourceId,'FreshnessTable')].PhysicalResourceId" --output text)
   aws dynamodb describe-continuous-backups --table-name "$TABLE_NAME" \
     --query 'ContinuousBackupsDescription.PointInTimeRecoveryDescription.[PointInTimeRecoveryStatus,EarliestRestorableDateTime,LatestRestorableDateTime]'
   ```

   For `FeedbackTable`, query `AskHibaRetrievalStack` with `contains(LogicalResourceId,'FeedbackTable')`. Expect `ENABLED`.

2. Restore to a **new** table (DynamoDB PITR cannot overwrite a table in place):

   ```bash
   aws dynamodb restore-table-to-point-in-time \
     --source-table-name "$TABLE_NAME" \
     --target-table-name "${TABLE_NAME}-restored-$(date -u +%Y%m%dT%H%M%SZ)" \
     --use-latest-restorable-time
   ```

   To restore to a specific moment inside the window, replace `--use-latest-restorable-time` with `--restore-date-time "<YYYY-MM-DDTHH:MM:SSZ>"`.

3. Confirm the restored table reaches `ACTIVE`:

   ```bash
   aws dynamodb describe-table --table-name "<restored-table-name>" \
     --query 'Table.[TableStatus,ItemCount]' --output text
   ```

   Expect `ACTIVE`.

4. Stop and report in production before cutover. CloudFormation still points the stacks' Lambdas, Step Functions and `FeedbackNotify` stream at the original table name and ARN.

   Cutting the stacks over to a restored table (or copying items back and re-attaching `FeedbackTable`'s stream) has no tested procedure in this repository ([Release checks](release-checks.md#point-11-a-restore-and-re-index-drill)).

   Do not delete state files or stacks without an approved recovery plan.

### Replace the Knowledge Base in dev

Some settings of the Knowledge Base and the index can be set only once, so changing them forces replacement and fails a normal deploy with `409 AlreadyExists` on the fixed Knowledge Base name (`AGENTS.md`, "Cannot change in place"). This procedure is for development only.

1. Set each Knowledge Base data source to the data deletion policy `RETAIN`, then delete the vector index, as steps 1 to 3 of [Tear down the dev stacks](#tear-down-the-dev-stacks) show. Do not skip `RETAIN`; the note at the end of that section says why.
2. Destroy both stacks with the command of step 4 of [Tear down the dev stacks](#tear-down-the-dev-stacks).

3. Deploy fresh with `./scripts/deploy-dev.sh --deploy $CTX`.
4. Confirm `$INGESTION_STACK` reaches `CREATE_COMPLETE` and `aws bedrock-agent list-knowledge-bases --query "knowledgeBaseSummaries[?name=='ask-hiba-docs${SUFFIX:+-$SUFFIX}'].status" --output text` prints `ACTIVE`.

### Replace the Knowledge Base in production

In production the dev procedure fails. Both production stacks deploy with termination protection on, so `cdk destroy` is refused until you disable the protection. Every stateful resource also has the removal policy `RETAIN`, so a destroy orphans them (the table under [Delete the production stacks](#delete-the-production-stacks) lists them).

The Knowledge Base is the only retained resource of this stack with a fixed name (`ask-hiba-docs`), so a retained one causes `409 AlreadyExists` on a fresh deploy. The Corpus bucket, the vector bucket and the index use generated names and do not collide. The retained audit log group `/ask-hiba/audit-retrieval` of `AskHibaRetrievalStack` also has a fixed name.

Before this sequence, identify the resources and their contents and confirm a tested backup and recovery plan. The Owner must authorise deletion, and stop if the contents or the recovery plan are unknown. The replacement needs a maintenance window and a manual cleanup:

1. Set the [Spend stop](operations.md#spend-stop).
2. Disable termination protection on the stack, as [Delete the production stacks](#delete-the-production-stacks) shows.
3. Delete the vector index as in dev.
4. Run `cdk destroy`.
5. Delete the orphaned Knowledge Base by hand with `aws bedrock-agent delete-knowledge-base --knowledge-base-id <id>`. Also delete any other retained resource whose name the fresh deploy needs.
6. Deploy.
7. Run one full sync.
8. Verify the stored objects, clear the Spend stop and ask a verification question.

## Delete the production stacks

A deletion is not a rollback and not a way to recreate a resource; for those, use [Roll back](#roll-back) and [Replace the Knowledge Base in production](#replace-the-knowledge-base-in-production). The Owner must approve the deletion in writing; if not, stop and report.

Production deploys run only in the protected company GitLab pipeline, and the CDK entry point refuses the production context outside it, so `cdk destroy` is not available for production.

The pipeline has no deletion job, and the identity of the deploy jobs holds no right to delete a stack ([The AWS identity](deploy/deploy.md#the-aws-identity) lists its rights). The person with AWS admin rights therefore runs the CloudFormation commands below, as [Clear a failed stack](deploy/when-a-step-fails.md#clear-a-failed-stack) does for a failed first deploy.

Adding a deletion job is a code change for the Developer.

The deletion removes some resources with each stack and retains others:

| Stack | Deleted with the stack | Retained (`RETAIN`) |
|---|---|---|
| `AskHibaRetrievalStack` | The API, the query Lambda, the Guardrails, the Pipe, the alarms and endpoint SSM parameters | `ConversationTable`, `FeedbackTable`, the log group `/ask-hiba/audit-retrieval`, and with `invocationLogging=on` the log group `/ask-hiba/bedrock-invocations` and its KMS key; the docs bucket with `docsSite=true` |
| `AskHibaIngestionStack` | The sync machines, the schedules, the Lambdas, the queues, the `OpsAlerts` topic, the alarms and the log groups of the Lambdas | The Corpus bucket, `FreshnessTable`, the secrets `GitlabToken` and `ConfluenceToken`, the vector bucket, the vector index, the Knowledge Base with its data sources and its role |

Retained resources keep costing money and keep their data, which includes personal data in the audit log and the feedback table ([Personal data and retention](system/data-flow-inventory.md)). Delete them by hand only when the Owner approves, because `RETAIN` is not a backup.

1. Get the Owner's written approval, and record which retained resources stay and which go.
2. [Stop the sync](operations.md#stop-the-sync) so that no run or ingestion job is in progress.
3. Turn off termination protection on each stack that exists:

   ```bash
   for STACK in AskHibaRetrievalStack AskHibaIngestionStack; do
     aws cloudformation update-termination-protection --no-enable-termination-protection \
       --stack-name "$STACK" --region eu-west-1
   done
   ```

   A stack that does not exist returns an error: skip it.
4. Delete `AskHibaRetrievalStack` first, because it imports values from `AskHibaIngestionStack`, then `AskHibaIngestionStack`. Wait for each delete to finish:

   ```bash
   aws cloudformation delete-stack --stack-name AskHibaRetrievalStack --region eu-west-1
   aws cloudformation wait stack-delete-complete --stack-name AskHibaRetrievalStack --region eu-west-1
   aws cloudformation delete-stack --stack-name AskHibaIngestionStack --region eu-west-1
   aws cloudformation wait stack-delete-complete --stack-name AskHibaIngestionStack --region eu-west-1
   ```

   If a stack ends in `DELETE_FAILED`, open its CloudFormation Events tab, which names the resource that blocked it, and report it.
5. Check that the stacks are gone and list what stays:

   ```bash
   aws cloudformation describe-stacks --region eu-west-1 --query "Stacks[?starts_with(StackName,'AskHiba')].StackName"
   aws bedrock-agent list-knowledge-bases --region eu-west-1 --query "knowledgeBaseSummaries[?name=='ask-hiba-docs']"
   aws s3vectors list-vector-buckets --region eu-west-1
   aws dynamodb list-tables --region eu-west-1
   aws logs describe-log-groups --region eu-west-1 --log-group-name-prefix /ask-hiba/
   ```

6. Delete a retained resource only after the Owner approves it. Delete the data sources before the index, because deleting a data source removes its vectors from the index:
   1. `aws bedrock-agent delete-data-source` for each data source, then `aws bedrock-agent delete-knowledge-base --knowledge-base-id <id>`.
   2. `aws s3vectors delete-index --vector-bucket-name <B> --index-name <I>`, then `aws s3vectors delete-vector-bucket --vector-bucket-name <B>`.
   3. The Corpus bucket keeps old versions, so remove every object version and delete marker (the console action "Empty" does it), then `aws s3api delete-bucket`.
   4. `aws dynamodb delete-table --table-name <name>` for `FreshnessTable`, `FeedbackTable` and `ConversationTable`.
   5. `aws secretsmanager delete-secret --secret-id <name> --recovery-window-in-days 7` for `GitlabToken` and `ConfluenceToken`.
   6. `aws logs delete-log-group --log-group-name /ask-hiba/audit-retrieval`, and the same for `/ask-hiba/bedrock-invocations` if it exists. Then `aws kms schedule-key-deletion --key-id <id> --pending-window-in-days 7` for the invocation log key.
   7. Delete the Knowledge Base role in IAM and the docs bucket if they exist.

Leave the `CDKToolkit` stack, because every later deploy to the account needs it. Never delete a stack whose name does not start with `AskHiba`; a production deployment under another name goes only through [Rebuild the production stacks under the service name](deploy/rename-cutover.md).

## Tear down the dev stacks

To remove the dev stacks without hitting `DELETE_FAILED` on the vector bucket, set each Knowledge Base data source to `RETAIN`, delete the vector index, destroy both stacks, and delete the leftover custom-resource log groups.

For a branch copy, set `$SUFFIX`, `$INGESTION_STACK` and `$RETRIEVAL_STACK` first, as [One copy per branch](deploy-dev-from-a-laptop.md#one-copy-per-branch) shows, and delete only names that end in your suffix.

For production, use [Delete the production stacks](#delete-the-production-stacks).

Never destroy a stack whose name does not start with `AskHiba`, never destroy a stack that holds real data, and leave `CDKToolkit`.

1. Look up the Knowledge Base, its data sources, the vector bucket and its index:

   ```bash
   KB=$(aws cloudformation describe-stack-resources --stack-name "$INGESTION_STACK" \
     --query "StackResources[?ResourceType=='AWS::Bedrock::KnowledgeBase'].PhysicalResourceId | [0]" --output text)
   aws bedrock-agent list-data-sources --knowledge-base-id "$KB" --query "dataSourceSummaries[].dataSourceId" --output text
   aws s3vectors list-vector-buckets
   aws s3vectors list-indexes --vector-bucket-name <BUCKET_NAME>
   ```

2. For each data source id, set the data deletion policy to `RETAIN`:

   ```bash
   aws bedrock-agent get-data-source --knowledge-base-id "$KB" --data-source-id <DATA_SOURCE_ID> \
     --query "dataSource.{knowledgeBaseId:knowledgeBaseId,dataSourceId:dataSourceId,name:name,dataSourceConfiguration:dataSourceConfiguration,vectorIngestionConfiguration:vectorIngestionConfiguration}" \
     > ds.json
   aws bedrock-agent update-data-source --cli-input-json file://ds.json --data-deletion-policy RETAIN \
     --query "dataSource.dataDeletionPolicy" --output text
   ```

   Expect `RETAIN`.

3. Delete the vector index (this empties the vector bucket):

   ```bash
   aws s3vectors delete-index --vector-bucket-name <BUCKET_NAME> --index-name <INDEX_NAME>
   ```

4. Destroy the retrieval stack first (it depends on the ingestion stack), passing the same `CTX` array used at deploy time and the suffix of your copy:

   ```bash
   pnpm exec cdk destroy $RETRIEVAL_STACK $INGESTION_STACK --force $CTX --context deploymentName=$SUFFIX
   ```

5. List and delete the leftover custom-resource log groups (2 by default, 3 with `invocationLogging=on`):

   ```bash
   for PREFIX in $INGESTION_STACK $RETRIEVAL_STACK; do
     aws logs describe-log-groups --log-group-name-prefix "$PREFIX" --query "logGroups[].logGroupName" --output text
   done
   aws logs delete-log-group --log-group-name <NAME>
   ```

6. Confirm the teardown is complete: `aws cloudformation describe-stacks --query "Stacks[?starts_with(StackName,'AskHiba')].StackName"` lists no stack of your copy, `aws s3vectors list-vector-buckets` prints an empty `vectorBuckets` list, and the loop of step 5 prints only log groups of other copies, or nothing.

??? note "Why the vector index must be deleted before cdk destroy"

    AWS deletes an S3 vector bucket only when it is empty, while each data source defaults to deletion policy `DELETE`, which fails with "Unable to delete data from vector store" if the index is deleted first.

    `delete-vectors` is not used because it requires an explicit `--keys` list. In dev, `CorpusBucket` empties itself (`autoDeleteObjects`).

    If a stack still gets stuck, check its CloudFormation Events tab.
