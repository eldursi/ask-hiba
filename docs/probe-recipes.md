# Probe recipes

This page holds the commands that show a failure on purpose on the dev deployment, so that a Developer can check how the system behaves before and after a change. The [failure modes](system/failure-modes.md) page names each failure and cites its probe by an id from R0 to R14. The numbers R8 and R10 are not used, and the ids keep their numbers so that those citations stay valid.

We run these probes against the dev account only. Every question that passes the Spend stop check uses 1 of the daily allowance, a refusal included, and a question that reaches the model also costs model tokens. A probe that changes state ends with its restore step.

The sync probes R4 to R7 need a configured source or the dev source mock (context `sourceMock=true`). A dev deploy with no source creates no sync machines, so `SYNC_SM` in R0 resolves to `None` and R4 to R6 cannot run. R7 then proves nothing either, because every answer already reports a stale index.

## R0 Setup

We run this once per shell. It reads the API address and the resource names from the stacks.

```bash
export AWS_REGION=eu-west-1
res() { aws cloudformation describe-stack-resources --stack-name "$1" \
  --query "StackResources[?ResourceType=='$2' && starts_with(LogicalResourceId,'$3')].PhysicalResourceId | [0]" --output text; }
API="$(aws cloudformation describe-stacks --stack-name RagRetrievalStack \
  --query "Stacks[0].Outputs[?starts_with(OutputKey,'QueryApiEndpoint')].OutputValue | [0]" --output text)"
STATE="$(res RagIngestionStack AWS::DynamoDB::Table FreshnessTable)"   # SystemStateTable; the CDK id stays FreshnessTable
GITLAB_SECRET="$(res RagIngestionStack AWS::SecretsManager::Secret GitlabToken)"
SYNC_SM="$(res RagIngestionStack AWS::StepFunctions::StateMachine ImportSourceMachine)"   # input {"source":"gitlab"}; its index request starts IndexSource
OPS_TOPIC="$(res RagIngestionStack AWS::SNS::Topic OpsAlerts)"
WATCHER_FN="$(res RagRetrievalStack AWS::Lambda::Function CostControlBudgetWatcher)"
BUDGET_TOPIC="$(res RagRetrievalStack AWS::SNS::Topic CostControlBudgetAlarmTopic)"
ACCOUNT="$(aws sts get-caller-identity --query Account --output text)"
TODAY="$(date -u +%F)"
# One question: $1 is the JSON body, the rest goes to curl.
q() { local body="$1"; shift; curl -sS -w ' HTTP %{http_code}\n' -X POST "${API}query" \
  -H 'content-type: application/json' -d "$body" "$@"; }
audit() { aws logs tail /rag/audit-retrieval --since 10m --format short; }
```

## R1 100-question burst

This probe shows the stage throttle, the reserved concurrency and the daily question cap.

```bash
seq 100 | xargs -P 20 -I{} curl -s -o /dev/null -w '%{http_code}\n' -X POST "${API}query" \
  -H 'content-type: application/json' \
  -d '{"text":"How do I request annual leave?"}' | sort | uniq -c
```

The first calls return 200. A call over the stage throttle returns a rate-limit refusal, and a call over the daily cap returns a cost refusal. Any 5xx points at the Lambda limit or at generation.

| Status | Meaning |
|---|---|
| `200` | An answer or a refusal |
| `429` | The stage throttle (`request/rate-limited`), or the daily cap once the count reaches the deployed `dailyCap` (`cost/over-cap`) |
| any `5xx` | All reserved Lambda slots are busy, or Bedrock throttles the model call |

The command prints only status codes, so it cannot tell the 2 kinds of 429 apart. The stage throttle writes no audit record, while the cap writes 1 per refusal. Therefore we run `audit` after the burst and count the records with `errorKind` `cost/over-cap`. The other 429 responses came from the stage throttle.

## R2 DynamoDB conditional failure on a seeded counter

This probe fills the daily counter to the cap and checks that the next question gets the cost refusal. We use an isolated dev account and stop all other query traffic for the whole probe and restore. We confirm the account and the deployed `dailyCap` before we start, and we do not run the probe across 00:00 UTC. A concurrent request or a UTC date change makes the saved counter unsafe to restore. If any command fails, we stop and restore the saved item before we allow query traffic again.

1. Read the existing item into a private temporary file. Check that the command succeeds before you continue.

   ```bash
   umask 077
   R2_BACKUP=$(mktemp "${TMPDIR:-/tmp}/rag-counter.XXXXXXXX")
   aws dynamodb get-item --table-name "$STATE" --consistent-read \
     --key "{\"pk\":{\"S\":\"count#$TODAY\"}}" --query Item --output json > "$R2_BACKUP"
   cat "$R2_BACKUP"  # An absent item is null. Keep this file until the restore is verified.
   ```

2. Set `DEV_DAILY_CAP` to the deployed dev cap. Seed the counter at that value, then ask 1 question. Check that `TODAY` is still the current UTC date. The response must be 429 with `cost/over-cap`.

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

This probe invokes the Budget watcher directly with a made-up SNS record and checks that the Spend stop closes answering.

```bash
printf '{"Records":[{"EventSource":"aws:sns","Sns":{"TopicArn":"%s","Message":"AWS Budget Notification November 18, 2026\\nAWS Account %s\\nYou have exceeded the budgeted amount for budget: probe."}}]}' \
  "$BUDGET_TOPIC" "$ACCOUNT" > budget-event.json
aws lambda invoke --function-name "$WATCHER_FN" --cli-binary-format raw-in-base64-out \
  --payload file://budget-event.json watcher-out.json
q '{"text":"How do I request annual leave?"}'      # 429, kind cost/spend-stop; CostControlSpendStopSetAlarm
aws dynamodb delete-item --table-name "$STATE" --key '{"pk":{"S":"spend-stop"}}'   # restore (operations page, Spend stop)
```

2 variants use the same command:

- Replace `AWS Budget Notification` with other text. The Budget watcher declines and logs `budget-notification-not-engaged`. This is the case where AWS changes the wording of its message ([cost page](system/cost.md#what-the-limits-do-not-cover)).
- Replace the topic ARN. The Budget watcher declines, which shows the check against a confused deputy (security row S9).

## R4 A bad token

This probe puts an invalid GitLab token into its secret and starts an import. We write the bad value to a file and never put it on the command line.

```bash
umask 077; printf '{"token":"glpat-invalid-probe"}' > bad-token.json
aws secretsmanager put-secret-value --secret-id "$GITLAB_SECRET" --secret-string file://bad-token.json
rm -P bad-token.json
aws stepfunctions start-execution --state-machine-arn "$SYNC_SM" --name "probe-badtoken-$(date +%s)" \
  --input '{"source":"gitlab"}'
```

No project can be listed, so every child returns `failed` with `ListingUnavailable`, and no importer Lambda fails. ImportSource then releases the source lock at once, with no wait, sends 1 email ("RAG sync: import failed", error `ListingUnavailable`) and ends in `ImportFailed`. `GitLabImportStaleProjectAlarm` goes into alarm, and `GitLabImportErrorsAlarm` does not. Confluence runs in its own execution and is not affected. Afterwards `lock#gitlab` is absent.

Restore: put the real token back as [Put a token into its secret](sources-and-tokens.md#put-a-token-into-its-secret) describes.

## R5 Concurrent runs

This probe starts 2 runs of the same source and checks that the second one stops.

```bash
aws stepfunctions start-execution --state-machine-arn "$SYNC_SM" --name "probe-a-$(date +%s)" --input '{"source":"gitlab"}'
sleep 10
aws stepfunctions start-execution --state-machine-arn "$SYNC_SM" --name "probe-b-$(date +%s)" --input '{"source":"gitlab"}'
```

Run B ends at `Skipped` and sends no email, because run A still runs and owns `lock#gitlab`.

## R6 An expired source lock

This probe writes an expired lock and checks that the next run takes it over. The record needs the name and the ARN of an ImportSource execution that has ended, for example an earlier R5 run. A record without `executionArn` makes `AcquireImport` fail, because `safeToRecover` in `source-lock.ts` reads it, so the run then ends in `ImportFailed` and not in a recovery.

```bash
OLD_NAME=<name of an ended ImportSource execution>
OLD_ARN=<its execution ARN>
aws dynamodb put-item --table-name "$STATE" --condition-expression 'attribute_not_exists(pk)' --item \
  "{\"pk\":{\"S\":\"lock#gitlab\"},\"lockOwner\":{\"S\":\"import#$OLD_NAME\"},\"executionArn\":{\"S\":\"$OLD_ARN\"},\"lockExpiresAt\":{\"S\":\"2026-01-01T00:00:00Z\"},\"acquiredAt\":{\"S\":\"2025-12-31T11:30:00Z\"}}"
aws stepfunctions start-execution --state-machine-arn "$SYNC_SM" --name "probe-expired-$(date +%s)" --input '{"source":"gitlab"}'
```

The owner execution has ended and the expiry plus 960 s has passed, so `AcquireImport` takes the record over with 1 conditional write `[VERIFY]`. We then repeat the probe with `lockExpiresAt` 1 hour in the future, and the run ends in `Skipped`.

Restore: delete `lock#gitlab` only while `lockOwner` is still `import#$OLD_NAME` (`--condition-expression 'lockOwner = :o'`).

## R7 A last complete sync older than 48 h

This probe writes an old last complete sync and checks that answers report a stale index.

```bash
aws dynamodb get-item --table-name "$STATE" --key '{"pk":{"S":"source#gitlab"}}' > last-sync-backup.json
aws dynamodb put-item --table-name "$STATE" --item \
  '{"pk":{"S":"source#gitlab"},"snapshotCapturedAt":{"S":"2026-11-15T03:00:00Z"},"indexedAt":{"S":"2026-11-15T03:30:00Z"},"jobId":{"S":"probe"},"partial":{"BOOL":false}}'
q '{"text":"How do I request annual leave?"}'      # 200, index.stale true
```

A variant sets `snapshotCapturedAt` to a future date. The age is then unknown, and the answer carries `index.updatedAt: null` and `stale: true`.

Restore: put the item from `last-sync-backup.json` back, or let the next good sync overwrite it.

## R9 API entry probes

These probes send requests that the API entry must reject, each with its expected status.

```bash
q '{"text":"hi"}' -H 'Origin: https://evil.example'             # 403 request/disallowed-origin
curl -sS -X POST "${API}query" -H 'content-type: text/plain' -d 'hi'   # 415
q '{bad'                                                           # 400 invalid JSON body
q "{\"text\":\"$(head -c 5000 /dev/zero | tr '\0' a)\"}"           # 400 text exceeds 4000 characters
curl -sS -X POST "${API}query" -H 'content-type: application/json' -d '{"text":" "}'    # 400 missing required field: text
q '{"text":"How do I request annual leave?"}'         # repeated request: run twice
q '{"text":"How do I request annual leave?"}'         # 2 audit records, 2 allowances
audit
```

## R11 GitLab content fixtures

These fixtures need a real allowlisted test project and a valid token, which dev does not have. We commit each file, then run R5.

```bash
head -c 1100000 /dev/urandom | base64 > big.md                       # a large file: written, no size cap (D4.1)
printf '# Caf\xe9\n\nLatin-1 body.\n' > latin1.md                     # not UTF-8: held back (D4.2)
{ printf -- '---\ntitle: '; head -c 1100 /dev/zero | tr '\0' t; printf '\n---\n# Long title\n'; } > long-title.md   # metadata file over 1 KB (D5.1)
```

## R12 SNS subscription check

This probe checks that the alert topic has a confirmed subscription.

```bash
aws sns list-subscriptions-by-topic --topic-arn "$OPS_TOPIC" \
  --query 'Subscriptions[].[Protocol,SubscriptionArn]' --output text
```

`PendingConfirmation` in place of an ARN means that no alarm reaches anyone (row O1).

## R13 Alarm state

This probe lists the alarms that are in the ALARM state.

```bash
aws cloudwatch describe-alarms --state-value ALARM --query 'MetricAlarms[].AlarmName' --output text
```

## R14 Account concurrency

This probe reads the Lambda concurrency limit of the account.

```bash
aws lambda get-account-settings --query 'AccountLimit.[ConcurrentExecutions,UnreservedConcurrentExecutions]'
```

The stacks reserve 20 instances for the query Lambda and, for each importer, its `concurrency` setting, which is 1 by default. Lambda refuses a reservation that leaves fewer than 100 instances unreserved ([AWS docs](https://docs.aws.amazon.com/lambda/latest/dg/configuration-concurrency.html)). Therefore the account limit must be at least 20, plus the concurrency of each importer, plus 100, which is 122 with the defaults. An account below that fails to create the stacks. [VERIFY: run this in the production account.]

## Deploy and cost checks

These commands show the failures that a deploy or the cost setup can meet. The deploy pages hold the symptoms and the fixes: [When a deploy step fails](deploy/when-a-step-fails.md) for production and [Set up a new dev account](new-dev-account.md) for dev.

| What it shows | Command | Result |
|---|---|---|
| A Legacy model stops the deploy | `MODEL_PROFILE_ID=<legacy profile> ./scripts/deploy-dev.sh --checks` | The lifecycle check is a FAIL. The model probe catches a model that Bedrock refuses. |
| An existing Cost Anomaly monitor | `./scripts/deploy-dev.sh --checks` without `anomalyMonitorArn`, in an account that holds an AWS-services monitor | The anomaly check is a FAIL and prints the fix |
| A non-EU model ARN stops synth | `MODEL_ARN=<us. profile> ./scripts/deploy-dev.sh` | Synth throws, so the deploy cannot start |
| The approval prompt with no terminal | `./scripts/deploy-dev.sh --deploy` from a non-interactive shell | The deploy waits at the prompt or stops. Nobody has proved this live in a new account. |
| No source configured | Deploy without `gitlabProjects`, then `pnpm run quick-check` | Every response says `updatedAt: null` and `stale: true` |
| A setting that cannot change in place | `./scripts/deploy-dev.sh` (preview) after the change | `cdk diff` shows the replacement |
| Model invocation logging | `aws bedrock get-model-invocation-logging-configuration` before and after a deploy with `invocationLogging=on` | The deploy replaces the account's configuration |
| The cost tag | `aws ce list-cost-allocation-tags --tag-keys project --region us-east-1` | `Active`, or the budgets match nothing |

| Check | Where it lives |
|---|---|
| The approval prompt | `APPROVAL` in `scripts/deploy-dev.sh` |
| The model checks and the anomaly check | `pre_deploy_checks` in `deploy-dev.sh`; `AnomalySubscription` in `infra/constructs/cost-control-construct.ts` |
| The EU model check | `assertEuModelArn` in `infra/config.ts`; `tests/architecture/region.architecture.test.ts`, `infra/model-region-check.test.ts` |
| No source | D-206 |
| Settings that cannot change in place | `AGENTS.md`, "Cannot change in place"; D-22 |
| Model invocation logging | `infra/constructs/invocation-logging-construct.ts` |

## Related pages

- [Failure modes](system/failure-modes.md): what each probe shows, and what users see.
- [Update the dev account](deploy-dev-from-a-laptop.md): deploy a change to dev before you probe it.
- [When you change something](when-you-change-something.md): the entry page of Develop.

All pages: [docs home](index.md).
