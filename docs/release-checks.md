# Release checks

We run these checks on each deploy, after the checks in section 5 of the [deployer guide](deployer-guide.md), first in the dev account and then in
production. Each check says what to run, what you expect, and what to do if it fails. The
[system map](system/system-map.md#status-and-where-it-runs) says which checks already passed in dev.
The list of everything that must pass before Users get access is on [Checks before access opens](checks-before-access.md).

The checks cover these parts of the system:

| Area | What it checks |
|---|---|
| Query role IAM | Foundation models in 6 EU Regions; no DynamoDB `Scan` or `Query`; SystemStateTable actions limited by key |
| API endpoint and TLS | `REGIONAL` endpoint, TLS 1.2 or 1.3 only, access mode `BASIC` |
| Feedback emails | A thumbs-down sends 1 email to `OpsAlerts` |
| Identifiers in the metadata file | The `STRING_LIST` attribute `identifiers` |
| CI install and template hash | pnpm through Corepack; a hash check before the deploy |
| Regression | The deployer guide checks and the alarm list |

Set these names first. They match section 5 of the [deployer guide](deployer-guide.md).

```bash
RAG_BASE_URL="$(aws cloudformation describe-stacks --region eu-west-1 --stack-name RagRetrievalStack \
  --query "Stacks[0].Outputs[?starts_with(OutputKey,'QueryApiEndpoint')].OutputValue | [0]" --output text)"
QUERY_FN=$(aws lambda list-functions --region eu-west-1 \
  --query "Functions[?contains(FunctionName,'QueryFn')].FunctionName | [0]" --output text)
API_HOST="${RAG_BASE_URL#https://}"; API_HOST="${API_HOST%%/*}"; API_ID="${API_HOST%%.*}"
```

## Checks

Each check below has an id, which is the prefix of its heading. META-4 is not used. The must-pass checks are IAM-1, API-2 to API-4, FB-3 and META-1.

### IAM-1: a question answers with a citation

**Run:** The question of check 3 in section 5 of the [deployer guide](deployer-guide.md): `curl -sS -X POST -H 'Content-Type: application/json' -d '{"text":"<a question your indexed pages answer>"}' "${RAG_BASE_URL}query"`

**Expected:** `"refused":false` and at least 1 entry in `citations`. In mode `secret-header`, this call returns 403 `request/forbidden`: the Deployer asks the same question in Backstage.

**If it fails:** `AccessDenied` in the query Lambda log means the role misses a model ARN. Stop and report with the log line. `"refused":true` with no citations: ask a question copied from an indexed page.

### IAM-2: the query role lists only the allowed actions

**Run:** `ROLE=$(aws lambda get-function-configuration --region eu-west-1 --function-name "$QUERY_FN" --query Role --output text)`, then `aws iam list-role-policies --role-name "${ROLE##*/}"` and `aws iam get-role-policy --role-name "${ROLE##*/}" --policy-name <NAME>` for each name

**Expected:** The `bedrock:InvokeModel` statements name `foundation-model` ARNs in exactly 6 Regions: eu-north-1, eu-west-3, eu-south-1, eu-south-2, eu-west-1, eu-central-1. No `*` Region. No `dynamodb:Scan` and no `dynamodb:Query` (ADR-0024). On SystemStateTable the role has `BatchGetItem` on `source#<source>`, `GetItem` on `spend-stop` and `UpdateItem` on `count#*`, each with a `dynamodb:LeadingKeys` condition.

**If it fails:** A `*` Region, a `Scan` action, or any `Query` action means an old template is live. Stop and report: the deploy did not apply.

### IAM-3: the query log has no AccessDenied events

**Run:** After IAM-1, search the query log for denials: `aws logs filter-log-events --region eu-west-1 --log-group-name "/aws/lambda/$QUERY_FN" --filter-pattern AccessDenied --start-time $(( ($(date +%s) - 3600) * 1000 ))`

**Expected:** No events.

**If it fails:** An `InvokeModel` event on the embedding model is a defect: the role allows `foundation-model/*` in eu-west-1. Stop and report with the event.

**Tested:** the dev query log had no `AccessDenied` event in a 30-day window across 62 audited requests.

### API-1: the diff does not replace the REST API

**Run:** Before the deploy. In dev, run `pnpm exec cdk diff RagRetrievalStack`. In production, read the diff in the `deployment:review` job log.

**Expected:** `RestApi` is not shown as `[-/+]` or "replace". A change to `EndpointConfiguration`, `SecurityPolicy` or `EndpointAccessMode` shows as `[~]` (updated).

**If it fails:** A replace means a new API id and URL. Stop and report. Do not deploy.

### API-2: the API is regional with TLS 1.2 or 1.3

**Run:** After the deploy, wait about 15 min, then `aws apigateway get-rest-api --region eu-west-1 --rest-api-id "$API_ID" --query '{types:endpointConfiguration.types,policy:securityPolicy,mode:endpointAccessMode,status:apiStatus}'`

**Expected:** `types` is `["REGIONAL"]`, `policy` is `SecurityPolicy_TLS13_1_2_2021_06`, `mode` is `BASIC`, `status` is `AVAILABLE`.

**If it fails:** `status` is `UPDATING` after 30 min, or the update is refused: section 6 of the [deployer guide](deployer-guide.md).

### API-3: the API URL stays the same

**Run:** Read `RAG_BASE_URL` again and compare it with the value from before the deploy. The host `${API_ID}.execute-api.eu-west-1.amazonaws.com` must keep the same `API_ID`.

**Expected:** Same API id, so the URL is unchanged. The URL holds only the API id, the Region and the stage (AWS docs: Invoke REST APIs in API Gateway, https://docs.aws.amazon.com/apigateway/latest/developerguide/how-to-call-api.html).

**If it fails:** A different URL: set the new one as `rag.apiBaseUrl` in the Backstage `app-config.yaml` (see the Backstage plugin README, `frontend/packages/backstage-plugin-rag/README.md`, in the repository, not on this site) and report both values.

### API-4: TLS 1.1 is refused

**Run:** `curl -sS -o /dev/null --tlsv1.1 --tls-max 1.1 "${RAG_BASE_URL}query"`, then `curl -sS -o /dev/null -w '%{http_code}\n' --tlsv1.2 -X POST -H 'Content-Type: application/json' -d '{"text":" "}' "${RAG_BASE_URL}query"`

**Expected:** The first command fails at the handshake (a `curl` TLS error, no HTTP status). The second prints `400` in mode `none` (empty text, so no daily-cap unit is used). In mode `secret-header` it prints `403`, because the command sends no secret and the secret check runs first; the `403` also proves the API is reachable over TLS 1.2. A local `curl` build without TLS 1.1 also fails the first command: use `openssl s_client -tls1_1 -cipher 'DEFAULT@SECLEVEL=0' -servername "${API_HOST}" -connect "${API_HOST}:443" </dev/null` as a second check. Expected: "no peer certificate available" and "SSL handshake has read 7 bytes" (the server's refusal). OpenSSL 3 and 4 need `-cipher 'DEFAULT@SECLEVEL=0'`: without it they print "no protocols available" and send nothing to the server, so that output proves nothing.

**Tested:** on the dev API with OpenSSL 3.6.4, OpenSSL 4.0.3 and LibreSSL 3.3.6. TLS 1.2 connects.

**If it fails:** The first command gets an answer: the old policy is still live, so repeat API-2. The second fails: stop and report with the `curl -v` output.

### API-5: Backstage still gets an answer

**Run:** A User asks 1 question in Backstage.

**Expected:** Backstage shows an answer with at least 1 citation. The Backstage backend log shows no header-name error. Header case does not matter: the query Lambda finds each header case-insensitively (code: `header()` in `src/implementations/serving/lambda-handler.ts`), and API Gateway runs no header check of its own (no `requestParameters` in `infra/`).

**If it fails:** A `403` in mode `secret-header` points to a secret value that differs between Backstage and `ProxySecret`, not to header case. Stop and report with the backend log.

### FB-1: the diff keeps the feedback table and its stream

**Run:** Before the deploy. In dev, run `pnpm exec cdk diff RagIngestionStack RagRetrievalStack`. In production, read the diff in the `deployment:review` job log. Find `FeedbackTable` (in `RagRetrievalStack`, `infra/retrieval-stack.ts`).

**Expected:** `FeedbackTable` is not `[-/+]`. It has a `StreamSpecification`.

**If it fails:** A replace would delete feedback items. Stop and report. Do not deploy.

### FB-2: the ops topic has a confirmed email subscription

**Run:** `TOPIC=$(aws sns list-topics --region eu-west-1 --query "Topics[?contains(TopicArn,'OpsAlerts')].TopicArn | [0]" --output text)`, then `aws sns list-subscriptions-by-topic --region eu-west-1 --topic-arn "$TOPIC" --query 'Subscriptions[].[Protocol,Endpoint,SubscriptionArn]' --output text`

**Expected:** 1 `email` subscription with an ARN (not `PendingConfirmation`).

**If it fails:** `PendingConfirmation`: the Deployer confirms the email (section 4, step 9 of the [deployer guide](deployer-guide.md)). No email arrives until then.

### FB-3: a thumbs-down sends 1 email

**Run:** `TRACE=<traceId from an answered /query>`, then `curl -sS -X POST -H 'Content-Type: application/json' -d "{\"traceId\":\"$TRACE\",\"verdict\":\"down\",\"category\":\"outdated\",\"comment\":\"release check fb-3\"}" "${RAG_BASE_URL}feedback"`. Or run the Bruno collection in `bruno/rag-system` (`bru run --env dev`): request 9, `Feedback - thumbs down`, sends it with the `traceId` of request 1

**Expected:** In mode `none`, HTTP 200 or another 2xx. In mode `secret-header` this command prints `403`, because it sends no secret; the Bruno request sends it. In about 1 minute, 1 email arrives (seen in dev). [Feedback emails](RUNBOOK.md#feedback-emails) in the runbook describes its subject and body. Valid `category` keys: `not-factually-correct`, `outdated`, `missing-source`, `other` (`FEEDBACK_CATEGORIES`, `src/modules/interfaces/feedback.ts`). A 400 names the bad field.

**If it fails:** No email after 10 min: section 6 of the [deployer guide](deployer-guide.md).

### FB-4: a repeated thumbs-down sends a second email

**Run:** Send the same `curl` as FB-3 again, with the same `traceId` and `"verdict":"down"`. Wait 10 min.

**Expected:** A second email arrives, because the Pipe has 1 filter (`verdict = down`) and no repeat check (D-270).

**If it fails:** No second email: read the Pipe state and the DLQ (FB-5), then [Feedback emails](RUNBOOK.md#feedback-emails) in the runbook.

### FB-5: the feedback alarm and queue are clear

**Run:** `aws cloudwatch describe-alarms --region eu-west-1 --alarm-name-prefix RagRetrievalStack-FeedbackNotify --query 'MetricAlarms[].[AlarmName,StateValue]' --output text`, then `aws sqs get-queue-attributes --region eu-west-1 --queue-url <FeedbackNotifyDlq URL> --attribute-names ApproximateNumberOfMessages`

**Expected:** The alarm is `OK` (or `INSUFFICIENT_DATA` before the first call). The queue has `0` messages. Live alarm names are `<stack>-<logical id>-<suffix>`, so the command uses a prefix.

**If it fails:** `ALARM`: the `FeedbackNotifyDlqAlarm` row in the [runbook](RUNBOOK.md#alarms-audit), and section 6 of the [deployer guide](deployer-guide.md).

### META-1: no Knowledge Base document failed

**Run:** After the next sync (check 2 in section 5 of the [deployer guide](deployer-guide.md)): `aws cloudwatch describe-alarms --region eu-west-1 --alarm-name-prefix RagIngestionStack-S3VectorsKbKbIngestionFailureAlarm --query 'MetricAlarms[].StateValue' --output text`, then `aws bedrock-agent get-ingestion-job --region eu-west-1 --knowledge-base-id <KB_ID> --data-source-id <DS_ID> --ingestion-job-id <JOB_ID> --query 'ingestionJob.statistics'`

**Expected:** The alarm is `OK`. `numberOfDocumentsFailed` is `0`. The key is exact (AWS docs: IngestionJobStatistics, https://docs.aws.amazon.com/bedrock/latest/APIReference/API_agent_IngestionJobStatistics.html). In dev, `GetIngestionJob` on both data sources returns `numberOfDocumentsFailed`.

**If it fails:** `KbIngestionFailure` in `ALARM`, or failed documents above 0: section 6 of the [deployer guide](deployer-guide.md). One cause is that the Knowledge Base refuses the `STRING_LIST` attribute.

### META-2: the vector index has the expected mode

**Run:** `aws s3vectors get-index --region eu-west-1 --vector-bucket-name <BUCKET> --index-name <INDEX> --debug 2>&1 | grep -o '"indexMode":"[A-Z]*"'`

**Expected:** `"indexMode":"ENHANCED"`. AWS CLI 2.36.43 hides `indexMode` in its normal output, so read the raw reply with `--debug`.

**If it fails:** Any other mode, or a changed dimension or metric: stop and report. The dimension and the metric cannot change in place (`AGENTS.md`). The mode changes in place with the S3 Vectors `UpdateIndexMode` API (section 6 of the [deployer guide](deployer-guide.md)). It needs the `s3vectors:UpdateIndexMode` permission. It can set `ENHANCED` on any index, but `CLASSIC` only in a vector bucket created before the `ENHANCED` default took effect (S3 Vectors API reference).

### META-3: the metadata file holds the identifiers

**Run:** Pick 1 GitLab document that declares identifiers. Read its metadata file: `aws s3 cp s3://<CORPUS_BUCKET>/gitlab/<path>.metadata.json -`. The metadata file sits next to the document as `<file>.md.metadata.json`; list the prefix first to find a path.

**Expected:** The JSON has `identifiers` with a list of `kind#value` strings, at most 10. A document with no identifiers has no `identifiers` key.

**If it fails:** No `identifiers` key on a document that declares them: the last sync did not rewrite it. Run a sync again, then stop and report.

### CI-1: the pipeline installs pnpm through Corepack

**Run:** Read the log of the pipeline run, in the install step.

**Expected:** The log shows the pnpm version from Corepack: `12.11.2` (the `packageManager` pin in `package.json`). No `get.pnpm.io` download.

**If it fails:** A Corepack hash error means the pinned hash does not match. Stop and report: `package.json` would need a change.

### CI-2: the review job writes the template hash

**Run:** Open the review job artifact `deployment-review.json`.

**Expected:** The file has `templatesSha256`: 64 hex characters.

**If it fails:** No such key: the job ran an old revision. Run section 4, step 4 of the [deployer guide](deployer-guide.md) again.

### CI-3: the deploy job passes the hash check

**Run:** Run the deploy job after the review job, on the same revision.

**Expected:** The hash check passes. The job does not print "the synthesized templates differ from the reviewed templates". The hash in CI matches the local hash `[VERIFY: needs a CI run]`.

**If it fails:** A refusal means the templates changed: run the review job again and approve the new diff. A refusal on an unchanged revision means CI output is not repeatable. Stop and report with both hashes.

### REG-1: the deployer guide checks still pass

**Run:** After a later deploy, the checks of section 5 in the [deployer guide](deployer-guide.md) that the change can affect. Checks 8 and 10 run in mode `none` only; in mode `secret-header` the runner gets 403, so report that those runs remain open. On a first production deploy, section 5 has just run, so skip REG-1.

**Expected:** Each check shows its "Worked when" result.

**If it fails:** Follow section 6 of the [deployer guide](deployer-guide.md). Report any result that page does not describe.

### REG-2: the alarm count matches the reviewed diff

**Run:** Before and after the deploy: `aws cloudwatch describe-alarms --region eu-west-1 --alarm-name-prefix Rag --query 'length(MetricAlarms)'`

**Expected:** The count after is the count before, plus each alarm the reviewed diff adds. Every live alarm name starts with `RagIngestionStack-` or `RagRetrievalStack-`. The full list of 32 alarms assumes both sources and every optional alarm; a deploy with fewer sources has fewer.

**If it fails:** A count lower than the template defines: stop and report the missing names.

## Order

```mermaid
flowchart LR
  A[1. cdk diff in dev] --> B[2. Deploy to dev]
  B --> C[3. Run the checks]
  C --> D[4. Record the output]
  D --> E[5. Production through CI]
```

1. Run API-1 and FB-1 in dev. Stop if either shows a replace.
2. Deploy to dev ([Deploy to a dev account from a laptop](deploy-dev-from-a-laptop.md)).
3. Wait about 15 min for the TLS policy. Run every check above.
4. Record the commands and the full output in the release ticket.
5. Deploy to production through GitLab CI (section 4 of the [deployer guide](deployer-guide.md)). Run the checks again. CI-1 to CI-3
   run in the pipeline itself.

All pages: [docs home](index.md).
