# Ideas for answer quality

This page lists ideas to improve retrieval and answer quality. It is a backlog for the owner and the developer, not a set of decisions: an idea becomes a ticket when someone picks it up. Each idea gives its effort (S for small, M for medium) and whether it fits the limits of S3 Vectors.

## The current design and its measurements

This section describes what the answer path does and the measurements behind it, so that each idea below has a starting point. We run a customer-managed Knowledge Base of the classic vector type on S3 Vectors in eu-west-1, with Titan V2 embeddings. A question makes 1 search of the S3 Vectors index and 1 answer `Converse` call to an `eu.` Claude profile. The Non-answer check adds 1 more `Converse` call, and a follow-up adds 1 rewrite call. Chunking is semantic.

### Why a score threshold cannot refuse a question

A top-1 retrieval-score threshold cannot decide whether the docs hold the answer on this corpus, because the scores of questions inside and outside the corpus overlap. In our test, questions inside the corpus scored from 0.588 to 0.882, and questions outside it scored from 0.516 to 0.631. For example, "Q3 revenue" scored 0.631, which is above a real question inside the corpus at 0.588. As a result, no floor separates the 2 groups without false refusals.

Therefore we use a narrow Non-answer check instead. It is a `Converse` call that answers with 1 word, ANSWERED or NO_ANSWER, and the Answer policy refuses only on an explicit non-answer, after grounding passes. When the check's model call fails, the answer continues unchecked. The check stays on, and we review its cost after the first month of real use.

1 setting turns the check off. The check is `NonAnswerCheck`, built as `BedrockNonAnswerCheck`, and the setting is `NON_ANSWER_CHECK=off`.

### Hybrid search

S3 Vectors fuses a keyword (BM25) ranking with the vector ranking by reciprocal rank fusion, in 1 call. The Knowledge Base has no hybrid search type on S3 Vectors, so our code calls the index itself with `QueryVectors`. A dev test compared semantic with hybrid search, and [Why this design](system/why-this-design.md#evidence-on-answer-accuracy) gives the result. Hybrid search is the only retriever, and there is no fallback to the `RetrieveAndGenerate` path. The retriever is `src/implementations/s3vectors/hybrid-retrieval.ts`.

### Follow-up questions

A follow-up question is rewritten into a standalone question for retrieval. The rewrite is 1 `Converse` call over the latest turns, which `ConversationTable` keeps. It runs in dev. What is still open is a measurement of follow-up answers on the Evaluation set.

### What is not possible

3 ideas from the usual list do not fit our design:

- Bedrock's native query decomposition exists only in the `RetrieveAndGenerate` path, and we do not use that path.
- A reranker in eu-west-1 does not exist.
- Hierarchical (parent-child) chunking is not an option, because AWS advises against it on an S3 vector bucket ([How content chunking works](https://docs.aws.amazon.com/bedrock/latest/userguide/kb-chunking.html)).

## Small effort

This section holds the ideas that fit S3 Vectors and need little work.

### R1. Wide retrieve with rerank or reordering (effort S)

The default is 12 results. In order to improve recall, we propose to raise it toward 20 to 40. Then we propose either to rerank or, without a reranker, to place the highest-scoring passages at the top and at the bottom of the prompt context and to cap what we pass to the model. The reordering counters "lost in the middle", where a model attends less to the middle of a long context.

The answer path can already rerank in eu-central-1, inside the EU, when `rerankerModelArn` is set. Retrieval then fetches 100 candidates, and Rerank passes the top 20 to the model. Watch the input-token cost and the latency (R6). The number of results is the deploy setting `numberOfResults`.

## Medium effort

This section holds the ideas that need a new model call or a new measurement.

### R2. Query decomposition (effort M)

Bedrock's native query decomposition exists only in the `RetrieveAndGenerate` path, which we do not use, and we never measured it. A rebuilt version is 1 extra model call that splits the question, and it is not an agentic loop if it runs once. We skip HyDE (hypothetical document embeddings) and aggressive query expansion, because the benefit is limited and they can hurt on precise identifier and numeric questions ([arxiv 2504.08231](https://arxiv.org/abs/2504.08231)). The keyword part of hybrid search covers those questions, and the system has no exact-identifier lookup.

### R3. Evaluation set in CI (effort M)

The Evaluation in `eval/` runs every case through `/query`, and the sample Evaluation set has starter cases over the sample corpus. It must measure the right things, split so that each regression has a cause:

- Retrieval: context precision and context recall, plus recall@k, MRR and NDCG where gold chunks exist.
- Generation: faithfulness and answer relevancy, judged by a model.
- Abstention: refusal precision and recall on questions outside the corpus. This is the measurement that would calibrate the Non-answer check.

The managed [Bedrock RAG Evaluation](https://aws.amazon.com/about-aws/whats-new/2025/03/amazon-bedrock-rag-evaluation-generally-available/) judge is an alternative to a hand-written Eval judge. The CI job `eval-gate` always checks that the scorer fails on a fixture below a pass mark. The Evaluation reports scores and blocks no release. The CI variable `EVAL_OBSERVATIONS` is unset, so no live score reaches the job. A live Evaluation run in CI is proposed, not built. We also propose a subset that people review, because a model judge of faithfulness makes mistakes.

### R4. Graded self-check after generation (effort M)

A cheap Haiku judge reads the question, the context and the draft answer, and returns supported, partial or unsupported. We then route unsupported answers to the standard refusal. It extends the 1-word Non-answer check, and it overlaps with the generation metrics of R3.

## Lower priority and ongoing

This section holds a small fix and a constraint that applies to every idea above.

### R5. Metadata filter hardening (effort S)

The S3 Vectors `QueryVectors` call filters on metadata. We use 1 filter: it removes deprecated pages. The edit date is read, not filtered.

| What | Name |
|---|---|
| Operators in the AWS documentation | `$eq`, `$ne`, `$gt`, `$gte`, `$lt`, `$lte`, `$in`, `$nin`, `$exists`, `$and`, `$or`, `$startsWith` |
| Prefix match | `$startsWith` needs `ENHANCED` query behavior. The code sets no `queryMode` `[VERIFY]`: whether our index runs it is not checked. |
| Our filter | `deprecated != true` (`$ne`) |
| The edit date | `modified_at` |

One option is to test Bedrock implicit metadata filtering, which adds an inference step. The filter lives in `hybrid-retrieval.ts`.

### R6. Cost and latency (ongoing)

Each added stage adds model calls: decomposition, wide retrieval and the check together can be 3 to 5 calls. Use Haiku for the check and the decomposition calls, and cap the passages passed after a wide retrieval.

## Order of work

R1 is small and fits S3 Vectors. No ticket measures R1 or R2: the owner chose the reranker settings without a measurement. R3 is the calibration that the Non-answer check depends on.

## Related pages

- [Requirements](system/requirements.md): the entry page of Decide.
- [Why this design](system/why-this-design.md): why we chose this engine.
- [Company evaluation set](deploy/company-evaluation-set.md): the Evaluation set for the company pages.
- [When you change something](when-you-change-something.md): the entry page of Develop.

All pages: [docs home](index.md).
