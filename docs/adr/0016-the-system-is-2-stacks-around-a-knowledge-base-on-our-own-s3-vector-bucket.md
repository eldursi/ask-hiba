# ADR-0016: The system is 2 stacks around a Knowledge Base on our own S3 vector bucket

- **Status:** accepted
- **Date:** 2026-12-03
- **Decision:** The system is 2 stacks, ingestion and retrieval, around a classic Bedrock Knowledge Base on an S3 vector bucket that we own.
- **Decided by:** Hiba Eldursi

## Context

A Bedrock Knowledge Base is the AWS service that chunks documents, embeds them and indexes them for search. It can keep its vectors in a store that Bedrock manages completely, which is a Managed Knowledge Base, or in a store that we own. S3 Vectors is the AWS vector storage in S3, and a classic vector Knowledge Base can use it.

With a Managed Knowledge Base we could not own the S3 vector bucket. The index is hidden from us, and the search and chunking settings stay with Bedrock. In addition, the AWS page on creating a managed knowledge base does not state where its managed embedding model and reranker run, so EU residency of those models is unconfirmed.

S3 Vectors stores and queries vectors in S3, with no cluster to run and a charge only for stored vectors and for each query. AWS states that it cuts the cost of vector operations by up to 90 % compared to specialised vector databases.

The system serves about 25 daily users under 1 org-wide Daily question cap and Spend stop. It stores data in the EU only, cites or refuses every answer, shows the index age and writes an audit record on every request. A library or framework must remove more code than it adds ([ADR-0014](0014-a-library-must-remove-more-code-than-it-adds.md)).

The cost difference between S3 Vectors and a Managed Knowledge Base is unknown, because we have not measured it, so cost does not decide between the two. Owning the index does.

In order to deploy the engine, we group its resources into CDK stacks. A CDK stack is one unit of deployment: CloudFormation deploys, changes and removes its resources together. The index changes often, because the importers, the Lambdas that copy GitLab and Confluence pages into the corpus bucket, run on a schedule, and every run can change the corpus and the Knowledge Base. Serving questions, on the other hand, must stay stable. If both lived in one stack, each change to the importers or the Knowledge Base would deploy together with the API, the REST API that receives questions, and the query Lambda, the Lambda that answers a question, and removing one part would remove the other with it.

A sync also has to fit within a time limit. An ingestion job is the Knowledge Base's run that indexes new or changed documents, and it can run longer than 5 minutes. In addition, a Knowledge Base accepts 1 job at a time, so parallel calls to start a job fail with a conflict error.

## Decision

The engine is a classic vector Bedrock Knowledge Base on S3 Vectors, with Titan Text Embeddings V2. We own the S3 vector bucket and index, and we declare the engine as native CloudFormation in 2 stacks. Owning the index decides the choice.

We declare every Knowledge Base and every data source of it as a native CloudFormation resource (`AWS::Bedrock::KnowledgeBase`), never as a custom resource. CloudFormation then manages the whole lifecycle, and we write, test and patch no Lambda for it. The rule does not cover the S3 vector index: 1 custom resource, `TextSearchConfig`, makes the text field of the index full-text searchable, because the CloudFormation update handler for that property fails. We move it to the native property once that handler succeeds.

Bedrock Knowledge Bases chunk, embed and index the corpus, and we do not build or keep a second, self-managed pipeline (chunking, embeddings, index) as a contingency. That work is a second product.

We own the S3 vector bucket. This gives us 3 things:

1. Control: the index is visible, hybrid search runs on our terms, and we use semantic chunking.
2. EU residency is certain: Titan Text Embeddings V2 runs in eu-west-1.
3. We keep our own conversation store and answer prompt: the Converse path calls the models directly, so nothing depends on a Bedrock-managed session.

### The answer path

In order to answer a question with hybrid search, the query Lambda queries S3 Vectors itself, because the Knowledge Base APIs offer no hybrid search on S3 Vectors. Hybrid search combines full-text and semantic retrieval, and there is no separate semantic-only retrieval option.

The [answer path](../system/answering.md) and the [question path reference](../system/question-path-reference.md) describe what the query Lambda does with the passages. Every question takes this path, and none uses the Knowledge Base retrieve-and-generate API.

Hybrid search alone finds identifiers and exact strings such as error codes. The chat, the Backstage widget where people ask questions, shows no "Related pages" links.

We can add a reranker, a model that reorders retrieved passages by relevance. When a deploy sets a reranker model, the query Lambda sends the best matching passages from S3 Vectors to Rerank, the Bedrock API that reorders passages, and passes the most relevant ones to Converse. The [configuration reference](../deploy/configuration-reference.md) lists the settings and defaults for the counts. The reranker is Cohere Rerank 3.5 (`cohere.rerank-v3-5:0`) in eu-central-1, set by the `rerankerModelArn` context key. No reranker model exists in eu-west-1.

The counts follow Anthropic's contextual retrieval write-up; we use its reranking step and do not use its contextual embeddings. We use these counts without our own measurement.

Without a reranker model, retrieval returns a fixed number of passages and no Rerank step runs.

### The ingestion and retrieval stacks

In order to deploy ingestion and answering separately, we build 2 stacks, ingestion and retrieval, with a one-way dependency from retrieval to ingestion. The retrieval stack also serves optional documentation from a private S3 bucket through the REST API.

The ingestion stack builds the index: the corpus bucket, the system state table, the S3 vector bucket and index, the Knowledge Base with 1 data source per indexed prefix, the importers and the 2 Step Functions state machines, `ImportSource` and `IndexSource`. The retrieval stack serves questions: the REST API, the query Lambda with its Bedrock guardrails, the conversation, feedback and audit stores, the budgets, the Budget watcher and the alarms. [AWS resources](../system/aws-resources.md) lists every resource with its stack, and [AWS architecture](../system/architecture.md) shows how a sync runs.

The retrieval stack reads the ingestion stack's identifiers across stacks. It does not receive the Knowledge Base id.

In order to let an ingestion job run longer than 5 minutes, the sync workflows use the Standard type of Step Functions, which has no 5-minute limit. The Express type stops after 5 minutes.

### Options we did not choose

- We considered a Managed Knowledge Base. We did not choose it because Bedrock keeps its data store "managed completely", so we could not own the S3 vector bucket. It reopens only if we drop that requirement.
- We considered Amazon Q Business. We did not choose it because it has no GitLab connector, does not let us pin the model, and costs about 400 USD a month for 100 users.
- We considered a customer-managed Knowledge Base on OpenSearch Serverless. We did not choose it because it carries a standing OCU compute cost for low traffic, and its Confluence connector is closed to new customer-managed Knowledge Bases. Whether a collection group with 0 OCUs works with a Bedrock Knowledge Base is unverified.
- We considered the AWS reference samples (`aws-samples/bedrock-chat`, Generative AI Application Builder, the archived `aws-genai-llm-chatbot`). We did not choose them because they lack cite-or-refuse grounding and a hard daily cap, default to `us-east-1` and add more code than they remove. Amazon Kendra is closed to new customers.
- We considered native AWS agents or a framework. Most of the path is already native AWS (S3 Vectors, Bedrock Converse, Guardrails, AWS Budgets, API Gateway), and our code holds only what AWS does not provide: hybrid retrieval, the [Budget watcher](../system/cost.md#daily-question-cap-spend-stop-and-monthly-budget), index age, the daily cap, auditing and the importers. None of the options replace those cleanly:
    - AgentCore Harness or Runtime runs an agentic loop whose variable model calls put a question at an estimated 1.6 to 3.5 times the current cost (calculated, not measured), and it still needs our Lambda for the cap, the Grounding check and the audit.
    - AgentCore Memory duplicates `ConversationTable`. AgentCore Gateway cannot run the Grounding check, and it could only expose our own MCP server. We use AgentCore Evaluations outside the answer path.
    - Classic Bedrock Agents is in maintenance mode and closed to new customers.
    - Frameworks (Strands, LangChain, LangGraph, LlamaIndex) wrap a single model call, leave the cost controls, grounding and audit to us, and add more code than they remove.
    - Standalone SaaS products (Amazon Quick, Atlassian Rovo, GitLab Duo, Glean) bring separate UIs outside Backstage. None documents EU-only model processing for both GitLab and Confluence, and we have not confirmed this with the vendors.
- We considered a measured comparison between engines. We did not run one, because the need to own the index decided the choice. We have not compared answer models or measured Rerank either. The planned evidence is the real-corpus [Company evaluation set](../deploy/company-evaluation-set.md).
- We considered putting the Knowledge Base in the retrieval stack. We did not choose it because ingestion would then depend on serving.
- We considered a third data stack. We did not choose it because nothing needs it.
- We considered a single stack. We did not choose it because it ties the deployment of the index to the deployment of serving.

## Consequences

- The reranker is in eu-central-1, so the Rerank call leaves eu-west-1 but stays in the EU. A deploy without a reranker model gets results in hybrid-score order.
- No answer path runs agentic multi-hop retrieval, the repeated search where a model plans sub-queries and decides the next query. Every path is single pass.
- Each vector carries a size limit and a key limit for its metadata. The importer holds back a document whose metadata exceeds its size budget. Because the size budget is reached first, the key limit cannot be reached. To see the size and key limits and how the importer applies them, read the [index stage](../system/sync-reference.md#stage-4-index).
- Model calls use `eu.` inference profiles, which route across EU Regions. An inference profile is a Bedrock model address that can serve a request from several Regions. The data stays in the EU, in any of the Regions the inference profile covers.
- We keep no fallback pipeline. If Bedrock Knowledge Bases fail to meet a need, we have no second pipeline to switch to.
- Each stack has its own deployment scope: a change to the importers deploys without the API.
- The retrieval stack depends on the ingestion stack, so the ingestion stack deploys first and cannot be removed while retrieval exists. A change to an exported identifier in ingestion affects retrieval.
- Standard workflows have no 5-minute limit, so an ingestion job can run longer, within the timeout of the index workflow.
- A Knowledge Base setting that the native type lacks cannot be set until CloudFormation adds the property.
- We revisit the choice of a Managed Knowledge Base if we drop the requirement to own the index, and the stack split if a third data stack becomes necessary.

## Where it lives

| What | Where |
| --- | --- |
| Stack wiring | `infra/app.ts`: `AskHibaIngestionStack`, `AskHibaRetrievalStack`; dependency `AskHibaRetrievalStack` → `AskHibaIngestionStack` |
| Ingestion stack | `infra/ingestion-stack.ts` |
| Retrieval stack | `infra/retrieval-stack.ts` |
| Documentation switch | `AskHibaRetrievalStack` includes `DocsSiteConstruct` with `--context docsSite=true` |
| Knowledge Base type and storage | `VECTOR`, `S3_VECTORS` |
| Native Knowledge Base and data sources | `CfnKnowledgeBase`, `CfnDataSource` in `infra/constructs/s3-vectors-kb-construct.ts`; AGENTS.md rule 12 |
| The one custom resource next to them | `TextSearchConfig` in `infra/constructs/s3-vectors-kb-construct.ts` |
| Metadata limits | AGENTS.md, "Cannot change in place" |
