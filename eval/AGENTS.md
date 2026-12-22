# eval/ - evaluation rules

Follow root `AGENTS.md`. For scoring details, commands, IAM permissions and candidate drafting steps, read `README.md`; for the company evaluation workflow, read `../docs/deploy/company-evaluation-set.md`.

## Rules

- **Human approval required:** Sample cases and pass marks are placeholders. Drafts from `eval:draft` are seeds only (`draft-evaluation-set.ts` refuses to write `evaluation_set.json`); a person must review and add approved cases by hand. Synthetic cases never replace harvested real questions.
- **Company overrides:** `eval/company/evaluation_set.json` and `eval/company/pass_marks.json` live only in the company GitLab copy and override the starter sample files automatically when present (`evalSetFiles` in `live-runner.mjs`).
- **Offline scorer stays AWS-free:** Without `--judge`, `score-cli.ts` / `scoring.ts` must make no AWS call (the CI `eval-gate` job relies on this).
- **Single source for shared helpers:** `live-runner.mjs` owns the 1 copy of `parseBaseUrl`, `REQUEST_TIMEOUT_MS`, `diagnose` and `citesSource` (imported by `../scripts/quick-check.mjs` and `scoring.ts`).

## Gotchas

- **Real cost and Daily question cap:** `pnpm run eval:live` sends real `/query` calls and spends 1 Daily question cap unit per case. HTTP 429 is the cap, Spend stop or stage throttle (`request/rate-limited`), not an answer regression.
- **API protection:** `live-runner.mjs` and `../infra/lambdas/eval-runner` send no `x-rag-shared-secret` header and get 403 in `secret-header` mode; run them against a `none` deployment.
- **Inconclusive results (exit 2):** Any unreadable/invalid response body (even HTTP 200), missing required fields (`answer`, `refused`, `citations[].sourceUri`) or Eval judge error exits 2, excludes that case from quality scores and publishes no overall pass rate.
- **Evaluation blocks nothing:** CI `eval-gate` proves the scorer exits 1 on the below-pass-mark fixture and reports live observations without blocking deploys. Until the Owner approves a company set, read the overall rate rather than per-category marks.
