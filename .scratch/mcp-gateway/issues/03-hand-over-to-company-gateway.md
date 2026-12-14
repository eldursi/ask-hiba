# 03 — Hand over to the company gateway, ADR, remove ours

Status: needs-info (waits for the company AgentCore Gateway in the deploy account)
Blocked by: 02
Spec: ../spec.md

## What to do
1. Give the platform team the target settings: type API Gateway, the API id, stage `prod`, tool filter
   `/query` `POST`, tool override name `ask_the_docs` and its description, outbound auth per API mode (none in
   mode `none`; an API key credential provider sending `x-rag-shared-secret` in mode `secret-header`).
   AgentCore calls `GetExport` with the creating caller's credentials: the identity that creates the target
   needs `apigateway:GET` on the API export. In dev the CDK deploy role has `AdministratorAccess` (checked
   2026-11-27); confirm it in the company account.
2. The platform team adds the target. Repeat the ticket 02 calls against their gateway.
3. Write the ADR for the second way in (AgentCore Gateway beside Backstage), and add the gateway to
   `docs/system/architecture.md`.
4. Remove ours: a dev deploy without `mcpGateway=true`. The owner decides whether `McpGatewayConstruct` and
   the flag stay for dev or go; the decision log records it.

## Done when
- [ ] The company gateway lists and answers `ask_the_docs` (ticket 02 calls pass there).
- [ ] The ADR exists; `docs/system/architecture.md` shows the gateway.
- [ ] Our test gateway is gone from dev.
- [ ] Decision-log entry; `zensical build --strict` exits 0.

## Comments
