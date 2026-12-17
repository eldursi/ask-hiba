# ADR-0007: 3 independent layers control the cost of the whole project

- **Status:** accepted
- **Date:** 2026-12-02
- **Decision:** We control the cost of the whole project with 3 independent layers: a daily question cap, a Spend stop and budgets.
- **Decided by:** Hiba Eldursi

## Context

The system answers questions for everyone with access to the internal tool, and its cost comes from model calls. We therefore need a limit that stops the system from answering when spend gets too high, and the stop must work in real time. AWS Budgets measures money directly, and the cost of one answer varies little, so a count of admitted questions is a close proxy for dollars.

AWS Budgets data updates "up to three times a day", so a budget notifies late, and a cap that relies only on Budgets can overspend by up to a day. The budgets also have a second problem. The project shares one AWS account in eu-west-1 with another project, and every stack name starts with `Rag`. An AWS budget with no filter measures the whole account, so the other project's spend can push the monthly budget over its limit and set the Spend stop, which stops every answer. That failure has no upper bound and is outside our control. A cost-allocation tag is a label on a resource that lets AWS group spend, and a budget that filters on it sees only this project.

Getting this wrong costs money spent past the limit, or answers that stop for the wrong reason.

## Decision

Cost control is org-wide, and 3 independent layers carry it. In this decision "org-wide" means this project, not the whole AWS account. The system has no per-team quotas, counters, budget splits or cost attribution, no mapping from a user to a team, and no per-call cost reserve.

### The daily question cap

The cap is the real-time layer, and it is exact. The cost guard, the code in the query Lambda that counts each question against the daily cap and checks the Spend stop, has 1 call: before every fresh guarded answer run, it checks the Spend stop and adds 1 to the org-wide daily count. It makes 2 calls to DynamoDB and uses no transaction.

1. It reads the Spend stop item with a strongly consistent read and no cache. If the item is engaged, meaning its engaged flag is present and not exactly false, the guard blocks the answer and does not touch the counter.
2. It then runs one conditional update on today's counter, by UTC day. The update adds 1 to the count, on the condition that the count does not exist yet or is below the cap. If the condition fails, the guard blocks the answer. The counter item expires after 2 days.

The API returns 429 for both causes. Every attempt counts: a retry of the same question uses a new unit and gets its own trace id. Each request gets a trace id, which is the API Gateway request id or a generated UUID, and the audit record carries it. The API reads no client request key. A unit limits admitted runs, not dollars.

The cap is a deployment setting. At synth the stack reads it from the CDK context, or uses the code default when the context is absent, and writes it to the environment of the query Lambda. At cold start the Lambda requires that value and fails when it is absent. Only dev uses the default: production must set the cap in its deployment config, and the config parser refuses a production config without it.

The counter update makes 1 SDK attempt. The code retries it only on a throttling error, with full jitter, at most 2 times. We do not retry a 500 or a timeout, because the write may have happened. The Spend stop read uses a separate client with 3 SDK attempts.

We accept one gap. The state can change between the read and the update, which are one round trip and a few milliseconds apart. In that gap, at most 1 question per running Lambda passes.

### The Spend stop

The Spend stop is a switch that blocks every answer. We keep it as a DynamoDB item in the system state table, not as an SSM parameter. The Owner sets it by hand, or the Budget watcher sets it: when the actual spend reaches 100 % of the monthly budget, AWS Budgets sends a notification to the Budget watcher topic, which starts the Budget watcher Lambda, and the Budget watcher sets the Spend stop. From then on, answers stop on the next request.

### The budgets

AWS Budgets reacts hours later, so the budgets are the last layer.

| Budget or monitor | Amount | What happens |
| --- | --- | --- |
| Monthly budget | By default a month at the default cap: the cap x 30 x 0.07 USD. Production sets its own. | ACTUAL above 100 % goes to the Budget watcher topic, and the Budget watcher sets the Spend stop. ACTUAL above 50 % and 80 %, and FORECASTED above 100 %, go to the ops alerts topic. |
| Daily budget | A setting with a default | ACTUAL above 100 % alerts the ops alerts topic only. |
| Cost Anomaly Detection | 1 immediate subscription on a fixed total impact | Alerts the ops alerts topic only. |

You will find the default amounts in the [configuration reference](../deploy/configuration-reference.md#optional-context-keys), and the anomaly amount on the [Cost](../system/cost.md#daily-question-cap-spend-stop-and-monthly-budget) page.

A budget notification has 1 SNS subscriber, so the ops team learns from the Spend stop alarm that the monthly budget reached 100 %. After that, the Owner resets the Spend stop by hand. AWS Budgets does not send that notification again in the same month, so the Spend stop is not set again: "Actual alerts are only sent out once per budget, per budget period" ([Best practices for AWS Budgets](https://docs.aws.amazon.com/cost-management/latest/userguide/budgets-best-practices.html)). Until the month ends, only the cap and the alerts protect spend.

### The project cost tag

Every resource carries one cost-allocation tag that names the project, and both budgets filter on it. The rule has 4 parts:

1. The key, the value and the AWS Budgets filter string come from one place in the infrastructure code.
2. The app adds the tag at the top level, so it reaches every resource in every stack.
3. The monthly budget, which is the automatic stop, and the daily budget, which only alerts, both carry the tag filter. A budget with no filter is not supported.
4. An architecture test checks the filter on both budgets.

The tag filter has a prerequisite that fails silently. The Deployer must activate the project tag as a cost-allocation tag in the Billing console. Until then, the filter matches no spend, so the budgets never reach 100 % and the monthly budget never sets the Spend stop, with no alarm and no error. Activation is also slow and does not look back:

- A new tag key can take up to 24 hours to appear on the Cost allocation tags page. Activation then takes effect at once, and Cost Explorer shows it after up to 24 more hours.
- A standalone AWS account activates the tag itself. In an AWS Organizations account, only the management account can.
- Activation does not backfill earlier usage.

The anomaly monitor depends on the account type, because AWS allows a tag-based anomaly monitor only in the management account. If the deployment sets the organization management account setting, the monitor watches the project tag. Otherwise, which is the default, it watches AWS services across the whole account, so it also sees the other project's spend. A deployment can also name an existing anomaly monitor, and then the subscription reuses that monitor and creates none. An account holds at most 1 AWS-services monitor, so an account that already has one needs this. In all cases the subscription only alerts and never sets the Spend stop.

The real-time layers, the daily cap and the Spend stop, do not depend on the tag. The tag also does not separate the 2 projects in these areas:

- Bedrock throughput quotas per account and Region.
- Lambda concurrency. The query Lambda reserves 20, and each importer reserves its configured concurrency. The cleanup, acceptance, finalisation and index consumer Lambdas and the Budget watcher use the unreserved rest.
- General service quotas and IAM.

### Options we did not choose

- We considered a per-team limit, in which each team gets a quota or a share of the budget and every question is attributed to a team. It needs a mapping from each user to a team, a counter for each team, a way to split the bill, reserve-and-reconcile logic and per-team inference profiles, which are Bedrock model endpoints with their own cost tracking. We did not choose it because the limit covers uncontrolled spend by the whole system, for example because of a bug or abuse; one team using up another team's share is a risk we do not have, and the per-team design adds code, state and configuration for it.
- We considered a per-call reserve-and-reconcile of cost: a cap that reserves the cost of each call and then corrects it when the real cost is known. We did not choose it because it needs much more code for little extra accuracy, and a count cap gives a hard stop in real time with the simplest code.
- We considered a Budget action that attaches a deny policy. We did not choose it because it can act a day late and has no clean reset.
- We considered a 5 to 10 s cache of the Spend stop. We did not choose it because setting the Spend stop by hand would not stop answers at once.
- We considered a Spend stop flag on the counter item. We did not choose it because the counter key changes each UTC day.
- We considered a single transaction that writes the counter and reads the Spend stop together. We did not choose it because concurrent requests, which make an exact count hard to keep, then cancel each other with a transaction conflict, while concurrent conditional updates on one item apply in order, so the cap stays exact.
- We considered budgets with no filter. We did not choose them because the other project's spend then sets the Spend stop.
- We considered a daily limit large enough for both projects. We did not choose it because the limit then does not protect this project.
- We considered separate AWS accounts, the only complete fix, including for the shared quotas above. We did not choose them because they take several days of work to set up.

## Consequences

- A count cap gives a hard stop in real time. It limits admitted runs, not dollars, so a change in the cost of one answer changes the real spend under the same cap.
- The system cannot break down cost by team, and one team can use the whole daily cap. The cost guard stays small, with 1 call and 1 shared counter.
- AWS Budgets notifies late, so the budgets are not the real-time limit. After the monthly budget reaches 100 %, the Owner must reset the Spend stop by hand, and until the month ends only the cap and the alerts protect spend.
- The accepted gap lets at most 1 question per running Lambda pass between the read and the update.
- Production fails to deploy without the cap value.
- Because the budgets see only tagged spend, the other project cannot set the Spend stop. A missing tag activation is a silent failure, but Cost Explorer shows it: if the project's tagged spend is absent, the tag is not active.
- The 2 projects still share quotas, concurrency and IAM, and the default anomaly monitor also sees the other project's spend.
- We revisit this decision if the cost of one answer starts to vary widely, if a late budget notification causes real overspend, if we need cost reported or limited per team, or if the 2 projects move to separate AWS accounts.

## Where it lives

| What | Where |
| --- | --- |
| Cost guard and its only call | `CostGuard`, `DynamoCostGuard.authorizeAnswer()` in `src/implementations/dynamo/dynamo-cost-guard.ts` |
| Spend stop item and read | `GetItem` with `pk = 'spend-stop'` in SystemStateTable |
| Spend stop field | `engaged` |
| Block reasons | `cost/spend-stop`, `cost/over-cap` (both map to 429 in `ERROR_PRESENTATION`, `src/modules/serving/query-handler.ts`) |
| Counter update condition | `UpdateItem` with `ADD count 1`, `attribute_not_exists(count) OR count < cap` |
| Counter expiry | attribute `ttl`, 2 days |
| Transaction that is not used | `TransactWrite`, which fails with `TransactionConflict` |
| Cap value | context `dailyCap` (default `DEFAULT_DAILY_CAP`), written to env `DAILY_CAP` (`contracts/query-settings.ts`) |
| Production cap | `dailyCap` in `deployment/production.json`; `parseDeploymentConfig` refuses a production config without it |
| Spend stop read client | `makeDynamoReadClient`, 3 SDK attempts |
| Budgets and anomaly detection | `infra/constructs/cost-control-construct.ts` |
| Monthly budget | context `monthlyBudgetUsd`, default `DEFAULT_MONTHLY_BUDGET_USD`; production `monthlyBudgetUsd` in `deployment/production.json` |
| Daily budget | context `dailyBudgetUsd`, default `DEFAULT_DAILY_BUDGET_USD` |
| Anomaly subscription | frequency `IMMEDIATE` |
| Alerts topic and alarm | `OpsAlerts`; `SpendStopSet` |
| Tag key, value and filter string | `infra/config.ts`: `COST_TAG_KEY = 'project'`, `COST_TAG_VALUE = 'rag-system'`, `COST_TAG_FILTER = 'user:project$rag-system'` (the AWS Budgets filter grammar `user:<key>$<value>`) |
| Tag on every resource | `Tags.of(app).add(COST_TAG_KEY, COST_TAG_VALUE)` in `buildApp()`, `infra/app.ts` |
| Budget filter | `costFilters: { TagKeyValue: ['user:project$rag-system'] }` on the monthly and the daily budget |
| Tagged spend in Cost Explorer | `project$rag-system` |
| Anomaly monitor mode | context `organizationManagementAccount=true` watches the project tag |
| Existing anomaly monitor | context `anomalyMonitorArn`; the subscription reuses it (`infra/constructs/cost-control-construct.ts`) |
| Tag | `project = rag-system` |
| Query Lambda concurrency | `QueryFn`, `QUERY_RESERVED_CONCURRENCY` |
| Tag activation step | [3. Hand over](../deploy/hand-over.md#activate-the-cost-tag), "Activate the cost tag" |
| Shared areas | [AWS services](../system/services.md#sharing-the-aws-account), "Sharing the AWS account" |
| Tests | `src/implementations/dynamo/dynamo-cost-guard.test.ts`, `src/implementations/aws-client-retry-policy.test.ts` |
| Test: no `dynamodb:TransactWriteItems` grant | `tests/architecture/query-api-iam.architecture.test.ts` |
| Test: default cap, default budget, tag filter on both budgets | `tests/architecture/cost-controls.architecture.test.ts` |
