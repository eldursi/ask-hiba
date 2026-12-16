# Open ideas for answer quality

This page lists ideas to improve retrieval and answer quality, and the owner and the developer read it. The 2 built items first are the measurement behind the current design.
We run a customer-managed classic `VECTOR` Knowledge Base on S3 Vectors (Titan V2), with a `QueryVectors` search and a `Converse` call to an `eu.` Claude profile, in eu-west-1.
Each idea gives its effort and whether it fits the S3 Vectors limits (ADR-0017).
This is a roadmap, not a commitment. An item becomes a ticket when someone picks it up.

The answer path does not use Bedrock's native query decomposition, because we do not use the `RetrieveAndGenerate` path (D-203).
Hybrid search is built, because S3 Vectors has full-text search. One idea stays blocked: an **in-region reranker**, which is not in eu-west-1.
Hierarchical (parent-child) chunking is not an option either, because AWS advises against it on an S3 vector bucket
([How content chunking works](https://docs.aws.amazon.com/bedrock/latest/userguide/kb-chunking.html)).
Chunking is `SEMANTIC` (ADR-0021).

## Built - the measurement behind it

### R1. Non-answer check (built)
A **top-1 retrieval-score threshold cannot decide whether the docs hold the answer** on this corpus. In-corpus and
out-of-corpus scores overlap. In-corpus scores run from 0.588 to 0.882 and out-of-corpus scores from 0.516 to 0.631.
"Q3 revenue" scores 0.631, above a real in-corpus Question at 0.588. No floor separates the 2 groups without false refusals.

We use a narrow **Non-answer check** instead. It is a one-word ANSWERED/NO_ANSWER `Converse` call, and `AnswerPolicy` refuses only on an explicit
non-answer, after grounding passes. When the check's model call fails, the answer continues unchecked. The check stays on, and we review its cost after the first month of real use (D-298).

Where it lives: `NonAnswerCheck` and `BedrockNonAnswerCheck` (ADR-0008). The env setting `NON_ANSWER_CHECK=off` turns the check off.

### Hybrid search (built)
S3 Vectors fuses a BM25 keyword ranking with the vector ranking (RRF) in 1 `QueryVectors` call.
The Knowledge Base has no `HYBRID` search type on S3 Vectors, so our code calls the index itself.
In a dev test over 25 Evaluation set cases, recall@12 was equal in every category. Exact-identifier recall@1 went from 4 to 5 and recall@5 from 7 to 8.
Hybrid is the only retriever, and there is no `RetrieveAndGenerate` fallback.

Where it lives: `src/implementations/s3vectors/hybrid-retrieval.ts`. The only retriever is D-235, and the missing fallback is D-203.

## Open ideas: small effort, compatible with S3 Vectors

### R2. Query decomposition  ·  effort M  ·  removed, not rebuilt
Bedrock's native `QUERY_DECOMPOSITION` exists only in `RetrieveAndGenerate`, which we do not use, and we never measured it.
A rebuilt version is 1 extra model call that splits the question, and it is not an agentic loop if it runs once.
We skip HyDE (hypothetical document embeddings) and aggressive expansion, because the benefit is limited and they can hurt on
precise identifier and numeric Questions. The keyword part of hybrid search covers those Questions (arxiv 2504.08231).
The system has no exact-identifier lookup.

Where it lives: the missing `RetrieveAndGenerate` path is D-203. The identifier decision is ADR-0024.

### R3. Wide retrieve + rerank or reordering  ·  effort S
The default is 12 results. To fix recall, we propose to raise it toward **20-40**. Then we propose to either rerank or, without a reranker,
**place highest-scoring chunks at the top AND bottom** of the prompt context and cap what we pass to the LLM.
The reordering counters "lost in the middle", where a model attends less to the middle of a long context.
The answer path can rerank in eu-central-1, inside the EU, when `rerankerModelArn` is set. Then retrieval fetches 100 candidates and Rerank passes the top 20 to the model (D-289).
Watch input-token cost and latency (R9).

Where it lives: `numberOfResults` is already configurable by env.

## Medium effort

### R5. Evaluation (Evaluation set in CI)  ·  effort M · prerequisite for calibrating R1
The Evaluation in `eval/` runs every case through `/query`, and the sample Evaluation set has 28 starter cases over the sample corpus.
It must measure the right things, split so that each regression has a cause:

- **Retrieval:** Context Precision and **Context Recall**, plus Recall@k, MRR and NDCG where gold chunks exist.
- **Generation:** Faithfulness and Answer Relevancy, by LLM-as-judge.
- **Abstention:** refusal precision and recall on out-of-corpus questions. This is the instrument for R1.

The managed
[Bedrock RAG Evaluation](https://aws.amazon.com/about-aws/whats-new/2025/03/amazon-bedrock-rag-evaluation-generally-available/)
LLM-judge is an alternative to a hand-rolled Eval judge.
Today the CI job `eval-gate` always checks that the scorer fails on a below-pass-mark fixture. When `EVAL_OBSERVATIONS` supplies real scores, a score below a pass mark fails the job, and that blocks the deployment review. A live Evaluation run in CI is proposed, not built (D-213).
We also propose a human-reviewed subset, because LLM-judge faithfulness is imperfect.

### R6. Graded post-generation self-check  ·  effort M
A cheap Haiku LLM-as-judge reads the (Question, context, draft answer) and returns supported, partial or unsupported.
We then route unsupported answers to the canonical refusal.
It extends R1's one-word Non-answer check, and it overlaps with R5's generation metrics.

## Lower priority and ongoing
- **R7. Metadata-filter hardening (S):** S3 Vectors KBs support only `equals/greaterThan/lessThan/in/notIn`
  (no `startsWith`/`stringContains`).
  The only filter is `deprecated != true` (`$ne`), and `modified_at` is read, not filtered.
  Option: test Bedrock *implicit* metadata filtering, which adds an inference hop.
  The filter lives in `hybrid-retrieval.ts`.
- **R8. Multi-turn query rewriting (S, built):** a follow-up is
  rewritten into a standalone question for retrieval. It is 1 `Converse` call over the last 6 turns from
  `ConversationTable`. It runs in dev (D-205). Open: measure follow-up answers on the Evaluation set.
- **R9. Cost/latency:** each added stage multiplies model calls, and decomposition, wide retrieve and the check together can
  be 3-5 calls. Use **Haiku** for the check and decomposition hops, and cap the chunks passed after a wide retrieve.

## Blocked in eu-west-1 - deferred
- **In-region reranker:** not in eu-west-1. The EU-only rule (AGENTS.md rule 1) allows eu-central-1,
  which the answer path uses when `rerankerModelArn` is set (R3).
- **Hybrid search is built, so it is not blocked.** The Knowledge Base setting `overrideSearchType: HYBRID`
  is not supported on S3 Vectors, so the code calls `QueryVectors` itself.

## Order of work
**R2 + R3** are small-effort and S3-Vectors-compatible. No ticket measures them: the owner chose the reranker settings without a measurement (D-289). **R5** (eval) is the
calibration backbone that R1 depends on. Hybrid search is built and on
by default.
