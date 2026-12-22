# eval/ - evaluation rules

Scoring details, commands, IAM rights and candidate drafting → `README.md`. Company evaluation workflow → `../docs/deploy/company-evaluation-set.md`.

## Rules

- **Human approval required:** Treat sample cases and pass marks as placeholders and `eval:draft` outputs as seeds only (`draft-evaluation-set.ts` refuses to write `evaluation_set.json`). A person reviews and adds approved cases by hand; synthetic cases supplement rather than replace harvested real questions.
- **Offline scorer stays AWS-free:** Keep `score-cli.ts` / `scoring.ts` AWS-free when `--judge` is unset (CI `eval-gate` relies on this).
- **Single source for shared helpers:** Keep the 1 copy of `parseBaseUrl`, `REQUEST_TIMEOUT_MS`, `diagnose` and `citesSource` in `live-runner.mjs` (imported by `../scripts/quick-check.mjs` and `scoring.ts`).

## Gotchas

- **Live cost & cap:** `pnpm run eval:live` spends real model calls and 1 Daily question cap unit per case; HTTP 429 (`request/rate-limited`) indicates cap, Spend stop or throttle, not a quality regression.
- **API protection:** `live-runner.mjs` and `../infra/lambdas/eval-runner` send no shared-secret header (403 in `secret-header` mode); target a `none` deployment.
- **Inconclusive exit 2:** Any unreadable/invalid response body (including HTTP 200), missing required fields (`answer`, `refused`, `citations[].sourceUri`), or Eval judge error exits 2, excludes that case and suppresses the overall pass rate.
- **Non-blocking CI:** `eval-gate` proves the scorer exits 1 on the below-pass-mark fixture and reports live observations without blocking deploys. Read the overall rate until the Owner approves a company set.
