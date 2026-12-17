# ADR-0020: The API is public unless a shared secret header protects it

- **Status:** accepted
- **Date:** 2026-11-27
- **Decision:** The query API has no authentication unless a deployment turns on the shared secret header.
- **Decided by:** Hiba Eldursi

## Context

The query API is a REST API on API Gateway, the AWS service that puts the query Lambda, the function that answers questions, behind a URL reachable over TLS 1.2 or 1.3. Backstage, the company's documentation website, is the intended route to it through its backend plugin. However, nothing checks that a request came through Backstage, so the URL is the only thing a caller needs. The URL is not a secret either: it appears in the Backstage configuration and in logs, and in the traffic of any caller that sends requests directly.

Anyone who learns the URL can do 3 things:

- Ask questions and read the answers and citations from the whole indexed corpus, which is GitLab and Confluence text.
- Post feedback.
- Continue a conversation, if they hold its session id. Without protection the API cannot tell users apart, so per-user session privacy is impossible.

This is a confidentiality risk and also a cost risk. The corpus is public to anyone who finds the URL, and the cost controls limit how much anyone can ask in a day but not what one answer reveals. The daily question limit is shared across the whole organisation. An anonymous caller who knows the URL can send enough questions to reach it, and then every employee gets HTTP 429 until 00:00 UTC.

## Decision

We put no resource policy (an AWS access rule attached to the API), no authorizer (a check of the caller's credentials by API Gateway), no WAF (AWS's web application firewall) and no IP allowlist (a list of permitted source addresses) on the API, and its protection setting has exactly 2 modes.

- In the default mode, no protection, the API is public. It has no secret and no protection environment variables, and the Lambda checks no secret. This is an accepted risk (see D-198).
- In the shared secret header mode, the query Lambda accepts a request only when a header carries the shared secret. We chose the shared secret header because it is the smallest fix that stops anonymous use of the daily question limit. It also keeps callers who know only the URL away from the corpus.

A third mode, for example IAM, a private API or Entra ID, needs its own ADR. To see how each mode works in the code, read the [API protection modes](../system/architecture.md#api-protection-modes).

### Cost and abuse controls

The API has these cost and abuse controls:

- The query Lambda has a reserved concurrency, which sets aside a fixed number of Lambda slots for it.
- The API stage throttle, which is the request rate limit of the stage, allows a steady rate and a burst.
- The daily question limit applies, and so do the AWS budgets. When the actual spend reaches 100 % of the monthly budget, AWS Budgets sends a notification that starts the Budget watcher Lambda, which sets the Spend stop, a DynamoDB item that makes every question be refused. The daily budget only sends email.
- The Backstage backend plugin limits questions only: questions in flight per user, questions a minute per user, and questions in flight in total. Over a limit, the plugin answers 429 and asks the caller to retry after 5 seconds.

A caller who bypasses Backstage bypasses its limits. Only the stage throttle, the reserved concurrency, the daily question limit and the Spend stop remain. AWS enforces stage throttles only approximately: in a dev test, a burst of parallel requests passed the stage burst. The [architecture reference](../system/architecture.md#limits-on-the-question-path) gives each limit.

The API has no WAF. A rate-based rule counts requests, not Lambda slots, and so reacts late.

### The audit policy

The audit policy has 2 rules, one for answered requests and one for rejected requests.

Every request that gets past the entry checks, which are the browser origin check, the content type check and the body parse (and the header check when the secret header is on), has its audit record written before the response returns, so a failed write gives the caller an error and no answer. This includes a request that ends in a refusal such as the daily question limit.

When the query Lambda rejects a request at its entry checks, for example one with a malformed body, it writes an audit record with the outcome rejected. If that audit write fails, the rejection still returns.

Both kinds of record carry the source IP, the timestamp and the outcome. The record keeps only a SHA-256 hash of a session id, so an audit reader cannot continue a conversation.

### How the secret header works

The retrieval stack, the CloudFormation stack for answering, creates a secret in Secrets Manager, the AWS service that stores secret values. CDK fills the secret with a random value, and the Deployer, the person who configures and deploys the system, keeps that value or sets a new one, as described in [Rotate the shared secret](../operations.md#rotate-the-shared-secret).

In this mode the query Lambda gets a variable that names the mode, a variable that holds the ARN of the secret, a read grant on that secret only, and the AWS Parameters and Secrets Lambda Extension. When the Lambda starts a new execution environment, it reads the secret once through the extension and keeps it until that environment ends.

When a request arrives, the query Lambda first compares the header, and only then checks the browser origin and the content type, reads the body, checks the age of the index, and checks the daily question limit and the Spend stop. The comparison compares SHA-256 digests with a constant-time comparison, so timing does not leak the secret.

A request with a missing or wrong header gets 403. On the question route we audit the rejected request, and if the audit write fails, the 403 still returns. The feedback route gets the same check. If the Lambda cannot read the secret, it refuses every request, and the next request reads the secret again.

The Backstage backend plugin sends the header when its shared secret key is set, and its configuration schema marks that key as secret. If the mode name is not one of the 2 allowed modes, the CDK synth that builds the stack fails and lists the allowed modes, and a Lambda that receives an unknown mode value fails when it starts.

### Session binding

In this mode we assume that only the backend plugin holds the secret, and the Lambda cannot check that. The Lambda therefore trusts the `x-rag-user` header and signs each conversation session for that user with an HMAC key, a key derived from the secret. A new secret value invalidates old session tokens, and the next question starts a new conversation.

### Options we did not choose

- We considered a private API endpoint through a VPC endpoint. We did not choose it because it needs a VPC and a route from Backstage.
- We considered per-user authentication (SSO). It is out of scope, and a future mode needs its own ADR.

## Consequences

- With the default of no protection, anyone who has the URL can read the corpus and post feedback, anyone who holds a session id can continue that conversation, and an anonymous caller can exhaust the daily question limit.
- With the shared secret header on, an anonymous caller cannot exhaust the daily question limit. The secret is shared and is not user authentication, so the Lambda trusts anyone who holds the value. The value lives in Secrets Manager and in the Backstage host configuration.
- For a caller who bypasses Backstage, the only limits are the stage throttle, the reserved concurrency, the daily question limit and the Spend stop, and the stage throttle is approximate.
- An answer fails when its audit write fails. Adding a control later does not change the answer code path.
- Rejected requests still reach the Lambda, and each costs 1 invocation. A rejected question also costs an audit write; a rejected feedback request is not audited. The check removes the expensive part (DynamoDB, Bedrock), not the request.
- API Gateway checks no credentials, and the stage throttle still applies.
- Direct callers that send no header get 403 in the shared-secret mode. These are the live Evaluation and the scheduled Evaluation, so run them against a deployment with no protection.
- During rotation, the Lambda keeps the value it read until its execution environment ends. Both sides must hold the new value, and some 403 responses occur in between.
- We revisit this decision if we stop accepting that anyone with the URL can read the corpus, if we change the default away from no protection, if SSO is decided, or if a third mode is needed.

## Where it lives

| What | Where |
| --- | --- |
| Protection setting and mode registry | context `apiProtection` on `RagRetrievalStack`, registry in `infra/api-protection.ts`; modes `none` (default, no protection) and `secret-header` (shared secret header) |
| API type and TLS | `REGIONAL` endpoint, TLS 1.2 or 1.3 |
| Routes | `POST /query`, `POST /feedback` |
| Stage throttle (`STAGE_THROTTLE_RATE`, `STAGE_THROTTLE_BURST`) | `infra/constructs/query-api-construct.ts` |
| Backstage plugin limits | `@internal/plugin-rag-backend`; 429 with `Retry-After: 5` |
| Block reason over the cap | `cost/over-cap` |
| Audit policy | `AUDIT_FAILURE_POLICY` in `src/modules/serving/query-handler.ts`; outcome `rejected` for a rejected request |
| Default `none` and its accepted risk | [D-198](../decision-log.md#d-198) |
| Org-wide daily question limit | [ADR-0007](0007-3-independent-layers-control-the-cost-of-the-whole-project.md) |
| Secret | logical ID `ProxySecret`; the Deployer sets a new value with `put-secret-value` |
| Header | `x-rag-shared-secret` |
| Lambda variables | `API_PROTECTION=secret-header`, `API_PROTECTION_SECRET_ARN` |
| Header check at the edge | `src/implementations/serving/lambda-handler.ts`, digests compared with `timingSafeEqual` |
| Answer to a wrong or missing header | 403 `request/forbidden` |
| Plugin key | `rag.sharedSecret`, marked `visibility: secret` in `config.d.ts` |
| Session binding | `x-rag-user`; `src/modules/serving/session-binding.ts` |
| Private endpoint option | `execute-api` VPC endpoint |
| SSO and a third mode | future work, not decided |
| Risk with `none` | `docs/system/failure-modes.md` |
| Callers that get 403 | `eval/run_live_eval.mjs`, context `evalSchedule` |
| Test that pins no resource policy (so no IP allowlist), exactly the modes `none` and `secret-header`, and no `GET` method | `tests/architecture/query-api.architecture.test.ts` |
| Test of the secret, the variables and the read grant per mode | `infra/api-protection.test.ts` |
| Test that the composition root accepts the `secret-header` environment | `tests/architecture/env-contract.architecture.test.ts` |
| Test that pins the stage numbers | `tests/silent-limits.test.ts` |
