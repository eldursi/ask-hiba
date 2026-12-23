# ADR-0028: AWS names and endpoint discovery use ask-hiba

- **Status:** accepted
- **Date:** 2026-12-23
- **Decision:** AWS resource names, metric namespaces, HTTP session headers and Backstage configuration identify HIBA consistently, and Parameter Store publishes its endpoints.
- **Decided by:** Hiba Eldursi

## Context

HIBA shares a development AWS account with another project. Each stack needs a service prefix so a deploy cannot update a neighbour's stack. People also need to match API settings, metrics and logs to the service without translating several names.

Branch copies need distinct names within AWS length limits. Application inference profiles permit 64 characters, including the stack name, branch suffix, role and source hash. A long service prefix leaves less space for the role.

Endpoint addresses contain generated API identifiers. Repeating those addresses in deployment instructions makes configuration depend on copying stack outputs by hand.

## Decision

We use the service name in fixed AWS names and paths, a service prefix in stack names, and a service namespace for metrics. The session header and Backstage configuration use the same identity. The stack namespace test retains its rule that every stack has the service prefix. Architecture tests keep their asserted rules and use the corresponding names.

The Backstage plugin IDs, routes (`/api/ask-hiba/query` and `/api/ask-hiba/feedback`), package names and folders also use `ask-hiba`. The Backstage host must change its dependency names, imports and any references to the old `rag` route in the same release. Log terms (`ASK_HIBA_INGEST_*`), script environment variables (`ASK_HIBA_BASE_URL`), email subjects (`ask-hiba sync: ...`), CloudWatch query names, alarm descriptions and Backstage backend log messages use the same name. Every name is `ask-hiba` except the TypeScript identifiers (for example `RagClient`) and the deployment-name context, which stay stable. Branch suffixes are at most 16 characters so the non-answer inference profile fits 64 characters and the input-output guardrail fits 50 characters. Long branch names receive a truncated suffix with a hash.

Standard String parameters publish the query API URL and, when enabled, the documentation URL. Stack outputs remain available. The Backstage owner reads the query URL parameter and supplies its value to the host configuration; the plugin does not resolve parameter names.

We considered keeping different names for AWS and the host configuration. We do not choose that because each operational instruction then needs both names.

## Consequences

- Renaming stacks creates new deployment units. A cutover requires an explicit resource-retention decision and service downtime.
- Metric history remains in its original namespace.
- Plugin and API changes must deploy together because the session header and configuration key change.
- Standard parameter storage and default-throughput access have no additional Parameter Store charge. Higher throughput has separate charges.
- We revisit naming if a shared account introduces another naming requirement.

## Where it lives

| What | Where |
| --- | --- |
| Stack names | `AskHibaIngestionStack`, `AskHibaRetrievalStack` |
| Physical names and branch suffixes | `infra/deployment-name.ts`; `tests/deployment-name.test.ts`; `tests/stack-namespace.test.ts` |
| Metrics | `AskHiba/Ingestion`, `AskHiba/Ingestion/Sync`, `AskHiba/CostControl`, `AskHiba/Query` |
| Session header | `contracts/http-headers.ts`; `x-ask-hiba-session-id`; `tests/backstage-plugin-wire-contract.test.ts` |
| Backstage settings | `askHiba.apiBaseUrl`, `askHiba.timeoutMs` |
| Endpoint parameters | `/ask-hiba/query-api-url`, `/ask-hiba/docs-url` |
