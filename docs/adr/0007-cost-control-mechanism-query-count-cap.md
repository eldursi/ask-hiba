# ADR-0007 - Cost control: a daily question cap, a kill switch and a monthly budget

- **Status:** accepted
- **Date:** 2026-12-02
- **Decision:** Cost is controlled by 3 independent layers: an exact daily question cap, a Spend stop item that blocks all answers, and AWS Budgets that trip the Spend stop; there is no per-call cost reserve.
- **Decided by:** owner

## Context

Cost control exists to stop the system from answering when spend gets too high, and the stop must work in real time. The cost cap is org-wide only (ADR-0005), and this decision does not cover per-team cost logic.

The cost of 1 answer varies little, so a count of admitted questions is a close proxy for dollars. AWS Budgets measures money directly, but its data updates "up to three times a day", so a budget trips late. A cap that relies only on Budgets can overspend by up to a day. A cap that reserves and reconciles the cost of each call needs much more code for little extra accuracy.

A wrong design costs money spent past the limit, or answers that stop for the wrong reason. Concurrent requests make an exact count hard to keep. A single `TransactWrite` for the counter and the Spend stop makes concurrent requests cancel each other with a `TransactionConflict`.

## Decision

3 independent layers control cost. There is no per-call cost reserve.

**Layer 1: the daily question cap (real time, exact).** Before every fresh guarded answer run, the cost guard makes 2 calls and uses no transaction.

1. It reads the Spend stop item with a strongly consistent `GetItem` and no cache. If `engaged` is present and not exactly `false`, the guard blocks the answer and does not touch the counter.
2. It then runs 1 conditional `UpdateItem` on today's counter (UTC day). The update adds 1 to the count, on the condition that the count does not exist yet or is below the cap. If the condition fails, the guard blocks the answer. The counter item expires after 2 days.

The API returns 429 for both causes. Every attempt counts: a retry with the same client request key and the same question uses a new unit. Each admitted retry takes another unit and gets its own trace id, and a unit limits admitted runs, not dollars.

The cap value passes through 2 stages. At synth, the CDK context `dailyCap` sets it, or the default of 40 when the context is absent, and the stack writes it to the `DAILY_CAP` environment variable of the Lambda. At cold start, the Lambda requires `DAILY_CAP` and fails when it is absent. Only dev uses the default. Production must set the cap in its deployment config, which holds 125 today, and the config parser refuses a production config without it.

The counter update makes 1 SDK attempt. The code retries it only on a throttling error, with full jitter, at most 2 times. We do not retry a 500 or a timeout, because the write may have happened. The Spend stop read uses a separate client with 3 SDK attempts.

We accept one gap. The state can change between the read and the update, which are 1 round trip and a few milliseconds apart. In that gap, at most 1 question per running Lambda passes.

**Layer 2: the Spend stop.** The Spend stop is a switch that blocks every answer. We keep it as a DynamoDB item in the system state table, not as an SSM parameter. An operator sets `engaged`, or the Budget watcher Lambda sets it (layer 3). Answers then stop on the next request.

**Layer 3: AWS Budgets (late, authoritative money backstop).** Both budgets filter on the project cost tag.

- **Monthly budget.** The default is 84 USD, which is a month at the default cap: 40 x 30 x 0.07. Production uses 263 USD.
- Monthly budget: ACTUAL above 100 % goes to the Budget watcher topic and trips the Spend stop. The Budget watcher is the Lambda that subscribes to that topic and sets `engaged`.
- Monthly budget: ACTUAL above 50 % and 80 %, and FORECASTED above 100 %, go to the OpsAlerts topic.
- **Daily budget.** The default is 20 USD. ACTUAL above 100 % alerts OpsAlerts only.
- **Cost Anomaly Detection.** 1 subscription, `IMMEDIATE`, total impact of 10 USD or more, to OpsAlerts. It only alerts.

A Budgets notification has 1 SNS subscriber, so the ops team learns of a trip from the `SpendStopSet` alarm. After a monthly trip, an operator resets the Spend stop by hand. Budgets does not re-arm it in the same month: "Actual alerts are only sent out once per budget, per budget period" (AWS docs: [Best practices for AWS Budgets](https://docs.aws.amazon.com/cost-management/latest/userguide/budgets-best-practices.html)). Until the month ends, only the cap and the alerts protect spend.

We considered 5 other options:

- A per-call reserve-then-reconcile of cost. We did not choose it because a count cap gives a hard stop in real time with the simplest code.
- A Budget action that attaches a deny policy. We did not choose it because it can act a day late and has no clean reset.
- A 5 to 10 s cache of the Spend stop. We did not choose it because a manual engage would not stop answers at once.
- A Spend stop flag on the counter item. We did not choose it because the counter key changes each UTC day.
- A `TransactWrite` on the counter and the Spend stop. We did not choose it because concurrent requests cancel each other. Concurrent conditional `UpdateItem` calls on 1 item apply in order, so the cap stays exact.

## Consequences

A count cap gives a hard stop in real time. It limits admitted runs, not dollars, so a change in the cost of 1 answer changes the real spend under the same cap.

Budgets trips late, so it is a backstop and not the limit. After a monthly trip an operator must reset the Spend stop by hand, and until the month ends only the cap and the alerts protect spend. In addition, the accepted gap lets at most 1 question per running Lambda pass between the read and the update.

Production fails to deploy without the cap value.

We revisit this decision if the cost of 1 answer starts to vary widely, or if the budget trips late enough to cause real overspend.

### Where it lives

| What | Where |
| --- | --- |
| Org-wide cost cap | ADR-0005 |
| Cost guard, `DynamoCostGuard.authorizeAnswer()` | `src/implementations/dynamo/dynamo-cost-guard.ts` |
| Spend stop item | `pk=spend-stop` in SystemStateTable (ADR-0024) |
| Spend stop read key | `GetItem` with `pk = 'spend-stop'` |
| Block reasons | `cost/spend-stop`, `cost/over-cap` (both map to 429 in `ERROR_PRESENTATION`, `src/modules/serving/handler.ts`) |
| Counter expiry | attribute `ttl`, 2 days |
| Counter update condition | `ADD count 1`, `attribute_not_exists(count) OR count < cap` |
| Cap value | context `dailyCap`, else env `DAILY_CAP`, else `DEFAULT_DAILY_CAP` = 40 (`contracts/query-settings.ts`) |
| Production cap | `dailyCap` = 125 in `deployment/production.json`; `parseDeploymentConfig` refuses a production config without it |
| Spend stop read client | `makeDynamoReadClient`, 3 SDK attempts |
| Budgets, anomaly detection | `infra/constructs/cost-control-construct.ts`; both budgets filter on the project cost tag (ADR-0018) |
| Monthly budget | context `monthlyBudgetUsd`, default `DEFAULT_MONTHLY_BUDGET_USD` = 84 USD; production 263 |
| Daily budget | context `dailyBudgetUsd`, default 20 USD |
| Tests | `src/implementations/dynamo/dynamo-cost-guard.test.ts`, `src/implementations/aws-client-retry-policy.test.ts` |
| Test: no `dynamodb:TransactWriteItems` grant | `tests/architecture/query-api-iam.architecture.test.ts` |
| Test: default cap 40, default budget 84, tag filter | `tests/architecture/cost-controls.architecture.test.ts` |
