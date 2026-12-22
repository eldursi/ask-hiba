# Probe recipes

In order to see how the system behaves before and after a change, a Developer runs the commands below on the dev deployment, and each one shows a failure on purpose. The [failure modes](system/failure-modes.md) page names each failure and cites its probe by an id from R0 to R14. R8 and R10 are not used, and the ids keep their numbers so that those citations stay valid.

We run these probes against the dev account only. Every question that passes the Spend stop check counts 1 against the Daily question cap (including Refusals), and a question that reaches the model also costs model tokens. A probe that changes state ends with its restore step.

The sync probes R4 to R7 need a configured source or the dev source mock (context `sourceMock=true`), which is an HTTP API with fixed data that stands in for GitLab and Confluence. A dev deploy with no source creates no sync step functions (ImportSource and IndexSource), so `SYNC_SM` in R0 resolves to `None` and R4 to R6 cannot run. R7 then shows nothing either, because every answer already reports a stale index.

## R0 Setup

We run this once per shell. In a dev branch copy, set `$INGESTION_STACK`, `$RETRIEVAL_STACK` and `$AUDIT_LOG_GROUP` first, as [One copy per branch](deploy-dev-from-a-laptop.md#one-copy-per-branch) shows; the lines below give the fixed names when they are unset. It reads the API address and the resource names from the stacks.

```bash
export AWS_REGION=eu-west-1
INGESTION_STACK=${INGESTION_STACK:-RagIngestionStack}
RETRIEVAL_STACK=${RETRIEVAL_STACK:-RagRetrievalStack}
AUDIT_LOG_GROUP=${AUDIT_LOG_GROUP:-/rag/audit-retrieval}
res() { aws cloudformation describe-stack-resources --stack-name "$1" \
  --query "StackResources[?ResourceType=='$2' && starts_with(LogicalResourceId,'$3')].PhysicalResourceId | [0]" --output text; }
API="$(aws cloudformation describe-stacks --stack-name "$RETRIEVAL_STACK" \
  --query "Stacks[0].Outputs[?starts_with(OutputKey,'QueryApiEndpoint')].OutputValue | [0]" --output text)"
STATE="$(res "$INGESTION_STACK" AWS::DynamoDB::Table FreshnessTable)"   # SystemStateTable; the CDK id stays FreshnessTable
GITLAB_SECRET="$(res "$INGESTION_STACK" AWS::SecretsManager::Secret GitlabToken)"
SYNC_SM="$(res "$INGESTION_STACK" AWS::StepFunctions::StateMachine ImportSourceMachine)"   # input {"source":"gitlab"}; its index request starts IndexSource
OPS_TOPIC="$(res "$INGESTION_STACK" AWS::SNS::Topic OpsAlerts)"
WATCHER_FN="$(res "$RETRIEVAL_STACK" AWS::Lambda::Function CostControlBudgetWatcher)"
BUDGET_TOPIC="$(res "$RETRIEVAL_STACK" AWS::SNS::Topic CostControlBudgetAlarmTopic)"
ACCOUNT="$(aws sts get-caller-identity --query Account --output text)"
TODAY="$(date -u +%F)"
# One question: $1 is the JSON body, the rest goes to curl.
q() { local body="$1"; shift; curl -sS -w ' HTTP %{http_code}\n' -X POST "${API}query" \
  -H 'content-type: application/json' -d "$body" "$@"; }
audit() { aws logs tail $AUDIT_LOG_GROUP --since 10m --format short; }
```

## R1 100-question burst

In order to see which limit stops a burst of questions, we send 100 questions in parallel and count the status codes. The burst tests the API Gateway stage throttle, the query Lambda reserved concurrency and the Daily question cap (`dailyCap` in the [configuration reference](deploy/configuration-reference.md)).

```bash
seq 100 | xargs -P 20 -I{} curl -s -o /dev/null -w '%{http_code}\n' -X POST "${API}query" \
  -H 'content-type: application/json' \
  -d '{"text":"How do I request annual leave?"}' | sort | uniq -c
```

The first calls return `200`. A call over the stage throttle returns `429` (`request/rate-limited`), and a call over the Daily question cap returns `429` (`cost/over-cap`). Any `5xx` points at reserved Lambda concurrency or Bedrock throttling.

| Status | Meaning |
|---|---|
| `200` | An answer or a Refusal |
| `429` | Stage throttle (`request/rate-limited`), or Daily question cap once the count reaches `dailyCap` (`cost/over-cap`) |
| any `5xx` | All reserved Lambda slots are busy, or Bedrock throttles the model call |

The command prints only status codes, so it cannot tell the 2 kinds of `429` apart. The stage throttle writes no audit record, while the Daily question cap writes 1 per `cost/over-cap` response. Run `audit` after the burst and count the records with `errorKind` `cost/over-cap`; the remaining `429` responses came from the stage throttle.

## R2 DynamoDB conditional failure on a seeded counter

In order to check that the next question returns `429` `cost/over-cap`, we fill the daily counter to the cap. We use an isolated dev account and stop all other query traffic for the whole probe and restore. We confirm the account and the deployed `dailyCap` before we start, and we do not run the probe across 00:00 UTC. A concurrent request or a UTC date change makes the saved counter unsafe to restore. If any command fails, we stop and restore the saved item before we allow query traffic again.

1. Read the existing item into a private temporary file. Check that the command succeeds before you continue.

   ```bash
   umask 077
   R2_BACKUP=$(mktemp "${TMPDIR:-/tmp}/rag-counter.XXXXXXXX")
   aws dynamodb get-item --table-name "$STATE" --consistent-read \
     --key "{\"pk\":{\"S\":\"count#$TODAY\"}}" --query Item --output json > "$R2_BACKUP"
   cat "$R2_BACKUP"  # An absent item is null. Keep this file until the restore is verified.
   ```

2. Set `DEV_DAILY_CAP` to the deployed dev cap. Seed the counter at that value, then ask one question. Check that `TODAY` is still the current UTC date. The response must be 429 with `cost/over-cap`.

   ```bash
   aws dynamodb put-item --table-name "$STATE" \
     --item "{\"pk\":{\"S\":\"count#$TODAY\"},\"count\":{\"N\":\"$DEV_DAILY_CAP\"}}"
   q '{"text":"How do I request annual leave?"}'
   ```

3. Restore the original item from the file. If the file contains `null`, delete the seeded item instead. Read the counter again and compare it with the saved file. Only then remove the file and resume traffic.

   ```bash
   if [ "$(cat "$R2_BACKUP")" = "null" ]; then
     aws dynamodb delete-item --table-name "$STATE" --key "{\"pk\":{\"S\":\"count#$TODAY\"}}"
   else
     aws dynamodb put-item --table-name "$STATE" --item "file://$R2_BACKUP"
   fi
   aws dynamodb get-item --table-name "$STATE" --consistent-read \
     --key "{\"pk\":{\"S\":\"count#$TODAY\"}}" --query Item --output json
   ```

A record with `errorKind` `cost/over-cap` puts the cap-reached alarm (`ObservabilityCapReachedAlarm`) into alarm, because that alarm counts 1 such record.

## R3 A Budgets notification

In order to check that the Spend stop closes answering, invoke the Budget watcher Lambda with a simulated Budgets notification, confirm `429` `cost/spend-stop`, then clear the item and remove the temp files:

```bash
printf '{"Records":[{"EventSource":"aws:sns","Sns":{"TopicArn":"%s","Message":"AWS Budget Notification November 18, 2026\\nAWS Account %s\\nYou have exceeded the budgeted amount for budget: probe."}}]}' \
  "$BUDGET_TOPIC" "$ACCOUNT" > budget-event.json
aws lambda invoke --function-name "$WATCHER_FN" --cli-binary-format raw-in-base64-out \
  --payload file://budget-event.json watcher-out.json
q '{"text":"How do I request annual leave?"}'      # expect HTTP 429, kind cost/spend-stop; CostControlSpendStopSetAlarm fires
aws dynamodb delete-item --table-name "$STATE" --key '{"pk":{"S":"spend-stop"}}'
rm -f budget-event.json watcher-out.json
```

Expect `watcher-out.json` to show the stop engaged, `q` to return `HTTP 429` with `cost/spend-stop`, and a second `q` after the delete to return `HTTP 200`.

The same command has 2 variants:

- Replace `AWS Budget Notification` with other text. The Budget watcher declines and logs `budget-notification-not-engaged` ([cost page](system/cost.md#what-the-limits-do-not-cover)).
- Replace the topic ARN. The Budget watcher declines (failure [S9](system/failure-modes.md#s9-a-confused-deputy-publishes-to-the-budget-topic)).

## R4 A bad token

In order to see how an import ends when the token is invalid, write an invalid GitLab token via a file (never on the command line) and start `ImportSource`:

```bash
umask 077; printf '{"token":"glpat-invalid-probe"}' > bad-token.json
aws secretsmanager put-secret-value --secret-id "$GITLAB_SECRET" --secret-string file://bad-token.json
rm -P bad-token.json
aws stepfunctions start-execution --state-machine-arn "$SYNC_SM" --name "probe-badtoken-$(date +%s)" \
  --input '{"source":"gitlab"}'
```

Expect every child execution to return `failed` with `ListingUnavailable` (no importer Lambda fails), `ImportSource` to release `lock#gitlab` immediately and end in `ImportFailed`, one "RAG sync: import failed" (`ListingUnavailable`) email, and `GitLabImportStaleProjectAlarm` in `ALARM` while `GitLabImportErrorsAlarm` stays `OK`. Confluence is unaffected.

Restore the real token via [Put a token into its secret](sources-and-tokens.md#put-a-token-into-its-secret) and confirm the next run succeeds.

## R5 Concurrent runs

In order to check that the second run of a source stops, we start 2 runs of the same source.

```bash
aws stepfunctions start-execution --state-machine-arn "$SYNC_SM" --name "probe-a-$(date +%s)" --input '{"source":"gitlab"}'
sleep 10
aws stepfunctions start-execution --state-machine-arn "$SYNC_SM" --name "probe-b-$(date +%s)" --input '{"source":"gitlab"}'
```

Run B ends at `Skipped` and sends no email, because run A still runs and owns `lock#gitlab`.

## R6 An expired source lock

In order to check that the next run takes over an expired lock, we write an expired lock for the source. The record needs the name and the ARN of an ImportSource execution that has ended, for example an earlier R5 run. A record without `executionArn` makes `AcquireSourceLock`, the step that takes ownership of the source, fail, because `safeToRecover` in `source-lock.ts` reads it, so the run then ends in `ImportFailed` and not in a recovery.

```bash
OLD_NAME=<name of an ended ImportSource execution>
OLD_ARN=<its execution ARN>
aws dynamodb put-item --table-name "$STATE" --condition-expression 'attribute_not_exists(pk)' --item \
  "{\"pk\":{\"S\":\"lock#gitlab\"},\"lockOwner\":{\"S\":\"import#$OLD_NAME\"},\"executionArn\":{\"S\":\"$OLD_ARN\"},\"lockExpiresAt\":{\"S\":\"2026-01-01T00:00:00Z\"},\"acquiredAt\":{\"S\":\"2025-12-31T11:30:00Z\"}}"
aws stepfunctions start-execution --state-machine-arn "$SYNC_SM" --name "probe-expired-$(date +%s)" --input '{"source":"gitlab"}'
```

The ImportSource run that held the lock has ended and the lock's expiry plus the 960 s allowance for outstanding importers has passed (the value is in `SYNC_TIMING` in `infra/constructs/sync-timing.ts`), so `AcquireSourceLock` takes the lock over with a single conditional write, which we have not yet seen in a run of this probe. We then repeat the probe with `lockExpiresAt` an hour in the future, and the run ends in `Skipped`.

To restore, delete `lock#gitlab` only while `lockOwner` is still `import#$OLD_NAME` (`--condition-expression 'lockOwner = :o'`).

<a id="r7-a-last-complete-sync-older-than-48-h"></a>
## R7 A last complete sync older than the stale warning age

In order to check that answers report a stale index (older than `indexWarnAfterHours`, [configuration reference](deploy/configuration-reference.md#optional-context-keys)), we write an old last complete sync.

```bash
aws dynamodb get-item --table-name "$STATE" --key '{"pk":{"S":"source#gitlab"}}' > last-sync-backup.json
aws dynamodb put-item --table-name "$STATE" --item \
  '{"pk":{"S":"source#gitlab"},"snapshotCapturedAt":{"S":"2026-11-15T03:00:00Z"},"indexedAt":{"S":"2026-11-15T03:30:00Z"},"jobId":{"S":"probe"},"partial":{"BOOL":false}}'
q '{"text":"How do I request annual leave?"}'      # 200, index.stale true
```

A variant sets `snapshotCapturedAt` to a future date. The age is then unknown, and the answer carries `index.updatedAt: null` and `stale: true`.

To restore, put the item from `last-sync-backup.json` back, or let the next good sync overwrite it.

## R9 Requests the API rejects

In order to check which requests the query API rejects before they reach the query Lambda, we send requests that it must reject, each with its expected status.

```bash
q '{"text":"hi"}' -H 'Origin: https://evil.example'             # 403 request/disallowed-origin
curl -sS -X POST "${API}query" -H 'content-type: text/plain' -d 'hi'   # 415
q '{bad'                                                           # 400 invalid JSON body
q "{\"text\":\"$(head -c 5000 /dev/zero | tr '\0' a)\"}"           # 400 text exceeds 4000 characters
curl -sS -X POST "${API}query" -H 'content-type: application/json' -d '{"text":" "}'    # 400 missing required field: text
q '{"text":"How do I request annual leave?"}'         # repeated request: run twice
q '{"text":"How do I request annual leave?"}'         # 2 audit records, and the Daily question cap counts 2
audit
```

## R11 GitLab content fixtures

In order to see how document import handles a large file, a file that is not UTF-8 and a metadata file over 1 KB, we commit these 3 files to a real test project that is on the import list and then start one ImportSource run (the start-execution command in R5, without the second run). This needs a valid token, which dev does not have.

```bash
head -c 1100000 /dev/urandom | base64 > big.md                       # a large file: written, no size cap (D4.1)
printf '# Caf\xe9\n\nLatin-1 body.\n' > latin1.md                     # not UTF-8: held back (D4.2)
{ printf -- '---\ntitle: '; head -c 1100 /dev/zero | tr '\0' t; printf '\n---\n# Long title\n'; } > long-title.md   # metadata file over 1 KB (D5.1)
```

The ids D4.1, D4.2 and D5.1 in the comments name the failures that each file shows. To see what each failure means for users and what to do about it, read the [document path failures](system/failure-modes-document-path.md).

## R12 SNS subscription check

In order to check that `OpsAlerts` has a confirmed email subscription, list its subscriptions:

```bash
aws sns list-subscriptions-by-topic --topic-arn "$OPS_TOPIC" \
  --query 'Subscriptions[].[Protocol,SubscriptionArn]' --output text
```

Expect an `email` subscription with a subscription ARN; `PendingConfirmation` means no alarm reaches anyone (failure [O1](system/failure-modes.md#o1-the-ops-email-subscription-is-not-confirmed)).

## R13 Alarm state

In order to see which alarms are firing, list alarms in `ALARM`:

```bash
aws cloudwatch describe-alarms --state-value ALARM --query 'MetricAlarms[].AlarmName' --output text
```

Expect no output on a healthy account (aside from a source freshness alarm before the first completed sync).

## R14 Account concurrency

In order to check that the account allows the reserved concurrency, read its Lambda concurrency limit:

```bash
aws lambda get-account-settings --query 'AccountLimit.[ConcurrentExecutions,UnreservedConcurrentExecutions]'
```

Expect `ConcurrentExecutions`, the account limit, to be at least the minimum in [Check the AWS account](deploy/prepare.md#check-the-aws-account) (20 + each importer's `concurrency` from the [configuration reference](deploy/configuration-reference.md#import-rate-and-concurrency) + 100 unreserved, as the [AWS Lambda concurrency docs](https://docs.aws.amazon.com/lambda/latest/dg/configuration-concurrency.html) require). Before a first deploy, check `UnreservedConcurrentExecutions` against that minimum so existing reservations from other workloads are accounted for. On an already-deployed account, HIBA's reservations are already deducted from `UnreservedConcurrentExecutions`, so confirm `UnreservedConcurrentExecutions` stays at least 100. An account below the minimum fails stack creation. We have not yet run this probe in the production account.

## Deploy and cost checks

In order to check the failures that a deploy or the cost setup can meet, run the commands below. To see the symptoms and fixes of a failed deploy, read [When a deploy step fails](deploy/when-a-step-fails.md) for production or [Set up a new dev account](new-dev-account.md) for dev.

| What it shows | Command | Result |
|---|---|---|
| A Legacy model stops the deploy | `MODEL_PROFILE_ID=<legacy profile> ./scripts/deploy-dev.sh --checks` | The lifecycle check is a FAIL. The model probe catches a model that Bedrock refuses. |
| An existing Cost Anomaly monitor | `./scripts/deploy-dev.sh --checks` without `anomalyMonitorArn`, in an account that holds an AWS-services monitor | The anomaly check is a FAIL and prints the fix |
| A non-EU model ARN stops synth | `MODEL_ARN=<us. profile> ./scripts/deploy-dev.sh` | Synth throws, so the deploy cannot start |
| The approval prompt with no terminal | `./scripts/deploy-dev.sh --deploy` from a non-interactive shell | The deploy waits at the prompt or stops |
| No source configured | Deploy without `gitlabProjects`, then `pnpm run quick-check` | Every response says `updatedAt: null` and `stale: true` |
| A setting that cannot change in place | `./scripts/deploy-dev.sh` (preview) after the change | `cdk diff` shows the replacement |
| Model invocation logging | `aws bedrock get-model-invocation-logging-configuration` before and after a deploy with `invocationLogging=on` | The deploy replaces the account's configuration |
| The cost tag | `aws ce list-cost-allocation-tags --tag-keys project --region us-east-1` | `Active`, or the budgets match nothing |

We have not yet run the approval prompt row in a new account.

### Where the checks live

| Check | Where it lives |
|---|---|
| The approval prompt | `APPROVAL` in `scripts/deploy-dev.sh` |
| The model checks and the anomaly check | `pre_deploy_checks` in `deploy-dev.sh`; `AnomalySubscription` in `infra/constructs/cost-control-construct.ts` |
| The EU model check | `assertEuModelArn` in `infra/config.ts`; `tests/architecture/region.architecture.test.ts`, `infra/model-region-check.test.ts` |
| Settings that cannot change in place | `AGENTS.md`, "Cannot change in place" |
| Model invocation logging | `infra/constructs/invocation-logging-construct.ts` |
