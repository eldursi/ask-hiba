# ADR-0020: API authentication is deferred

- **Status:** accepted
- **Date:** 2026-12-23
- **Decision:** The query API accepts unauthenticated requests while a separate ticket decides API authentication.
- **Decided by:** Hiba Eldursi

## Context

Backstage provides the website sign-in. The chat backend uses the host's user credentials and forwards questions and feedback to a public AWS API. The website sign-in protects the plugin routes; a caller with the AWS API URL can call that API directly.

The API indexes employee-readable GitLab and Confluence content. Anyone with its URL can ask questions, read answers and citations, and post feedback. Anyone holding a conversation session ID can continue that conversation. A caller can also exhaust the organisation's shared daily question limit.

We have not decided the authentication requirements. Implementing a shared credential or user-bound session scheme would select part of the trust model before that decision. The existing shared capacity and cost limits bound load and spend, but do not restrict access to indexed content.

## Decision

The query API accepts unauthenticated requests while a separate ticket decides API authentication. API Gateway applies no authorizer or resource policy, and the query function performs no credential check. The documentation routes, `GET /docs` and `GET /docs/{proxy+}`, also have no authorizer; they exist only when the documentation site is enabled. Conversation follow-ups use session IDs without a user binding.

Backstage retains its host sign-in, the plugin's user-credential check and its standard browser transport. The backend plugin applies a shared in-flight limit per process. It applies no per-user concurrency or rate limit, and sends no user identity to the AWS API. A hash of the signed-in user remains in local request logs for correlation.

The API checks browser origins, content types and request bodies. Those checks do not authenticate a caller. AWS service permissions and ingestion source credentials remain required for their existing purposes.

Every question that passes the entry checks has its audit record written before the response returns. A failed audit write withholds the answer. Rejected questions are audited best effort, so an audit failure does not replace the rejection. Audit records contain a session hash rather than the session ID.

We considered a shared credential and user-bound session signing. We do not choose them because API authentication requires a separate decision about caller identity and trust.

## Consequences

- Anyone with the API URL can read indexed content through answers and citations and post feedback.
- Anyone holding a session ID can continue that conversation.
- A signed-in user can occupy every available backend slot. Each backend process enforces its own shared limit.
- Direct callers bypass the backend limit. Gateway throttling, Lambda reserved concurrency and the daily cap with Spend stop still apply.
- Answered requests depend on successful audit delivery. Rejected feedback is not audited.
- The separate authentication ticket must decide caller identity, API access and session privacy before user access opens.

## Where it lives

| What | Where |
| --- | --- |
| API entry and request validation | `src/implementations/serving/lambda-handler.ts` |
| Public API and capacity controls | `infra/constructs/query-api-construct.ts`; `tests/architecture/query-api.architecture.test.ts` |
| Query settings | `contracts/query-settings.ts`; `tests/architecture/env-contract.architecture.test.ts` |
| Response contract | `contracts/query-response.contract.json`; `tests/architecture/query-response-contract.architecture.test.ts` |
| Backstage sign-in and shared capacity | `frontend/packages/backstage-plugin-ask-hiba-backend/src/plugin.ts`; `frontend/packages/backstage-plugin-ask-hiba-backend/src/router.ts`; `frontend/packages/backstage-plugin-ask-hiba-backend/src/limiter.ts` |
| Audit policy and session hash | `src/modules/serving/query-handler.ts`; `src/modules/serving/session-hash.ts` |
