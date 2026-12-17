# 3. Hand over to the Owner

This page takes you from 2 created stacks to a service that the Owner can open to Users. You start it after [2. Deploy](deploy.md), when both stacks show `CREATE_COMPLETE`. People with AWS admin rights do the first 4 steps, and you run the checks after them. When a step gives a result this page does not describe, stop and report, as the [deployer guide](../deployer-guide.md) says.

Each `/query` call that passes the cost guard spends 1 question of the Daily question cap, also when it ends in a refusal. Therefore keep the questions you ask in these checks few, and report how many you used.

The steps are:

1. Confirm the alert email.
2. Put the tokens into their secrets.
3. Activate the cost tag.
4. Create the Owner's AWS role.
5. Set the names that the checks use.
6. Check that the model profile has the cost tag.
7. Run the first sync.
8. Turn on the sync schedules.
9. Ask 1 question and run the quick check.
10. Check the alarms and the alert email.
11. Send 1 thumbs-down report.
12. Find the Backstage page for the Owner's demo.
13. Run the release checks and go through the access checklist with the Owner.
14. Build the company evaluation set.
15. Report to the Owner.

## Confirm the alert email

The alarms, the sync failure emails and the thumbs-down reports all go to the email topic `OpsAlerts`, so its subscription must be confirmed first. AWS sends a "Subscription Confirmation" email to `opsAlertEmail`, and the person with AWS admin rights clicks the link in it.

```bash
aws sns list-subscriptions --region eu-west-1 --query "Subscriptions[?Endpoint=='<alert email>'].SubscriptionArn" --output text
```

It worked when this prints an ARN, not `PendingConfirmation`.

## Put the tokens into their secrets

No configured source can sync until its token is in AWS. The deploy creates 2 secrets in `RagIngestionStack` with a random placeholder value, and the person with AWS admin rights replaces the value of each configured source with the real token. The secret of an unused source stays a placeholder. CloudFormation generates the secret names, so you find each secret by its logical id.

| Source | Logical id | Value (JSON) |
|---|---|---|
| GitLab | `GitlabToken` | `{"token":"<token>"}` |
| Confluence | `ConfluenceToken` | `{"email":"<service account email>","token":"<token>"}` |

Tokens go only into Secrets Manager. Never put a token in `deployment/production.json`, `cdk.json`, a context value, Git, a CI artifact or shell history.

> Do not pass the token as a command-line argument: `--secret-string '{"token":"glpat-..."}'` writes it
> into shell history and shows it in `ps` while the call runs. Read it with `read -r` while `stty -echo` hides the input, into a
> file that `umask 077` makes private, and pass `file://`.

The block works in zsh and in bash. In zsh, `read -p` reads from a coprocess, so the block uses `stty -echo` and `read -r` instead. Run only the half for each source you use.

```bash
GITLAB_SECRET=$(aws cloudformation describe-stack-resources --stack-name RagIngestionStack --region eu-west-1 \
  --query "StackResources[?contains(LogicalResourceId,'GitlabToken')].PhysicalResourceId" --output text)

umask 077                                  # the file below is readable only by you
printf 'GitLab token (input hidden): ' >&2
stty -echo; IFS= read -r TOKEN; stty echo; echo >&2
(set -o noclobber; printf '{"token":"%s"}' "$TOKEN" > gl.json ) && unset TOKEN && \
  aws secretsmanager put-secret-value --region eu-west-1 --secret-id "$GITLAB_SECRET" --secret-string file://gl.json && \
rm -P gl.json                              # macOS; use `shred -u` on Linux and in CloudShell

CONF_SECRET=$(aws cloudformation describe-stack-resources --stack-name RagIngestionStack --region eu-west-1 \
  --query "StackResources[?contains(LogicalResourceId,'ConfluenceToken')].PhysicalResourceId" --output text)

printf 'Confluence token (input hidden): ' >&2
stty -echo; IFS= read -r TOKEN; stty echo; echo >&2
(set -o noclobber; printf '{"email":"svc@you.co","token":"%s"}' "$TOKEN" > cf.json ) && unset TOKEN && \
  aws secretsmanager put-secret-value --region eu-west-1 --secret-id "$CONF_SECRET" --secret-string file://cf.json && \
rm -P cf.json                              # macOS; use `shred -u` on Linux and in CloudShell
```

Replace `svc@you.co` with the email of the Confluence service account. The shell refuses to overwrite an existing token file. If that happens, stop and inspect the existing file before you remove it and try again. If a command fails or you interrupt it, run `stty echo` to show typed input again, remove the temporary file and unset `TOKEN` before you try again.

It worked when each `put-secret-value` prints a `VersionId`. Until the tokens are in, a sync of a configured source fails with an error about the empty credentials or with HTTP 401, and sends 1 email, "RAG sync: import failed". That is expected.

In `secret-header` mode, the API also needs the shared secret in Backstage. The Backstage owner follows the section "The API's secret-header mode" of the Backstage plugin guide in the repository, `frontend/packages/backstage-plugin-rag/README.md`. Nobody prints the value.

## Activate the cost tag

The budgets count only spend that carries the tag `project`, so without this step the budget sees 0 USD and the monthly Spend stop never starts. A person who can sign in to the management account, from Owner answer 7, does this step there. In a standalone account, the person with AWS admin rights does it. Do it before Users get access.

Once the stacks exist, the review job refuses to write its artifact while the tag is inactive. Therefore any later deploy, such as the one that turns on the sync schedules, needs this step first.

1. Wait until the stacks exist. A new tag key can take up to 24 hours to appear on the Cost allocation tags page after the first resource with that tag exists.
2. Run:

   ```bash
   aws ce update-cost-allocation-tags-status --region us-east-1 \
     --cost-allocation-tags-status TagKey=project,Status=Active
   ```

3. Read `Errors` in the output. `"Errors": []` means the request worked. An entry with `TagKeysNotFoundException` means Billing does not know the key `project` yet. Wait some hours and run step 2 again, within the 24 hours.
4. Activation takes effect at once. Cost Explorer shows the change after up to 24 more hours.

```bash
aws ce list-cost-allocation-tags --tag-keys project --region us-east-1 --query "CostAllocationTags[0].Status" --output text
```

It worked when this prints `Active`. Always run this check. The pre-deploy checks show a `WARN` for an inactive tag before the first deploy and a `FAIL` once the stacks exist. `pnpm run deploy:review` uses the same rule, except that a stack in `ROLLBACK_COMPLETE` does not count as existing. If the CI identity cannot read the tag status, the review prints a `WARN` and continues. That is why you always run the command above.

## Create the Owner's AWS role

The Owner needs 1 AWS role that reads the audit logs, the feedback table and the corpus bucket. Only this role holds `logs:Unmask` ([personal data and retention](../system/data-flow-inventory.md)). The repository does not define the role, so the person with AWS admin rights creates it in IAM, in the account `<ACCOUNT_ID>`, and reports its ARN to the Owner.

1. Ask the Owner which sign-in, for example an IAM Identity Center group, may assume the role. The role trusts only that sign-in.
2. Give the role the rights in the table below. They cover the read-only commands of the [alarm runbook](../RUNBOOK.md) and the [operations procedures](../operations.md) and nothing else. [VERIFY: the repository holds no policy for this role, and we did not check each action against the IAM reference.]

   | Right | Resource | Why |
   |---|---|---|
   | `logs:StartQuery`, `logs:FilterLogEvents`, `logs:GetLogEvents` | The log group `/rag/audit-retrieval` | Audit records, the weekly report and the Non-answer check review |
   | `logs:GetQueryResults` | `*` (this action takes no log group) | Reading the result of a query |
   | `logs:DescribeLogGroups`, `logs:DescribeQueryDefinitions` | `*` (these actions take no log group) | The Logs Insights console and the saved query of the weekly report |
   | `logs:StartQuery`, `logs:FilterLogEvents`, `logs:GetLogEvents`, `logs:Unmask` | The log group `/rag/bedrock-invocations`, only when `invocationLogging` is `on` | Reading the invocation logs without the mask. `logs:Unmask` works only together with the read rights on the same log group |
   | `dynamodb:GetItem`, `dynamodb:Scan`, `dynamodb:DescribeTable` | `FeedbackTable` | Reading the thumbs-down reports, also the missed ones that the alarm runbook finds by `verdict` and `timestamp` |
   | `dynamodb:GetItem` | `SystemStateTable` | Reading the Spend stop and the source locks |
   | `s3:ListBucket`, `s3:GetObject` | The corpus bucket | Reading what the sync stored and the state files |
   | `cloudformation:DescribeStackResources`, `cloudformation:DescribeStacks` | `RagIngestionStack`, `RagRetrievalStack` | Finding the names of the buckets, tables and machines |
   | `states:ListStateMachines`, `states:ListExecutions`, `states:ListMapRuns` | The 2 sync machines, their executions and their Map runs | Checking whether a sync is running |
   | `bedrock:GetIngestionJob`, `bedrock:ListDataSources` | The Knowledge Base | Reading the failure reasons of an ingestion job |
   | `scheduler:ListSchedules`, `scheduler:GetSchedule` | The sync schedules | Reading the state of a schedule |

   The operations procedures also hold actions that change the system: start a sync, set the Spend stop, delete objects, stop the feedback emails and disable a schedule. This role does not hold them. They are written for the Owner, but the repository does not say which role runs these actions. [VERIFY]

3. Attach the managed policy `SyncNoRedrive` to this role, and to every other role that the Owner or the Deployer uses. The stack creates the policy, and it denies `states:RedriveExecution` on both sync machines. A redrive resets the machine timeout, and the fixed ownership expiry of a source relies on that timeout. Step Functions has no resource policy, so the deny goes on each role. Find the policy with:

   ```bash
   aws cloudformation describe-stack-resources --region eu-west-1 --stack-name RagIngestionStack \
     --query "StackResources[?contains(LogicalResourceId,'SyncNoRedrive')].PhysicalResourceId" --output text
   ```

It worked when the Owner confirms that they can assume the role and run a query on `/rag/audit-retrieval`, and the person with AWS admin rights confirms that `SyncNoRedrive` is attached to those roles.

## Set the names that the checks use

The checks below use 2 names: the query function and the API URL. First find the query function in `RagRetrievalStack`:

```bash
aws cloudformation list-stack-resources --region eu-west-1 --stack-name RagRetrievalStack \
  --query "StackResourceSummaries[?ResourceType=='AWS::Lambda::Function' && contains(LogicalResourceId,'QueryFn')].[LogicalResourceId,PhysicalResourceId]" --output table
```

Confirm that the table has exactly 1 query function. If it does not, stop and report. Then set `QUERY_FN` to its physical id and read the API URL:

```bash
QUERY_FN="<query-function-physical-id>"
RAG_BASE_URL="$(aws cloudformation describe-stacks --region eu-west-1 --stack-name RagRetrievalStack \
  --query "Stacks[0].Outputs[?starts_with(OutputKey,'QueryApiEndpoint')].OutputValue | [0]" --output text)"
```

## Check that the model profile has the cost tag

The budgets see model spend only when the query function calls the tagged copy of the model profile. Therefore its `MODEL_ARN` must be an `application-inference-profile` ARN with the tag `project=rag-system`.

```bash
aws lambda get-function-configuration --region eu-west-1 --function-name "$QUERY_FN" \
  --query "Environment.Variables.MODEL_ARN" --output text
aws bedrock list-tags-for-resource --region eu-west-1 --resource-arn <MODEL_ARN> --query "tags[?key=='project'].value" --output text
```

It worked when the first command prints `arn:aws:bedrock:eu-west-1:<ACCOUNT_ID>:application-inference-profile/<id>`, and the second, with that ARN, prints `rag-system`.

## Run the first sync

The sync copies the configured pages into the search index, and the first sync is the only check that proves the paths, keys, URLs and tokens are right. It runs as 2 state machines: ImportSource, with 1 run per source, and IndexSource. You start ImportSource once per source, after the tokens are in. A first import of about 960 GitLab projects takes hours, plus the indexing, and no throughput figure is measured yet.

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

Any failure that a machine handles ends in 1 email to `OpsAlerts`: "RAG sync: import failed" or "RAG sync: index failed". A machine timeout or a manual stop sends no such email. Instead, these alarms notify `OpsAlerts`: `ImportSourceTimedOutExecutionsAlarm`, `ImportSourceAbortedExecutionsAlarm`, `IndexSourceTimedOutExecutionsAlarm` and `IndexSourceAbortedExecutionsAlarm`.

1. Start the GitLab sync and read its result. The state machine names start with `ImportSourceMachine` and `IndexSourceMachine`.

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

   - It worked when the IndexSource command prints `SUCCEEDED` and its output holds `"finalised":{"status":"indexed"`. That status means the run wrote the last complete sync of the source.
   - `RUNNING` means wait and ask again. `ExecutionDoesNotExist` for IndexSource while ImportSource runs also means wait.
   - ImportSource prints `SUCCEEDED` when it skips the run. A skipped run has `"acquired":false` in its output. It means another run owns the source, and IndexSource never starts. Wait for the other run to end, then start again.
   - IndexSource also prints `SUCCEEDED` for `"status":"released"` with `"reason":"importIncomplete"`. A document could not be read, so the run wrote no last complete sync. Go to the row "A freshness alarm stays in `ALARM`" in [When a deploy step fails](when-a-step-fails.md#after-the-deploy).
   - `FAILED` means go to [When a deploy step fails](when-a-step-fails.md#after-the-deploy).
2. Read the importer log. The importer writes 1 `RAG_INGEST_SCOPE_DONE` line per importer call, and the last line of each project or space must show `"status":"complete"` and `"partial":false`. These commands read the GitLab lines; for Confluence, use `ConfluenceImportFnLogs`.

   ```bash
   LOG_GROUP=$(aws cloudformation describe-stack-resources --region eu-west-1 --stack-name RagIngestionStack \
     --query "StackResources[?ResourceType=='AWS::Logs::LogGroup' && contains(LogicalResourceId,'GitLabImportFnLogs')].PhysicalResourceId" --output text)
   aws logs filter-log-events --region eu-west-1 --log-group-name "$LOG_GROUP" \
     --filter-pattern RAG_INGEST_SCOPE_DONE --query "events[].message" --output text
   ```

   A `RAG_INGEST_PROJECT_STALE` line, the email "RAG sync: import failed", or the alarm `GitLabImportStaleProjectAlarm` (for Confluence `ConfluenceImportStaleProjectAlarm`) means that a path, a key, a URL or a token is wrong, or that a GitLab project has an empty repository. [When a deploy step fails](when-a-step-fails.md#after-the-deploy) names the fix.
3. Repeat steps 1 and 2 with `{"source":"confluence"}`, `confluence-$RUN` and a new run name, if Confluence is a source.
4. Within 4 hours of the run, the freshness alarm of each source leaves `ALARM`. The alarms are `IndexSourceSourceFreshnessAlarmgitlab` and `IndexSourceSourceFreshnessAlarmconfluence`.

## Turn on the sync schedules

The schedules stay off until a manual sync with the real tokens has completed. When every configured source has synced, set `"syncSchedulesEnabled": true` in `deployment/production.json` and deploy again, as "Deploy a new version to stacks that exist" in [2. Deploy](deploy.md#deploy-a-new-version-to-stacks-that-exist) describes. The schedules then run each source at 03:00 and 12:00 UTC.

## Ask 1 question and run the quick check

This step proves that a question gets a cited answer from the indexed pages. Ask a question that an indexed page answers:

```bash
curl -sS -X POST -H 'Content-Type: application/json' \
  -d '{"text":"<a question your indexed pages answer>"}' \
  "${RAG_BASE_URL}query"
```

In mode `none`:

- It worked when the reply has `"refused":false`, at least 1 entry in `citations`, and an `index` with `"partial":false`. With `"partial":true`, see [When a deploy step fails](when-a-step-fails.md#after-the-deploy).
- A reply with `"refused":true` and no citations means that the index does not hold an answer. Try a question copied from an indexed page.
- Then run the quick check with the question that worked. It also checks that a question outside the pages is refused and that a request with empty text is rejected.

  ```bash
  RAG_BASE_URL="$RAG_BASE_URL" RAG_QUICK_CHECK_GROUNDED_Q="<the question that worked>" pnpm run quick-check
  ```

  It worked when it exits 0. It prints how many questions of the Daily question cap it used; report its summary.

In mode `none` you can also run the Bruno collection against production, as [Call the API by hand](../call-the-api-by-hand.md#against-production) describes. It is optional.

In mode `secret-header`, the `curl` call sends no secret. It worked when it returns HTTP 403 with `"kind":"request/forbidden"`. Then a User asks the same question in Backstage, and it worked when Backstage shows an answer with at least 1 citation.

## Check the alarms and the alert email

This step lists every alarm and its state, so that you know the service starts clean.

```bash
aws cloudwatch describe-alarms --region eu-west-1 --alarm-name-prefix Rag \
  --query 'MetricAlarms[].[AlarmName,StateValue]' --output text
```

It worked when the alert email is confirmed (the first step on this page) and no alarm is in `ALARM` except the one case below.

- The freshness alarm of a source (`IndexSourceSourceFreshnessAlarmgitlab`, `IndexSourceSourceFreshnessAlarmconfluence`) stays in `ALARM` until the first completed sync of that source. If it stays in `ALARM` more than 4 hours after the first sync ended, follow [When a deploy step fails](when-a-step-fails.md#after-the-deploy).
- For any other alarm in `ALARM`, read its row in the [alarm runbook](../RUNBOOK.md), then stop and report.

## Send 1 thumbs-down report

A thumbs-down report sends 1 email to the alert address, and this step proves that path. In Backstage, a User clicks thumbs-down, can pick a category or write a comment, and clicks "Send report". The thumbs-down alone sends nothing.

It worked when 1 email arrives at `opsAlertEmail` within about 1 minute. [Feedback emails](../RUNBOOK.md#feedback-emails) in the runbook describes its subject and body. If no email arrives within 10 minutes, see [When a deploy step fails](when-a-step-fails.md#after-the-deploy).

## Find the Backstage page for the Owner's demo

The Owner presents the service live, so the Owner needs a Backstage page that shows the chat widget. Do this step after a User got a cited answer in Backstage.

1. Ask the Backstage owner, from Owner answer 10, for the URL of the page that shows the chat widget.
2. Ask 1 question on that page that an indexed page answers.
3. Report to the Owner the page URL, who can open it (sign-in or network), and the question you asked.

It worked when the page shows an answer with at least 1 citation link, and the Owner confirms that they can open the page from the laptop they present from. Each question in the demo spends 1 question of the Daily question cap. If the Owner plans a rehearsal and a talk on the same UTC day, tell the Owner the cap value.

## Run the release checks and the access checklist

The checks so far prove that the service works. The [release checks](../release-checks.md) prove the security and protection details, such as the TLS policy, the query role and the feedback stream, and they end with the list of points the Owner must see proven before Users get access. Run every release check, record each command and its full output, then go through the list "Before access opens" with the Owner.

## Build the company evaluation set

The Evaluation set is a list of questions from the company pages, each with a known good answer that the Owner approved. It measures answer quality, and its scores block nothing. Build it after the first sync has indexed a source, as [Company evaluation set](company-evaluation-set.md) describes. In mode `secret-header` the live run cannot send the secret: do the setup and report that the live run remains open.

## Report to the Owner

Report every command you ran and its full output, the questions of the Daily question cap you used, and every check that did not give its expected result. The Owner then decides when Users get access.

## Related pages

- [Release checks](../release-checks.md): the checks that call the API after a deploy.
- [Company evaluation set](company-evaluation-set.md): the Evaluation set for the company pages.
- [When a deploy step fails](when-a-step-fails.md): the lookup for a step that does not give its result.
- [Deployer guide](../deployer-guide.md): the entry page of Deploy.

All pages: [docs home](../index.md).
