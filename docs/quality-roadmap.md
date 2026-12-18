# Ideas for answer quality

In order to improve retrieval and answer quality, we keep a backlog of ideas for whoever plans the next work to pick from. Each idea stays a proposal until someone picks it up, and then it becomes a ticket. Each idea gives its effort, S for small or M for medium, and whether it fits the limits of S3 Vectors.

## The current design and its measurements

In order to give each idea below a starting point, we describe what the answer path does and the measurements behind it. We run a customer-managed Bedrock Knowledge Base of the classic vector type in eu-west-1, which builds the vector index from the imported documents, and the index is stored in an S3 Vectors bucket, the AWS vector store. The embeddings come from Titan V2, the Amazon embedding model. Chunking is semantic: the Knowledge Base splits each document at changes of topic.

A question makes a search of that index and an answer `Converse` call, the Bedrock API call that runs a model, to a Claude model through an EU inference profile, and the Non-answer check and the rewrite of a follow-up add one `Converse` call each; to see every step of the question path, read [Answering](system/answering.md#the-question-path-end-to-end).

### Why a score threshold cannot refuse a question

A top-1 retrieval-score threshold cannot decide whether the docs hold the answer on this corpus, because the scores of questions inside and outside the corpus overlap. In our test, questions inside the corpus scored from 0.588 to 0.882, and questions outside it scored from 0.516 to 0.631. For example, a question "Q3 revenue" scored 0.631, which is above a real question inside the corpus at 0.588. As a result, no floor separates the 2 groups without false refusals.

Therefore we use a narrow Non-answer check instead. It is a `Converse` call that answers with 1 word, ANSWERED or NO_ANSWER, and the Answer policy, the single check before an answer is released, refuses only on an explicit non-answer, after the answer has passed the guardrail grounding check, which tests that the retrieved sources support the answer. When the check's model call fails, the answer continues unchecked. The check stays on, and we review its cost after the first month of real use. We can turn the check off with one setting.

| What | Name |
|---|---|
| The check | `NonAnswerCheck`, built as `BedrockNonAnswerCheck` |
| The setting that turns it off | `NON_ANSWER_CHECK=off` |

### Hybrid search

S3 Vectors can combine a keyword ranking (BM25, the standard word-matching score) with the vector ranking in one call, using reciprocal rank fusion, which merges the two rankings by position. The Knowledge Base offers no hybrid search on S3 Vectors, so our code queries the index directly with `QueryVectors`, the S3 Vectors query API. Hybrid search is the only retriever. There is no fallback to the `RetrieveAndGenerate` path, the Bedrock call that retrieves and answers in one step, which we do not use. A dev test compared semantic with hybrid search, and you will find the result in [Why this design](system/why-this-design.md#evidence-on-answer-accuracy).

| What | Name |
|---|---|
| The retriever | `src/implementations/s3vectors/hybrid-retrieval.ts` |

### Follow-up questions

We rewrite a follow-up question into a standalone question for retrieval with a `Converse` call over the recent questions and answers of the conversation, a number that a deploy setting controls (`conversationWindowTurns` in the [configuration reference](deploy/configuration-reference.md)), which we keep in `ConversationTable`. We run the rewrite in dev, and a measurement of follow-up answers on the Evaluation set, the test questions we run through the system to score it, is outstanding.

### Ideas that do not fit our design

Of the common ideas for retrieval quality, 3 do not fit our design:

- Bedrock's native query decomposition exists only in the `RetrieveAndGenerate` path, and we do not use that path.
- No Bedrock reranking model is available in eu-west-1, so the Rerank step, the Bedrock reranking model that orders retrieved passages by relevance, calls eu-central-1 when we configure it.
- Hierarchical chunking, which splits a document into large parent chunks and small child chunks, is not an option, because AWS advises against it on an S3 vector bucket ([How content chunking works](https://docs.aws.amazon.com/bedrock/latest/userguide/kb-chunking.html)).

## Small effort

In order to raise recall at low cost, we can change the number of results and the order of the context, and both fit S3 Vectors.

### R1. Wide retrieve with rerank or reordering (effort S)

The number of results is a deploy setting, and the [configuration reference](deploy/configuration-reference.md) gives its default. In order to improve recall, we propose to raise it toward 20 to 40, and then either to rerank or, without a reranker, to place the highest-scoring passages at the top and at the bottom of the prompt context and to cap what we pass to the model. The reordering counters "lost in the middle", where a model attends less to the middle of a long context.

The answer path can already rerank in eu-central-1, inside the EU, when a reranker model is configured. The number of candidates it receives and the number of passages it passes to the model are deploy settings that apply only with a reranker. Watch the input-token cost and the latency (R6).

| What | Name |
|---|---|
| The setting for the number of results | `numberOfResults` |
| The setting that turns on Rerank | `rerankerModelArn` |
| The number of candidates Rerank receives (only with a reranker) | `rerankCandidates` |
| The number of passages Rerank passes to the model (only with a reranker) | `passagesToModel` |

## Medium effort

In order to check answer quality in more detail, we can add a model call or a measurement.

### R2. Query decomposition (effort M)

Bedrock's native query decomposition exists only in the `RetrieveAndGenerate` path, which we do not use, and we never measured it. A rebuilt version is an extra model call that splits the question, and as long as it runs once, it is not an agentic loop, in which a model decides its own next call. We skip HyDE (hypothetical document embeddings) and aggressive query expansion, because the benefit is limited and they can hurt on precise identifier and numeric questions ([arxiv 2504.08231](https://arxiv.org/abs/2504.08231)). The keyword part of hybrid search covers those questions, and the system has no exact-identifier lookup.

### R3. Evaluation set in CI (effort M)

The Evaluation, the scripts in `eval/` that score the system, runs every case through `/query`, and the sample Evaluation set has starter cases over the sample corpus. In order to find which step causes a drop in quality, the Evaluation set in CI must measure retrieval, generation and abstention separately:

| Measure | What it covers |
|---|---|
| Retrieval | Context precision and context recall, plus recall@k (whether the correct passages are in the top k), MRR and NDCG (how high they rank), where we have marked the correct passages (the gold chunks) for a question. |
| Generation | Faithfulness, which is whether the retrieved sources support the answer, and answer relevancy, both judged by a model. |
| Abstention | Refusal precision and recall on questions outside the corpus. This is the measurement that would calibrate the Non-answer check. |

The Evaluation reports scores and blocks no release. In CI, the `eval-gate` job runs on every branch pipeline and checks that the scorer exits with failure on a fixture of results below the pass mark, the lowest score that counts as a pass. Because the CI variable for observations is unset, no live score reaches the job.

A live Evaluation run in CI is proposed, not built. We also propose a subset that people review, because a model judge of faithfulness makes mistakes. The managed [Bedrock RAG Evaluation](https://aws.amazon.com/about-aws/whats-new/2025/03/amazon-bedrock-rag-evaluation-generally-available/), a service that scores answers with a judge model, is an alternative to writing our own judge.

| What | Name |
|---|---|
| The Evaluation folder | `eval/` |
| The CI job | `eval-gate` |
| The CI variable that is unset | `EVAL_OBSERVATIONS` |

### R4. Graded self-check after generation (effort M)

In order to check the answer after the model writes it, Haiku, the small and cheaper Claude model, reads the question, the retrieved context and the answer the model generated, and returns supported, partial or unsupported, which says how far the context supports the answer. We then route unsupported answers to the standard refusal. This check extends the 1-word Non-answer check, and it overlaps with the generation measures of R3.

## Lower priority and ongoing

### R5. Metadata filter hardening (effort S)

The S3 Vectors `QueryVectors` call filters on metadata, and we use one filter, which removes deprecated pages. We read the edit date but do not filter on it. The AWS documentation lists these filter operators.

| What | Name |
|---|---|
| Operators in the AWS documentation | `$eq`, `$ne`, `$gt`, `$gte`, `$lt`, `$lte`, `$in`, `$nin`, `$exists`, `$and`, `$or`, `$startsWith` (prefix match) |
| The setting the code leaves unset | `queryMode` |
| Our filter | `deprecated != true` (`$ne`) |
| The edit date | `modified_at` |
| Where the filter lives | `hybrid-retrieval.ts` |

The prefix match needs an `ENHANCED` index in S3 Vectors. The deploy review requires that mode for hybrid search. We have not checked whether the prefix match runs while our code leaves `queryMode` unset. One option is to test Bedrock implicit metadata filtering, in which a model call works out the filter from the question.

### R6. Cost and latency (ongoing)

In order to keep cost and latency down, we propose to use Haiku for the check and the decomposition, and to cap the passages we pass to the model after a wide retrieval. Decomposition, the check and a wide retrieval each add cost, and together they can add 3 to 5 model calls.

## Where to start

R1 is small and fits S3 Vectors. No ticket measures R1 or R2, and we chose the reranker settings without a measurement. R3 is the calibration that the Non-answer check depends on.
