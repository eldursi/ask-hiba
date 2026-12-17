# ADR-0016 - The system is 2 stacks around a Knowledge Base on our own S3 vector bucket

- **Status:** accepted
- **Date:** 2026-12-03
- **Decision:** The system deploys as 2 stacks, an ingestion stack that builds the index and a retrieval stack that serves questions and depends on it, around a classic Bedrock Knowledge Base with Titan Text Embeddings V2 on an S3 vector bucket that we own, and the sync runs as Standard Step Functions workflows while every answer comes from hybrid search and 1 Bedrock Converse call.
- **Decided by:** owner

## Context

A Bedrock Knowledge Base is the AWS service that chunks documents, embeds them and indexes them for search. It can keep its vectors in a store that Bedrock manages completely, which is a Managed Knowledge Base, or in a store that we own. S3 Vectors is the AWS vector storage in S3, and a classic vector Knowledge Base can use it.

With a Managed Knowledge Base we could not own the vector store. The index stays invisible, and the search and chunking settings stay with Bedrock. In addition, the AWS page on creating a managed knowledge base does not state where its managed embedding model and reranker run, so EU residency of those models is unconfirmed.

Cost does not decide between the two. S3 Vectors stores and queries vectors in S3, with no cluster to run and a charge only for stored vectors and for each query, and AWS states that it cuts the cost of vector operations by up to 90 % compared to specialized vector databases. Against a Managed Knowledge Base the difference is small: at about 25 daily users a Managed Knowledge Base costs about 3 to 8 USD a month more `[VERIFY: an estimate that the repo does not derive]`. Owning the vector store therefore decides the choice.

The engine then has to be deployed. A CDK stack is 1 unit of deployment: CloudFormation deploys, changes and removes its resources together. The index changes often, because the importers run on a schedule and every run can change the corpus and the Knowledge Base. Serving questions, on the other hand, must stay stable. If both lived in 1 stack, each change to the importers or the Knowledge Base would deploy together with the API and the query Lambda, and removing 1 part would remove the other with it.

A sync also has a time limit to respect. An ingestion job is the Knowledge Base's run that indexes new or changed documents, and it can run longer than 5 minutes. In addition, a Knowledge Base accepts 1 job at a time, so parallel calls to start a job fail with a conflict error.

## Decision

The engine is a classic vector Bedrock Knowledge Base on S3 Vectors, with Titan Text Embeddings V2. We own the S3 vector bucket and index, and we declare the engine as native CloudFormation in 2 stacks.

Owning the bucket gives us 3 things:

1. Control: a visible index, hybrid search on our terms and semantic chunking.
2. EU certainty: Titan Text Embeddings V2 runs in eu-west-1.
3. Our own conversation store and answer prompt: the Converse path calls the models directly, so nothing depends on a Bedrock-managed session.

### The answer path

Hybrid search combines full-text and semantic retrieval, and the Knowledge Base APIs offer no hybrid search on S3 Vectors. For that reason the query Lambda queries S3 Vectors itself for hybrid retrieval, and there is no separate semantic-only retrieval option. It then makes 1 Bedrock Converse call with the input-output guardrail and runs the answer policy on the result. A follow-up question and the non-answer check each add 1 more call. Follow-up questions keep their context in the conversation table.

This is the 1 answer path, and 3 points go with it:

- The Knowledge Base retrieve-and-generate API is not used.
- Hybrid search alone finds identifiers, and the chat shows no "Related pages" links.
- Rerank is optional. A reranker is a model that reorders retrieved passages by relevance.

A deploy that sets a reranker model turns Rerank on. Retrieval then fetches 100 passages by default, Rerank keeps 20 by default, and Converse gets those 20, most relevant first. These sizes follow Anthropic's contextual retrieval write-up; we use its reranking step, not its contextual embeddings. We adopted them without our own measurement (owner decision). Without a reranker model, retrieval returns `numberOfResults` passages and no Rerank step runs. The reranker is Amazon Rerank 1.0 in eu-central-1. No reranker model exists in eu-west-1.

Bedrock Knowledge Bases chunk, embed and index the corpus, and we do not build or keep a second, self-managed pipeline (chunking, embeddings, vector store) as a contingency. That work is a second product.

### The 2 stacks

We build 2 stacks with a 1-way dependency from retrieval to ingestion. The optional docs stack is built only when the CDK context asks for it.

| Stack | What it does | What it holds |
| --- | --- | --- |
| Ingestion | Builds the index | The corpus bucket and the topic that carries operational alerts. The system state table, which stores ownership, freshness, the Spend stop and the counters. The S3 vector bucket and index, and 1 classic Knowledge Base with 1 data source per indexed prefix, `gitlab/` and `confluence/`. The GitLab and Confluence importers and their token secrets. 2 Standard Step Functions state machines, created only when at least 1 source is configured. |
| Retrieval | Serves questions | The REST API, which has no resource policy, and the query Lambda with its guardrails. The conversation table, the feedback table and the audit log group. The budgets, the Budget watcher and the thumbs-down email, which an EventBridge Pipe sends from the feedback table stream to the alerts topic. The observability alarms. |

The first state machine imports a source. It runs 1 execution per source on a schedule, and the schedules are disabled unless a CDK context setting turns them on. The second state machine indexes a source. It runs once for each index request from SQS, and the Knowledge Base runs 1 job at a time.

The retrieval stack reads the ingestion stack's identifiers across stacks: the tables, the source list, the topic, the vector index ARN and the embedding model ARN. It does not receive the Knowledge Base id. The system state table lives in the ingestion stack, and the retrieval stack reads its name and ARN. The query Lambda and the Budget watcher each get only their own keys there, and the thumbs-down email Pipe reads no key there.

The sync workflows are Standard, not Express. Express stops after 5 minutes, and an ingestion job can run longer. Ingestion jobs never run in parallel on 1 Knowledge Base.

### Options we did not choose

- We considered a Managed Knowledge Base. We did not choose it because Bedrock keeps its data store "managed completely", so we could not own the vector store. It reopens only if the owner drops that requirement.
- We considered a measured comparison between engines. We did not run one, because the need to own the vector store decided the choice and the cost difference is small.
- We considered putting the Knowledge Base in the retrieval stack. We did not choose it because ingestion would then depend on serving.
- We considered a third data stack. We did not choose it because nothing needs it.
- We considered a single stack. We did not choose it because it ties the deployment of the index to the deployment of serving.

## Consequences

- The reranker is in eu-central-1, so the Rerank call leaves eu-west-1 but stays in the EU. A deploy without a reranker model gets results in hybrid-score order.
- No answer path runs agentic multi-hop retrieval. Every path is single pass.
- Each vector carries a size limit and a key limit for its metadata. The importer holds back a document whose metadata exceeds its size budget, and at that size the key limit cannot be reached. The [architecture reference](../system/architecture.md#stage-4-index) gives the limits.
- Model calls use `eu.` inference profiles, which route across EU Regions. An inference profile is a Bedrock model address that can serve a request from several Regions. The data stays in the EU, not strictly in eu-west-1.
- No fallback pipeline exists. If Bedrock Knowledge Bases fail to meet a need, no second pipeline is available.
- Each stack has its own deployment scope: a change to the importers deploys without the API.
- The retrieval stack depends on the ingestion stack, so the ingestion stack deploys first and cannot be removed while retrieval exists. A change to an exported identifier in ingestion affects retrieval.
- Standard workflows have no 5-minute limit, so an ingestion job can run longer, within the timeout of the index workflow.
- We revisit the choice of a Managed Knowledge Base if the owner drops the requirement to own the vector store, and the stack split if a third data stack becomes necessary.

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
| Answer policy | `AnswerPolicy`, [ADR-0008](0008-grounding-check-and-refusal.md) |
| Conversation table | `ConversationTable` ([D-180](../decision-log.md#d-180)) |
| Reranker model setting | context `rerankerModelArn` |
| Rerank candidates, default 100 | `rerankCandidates` |
| Passages kept by Rerank, default 20 | `passagesToModel` |
| Passages without Rerank, default 12 | `numberOfResults` |
| Semantic chunking | [ADR-0021](0021-semantic-chunking-on-both-kb-data-sources.md) |
| Native CloudFormation for every Knowledge Base | [ADR-0028](0028-every-knowledge-base-is-a-native-cloudformation-resource.md) |
| Metadata limits | AGENTS.md, "Cannot change in place" |
| Alerts topic | `OpsAlerts` |
| System state table | SystemStateTable (CDK id `FreshnessTable`), [ADR-0024](0024-three-dynamodb-tables.md) |
| State machines | `ImportSource`, `IndexSource`; [ADR-0022](0022-queue-driven-ingestion-after-each-source-import.md) |
| Schedule switch | context `syncSchedulesEnabled` |
| Parallel job error | `StartIngestionJob` returns `ConflictException` |
| API without resource policy | [ADR-0020](0020-api-protection-none-or-secret-header.md) |
| Budget watcher | [ADR-0007](0007-one-org-wide-daily-cap-spend-stop-and-budgets.md) |
| Thumbs-down email Pipe | [D-270](../decision-log.md#d-270) |
| Knowledge Base id is not passed | D-254 |
| Why Managed Knowledge Base is closed | [D-149](../decision-log.md#d-149) |
| Why no agentic retrieval, and when it reopens | [D-142](../decision-log.md#d-142) |
| AWS pages | [Create a managed knowledge base](https://docs.aws.amazon.com/bedrock/latest/userguide/kb-managed-create.html), [Vector database options](https://docs.aws.amazon.com/prescriptive-guidance/latest/choosing-an-aws-vector-database-for-rag-use-cases/vector-db-options.html) |

## Related pages

- [ADR index](index.md): every ADR by theme, and the entry point to the decisions.
- [2 application stacks](../system/architecture.md#2-application-stacks-with-a-one-way-dependency): what each stack owns.
- [AWS services](../system/services.md): the services of both stacks.
- [Why this design](../system/why-this-design.md): the options we did not choose.
