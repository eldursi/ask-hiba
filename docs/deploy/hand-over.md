# 3. Hand over to the Owner

In order to turn the 2 created stacks into a service that the Owner can open to Users, you start here once both stacks show `CREATE_COMPLETE` in [2. Deploy](deploy.md). Other people do the first 4 steps (confirming the alert email, putting in the tokens, activating the cost tag and creating the Owner's AWS role), as each step names, and you run the checks after them. When a step gives a result that is not described here, stop and report, as the [deployer guide](../deployer-guide.md) says.

Each question that the API accepts, that is when the daily question limit and the Spend stop have not been reached, counts against the Daily question cap, also when it ends in a Refusal. Therefore keep the questions you ask in these checks few, and report how many you used.

The alarm names below are the middle part of the real name. CloudFormation adds the stack name before it and a random suffix after it, so a command that looks for an alarm uses a prefix or a part of the name.

## Steps other people do first

Each step names the person who does it.

### Confirm the alert email

The alarms, the sync failure emails and the thumbs-down reports all go to the ops topic, the SNS topic `OpsAlerts` that emails the address in `opsAlertEmail`, so its subscription must be confirmed first. AWS sends a "Subscription Confirmation" email to that address, and the person who reads that inbox, from answer 6 in [1. Prepare](prepare.md), clicks the link in it.

```bash
aws sns list-subscriptions --region eu-west-1 --query "Subscriptions[?Endpoint=='<alert email>'].SubscriptionArn" --output text
```

The command prints an ARN, not `PendingConfirmation`.

### Put the tokens into their secrets

No configured source can sync until its token is in AWS. The deploy creates 2 secrets in `RagIngestionStack` with a random placeholder value, and the person named in answer 4 in Prepare replaces the value of each configured source with the real token. The secret of an unused source stays a placeholder. CloudFormation generates the secret names, so you find each secret by its logical id.

| Source | Logical id | Value (JSON) |
|---|---|---|
| GitLab | `GitlabToken` | `{"token":"<token>"}` |
| Confluence | `ConfluenceToken` | `{"email":"<service account email>","token":"<token>"}` |

Tokens go only into Secrets Manager. Never put a token in `deployment/production.json`, `cdk.json`, a context value, Git, a CI artifact or shell history.

> Do not pass the token as a command-line argument: `--secret-string '{"token":"glpat-..."}'` writes it
> into shell history and shows it in `ps` while the call runs. Read it with `read -r` while `stty -echo` hides the input, into a
> file that `umask 077` makes private, and pass `file://`.

The token holder runs this block in their own shell, with the secret ids that you give them: find the 2 ids with the 2 `describe-stack-resources` commands in the block, or have the person with AWS admin rights run them. The block works in zsh and in bash. In zsh, `read -p` reads from a coprocess, so the block uses `stty -echo` and `read -r` instead. The block has one part for each source. Run only the parts for the sources you use.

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

Each `put-secret-value` prints a `VersionId`. Until the tokens are in, a GitLab sync fails with HTTP 401, and a Confluence sync fails with `Confluence secret must contain both 'email' and 'token'`. Each failed sync sends an email, "RAG sync: import failed", which is expected at this point.

In `secret-header` mode, the API also needs the shared secret in Backstage. The Backstage owner sets it in the step "Give the API URL to the Backstage owner" below. Nobody prints the value.

### Activate the cost tag

The budgets count only spend that carries the tag `project`, so without this step the budget sees 0 USD and the monthly Spend stop never starts. A person who can sign in to the management account, from answer 7 in Prepare, does this step there. In a standalone account, the person with AWS admin rights does it. Do it before Users get access.

Once the stacks exist, the review job refuses to write the review artifact that the deploy job requires, while the tag is inactive. Therefore any later deploy, such as the one that turns on the sync schedules, needs this step first.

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

The command prints `Active`. The pre-deploy checks show a `WARN` for an inactive tag before the first deploy and a `FAIL` once the stacks exist. `pnpm run deploy:review` uses the same rule, except that a stack in `ROLLBACK_COMPLETE` does not count as existing. If the CI identity cannot read the tag status, the review prints a `WARN` and continues. That is why you always run the command above.

### Create the Owner's AWS role

The Owner needs an AWS role that reads the audit logs, the feedback table and the corpus bucket. Only this role holds `logs:Unmask` ([personal data and retention](../system/data-flow-inventory.md)). The repository does not define the role, so the person with AWS admin rights creates it in IAM, in the account `<ACCOUNT_ID>`, and reports its ARN to the Owner.

1. Take the sign-in from answer 11 in Prepare, for example an IAM Identity Center group. The role trusts only that sign-in.
2. Give the role the rights in the table below. They cover the read-only commands of the [alarm runbook](../RUNBOOK.md) and the [operations procedures](../operations.md) and nothing else. The repository holds no policy for this role, and we have not checked each action against the IAM reference, so check each action there and report what you find.

   | Right | Resource | Why |
   |---|---|---|
   | `logs:StartQuery`, `logs:FilterLogEvents`, `logs:GetLogEvents` | The log group `/rag/audit-retrieval` | Audit records, the weekly report and the Non-answer check review |
   | `logs:GetQueryResults` | `*` (this action takes no log group) | Reading the result of a query |
   | `logs:DescribeLogGroups`, `logs:DescribeQueryDefinitions` | `*` (these actions take no log group) | The Logs Insights console and the saved query of the weekly report |
   | `logs:StartQuery`, `logs:FilterLogEvents`, `logs:GetLogEvents`, `logs:Unmask` | The log group `/rag/bedrock-invocations`, only when `invocationLogging` is `on` | Reading the invocation logs without the mask. `logs:Unmask` works only together with the read rights on the same log group |
   | `dynamodb:GetItem`, `dynamodb:Scan`, `dynamodb:DescribeTable` | `FeedbackTable` | Reading the thumbs-down reports, also the missed ones that the alarm runbook finds by `verdict` and `timestamp` |
   | `dynamodb:GetItem` | `SystemStateTable` | Reading the Spend stop and the source locks |
   | `s3:ListBucket`, `s3:GetObject` | The corpus bucket | Reading what the sync stored and the state files |
   | `cloudformation:DescribeStackResources`, `cloudformation:DescribeStacks` | `RagIngestionStack`, `RagRetrievalStack` | Finding the names of the buckets, tables and step functions |
   | `states:ListStateMachines`, `states:ListExecutions`, `states:ListMapRuns` | The 2 sync step functions, their executions and their Map runs | Checking whether a sync is running |
   | `bedrock:GetIngestionJob`, `bedrock:ListDataSources` | The Knowledge Base | Reading the failure reasons of an ingestion job |
   | `scheduler:ListSchedules`, `scheduler:GetSchedule` | The sync schedules | Reading the state of a schedule |

   The operations procedures also hold actions that change the system: start a sync, set the Spend stop, delete objects, stop the feedback emails and disable a schedule. This role does not hold them. The repository names no role that runs these actions, so ask the Owner which role runs them and report the answer.

3. Attach the managed policy `SyncNoRedrive` to this role, and to every other role that the Owner or the Deployer uses. The stack creates the policy, and it denies `states:RedriveExecution` on both sync step functions. A redrive resets the step function timeout. The lock on a source expires after a fixed time and relies on that timeout. Step Functions has no resource policy, so the deny goes on each role. Find the policy with:

   ```bash
   aws cloudformation describe-stack-resources --region eu-west-1 --stack-name RagIngestionStack \
     --query "StackResources[?contains(LogicalResourceId,'SyncNoRedrive')].PhysicalResourceId" --output text
   ```

The Owner confirms that they can assume the role and run a query on `/rag/audit-retrieval`, and the person with AWS admin rights confirms that `SyncNoRedrive` is attached to those roles.

## Set up the deployed system

In order to turn the created stacks into a working service, you set the names, give the API URL to the Backstage owner, check the model profile and run the first sync.

### Rights of your own identity

In order to run the commands on this page, your own AWS identity, or the identity of the person with AWS admin rights who runs them for you, needs these rights. The Owner's role and the CI identity have their own tables.

| Right | Used by |
|---|---|
| `cloudformation:DescribeStacks`, `cloudformation:DescribeStackResources`, `cloudformation:ListStackResources` | Finding the secrets, the query function, the log groups, the step functions and the API URL |
| `secretsmanager:PutSecretValue` | The token holder, who puts the tokens into their secrets |
| `states:ListStateMachines`, `states:StartExecution`, `states:DescribeExecution` | The first sync |
| `logs:FilterLogEvents` | The importer log, on the importer log groups |
| `lambda:GetFunctionConfiguration` | Reading `MODEL_ARN` of the query function |
| `bedrock:ListTagsForResource` | The cost tag check of the model profile |
| `sns:ListSubscriptions` | The alert email check |
| `cloudwatch:DescribeAlarms` | The alarm check |
| `ce:ListCostAllocationTags`, and `ce:UpdateCostAllocationTagsStatus` in the management account | The cost tag |

### Set the names that the checks use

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

### Give the API URL to the Backstage owner

Users reach HIBA only through the 2 HIBA plugins in Backstage, and the later steps that ask a question in Backstage need them. The Backstage owner, from answer 10 in Prepare, installs them as described in the Backstage plugin guide, `frontend/packages/backstage-plugin-rag/README.md`.

1. Send the API URL to the Backstage owner, without the last `/`. Print it with:

   ```bash
   echo "${RAG_BASE_URL%/}"
   ```

2. The Backstage owner installs both plugins and sets `rag.apiBaseUrl` to that URL, as sections 1 to 3 of the Backstage plugin guide describe. In mode `secret-header`, the Backstage owner also follows its section "The API's secret-header mode", which gives Backstage the shared secret.
3. The Backstage owner runs section 4, "Quick check", of that guide.

The Backstage owner reports the result that section 4 describes: an answer with at least 1 citation, or, before the first sync has indexed the page it asks about, the refusal "Couldn't find an answer". Either result shows that sign-in, the backend plugin and the API answered. A 502 "Backstage could not reach HIBA" or a 403 "Access refused" has its fix in section 5 of the guide.

### Check that the model profile has the cost tag

The budgets see model spend only when the query function calls the tagged copy of the model profile. Therefore its `MODEL_ARN` must be an `application-inference-profile` ARN with the tag `project=rag-system`.

```bash
aws lambda get-function-configuration --region eu-west-1 --function-name "$QUERY_FN" \
  --query "Environment.Variables.MODEL_ARN" --output text
aws bedrock list-tags-for-resource --region eu-west-1 --resource-arn <MODEL_ARN> --query "tags[?key=='project'].value" --output text
```

The first command prints `arn:aws:bedrock:eu-west-1:<ACCOUNT_ID>:application-inference-profile/<id>`, and the second, with that ARN, prints `rag-system`.

If `modelArn` in `deployment/production.json` is the company's own application inference profile, CDK uses it unchanged and adds no tag, so the first command prints that ARN. If the second command then prints nothing, stop and report: without the tag the budgets miss the model spend.

### Run the first sync

The sync copies the configured pages into the search index, and the first sync is the only check that shows whether the paths, keys, URLs and tokens are right. It runs as 2 step functions: ImportSource, with 1 run per source, and IndexSource. You start ImportSource once per source, after the tokens are in. A first import of the whole configured corpus takes hours, plus the indexing. We have not measured the import throughput.

ImportSource locks the source and copies its pages into the Corpus bucket, then its index request starts IndexSource, which runs the Bedrock Knowledge Base ingestion job that builds the index. To see each step of a sync, read [Importing and indexing](../system/importing-and-indexing.md#how-the-sync-keeps-the-index-up-to-date).

??? example "The first sync, step by step"

    ```mermaid
    sequenceDiagram
      participant DP as Deployer
      participant EX as ImportSource
      participant Q as SQS queue
      participant CO as Consumer Lambda
      participant IS as IndexSource
      participant KB as Knowledge Base
      DP->>EX: start-execution, input {"source": "gitlab"}
      EX->>EX: lock the source, a Map run for each project or space, delete removed documents
      EX->>Q: SendIndexRequest, 1 message
      Q->>CO: 1 message
      CO->>IS: start, name gitlab-RUN
      IS->>KB: StartIngestionJob, poll every 60 s
      KB-->>IS: COMPLETE
      IS->>IS: FinaliseResult writes the last complete sync
    ```

Any failure that a step function handles ends in an email to the ops topic: "RAG sync: import failed" or "RAG sync: index failed". A step function timeout or a manual stop sends no such email. Instead, these alarms notify the ops topic: `ImportSourceTimedOutExecutionsAlarm`, `ImportSourceAbortedExecutionsAlarm`, `IndexSourceTimedOutExecutionsAlarm` and `IndexSourceAbortedExecutionsAlarm`.

1. Start the GitLab sync and read its result. The step functions are named `RagIngestionStack-import-source` and `RagIngestionStack-index-source`.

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
4. Once CloudWatch evaluates the 2-hour period containing the completed sync's `LastCompleteSyncUpdated` metric, the freshness alarm of each source leaves `ALARM` (a single completed sync is enough to clear the 11-of-11 alarm; it does not take the full ~22-hour silence window, though exact wall-clock clear latency is unmeasured). The alarms are `IndexSourceSourceFreshnessAlarmgitlab` and `IndexSourceSourceFreshnessAlarmconfluence`. To read how the freshness alarm works and what to check when it stays in `ALARM`, see [A source has no recent complete sync](../RUNBOOK.md#a-source-has-no-recent-complete-sync).

### Turn on the sync schedules

The schedules stay off until a manual sync with the real tokens has completed. When every configured source has synced, set `"syncSchedulesEnabled": true` in `deployment/production.json` and deploy again, as "Deploy a new version to stacks that exist" in [2. Deploy](deploy.md#deploy-a-new-version-to-stacks-that-exist) describes.

This deploy needs 3 things that can take time:

- The cost tag must be Active, which can take up to 24 hours after the first deploy, as the step "Activate the cost tag" says.
- The Owner must approve the reviewed change in writing, on the new diff.
- The CI credentials must be fresh, when they are short-lived. The person that answer 9 in Prepare names sets them, as [2. Deploy](deploy.md#the-aws-identity) describes.

You can do the next steps first and come back to this one. The schedules then start the sync of each source at 2 fixed times a day. To see the times, read the [Importing and indexing page](../system/importing-and-indexing.md#how-a-sync-starts).

## Checks you run

In order to confirm that the deployed system works, you run the checks below and record each command and its output.

### Ask 1 question and run the quick check

To check that a question gets a cited answer from the indexed pages, ask a question that an indexed page answers:

```bash
curl -sS -X POST -H 'Content-Type: application/json' \
  -d '{"text":"<a question your indexed pages answer>"}' \
  "${RAG_BASE_URL}query"
```

If the API runs in mode `none`:

- The reply has `"refused":false`, at least 1 entry in `citations`, and an `index` with `"partial":false`. With `"partial":true`, see [When a deploy step fails](when-a-step-fails.md#after-the-deploy).
- A reply with `"refused":true` and no citations means that the index does not hold an answer. Try a question copied from an indexed page.
- Then run the quick check with the question that worked. It also checks that a question outside the pages is refused and that a request with empty text is rejected.

  ```bash
  RAG_BASE_URL="$RAG_BASE_URL" RAG_QUICK_CHECK_GROUNDED_Q="<the question that worked>" pnpm run quick-check
  ```

  The check exits 0. It prints how many questions of the Daily question cap it used; report its summary.

In mode `none` you can also run the Bruno collection against production, as [Query the API directly](../call-the-api-by-hand.md#against-production) describes. It is optional.

In mode `secret-header`, the `curl` call sends no secret. It returns HTTP 403 with `"kind":"request/forbidden"`. Then a User asks the same question in Backstage, and Backstage shows an answer with at least 1 citation.

### Check the alarms and the alert email

To know that the service starts clean, list every alarm and its state.

```bash
aws cloudwatch describe-alarms --region eu-west-1 --alarm-name-prefix Rag \
  --query 'MetricAlarms[].[AlarmName,StateValue]' --output text
```

The alert email is confirmed in the step "Confirm the alert email", and no alarm is in `ALARM` except the one case below.

- The freshness alarm of a source (`IndexSourceSourceFreshnessAlarmgitlab`, `IndexSourceSourceFreshnessAlarmconfluence`) stays in `ALARM` until the first completed sync of that source publishes `LastCompleteSyncUpdated` and CloudWatch evaluates that 2-hour period (exact clear latency is unmeasured). If it stays in `ALARM` more than 4 hours after the first sync ended, follow [When a deploy step fails](when-a-step-fails.md#after-the-deploy).
- For any other alarm in `ALARM`, read its row in the [alarm runbook](../RUNBOOK.md), then stop and report.

### Send 1 thumbs-down report

A thumbs-down report sends an email to the alert address, and this step checks that path. In Backstage, a User clicks thumbs-down, can pick a category or write a comment, and clicks "Send report". The thumbs-down alone sends nothing.

One email arrives at `opsAlertEmail` within about 1 minute. [Feedback emails](../RUNBOOK.md#feedback-emails) in the runbook describes its subject and body. If no email arrives within 10 minutes, see [When a deploy step fails](when-a-step-fails.md#after-the-deploy).

### Find the Backstage page for the Owner's demo

The Owner presents the service live, so the Owner needs a Backstage page that shows the chat widget. Do this step after a User got a cited answer in Backstage.

1. Ask the Backstage owner, from answer 10 in Prepare, for the URL of the page that shows the chat widget.
2. Ask a question on that page that an indexed page answers.
3. Report to the Owner the page URL, who can open it (sign-in or network), and the question you asked.

The page shows an answer with at least 1 citation link, and the Owner confirms that they can open the page from the laptop they present from. Each question in the demo spends 1 question of the Daily question cap. If the Owner plans a rehearsal and a talk on the same UTC day, tell the Owner the cap value.

### Run the release checks and the access checklist

The [release checks](../release-checks.md) cover the security and protection details, such as the TLS policy, the query role and the feedback stream, and they hold the list of points the Owner must see checked before Users get access. Run every release check in the order given in [The order of the checks on each release](../release-checks.md#the-order-of-the-checks-on-each-release) for a first production deploy, and record each command and its full output. Then go through the list "Before access opens" with the Owner. Some points of that list name another person, and 1 point has no procedure in the repository. Report each point you could not check.

### Build the company evaluation set

The Evaluation set measures answer quality, and the Evaluation reports its score without blocking anything. Build it after the first sync has indexed a source, as [Company evaluation set](company-evaluation-set.md) describes. In mode `secret-header` the live run cannot send the secret, so do the setup and report the live run as outstanding.

## Report and hand over

In order to let the Owner decide when Users get access, you report what you ran and observed, and then hand each item to its person.

### Report to the Owner

Report every command you ran and its full output, the questions of the Daily question cap you used, and every check that did not give its expected result. Also report what you observed for each claim that this guide asked you to check or report, who holds each source token and when it expires, and the candidates file and the per-category lines of the first evaluation run. The Owner then decides when Users get access.

### What to hand over, and to whom

In order to finish the hand over, give each item in this table to the person named next to it. You are done when every item has reached its person.

| Item | From the step | To |
|---|---|---|
| The ARN of the Owner's AWS role, and confirmation that `SyncNoRedrive` is attached | Create the Owner's AWS role | The Owner (the person with AWS admin rights reports it) |
| The API URL, without the last `/` | Give the API URL to the Backstage owner | The Backstage owner, and the Owner |
| The URL of the demo page, who can open it, and the question you asked | Find the Backstage page for the Owner's demo | The Owner |
| The questions of the Daily question cap you used, and the cap value | Every step that asks a question | The Owner |
| The output of every release check, and each point of "Before access opens" with its evidence or the reason you could not check it | Run the release checks and the access checklist | The Owner |
| What you observed for each claim that this guide asked you to check | Every step | The Owner |
| The candidates file and the per-category lines of the first run, or, in mode `secret-header`, the note that the live runs are outstanding | Build the company evaluation set | The Owner |
| Who holds each source token, and when it expires, as [The GitLab token](../sources-and-tokens.md#the-gitlab-token) describes | Prepare the sources and their tokens, Put the tokens into their secrets | The Owner |
| Every command you ran, with its full output | Every step | The Owner |
