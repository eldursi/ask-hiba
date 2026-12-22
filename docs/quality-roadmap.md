# Ideas for answer quality

In order to improve retrieval and answer quality, we keep a backlog of proposals here. Each proposal stays an idea until someone turns it into a ticket, and notes its effort (S for small, M for medium) and whether it fits S3 Vectors.

## The current design and its measurements

HIBA runs a customer-managed Bedrock Knowledge Base backed by an S3 Vectors index in `eu-west-1` (Titan V2 embeddings, semantic chunking, hybrid search via `QueryVectors`), followed by Bedrock `Converse`, the [Grounding](glossary.md#answers-and-refusals) check and the [Non-answer check](glossary.md#answers-and-refusals). Follow-ups rewrite into a standalone question using `ConversationTable` (`conversationWindowTurns`). For full mechanics, read [Answering](system/answering.md#the-question-path-end-to-end) and [Current decisions](current-decisions.md#answering).

### Why a score threshold cannot refuse a question

A top-1 retrieval-score floor cannot separate answerable from out-of-corpus questions on this corpus because the score ranges overlap. Therefore we use the Non-answer check (`BedrockNonAnswerCheck`, toggled with `NON_ANSWER_CHECK=off`), which runs after the Grounding check and refuses only explicit non-answers ([Current decisions](current-decisions.md#answering)).

??? note "Dev retrieval score overlap measurements"

    In our dev test, in-corpus questions scored `0.588` to `0.882` while out-of-corpus questions scored `0.516` to `0.631` (for example, `"Q3 revenue"` scored `0.631`, above a real in-corpus question at `0.588`).

### Ideas that do not fit our design

Of common retrieval-quality ideas, 3 do not fit our design:

- Bedrock's native query decomposition is only available on `RetrieveAndGenerate`, which HIBA does not use.
- No Bedrock reranking model runs in `eu-west-1`, so optional Rerank calls `eu-central-1`.
- Hierarchical chunking is advised against by AWS on S3 Vectors ([How content chunking works](https://docs.aws.amazon.com/bedrock/latest/userguide/kb-chunking.html)).

## Small effort

In order to raise recall at low cost, we can widen retrieval and reorder passages within S3 Vectors.

### R1. Wide retrieve with rerank or reordering (effort S)

Raise `numberOfResults` ([Configuration reference](deploy/configuration-reference.md)) toward 20 to 40, then either turn on Rerank (`rerankerModelArn`, `rerankCandidates`, `passagesToModel`) or place the highest-scoring passages at the top and bottom of the prompt Evidence to counter "lost in the middle". Monitor input-token cost and latency.

## Medium effort

In order to diagnose and improve answer quality, we can add a single-step decomposition, CI evaluation metrics or a graded self-check.

### R2. Query decomposition (effort M)

Add 1 model call to split a complex question before retrieval (still 1 pass, not an agentic loop). Skip HyDE and aggressive query expansion, which can hurt exact-identifier and numeric recall ([arxiv 2504.08231](https://arxiv.org/abs/2504.08231)); hybrid search's BM25 keyword half already covers exact identifiers.

### R3. Evaluation set in CI (effort M)

The Evaluation (`eval/`) runs cases through `/query` and blocks no release. CI's `eval-gate` job scores only a stored test input below the pass marks, and it scores a live run only when the variable `EVAL_OBSERVATIONS` names one ([GitLab CI pipeline](ci-pipeline.md)). A live Evaluation run in CI is proposed, not built. In order to isolate retrieval, generation and abstention drops, add separate measures in CI:

| Measure | What it covers |
|---|---|
| Retrieval | Context precision, context recall, recall@k, MRR and NDCG against marked gold passages. |
| Generation | Faithfulness (whether Evidence supports the answer) and answer relevancy, scored by an Eval judge. |
| Abstention | Refusal precision and recall on out-of-corpus questions to calibrate the Non-answer check. |

The Evaluation set holds no follow-up questions, so a measurement of follow-up answers is outstanding. Include a human-reviewed subset because model Eval judges make mistakes. Managed [Bedrock RAG Evaluation](https://aws.amazon.com/about-aws/whats-new/2025/03/amazon-bedrock-rag-evaluation-generally-available/) is an alternative to a custom Eval judge.

### R4. Graded self-check after generation (effort M)

Have Haiku read the question, Evidence and generated answer and return `supported`, `partial` or `unsupported`, routing `unsupported` to a standard Refusal. This extends the 1-word Non-answer check and overlaps with R3's generation measures.

## Lower priority and ongoing

### R5. Metadata filter hardening (effort S)

`hybrid-retrieval.ts` currently filters only `deprecated != true` (`$ne`) and reads `modified_at` without filtering on it. Prefix matching (`$startsWith`) requires an `ENHANCED` index (enforced by deploy review), and it works with `queryMode` unset on an `ENHANCED` index: per the AWS docs, an unset `queryMode` uses the index mode, and the dev index reads `ENHANCED`. No live query has run. Bedrock implicit metadata filtering is another option.

??? note "S3 Vectors filter operators in AWS docs"

    Supported operators: `$eq`, `$ne`, `$gt`, `$gte`, `$lt`, `$lte`, `$in`, `$nin`, `$exists`, `$and`, `$or`, `$startsWith` (prefix match).

### R6. Cost and latency (ongoing)

Use Haiku for decomposition and self-checks, and cap passages passed to the model after wide retrieval. Together, decomposition, self-check and wide retrieval can add 3 to 5 model calls.

## Where to start

R1 is small and fits S3 Vectors (no ticket measures R1 or R2, and we chose the reranker settings without a measurement). R3 provides the calibration that the Non-answer check depends on.
