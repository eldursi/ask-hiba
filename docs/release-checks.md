# Release checks

This page holds the checks we run on each deploy, first in the dev account and then in production, and the list of points that must be proven before Users get access. In production you run the checks at the end of [3. Hand over](deploy/hand-over.md); after a later deploy you run them again. A successful CloudFormation deploy is not a decision to release: the Owner opens access only when every point of "Before access opens" has its proof.

## Before access opens

Before Users get access, we prove each point of this list and keep the proof: the date, the person, the command output and any failed step. We keep access closed if we cannot show proof for any point. The checks promise no response time and no out-of-hours cover. The check ids in the last column are on this page; the other points use the [operations procedures](operations.md).

| Point to prove | How |
|---|---|
| A browser origin that is not trusted causes no Question work and no feedback write. | A request with an untrusted `Origin` |
| A logged-out Backstage session is denied, and a logged-in session reaches the Backstage backend. | In Backstage |
| Backstage reaches the API. In mode `none`, the default, direct access also works. In mode `secret-header`, a direct call gets 403. | IAM-1, API-4, API-5 |
| A grounded answer has usable citations, a question that the documents cannot support gets a refusal, and feedback is recorded. | IAM-1, the quick check, FB-3 |
| A stale, missing or unreadable last complete sync does not block: answers still return, marked as stale (`index.stale: true`). A failed status read reports an unknown index age. | The `index` field of an answer |
| A source sync handles a partial failure or an overlap safely. | META-1, the first sync |
| Alert delivery works. We replace `opsAlertEmail` in `deployment/production.json`, deploy through the reviewed GitLab path, confirm that the email subscription is not `PendingConfirmation`, then trigger 1 harmless test alarm and check that it arrives. | FB-2 |
| Audit and log retention are set: every target CloudWatch audit and operations log group has `RetentionInDays=30`. | `aws logs describe-log-groups` |
| Feedback expires: `FeedbackTable` has TTL enabled on the `ttl` attribute. TTL (time to live) is the automatic expiry of old items. DynamoDB deletes expired items later, not at an exact time, so we check that a short-lived test record becomes eligible for deletion. We do not claim that deletion happens at exactly 30 days. | `aws dynamodb describe-time-to-live` |
| Cost tag attribution works. The `user:project$rag-system` filter appears on both deployed budgets, monthly and daily, and Billing or Cost Explorer data shows that the spend of the account is attributed to that tag. The Spend stop does not work through the budget until the tag is active, so the Owner engages it by hand until this point passes. | The cost tag step of the hand-over |
| A manual restore and re-index drill has run. We set the Spend stop, then run the exercise on a disposable test source that is configured for import. First we save a snapshot of the sync state and the documents. Then we test the restore and the re-index, verify S3, clear the Spend stop and ask a verification question in a new conversation. `RETAIN` is not a backup or a restore procedure. | [Recover](operations.md#recover) |
| The Budget watcher and the Spend stop work. The Spend stop does not cancel work that the system has already accepted, retract delivered answers, or stop ingestion. | [Spend stop](operations.md#spend-stop) |

The production configuration rejects the checked-in recipient `replace-me@example.invalid` before review or deploy. The Backstage host route, the sidebar, the Backstage backend and the authentication settings have their own guide, `frontend/packages/backstage-plugin-rag/README.md` in the repository.

## What the checks cover

Each check has an id, which is the first part of its heading. The must-pass checks are IAM-1, API-2 to API-4, FB-3 and META-1.

| Area | What it checks |
|---|---|
| Query role IAM | Foundation models in 6 EU Regions; no DynamoDB `Scan` or `Query`; SystemStateTable actions limited by key |
| API endpoint and TLS | `REGIONAL` endpoint, TLS 1.2 or 1.3 only, access mode `BASIC` |
| Feedback emails | A thumbs-down sends 1 email to `OpsAlerts` |
| Identifiers in the metadata file | The `STRING_LIST` attribute `identifiers` |
| Regression | The hand-over checks and the alarm list |

The CI checks of the pipeline itself are in [GitLab CI pipeline](ci-pipeline.md#what-only-a-real-run-proves).

Set these names first. They match the names in [3. Hand over](deploy/hand-over.md#set-the-names-that-the-checks-use).

```bash
RAG_BASE_URL="$(aws cloudformation describe-stacks --region eu-west-1 --stack-name RagRetrievalStack \
  --query "Stacks[0].Outputs[?starts_with(OutputKey,'QueryApiEndpoint')].OutputValue | [0]" --output text)"
QUERY_FN=$(aws lambda list-functions --region eu-west-1 \
  --query "Functions[?contains(FunctionName,'QueryFn')].FunctionName | [0]" --output text)
API_HOST="${RAG_BASE_URL#https://}"; API_HOST="${API_HOST%%/*}"; API_ID="${API_HOST%%.*}"
```

## Query role checks

### IAM-1: a question answers with a citation

Ask the question that worked in the hand-over:

```bash
curl -sS -X POST -H 'Content-Type: application/json' -d '{"text":"<a question your indexed pages answer>"}' "${RAG_BASE_URL}query"
```

Expect `"refused":false` and at least 1 entry in `citations`. In mode `secret-header`, this call returns 403 `request/forbidden`, and the Deployer asks the same question in Backstage instead.

If it fails: `AccessDenied` in the query function log means the role misses a model ARN, so stop and report with the log line. For `"refused":true` with no citations, ask a question copied from an indexed page.

### IAM-2: the query role lists only the allowed actions

```bash
ROLE=$(aws lambda get-function-configuration --region eu-west-1 --function-name "$QUERY_FN" --query Role --output text)
aws iam list-role-policies --role-name "${ROLE##*/}"
aws iam get-role-policy --role-name "${ROLE##*/}" --policy-name <NAME>   # for each name
```

Expect the `bedrock:InvokeModel` statements to name `foundation-model` ARNs in exactly 6 Regions: eu-north-1, eu-west-3, eu-south-1, eu-south-2, eu-west-1, eu-central-1, with no `*` Region. Expect no `dynamodb:Scan` and no `dynamodb:Query`. On SystemStateTable the role has `BatchGetItem` on `source#<source>`, `GetItem` on `spend-stop` and `UpdateItem` on `count#*`, each with a `dynamodb:LeadingKeys` condition.

If it fails: a `*` Region, a `Scan` action or any `Query` action means an old template is live. Stop and report, because the deploy did not apply.

### IAM-3: the query log has no AccessDenied events

After IAM-1, search the query log for denials:

```bash
aws logs filter-log-events --region eu-west-1 --log-group-name "/aws/lambda/$QUERY_FN" \
  --filter-pattern AccessDenied --start-time $(( ($(date +%s) - 3600) * 1000 ))
```

Expect no events.

If it fails: an `InvokeModel` event on the embedding model is a defect, because the role allows `foundation-model/*` in eu-west-1. Stop and report with the event.

## API checks

### API-1: the diff does not replace the REST API

Run this check before the deploy. In dev, run `pnpm exec cdk diff RagRetrievalStack`. In production, read the diff in the `deployment:review` job log.

Expect that `RestApi` is not shown as `[-/+]` or "replace". A change to `EndpointConfiguration`, `SecurityPolicy` or `EndpointAccessMode` shows as `[~]`, an update.

If it fails: a replace means a new API id and URL. Stop and report, and do not deploy.

### API-2: the API is regional with TLS 1.2 or 1.3

After the deploy, wait about 15 minutes, then:

```bash
aws apigateway get-rest-api --region eu-west-1 --rest-api-id "$API_ID" \
  --query '{types:endpointConfiguration.types,policy:securityPolicy,mode:endpointAccessMode,status:apiStatus}'
```

Expect `types` to be `["REGIONAL"]`, `policy` to be `SecurityPolicy_TLS13_1_2_2021_06`, `mode` to be `BASIC` and `status` to be `AVAILABLE`.

If it fails: `status` is `UPDATING` after 30 minutes, or the update is refused. See [When a deploy step fails](deploy/when-a-step-fails.md#during-a-deploy).

### API-3: the API URL stays the same

Read `RAG_BASE_URL` again and compare it with the value from before the deploy. The host `${API_ID}.execute-api.eu-west-1.amazonaws.com` must keep the same `API_ID`.

Expect the same API id, so the URL is unchanged. The URL holds only the API id, the Region and the stage ([Invoke REST APIs in API Gateway](https://docs.aws.amazon.com/apigateway/latest/developerguide/how-to-call-api.html)).

If it fails: set the new URL as `rag.apiBaseUrl` in the Backstage `app-config.yaml`, as the Backstage plugin guide describes, and report both values.

### API-4: TLS 1.1 is refused

```bash
curl -sS -o /dev/null --tlsv1.1 --tls-max 1.1 "${RAG_BASE_URL}query"
curl -sS -o /dev/null -w '%{http_code}\n' --tlsv1.2 -X POST -H 'Content-Type: application/json' -d '{"text":" "}' "${RAG_BASE_URL}query"
```

Expect these results:

1. The first command fails at the handshake, with a `curl` TLS error and no HTTP status.
2. The second prints `400` in mode `none`, because the text is empty, so no unit of the Daily question cap is used.
3. In mode `secret-header` the second prints `403`, because the command sends no secret and the secret check runs first. The `403` also proves that the API is reachable over TLS 1.2.

If it fails: when the first command gets an answer, the old policy is still live, so repeat API-2. When the second fails, stop and report with the `curl -v` output.

A local `curl` build without TLS 1.1 also fails the first command. In that case, check with OpenSSL as well:

```bash
openssl s_client -tls1_1 -cipher 'DEFAULT@SECLEVEL=0' -servername "${API_HOST}" -connect "${API_HOST}:443" </dev/null
```

Expect "no peer certificate available" and "SSL handshake has read 7 bytes", which is the server's refusal. OpenSSL 3 and 4 need `-cipher 'DEFAULT@SECLEVEL=0'`: without it they print "no protocols available" and send nothing to the server, so that output proves nothing.

### API-5: Backstage still gets an answer

A User asks 1 question in Backstage.

Expect an answer with at least 1 citation, and no header-name error in the Backstage backend log. Header case does not matter: the query function reads header names without regard to case, and API Gateway runs no header check of its own.

If it fails: a `403` in mode `secret-header` points to a secret value that differs between Backstage and `ProxySecret`, not to header case. Stop and report with the backend log.

## Feedback checks

### FB-1: the diff keeps the feedback table and its stream

Run this check before the deploy. In dev, run `pnpm exec cdk diff RagIngestionStack RagRetrievalStack`. In production, read the diff in the `deployment:review` job log. Find `FeedbackTable`, which is in `RagRetrievalStack`.

Expect that `FeedbackTable` is not `[-/+]` and has a `StreamSpecification`.

If it fails: a replace would delete feedback items. Stop and report, and do not deploy.

### FB-2: the ops topic has a confirmed email subscription

```bash
TOPIC=$(aws sns list-topics --region eu-west-1 --query "Topics[?contains(TopicArn,'OpsAlerts')].TopicArn | [0]" --output text)
aws sns list-subscriptions-by-topic --region eu-west-1 --topic-arn "$TOPIC" \
  --query 'Subscriptions[].[Protocol,Endpoint,SubscriptionArn]' --output text
```

Expect 1 `email` subscription with an ARN, not `PendingConfirmation`.

If it fails: on `PendingConfirmation`, the Deployer confirms the email, as [3. Hand over](deploy/hand-over.md#confirm-the-alert-email) describes. No email arrives until then.

### FB-3: a thumbs-down sends 1 email

Send a thumbs-down for an answered question, with the `traceId` of that answer:

```bash
TRACE=<traceId from an answered /query>
curl -sS -X POST -H 'Content-Type: application/json' \
  -d "{\"traceId\":\"$TRACE\",\"verdict\":\"down\",\"category\":\"outdated\",\"comment\":\"release check fb-3\"}" "${RAG_BASE_URL}feedback"
```

Or run the Bruno collection in `bruno/rag-system` (`bru run --env dev`): request 9, `Feedback - thumbs down`, sends it with the `traceId` of request 1.

Expect HTTP 200 or another 2xx in mode `none`. In mode `secret-header` this command prints `403`, because it sends no secret; the Bruno request sends it. Within about 1 minute, 1 email arrives. [Feedback emails](RUNBOOK.md#feedback-emails) describes its subject and body. The valid `category` keys are `not-factually-correct`, `outdated`, `missing-source` and `other`, and a 400 names the bad field.

If it fails: when no email arrives after 10 minutes, see "No feedback email arrives" in [When a deploy step fails](deploy/when-a-step-fails.md#no-feedback-email-arrives).

### FB-4: a repeated thumbs-down sends a second email

Send the same `curl` as FB-3 again, with the same `traceId` and `"verdict":"down"`, and wait 10 minutes.

Expect a second email, because the Pipe has 1 filter (`verdict = down`) and no repeat check.

If it fails: read the Pipe state and the DLQ, as FB-5 does, then [Feedback emails](RUNBOOK.md#feedback-emails).

### FB-5: the feedback alarm and queue are clear

```bash
aws cloudwatch describe-alarms --region eu-west-1 --alarm-name-prefix RagRetrievalStack-FeedbackNotify \
  --query 'MetricAlarms[].[AlarmName,StateValue]' --output text
aws sqs get-queue-attributes --region eu-west-1 --queue-url <FeedbackNotifyDlq URL> --attribute-names ApproximateNumberOfMessages
```

Expect the alarm to be `OK`, or `INSUFFICIENT_DATA` before the first call, and the queue to have `0` messages. Live alarm names are `<stack>-<logical id>-<suffix>`, so the command uses a prefix.

If it fails: on `ALARM`, read the `FeedbackNotifyDlqAlarm` row in the [alarm runbook](RUNBOOK.md#feedback-alarm) and in [When a deploy step fails](deploy/when-a-step-fails.md#after-the-deploy).

## Metadata and index checks

### META-1: no Knowledge Base document failed

After the next sync:

```bash
aws cloudwatch describe-alarms --region eu-west-1 --alarm-name-prefix RagIngestionStack-S3VectorsKbKbIngestionFailureAlarm \
  --query 'MetricAlarms[].StateValue' --output text
aws bedrock-agent get-ingestion-job --region eu-west-1 --knowledge-base-id <KB_ID> --data-source-id <DS_ID> \
  --ingestion-job-id <JOB_ID> --query 'ingestionJob.statistics'
```

Expect the alarm to be `OK` and `numberOfDocumentsFailed` to be `0`. The key is exact ([IngestionJobStatistics](https://docs.aws.amazon.com/bedrock/latest/APIReference/API_agent_IngestionJobStatistics.html)).

If it fails: when `KbIngestionFailure` is in `ALARM` or failed documents are above 0, see [When a deploy step fails](deploy/when-a-step-fails.md#after-the-deploy). One cause is that the Knowledge Base refuses the `STRING_LIST` attribute.

### META-2: the vector index has the expected mode

```bash
aws s3vectors get-index --region eu-west-1 --vector-bucket-name <BUCKET> --index-name <INDEX> --debug 2>&1 | grep -o '"indexMode":"[A-Z]*"'
```

Expect `"indexMode":"ENHANCED"`. The normal output of the AWS CLI hides `indexMode` [VERIFY: seen with 1 CLI version], so the command reads the raw reply with `--debug`.

If it fails: on any other mode, or a changed dimension or metric, stop and report. The dimension and the metric cannot change in place. The mode changes in place with the S3 Vectors `UpdateIndexMode` API, which needs the `s3vectors:UpdateIndexMode` permission. It can set `ENHANCED` on any index, but `CLASSIC` only in a vector bucket created before the `ENHANCED` default took effect (S3 Vectors API reference).

### META-3: the metadata file holds the identifiers

Pick 1 GitLab document that declares identifiers. The metadata file sits next to the document as `<file>.md.metadata.json`; list the prefix first to find a path, then read it:

```bash
aws s3 cp s3://<CORPUS_BUCKET>/gitlab/<path>.metadata.json -
```

Expect `identifiers` with a list of `kind#value` strings, at most 10. A document with no identifiers has no `identifiers` key.

If it fails: when a document that declares identifiers has no `identifiers` key, the last sync did not rewrite it. Run a sync again, then stop and report.

## Regression checks

### REG-1: the hand-over checks still pass

After a later deploy, run the checks of [3. Hand over](deploy/hand-over.md) that the change can affect. On a first production deploy, the hand-over has just run, so skip REG-1. The Evaluation runs only in mode `none`; in mode `secret-header` the runner gets 403, so report that those runs remain open.

Expect each check to show its expected result.

If it fails: follow [When a deploy step fails](deploy/when-a-step-fails.md), and report any result that page does not describe.

### REG-2: the alarm count matches the reviewed diff

Before and after the deploy:

```bash
aws cloudwatch describe-alarms --region eu-west-1 --alarm-name-prefix Rag --query 'length(MetricAlarms)'
```

Expect the count after to be the count before, plus each alarm the reviewed diff adds. Every live alarm name starts with `RagIngestionStack-` or `RagRetrievalStack-`. The full list of 32 alarms assumes both sources and every optional alarm; a deploy with fewer sources has fewer.

If it fails: when the count is lower than the template defines, stop and report the missing names.

## Order

The checks run in this order on each release.

```mermaid
flowchart LR
  A[1. cdk diff in dev] --> B[2. Deploy to dev]
  B --> C[3. Run the checks]
  C --> D[4. Record the output]
  D --> E[5. Production through CI]
```

1. Run API-1 and FB-1 in dev. Stop if either shows a replace.
2. Deploy to dev, as [Update the dev account](deploy-dev-from-a-laptop.md) describes.
3. Wait about 15 minutes for the TLS policy, then run every check above.
4. Record the commands and the full output in the release ticket.
5. Deploy to production through GitLab CI, as [2. Deploy](deploy/deploy.md) describes, and run the checks again. The CI checks run in the pipeline itself.

## Related pages

- [3. Hand over](deploy/hand-over.md): the steps after the deploy.
- [Status and risks](system/status-and-risks.md): what is proven live and which risks are open.
- [Deployer guide](deployer-guide.md): the entry page of Deploy.

All pages: [docs home](index.md).
