# ADR-0020 - The API has 2 protection modes: `none` and `secret-header`

- **Status:** accepted
- **Date:** 2026-11-27
- **Decision:** The context `apiProtection` on `RagRetrievalStack` has exactly 2 modes: `none` (the default, no authentication) and `secret-header` (the query Lambda accepts a request only when the header `x-rag-shared-secret` equals a shared secret).
- **Decided by:** owner

## Context

By default the API runs in mode `none`, which means it is public and has no authentication. The daily question cap is shared across the whole organisation: 40 questions a day by default in dev and 125 in production.

This breaks when an anonymous caller who knows the URL sends enough questions to use up the cap. Every employee then gets the answer 429 `cost/over-cap` until 00:00 UTC, and the same caller can also read the corpus.

The cost is a day without answers for all employees, caused by 1 caller who needs no credentials. The security review named this its only Blocker.

## Decision

We give context `apiProtection` exactly 2 modes.

- **`none` (default):** the API is public. It has no secret and no protection environment variables. The owner re-confirmed this default.
- **`secret-header`:** the query Lambda accepts a request only when the header `x-rag-shared-secret` equals a shared secret.

We chose the shared secret header because it is the smallest fix that stops anonymous use of the cap. It also keeps callers who know only the URL away from the corpus.

**How `secret-header` works.** The retrieval stack creates a secret in Secrets Manager, the AWS service that stores secret values. CDK fills the secret with a random value. The operator keeps that value or sets a new one.

In this mode the query Lambda gets a variable that names the mode, a variable that holds the ARN of the secret, a read grant on that secret only, and the AWS Parameters and Secrets Lambda Extension. It reads the value once per cold start.

At the edge of the Lambda, the header check comes first. It runs before the browser origin, the content type, the body parse, the freshness check and the cost guard. The check compares SHA-256 digests with a constant-time comparison, so timing does not leak the secret.

A request with a missing or wrong header gets 403 `request/forbidden`. On `/query` we audit the rejected request on a best-effort basis, and `/feedback` gets the same check. If the Lambda cannot read the secret, every request fails closed, which means it is refused, and the next request tries the read again.

The Backstage backend plugin sends the header when its `rag.sharedSecret` key is set, and its configuration schema marks that key as secret. An unknown mode fails synth with the list of allowed modes. An unknown `API_PROTECTION` value fails the Lambda at cold start.

**Session binding.** In `secret-header` mode we assume that only the backend plugin holds the secret, and the Lambda cannot check that. The Lambda therefore trusts the `x-rag-user` header and seals each conversation session for that user with a key derived from the secret. A new secret value invalidates old session tokens, and the next question starts a new conversation.

A third mode, for example IAM, a private API or Entra ID, needs its own ADR.

## Consequences

- With `secret-header` on, an anonymous caller cannot use up the cap. With the default `none`, that risk stays open.
- It is a shared secret, not user authentication. Anyone who holds the value is trusted. The value lives in Secrets Manager and in the Backstage host configuration.
- Rejected requests still reach the Lambda, and each costs 1 invocation, and a rejected `/query` request also costs a best-effort audit write (a rejected `/feedback` request is not audited). The check removes the expensive part (DynamoDB, Bedrock), not the request.
- API Gateway performs no authentication, and the stage throttle still applies. The REST API has no resource policy and no authorizer.
- Direct callers that send no header get 403 in this mode. These are the live eval and the scheduled eval. Run them against a `none` deployment.
- During rotation, the Lambda keeps the value it read until its execution environment ends. Both sides must hold the new value, and some 403 responses occur in between.

Three tests guard this decision. An architecture test pins exactly these 2 modes. `tests/api-protection.test.ts` shows that `none` deploys no secret and no protection variables, and that `secret-header` deploys 1 secret, the 2 variables and the read grant. A second architecture test proves that the composition root accepts the `secret-header` environment.

We revisit this decision if the owner changes the default away from `none`, or if a third mode is needed.

### Where it lives

| What | Where |
| --- | --- |
| Mode registry | `infra/api-protection.ts` |
| Owner re-confirmation of `none` | [D-198](../decision-log.md#d-198) |
| Public API and best-effort audit of rejects | ADR-0019 |
| Org-wide daily cap | ADR-0007 |
| Secret | logical ID `ProxySecret`; operator sets a new value with `put-secret-value` |
| Lambda variables | `API_PROTECTION=secret-header`, `API_PROTECTION_SECRET_ARN` |
| Header check at the edge | `src/implementations/serving/lambda-handler.ts`, digests compared with `timingSafeEqual` |
| Backend plugin | `@internal/plugin-rag-backend`; key `rag.sharedSecret`, marked `visibility: secret` in `config.d.ts` |
| Session binding | `src/modules/serving/session-binding.ts` |
| Third mode | future work |
| Risk with `none` | `docs/system/failure-modes.md` |
| Callers that get 403 | `eval/run_live_eval.mjs`, `evalSchedule` |
| Test of the 2 modes | `tests/architecture/query-api.architecture.test.ts` |
| Test of the secret, the variables and the read grant | `tests/api-protection.test.ts` |
| Test of the environment | `tests/architecture/env-contract.architecture.test.ts` |
