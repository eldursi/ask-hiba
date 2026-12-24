# Release checks

In order to confirm that each deploy works as designed, we run these checks on each deploy, first in the dev account and then in production, following [The order of the checks on each release](#the-order-of-the-checks-on-each-release). In production you run them at the end of [3. Verify and go live](deploy/hand-over.md) and again after a later deploy. Before Users get access we also check each point of "Before access opens". The pipeline checks are in [GitLab CI pipeline](ci-pipeline.md#what-needs-a-real-pipeline-run).

If a check fails, stop and report, unless its text names a step to try first.

## Set the names the checks use

Set `$INGESTION_STACK`, `$RETRIEVAL_STACK` and `$AUDIT_LOG_GROUP` first, as [Before you run a command](operations.md#before-you-run-a-command) shows.
Set `ASK_HIBA_BASE_URL` and `QUERY_FN` with the commands of [Set the names that the checks use](deploy/hand-over.md#set-the-names-that-the-checks-use) in 3. Verify and go live. `QUERY_FN` must hold exactly 1 name, and if it holds none or several, stop and report. Then derive the API host and id:

```bash
API_HOST="${ASK_HIBA_BASE_URL#https://}"; API_HOST="${API_HOST%%/*}"; API_ID="${API_HOST%%.*}"
```

## Query role checks

In order to confirm that the query function answers with only the rights it needs, we run IAM-1 to IAM-3.

### IAM-1: a question answers with a citation


```bash
curl -sS -X POST -H 'Content-Type: application/json' -d '{"text":"<a question your indexed pages answer>"}' "${ASK_HIBA_BASE_URL}query"
```

Expect `"refused":false` and at least 1 entry in `citations`.

If `AccessDenied` is in the query function log, the role misses a model ARN: stop and report with the log line. If the reply is `"refused":true` with no citations, ask a question copied from an indexed page.

### IAM-2: the query role lists only the allowed actions

```bash
ROLE=$(aws lambda get-function-configuration --region eu-west-1 --function-name "$QUERY_FN" --query Role --output text)
aws iam list-role-policies --role-name "${ROLE##*/}"
aws iam get-role-policy --role-name "${ROLE##*/}" --policy-name <NAME>   # for each name
```

Expect the `bedrock:InvokeModel` statements to name `foundation-model` ARNs in exactly 6 Regions: eu-north-1, eu-west-3, eu-south-1, eu-south-2, eu-west-1, eu-central-1, with no `*` Region. Expect no `dynamodb:Scan` and no `dynamodb:Query`. On `FreshnessTable` the role has `BatchGetItem` on `source#<source>`, `GetItem` on `spend-stop` and `UpdateItem` on `count#*`, each with a `dynamodb:LeadingKeys` condition. The role also has `PutItem` on the feedback table and `GetItem` and `PutItem` on the conversation table.

If a `*` Region, a `Scan` action or any `Query` action appears, an old template is live: stop and report.

### IAM-3: the query log has no AccessDenied events

After IAM-1, search the query log for denials. The first command reads the log group name, because the group is not `/aws/lambda/<function name>`:

```bash
QUERY_LOG=$(aws lambda get-function-configuration --region eu-west-1 --function-name "$QUERY_FN" \
  --query LoggingConfig.LogGroup --output text)
aws logs filter-log-events --region eu-west-1 --log-group-name "$QUERY_LOG" \
  --filter-pattern AccessDenied --start-time $(( ($(date +%s) - 3600) * 1000 ))
```

Expect no events.

An `InvokeModel` event on the embedding model is a defect, because the role allows `foundation-model/*` in eu-west-1. Stop and report with the event.

## API checks

In order to confirm that the API keeps its address, its TLS settings and the Backstage route, we run API-1 to API-5.

### API-1: the diff does not replace the REST API

Run this check before the deploy. In dev, run the preview `./scripts/deploy-dev.sh $CTX`, with the `$CTX` of your deploy ([Deploy a change](deploy-dev-from-a-laptop.md#deploy-a-change)); it adds the context values that a plain `cdk diff` leaves out. In production, read the diff in the `deployment:review` job log.

Expect that `RestApi` is not shown as `[-/+]` or "replace". A change to `EndpointConfiguration`, `SecurityPolicy` or `EndpointAccessMode` shows as `[~]`, an update.

A replacement means a new API id and URL. Stop and report, and do not deploy.

### API-2: the API is regional with TLS 1.2 or 1.3

After the deploy, wait about 15 minutes, then:

```bash
aws apigateway get-rest-api --region eu-west-1 --rest-api-id "$API_ID" \
  --query '{types:endpointConfiguration.types,policy:securityPolicy,mode:endpointAccessMode,status:apiStatus}'
```

Expect `types` to be `["REGIONAL"]`, `policy` to be `SecurityPolicy_TLS13_1_2_2021_06`, `mode` to be `BASIC` and `status` to be `AVAILABLE`.

If `status` is `UPDATING` after 30 minutes, or the update is refused, see [When a deploy step fails](deploy/when-a-step-fails.md#during-a-deploy).

### API-3: the API URL stays the same

Read `ASK_HIBA_BASE_URL` again and compare it with the value from before the deploy. Expect the same `API_ID` in the host, so the URL is unchanged.

If the URL changed, set the new URL as `askHiba.apiBaseUrl` in the Backstage `app-config.yaml`, as the Backstage plugin guide describes, and report both values.

### API-4: TLS 1.1 is refused

```bash
curl -sS -o /dev/null --tlsv1.1 --tls-max 1.1 "${ASK_HIBA_BASE_URL}query"
curl -sS -o /dev/null -w '%{http_code}\n' --tlsv1.2 -X POST -H 'Content-Type: application/json' -d '{"text":" "}' "${ASK_HIBA_BASE_URL}query"
```

Expect these results:

1. The first command fails at the handshake, with a `curl` TLS error and no HTTP status.
2. The second prints `400`, because the text is empty, so no unit of the Daily question cap is used.

If the first command gets an answer, the old policy is still live: repeat API-2. If the second command fails, stop and report with the `curl -v` output.

??? note "Fallback check with OpenSSL (when `curl` lacks TLS 1.1)"

    A `curl` build without TLS 1.1 also fails the first command. Then verify with OpenSSL:

    ```bash
    openssl s_client -tls1_1 -cipher 'DEFAULT@SECLEVEL=0' -servername "${API_HOST}" -connect "${API_HOST}:443" </dev/null
    ```

    Expect "no peer certificate available" and "SSL handshake has read 7 bytes" (the server's refusal). OpenSSL 3 and 4 require `-cipher 'DEFAULT@SECLEVEL=0'`; without it they print "no protocols available" locally without contacting the server.

### API-5: Backstage still gets an answer

A User asks one question in Backstage.

Expect an answer with at least 1 citation, and no header-name error in the Backstage backend log.

## Feedback checks

In order to confirm that the feedback table survives the deploy and that a thumbs-down reaches the alert inbox, we run FB-1 to FB-5.

### FB-1: the diff keeps the feedback table and its stream

Run this check before the deploy, with the diff as in API-1 (in dev, the preview `./scripts/deploy-dev.sh $CTX`). Find `FeedbackTable`, which is in `AskHibaRetrievalStack`.

Expect that `FeedbackTable` is not `[-/+]` and has a `StreamSpecification`.

A replacement would delete feedback items. Stop and report, and do not deploy.

### FB-2: the ops topic has a confirmed email subscription

The ops topic is the `OpsAlerts` SNS topic that emails the alert address.

```bash
TOPIC=$(aws sns list-topics --region eu-west-1 --query "Topics[?contains(TopicArn,':$INGESTION_STACK-OpsAlerts')].TopicArn | [0]" --output text)
aws sns list-subscriptions-by-topic --region eu-west-1 --topic-arn "$TOPIC" \
  --query 'Subscriptions[].[Protocol,Endpoint,SubscriptionArn]' --output text
```

Expect 1 `email` subscription with an ARN, not `PendingConfirmation`.

If the state is `PendingConfirmation`, the person who reads that inbox confirms the email, as [3. Verify and go live](deploy/hand-over.md#confirm-the-alert-email) describes. No email arrives until then.

### FB-3: a thumbs-down sends one email

Send a thumbs-down for an answered question, with the `traceId` of that answer:

```bash
TRACE=<traceId from an answered /query>
curl -sS -X POST -H 'Content-Type: application/json' \
  -d "{\"traceId\":\"$TRACE\",\"verdict\":\"down\",\"category\":\"outdated\",\"comment\":\"release check fb-3\"}" "${ASK_HIBA_BASE_URL}feedback"
```

Or run the Bruno collection in `bruno/ask-hiba`: request 9, `Feedback - thumbs down`, sends it with the `traceId` of request 1. In dev use `bru run --env dev`; against production, use the environment that [Call the API by hand](call-the-api-by-hand.md#against-production) describes.

Expect HTTP 200 or another 2xx. One email arrives, in about 1 minute in a dev test, and [Feedback emails](RUNBOOK.md#feedback-emails) describes its subject and body. The valid `category` keys are `not-factually-correct`, `outdated`, `missing-source` and `other`.

If no email arrives after 10 minutes, see "No feedback email arrives" in [When a deploy step fails](deploy/when-a-step-fails.md#no-feedback-email-arrives).

### FB-4: a repeated thumbs-down sends a second email

Send the same `curl` as FB-3 again, with the same `traceId` and `"verdict":"down"`, and wait 10 minutes.

Expect a second email, because the EventBridge Pipe that sends the feedback email has 1 filter (`verdict = down`) and no repeat check.

If no second email arrives, read the state of the Pipe and the dead-letter queue (DLQ) that holds failed deliveries, as FB-5 does, then [Feedback emails](RUNBOOK.md#feedback-emails).

### FB-5: the feedback alarm and queue are clear

```bash
aws cloudwatch describe-alarms --region eu-west-1 --alarm-name-prefix $RETRIEVAL_STACK-FeedbackNotify \
  --query 'MetricAlarms[].[AlarmName,StateValue]' --output text
DLQ_URL=$(aws cloudformation describe-stack-resources --region eu-west-1 --stack-name "$RETRIEVAL_STACK" \
  --query "StackResources[?ResourceType=='AWS::SQS::Queue' && contains(LogicalResourceId,'FeedbackNotifyDlq')].PhysicalResourceId" --output text)
aws sqs get-queue-attributes --region eu-west-1 --queue-url "$DLQ_URL" --attribute-names ApproximateNumberOfMessages
```

The physical id of a queue is its URL, so `DLQ_URL` holds the URL. Expect the alarm to be `OK`, or `INSUFFICIENT_DATA` before the first call, and the queue to have `0` messages.

If the alarm is in `ALARM`, read the `FeedbackNotifyDlqAlarm` row in the [alarm runbook](RUNBOOK.md#feedback-alarm) and in [When a deploy step fails](deploy/when-a-step-fails.md#after-the-deploy).

## Metadata and index checks

In order to confirm that the Knowledge Base indexed every document with its metadata, we run META-1 to META-3.

### META-1: no Knowledge Base document failed

After the next sync, read the alarm, then the statistics of the latest ingestion job of a source. For Confluence, replace `gitlab` with `confluence`. The Knowledge Base name is `ask-hiba-docs` plus, in a dev branch copy, the suffix of `$INGESTION_STACK`.

```bash
aws cloudwatch describe-alarms --region eu-west-1 --alarm-name-prefix $INGESTION_STACK-S3VectorsKbKbIngestionFailureAlarm \
  --query 'MetricAlarms[].StateValue' --output text
KB_ID=$(aws bedrock-agent list-knowledge-bases --region eu-west-1 \
  --query "knowledgeBaseSummaries[?name=='ask-hiba-docs${INGESTION_STACK#AskHibaIngestionStack}'].knowledgeBaseId" --output text)
DS_ID=$(aws bedrock-agent list-data-sources --region eu-west-1 --knowledge-base-id "$KB_ID" \
  --query "dataSourceSummaries[?contains(name,'gitlab')].dataSourceId" --output text)
JOB_ID=$(aws bedrock-agent list-ingestion-jobs --region eu-west-1 --knowledge-base-id "$KB_ID" --data-source-id "$DS_ID" \
  --sort-by attribute=STARTED_AT,order=DESCENDING --max-results 1 --query "ingestionJobSummaries[0].ingestionJobId" --output text)
aws bedrock-agent get-ingestion-job --region eu-west-1 --knowledge-base-id "$KB_ID" --data-source-id "$DS_ID" \
  --ingestion-job-id "$JOB_ID" --query 'ingestionJob.statistics'
```

Expect the alarm to be `OK` and `numberOfDocumentsFailed` to be `0`.

If `KbIngestionFailure` is in `ALARM` or failed documents are above 0, see [When a deploy step fails](deploy/when-a-step-fails.md#after-the-deploy). One cause is that the Knowledge Base refuses the `STRING_LIST` attribute.

### META-2: the vector index has the expected mode

```bash
INDEX_ARN=$(aws cloudformation list-stack-resources --region eu-west-1 --stack-name "$INGESTION_STACK" \
  --query "StackResourceSummaries[?ResourceType=='AWS::S3Vectors::Index'].PhysicalResourceId" --output text)
aws s3vectors get-index --region eu-west-1 --index-arn "$INDEX_ARN" --debug 2>&1 | grep -o '"indexMode":"[A-Z]*"'
```

Expect `"indexMode":"ENHANCED"`. If the index has any other mode, or a changed dimension or metric, stop and report (dimension and metric cannot change in place).

??? note "Why `--debug` is needed and how index mode changes"

    Some AWS CLI versions omit `indexMode` from normal output, so the command reads the raw reply with `--debug`. We checked the CI pin, AWS CLI 2.44.5, which has the `indexMode` field in the Index shape, and the `--debug` read; we did not run either against a live index. If the mode is `CLASSIC`, change it in place with `aws s3vectors update-index-mode --region eu-west-1 --index-arn "$INDEX_ARN" --index-mode ENHANCED`, which needs the right `s3vectors:UpdateIndexMode`. The call can set `ENHANCED` on any index and needs no re-ingestion. It can set `CLASSIC` only in older vector buckets, and the linked pages give the rule ([UpdateIndexMode](https://docs.aws.amazon.com/AmazonS3/latest/API/API_S3VectorBuckets_UpdateIndexMode.html), [Changing a vector index's mode](https://docs.aws.amazon.com/AmazonS3/latest/userguide/s3-vectors-index-mode.html)). On a laptop or in CloudShell, run `aws s3vectors update-index-mode help` first: a CLI too old to have the command answers `invalid choice`, and the CI pipeline pins 2.44.5. Check with `aws --version`.

### META-3: the metadata file holds the identifiers

Pick one GitLab document that declares identifiers. The metadata file sits next to the document as `<file>.md.metadata.json`, so list the prefix first to find a path, then read it:

```bash
CORPUS_BUCKET=$(aws cloudformation describe-stack-resources --region eu-west-1 --stack-name "$INGESTION_STACK" \
  --query "StackResources[?ResourceType=='AWS::S3::Bucket' && contains(LogicalResourceId,'CorpusBucket')].PhysicalResourceId" --output text)
aws s3 ls "s3://$CORPUS_BUCKET/gitlab/" --recursive | grep '.metadata.json' | head
aws s3 cp "s3://$CORPUS_BUCKET/gitlab/<path>.metadata.json" -
```

Expect `identifiers` with a list of `kind#value` strings, at most 10. A document with no identifiers has no `identifiers` key.

If a document that declares identifiers has no `identifiers` key, run a sync again, then stop and report.

## Regression checks

In order to confirm that the deploy did not undo what worked before, we run REG-1 and REG-2.

<a id="reg-1-the-hand-over-checks-still-pass"></a>
### REG-1: the verification checks still pass

After a later deploy, run the checks of [3. Verify and go live](deploy/hand-over.md) that the change can affect. On a first production deploy, those checks have just run, so skip REG-1.

Expect each check to show its expected result. If one fails, follow [When a deploy step fails](deploy/when-a-step-fails.md), and report any result that page does not describe.

### REG-2: the alarm count matches the reviewed diff

Before and after the deploy:

```bash
for STACK in $INGESTION_STACK $RETRIEVAL_STACK; do
  aws cloudwatch describe-alarms --region eu-west-1 --alarm-name-prefix "$STACK-" --query 'length(MetricAlarms)'
done
```

Add the 2 counts. Expect the total after to be the total before, plus each alarm the reviewed diff adds. Every live alarm name starts with `AskHibaIngestionStack-` or `AskHibaRetrievalStack-`. The full alarm list on the [alarms page](RUNBOOK.md) assumes both sources and every optional alarm, and a deploy with fewer sources has fewer.

If the count is lower than the template defines, stop and report the missing names.

## Before access opens

For each point we keep the evidence: the date, the person, the command output and any failed step. Access stays closed while any point lacks evidence. The checks promise no response time and no out-of-hours cover.

Run these checks after the checks above. A point that names another person (such as the Backstage owner) is done with that person. For a point that has no procedure in the repository, record it as outstanding.

| # | Point to check | Checked by |
|---|---|---|
| 1 | A browser origin that is not trusted causes no Question work and no feedback write. | Point 1 below |
| 2 | A logged-out Backstage session is denied, and a logged-in session reaches the Backstage backend. | Point 2 below |
| 3 | Backstage reaches the API. Direct API access also works without credentials. | IAM-1, API-4, API-5 |
| 4 | A grounded answer has usable citations, a question that the documents cannot support gets a refusal, and feedback is recorded. | IAM-1, the quick check of [3. Verify and go live](deploy/hand-over.md#ask-1-question-and-run-the-quick-check), FB-3 |
| 5 | A stale, missing or unreadable last complete sync does not block: answers still return, marked as stale (`index.stale: true`). A failed status read reports an unknown index age. | Point 5 below |
| 6 | A source sync handles a partial failure or an overlap safely. | META-1, the first sync of [3. Verify and go live](deploy/hand-over.md#run-the-first-sync) |
| 7 | Alert delivery works: the deployed `opsAlertEmail` is the real address, the email subscription is not `PendingConfirmation`, and one harmless test alarm arrives. | FB-2, then point 7 below |
| 8 | Audit and log retention are set: every target CloudWatch audit and operations log group has `RetentionInDays=30`. | Point 8 below |
| 9 | Feedback expires: `FeedbackTable` has TTL enabled on the `ttl` attribute. | Point 9 below |
| 10 | Cost tag attribution works: the `user:project$ask-hiba` filter appears on both deployed budgets, monthly and daily, and Billing or Cost Explorer data shows that the spend of the account is attributed to that tag. | Point 10 below |
| 11 | A manual restore and re-index drill has run. | Point 11 below |
| 12 | The Spend stop, the DynamoDB item that blocks every question with HTTP 429, works, and so does the Budget watcher Lambda that sets it when the monthly budget reaches 100 %. | Point 12 below |

### Point 1: an untrusted browser origin

The query function refuses a request that carries a browser `Origin` header it does not trust before it does any question work or feedback write. In production `allowedOrigins` is empty, so every `Origin` is untrusted. The [configuration reference](deploy/configuration-reference.md) shows where the list is set. Send one request to each route with an invented origin:

```bash
curl -sS -w '\n%{http_code}\n' -X POST -H 'Origin: https://untrusted.example' -H 'Content-Type: application/json' \
  -d '{"text":"release check origin"}' "${ASK_HIBA_BASE_URL}query"
curl -sS -w '\n%{http_code}\n' -X POST -H 'Origin: https://untrusted.example' -H 'Content-Type: application/json' \
  -d '{"traceId":"release-check-origin","verdict":"down"}' "${ASK_HIBA_BASE_URL}feedback"
```

Expect `403` and `"kind":"request/disallowed-origin"` from both. Neither request uses a question of the Daily question cap.

### Point 2: a logged-out Backstage session

The Backstage owner, or a person with a Backstage sign-in, does this point, because it needs the company Backstage address.

1. In a private browser window, with no Backstage sign-in, open the company Backstage address. Expect the Backstage sign-in page, not the chat.
2. Send a question to the backend plugin with no sign-in. The plugin serves its routes under `/api/ask-hiba`:

   ```bash
   curl -sS -o /dev/null -w '%{http_code}\n' -X POST -H 'Content-Type: application/json' \
     -d '{"text":"release check sign-in"}' "https://<company Backstage address>/api/ask-hiba/query"
   ```

   Expect `401` or `403`, which the plugin guide lists as "Access refused" with no user sign-in.
3. Signed in, ask one question in the chat. Expect an answer or a Refusal, which shows that the session reached the backend plugin. The step "Give the API URL to the Backstage owner" in [3. Verify and go live](deploy/hand-over.md#give-the-api-url-to-the-backstage-owner) already ran this, and its result counts.

### Point 5: a stale or unreadable last complete sync

Read the `index` object in the IAM-1 reply and confirm it holds `updatedAt`, `stale: false`, and `partial`. Forcing a stale or unreadable index in production has no procedure in this repository; record that check as outstanding.

### Point 7: a test alarm arrives

This check requires `cloudwatch:DescribeAlarms` and `cloudwatch:SetAlarmState`.

Every alarm publishes to `OpsAlerts` when it enters `ALARM` and again when it returns to `OK`. After FB-2 shows a confirmed subscription, set the refusal alarm to `ALARM` by hand. It reports a Refusal count, and setting its state stops nothing.

```bash
REFUSALS_ALARM=$(aws cloudwatch describe-alarms --region eu-west-1 \
  --alarm-name-prefix $RETRIEVAL_STACK-ObservabilityRefusalsAlarm --query 'MetricAlarms[0].AlarmName' --output text)
aws cloudwatch set-alarm-state --region eu-west-1 --alarm-name "$REFUSALS_ALARM" \
  --state-value ALARM --state-reason "release check: test alarm"
```

Expect 1 email for the alarm at `opsAlertEmail` within a few minutes. At its next evaluation the alarm returns to its real state, and a second email reports `OK`.

### Point 8: log retention

The command lists the log groups that start with a stack name or `/ask-hiba/` (the audit log and, when invocation logging is on, the Bedrock invocation log):

```bash
for PREFIX in $INGESTION_STACK $RETRIEVAL_STACK /ask-hiba/; do
  aws logs describe-log-groups --region eu-west-1 --log-group-name-prefix "$PREFIX" \
    --query 'logGroups[].[logGroupName,retentionInDays]' --output text
done
```

Expect `30` on every row. A row with `None` has no retention: stop and report it.

### Point 9: feedback expiry

This check requires `cloudformation:DescribeStackResources`, `dynamodb:DescribeTimeToLive` and `dynamodb:GetItem` on `FeedbackTable`. The query function writes each feedback item with a `ttl` 30 days after the write.

```bash
FEEDBACK_TABLE=$(aws cloudformation describe-stack-resources --region eu-west-1 --stack-name "$RETRIEVAL_STACK" \
  --query "StackResources[?ResourceType=='AWS::DynamoDB::Table' && contains(LogicalResourceId,'FeedbackTable')].PhysicalResourceId" --output text)
aws dynamodb describe-time-to-live --region eu-west-1 --table-name "$FEEDBACK_TABLE"
aws dynamodb get-item --region eu-west-1 --table-name "$FEEDBACK_TABLE" \
  --key "{\"pk\":{\"S\":\"$TRACE\"}}" --query 'Item.ttl.N' --output text
```

Expect `"TimeToLiveStatus": "ENABLED"` with `"AttributeName": "ttl"`, and a Unix timestamp about 30 days after FB-3 ran. Testing live deletion of an expired record has no procedure in this repository; record that part as outstanding.

### Point 10: cost tag attribution

First run the cost tag check of [3. Verify and go live](deploy/hand-over.md#activate-the-cost-tag). It must print `Active`. Then read the filters of the budgets:

```bash
aws budgets describe-budgets --account-id <ACCOUNT_ID> --query 'Budgets[].[BudgetName,CostFilters.TagKeyValue]'
```

Expect 2 budgets of HIBA, the monthly and the daily one, each with `user:project$ask-hiba`. Then, 24 hours or more after the activation, read the spend by tag for the days since the deploy:

```bash
aws ce get-cost-and-usage --region us-east-1 --time-period Start=<YYYY-MM-DD>,End=<YYYY-MM-DD> \
  --granularity DAILY --metrics UnblendedCost --group-by Type=TAG,Key=project
```

Expect a group `project$ask-hiba` with an amount above 0. Until this point passes, the Spend stop does not work through the budget, so a person with DynamoDB write rights engages it by hand on the Owner's decision, as [Spend stop](operations.md#spend-stop) describes.

### Point 11: a restore and re-index drill

This repository has no procedure for a live restore and re-index drill; `RETAIN` is not a backup. [Recover](operations-change-and-recover.md#recover) covers the recovery limits of the tables and the Knowledge Base. Record this point as outstanding, so that a person decides who runs the drill and when.

### Point 12: the Budget watcher and the Spend stop

In order to confirm that the Spend stop refuses questions, engage it by hand, ask a question and reset it ([Spend stop](operations.md#spend-stop)). The Spend stop does not cancel work already accepted, retract delivered answers, or stop ingestion.

This check needs `cloudformation:DescribeStackResources`, `dynamodb:PutItem`, `dynamodb:GetItem` and `dynamodb:DeleteItem` on `FreshnessTable` (role assignment is open in [Status and risks](system/status-and-risks.md#operations), row 5.6).

1. Look up the `FreshnessTable` name, engage the Spend stop with `engagedBy` set to `release-check`, and read it back, with the commands of [Spend stop](operations.md#spend-stop). Expect `true`.

2. Ask 1 question as in IAM-1. Expect HTTP 429 with `"kind":"cost/spend-stop"`.
3. Reset the Spend stop with the `delete-item` command of [Spend stop](operations.md#spend-stop) and read it back with `get-item`. Expect `get-item` to print `null` (or `None` with text output), and the next question to return HTTP 200.

Triggering the Budget watcher live at 100 % monthly spend has no procedure in production (Point 10 checks that the budget sees tagged spend); record the Budget watcher itself as outstanding.

## The order of the checks on each release

1. Run API-1 and FB-1 in dev. Stop if either shows a replacement.
2. Deploy to dev, as [Update the dev account](deploy-dev-from-a-laptop.md) describes.
3. Wait about 15 minutes for the TLS policy, then run every check above.
4. Record the commands and the full output in the release ticket.
5. Deploy to production through GitLab CI, as [2. Deploy](deploy/deploy.md) describes, and run the checks again. The CI checks run in the pipeline itself.

??? example "The order of the checks"

    ```mermaid
    flowchart LR
      A[1. Preview in dev with deploy-dev.sh] --> B[2. Deploy to dev]
      A -.->|"a replacement"| S[Stop and report]
      B --> W[Wait about 15 minutes]
      W --> C[3. Run the checks]
      C --> D[4. Record the output]
      D --> E[5. Production through CI]
    ```
