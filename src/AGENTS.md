# src/ - query Lambda rules

Architecture and symbols → `../docs/system/code.md` and `../docs/system/answering.md`.

## Rules

- **Environment reads:** Read env solely through `readQuerySettings` (`../contracts/query-settings.ts`; pinned by `../tests/no-env-reads-in-src.test.ts`). Add a new setting as 1 row there (`presence`: `required` fails cold start when the variable is absent; `modelArn`, with no default, may be absent at synth for dev).
- **Fakes and tests:** Pair every interface with 1 production implementation and 1 fake in `implementations/fake/` (a fake is not a second production seam, ADR-0012). Import `implementations/fake/` only in tests, and wire fake query paths via `../tests/support/fake-answer-path.ts`.
- **Coordinated error-kind edits:** Update `core/errors/errors.ts`, `ERROR_PRESENTATION` (`modules/serving/query-handler.ts`), `../contracts/query-response.contract.json` and `../frontend/packages/backstage-plugin-ask-hiba/src/chat/types.ts` together.
- **Coordinated response/audit edits:** Add any new field to `QueryOutcome` (`modules/answer-path/answer-path.ts`) first, then project it in `modules/serving/query-handler.ts`.
- **SDK clients:** Take `AwsSendClient` (`implementations/aws-send-client.ts`), use `implementations/aws-client-config.ts` retry budgets (1 attempt for writes/model calls; 3 for DynamoDB reads/audit log), and map every Bedrock/S3 Vectors error via `implementations/sdk-error-map.ts`.

## Gotchas

- `ConverseGeneration` applies the input-output guardrail to the question only; a block returns an empty Draft with `Evidence.guardrailBlocked`, which `AnswerPolicy.finalise` refuses with `GUARDRAIL_BLOCK_TEXT` (not `REFUSAL_TEXT`).
- `DynamoCostGuard` checks Spend stop and increments the daily counter without a DynamoDB transaction; both `cost/over-cap` and `cost/spend-stop` map to HTTP 429.
- API entry reserves `QUERY_DEADLINE_AUDIT_RESERVE_MS` (4 s) before Lambda timeout so the audit record still writes.
- Store `sessionHash` (SHA-256) in audit records, never raw `x-ask-hiba-session-id`. Keep session faults non-fatal (`sessionSaveFailed` on save fault; run `capTurns` in both `Conversation.record` and conflict retry).
- Answer every question via hybrid search (`implementations/s3vectors/hybrid-retrieval.ts`, ADR-0016).
