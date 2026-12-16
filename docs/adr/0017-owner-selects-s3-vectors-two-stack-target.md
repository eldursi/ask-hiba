# ADR-0017 - The engine is a Knowledge Base on our own S3 vector bucket, in 2 stacks

- **Status:** accepted
- **Date:** 2026-12-04
- **Decision:** The engine is a classic `VECTOR` Bedrock Knowledge Base with `S3_VECTORS` storage and Titan Text Embeddings V2 on an S3 vector bucket that we own, built in 2 stacks, and the query Lambda answers with hybrid search and 1 Bedrock `Converse` call.
- **Decided by:** owner

## Context

A Bedrock Knowledge Base is the AWS service that chunks documents, embeds them and indexes them for search. It can keep its vectors in a store that Bedrock manages completely, which is a Managed Knowledge Base, or in a store that we own. S3 Vectors is the AWS vector storage in S3, and a classic `VECTOR` Knowledge Base can use it.

With a Managed Knowledge Base we could not own the vector store. The index stays invisible, and the search and chunking settings stay with Bedrock. In addition, the AWS page on creating a managed knowledge base does not state where its managed embedding model and reranker run, so EU residency of those models is unconfirmed.

We chose S3 Vectors in order to own the vector store. It also costs little: it stores and queries vectors in S3, with no cluster to run and a charge only for stored vectors and for each query, and AWS states that it cuts the cost of vector operations by up to 90 % compared to specialized vector databases. Against a Managed Knowledge Base the cost difference is small: at about 25 daily users a Managed Knowledge Base costs about 3 to 8 USD a month more. Therefore cost does not decide between the two, and owning the vector store does.

## Decision

The engine is a classic `VECTOR` Bedrock Knowledge Base with `S3_VECTORS` storage and Titan Text Embeddings V2. We own the S3 vector bucket and index, and we build the engine in 2 stacks, declared as native CloudFormation.

Owning the bucket gives us 3 things:

1. Control: a visible index, hybrid search on our terms and semantic chunking.
2. EU certainty: Titan Text Embeddings V2 runs in eu-west-1.
3. Our own conversation store and answer prompt: the Converse path calls the models directly, so nothing depends on a Bedrock-managed session.

Hybrid search combines full-text and semantic retrieval, and the Knowledge Base APIs offer no hybrid search on S3 Vectors. For that reason the query Lambda calls S3 Vectors `QueryVectors` itself for hybrid retrieval. There is no separate semantic-only retrieval option. It then makes 1 Bedrock `Converse` call with the input-output guardrail and runs the answer policy on the result. A follow-up question and the non-answer check each add 1 more call. Follow-up questions keep their context in the conversation table.

This is the 1 answer path, and 3 points go with it:

- The Knowledge Base `RetrieveAndGenerate` API is not used.
- Hybrid search alone finds Identifiers, and the chat shows no "Related pages" links.
- Rerank is optional. A reranker is a model that reorders retrieved passages by relevance.

A deploy that sets a reranker model turns Rerank on. Retrieval then fetches 100 passages by default, Rerank keeps 20 by default, and Converse gets those 20, most relevant first. These sizes follow Anthropic's contextual retrieval write-up; we use its reranking step, not its contextual embeddings. We adopted them without our own measurement (owner decision). Without a reranker model, retrieval returns 12 passages by default and no Rerank step runs. The reranker is Amazon Rerank 1.0 in eu-central-1. No reranker model exists in eu-west-1.

Bedrock Knowledge Bases chunk, embed and index the corpus, and we do not build or keep a second, self-managed pipeline (chunking, embeddings, vector store) as a contingency. That work is a second product.

We considered a Managed Knowledge Base. We did not choose it because Bedrock keeps its data store "managed completely", so we could not own the vector store. It reopens only if the owner drops that requirement.

We also considered a measured comparison between engines. We did not run one, because the need to own the vector store decided the choice, and the cost difference is small.

## Consequences

1. The reranker is in eu-central-1. The Rerank call leaves eu-west-1 (EU only). A deploy without a reranker model gets results in hybrid-score order.
2. No agentic multi-hop retrieval. Every path is single pass.
3. Metadata cap: 1 KB and 35 keys per vector. The importer holds back a document whose metadata exceeds 921 bytes. At that size the 35-key limit cannot be reached.
4. `eu.` inference profiles route across EU Regions. An inference profile is a Bedrock model address that can serve a request from several Regions. The data stays in the EU, not strictly in eu-west-1.
5. No measured comparison happened. The owner spot check of about 30 real questions has not run. Dev holds the 11 GitLab sample pages and, when loaded by hand, the 10 Confluence sample pages.
6. No fallback pipeline exists. If Bedrock Knowledge Bases fail to meet a need, no second pipeline is available.

We revisit the choice of a Managed Knowledge Base if the owner drops the requirement to own the vector store.

## Where it lives

| What | Where |
| --- | --- |
| The 2 stacks | ADR-0016 |
| Semantic chunking | ADR-0021 |
| Answer policy | `AnswerPolicy` (ADR-0008) |
| Hybrid retrieval call | S3 Vectors `QueryVectors` |
| Knowledge Base APIs without hybrid search on S3 Vectors | `Retrieve`, `RetrieveAndGenerate` |
| Conversation table | `ConversationTable` ([D-180](../decision-log.md#d-180)) |
| Reranker model setting | context `rerankerModelArn` |
| Rerank candidates, default 100 | `rerankCandidates` |
| Passages kept by Rerank, default 20 | `passagesToModel` |
| Passages without Rerank, default 12 | `numberOfResults` |
| Why Managed Knowledge Base is closed | [D-149](../decision-log.md#d-149) |
| Why no agentic retrieval, and when it reopens | [D-142](../decision-log.md#d-142) |
| Metadata limits | AGENTS.md, "Cannot change in place" |
| AWS pages | [Create a managed knowledge base](https://docs.aws.amazon.com/bedrock/latest/userguide/kb-managed-create.html), [Vector database options](https://docs.aws.amazon.com/prescriptive-guidance/latest/choosing-an-aws-vector-database-for-rag-use-cases/vector-db-options.html) |
