# eval/ - the Evaluation: answer and refusal scores

A quality measure over `../sample-corpus/` and the Confluence sample pages in `../sample-confluence/`, or over the
company corpus with the company set (below). It blocks nothing (D-213). The CI job `eval-gate` checks that the scorer can fail. When the variable
`EVAL_OBSERVATIONS` names a live run, the job scores it and reports a result below a pass mark or an inconclusive
run, and the pipeline still passes (`docs/ci-pipeline.md`). The sample cases and pass marks are placeholders (D-213). Every case goes through the deployed `/query`, so the
scores describe what users get (D-83). Rules: see the root AGENTS.md.

## What it scores
- **Citation recall**: does the answer cite the expected source document?
- **Refusal correctness**: does an out-of-corpus Question refuse (our `refused` flag)? The flag misses an inline
  "I don't have that" answer, so the refusal score is a lower bound.
- **Eval judges** (optional, `--judge agentcore`, D-155): 4 AgentCore built-in judges per answered case.
  Faithfulness fails the case at 0.75 or lower. Correctness (against `expectAnswerContains`) and relevance are
  reported per case and per category, and fail a case only where `pass_marks.json` has a `judge` pass mark, for example
  `"judge": {"correctness": 0.8, "relevance": 0.8}`. None is set: pass marks are owner inputs (D-226). The Refusal
  label is information only.

The runner reads each request's audit record by `traceId` from CloudWatch Logs (needs IAM credentials). The record
holds the steps and the retrieved sources (`steps`, `retrievedSources`), which the public API never returns (D-76).

## What lives here
- `evaluation_set.json`: the sample cases by category. `pass_marks.json`: per-category pass marks (placeholders).
- `company/evaluation_set.json` and `company/pass_marks.json`: the company set and its pass marks (D-226). They exist
  only in the company GitLab copy of this repo; the Deployer makes them with the owner (`../docs/deploy/company-evaluation-set.md`).
  When a company file exists, `run_live_eval.mjs` and `score-cli.ts` use it instead of the sample file
  (`evalSetFiles` in `live-runner.mjs`, the same rule in `score-cli.ts`). `runLiveEval` checks the set's format and stops with the list of problems.
- `live-runner.mjs`: `/query` per case, then the audit record by `traceId`. Each case uses 1 unit of the daily cap.
  An unreadable body, invalid JSON or a body without a string `answer`, boolean `refused` and `citations` array
  of entries with string `sourceUri` is inconclusive (exit 2), including HTTP 200. It records the case id and HTTP
  status, excludes the case from quality scores and publishes no overall rate for the run.
  `run_live_eval.mjs` is its CLI. `live-runner.mjs` holds the 1 copy of `parseBaseUrl`, `REQUEST_TIMEOUT_MS`, `diagnose` and
  `citesSource` (a path-boundary suffix match); `../scripts/quick-check.mjs` imports `parseBaseUrl`,
  `REQUEST_TIMEOUT_MS` and `diagnose`, and `scoring.ts` calls `citesSource`, so each rule exists once.
- `score-cli.ts` and `scoring.ts`: the offline scorer over an observations document. Exit 0 at the pass marks, 1 below
  a pass mark, 2 inconclusive. `--set` and `--pass-marks` name other files.
- `agentcore-judges.ts`: the opt-in Eval judge. It builds 3 spans per case (question and
  answer, the passages as a tool call, the model call) and sends them to `Evaluate`. The pipeline
  is not an agent, so these spans are hand-built; AWS shows no example of that, but `Evaluate` scores them.
- `draft-evaluation-set.ts`: the evaluation set drafting assistant (D-172). Offline; it never runs on the answer path.
- `fixtures/`: small inputs for the scorer tests and the CI `eval-gate` job. Not owner inputs.
- `../infra/lambdas/eval-runner`: the opt-in scheduled run (context `evalSchedule`, off by default, D-83). Cases run
  one after another, each up to 35 seconds, and the Lambda limit is 15 minutes: about 25 cases fit in the worst
  case. Run a larger set from a laptop with `run_live_eval.mjs`.

## Entry points
- `pnpm run eval:live` (needs `RAG_BASE_URL`; `RAG_AUDIT_LOG_GROUP` adds the audit record). Example:
  `RAG_BASE_URL=".../prod/" RAG_AUDIT_LOG_GROUP=/rag/audit-retrieval EVAL_OBSERVATIONS_OUT=run.json pnpm run eval:live`.
  The audit read needs `logs:FilterLogEvents` on that log group.
- `pnpm run eval:score --observations run.json [--judge agentcore]` (or env `EVAL_JUDGE=agentcore`; needs
  `bedrock-agentcore:Evaluate`). Each answered case makes 4 `Evaluate` calls, and the question, answer and passages
  go to AgentCore in eu-west-1.
- `pnpm run eval:draft` (needs env `DRAFT_MODEL_ARN`, and `bedrock:InvokeModel` on that profile
  and its models). See the next section.

## Drafting evaluation set candidates (D-172)
The model is configuration (rule 2). Set `DRAFT_MODEL_ARN` to an `eu.` inference profile; the script refuses any
other value (rule 1). The owner chose the `eu.` Haiku 4.5 profile (about 0.004 USD a page). List the profiles with
`aws bedrock list-inference-profiles --region eu-west-1`. Run from the repo root:
```bash
DRAFT_MODEL_ARN=<eu. Haiku inference profile ARN> pnpm run eval:draft \
  --corpus sample-corpus --pairs 5 --seed 0
```
- Input: the `*.md` and `*.html` pages of a local folder (`--corpus`, default `sample-corpus/`). The source path is the
  path from the corpus root, like `expectSource`, or comes from the metadata `url` when there is one: from `spaces/`
  on for Confluence, the file path after `/-/blob/<branch>/` for GitLab. A Confluence page is rendered HTML (D-126):
  the script reads its text with `htmlparser2`, not its markup. The script skips
  `*.metadata.json`, the root `README.md` and deprecated pages.
- Company corpus: copy the Corpus bucket first, for example `aws s3 sync s3://<corpus bucket> ./company-corpus`,
  then pass `--corpus company-corpus --pages N`.
- Candidates: per page 1 factual case, plus 1 exact-identifier case when the page declares an identifier. `--pairs N`
  (default 5) random page pairs give 1 comparison or multi-part case each. `--pages N` caps the pages for a real
  corpus. `--seed` makes the sample repeatable. The sampler picks distinct pair indexes without building every
  possible pair, caps the count at the available distinct pairs and returns immediately for 0 requested pairs.
- Output: a draft file (`--out`) marked `Status: draft, not approved`, with the critique's 1-line reason for each
  candidate. The script refuses to write `evaluation_set.json`. It prints the unparseable replies
  (skipped, no retry) and the token counts.
- Approval: drafts are seeds. The owner reads each one and approves, edits or removes it. A person adds an approved case
  to `evaluation_set.json` (or `company/evaluation_set.json`) by hand. Synthetic cases never replace harvested real questions.

## Tests that pin the rules
- `scoring.test.ts`, `score-cli.test.ts`, `agentcore-judges.test.ts` (fake client, no AWS) and
  `draft-evaluation-set.test.ts` (fake Converse client; 10,000 pages with 0 and 5 pairs each fit a 128 MiB heap).
  They run with `pnpm run check`.
- `../tests/live-eval-script.test.ts`: the live runner against a stub API, including unreadable and invalid bodies.
- `../tests/evaluation-set-corpus.test.ts`: every evaluation set case still hits the seeded corpus, and its seeded metadata
  `url` matches with `citesSource` (D-179).

## Gotchas
- A live run spends real model calls and the org-wide daily cap. A 429 is the cap, the Spend stop or the stage
  throttle (body `kind` `request/rate-limited`, D-143), not a regression; the runner names which from the `kind`.
- In API protection mode `secret-header` the runner sends no header and gets 403 (ADR-0020). Run it against a `none` deployment.
- The `exact-identifier` label measures hybrid search on Identifier questions. There is no exact lookup (ADR-0024).
  Until the owner approves a company set, read the overall rate, not the per-category marks (D-226).
- Without `--judge` the scorer needs no AWS (the CI `eval-gate` job relies on it). An Eval judge error makes the run inconclusive (exit 2).
