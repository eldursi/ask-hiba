# Cost

We limit what HIBA spends with a daily question cap, a Spend stop and a monthly budget, and a question costs at most about 5 US cents, or about 19 US cents for a follow-up. To see why we chose this design, read the [ADR on cost control](../adr/0007-3-independent-layers-control-the-cost-of-the-whole-project.md).

## Daily question cap, Spend stop and monthly budget

In order to stop spending on answers, we set a daily question cap, a Spend stop and a monthly budget. The Spend stop is an item in `FreshnessTable` that closes `/query` until a person clears it. All 3 limits apply to answers only.

[![The question path checks index age, the spend stop and the daily question cap before any model call](../assets/slides/cost-timeline.png)](../assets/slides/cost-timeline.png)

??? example "Watch the limits check a question"

    ![The question path checks index age, the spend stop and the daily question cap before any model call](../assets/slides/cost-timeline.gif)

To see the limits check in the context of a whole question, open [Ask a question in the repo explorer](repo-explorer.html#question).

The [Daily question cap](../glossary.md#daily-question-cap) is one limit for all users, counted per UTC day. Every question that passes the Spend stop check and stays under the cap uses 1 unit, whatever number of model, search, guardrail, Rerank or retry calls it makes. Set the cap with the context key `dailyCap` (code default in the [configuration reference](../deploy/configuration-reference.md#required-context-keys)). When a day's questions exceed the cap, the API returns HTTP 429 and the cap alarm emails `opsAlertEmail` via the ops SNS topic. [Limits on the question path](question-path-reference.md#limits-on-the-question-path) gives each other request limit and its value.

In order to check the cap before each question reaches the model, the query Lambda, the Lambda that answers requests, reads the index age from DynamoDB first and then runs the cost guard before conversation lookup, retrieval or any model call. The cost guard makes 2 DynamoDB calls in `FreshnessTable`, with no transaction: a strongly consistent read of the Spend stop item, then one conditional update that adds 1 to the day's counter while it is under the cap. The read client makes up to 3 attempts and the update client makes 1, and the code retries only a throttled update, at most 2 times, with a random wait. A question that either check rejects gets HTTP 429 and does not increase the counter. When the cost guard itself fails, because a DynamoDB call fails (including a throttled update that fails after its 2 retries), the API returns HTTP 502 and the question gets no answer. When the request deadline passes while the update waits to retry, the answer path has already stopped at the deadline, so the API returns HTTP 504 `answering/timeout` instead.

??? example "The daily question cap"

    ```mermaid
    %%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
    flowchart TB
        Q[Question] --> GATE[Check of the Spend stop and the daily cap: strong read of the Spend stop<br/>then one conditional counter update]
        KS[(Spend stop item: set)] -.strongly consistent GetItem.-> GATE
        GATE -->|over cap or Spend stop| BLOCK[429 - no model call]
        GATE -->|under cap| GEN[Generate, Answer policy]
        GATE -->|DynamoDB call fails| FAULT[502 - no model call]
        BLOCK -.ObservabilityCapReachedAlarm<br/>when over cap.-> OPS[OpsAlerts]
    ```

The Spend stop is set by the Budget watcher, the Lambda that AWS Budgets notifies, when the monthly budget is used up, or by a person. While it is set, every question returns 429 `cost/spend-stop`, and a blocked question does not increase the day's counter. It has no expiry and stays across the month boundary until a person clears it. [Spend stop](../operations.md#spend-stop) in operations says how to set or clear it by hand.

In order to stop spending when the monthly budget is used up, we set a monthly AWS budget filtered on the `project` tag. It alerts at 50 % and 80 % of actual spend and at 100 % of forecast spend, and at 100 % of actual spend AWS Budgets notifies the Budget watcher Lambda to set the Spend stop. Set the monthly budget to at least `dailyCap × 30 × 0.07` USD, rounded up, and keep the 84 USD default when that result is 84 USD or less. The factor 0.07 is the cost in USD that the rule assumes for one question. When the monthly budget is lower than the rule gives, the Spend stop closes `/query` before the cap does.

Two more alerts email `OpsAlerts`: a daily budget (`dailyBudgetUsd`) and a Cost Anomaly alert at 10 USD or more. Set `dailyBudgetUsd` to at least `dailyCap × 0.07` USD, and keep the 20 USD default when that result is 20 USD or less. The [configuration reference](../deploy/configuration-reference.md) lists all budget defaults.

The monthly budget counts only spend that carries the `project` tag. CDK creates an application inference profile, a tagged copy of the `eu.` inference profile, and the query Lambda calls the generation and non-answer check models through it. Embedding and Rerank calls use their model ARNs directly, so they carry no `project` tag and the budget does not count them.

Four CloudWatch alarms report cost limits and Budget watcher failures: the daily cap, the Spend stop engaged, an unrecognised Budgets message, and Budget watcher errors. The [runbook](../RUNBOOK.md) says what each means and what to check first, the diagram below draws them, and [Fill the deployment file](../deploy/prepare.md#fill-the-deployment-file) sets the production values.

AWS Budgets notifies the budget topic, which starts the Budget watcher Lambda.

??? example "The Budget watcher"

    ```mermaid
    %%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
    graph TD
        subgraph ing["AskHibaIngestionStack - owns the Corpus"]
            OPS["SNS OpsAlerts"]
            STATE["DynamoDB FreshnessTable - Spend stop item"]
        end

        subgraph ret["AskHibaRetrievalStack - answers"]
            BRK["Lambda Budget watcher - its log group and errors feed 3 alarms"]
            PROF["application inference profile - CDK copy of modelArn, tagged project=ask-hiba"]
            BUDG["AWS Budgets monthly - user:project ask-hiba filter, 100 percent starts the Budget watcher"]
            BSNS["SNS BudgetAlarmTopic - Budget watcher topic"]
            DBUD["AWS Budgets daily - alert only, tag-scoped"]
            ANOM["Cost Anomaly Detection - monitor and subscription, IMMEDIATE"]
        end

        PROF -.->|"model spend"| BUDG
        BUDG --> BSNS --> BRK
        BRK -->|"PutItem spend-stop<br/>only"| STATE
        BRK -.->|"Spend stop set,<br/>unrecognised message,<br/>Budget watcher errors"| OPS
        BUDG -.->|"50 and 80 percent,<br/>forecast 100 percent"| OPS
        DBUD -.->|"100 percent"| OPS
        ANOM -.->|"anomaly"| OPS
    ```

### What the limits do not cover

In order to show where the cost limits fall short, we list each gap. The [probe recipes](../probe-recipes.md) hold the commands that the table cites: R3, which invokes the Budget watcher with a made-up Budgets message, and R12, which lists the subscriptions of the ops topic.

| Gap | Detail | Next step |
|---|---|---|
| Rejected requests still cost a little | A request rejected at the entry (origin, content type or JSON) reads nothing and writes a best-effort audit event. A request stopped inside the answer path first reads the source records. | Caller fairness is open work |
| Failed requests use the Daily question cap | Generation, grounding, the timeout and the audit write all run after the counter increment, so 3 failed retries use 3 units of the Daily question cap (inferred). Nothing reports it. | Design, Medium: a refund, or counting only answered requests |
| The cost tag is not active | Both budgets filter on the `project` cost-allocation tag. Without the active tag they match nothing, so they never notify and never set the Spend stop. The daily question cap still bounds the spend. The pre-deploy checks of the dev deploy script include a check for the active tag, which WARNs on a first deploy, when no stack exists yet, or when it cannot read the tag status, and FAILs once `AskHibaIngestionStack` or `AskHibaRetrievalStack` exists. `pnpm run deploy:review` applies the same rule and refuses to write the review. Probe: `aws ce list-cost-allocation-tags --tag-keys project --region us-east-1`. | Design, Medium: a person checks the tagged model spend |
| Budget data lags | AWS updates Budgets data "up to three times a day ... typically 8-12 hours after the previous update". So spend can pass the limit before the Spend stop is set. The daily question cap bounds the overrun. Nothing reports it. | Low |
| AWS changes the wording of the Budgets message | The Budget watcher accepts a message that holds "AWS Budget Notification", the account id and a budget name, taken from a "Budget Name:" line or a "for budget:" sentence. The format is not a documented AWS contract, and the repository holds no captured real message. When AWS changes the wording, the Budget watcher declines and logs `budget-notification-not-engaged` with `ASK_HIBA_BUDGET_WATCHER_UNRECOGNISED`. The monthly budget then does not set the Spend stop until a person sets it by hand (row 5.6 in [Status and risks](status-and-risks.md#operations)). `CostControlBudgetWatcherUnrecognisedAlarm` reports the first such line. Probe: R3 with a message that lacks "AWS Budget Notification" or a budget name. | Test missing, Low: a captured real Budgets message as the test fixture |
| The Budget watcher fails | An error, or a missing permission on the `spend-stop` item of `FreshnessTable`, stops it. The Spend stop is then not set on a budget breach until a person sets it by hand (row 5.6 in [Status and risks](status-and-risks.md#operations)), and the daily question cap still bounds the spend. `CostControlBudgetWatcherErrorsAlarm` reports the first error in 5 minutes. | Test missing, Low: no probe makes the Budget watcher fail on purpose |
| The daily budget and Cost Anomaly only send email | The daily budget (`dailyBudgetUsd`) and the Cost Anomaly subscription email `OpsAlerts`, and nothing stops the spend. An unconfirmed subscription or an unread alert lets the spend run to the monthly budget. Probe: R12 for the subscription. | Design, Low: the monthly budget sets the Spend stop |
| The sync is not capped | The budget and the Spend stop close `/query` only. They do not stop import or indexing, so a large first sync still runs. | None |

## What a question costs

The production monthly budget is 263 USD and counts only the tagged spend, so without the Rerank fee. The first-question upper bound stays below 0.07 USD, the cost per question that the 263 USD budget allows at the cap of 125 questions a day, but the follow-up upper bound does not, so heavy follow-up use can set the Spend stop. The bounds use the maximum size of every input.

The projection covers the answer path: the search, the Rerank call and the calls in the table below. We take list prices for eu-west-1, with no free tier and no discount. We project the cost with Claude Haiku 4.5 on the `eu.` inference profile, the model dev uses.

### Calls per question

In order to count what a question costs, we list the calls it makes on each path. A refusal before grounding happens when the answer has nothing to ground or cite, or when the input-output guardrail blocks the question. When the search returns no passage and no earlier cited passage exists, the question is refused with no Rerank call and no answer call. The columns for a refusal are for a first question; a follow-up refusal also pays the rewrite call.

| Call | First question, answered | Follow-up, answered | Refusal before grounding | Refusal, nothing retrieved |
|---|---:|---:|---:|---:|
| Titan Text Embeddings V2 `InvokeModel` (the question) | 1 | 1 | 1 | 1 |
| S3 Vectors `QueryVectors` (hybrid, 100 candidates; 2 when the full-text field is still building) | 1 | 1 | 1 | 1 |
| Bedrock `Rerank` (Cohere Rerank 3.5, 100 candidates, keeps 20) | 1 | 1 | 1 | 0 |
| `Converse` rewrite (Haiku, no guardrail) | 0 | 1 | 0 | 0 |
| `Converse` answer (Haiku, input-output guardrail) | 1 | 1 | 1 | 0 |
| `ApplyGuardrail` contextual grounding | 1 | 1 | 0 | 0 |
| `Converse` non-answer check (Haiku) | 1 | 1 | 0 | 0 |

### Token and text sizes

In order to bound the cost, we size each input at its maximum for the default settings, because the recorded dev answers hold latency and answer length only and no token counts. The settings accept more, for example up to 4,096 output tokens. The code leaves the reranker off, and the deploys set a reranker model ([configuration reference](../deploy/configuration-reference.md)). With a reranker, retrieval fetches 100 candidates (`rerankCandidates`) and Rerank keeps 20 (`passagesToModel`) for the model, so the sizes and totals below are for 20 passages.

| Input | Upper bound | Derivation |
|---|---:|---|
| Question | 8,500 tokens | The question limit of 4,000 characters. The bound is the count for 4,000 rare CJK characters, about 8,465 tokens, rounded up. |
| Passages | 10,240 tokens | 20 passages (`passagesToModel` default) × 512 tokens (`maxTokens`). The count excludes the passage titles (`[n] title` before each passage) that the code also sends |
| Answer system prompt | 1,048 tokens | 1,048 characters |
| Answer output | 800 tokens | `generationMaxTokens` default |
| Earlier passages (follow-up) | 2,560 tokens | 5 earlier passages × 512 tokens, counted like the passages above, so without their headers |
| Answer call input | 22,280 tokens | 1,048 + 10,240 + 8,500 + 2,492. The 2,492 characters are the `Passages:` and `Question:` labels and the tag pair with a 36-character boundary around each of the 20 passages. |
| Earlier questions and answers (follow-up) | 55,800 tokens | 6 questions and answers (`conversationWindowTurns` default) × (8,500 + 800) |
| Follow-up answer call input | 81,260 tokens | 1,048 + 10,240 + 8,500 + 3,112 + 2,560 + 55,800. The 3,112 characters are the same labels and tags around 25 passages (20 from this turn, 5 earlier). |
| Rewrite call | 67,289 in, 200 out | 2,801-character prompt + 55,800 + 8,500 + 188 characters of transcript tags and `User:` and `Assistant:` labels; the rewrite call asks for at most 200 output tokens |
| Non-answer check | 10,150 in, 8 out | 563-character prompt + 8,500 + 800 + 244 characters of tags (4 occurrences of a 36-character boundary), rounded up to the next 50; the check asks for at most 8 output tokens |
| Rerank | 2 queries | 100 candidates of up to 512 tokens. One Rerank query holds up to 100 document chunks of up to 500 tokens, including the question, and a longer document is split into several. In the worst case every candidate splits in 2, which makes 200 chunks and 2 queries |
| Grounding check | 56 text units | Before the call, the query Lambda cuts each input to its limit: source 50 + query 1 + answer 5. AWS bills all 3: it counts "all the characters in the source, query, and model response" ([Amazon Bedrock pricing](https://aws.amazon.com/bedrock/pricing/)) |
| Input-output Guardrail (content and prompt attack) | 4 text units | 4,000 characters; 1 text unit = 1,000 characters |
| Personal-data masking | 5 text units | Masking runs in the Converse call on the whole answer, before grounding. So the 5,000-character grounding clamp does not bound it. The bound is 800 output tokens × characters per token / 1,000, so 5 units holds at 6.25 characters a token or less |

### Cost per question

| Item | Arithmetic | First question | Follow-up |
|---|---|---:|---:|
| Embedding | 8,500 / 1,000 × 0.000026004 | 0.000221 | 0.000221 |
| Rewrite | 67,289 × 1.10 / 1 M + 200 × 5.50 / 1 M | 0 | 0.075118 |
| Answer | 22,280 (follow-up: 81,260) × 1.10 / 1 M + 800 × 5.50 / 1 M | 0.028908 | 0.093786 |
| Input-output Guardrail (content and prompt attack) | 4 × 0.15 / 1,000 | 0.000600 | 0.000600 |
| Personal-data masking | 5 × 0.10 / 1,000 | 0.000500 | 0.000500 |
| Grounding check | 56 × 0.10 / 1,000 | 0.005600 | 0.005600 |
| Non-answer check | 10,150 × 1.10 / 1 M + 8 × 5.50 / 1 M | 0.011209 | 0.011209 |
| `QueryVectors` | 1 × 0.0025 / 1,000 | 0.000003 | 0.000003 |
| Lambda | 0.5 GB × 25 s (timeout) × 0.0000166667 + 1 request | 0.000209 | 0.000209 |
| API Gateway (question only) | 1 × 3.50 / 1 M | 0.000004 | 0.000004 |
| DynamoDB, cost guard | 1 read unit + 1 write unit | 0.000001 | 0.000001 |
| Audit record | 1,764 bytes (the audit record of a refusal; an answered record is larger) × 0.57 / GB | 0.000001 | 0.000001 |
| Total of the rows above | | 0.0473 | 0.1873 |
| Rerank (outside the budget) | 2 queries × 2.00 / 1,000 | 0.004000 | 0.004000 |
| Total with Rerank | | 0.0513 | 0.1913 |

The Haiku calls account for 85 % (first question) to 96 % (follow-up) of the total without Rerank. One Rerank query costs 0.002 USD, so the fee is 0.002 USD when the 100 candidates stay within 100 chunks, and 0.004 USD at the worst case above.

The Embedding row (0.0002 USD) is also outside the budget, because embedding calls carry no `project` tag. Some items are not in the total:

- DynamoDB calls other than the cost guard (source records, conversation). Each extra write unit a question adds 0.0026 USD a month at the cap.
- S3 Vectors bytes processed and returned, which depend on the index size.
- Bedrock model invocation logging. It is off unless context `invocationLogging=on`.

### A month at the production cap

At the cap of 125 questions a day (`dailyCap`, `deployment/production.json`), a month of 30 days holds 3,750 questions.

| Mix | Arithmetic | USD a month |
|---|---|---:|
| Every question a first question, every size at its maximum | 3,750 × 0.047255 | 177.21 |
| Every question a follow-up with 6 full earlier questions and answers | 3,750 × 0.187251 | 702.19 |
| Rerank fee alone, at 2 queries a question (1 query a question: 7.50) | 3,750 × 0.004 | 15.00 |

### Fixed monthly costs

These costs depend on the size of the production corpus and its daily change rate, so this page gives no total:

- S3 Vectors storage: 0.06 USD a GB-month.
- Ingestion, twice a day, of changed content only (SHA check): embedding at 0.000026004 USD per 1,000 tokens, S3 Vectors PUT at 0.20 USD a GB, and Step Functions at 0.000025 USD a state transition.
- DynamoDB storage: free for the first 25 GB-months.
- CloudWatch Logs storage: 0.03 USD a GB-month, 30-day retention.

## Prices

The arithmetic above uses `eu-west-1` list prices from the AWS Price List API (`GetProducts`) and AWS pricing pages. The `eu.` profile bills at the "Regional" usage type (~10 % above the Global profile). Prices of rejected options live in [ADR-0016](../adr/0016-the-system-is-2-stacks-around-a-knowledge-base-on-our-own-s3-vector-bucket.md#options-we-did-not-choose).

??? note "AWS list prices and SKUs (eu-west-1)"

    | Item | Price (USD) | Unit |
    |---|---:|---|
    | Claude Haiku 4.5 input, `eu.` profile | 1.10 | 1 million tokens |
    | Claude Haiku 4.5 output, `eu.` profile | 5.50 | 1 million tokens |
    | Titan Text Embeddings V2 | 0.000026004 | 1,000 tokens |
    | Cohere Rerank 3.5 | 2.00 | 1,000 queries; 1 query holds up to 100 document chunks ([pricing page](https://aws.amazon.com/bedrock/pricing/)) |
    | Guardrail contextual grounding | 0.10 | 1,000 text units |
    | Guardrail content filters (prompt attack is a content filter) | 0.15 | 1,000 text units |
    | Guardrail sensitive information (personal data) | 0.10 | 1,000 text units; the regex filter is 0 USD ([pricing page](https://aws.amazon.com/bedrock/pricing/)) |
    | S3 Vectors `QueryVectors` | 0.0025 | 1,000 requests |
    | S3 Vectors storage | 0.06 | GB-month |
    | S3 Vectors PUT | 0.20 | GB put |
    | S3 Vectors query bytes returned | 0.01 | GB |
    | Lambda requests (x86) | 0.20 | 1 million requests |
    | Lambda compute (x86, first tier) | 0.0000166667 | GB-second |
    | API Gateway REST requests (first 333 million) | 3.50 | 1 million requests |
    | DynamoDB on-demand reads | 0.1415 | 1 million read units |
    | DynamoDB on-demand writes | 0.705 | 1 million write units |
    | CloudWatch Logs ingestion (Standard) | 0.57 | GB |
    | CloudWatch Logs storage | 0.03 | GB-month |
    | Step Functions Standard | 0.000025 | state transition |

## Documentation requests

Each documentation request incurs an API Gateway request charge and an S3 GET charge, plus data transfer and storage: 10,000 requests add 0.035 USD for API Gateway at the rate in the pricing table. Documentation requests do not call Bedrock or consume the Daily question cap. Standard endpoint parameters have no additional storage or default-throughput access charge, and higher-throughput Parameter Store access has separate charges. [Documentation hosting](aws-resources.md#documentation-hosting-and-endpoint-parameters) describes the routes and throttles.
