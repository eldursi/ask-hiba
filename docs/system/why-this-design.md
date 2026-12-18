# Why this design

We built HIBA on a Bedrock Knowledge Base that stores its vectors in S3 Vectors, with our own code around it, and we did not take one of the AWS options or a framework. To see what the system costs and which limits keep the cost down, read the [cost](cost.md) page.

A Knowledge Base is the Bedrock service that cuts documents into chunks and turns them into vectors, and it also stores and searches them. S3 Vectors is the AWS service that stores vectors in a bucket, and ours is a customer-managed Knowledge Base on S3 Vectors in eu-west-1. A Managed Knowledge Base is a newer Bedrock Knowledge Base type in which Bedrock picks and runs its own index, so it cannot use our S3 Vectors bucket. Hybrid search combines keyword search with vector search, and a reranker reorders the retrieved passages by relevance.

The prices on this page come from the AWS Price List API for eu-west-1 and from the AWS pricing pages. The date we read the Price List API values is not recorded. A claim that is not yet confirmed carries the mark `[VERIFY]`, and a claim that is our own calculation says so.

## What AWS recommends and what we require

The AWS decision guide says to try Amazon Q Business first, then Bedrock Knowledge Bases, then a custom build. Our choice is a Knowledge Base with custom code around it, between the second and the third option, and each option must meet the requirements of our situation:

- About 25 people use HIBA each day, and a daily cap limits the questions of all of them together.
- Storage, vectors and embeddings stay in eu-west-1. Generation and the guardrail grounding check use `eu.` cross-Region profiles, which stay in EU Regions, and the deploy refuses a model whose destination Regions leave the EU.
- We want to own the index, so the index must be in our own S3 vector bucket.
- Every answer must cite its sources or refuse, show the index age, count against a hard daily cap and leave an audit record.
- No framework is excluded by name, and we add a library or framework only when it removes more code than it adds.

| Requirement | Where it is set |
|---|---|
| Daily cap | `dailyCap` in `deployment/production.json` |
| EU-only model check | `infra/model-region-check.ts`; `AGENTS.md` rule 1 |
| Library rule | `AGENTS.md` rule 11 |

## Why we did not choose a managed option

We take each AWS option in the order AWS recommends it, and say what breaks for us.

Amazon Q Business, the AWS ready-made assistant for company data, gives per-user permissions through AWS IAM Identity Center, the AWS sign-in service, and connectors for Confluence, Jira and GitHub. However, it has no GitLab connector, we cannot choose or pin its model, and it costs 402 USD a month at a flat rate for 100 users. AWS also calls Amazon Quick Suite, another AWS assistant product, the "next evolution" of it. We closed Q Business as an option.

A Managed Knowledge Base gives more than ours: hybrid search is always on, a managed reranker works with the managed embedding model, it has native connectors including Confluence, it schedules syncs and it accepts your own KMS key. However, Bedrock keeps its data store, so it cannot use our S3 vector bucket. AWS also does not say where its managed models run, so we cannot confirm that it meets the EU rule. It costs about 4 USD per 1,000 agentic calls plus 5 USD per GB-month. We closed this option, and it reopens only if we drop the rule that the index is in our own bucket.

A customer-managed Knowledge Base on OpenSearch Serverless, the AWS search service, is the nearest custom option. AWS documents Knowledge Base hybrid search on RDS, OpenSearch Serverless and MongoDB, but not on S3 Vectors, so our code calls the S3 Vectors hybrid query itself. The Confluence connector for a customer-managed Knowledge Base also works only with OpenSearch Serverless, and it is closed to new customer-managed Knowledge Bases.

The problem with OpenSearch Serverless is the standing cost. It bills in OCUs (OpenSearch Compute Units), its unit of compute. A collection is the unit that holds an index, and a collection group shares capacity between collections. A collection with a minimum capacity above 0 OCUs costs money with or without questions, which did not fit about 25 daily users. A collection group accepts a minimum of 0 OCUs for indexing and for search, so idle compute can cost 0, and an OCU above the minimum costs 0.251 USD an hour in eu-west-1. Whether a Bedrock Knowledge Base works on a collection group with 0 OCUs is unknown `[VERIFY]`, and finding out needs a test Knowledge Base.

The AWS samples, such as `aws-samples/bedrock-chat` and the Generative AI Application Builder solution, give sign-in through Amazon Cognito, the AWS user sign-in service, together with WAF, the AWS web application firewall. They also give hybrid search through OpenSearch Serverless, multi-tenant Knowledge Bases and WebSocket streaming. However, they have no cite-or-refuse check and no hard daily question cap. By default anyone with the URL can sign up, and they default Bedrock to us-east-1. AWS support for the Application Builder has an announced end date, and AWS points to the native Bedrock Knowledge Base instead. `aws-genai-llm-chatbot` is archived. Because we add a library only when it removes more code than it adds, we do not take these samples as a base.

Amazon Kendra, the AWS enterprise search service, is closed to new customers.

| Option | Price or SKU | Source |
|---|---|---|
| Amazon Q Business | 402 USD a month, flat at 100 users | AWS pricing page |
| Managed Knowledge Base | about 4 USD per 1,000 agentic calls plus 5 USD per GB-month | AWS pricing page |
| OpenSearch Serverless OCU | 0.251 USD an hour; SKU `2YZ5SY9HGB8A5FTN` for search and SKU `DBZRWXD8CUQAHNXK` for indexing | Price List API, eu-west-1 |
| OpenSearch Serverless minimum capacity in a collection group | 0 OCUs for indexing and for search | [Managing capacity limits for Amazon OpenSearch Serverless](https://docs.aws.amazon.com/opensearch-service/latest/developerguide/serverless-scaling.html) |

## What we chose

We chose a customer-managed Knowledge Base on S3 Vectors, split over 2 CloudFormation stacks, one for ingestion and one for answering. It has the lowest running cost of the options, it is plain CloudFormation, and it gives us full control of the answer check, the cost cap and the audit.

Compared with the AWS options, our choice differs in the answer policy and in retrieval. Our answer path adds 4 things that the AWS reference designs do not have: cite or refuse, the index age on every answer, a hard daily cap and an audit record. In retrieval we are closer to the managed option, because we run hybrid search on the S3 Vectors index itself. The reranker is off unless we set a reranker model, and the reranker model is unset by default. To see where the reranker model is set, read the [configuration reference](../deploy/configuration-reference.md).

| Name | What it is |
|---|---|
| `RagIngestionStack` | The ingestion stack |
| `RagRetrievalStack` | The answering stack |
| `rerankerModelArn` | The setting that turns the reranker on |

To see the decision and its accepted risks, read [ADR-0016](../adr/0016-the-system-is-2-stacks-around-a-knowledge-base-on-our-own-s3-vector-bucket.md).

## Why not native AWS agents or a framework

Most of the answer path is already native AWS. S3 Vectors runs the search, Bedrock does the generation, the masking of personal data and the guardrail grounding check, AWS Budgets reports the spend and API Gateway throttles requests. Our own code holds the parts no AWS service offers. These are the hybrid retriever that calls the S3 Vectors search and the Budget watcher Lambda, which sets the Spend stop. They also include the index age on every answer, the daily question cap, the audit record and the importers. Therefore the question is whether a native agent service or a framework would replace those parts, and for each option below the answer is no. To see what would change that, read the next section.

AgentCore is the AWS family of services for running agents.

- An AgentCore Harness or Runtime runs an agent loop, in which the model decides step by step what to do next. The model decides when to search, so the number of model calls per question varies, and our estimate from the price model puts a question at 1.6 to 3.5 times the current cost. This is a calculation, not a measurement `[VERIFY]`. The cap, the guardrail grounding check and the audit would still need our Lambda in front. We do not run an agent loop.
- AgentCore Memory would add a second store of user questions and answers, while the conversation table in DynamoDB already keeps the last questions and answers. We do not use it.
- AgentCore Gateway needs a per-user token for per-user limits, and Backstage does not send one. Its limits fail open and are weak below about 1 request a second, and it cannot run the guardrail grounding check, which needs the source, the question and the answer together. We do not use it in the answer path. It can only expose our own MCP server (MCP, the Model Context Protocol, is the standard for giving AI tools access to data), which is a separate decision.
- AgentCore Evaluations grades answers outside the answer path, so nothing speaks against it. We use it for evaluation.
- Bedrock Agents (classic) is in maintenance mode and closed to new customers. We do not use it.
- Strands, LangChain, LangGraph and LlamaIndex would sit around our single model call and still leave the cap, the guardrail grounding check and the audit to us. They therefore add more code than they remove, and we do not use them.
- Amazon Quick, Atlassian Rovo, GitLab Duo and Glean are separate products, each with its own UI, and not our Backstage chat. We found no documentation of EU-only model processing for both GitLab and Confluence in any of them. This is unverified `[VERIFY]`. We do not use them.

## What would change the decision

A closed option stays closed unless we decide to reopen it. The Managed Knowledge Base reopens only if we drop the rule that the index is in our own S3 bucket. An agent loop is a separate question, and it reopens only with evidence from the Evaluation set and a new ADR.

| Decision | Decision log entry |
|---|---|
| The Managed Knowledge Base and Q Business are closed | [D-149](../decision-log.md#d-149) |
| The MCP rule | [D-152](../decision-log.md#d-152) |
| No agent loop | [D-142](../decision-log.md#d-142) |

## Evidence on answer accuracy

Anthropic measured 49 % fewer failed retrievals with contextual embeddings plus keyword search, and 67 % fewer with reranking added. Those numbers come from their datasets, not ours.

The system has no separate exact-identifier lookup. Anthropic's example failure ("Error code TS-999") therefore depends on the keyword part of hybrid search, which uses BM25, a keyword-matching formula, to match the identifier in the page text.

We compared semantic search with hybrid search on our index in dev, on a 25-case version of the Evaluation set. The comparison reported recall at 12, 5 and 1, and we do not know how it scored a case `[VERIFY]`, because we did not keep the script. Recall at 12 was equal in every category, exact-identifier recall at 1 went from 4 to 5, and recall at 5 went from 7 to 8.

We have not measured one engine against another, such as our Knowledge Base on S3 Vectors against a Managed Knowledge Base. We did not run such a comparison, because the need to own the index decided the choice, as the [ADR on the 2 stacks](../adr/0016-the-system-is-2-stacks-around-a-knowledge-base-on-our-own-s3-vector-bucket.md) records. We have not compared models or measured the reranker. The only planned evidence is the real-corpus Evaluation set, which the Deployer builds by following the [Company evaluation set](../deploy/company-evaluation-set.md) page.
