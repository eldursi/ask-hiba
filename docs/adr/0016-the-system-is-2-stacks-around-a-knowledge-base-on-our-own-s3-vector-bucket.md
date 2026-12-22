# ADR-0016: The system is 2 stacks around a Knowledge Base on our own S3 vector bucket

- **Status:** accepted
- **Date:** 2026-12-03
- **Decision:** The system is 2 stacks, ingestion and retrieval, around a classic Bedrock Knowledge Base on an S3 vector bucket that we own.
- **Decided by:** Hiba Eldursi

## Context

A Bedrock Knowledge Base is the AWS service that chunks documents, embeds them and indexes them for search. It can keep its vectors in a store that Bedrock manages completely, which is a Managed Knowledge Base, or in a store that we own. S3 Vectors is the AWS vector storage in S3, and a classic vector Knowledge Base can use it.

With a Managed Knowledge Base we could not own the S3 vector bucket. The index stays invisible, and the search and chunking settings stay with Bedrock. In addition, the AWS page on creating a managed knowledge base does not state where its managed embedding model and reranker run, so EU residency of those models is unconfirmed.

S3 Vectors stores and queries vectors in S3, with no cluster to run and a charge only for stored vectors and for each query. AWS states that it cuts the cost of vector operations by up to 90 % compared to specialised vector databases.

The cost difference between S3 Vectors and a Managed Knowledge Base is unknown, because we have not measured it, so cost does not decide between the two. Owning the index does.

In order to deploy the engine, we group its resources into CDK stacks. A CDK stack is one unit of deployment: CloudFormation deploys, changes and removes its resources together. The index changes often, because the importers, the Lambdas that copy GitLab and Confluence pages into the corpus bucket, run on a schedule, and every run can change the corpus and the Knowledge Base. Serving questions, on the other hand, must stay stable. If both lived in one stack, each change to the importers or the Knowledge Base would deploy together with the API, the REST API that receives questions, and the query Lambda, the Lambda that answers a question, and removing one part would remove the other with it.

A sync also has a time limit to respect. An ingestion job is the Knowledge Base's run that indexes new or changed documents, and it can run longer than 5 minutes. In addition, a Knowledge Base accepts 1 job at a time, so parallel calls to start a job fail with a conflict error.

## Decision

The engine is a classic vector Bedrock Knowledge Base on S3 Vectors, with Titan Text Embeddings V2. We own the S3 vector bucket and index, and we declare the engine as native CloudFormation in 2 stacks. Owning the index decides the choice.

We declare every Knowledge Base and every data source of it as a native CloudFormation resource (`AWS::Bedrock::KnowledgeBase`), never as a custom resource. CloudFormation then manages the whole lifecycle, and we write, test and patch no Lambda for it. The rule does not cover the S3 vector index: 1 custom resource, `TextSearchConfig`, makes the text field of the index full-text searchable, because the CloudFormation update handler for that property fails. We move it to the native property once that handler succeeds.

Bedrock Knowledge Bases chunk, embed and index the corpus, and we do not build or keep a second, self-managed pipeline (chunking, embeddings, index) as a contingency. That work is a second product.

We own the S3 vector bucket. This gives us 3 things:

1. Control: the index is visible, hybrid search runs on our terms, and we use semantic chunking.
2. We are certain about EU residency: Titan Text Embeddings V2 runs in eu-west-1.
3. We keep our own conversation store and answer prompt: the Converse path calls the models directly, so nothing depends on a Bedrock-managed session.

### The answer path

In order to answer a question with hybrid search, the query Lambda queries S3 Vectors itself, because the Knowledge Base APIs offer no hybrid search on S3 Vectors. Hybrid search combines full-text and semantic retrieval, and there is no separate semantic-only retrieval option.

The query Lambda then makes 1 call to Converse, the Bedrock API that answers the question, with the input-output guardrail, the Bedrock Guardrail on input and output, and runs the answer policy, the single check before release, on the result. A follow-up question and the non-answer check, the check that asks a model whether the answer addresses the question, each add 1 more call. A follow-up question reads its context from the conversation table, the DynamoDB table that keeps the earlier turns.

Every question takes this path and none uses the Knowledge Base retrieve-and-generate API.

Hybrid search alone finds identifiers, exact strings such as error codes, and the chat, the Backstage widget where people ask questions, shows no "Related pages" links.

We can add a reranker, a model that reorders retrieved passages by relevance. When a deploy sets a reranker model, the query Lambda fetches the best matching passages from S3 Vectors, sends them to Rerank, the Bedrock API that reorders passages, and passes the most relevant ones, most relevant first, to Converse. The number of passages fetched and the number kept are configurable; the settings and defaults are in the table at the end of this page. The reranker is Amazon Rerank 1.0 in eu-central-1. No reranker model exists in eu-west-1.

The counts follow Anthropic's contextual retrieval write-up; we use its reranking step and do not use its contextual embeddings. We use these counts without our own measurement.

Without a reranker model, retrieval returns a fixed number of passages and no Rerank step runs.

### The ingestion and retrieval stacks

In order to deploy ingestion and answering separately, we build 2 stacks, ingestion and retrieval, with a one-way dependency from retrieval to ingestion. The optional docs stack, which holds the documentation site, is built only when the CDK context asks for it.

The ingestion stack builds the index. It holds:

- the corpus bucket
- the ops topic, the SNS topic for operational alerts
- the system state table, a DynamoDB table that stores the sync lock for each source, which names the one run that works on a source, the freshness of each source, the Spend stop, which is the flag that stops answering when the budget is spent, and the daily question counters
- the S3 vector bucket and index
- 1 classic Knowledge Base with 1 data source per indexed prefix, `gitlab/` and `confluence/`
- the GitLab and Confluence importers and the secrets that hold their access tokens
- the Step Functions state machines `ImportSource` and `IndexSource`, both of the Standard type, created only when at least 1 source is configured

The retrieval stack serves questions. It holds:

- the REST API, which has no resource policy, an AWS access rule attached to the API
- the query Lambda with its Bedrock guardrails
- the conversation table, the feedback table, the DynamoDB table that stores answer ratings, and the audit log group, the CloudWatch log group that records each `/query` request
- AWS Budgets that track cost
- the Budget watcher, the Lambda that sets the Spend stop
- an EventBridge Pipe, the AWS service that forwards each new record of the feedback table stream to the ops topic as the thumbs-down email
- the alarms that watch the system

The ImportSource state machine, the Step Functions workflow that imports one source, starts on a schedule, once per source, when the CDK context setting `syncSchedulesEnabled` turns the schedules on. Without that setting the schedules are off. When it has imported every project or space, it sends an index request to an SQS queue, the AWS message queue service. A consumer Lambda reads the request and starts the IndexSource state machine, the workflow that asks the Knowledge Base to index. The Knowledge Base runs 1 job at a time.

The retrieval stack reads the ingestion stack's identifiers across stacks: the tables, the list of configured sources, the topic, the vector index ARN and the embedding model ARN, where an ARN (Amazon Resource Name) is the AWS identifier of a resource. The retrieval stack does not receive the Knowledge Base id.

The system state table lives in the ingestion stack, and the retrieval stack reads its name and ARN. The query Lambda and the Budget watcher each get access only to their own DynamoDB item keys in that table. The EventBridge Pipe that sends the thumbs-down email reads no item key in it.

In order to let an ingestion job run longer than 5 minutes, the sync workflows use the Standard type of Step Functions, which has no 5-minute limit. The Express type stops after 5 minutes.

### Options we did not choose

- We considered a Managed Knowledge Base. We did not choose it because Bedrock keeps its data store "managed completely", so we could not own the S3 vector bucket. It reopens only if we drop that requirement.
- We considered a measured comparison between engines. We did not run one, because the need to own the index decided the choice.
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
| Stack wiring | `infra/app.ts`: `RagIngestionStack`, `RagRetrievalStack`; dependency `RagRetrievalStack` → `RagIngestionStack` |
| Ingestion stack | `infra/ingestion-stack.ts` |
| Retrieval stack | `infra/retrieval-stack.ts` |
| Docs stack switch | `RagDocsStack` needs `--context docsStack=true` |
| Knowledge Base type and storage | `VECTOR`, `S3_VECTORS` |
| Hybrid retrieval call | S3 Vectors `QueryVectors` |
| Knowledge Base APIs without hybrid search on S3 Vectors | `Retrieve`, `RetrieveAndGenerate` |
| Answer call | Bedrock `Converse` |
| Answer policy | `AnswerPolicy`, [ADR-0008](0008-every-answer-passes-1-grounding-check-and-a-refusal-is-a-normal-reply.md) |
| Conversation table | `ConversationTable` |
| Reranker model setting | context `rerankerModelArn` |
| Rerank candidates, default 100 | `rerankCandidates` |
| Passages kept by Rerank, default 20 | `passagesToModel` |
| Passages without Rerank, default 12 | `numberOfResults` |
| Semantic chunking | [ADR-0021](0021-both-knowledge-base-data-sources-use-semantic-chunking.md) |
| Native Knowledge Base and data sources | `CfnKnowledgeBase`, `CfnDataSource` in `infra/constructs/s3-vectors-kb-construct.ts`; AGENTS.md rule 12 |
| The one custom resource next to them | `TextSearchConfig` in `infra/constructs/s3-vectors-kb-construct.ts` |
| Metadata limits | AGENTS.md, "Cannot change in place" |
| Ops topic | `OpsAlerts` |
| System state table | SystemStateTable (CDK id `FreshnessTable`), [ADR-0024](0024-the-application-keeps-its-data-in-3-dynamodb-tables.md) |
| State machines and the consumer Lambda | `ImportSource`, `IndexSource`; [ADR-0022](0022-each-source-import-ends-with-a-queued-index-request.md) |
| Schedule switch | context `syncSchedulesEnabled` |
| Parallel job error | `StartIngestionJob` returns `ConflictException` |
| API without resource policy | [ADR-0020](0020-the-api-is-public-unless-a-shared-secret-header-protects-it.md) |
| Budget watcher | [ADR-0007](0007-3-independent-layers-control-the-cost-of-the-whole-project.md) |
| AWS pages | [Create a managed knowledge base](https://docs.aws.amazon.com/bedrock/latest/userguide/kb-managed-create.html), [Vector database options](https://docs.aws.amazon.com/prescriptive-guidance/latest/choosing-an-aws-vector-database-for-rag-use-cases/vector-db-options.html) |
