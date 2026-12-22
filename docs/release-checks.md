# Release checks

In order to confirm that each deploy works as designed, we run these checks on each deploy, first in the dev account and then in production, following [The order of the checks on each release](#the-order-of-the-checks-on-each-release). In production you run the checks at the end of [3. Verify and go live](deploy/hand-over.md), and you run them again after a later deploy.

Before Users get access we also check each point of the list "Before access opens". A successful CloudFormation deploy is not a decision to release: the Owner opens access only when every point of "Before access opens" has its evidence. HIBA then opens to all employees at once, and the Evaluation reports quality without blocking a release.

## What the checks cover

The checks cover query role IAM, the API endpoint, feedback emails, the metadata file and regression. Each check has an id, which is the first part of its heading. The checks that must pass are IAM-1, API-2 to API-4, FB-3 and META-1.

| Area | What it checks |
|---|---|
| Query role IAM | Foundation models in 6 EU Regions; no DynamoDB `Scan` or `Query`; actions on the system state DynamoDB table (`SystemStateTable`) limited by key |
| API endpoint and TLS | `REGIONAL` endpoint, TLS 1.2 or 1.3 only, access mode `BASIC` |
| Feedback emails | A thumbs-down sends one email to `OpsAlerts` |
| Identifiers in the metadata file | The `STRING_LIST` attribute `identifiers` |
| Regression | The verification checks and the alarm list |

You will find the CI checks of the pipeline itself on [GitLab CI pipeline](ci-pipeline.md#what-needs-a-real-pipeline-run).

## Set the names the checks use

In a dev branch copy the stacks and the audit log group carry the suffix of the branch. Set `$INGESTION_STACK`, `$RETRIEVAL_STACK` and `$AUDIT_LOG_GROUP` first, as [One copy per branch](deploy-dev-from-a-laptop.md#one-copy-per-branch) shows. In production and in a copy without a suffix, these lines give the fixed names:

```bash
INGESTION_STACK=${INGESTION_STACK:-RagIngestionStack}
RETRIEVAL_STACK=${RETRIEVAL_STACK:-RagRetrievalStack}
AUDIT_LOG_GROUP=${AUDIT_LOG_GROUP:-/rag/audit-retrieval}
```

Set `RAG_BASE_URL` and `QUERY_FN` with the commands of [Set the names that the checks use](deploy/hand-over.md#set-the-names-that-the-checks-use) in 3. Verify and go live. `QUERY_FN` must hold exactly 1 name, and if it holds none or several, stop and report. Then derive the API host and id:

```bash
API_HOST="${RAG_BASE_URL#https://}"; API_HOST="${API_HOST%%/*}"; API_ID="${API_HOST%%.*}"
```

## Query role checks

In order to confirm that the query function answers with only the rights it needs, we run IAM-1 to IAM-3.

### IAM-1: a question answers with a citation

Ask the question that worked during verification:

```bash
curl -sS -X POST -H 'Content-Type: application/json' -d '{"text":"<a question your indexed pages answer>"}' "${RAG_BASE_URL}query"
```

Expect `"refused":false` and at least 1 entry in `citations`. In mode `secret-header`, this call returns 403 `request/forbidden`, and you ask the same question in Backstage instead.

If the check fails, `AccessDenied` in the query function log means the role misses a model ARN, so stop and report with the log line. If the reply is `"refused":true` with no citations, ask a question copied from an indexed page.

### IAM-2: the query role lists only the allowed actions

```bash
ROLE=$(aws lambda get-function-configuration --region eu-west-1 --function-name "$QUERY_FN" --query Role --output text)
aws iam list-role-policies --role-name "${ROLE##*/}"
aws iam get-role-policy --role-name "${ROLE##*/}" --policy-name <NAME>   # for each name
```

Expect the `bedrock:InvokeModel` statements to name `foundation-model` ARNs in exactly 6 Regions: eu-north-1, eu-west-3, eu-south-1, eu-south-2, eu-west-1, eu-central-1, with no `*` Region. Expect no `dynamodb:Scan` and no `dynamodb:Query`. On SystemStateTable the role has `BatchGetItem` on `source#<source>`, `GetItem` on `spend-stop` and `UpdateItem` on `count#*`, each with a `dynamodb:LeadingKeys` condition.

If the check fails, a `*` Region, a `Scan` action or any `Query` action means an old template is live. Stop and report, because the deploy did not apply.

### IAM-3: the query log has no AccessDenied events

After IAM-1, search the query log for denials. The query function writes to its own log group, not to `/aws/lambda/<function name>`, so the first command reads the group's name:

```bash
QUERY_LOG=$(aws lambda get-function-configuration --region eu-west-1 --function-name "$QUERY_FN" \
  --query LoggingConfig.LogGroup --output text)
aws logs filter-log-events --region eu-west-1 --log-group-name "$QUERY_LOG" \
  --filter-pattern AccessDenied --start-time $(( ($(date +%s) - 3600) * 1000 ))
```

Expect no events.

If the check fails, an `InvokeModel` event on the embedding model is a defect, because the role allows `foundation-model/*` in eu-west-1. Stop and report with the event.

## API checks

In order to confirm that the API keeps its address, its TLS settings and the Backstage route, we run API-1 to API-5.

### API-1: the diff does not replace the REST API

Run this check before the deploy. In dev, run `pnpm exec cdk diff $RETRIEVAL_STACK --context deploymentName=$SUFFIX`, with the context values of your deploy. In production, read the diff in the `deployment:review` job log.

Expect that `RestApi` is not shown as `[-/+]` or "replace". A change to `EndpointConfiguration`, `SecurityPolicy` or `EndpointAccessMode` shows as `[~]`, an update.

If the check fails, a replace means a new API id and URL. Stop and report, and do not deploy.

### API-2: the API is regional with TLS 1.2 or 1.3

After the deploy, wait about 15 minutes, then:

```bash
aws apigateway get-rest-api --region eu-west-1 --rest-api-id "$API_ID" \
  --query '{types:endpointConfiguration.types,policy:securityPolicy,mode:endpointAccessMode,status:apiStatus}'
```

Expect `types` to be `["REGIONAL"]`, `policy` to be `SecurityPolicy_TLS13_1_2_2021_06`, `mode` to be `BASIC` and `status` to be `AVAILABLE`.

If the check fails because `status` is `UPDATING` after 30 minutes, or because the update is refused, see [When a deploy step fails](deploy/when-a-step-fails.md#during-a-deploy).

### API-3: the API URL stays the same

Read `RAG_BASE_URL` again and compare it with the value from before the deploy. The host `${API_ID}.execute-api.eu-west-1.amazonaws.com` must keep the same `API_ID`.

Expect the same API id, so the URL is unchanged. The URL holds only the API id, the Region and the stage ([Invoke REST APIs in API Gateway](https://docs.aws.amazon.com/apigateway/latest/developerguide/how-to-call-api.html)).

If the check fails, set the new URL as `rag.apiBaseUrl` in the Backstage `app-config.yaml`, as the Backstage plugin guide describes, and report both values.

### API-4: TLS 1.1 is refused

```bash
curl -sS -o /dev/null --tlsv1.1 --tls-max 1.1 "${RAG_BASE_URL}query"
curl -sS -o /dev/null -w '%{http_code}\n' --tlsv1.2 -X POST -H 'Content-Type: application/json' -d '{"text":" "}' "${RAG_BASE_URL}query"
```

Expect these results:

1. The first command fails at the handshake, with a `curl` TLS error and no HTTP status.
2. The second prints `400` in mode `none`, because the text is empty, so no unit of the Daily question cap is used.
3. In mode `secret-header` the second prints `403`, because the command sends no secret and the secret check runs first. The `403` also shows that the API is reachable over TLS 1.2.

If the first command gets an answer, the old policy is still live, so repeat API-2. If the second command fails, stop and report with the `curl -v` output.

??? note "Fallback check with OpenSSL (when `curl` lacks TLS 1.1)"

    A local `curl` build without TLS 1.1 also fails the first command. In that case, verify with OpenSSL:

    ```bash
    openssl s_client -tls1_1 -cipher 'DEFAULT@SECLEVEL=0' -servername "${API_HOST}" -connect "${API_HOST}:443" </dev/null
    ```

    Expect "no peer certificate available" and "SSL handshake has read 7 bytes" (the server's refusal). OpenSSL 3 and 4 require `-cipher 'DEFAULT@SECLEVEL=0'`; without it they print "no protocols available" locally without contacting the server.

### API-5: Backstage still gets an answer

A User asks one question in Backstage.

Expect an answer with at least 1 citation, and no header-name error in the Backstage backend log. Header case does not matter: the query function reads header names without regard to case, and API Gateway runs no header check of its own.

If the check fails, a `403` in mode `secret-header` points to a secret value that differs between Backstage and `ProxySecret`, not to header case. Stop and report with the backend log.

| What | Exact name |
|---|---|
| The case-insensitive header read | `header()` in `src/implementations/serving/lambda-handler.ts` |
| Header settings in API Gateway | `requestParameters`, which `infra/` does not set |

## Feedback checks

In order to confirm that the feedback table survives the deploy and that a thumbs-down reaches the alert inbox, we run FB-1 to FB-5.

### FB-1: the diff keeps the feedback table and its stream

Run this check before the deploy. In dev, run `pnpm exec cdk diff $INGESTION_STACK $RETRIEVAL_STACK --context deploymentName=$SUFFIX`, with the context values of your deploy. In production, read the diff in the `deployment:review` job log. Find `FeedbackTable`, which is in `RagRetrievalStack`.

Expect that `FeedbackTable` is not `[-/+]` and has a `StreamSpecification`.

If the check fails, a replace would delete feedback items. Stop and report, and do not deploy.

### FB-2: the ops topic has a confirmed email subscription

The ops topic is the `OpsAlerts` SNS topic that emails the alert address.

```bash
TOPIC=$(aws sns list-topics --region eu-west-1 --query "Topics[?contains(TopicArn,'OpsAlerts')].TopicArn | [0]" --output text)
aws sns list-subscriptions-by-topic --region eu-west-1 --topic-arn "$TOPIC" \
  --query 'Subscriptions[].[Protocol,Endpoint,SubscriptionArn]' --output text
```

Expect 1 `email` subscription with an ARN, not `PendingConfirmation`.

If the check fails with `PendingConfirmation`, the person who reads that inbox confirms the email, as [3. Verify and go live](deploy/hand-over.md#confirm-the-alert-email) describes. No email arrives until then.

### FB-3: a thumbs-down sends one email

Send a thumbs-down for an answered question, with the `traceId` of that answer:

```bash
TRACE=<traceId from an answered /query>
curl -sS -X POST -H 'Content-Type: application/json' \
  -d "{\"traceId\":\"$TRACE\",\"verdict\":\"down\",\"category\":\"outdated\",\"comment\":\"release check fb-3\"}" "${RAG_BASE_URL}feedback"
```

Or run the Bruno collection in `bruno/rag-system`: request 9, `Feedback - thumbs down`, sends it with the `traceId` of request 1. In dev use `bru run --env dev`; against production, use the environment that [Call the API by hand](call-the-api-by-hand.md#against-production) describes.

Expect HTTP 200 or another 2xx in mode `none`. In mode `secret-header` this command prints `403`, because it sends no secret, while the Bruno request sends it. One email arrives, in about 1 minute in a dev test, and [Feedback emails](RUNBOOK.md#feedback-emails) describes its subject and body. The valid `category` keys are `not-factually-correct`, `outdated`, `missing-source` and `other`, and a 400 names the bad field.

If no email arrives after 10 minutes, see "No feedback email arrives" in [When a deploy step fails](deploy/when-a-step-fails.md#no-feedback-email-arrives).

### FB-4: a repeated thumbs-down sends a second email

Send the same `curl` as FB-3 again, with the same `traceId` and `"verdict":"down"`, and wait 10 minutes.

Expect a second email, because the EventBridge Pipe that sends the feedback email has 1 filter (`verdict = down`) and no repeat check.

If the check fails, read the state of the Pipe and the dead-letter queue (DLQ) that holds failed deliveries, as FB-5 does, then [Feedback emails](RUNBOOK.md#feedback-emails).

### FB-5: the feedback alarm and queue are clear

```bash
aws cloudwatch describe-alarms --region eu-west-1 --alarm-name-prefix $RETRIEVAL_STACK-FeedbackNotify \
  --query 'MetricAlarms[].[AlarmName,StateValue]' --output text
DLQ_URL=$(aws cloudformation describe-stack-resources --region eu-west-1 --stack-name "$RETRIEVAL_STACK" \
  --query "StackResources[?ResourceType=='AWS::SQS::Queue' && contains(LogicalResourceId,'FeedbackNotifyDlq')].PhysicalResourceId" --output text)
aws sqs get-queue-attributes --region eu-west-1 --queue-url "$DLQ_URL" --attribute-names ApproximateNumberOfMessages
```

The physical id of a queue is its URL, so `DLQ_URL` holds the URL. Expect the alarm to be `OK`, or `INSUFFICIENT_DATA` before the first call, and the queue to have `0` messages. Deployed alarm names are `<stack>-<logical id>-<suffix>`, so the command uses a prefix.

If the check fails with `ALARM`, read the `FeedbackNotifyDlqAlarm` row in the [alarm runbook](RUNBOOK.md#feedback-alarm) and in [When a deploy step fails](deploy/when-a-step-fails.md#after-the-deploy).

## Metadata and index checks

In order to confirm that the Knowledge Base indexed every document with its metadata, we run META-1 to META-3.

### META-1: no Knowledge Base document failed

After the next sync, read the alarm, then the statistics of the latest ingestion job of a source. The Knowledge Base name `rag-s3v-kb` is fixed, and each data source name holds its source name; for Confluence, replace `gitlab` with `confluence`.

```bash
aws cloudwatch describe-alarms --region eu-west-1 --alarm-name-prefix $INGESTION_STACK-S3VectorsKbKbIngestionFailureAlarm \
  --query 'MetricAlarms[].StateValue' --output text
KB_ID=$(aws bedrock-agent list-knowledge-bases --region eu-west-1 \
  --query "knowledgeBaseSummaries[?name=='rag-s3v-kb'].knowledgeBaseId" --output text)
DS_ID=$(aws bedrock-agent list-data-sources --region eu-west-1 --knowledge-base-id "$KB_ID" \
  --query "dataSourceSummaries[?contains(name,'gitlab')].dataSourceId" --output text)
JOB_ID=$(aws bedrock-agent list-ingestion-jobs --region eu-west-1 --knowledge-base-id "$KB_ID" --data-source-id "$DS_ID" \
  --sort-by attribute=STARTED_AT,order=DESCENDING --max-results 1 --query "ingestionJobSummaries[0].ingestionJobId" --output text)
aws bedrock-agent get-ingestion-job --region eu-west-1 --knowledge-base-id "$KB_ID" --data-source-id "$DS_ID" \
  --ingestion-job-id "$JOB_ID" --query 'ingestionJob.statistics'
```

Expect the alarm to be `OK` and `numberOfDocumentsFailed` to be `0`. `numberOfDocumentsFailed` is the field name in the [IngestionJobStatistics](https://docs.aws.amazon.com/bedrock/latest/APIReference/API_agent_IngestionJobStatistics.html) reply.

If `KbIngestionFailure` is in `ALARM` or failed documents are above 0, see [When a deploy step fails](deploy/when-a-step-fails.md#after-the-deploy). One cause is that the Knowledge Base refuses the `STRING_LIST` attribute.

### META-2: the vector index has the expected mode

```bash
INDEX_ARN=$(aws cloudformation list-stack-resources --region eu-west-1 --stack-name "$INGESTION_STACK" \
  --query "StackResourceSummaries[?ResourceType=='AWS::S3Vectors::Index'].PhysicalResourceId" --output text)
aws s3vectors get-index --region eu-west-1 --index-arn "$INDEX_ARN" --debug 2>&1 | grep -o '"indexMode":"[A-Z]*"'
```

Expect `"indexMode":"ENHANCED"`. If the index has any other mode, or a changed dimension or metric, stop and report (dimension and metric cannot change in place).

??? note "Why `--debug` is needed and how index mode changes"

    AWS CLI 2.36.43 omits `indexMode` from normal output, so the command reads the raw reply with `--debug`. The mode changes in place via the S3 Vectors `UpdateIndexMode` API (`s3vectors:UpdateIndexMode`), which can set `ENHANCED` on any index (`CLASSIC` only in buckets created before 30 September 2026).

### META-3: the metadata file holds the identifiers

Pick one GitLab document that declares identifiers. The metadata file sits next to the document as `<file>.md.metadata.json`, so list the prefix first to find a path, then read it:

```bash
CORPUS_BUCKET=$(aws cloudformation describe-stack-resources --region eu-west-1 --stack-name "$INGESTION_STACK" \
  --query "StackResources[?ResourceType=='AWS::S3::Bucket' && contains(LogicalResourceId,'CorpusBucket')].PhysicalResourceId" --output text)
aws s3 ls "s3://$CORPUS_BUCKET/gitlab/" --recursive | grep '.metadata.json' | head
aws s3 cp "s3://$CORPUS_BUCKET/gitlab/<path>.metadata.json" -
```

Expect `identifiers` with a list of `kind#value` strings, at most 10. A document with no identifiers has no `identifiers` key.

If a document that declares identifiers has no `identifiers` key, the last sync did not rewrite it. Run a sync again, then stop and report.

## Regression checks

In order to confirm that the deploy did not undo what worked before, we run REG-1 and REG-2.

<a id="reg-1-the-hand-over-checks-still-pass"></a>
### REG-1: the verification checks still pass

After a later deploy, run the checks of [3. Verify and go live](deploy/hand-over.md) that the change can affect. On a first production deploy, those checks have just run, so skip REG-1. The Evaluation runs only in mode `none`. In mode `secret-header` the runner gets 403, so record those runs as outstanding.

Expect each check to show its expected result.

If the check fails, follow [When a deploy step fails](deploy/when-a-step-fails.md), and report any result that page does not describe.

### REG-2: the alarm count matches the reviewed diff

Before and after the deploy:

```bash
aws cloudwatch describe-alarms --region eu-west-1 --alarm-name-prefix Rag --query 'length(MetricAlarms)'
```

Expect the count after to be the count before, plus each alarm the reviewed diff adds. Every live alarm name starts with `RagIngestionStack-` or `RagRetrievalStack-`. The full alarm list on the [alarms page](RUNBOOK.md) assumes both sources and every optional alarm, and a deploy with fewer sources has fewer.

If the count is lower than the template defines, stop and report the missing names.

## Before access opens

Before Users get access, we check each point of this list and keep the evidence: the date, the person, the command output and any failed step. Access stays closed while any point lacks evidence. The checks promise no response time and no out-of-hours cover.

Run these checks after the checks above, with the names from [Set the names the checks use](#set-the-names-the-checks-use). A point that names another person (such as the Backstage owner) is done with that person. For a point that has no procedure in the repository, record it as outstanding and decide how to verify it.

| # | Point to check | Checked by |
|---|---|---|
| 1 | A browser origin that is not trusted causes no Question work and no feedback write. | Point 1 below |
| 2 | A logged-out Backstage session is denied, and a logged-in session reaches the Backstage backend. | Point 2 below |
| 3 | Backstage reaches the API. In mode `none`, the default, direct access also works. In mode `secret-header`, a direct call gets 403. | IAM-1, API-4, API-5 |
| 4 | A grounded answer has usable citations, a question that the documents cannot support gets a refusal, and feedback is recorded. | IAM-1, the quick check of [3. Verify and go live](deploy/hand-over.md#ask-1-question-and-run-the-quick-check), FB-3 |
| 5 | A stale, missing or unreadable last complete sync does not block: answers still return, marked as stale (`index.stale: true`). A failed status read reports an unknown index age. | Point 5 below |
| 6 | A source sync handles a partial failure or an overlap safely. | META-1, the first sync of [3. Verify and go live](deploy/hand-over.md#run-the-first-sync) |
| 7 | Alert delivery works: the deployed `opsAlertEmail` is the real address, the email subscription is not `PendingConfirmation`, and one harmless test alarm arrives. | FB-2, then point 7 below |
| 8 | Audit and log retention are set: every target CloudWatch audit and operations log group has `RetentionInDays=30`. | Point 8 below |
| 9 | Feedback expires: `FeedbackTable` has TTL enabled on the `ttl` attribute. | Point 9 below |
| 10 | Cost tag attribution works: the `user:project$rag-system` filter appears on both deployed budgets, monthly and daily, and Billing or Cost Explorer data shows that the spend of the account is attributed to that tag. | Point 10 below |
| 11 | A manual restore and re-index drill has run. | Point 11 below |
| 12 | The Spend stop, the DynamoDB item that blocks every question with HTTP 429, works, and so does the Budget watcher Lambda that sets it when the monthly budget reaches 100 %. | Point 12 below |

### Point 1: an untrusted browser origin

The query function refuses a request that carries a browser `Origin` header it does not trust before it does any question work or feedback write. In production `allowedOrigins` is empty, so every `Origin` is untrusted. To see where the list is set, read the [configuration reference](deploy/configuration-reference.md). Send one request to each route with an invented origin:

```bash
curl -sS -w '\n%{http_code}\n' -X POST -H 'Origin: https://untrusted.example' -H 'Content-Type: application/json' \
  -d '{"text":"release check origin"}' "${RAG_BASE_URL}query"
curl -sS -w '\n%{http_code}\n' -X POST -H 'Origin: https://untrusted.example' -H 'Content-Type: application/json' \
  -d '{"traceId":"release-check-origin","verdict":"down"}' "${RAG_BASE_URL}feedback"
```

Expect `403` and `"kind":"request/disallowed-origin"` from both in mode `none`. In mode `secret-header` the secret check runs first, so expect `403` and `"kind":"request/forbidden"`. Neither request uses a question of the Daily question cap.

### Point 2: a logged-out Backstage session

The Backstage owner, or a person with a Backstage sign-in, does this point, because it needs the company Backstage address.

1. In a private browser window, with no Backstage sign-in, open the company Backstage address. Expect the Backstage sign-in page, not the chat.
2. Send a question to the backend plugin with no sign-in. The plugin serves its routes under `/api/rag`:

   ```bash
   curl -sS -o /dev/null -w '%{http_code}\n' -X POST -H 'Content-Type: application/json' \
     -d '{"text":"release check sign-in"}' "https://<company Backstage address>/api/rag/query"
   ```

   Expect `401` or `403`, which the plugin guide lists as "Access refused" with no user sign-in.
3. Signed in, ask one question in the chat. Expect an answer or a Refusal, which shows that the session reached the backend plugin. The step "Give the API URL to the Backstage owner" in [3. Verify and go live](deploy/hand-over.md#give-the-api-url-to-the-backstage-owner) already ran this, and its result counts.

To set up the Backstage host route, the sidebar, the Backstage backend and the authentication settings, follow the Backstage plugin README.

| What | Exact name |
|---|---|
| Backstage plugin README | `frontend/packages/backstage-plugin-rag/README.md` |

### Point 5: a stale or unreadable last complete sync

Read the `index` object in the IAM-1 reply and confirm it holds `updatedAt`, `stale: false`, and `partial`. Forcing a stale or unreadable index in production has no procedure in this repository; record that check as outstanding.

### Point 7: a test alarm arrives

Every alarm publishes to `OpsAlerts` when it enters `ALARM` and again when it returns to `OK`. The production configuration rejects the checked-in recipient `replace-me@example.invalid` before review or deploy, so the deployed `opsAlertEmail` is the real one. After FB-2 shows a confirmed subscription, set the refusal alarm to `ALARM` by hand. It reports a Refusal count, and setting its state stops nothing.

```bash
REFUSALS_ALARM=$(aws cloudwatch describe-alarms --region eu-west-1 \
  --alarm-name-prefix $RETRIEVAL_STACK-ObservabilityRefusalsAlarm --query 'MetricAlarms[0].AlarmName' --output text)
aws cloudwatch set-alarm-state --region eu-west-1 --alarm-name "$REFUSALS_ALARM" \
  --state-value ALARM --state-reason "release check: test alarm"
```

Expect 1 email for the alarm at `opsAlertEmail` within a few minutes. At its next evaluation the alarm returns to its real state, and a second email reports `OK`.

### Point 8: log retention

The command lists the log groups whose names start with a stack name or with `/rag/`. The `/rag/` prefix holds the audit log `/rag/audit-retrieval` and, when invocation logging is on, `/rag/bedrock-invocations`:

```bash
for PREFIX in $INGESTION_STACK $RETRIEVAL_STACK /rag/; do
  aws logs describe-log-groups --region eu-west-1 --log-group-name-prefix "$PREFIX" \
    --query 'logGroups[].[logGroupName,retentionInDays]' --output text
done
```

Expect `30` on every row. A row with `None` has no retention: stop and report it.

### Point 9: feedback expiry

This check requires `cloudformation:DescribeStackResources`, `dynamodb:DescribeTimeToLive` and `dynamodb:GetItem` on `FeedbackTable`. The query function writes each feedback item with a `ttl` 30 days after the write, and DynamoDB deletes expired items asynchronously after that time.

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

Expect 2 budgets of HIBA, the monthly and the daily one, each with `user:project$rag-system`. Then, 24 hours or more after the activation, read the spend by tag for the days since the deploy:

```bash
aws ce get-cost-and-usage --region us-east-1 --time-period Start=<YYYY-MM-DD>,End=<YYYY-MM-DD> \
  --granularity DAILY --metrics UnblendedCost --group-by Type=TAG,Key=project
```

Expect a group `project$rag-system` with an amount above 0. Until this point passes, the Spend stop does not work through the budget, so a person with DynamoDB write rights engages it by hand on the Owner's decision, as [Spend stop](operations.md#spend-stop) describes.

### Point 11: a restore and re-index drill

`RETAIN` is not a backup or a restore procedure, and this repository has no procedure for a live restore and re-index drill ([Recover](operations.md#recover) covers table and Knowledge Base recovery limits, and adding a disposable test source requires a config change and deploy). Record this point as outstanding so a person decides who runs the drill and when (if an agent runs the checks, report it as outstanding).

### Point 12: the Budget watcher and the Spend stop

In order to confirm that the Spend stop refuses questions, engage it by hand, ask a question and reset it ([Spend stop](operations.md#spend-stop)). The Spend stop does not cancel work already accepted, retract delivered answers, or stop ingestion.

This check needs `cloudformation:DescribeStackResources`, `dynamodb:PutItem`, `dynamodb:GetItem` and `dynamodb:DeleteItem` on `SystemStateTable` (role assignment is open in [Status and risks](system/status-and-risks.md#operations), row 5.6).

1. Look up `SystemStateTable`, engage the Spend stop, and read it back:

   ```bash
   SYSTEM_STATE_TABLE=$(aws cloudformation describe-stack-resources --region eu-west-1 --stack-name "$INGESTION_STACK" \
     --query "StackResources[?ResourceType=='AWS::DynamoDB::Table' && contains(LogicalResourceId,'FreshnessTable')].PhysicalResourceId" --output text)
   aws dynamodb put-item --region eu-west-1 --table-name "$SYSTEM_STATE_TABLE" \
     --item '{"pk":{"S":"spend-stop"},"engaged":{"BOOL":true},"engagedBy":{"S":"release-check"}}'
   aws dynamodb get-item --region eu-west-1 --table-name "$SYSTEM_STATE_TABLE" \
     --key '{"pk":{"S":"spend-stop"}}' --consistent-read --query 'Item.engaged.BOOL'
   ```

   Expect `true`.

2. Ask 1 question as in IAM-1. Expect HTTP 429 with `"kind":"cost/spend-stop"`.
3. Reset the Spend stop and confirm answering resumes:

   ```bash
   aws dynamodb delete-item --region eu-west-1 --table-name "$SYSTEM_STATE_TABLE" \
     --key '{"pk":{"S":"spend-stop"}}'
   aws dynamodb get-item --region eu-west-1 --table-name "$SYSTEM_STATE_TABLE" \
     --key '{"pk":{"S":"spend-stop"}}' --consistent-read --query 'Item.engaged.BOOL'
   ```

   Expect `get-item` to print `null` (or `None` with text output), and the next question to return HTTP 200.

Triggering the Budget watcher live at 100 % monthly spend has no procedure in production (Point 10 checks that the budget sees tagged spend); record the Budget watcher itself as outstanding (if an agent runs the checks, report it as outstanding).

## The order of the checks on each release

The checks run in this order on each release:

1. Run API-1 and FB-1 in dev. Stop if either shows a replace.
2. Deploy to dev, as [Update the dev account](deploy-dev-from-a-laptop.md) describes.
3. Wait about 15 minutes for the TLS policy, then run every check above.
4. Record the commands and the full output in the release ticket.
5. Deploy to production through GitLab CI, as [2. Deploy](deploy/deploy.md) describes, and run the checks again. The CI checks run in the pipeline itself.

??? example "The order of the checks"

    ```mermaid
    flowchart LR
      A[1. cdk diff in dev] --> B[2. Deploy to dev]
      B --> C[3. Run the checks]
      C --> D[4. Record the output]
      D --> E[5. Production through CI]
    ```

If you deploy directly to the company account without a dev account, skip steps 1 to 4. Instead, read API-1 and FB-1 in the `deployment:review` job log before the production run, then run the other checks and the points of "Before access opens" after it.
