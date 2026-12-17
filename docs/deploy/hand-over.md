# 3. Hand over to the Owner

This page takes you from 2 created stacks to a service that the Owner can open to Users. You start it after [2. Deploy](deploy.md), when both stacks show `CREATE_COMPLETE`. Other people do steps 1 to 4, as each step names, and you run the checks after them. When a step gives a result this page does not describe, stop and report, as the [deployer guide](../deployer-guide.md) says.

Each `/query` call that passes the cost guard spends 1 question of the Daily question cap, also when it ends in a refusal. Therefore keep the questions you ask in these checks few, and report how many you used.

The steps are:

1. Confirm the alert email.
2. Put the tokens into their secrets.
3. Activate the cost tag.
4. Create the Owner's AWS role.
5. Check the rights of your own identity.
6. Set the names that the checks use.
7. Give the API URL to the Backstage owner.
8. Check that the model profile has the cost tag.
9. Run the first sync.
10. Turn on the sync schedules.
11. Ask 1 question and run the quick check.
12. Check the alarms and the alert email.
13. Send 1 thumbs-down report.
14. Find the Backstage page for the Owner's demo.
15. Run the release checks and go through the access checklist with the Owner.
16. Build the company evaluation set.
17. Report to the Owner.

The alarm names on this page are the middle part of the real name. CloudFormation adds the stack name before it and a random suffix after it, so a command that looks for an alarm uses a prefix or a part of the name.

## Confirm the alert email

The alarms, the sync failure emails and the thumbs-down reports all go to the email topic `OpsAlerts`, so its subscription must be confirmed first. AWS sends a "Subscription Confirmation" email to `opsAlertEmail`, and the person who reads that inbox, from Owner answer 6, clicks the link in it.

```bash
aws sns list-subscriptions --region eu-west-1 --query "Subscriptions[?Endpoint=='<alert email>'].SubscriptionArn" --output text
```

The command prints an ARN, not `PendingConfirmation`.

## Put the tokens into their secrets

No configured source can sync until its token is in AWS. The deploy creates 2 secrets in `RagIngestionStack` with a random placeholder value, and the person named in Owner answer 4 replaces the value of each configured source with the real token. The secret of an unused source stays a placeholder. CloudFormation generates the secret names, so you find each secret by its logical id.

| Source | Logical id | Value (JSON) |
|---|---|---|
| GitLab | `GitlabToken` | `{"token":"<token>"}` |
| Confluence | `ConfluenceToken` | `{"email":"<service account email>","token":"<token>"}` |

Tokens go only into Secrets Manager. Never put a token in `deployment/production.json`, `cdk.json`, a context value, Git, a CI artifact or shell history.

> Do not pass the token as a command-line argument: `--secret-string '{"token":"glpat-..."}'` writes it
> into shell history and shows it in `ps` while the call runs. Read it with `read -r` while `stty -echo` hides the input, into a
> file that `umask 077` makes private, and pass `file://`.

The token holder runs this block in their own shell, with the secret ids that you give them: find the 2 ids with the 2 `describe-stack-resources` commands in the block, or have the person with AWS admin rights run them. The block works in zsh and in bash. In zsh, `read -p` reads from a coprocess, so the block uses `stty -echo` and `read -r` instead. The block has 1 half for each source. Run only the half for each source you use.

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

Each `put-secret-value` prints a `VersionId`. Until the tokens are in, a GitLab sync fails with HTTP 401, and a Confluence sync fails with `Confluence secret must contain both 'email' and 'token'`. Each failed sync sends 1 email, "RAG sync: import failed". That is expected.

In `secret-header` mode, the API also needs the shared secret in Backstage. The Backstage owner sets it in the step "Give the API URL to the Backstage owner" below. Nobody prints the value.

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

The command prints `Active`. Always run this check. The pre-deploy checks show a `WARN` for an inactive tag before the first deploy and a `FAIL` once the stacks exist. `pnpm run deploy:review` uses the same rule, except that a stack in `ROLLBACK_COMPLETE` does not count as existing. If the CI identity cannot read the tag status, the review prints a `WARN` and continues. That is why you always run the command above.

## Create the Owner's AWS role

The Owner needs 1 AWS role that reads the audit logs, the feedback table and the corpus bucket. Only this role holds `logs:Unmask` ([personal data and retention](../system/data-flow-inventory.md)). The repository does not define the role, so the person with AWS admin rights creates it in IAM, in the account `<ACCOUNT_ID>`, and reports its ARN to the Owner.

1. Take the sign-in from Owner answer 11, for example an IAM Identity Center group. The role trusts only that sign-in.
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

The Owner confirms that they can assume the role and run a query on `/rag/audit-retrieval`, and the person with AWS admin rights confirms that `SyncNoRedrive` is attached to those roles.

## Rights of your own identity

The commands on this page run under your own AWS identity, or under the person with AWS admin rights who runs them for you. The identity needs these rights. The Owner's role and the CI identity have their own tables.

| Right | Used by |
|---|---|
| `cloudformation:DescribeStacks`, `cloudformation:DescribeStackResources`, `cloudformation:ListStackResources` | Finding the secrets, the query function, the log groups, the state machines and the API URL |
| `secretsmanager:PutSecretValue` | The token holder, who puts the tokens into their secrets |
| `states:ListStateMachines`, `states:StartExecution`, `states:DescribeExecution` | The first sync |
| `logs:FilterLogEvents` | The importer log, on the importer log groups |
| `lambda:GetFunctionConfiguration` | Reading `MODEL_ARN` of the query function |
| `bedrock:ListTagsForResource` | The cost tag check of the model profile |
| `sns:ListSubscriptions` | The alert email check |
| `cloudwatch:DescribeAlarms` | The alarm check |
| `ce:ListCostAllocationTags`, and `ce:UpdateCostAllocationTagsStatus` in the management account | The cost tag |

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

## Give the API URL to the Backstage owner

Users reach HIBA only through the 2 HIBA plugins in Backstage, and the later steps that ask a question in Backstage need them. The Backstage owner, from Owner answer 10, installs them; the install guide is the Backstage plugin guide in the repository, `frontend/packages/backstage-plugin-rag/README.md`.

1. Send the API URL to the Backstage owner, without the last `/`. Print it with:

   ```bash
   echo "${RAG_BASE_URL%/}"
   ```

2. The Backstage owner installs both plugins and sets `rag.apiBaseUrl` to that URL, as sections 1 to 3 of the Backstage plugin guide describe. In mode `secret-header`, the Backstage owner also follows its section "The API's secret-header mode", which gives Backstage the shared secret.
3. The Backstage owner runs section 4, "Quick check", of that guide.

The Backstage owner reports the result that section 4 describes: an answer with at least 1 citation, or, before the first sync has indexed the page it asks about, the refusal "Couldn't find an answer". Both prove that sign-in, the backend plugin and the API answered. A 502 "Backstage could not reach HIBA" or a 403 "Access refused" has its fix in section 5 of the guide.

## Check that the model profile has the cost tag

The budgets see model spend only when the query function calls the tagged copy of the model profile. Therefore its `MODEL_ARN` must be an `application-inference-profile` ARN with the tag `project=rag-system`.

```bash
aws lambda get-function-configuration --region eu-west-1 --function-name "$QUERY_FN" \
  --query "Environment.Variables.MODEL_ARN" --output text
aws bedrock list-tags-for-resource --region eu-west-1 --resource-arn <MODEL_ARN> --query "tags[?key=='project'].value" --output text
```

The first command prints `arn:aws:bedrock:eu-west-1:<ACCOUNT_ID>:application-inference-profile/<id>`, and the second, with that ARN, prints `rag-system`.

If `modelArn` in `deployment/production.json` is the company's own application inference profile, CDK uses it unchanged and adds no tag, so the first command prints that ARN. If the second command then prints nothing, stop and report: without the tag the budgets miss the model spend.

## Run the first sync

The sync copies the configured pages into the search index, and the first sync is the only check that proves the paths, keys, URLs and tokens are right. It runs as 2 state machines: ImportSource, with 1 run per source, and IndexSource. You start ImportSource once per source, after the tokens are in. A first import at company size takes hours, plus the indexing, and no throughput figure is measured yet.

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

1. Start the GitLab sync and read its result. The state machines are named `RagIngestionStack-import-source` and `RagIngestionStack-index-source`.

   ```bash
   RUN="manual-$(date -u +%Y%m%dT%H%M%SZ)"
   IMPORT_SM=$(aws stepfunctions list-state-machines --region eu-west-1 \
     --query "stateMachines[?name=='RagIngestionStack-import-source'].stateMachineArn" --output text)
   INDEX_SM=$(aws stepfunctions list-state-machines --region eu-west-1 \
     --query "stateMachines[?name=='RagIngestionStack-index-source'].stateMachineArn" --output text)
   aws stepfunctions start-execution --region eu-west-1 --state-machine-arn "$IMPORT_SM" \
     --name "$RUN" --input '{"source":"gitlab"}'
   # Later: the ImportSource run first, then the IndexSource run named gitlab-$RUN.
   aws stepfunctions describe-execution --region eu-west-1 --query "[status,output]" --output text \
     --execution-arn "${IMPORT_SM/:stateMachine:/:execution:}:$RUN"
   aws stepfunctions describe-execution --region eu-west-1 --query "[status,output]" --output text \
     --execution-arn "${INDEX_SM/:stateMachine:/:execution:}:gitlab-$RUN"
   ```

   - The IndexSource command prints `SUCCEEDED` and its output holds `"finalised":{"status":"indexed"`. That status means the run wrote the last complete sync of the source.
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

The schedules stay off until a manual sync with the real tokens has completed. When every configured source has synced, set `"syncSchedulesEnabled": true` in `deployment/production.json` and deploy again, as "Deploy a new version to stacks that exist" in [2. Deploy](deploy.md#deploy-a-new-version-to-stacks-that-exist) describes.

This deploy needs 3 things that can take time: the cost tag must be Active, which can take up to 24 hours after the first deploy (step 3); the Owner gives a new written yes on the new diff; and, with short-lived CI credentials, fresh credentials are set. You can do the next steps first and come back to this one. The schedules then start the sync of each source at the hours that the [architecture reference](../system/sync-design.md#step-1-the-schedule-starts-1-import-per-source) gives.

## Ask 1 question and run the quick check

This step proves that a question gets a cited answer from the indexed pages. Ask a question that an indexed page answers:

```bash
curl -sS -X POST -H 'Content-Type: application/json' \
  -d '{"text":"<a question your indexed pages answer>"}' \
  "${RAG_BASE_URL}query"
```

In mode `none`:

- The reply has `"refused":false`, at least 1 entry in `citations`, and an `index` with `"partial":false`. With `"partial":true`, see [When a deploy step fails](when-a-step-fails.md#after-the-deploy).
- A reply with `"refused":true` and no citations means that the index does not hold an answer. Try a question copied from an indexed page.
- Then run the quick check with the question that worked. It also checks that a question outside the pages is refused and that a request with empty text is rejected.

  ```bash
  RAG_BASE_URL="$RAG_BASE_URL" RAG_QUICK_CHECK_GROUNDED_Q="<the question that worked>" pnpm run quick-check
  ```

  The check exits 0. It prints how many questions of the Daily question cap it used; report its summary.

In mode `none` you can also run the Bruno collection against production, as [Call the API by hand](../call-the-api-by-hand.md#against-production) describes. It is optional.

In mode `secret-header`, the `curl` call sends no secret. It returns HTTP 403 with `"kind":"request/forbidden"`. Then a User asks the same question in Backstage, and Backstage shows an answer with at least 1 citation.

## Check the alarms and the alert email

This step lists every alarm and its state, so that you know the service starts clean.

```bash
aws cloudwatch describe-alarms --region eu-west-1 --alarm-name-prefix Rag \
  --query 'MetricAlarms[].[AlarmName,StateValue]' --output text
```

The alert email is confirmed (the first step on this page), and no alarm is in `ALARM` except the one case below.

- The freshness alarm of a source (`IndexSourceSourceFreshnessAlarmgitlab`, `IndexSourceSourceFreshnessAlarmconfluence`) stays in `ALARM` until the first completed sync of that source. If it stays in `ALARM` more than 4 hours after the first sync ended, follow [When a deploy step fails](when-a-step-fails.md#after-the-deploy).
- For any other alarm in `ALARM`, read its row in the [alarm runbook](../RUNBOOK.md), then stop and report.

## Send 1 thumbs-down report

A thumbs-down report sends 1 email to the alert address, and this step proves that path. In Backstage, a User clicks thumbs-down, can pick a category or write a comment, and clicks "Send report". The thumbs-down alone sends nothing.

One email arrives at `opsAlertEmail` within about 1 minute. [Feedback emails](../RUNBOOK.md#feedback-emails) in the runbook describes its subject and body. If no email arrives within 10 minutes, see [When a deploy step fails](when-a-step-fails.md#after-the-deploy).

## Find the Backstage page for the Owner's demo

The Owner presents the service live, so the Owner needs a Backstage page that shows the chat widget. Do this step after a User got a cited answer in Backstage.

1. Ask the Backstage owner, from Owner answer 10, for the URL of the page that shows the chat widget.
2. Ask 1 question on that page that an indexed page answers.
3. Report to the Owner the page URL, who can open it (sign-in or network), and the question you asked.

The page shows an answer with at least 1 citation link, and the Owner confirms that they can open the page from the laptop they present from. Each question in the demo spends 1 question of the Daily question cap. If the Owner plans a rehearsal and a talk on the same UTC day, tell the Owner the cap value.

## Run the release checks and the access checklist

The checks so far prove that the service works. The [release checks](../release-checks.md) prove the security and protection details, such as the TLS policy, the query role and the feedback stream, and they hold the list of points the Owner must see proven before Users get access. Run every release check as the section "Order" of that page says for a first production deploy, record each command and its full output, then go through the list "Before access opens" with the Owner. Some points of that list name another person, and 1 point has no procedure in the repository; report each point you could not prove.

## Build the company evaluation set

The Evaluation set measures answer quality. The Evaluation reports its score and blocks nothing. Build it after the first sync has indexed a source, as [Company evaluation set](company-evaluation-set.md) describes. In mode `secret-header` the live run cannot send the secret: do the setup and report that the live run remains open.

## Report to the Owner

Report every command you ran and its full output, the questions of the Daily question cap you used, and every check that did not give its expected result. The Owner then decides when Users get access.

## What to hand over, and to whom

This list collects what the steps above produce, so that you can check that each person has it. You are done when each item has reached its person.

| Item | From the step | To |
|---|---|---|
| The ARN of the Owner's AWS role, and confirmation that `SyncNoRedrive` is attached | Create the Owner's AWS role | The Owner (the person with AWS admin rights reports it) |
| The API URL, without the last `/` | Give the API URL to the Backstage owner | The Backstage owner, and the Owner |
| The URL of the demo page, who can open it, and the question you asked | Find the Backstage page for the Owner's demo | The Owner |
| The questions of the Daily question cap you used, and the cap value | Every step that asks a question | The Owner |
| The output of every release check, and each point of "Before access opens" with its proof or the reason it is open | Run the release checks and the access checklist | The Owner |
| What you observed for each `[VERIFY]` claim you met | Every phase | The Owner |
| The candidates file and the per-category lines of the first run, or, in mode `secret-header`, the note that the live runs remain open | Build the company evaluation set | The Owner |
| Who holds each source token, and when it expires, as [The GitLab token](../sources-and-tokens.md#the-gitlab-token) describes | Prepare the sources and their tokens, Put the tokens into their secrets | The Owner |
| Every command you ran, with its full output | Every step | The Owner |

## Related pages

- [Release checks](../release-checks.md): the checks that call the API after a deploy.
- [Company evaluation set](company-evaluation-set.md): the Evaluation set for the company pages.
- [When a deploy step fails](when-a-step-fails.md): the lookup for a step that does not give its result.
- [Deployer guide](../deployer-guide.md): the entry page of Deploy.

All pages: [docs home](../index.md).
