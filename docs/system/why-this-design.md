# Why this design

This page explains why we built HIBA on a Bedrock Knowledge Base that stores its vectors in S3 Vectors, and why we did not take one of the AWS options or a framework. It is written for the owner who judges the engine choice. What the system costs is on the [cost](cost.md) page.

Some words used below:

- A Knowledge Base is the Bedrock service that cuts documents into chunks and turns them into vectors. It also stores and searches them.
- S3 Vectors is the AWS service that stores vectors in a bucket. Ours is a customer-managed Knowledge Base on S3 Vectors in eu-west-1.
- A Managed Knowledge Base is a newer Bedrock Knowledge Base type. Bedrock picks and runs its own index, so it cannot use our S3 Vectors bucket.
- Hybrid search combines keyword search with vector search. A reranker reorders the retrieved passages by relevance.

The prices on this page come from the AWS Price List API for eu-west-1 and from the AWS pricing pages. The date we read the Price List API values is not recorded. A claim that nobody has proven yet carries the mark `[VERIFY]`, and a claim that is our own calculation says so.

## The starting point and what it requires

This section states what AWS recommends by default and what our situation requires from any option. The AWS decision guide says to try Amazon Q Business first, then Bedrock Knowledge Bases, then a custom build. Our choice is a Knowledge Base with custom code around it, between the second and the third option. The rest of this page gives the reason for each step away from Q Business.

Our situation sets the requirements that each option must meet:

- About 25 people use HIBA each day, and a daily cap limits the questions of all of them together.
- Storage, vectors and embeddings stay in eu-west-1. Generation and the grounding check use `eu.` cross-Region profiles, which stay in EU Regions, and the deploy refuses a model whose destination Regions leave the EU.
- The owner wants to own the index, so the index must be in our own S3 vector bucket.
- Every answer must cite its sources or refuse, show the index age, count against a hard daily cap and leave an audit record.
- No framework is excluded by name. A library or framework earns its place only when it removes more code than it adds.

| Requirement | Where it is set |
|---|---|
| Daily cap | `dailyCap` in `deployment/production.json` |
| EU-only model check | `infra/model-region-check.ts`; `AGENTS.md` rule 1 |
| Library rule | `AGENTS.md` rule 11 |

## Why we left the managed options

This section goes through each AWS option in the order AWS recommends it, and says what breaks for us.

Amazon Q Business gives per-user permissions through Identity Center and connectors for Confluence, Jira and GitHub. However, it has no GitLab connector, we cannot choose or pin its model, and it costs 402 USD a month at a flat rate for 100 users. AWS also calls Quick Suite its "next evolution". The owner closed Q Business as an option.

A Managed Knowledge Base gives more than ours: hybrid search is always on, a managed reranker works with the managed embedding model, it has native connectors including Confluence, it schedules syncs and it accepts your own KMS key. However, Bedrock keeps its data store, so it cannot use our S3 vector bucket. Additionally, AWS does not say where its managed models run, so we cannot confirm that it meets the EU rule. It costs about 4 USD per 1,000 agentic calls plus 5 USD per GB-month. The owner closed this option, and it reopens only if the owner drops the rule that the index is in our own bucket.

A customer-managed Knowledge Base on OpenSearch Serverless is the nearest custom option. AWS documents Knowledge Base hybrid search on RDS, OpenSearch Serverless and MongoDB, but not on S3 Vectors, so our code calls the S3 Vectors hybrid query itself. The Confluence connector for a customer-managed Knowledge Base also works only with OpenSearch Serverless, and it is closed to new customer-managed Knowledge Bases.

The problem with OpenSearch Serverless is the standing cost. A collection with a minimum capacity above 0 OCUs costs money with or without questions, which did not fit about 25 daily users. A collection group accepts a minimum of 0 OCUs for indexing and for search, so idle compute can cost 0, and an OCU above the minimum costs 0.251 USD an hour in eu-west-1. Whether a Bedrock Knowledge Base works on a collection group with 0 OCUs is unknown `[VERIFY]`: it needs a test Knowledge Base.

The AWS samples, such as `aws-samples/bedrock-chat` and the Generative AI Application Builder solution, give Cognito sign-in with WAF, hybrid search through OpenSearch Serverless, multi-tenant Knowledge Bases and WebSocket streaming. However, they have no cite-or-refuse check and no hard daily question cap. By default anyone with the URL can sign up, and they default Bedrock to us-east-1. AWS support for the Application Builder has an announced end date, and AWS points to the native Bedrock Knowledge Base instead. `aws-genai-llm-chatbot` is archived. The library rule applies to the samples: a library earns its place by removing more code than it adds. Amazon Kendra is closed to new customers.

| Option | Price or SKU | Source |
|---|---|---|
| Amazon Q Business | 402 USD a month, flat at 100 users | AWS pricing page |
| Managed Knowledge Base | about 4 USD per 1,000 agentic calls plus 5 USD per GB-month | AWS pricing page |
| OpenSearch Serverless OCU | 0.251 USD an hour | Price List API, eu-west-1 |
| OpenSearch Serverless OCU, search | SKU `2YZ5SY9HGB8A5FTN` | Price List API, eu-west-1 |
| OpenSearch Serverless OCU, indexing | SKU `DBZRWXD8CUQAHNXK` | Price List API, eu-west-1 |
| OpenSearch Serverless minimum of 0 OCUs | | [Managing capacity limits for Amazon OpenSearch Serverless](https://docs.aws.amazon.com/opensearch-service/latest/developerguide/serverless-scaling.html) |

## What we chose

This section states the choice and what it gives us compared with the options above. We chose a customer-managed Knowledge Base on S3 Vectors, split over 2 stacks: `RagIngestionStack` and `RagRetrievalStack`. It has the lowest running cost of the options, it is plain CloudFormation, and it gives us full control of the answer check, the cost cap and the audit.

Compared with the AWS options, our choice differs on 2 parts. On the policy part, our answer path adds 4 things that the AWS reference designs do not have: cite or refuse, the index age on every answer, a hard daily cap and an audit record. On the retrieval part we are closer to the managed option, because we run hybrid search on the S3 Vectors index itself. A reranker runs only when a reranker model is configured, and none is configured by default. The setting that turns the reranker on is `rerankerModelArn`.

The decision and its accepted risks are in [ADR-0016](../adr/0016-the-system-is-2-stacks-around-a-knowledge-base-on-our-own-s3-vector-bucket.md).

## Why not native AWS agents or a framework

This section answers whether an agent service or a framework would replace any of our own code. Most of the answer path is already native AWS. S3 Vectors runs the search, Bedrock does the generation, the masking of personal data and the grounding check, AWS Budgets reports the spend and API Gateway throttles requests. Our own code holds the parts no AWS service offers: the hybrid retriever that calls the S3 Vectors search, the Budget watcher that sets the Spend stop, the index age on every answer, the daily question cap, the audit record and the importers. Therefore the question is whether a native agent service or a framework would replace those parts, and for each option below the answer is no for now.

- An AgentCore Harness or Runtime runs an agent loop. The model decides when to search, so the number of model calls per question varies, and our estimate from the price model puts a question at 1.6 to 3.5 times the current cost. This is a calculation, not a measurement `[VERIFY]`. The cap, the grounding check and the audit would still need our Lambda in front. We do not run an agent loop.
- AgentCore Memory would add a second store of user questions and answers, while `ConversationTable` already keeps the last turns. We do not use it.
- AgentCore Gateway needs a per-user token for per-user limits, and Backstage does not send one. Its limits fail open and are weak below about 1 request a second, and it cannot run the grounding check, which needs the source, the question and the answer together. We do not use it in the answer path. It can only expose our own MCP server, which is a separate decision.
- AgentCore Evaluations grades answers outside the answer path, so nothing speaks against it. We use it for evaluation.
- Bedrock Agents (classic) is in maintenance mode and closed to new customers. We do not use it.
- Strands, LangChain, LangGraph and LlamaIndex would sit around our 1 model call and still leave the cap, the grounding check and the audit to us. They therefore add more code than they remove, and we do not use them.
- Amazon Quick, Atlassian Rovo, GitLab Duo and Glean are separate products, each with its own UI, and not our Backstage chat. We found no documentation of EU-only model processing for both GitLab and Confluence in any of them. This is unverified `[VERIFY]`. We do not use them.

## What would change the decision

This section names the conditions under which the choice reopens. Only the owner reopens a closed option. The Managed Knowledge Base reopens only if the owner drops the rule that the index is in our own S3 bucket. An agent loop is a separate question: it reopens only with evidence from the Evaluation set and a new ADR.

The closures of the Managed Knowledge Base and Q Business are recorded in the [decision log](../decision-log.md#d-149), the MCP rule in [its entry](../decision-log.md#d-152), and the rule against an agent loop in [the agentic loop entry](../decision-log.md#d-142).

## Evidence on answer accuracy

This section lists what we know about retrieval accuracy, and what we have not measured. Anthropic measured 49 % fewer failed retrievals with contextual embeddings plus keyword search, and 67 % fewer with reranking added. Those numbers come from their datasets, not ours.

The system has no separate exact-identifier lookup. Anthropic's example failure ("Error code TS-999") therefore depends on the keyword (BM25) part of hybrid search, which matches the identifier in the page text.

We compared semantic search with hybrid search on our index in dev, on a 25-case version of the Evaluation set. Recall@12 was equal in every category, exact-identifier recall@1 went from 4 to 5, and recall@5 went from 7 to 8. We did not keep the script that ran the comparison.

We have no measured comparison of 2 engines, and the engine ADR lists this as an accepted risk. The tasks that would have compared models and measured the reranker closed without a measurement. The real-corpus Evaluation set, which the Deployer builds as a step in the [Company evaluation set](../deploy/company-evaluation-set.md) page, is the only planned evidence.

## Related pages

- [Cost](cost.md): the cost limits and what a question costs.
- [ADR index](../adr/index.md): the decision records by theme.
- [Requirements](requirements.md): the entry page of Decide.

All pages: [docs home](../index.md).
