# ADR-0007: 3 independent layers control the cost of the whole project

- **Status:** accepted
- **Date:** 2026-12-02
- **Decision:** We control the cost of the whole project with 3 independent layers: a daily question cap, a Spend stop and budgets.
- **Decided by:** Hiba Eldursi

## Context

The system answers questions for everyone with access to the internal tool, and its cost comes from model calls. We therefore need a limit that stops the system from answering when spend gets too high, and the stop must work in real time. The cost of one answer varies little, so a count of admitted questions is a close proxy for dollars. AWS Budgets measures money directly, but its data updates "up to three times a day".

A budget therefore notifies late, and a cap that relies only on Budgets can overspend by up to a day. The budgets also have a second problem. The project shares one AWS account in eu-west-1 with another project, and every stack name starts with `AskHiba`. An AWS budget with no filter measures the whole account, so the other project's spend can push the monthly budget over its limit and set the Spend stop, which stops every answer. That failure has no upper bound and is outside our control. A cost-allocation tag is a label on a resource that lets AWS group spend, and a budget that filters on it sees only this project.

The risk the limit covers is the whole system running away, for example because of a bug or abuse, and not one team using up another team's share.

Getting this wrong costs money spent past the limit, or answers that stop for the wrong reason.

## Decision

Cost control covers this project, not the whole AWS account, and 3 independent layers carry it. The system has no per-team quotas, counters, budget splits or cost attribution, no mapping from a user to a team, and no per-call cost reserve.

### The daily question cap

The cap is the real-time layer, and it is exact. The cost guard, the code in the query Lambda that counts each question against the daily cap and checks the Spend stop, runs on every new question. In order to stop answering when spend is too high, it checks the Spend stop and adds 1 to the daily count before it lets a new question run through the answer path. It does this in 2 DynamoDB requests and uses no transaction.

1. It reads the Spend stop item with a strongly consistent read and no cache. If the item is engaged, meaning its engaged flag is present and not exactly false, the guard blocks the answer and does not touch the counter.
2. It then runs one conditional update on today's counter, by UTC day. The update adds 1 to the count, on the condition that the count does not exist yet or is below the cap. If the condition fails, the guard blocks the answer. The counter item expires after 2 days.

The API returns 429 for both causes, a Spend stop block and a cap block. Every attempt counts as 1 question against the cap, including a retry of the same question. The API reads no client request key.

Each request gets a trace id, which is the API Gateway request id or a generated UUID. The audit record, the entry the system writes for each request, carries the trace id.

The cap is a deployment setting. The value is configurable; the [configuration reference](../deploy/configuration-reference.md#optional-context-keys) gives its default and where it is set. When we synthesise the stack (build the CloudFormation template), the stack reads the cap from the CDK context, or uses that default when the context is absent, and writes it to the environment of the query Lambda. When the Lambda starts a new instance, it requires that value and fails when it is absent. Only a dev deploy without a deployment config uses the default: the config parser refuses every deployment config without the cap, production included.

We accept one gap. The state can change between the read and the update, which are one round trip and a few milliseconds apart. In that gap, at most 1 question per running Lambda passes.

### The Spend stop

The Spend stop is a switch that blocks every answer. We keep it as a DynamoDB item in the system state table, not as an SSM parameter. The Owner sets it by hand, or the Budget watcher sets it: when actual spend goes above 100 % of the monthly budget, AWS Budgets sends a notification to the Budget watcher topic, the SNS topic that starts the Budget watcher Lambda, and that Lambda sets the Spend stop. From then on, answers stop on the next request.

### The budgets

The third layer is a set of AWS budgets. AWS Budgets reacts hours later, so the budgets are the last layer and not the real-time limit.

The monthly budget, the daily budget and a Cost Anomaly Detection subscription make up this layer. Only the monthly budget at 100 % of actual spend sets the Spend stop; the other budget alerts and the anomaly alert only email the ops alerts topic, the SNS topic that emails the alert address. The [Cost](../system/cost.md#daily-question-cap-spend-stop-and-monthly-budget) page gives the amounts and the alert thresholds, and the [configuration reference](../deploy/configuration-reference.md#optional-context-keys) gives the defaults.

When the Budget watcher sets the Spend stop, it logs a Spend stop set event. The Spend stop alarm, a CloudWatch alarm on that log event, publishes to the ops alerts topic, which emails the alert address that the Spend stop is set.

After that, a person resets the Spend stop by hand (which role does this is an open decision, row 5.6 in [Status and risks](../system/status-and-risks.md#operations)), because AWS Budgets does not send that notification again in the same month: "Actual alerts are only sent out once per budget, per budget period" ([Best practices for AWS Budgets](https://docs.aws.amazon.com/cost-management/latest/userguide/budgets-best-practices.html)). Until the month ends, only the cap and the alerts protect spend. To see how to clear the Spend stop, read the [operations page](../operations.md#spend-stop).

### The project cost tag

In order to make the budgets measure only this project's spend, we tag every resource with a cost-allocation tag that names the project, and both budgets filter on it. The tag is `project=ask-hiba` and the budget filter is `user:project$ask-hiba`.

1. The key, the value and the AWS Budgets filter string come from one place in the infrastructure code.
2. The app adds the tag at the top level, so it reaches every resource in every stack.
3. The monthly budget, which is the automatic stop, and the daily budget, which only alerts, both carry the tag filter. A budget with no filter is not supported.
4. An architecture test checks the filter on both budgets.

The tag filter has a prerequisite that fails silently. The Owner must activate the project tag as a cost-allocation tag in the Billing console. Until then, the filter matches no spend, so the budgets never reach 100 % and the monthly budget never sets the Spend stop, with no alarm and no error. Activation is also slow and does not apply to earlier spend.

The steps and their delays are in [Activate the cost tag](../deploy/hand-over.md#activate-the-cost-tag).

The anomaly monitor can watch the project tag only in an AWS Organizations management account, so by default it watches AWS services across the whole account and also sees the other project's spend. [AWS resources](../system/aws-resources.md) and the [configuration reference](../deploy/configuration-reference.md) list the settings for the monitor.

The real-time layers, the daily cap and the Spend stop, do not depend on the tag. The tag also does not separate the 2 projects in these areas:

- Bedrock throughput quotas, Lambda concurrency, general service quotas and IAM.

The [shared areas table](../system/aws-resources.md#sharing-the-aws-account) lists each of them.

### Options we did not choose

- We considered a per-team limit, in which each team gets a quota and every question is attributed to a team. It needs a mapping from each user to a team, a counter for each team, a way to split the bill, reserve-and-reconcile logic and per-team inference profiles, which are Bedrock model endpoints with their own cost tracking. We did not choose it because it adds code, state and configuration for a risk we do not have.
- We considered a per-call reserve-and-reconcile of cost: a cap that reserves the cost of each call and then corrects it when the real cost is known. We did not choose it because it needs much more code for little extra accuracy, and a count cap gives a hard stop in real time with the simplest code.
- We considered a Budget action that attaches a deny policy. We did not choose it because it can act a day late and has no clean reset.
- We considered a 5 to 10 s cache of the Spend stop. We did not choose it because setting the Spend stop by hand would not stop answers at once.
- We considered a Spend stop flag on the counter item. We did not choose it because the counter key changes each UTC day.
- We considered a single transaction that writes the counter and reads the Spend stop together. We did not choose it because concurrent requests that share a transaction cancel each other with a transaction conflict. Concurrent conditional updates on one item apply in order, so the cap stays exact.
- We considered budgets with no filter. We did not choose them because the other project's spend then sets the Spend stop.
- We considered a daily limit large enough for both projects. We did not choose it because the limit then does not protect this project.
- We considered separate AWS accounts, the only complete fix, including for the shared quotas above. We did not choose them because they take several days of work to set up.

## Consequences

- A count cap gives a hard stop in real time. It limits admitted questions, not dollars, so a change in the cost of one answer changes the real spend under the same cap.
- The system cannot break down cost by team, and one team can use the whole daily cap. The cost guard stays small: it makes 2 DynamoDB requests and keeps 1 shared counter.
- AWS Budgets notifies late, so the budgets are not the real-time limit. After the monthly budget reaches 100 %, the Owner must reset the Spend stop by hand, and until the month ends only the cap and the alerts protect spend.
- The accepted gap lets at most 1 question per running Lambda pass between the read and the update.
- A deployment config without the cap value fails to parse, so production fails to deploy without it.
- Because the budgets see only tagged spend, the other project cannot set the Spend stop. A missing tag activation is a silent failure, but Cost Explorer shows it: if the project's tagged spend is absent, the tag is not active.
- The 2 projects still share quotas, concurrency and IAM, and the default anomaly monitor also sees the other project's spend.
- We revisit this decision if the cost of one answer starts to vary widely, if a late budget notification causes real overspend, if we need cost reported or limited per team, or if the 2 projects move to separate AWS accounts.

## Where it lives

| What | Where |
| --- | --- |
| Cost guard and the method that checks each question | `CostGuard`, `DynamoCostGuard.authorizeAnswer()` in `src/implementations/dynamo/dynamo-cost-guard.ts` |
| Spend stop item and read | `GetItem` with `pk = 'spend-stop'` in SystemStateTable |
| Block reasons | `cost/spend-stop`, `cost/over-cap` (both map to 429 in `ERROR_PRESENTATION`, `src/modules/serving/query-handler.ts`) |
| Counter update condition | `UpdateItem` with `ADD count 1`, `attribute_not_exists(count) OR count < cap` |
| Budgets and anomaly detection | `infra/constructs/cost-control-construct.ts` |
| Tag key, value and filter string | `infra/config.ts`: `COST_TAG_KEY`, `COST_TAG_VALUE`, `COST_TAG_FILTER` |
