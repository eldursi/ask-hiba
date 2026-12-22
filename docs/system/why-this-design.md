# Why this design

In order to choose an architecture for about 25 daily users that keeps the index in our own EU S3 bucket, enforces a hard daily cap and cites or refuses every answer, we built HIBA on a customer-managed Bedrock [Knowledge Base](../glossary.md#search) backed by S3 Vectors in `eu-west-1`, with custom code for hybrid search, cost controls and auditing. To see running costs, read [Cost](cost.md).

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

## What we chose

We chose a customer-managed Knowledge Base on S3 Vectors split across 2 CloudFormation stacks, `RagIngestionStack` and `RagRetrievalStack`, as recorded in [ADR-0016](../adr/0016-the-system-is-2-stacks-around-a-knowledge-base-on-our-own-s3-vector-bucket.md). It has the lowest running cost and gives us direct control over hybrid search (calling S3 Vectors `QueryVectors` directly), the Answer policy, index age, the daily cap and auditing. Reranking (`rerankerModelArn`) is optional and off by default, as the [configuration reference](../deploy/configuration-reference.md) lists.

## Why not native AWS agents or a framework

Most of the path is already native AWS (S3 Vectors, Bedrock Converse, Guardrails, AWS Budgets, API Gateway). Our code holds only what AWS does not provide: hybrid retrieval, the [Budget watcher](cost.md#daily-question-cap-spend-stop-and-monthly-budget), index age, the daily cap, auditing and importers. None of the agent or framework options replace those cleanly:

- AgentCore Harness or Runtime runs an agentic loop whose variable model calls put a question at an estimated 1.6 to 3.5 times current cost (calculated, not measured) while still needing our Lambda for the cap, Grounding check and audit.
- AgentCore Memory duplicates `ConversationTable`, and AgentCore Gateway cannot run the Grounding check or enforce per-user limits without a per-user token (it could only expose our own MCP server, a separate future decision). We do use AgentCore Evaluations outside the answer path.
- Classic Bedrock Agents is in maintenance mode and closed to new customers.
- Frameworks (Strands, LangChain, LangGraph, LlamaIndex) would wrap a single model call while leaving cost controls, grounding and audit to us, adding more code than they remove.
- Standalone SaaS products (Amazon Quick, Atlassian Rovo, GitLab Duo, Glean) bring separate UIs outside Backstage and have no documented EU-only model processing covering both GitLab and Confluence (unconfirmed with vendors).

## Evidence on answer accuracy

We have not benchmarked S3 Vectors against another engine, compared answer models, or measured Rerank. The planned evidence is the real-corpus [Company evaluation set](../deploy/company-evaluation-set.md).
