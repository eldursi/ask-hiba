# Cost

We limit what HIBA spends with a daily question cap, a Spend stop and a monthly budget, and a question costs at most about 3 US cents, or about 10 US cents for a follow-up. To see why we chose this design, read [why this design](why-this-design.md).

## Daily question cap, Spend stop and monthly budget

In order to stop spending on answers, we set a daily question cap, a Spend stop and a monthly budget. Because billing data arrives hours late, the daily question cap is the real-time limit and the monthly budget is the slow limit. The Spend stop is an item in the DynamoDB system state table that closes `/query` until a person clears it. All 3 limits apply to answers only, not to the cost of the sync.

[![The question path checks index age, the spend stop and the daily question cap before any model call](../assets/slides/cost-timeline.png)](../assets/slides/cost-timeline.png)

??? example "Watch the limits check a question"

    ![The question path checks index age, the spend stop and the daily question cap before any model call](../assets/slides/cost-timeline.gif)

The [Daily question cap](../glossary.md#daily-question-cap) is one limit for all users, counted per UTC day. Every question that passes the Spend stop check and stays under the cap uses 1 unit, regardless of how many underlying model, search, guardrail, Rerank or retry calls it makes ([Answering](answering.md#the-question-path-end-to-end) lists the per-question calls). Set the cap via context `dailyCap` (code default in the [configuration reference](../deploy/configuration-reference.md#required-context-keys)). When a day's questions pass the cap, the API returns HTTP 429 and the cap alarm emails `opsAlertEmail` via the ops SNS topic.

In order to check the cap before each question reaches the model, the query Lambda, the Lambda that answers requests, reads the index age from DynamoDB first and then runs the cost guard before conversation lookup, retrieval or any model call. The cost guard makes 2 DynamoDB calls in the system state table, with no transaction. First it reads the Spend stop item with a strongly consistent read, and then it makes one conditional update that adds 1 to the day's counter while the counter is under the cap, so the cap works from the first minute. The read client makes up to 3 attempts and the update client makes 1, and the code retries only a throttled update, at most 2 times, with a random wait. A question that either check rejects gets HTTP 429 and does not increase the counter.

??? example "The daily question cap"

    ```mermaid
    %%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
    flowchart TB
        Q[Question] --> GATE[Check of the Spend stop and the daily cap: strong read of the Spend stop<br/>then one conditional counter update]
        KS[(Spend stop item: set)] -.strongly consistent GetItem.-> GATE
        GATE -->|over cap or Spend stop| BLOCK[429 - no model call]
        GATE -->|under cap| GEN[Generate, Answer policy]
        BLOCK -.ObservabilityCapReachedAlarm<br/>when over cap.-> OPS[OpsAlerts]
    ```

The Spend stop is set by the Budget watcher, the Lambda that AWS Budgets notifies, when the monthly budget is used up, or by a person. Setting it by hand always works. While it is set, every question returns 429 `cost/spend-stop`, and a blocked question does not increase the day's counter. It has no expiry, so it stays across the month boundary until a person clears it. To set or clear it by hand, follow the [operations procedure for the Spend stop](../operations.md#spend-stop).

In order to stop spending when the monthly budget is used up, we set a monthly AWS budget filtered on the `project` tag. It alerts at 50 % and 80 % of actual spend and at 100 % of forecast spend, and at 100 % actual spend AWS Budgets notifies the Budget watcher Lambda to set the Spend stop. Set the monthly budget to at least `dailyCap × 30 × 0.07` USD, and keep the 84 USD default when that result is 84 USD or less. The factor 0.07 is the cost in USD that the rule assumes for one question. It lies between the upper bound of about 4 US cents for a first question and about 18 US cents for a follow-up, and the repository does not record how the figure was chosen. When the monthly budget is lower than the rule gives, the actual spend can reach 100 % of it before the daily question cap is reached. AWS Budgets then notifies the Budget watcher, which sets the Spend stop, so the Spend stop closes `/query` before the cap does.

Two more alerts email `OpsAlerts`: a daily budget (`dailyBudgetUsd`) and a Cost Anomaly alert at 10 USD or more. Set `dailyBudgetUsd` to at least `dailyCap × 0.07` USD, and keep the 20 USD default when that result is 20 USD or less. To see all budget defaults, read the [configuration reference](../deploy/configuration-reference.md).

The monthly budget counts only spend that carries the `project` tag. CDK creates an application inference profile for the generation and non-answer check models, and the query Lambda calls the models through it. The profile is a copy of the `eu.` inference profile, the geographic cross-Region profile that keeps the call in EU Regions, and it carries the `project` tag. Embedding and Rerank calls use their model ARNs directly, so the budget does not count them.

Four CloudWatch alarms report cost limits and Budget watcher failures: one for the daily cap, one when the Budget watcher engages the Spend stop, one for an unrecognised Budgets message, and one for Budget watcher errors. To see what each alarm means and what to check first, read the [runbook](../RUNBOOK.md), and to see these limits drawn together, read [The Budget watcher](architecture.md#the-budget-watcher).

To see where the production values of the cap and the budget are set, read [Fill the deployment file](../deploy/prepare.md#fill-the-deployment-file). To see how the limits work together, read the [ADR on cost control](../adr/0007-3-independent-layers-control-the-cost-of-the-whole-project.md).

| Limit | Setting |
|---|---|
| Daily question cap | context `dailyCap` in `deployment/production.json`; `ObservabilityCapReachedAlarm` publishes to `OpsAlerts` |
| Spend stop | the item `spend-stop` in SystemStateTable, which the cost guard reads with `GetItem` before it updates the day's counter with `UpdateItem`; `CostControlSpendStopSetAlarm` reports a stop that the Budget watcher set |
| Monthly budget | context `monthlyBudgetUsd` in `deployment/production.json` |
| Budget watcher | `CostControlBudgetWatcherUnrecognisedAlarm` reports a message it cannot identify, and `CostControlBudgetWatcherErrorsAlarm` reports its errors |

### Other limits on requests

In order to bound the spend further, we also limit requests:

- The API Gateway stage throttle, the rate limit of the API, limits the request rate.
- The reserved concurrency of the query Lambda limits how many copies of it run at once.
- The Backstage backend limits each User's questions in flight and questions a minute.
- A question has a length limit.
- Generation uses a fixed temperature and an output token limit. These are the settings `generationTemperature` and `generationMaxTokens`, and both are configurable. In `deployment/production.json` the output limit is the key `generationMaxOutput`, which the deploy passes as `generationMaxTokens`. To see their defaults, read the [configuration reference](../deploy/configuration-reference.md).

To see the value of each request limit, read [Limits on the question path](question-path-reference.md#limits-on-the-question-path).

### What the limits do not cover

In order to show where the cost limits fall short, we list each gap and what we do about it. To see what to check when the question path or the sync fails, read the [failure modes](failure-modes.md). The [probe recipes](../probe-recipes.md) hold the commands that the table cites: R3, which invokes the Budget watcher with a made-up Budgets message, and R12, which lists the subscriptions of the ops topic.

| Gap | Detail | Next step |
|---|---|---|
| Anonymous Users can spend the cap | In mode `none`, any caller can use the org-wide cap. Mode `secret-header` is the control. The [API protection ADR](../adr/0020-the-api-is-public-unless-a-shared-secret-header-protects-it.md) describes both modes. | Caller fairness is open work |
| Rejected requests still cost a little | A request rejected at the entry (wrong secret, origin, content type or JSON) reads nothing and writes a best-effort audit event. A request stopped inside the answer path first reads the source records. | Caller fairness is open work |
| Failed requests use the Daily question cap | Generation, grounding, the timeout and the audit write all run after the counter increment, so 3 failed retries use 3 units of the Daily question cap (inferred). Nothing reports it. The [failure modes](failure-modes-question-path.md#q55-the-allowance-is-spent-before-work-that-can-still-fail) page gives the detail. | Design, Medium: a refund, or counting only answered requests |
| The cost tag is not active | Both budgets filter on the `project` cost-allocation tag. Without the active tag they match nothing, so they never notify and never set the Spend stop. The daily question cap still bounds the spend. The pre-deploy checks of the dev deploy script include a check for the active tag. They WARN on a first deploy, when no stack exists yet, and FAIL once `RagIngestionStack` or `RagRetrievalStack` exists. `pnpm run deploy:review` applies the same rule and refuses to write the review. Probe: `aws ce list-cost-allocation-tags --tag-keys project --region us-east-1`. | Design, Medium: a person checks the tagged model spend |
| Tagged spend in the company account | Cost Explorer shows tagged spend only for usage after the `project` tag is activated. Tagged model spend in the company account is not checked yet. | Check the company account after its first month |
| Budget data lags | AWS updates Budgets data "up to three times a day ... typically 8-12 hours after the previous update". So spend can pass the limit before the Spend stop is set, and a budget alert arrives after the money is spent. The daily question cap is the real-time limit and bounds the overrun. Nothing reports it. | Low |
| AWS changes the wording of the Budgets message | The Budget watcher accepts a message that holds "AWS Budget Notification", the account id and a budget name, taken from a "Budget Name:" line or a "for budget:" sentence. The format of the message is not a documented AWS contract, and no message from the Owner's own account has been checked. When AWS changes the wording, the Budget watcher cannot identify the message, so it declines and logs `budget-notification-not-engaged` with `RAG_BUDGET_WATCHER_UNRECOGNISED`. The monthly budget then does not set the Spend stop until a person sets it by hand (which role does this is open, row 5.6 in [Status and risks](status-and-risks.md#operations)). `CostControlBudgetWatcherUnrecognisedAlarm` reports the first such line. Probe: R3 with a message that lacks "AWS Budget Notification", or with a message that has no budget name. | Test missing, Low: a captured real Budgets message as the test fixture |
| The Budget watcher fails | An error, or a missing permission on the `spend-stop` item of SystemStateTable, stops it. The Spend stop is then not set on a budget breach until a person sets it by hand (which role does this is open, row 5.6 in [Status and risks](status-and-risks.md#operations)), and the daily question cap still bounds the spend. `CostControlBudgetWatcherErrorsAlarm` reports the first error in 5 minutes. | Test missing, Low: no probe makes the Budget watcher fail on purpose |
| The daily budget and Cost Anomaly only send email | The daily budget (`dailyBudgetUsd`) and the Cost Anomaly subscription email `OpsAlerts`, and nothing stops the spend. An alert that reaches nobody, because the ops subscription is not confirmed, or that nobody reads, lets the spend run to the monthly budget. Probe: R12 for the subscription. | Design, Low: the monthly budget sets the Spend stop |
| Throughput and concurrency are shared | Bedrock throughput and Lambda concurrency are per account, so the other project in the account shares them. `ObservabilityBedrockThrottlesAlarm` counts every model in the Region, so it can report the other project's throttles (inferred). | Low |
| The sync is not capped | The budget and the Spend stop close `/query` only. They do not stop import or indexing, so a large first sync still runs. | None |

## What a question costs

A first question costs at most about 4 US cents and a follow-up at most about 18 US cents (see [A month at the production cap](#a-month-at-the-production-cap) for monthly totals).

The production monthly budget is 263 USD. The first-question upper bound stays below it, but the follow-up upper bound at the window of 6 questions and answers does not. If real follow-ups came near this bound, the Spend stop would stop answers at 100 % of the budget. The real cost is lower, because real questions and answers are far shorter than the maximum: the recorded dev answers were 142 to 641 characters. A measured typical cost needs the token counts that Bedrock reports per call, and nobody has measured it yet.

The projection covers the answer path: the search, then the calls in the table below. We take the prices at list price for eu-west-1, with no free tier and no discount. The production model is a setting (`context.modelArn`) whose placeholder value is `replace-me` until the Owner fills it, so we project the cost with Claude Haiku 4.5 on the `eu.` inference profile, the model dev uses.

### Calls per question

In order to count what a question costs, we list the calls it makes on each path. A refusal before grounding happens when the answer has nothing to ground or cite, or when the input-output guardrail blocks the question.

| Call | First question, answered | Follow-up, answered | Refusal before grounding |
|---|---:|---:|---:|
| Titan Text Embeddings V2 `InvokeModel` (the question) | 1 | 1 | 1 |
| S3 Vectors `QueryVectors` (hybrid) | 1 | 1 | 1 |
| `Converse` rewrite (Haiku, no guardrail) | 0 | 1 | 0 |
| `Converse` answer (Haiku, input-output guardrail) | 1 | 1 | 1 |
| `ApplyGuardrail` contextual grounding | 1 | 1 | 0 |
| `Converse` non-answer check (Haiku) | 1 | 1 | 0 |

The input-output Guardrail checks the question for harmful content and prompt attacks, and masks personal data in the answer.

### Token and text sizes

In order to bound the cost, we size each input at its maximum for the default settings, because the recorded dev answers hold latency and answer length only and no token counts. The settings accept more, for example up to 4,096 output tokens. A Passage is a piece of a document that search returns, and a reranker reorders passages (off by default; [Configuration reference](../deploy/configuration-reference.md)).

CloudWatch holds measured token counts for each Haiku call. In a 14-day dev window, across 4 dev model ids and 641 calls with token data, the largest call had 5,231 input tokens and the largest answer 412 output tokens. Both are under the bounds below. The measurement read the `Maximum` of the `InputTokenCount` and `OutputTokenCount` metrics in `AWS/Bedrock`.

| Input | Upper bound | Derivation |
|---|---:|---|
| Question | 8,500 tokens | The question limit of 4,000 characters. `CountTokens` on the Claude Haiku 4.5 foundation model (the `eu.` profile id is refused) read 729 tokens for 4,000 characters of English, about 1,646 for Russian, 2,424 to 2,570 for Arabic, about 3,225 for Japanese, 4,024 to 4,178 for ordinary Chinese, about 8,465 for rare CJK characters and about 10,800 for emoji. The handler counts UTF-16 units, so 4,000 units hold at most 2,000 emoji of 2 units each, about 5,400 tokens. The bound is the 8,465 of rare CJK characters, rounded up. Read on 2026-12-22 |
| Passages | 6,144 tokens | 12 passages (`numberOfResults`, `deployment/production.json`) × 512 tokens (`maxTokens`). We assume that the Knowledge Base counts with the embedding tokenizer, not the Claude one, because the AWS docs name no tokenizer for `maxTokens`. The code also sends passage titles (`[n] title` before each passage), and this count excludes them |
| Answer system prompt | 1,048 tokens | 1,048 characters |
| Answer output | 800 tokens | `generationMaxTokens` default |
| Earlier passages (follow-up) | 2,560 tokens | 5 earlier passages × 512 tokens, counted like the passages above, so without their headers |
| Answer call input | 15,692 tokens | 1,048 + 6,144 + 8,500 |
| Earlier questions and answers (follow-up) | 55,800 tokens | 6 questions and answers (`conversationWindowTurns` default) × (8,500 + 800) |
| Follow-up answer call input | 74,052 tokens | 15,692 + 2,560 + 55,800 |
| Rewrite call | 64,521 in, 200 out | 221-character prompt + 55,800 + 8,500; the rewrite call asks for at most 200 output tokens |
| Non-answer check | 9,750 in, 8 out | 408-character prompt + 8,500 + 800 + labels, rounded up; the check asks for at most 8 output tokens |
| Grounding check | 56 text units | Before the call, the query Lambda cuts each input to its limit: source 50 + query 1 + answer 5. AWS bills all 3: it counts "all the characters in the source, query, and model response" ([Amazon Bedrock pricing](https://aws.amazon.com/bedrock/pricing/)) |
| Input-output Guardrail (content and prompt attack) | 4 text units | 4,000 characters; 1 text unit = 1,000 characters |
| Personal-data masking | 5 text units | Masking runs in the Converse call on the whole answer, before grounding. So the 5,000-character grounding clamp does not bound it. The bound is 800 output tokens × characters per token / 1,000: 5 units holds only at 6.25 characters a token or less, and we have not measured the characters per output token |

### Cost per question

We multiply the sizes above by the prices at the end of the page, in USD.

| Item | Arithmetic | First question | Follow-up |
|---|---|---:|---:|
| Embedding | 8,500 / 1,000 × 0.000026004 | 0.000221 | 0.000221 |
| Rewrite | 64,521 × 1.10 / 1 M + 200 × 5.50 / 1 M | 0 | 0.072073 |
| Answer | 15,692 (follow-up: 74,052) × 1.10 / 1 M + 800 × 5.50 / 1 M | 0.021661 | 0.085857 |
| Input-output Guardrail (content and prompt attack) | 4 × 0.15 / 1,000 | 0.000600 | 0.000600 |
| Personal-data masking | 5 × 0.10 / 1,000 | 0.000500 | 0.000500 |
| Grounding check | 56 × 0.10 / 1,000 | 0.005600 | 0.005600 |
| Non-answer check | 9,750 × 1.10 / 1 M + 8 × 5.50 / 1 M | 0.010769 | 0.010769 |
| `QueryVectors` | 1 × 0.0025 / 1,000 | 0.000003 | 0.000003 |
| Lambda | 0.5 GB × 25 s (timeout) × 0.0000166667 + 1 request | 0.000209 | 0.000209 |
| API Gateway | 1 × 3.50 / 1 M | 0.000004 | 0.000004 |
| DynamoDB, cost guard | 1 read unit + 1 write unit | 0.000001 | 0.000001 |
| Audit record | 1,764 bytes (the audit record of a refusal) × 0.57 / GB | 0.000001 | 0.000001 |
| Total | | 0.0396 | 0.1758 |

The Haiku calls make 82 % (first question) to 96 % (follow-up) of the total, and the guardrail checks make most of the rest. The measured Lambda time is lower than the 25 s timeout in the table: the longest recorded answer took 3.2 s (a recorded `latencyMs` of 3,196), which costs 0.000027 USD.

Some items are not in the total:

- DynamoDB calls other than the cost guard (source records, conversation). Each extra write unit a question adds 0.0026 USD a month at the cap. In dev on 2026-12-21 (10 questions in the audit log), the system state table and the conversation table together consumed at most 5.6 read units and 5.0 write units a question. This is an upper bound, because the sync ran in the same minutes and the figure includes its traffic; a clean number needs a run with the importers idle.
- S3 Vectors bytes processed and returned. Processed bytes depend on the index size. The dev index read on 2026-12-22 holds 4 vectors of 1,024 dimensions, about 16 KB of vectors; the size at company scale is still an estimate.
- Lambda log lines. In dev, from 2026-12-21 00:00 to 2026-12-22 00:00 UTC, the query Lambda logged 5,501 bytes for 11 invocations, about 500 bytes a question, which costs under 0.000001 USD. The window covers one short session after a deploy. The figures come from `IncomingBytes` in `AWS/Logs` for the query Lambda log group and `Invocations` in `AWS/Lambda`.
- Audit records. In dev, answered records were at most 1,664 bytes (23 records) and refused records at most 1,449 bytes (25 records), out of 62 records in `/rag/audit-retrieval`. So the 1,764-byte refusal above is larger than every dev record, and an answered record is not larger than it.
- Bedrock model invocation logging. It is off unless context `invocationLogging=on`, and it is off in dev.

### A month at the production cap

At the cap of 125 questions a day (`dailyCap`, `deployment/production.json`), a month of 30 days holds 3,750 questions.

| Mix | Arithmetic | USD a month |
|---|---|---:|
| Every question a first question, every size at its maximum | 3,750 × 0.039569 | 148.38 |
| Every question a follow-up with 6 full earlier questions and answers | 3,750 × 0.175838 | 659.39 |

The production budget that these totals compare with is `monthlyBudgetUsd`.

### Fixed monthly costs

These costs do not depend on questions. Nobody has measured them, because they depend on the size of the production corpus and its daily change rate:

- S3 Vectors storage: 0.06 USD a GB-month.
- Ingestion, twice a day, of changed content only (SHA check): embedding at 0.000026004 USD per 1,000 tokens, S3 Vectors PUT at 0.20 USD a GB, and Step Functions at 0.000025 USD a state transition.
- DynamoDB storage: free for the first 25 GB-months.
- CloudWatch Logs storage: 0.03 USD a GB-month, 30-day retention.

## Prices

The arithmetic above uses `eu-west-1` list prices from the AWS Price List API (`GetProducts`) and AWS pricing pages (read on 2026-12-22; the Price List was published on 2026-12-10). The `eu.` profile bills at the "Regional" usage type (~10 % above the Global profile). Prices of rejected options live on [Why this design](why-this-design.md).

??? note "AWS list prices and SKUs (eu-west-1)"

    | Item | Price (USD) | Unit | SKU (Price List API, eu-west-1) |
    |---|---:|---|---|
    | Claude Haiku 4.5 input, `eu.` profile | 1.10 | 1 million tokens | `Y5XUHY8VXAWRCZYQ` (`EU-MP:EU_InputTokenCount-Units`, "Regional") |
    | Claude Haiku 4.5 output, `eu.` profile | 5.50 | 1 million tokens | `KNQVRYRHS3G7EDBA` (`EU-MP:EU_OutputTokenCount-Units`, "Regional") |
    | Titan Text Embeddings V2 | 0.000026004 | 1,000 tokens | `3WCTR7VK48VUCXDZ` |
    | Guardrail contextual grounding | 0.10 | 1,000 text units | `YHDM8CUH7R33FGFC` |
    | Guardrail content filters (prompt attack is a content filter) | 0.15 | 1,000 text units | `DNBN6C5UR33R4K85` |
    | Guardrail sensitive information (personal data) | 0.10 | 1,000 text units | `NPW68ZD7BGZPHCV6` (paid); regex filter SKU `CBYZU98UJTTT7AGT` is 0 USD ([pricing page](https://aws.amazon.com/bedrock/pricing/)) |
    | S3 Vectors `QueryVectors` | 0.0025 | 1,000 requests | `ZKD7YDW4CCCFT4D4` |
    | S3 Vectors storage | 0.06 | GB-month | `YETM5A6BS576AP85` |
    | S3 Vectors PUT | 0.20 | GB put | `UE6SCDEFKZ5FG6ZE` |
    | S3 Vectors query bytes returned | 0.01 | GB | `75VMCJJK9UG9PEZ7` |
    | Lambda requests (x86) | 0.20 | 1 million requests | `B5V2RNHAWGVJBZD3` |
    | Lambda compute (x86, first tier) | 0.0000166667 | GB-second | `SGGKTWDV7PGMPPSJ` |
    | API Gateway REST requests (first 333 million) | 3.50 | 1 million requests | `97HEGEHSUXEP2W8Y` |
    | DynamoDB on-demand reads | 0.1415 | 1 million read units | `3ERQSZWPAMX2JWHN` |
    | DynamoDB on-demand writes | 0.705 | 1 million write units | `F4EZE5SAMS3D49NJ` |
    | CloudWatch Logs ingestion (Standard) | 0.57 | GB | `KJBTQPDHW2H92B8Y` |
    | CloudWatch Logs storage | 0.03 | GB-month | `M93YPPU987S2T6U9` |
    | Step Functions Standard | 0.000025 | state transition | `XGGWEYVMS82UQ68Y` |
