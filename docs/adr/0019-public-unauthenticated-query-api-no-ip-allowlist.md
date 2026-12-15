# ADR-0019 - The query API is public and unauthenticated; no IP allowlist

- **Status:** accepted
- **Date:** 2026-11-27
- **Decision:** The query REST API has no authentication, no resource policy, no authorizer, no WAF and no IP allowlist, and context `apiProtection` defaults to `none`.
- **Decided by:** owner

## Context

The query API is a REST API on API Gateway, reachable over TLS 1.2 or 1.3. Backstage, the company developer portal, is the intended route to it through its backend plugin. Nothing checks that a request came through Backstage, so the URL is the only thing a caller needs, and the URL is not a secret: it appears in the Backstage configuration and in logs, and in the traffic of any caller that sends requests directly.

Anyone who learns the URL can do 3 things:

- Ask questions and read the answers and citations from the whole indexed corpus, which is GitLab and Confluence text.
- Post feedback.
- Continue a conversation, if they hold its session id. In mode `none` the API cannot tell users apart, so per-user session privacy is impossible.

This is a confidentiality risk, not only a cost risk. In effect, the corpus is public to anyone who finds the URL. The cost controls limit how much anyone can ask in a day, but they do not limit what 1 answer reveals.

## Decision

We put no resource policy, no authorizer and no IP allowlist on the API, and the default protection mode is `none`. In that mode the Lambda checks no secret. The owner accepts the risk above, and the default `none` stands. A second mode, `secret-header`, exists but is not the default.

Cost and abuse controls:

- The query Lambda has a reserved concurrency of 20, which sets aside 20 Lambda slots for it.
- The API stage throttle, which is the request rate limit of the stage, is 3 requests per second with a burst of 10.
- A daily question cap and the budgets apply.
- The Backstage backend plugin limits `/query` only: 1 question in flight per user, 10 a minute with a burst of 5 per user, and 18 in flight in total. Over a limit, the plugin answers 429 with `Retry-After: 5`.

A caller who skips Backstage skips its limits. Only the stage throttle, the reserved concurrency, the daily cap and the Spend stop remain. AWS applies stage throttles on a best-effort basis: in dev, 40 parallel requests passed a burst of 10.

The API has no WAF, which is AWS's web application firewall. A rate-based rule counts requests, not Lambda slots, and reacts late.

We also set an audit policy with 2 rules:

- **Answered requests fail closed.** The audit record is written before the answer returns. If the write fails, the caller gets an error and no answer. This covers every request that reaches the pipeline, also one that ends in a typed error such as the cost cap.
- **Rejected requests log best effort.** A request the edge rejects, for example one with a malformed body, gets an audit record with outcome `rejected`. If that write fails, the original rejection still returns.

Both kinds of record carry the source IP, the timestamp and the outcome. The record keeps only a SHA-256 hash of a session id, so an audit reader cannot continue a conversation.

We considered 3 other options:

- A shared secret header. It exists as mode `secret-header` and is not the default.
- A private API endpoint through an `execute-api` VPC endpoint. We did not choose it because it needs a VPC and a route from Backstage.
- Per-user authentication (SSO). It is out of scope. A future mode needs its own ADR.

## Consequences

Anyone who has the URL can read the corpus and post feedback, and anyone who holds a session id can continue that conversation. For a caller who skips Backstage, the only limits are the stage throttle, the reserved concurrency, the daily cap and the Spend stop, and the stage throttle is best effort.

An answer fails when its audit write fails. Adding a control later does not change the answer code path.

We revisit this decision if the owner stops accepting that anyone with the URL can read the corpus, or if SSO is decided.

### Where it lives

| What | Where |
| --- | --- |
| API type and TLS | `REGIONAL` endpoint, TLS 1.2 or 1.3 |
| Feedback route | `POST /feedback` |
| Protection mode `apiProtection`, default `none` | `infra/api-protection.ts` |
| Second mode `secret-header` | [ADR-0020](0020-api-protection-modes-none-and-secret-header.md) |
| Stage throttle (3 requests per second, burst 10) | `infra/constructs/query-api-construct.ts` |
| Audit policy | `AUDIT_FAILURE_POLICY` in `src/modules/serving/handler.ts` |
| SSO | future work, waiting on an owner decision |
| Test that pins no resource policy, exactly the modes `none` and `secret-header`, and no `GET` method | `tests/architecture/query-api.architecture.test.ts` |
| Test that pins no `allowedCidrs` or `aws:SourceIp` text in `infra/`, `src/`, `scripts/` or `deployment/` | `tests/removed-features.test.ts` |
| Test that pins the stage numbers | `tests/silent-limits.test.ts` |
