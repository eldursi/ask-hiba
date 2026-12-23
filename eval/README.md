# Evaluation (`eval/`)

In order to measure answer quality against the deployed `/query` endpoint, this folder holds the starter evaluation set (`evaluation_set.json` and `pass_marks.json` over `../sample-corpus/` and `../sample-confluence/`), the live runner, the offline scorer, the opt-in AgentCore Eval judge and the candidate drafting tool. Agent rules for this folder live in [`AGENTS.md`](AGENTS.md), and the company evaluation workflow lives in [Company evaluation set](../docs/deploy/company-evaluation-set.md).

## What it scores

- Citation recall checks whether an answer cites the expected source document (`citesSource`, a path-boundary suffix match in `live-runner.mjs`).
- Refusal correctness checks whether an out-of-corpus question returns `refused: true`. Because the flag misses an inline "I don't have that" reply, the refusal score is a lower bound.
- Optional Eval judges (`--judge agentcore` or `EVAL_JUDGE=agentcore`) run 4 AgentCore built-in judges per answered case by building 3 spans (question and answer, passages as a tool call, model call) and sending them to `Evaluate` in `eu-west-1` (`agentcore-judges.ts`). Faithfulness fails a case at 0.75 or lower; correctness (against `expectAnswerContains`) and relevance fail a case only when `pass_marks.json` sets a `judge` threshold; the Refusal label is information only.

## Company and sample files

When `eval/company/evaluation_set.json` and `eval/company/pass_marks.json` exist in the company GitLab copy, `run_live_eval.mjs` and `score-cli.ts` use them automatically instead of the starter sample files (`evalSetFiles` in `live-runner.mjs`). Pass `--set` and `--pass-marks` to override.

## Commands and IAM rights

| Command | Purpose | Required environment and IAM rights |
|---|---|---|
| `pnpm run eval:live` | Posts every case to `/query`, optionally reads audit records by `traceId`, and writes observations JSON | `ASK_HIBA_BASE_URL`; optional `ASK_HIBA_AUDIT_LOG_GROUP=/ask-hiba/audit-retrieval` (`logs:FilterLogEvents`), `EVAL_OBSERVATIONS_OUT=run.json` |
| `pnpm run eval:score --observations run.json` | Scores observations offline against pass marks (exit 0 at marks, 1 below, 2 inconclusive); runs in CI `eval-gate` with no AWS | None offline; `--judge agentcore` adds `bedrock-agentcore:Evaluate` |
| `pnpm run eval:draft` | Drafts candidate cases from local Markdown or rendered HTML pages (`htmlparser2`) | `DRAFT_MODEL_ARN` (an `eu.` inference profile ARN) and `bedrock:InvokeModel` |

The opt-in scheduled runner (`../infra/lambdas/eval-runner`, context `evalSchedule`, off by default) runs cases sequentially up to 35 seconds each inside a 15-minute Lambda limit, which fits about 25 cases in the worst case. Run larger sets from a laptop with `pnpm run eval:live`.

## Drafting candidate cases

Set `DRAFT_MODEL_ARN` to an `eu.` inference profile (for example `eu.` Haiku 4.5, found with `aws bedrock list-inference-profiles --region eu-west-1`) and run from the repository root:

```bash
DRAFT_MODEL_ARN=<eu. Haiku inference profile ARN> pnpm run eval:draft \
  --corpus sample-corpus --pairs 5 --seed 0
```

- `--corpus` reads `*.md` and `*.html` files (default `sample-corpus/`), skipping `*.metadata.json`, the root `README.md` and deprecated pages. For a real corpus, sync the Corpus bucket first (`aws s3 sync s3://<corpus bucket> ./company-corpus`) and pass `--corpus company-corpus --pages N`.
- Each page yields 1 factual candidate plus 1 exact-identifier candidate when it declares an identifier; `--pairs N` (default 5) samples random page pairs for multi-part cases; `--seed` makes sampling repeatable.
- Output (`--out`) is marked `Status: draft, not approved` with a 1-line critique per candidate. The script refuses to write `evaluation_set.json`; a person reviews each candidate and adds approved cases by hand.

## Follow-up rewrite candidates

Status: draft, not approved. These synthetic cases supplement real conversations. A person reviews them before they enter an approved evaluation set. The current live runner sends independent questions and does not replay the history below.

Each history entry below contains one user question and its answered reply. The expected search text describes the rewrite; it does not assert that the configured model produces it. Source paths name documents in the sample corpus.

| Case | History (user → assistant) | Latest message | Expected search text | Expected source |
|---|---|---|---|---|
| Pronoun | Who owns checkout-api? → Team Payments owns checkout-api. | Which route does it serve? | Which route does checkout-api serve? | `sample-corpus/services/checkout-api.md` |
| Ellipsis | Who owns checkout-api? → Team Payments owns checkout-api. | And auth-service? | Who owns auth-service? | `sample-corpus/services/auth-service.md` |
| Topic change | How do I deploy checkout-api in dev? → Use the dev deployment script. | How long are application logs retained? | How long are application logs retained? | `sample-corpus/security/data-classification.md` |
| Ambiguous | Compare checkout-api and auth-service deployments. → Both services have deployment runbooks. | How do I roll it back? | How do I roll it back? | No required source; check unchanged text. |
| Non-English | Qui possède checkout-api ? → Team Payments possède checkout-api. | Quelle route expose ce service ? | Quelle route expose checkout-api ? | `sample-corpus/services/checkout-api.md` |
| Multi-part | Who owns checkout-api? → Team Payments owns checkout-api. | Who owns it, and which route does it serve? | Who owns checkout-api, and which route does checkout-api serve? | `sample-corpus/services/checkout-api.md` |
| Self-contained request | Who owns checkout-api? → Team Payments owns checkout-api. | List the dependencies of auth-service. | List the dependencies of auth-service. | `sample-corpus/services/auth-service.md` |
| Correction and identifier | Who owns checkout-api? → Team Payments owns checkout-api. Then: I mean auth-service. → Team Identity owns auth-service. | Does it depend on checkout-api? | Does auth-service depend on checkout-api? | `sample-corpus/services/auth-service.md` |
| Missing context | Who owns checkout-api? → Team Payments owns checkout-api. | What | What | No required source; check unchanged text. |

To compare prompts after deployment:

1. Use the same corpus, retrieval settings, model and histories for both prompts. Run each conversation in a separate session for each version and record the actual answered history, since earlier model answers can differ.
2. Compare the search text with the expected meaning and preservation rules above. Check for added labels, translation, missing parts and inherited constraints. Matching wording alone is not the pass criterion for a resolved follow-up.
3. For cases with an expected source, record whether that source appears in the audit record's retrieved results, together with latency and cost. The audit record does not include the rewritten search text; inspecting it requires a controlled model-call test.
4. Record the before/after observations separately from the approved set. Agree pass marks with a person before drawing a quality conclusion.

All pages: [docs home](../docs/index.md).
