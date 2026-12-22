# src/ - query Lambda rules

Follow root `AGENTS.md`. For architecture, pipeline details and symbols, read `../docs/system/code.md` and `../docs/system/answering.md`.

## Rules

- **Layering and wiring:** `core/` imports from no other folder; `modules/` imports nothing from AWS SDKs or `implementations/`; `compose.ts` is the 1 wiring file (`createProductionApp`).
- **Environment reads:** Read env only through `readQuerySettings` (`../contracts/query-settings.ts`). No other file in `src/` reads `process.env` (`../tests/no-env-reads-in-src.test.ts`). A new setting is 1 row in `../contracts/query-settings.ts` (`presence`: `required` fails synth and cold start; `required-at-cold-start` allows absence at synth for dev).
- **Fakes and tests:** Every interface has 1 production implementation and 1 fake in `implementations/fake/` (a fake is not a second production seam, ADR-0012). Module tests may import `implementations/fake/`; production module code cannot. Test-only query path wiring lives in `../tests/support/fake-answer-path.ts`.
- **Coordinated error-kind edits:** Adding an error kind updates `core/errors/errors.ts`, `APP_ERROR_KINDS`, `ERROR_PRESENTATION` in `modules/serving/query-handler.ts`, `../contracts/query-response.contract.json` and `../frontend/packages/backstage-plugin-rag/src/chat/types.ts` in 1 change.
- **Coordinated response/audit edits:** Add any new response or audit field to `QueryOutcome` (`modules/answer-path/answer-path.ts`) first, then project it in `modules/serving/query-handler.ts`.
- **SDK clients:** Every AWS implementation takes `AwsSendClient` (`implementations/aws-send-client.ts`) and uses `implementations/aws-client-config.ts` retry budgets (1 attempt for writes and model calls; 3 for DynamoDB reads and audit log). Map every Bedrock/S3 Vectors error through `implementations/sdk-error-map.ts`.

## Gotchas

- `ConverseGeneration` runs the input-output guardrail in-call on the question only; it does no grounding (grounding stays solely in `AnswerPolicy.finalise`). A guardrail block returns an empty Draft with `Evidence.guardrailBlocked`, which `AnswerPolicy.finalise` refuses with `GUARDRAIL_BLOCK_TEXT` (not `REFUSAL_TEXT`).
- `FreshnessCheck.readIndex` never blocks answering: a failed status read returns an unknown age, sets stale warning and logs `indexReadError` only in the audit record.
- `DynamoCostGuard` runs 1 strongly consistent Spend stop `GetItem` then 1 conditional counter `UpdateItem` in `SystemStateTable` with no transaction; `cost/over-cap` and `cost/spend-stop` both map to HTTP 429.
- API entry reserves `QUERY_DEADLINE_AUDIT_RESERVE_MS` (4 s) before the Lambda timeout so the audit record still writes.
- Audit records store `sessionHash` (SHA-256), never raw `x-rag-session-id`. Session read/save faults never fail the answer (`sessionSaveFailed` is recorded on save failure; `capTurns` runs in both `Conversation.record` and conflict retry).
- There is no exact lookup and no `related` field (ADR-0024); every answer uses hybrid search (`implementations/s3vectors/hybrid-retrieval.ts`).
