# Why this design

In order to choose an architecture for about 25 daily users that keeps the index in our own EU S3 bucket, enforces a hard daily cap and cites or refuses every answer, we compared AWS's recommended options against our [requirements](requirements.md). We built HIBA on a customer-managed Bedrock [Knowledge Base](../glossary.md#search) backed by S3 Vectors in `eu-west-1`, with custom code for hybrid search, cost controls and auditing. To see running costs, read [Cost](cost.md).

## What AWS recommends and what we require

The AWS decision guide recommends trying Amazon Q Business first, then Bedrock Knowledge Bases, then a custom build. Our constraints filter those options:

- Low traffic (~25 daily users) under 1 org-wide [Daily question cap](../glossary.md#cost-limits) and Spend stop.
- EU-only storage (`eu-west-1`) and `eu.` model profiles, verified before deploy.
- Index owned in our own S3 Vectors bucket.
- Cite-or-refuse [Grounding](../glossary.md#answers-and-refusals), visible index age and an audit record on every request.
- Libraries and frameworks must remove more code than they add ([ADR-0014](../adr/0014-a-library-must-remove-more-code-than-it-adds.md)).

## Why we did not choose a managed option

In order of AWS's recommendation, each managed option breaks at least one requirement:

- Amazon Q Business has no GitLab connector, does not let us pin the model, and costs about 400 USD a month for 100 users. Closed.
- Managed Knowledge Base (where Bedrock runs its own index) cannot use our S3 Vectors bucket and does not document EU-only model processing for its managed models. Closed.
- Customer-managed Knowledge Base on OpenSearch Serverless carries standing OCU compute cost for low traffic (whether a 0-OCU collection group works with a Bedrock Knowledge Base is unverified), and its Confluence connector is closed to new customer-managed Knowledge Bases.
- AWS reference samples (`aws-samples/bedrock-chat`, Generative AI Application Builder, archived `aws-genai-llm-chatbot`) lack cite-or-refuse grounding and a hard daily cap, default to `us-east-1`, and add more code than they remove.
- Amazon Kendra is closed to new customers.

??? note "Cost and SKU detail for rejected options"

    Prices come from the AWS Price List API for `eu-west-1` and AWS pricing pages, read on 2026-12-22 (the Price List was published on 2026-12-10).

    | Option | Price or SKU | Source |
    |---|---|---|
    | Amazon Q Business | about 400 USD a month for 100 Business Lite users plus 1 Starter Index unit: 100 × 3 USD + 0.140 USD × 24 × 30 = 400.80 USD (the Pro plan, 20 USD a user, costs more) | AWS pricing page |
    | Managed Knowledge Base | about 4 USD per 1,000 agentic calls plus 1 USD per 1,000 underlying Retrieve calls plus 5 USD per GB-month | AWS pricing page |
    | OpenSearch Serverless OCU | 0.251 USD an hour; SKU `2YZ5SY9HGB8A5FTN` (search), `DBZRWXD8CUQAHNXK` (indexing) | Price List API, `eu-west-1` |
    | OpenSearch Serverless collection group minimum | 0 OCUs for indexing and search (Bedrock Knowledge Base compatibility unverified) | [Managing capacity limits for Amazon OpenSearch Serverless](https://docs.aws.amazon.com/opensearch-service/latest/developerguide/serverless-scaling.html) |

## What we chose

We chose a customer-managed Knowledge Base on S3 Vectors split across 2 CloudFormation stacks, `RagIngestionStack` and `RagRetrievalStack`, as recorded in [ADR-0016](../adr/0016-the-system-is-2-stacks-around-a-knowledge-base-on-our-own-s3-vector-bucket.md). It has the lowest running cost and gives us direct control over hybrid search (calling S3 Vectors `QueryVectors` directly), the Answer policy, index age, the daily cap and auditing. Reranking (`rerankerModelArn`) is optional and off by default, as the [configuration reference](../deploy/configuration-reference.md) lists.

## Why not native AWS agents or a framework

Most of the path is already native AWS (S3 Vectors, Bedrock Converse, Guardrails, AWS Budgets, API Gateway). Our code holds only what AWS does not provide: hybrid retrieval, the [Budget watcher](cost.md#daily-question-cap-spend-stop-and-monthly-budget), index age, the daily cap, auditing and importers. None of the agent or framework options replace those cleanly:

- AgentCore Harness or Runtime runs an agentic loop whose variable model calls put a question at an estimated 1.6 to 3.5 times current cost (calculated, not measured) while still needing our Lambda for the cap, Grounding check and audit.
- AgentCore Memory duplicates `ConversationTable`, and AgentCore Gateway cannot run the Grounding check or enforce per-user limits without a per-user token (it could only expose our own MCP server, a separate future decision). We do use AgentCore Evaluations outside the answer path.
- Classic Bedrock Agents is in maintenance mode and closed to new customers.
- Frameworks (Strands, LangChain, LangGraph, LlamaIndex) would wrap a single model call while leaving cost controls, grounding and audit to us, adding more code than they remove.
- Standalone SaaS products (Amazon Quick, Atlassian Rovo, GitLab Duo, Glean) bring separate UIs outside Backstage and have no documented EU-only model processing covering both GitLab and Confluence (unconfirmed with vendors).

## What would change the decision

A closed option stays closed unless we decide to reopen it. Managed Knowledge Base reopens only if we drop the rule that the index lives in our own S3 bucket. An agentic loop reopens only with evidence from the Evaluation set and a new ADR. Every settled choice is listed in [Current decisions](../current-decisions.md) and recorded in the [ADRs](../adr/index.md).

## Evidence on answer accuracy

Anthropic measured 49 % fewer failed retrievals with contextual embeddings plus keyword search, and 67 % fewer with reranking (on Anthropic's datasets, not ours).

Hybrid search's BM25 keyword half matches exact identifiers (such as `"Error code TS-999"`) directly in the page text. In a dev comparison of semantic versus hybrid search on 25 Evaluation cases (scoring script not kept), recall at 12 matched across categories while exact-identifier recall at 1 rose from 4 to 5 and recall at 5 rose from 7 to 8.

We have not benchmarked S3 Vectors against another engine, compared answer models, or measured Rerank. The planned evidence is the real-corpus [Company evaluation set](../deploy/company-evaluation-set.md).
