# 76 — An MCP server for "ask the docs" (our own MCP; later, not MVP)

Status: needs-info
Blocked by: none. Open: the company policy check `[VERIFY]` and the identity-provider choice. AgentCore Gateway is chosen (D-162); first clients are Cursor and Kiro (D-154). Company concern is MCP servers written by others; our own is allowed (owner, D-152)
Plan row: owner idea 2026-11-25 (D-150); "The case for AgentCore Gateway" in `docs/research/why-not-x-and-aws-samples-2026-11-25.md` (deleted, in git history)
Spec: ../spec.md (Access)

## What to build
MCP (Model Context Protocol) lets an agent, for example a coding agent, discover and call a tool. AgentCore
Gateway can expose `POST /query` as 1 MCP tool through an API Gateway stage target, so every call still runs
the grounding check, PII masking, daily cap and audit record
(https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/gateway-target-api-gateway.html, read 2026-11-25).
The Gateway's own Knowledge Base tool needs a Managed KB, which is closed (D-149), so it does not fit.

## Research to refresh before any build (facts change fast)
- Inbound auth with the company's Microsoft Entra ID: Gateway takes a JWT authorizer with a discovery URL
  (https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/gateway-inbound-auth.html); confirm Entra ID
  v2 tokens work and which claim names the user `[VERIFY]`.
- Which MCP clients the company would allow, and how they sign in to Entra ID (Entra does not offer dynamic
  client registration `[VERIFY]`).
- Passing our `x-rag-shared-secret` header and the user into `x-rag-user` (interceptor Lambda?) `[VERIFY]`.
- Per-user rate limits on `$.context.jwt.sub` (approximate, fail open; release notes, 2026-08).

## Done when
- [x] The owner names the first clients (Cursor and Kiro, D-154) and AgentCore Gateway is chosen (D-162).
- [ ] The company's policy owner confirms that the Gateway counts as our own MCP `[VERIFY]` (D-152).
- [ ] The identity provider for the MCP clients is chosen (Entra ID, Cognito or IAM; part of ticket 77).
- [ ] A dev pilot: 1 Gateway, 1 API Gateway stage target, 20 golden-set questions through MCP match the REST answers.

## Comments
- 2026-11-27 (owner): the work moves to `.scratch/mcp-gateway/` (`spec.md` and tickets 01-03). Decisions: a
  test AgentCore Gateway, opt-in inside `RagRetrievalStack`, an API Gateway stage target in the same account, no sign-in
  for now (dev only), Cursor and Kiro first; the company gateway replaces ours later. The research note of 2026-11-27 is deleted; D-162 holds the outcome.
- 2026-11-25 (D-152): owner: "If it's a custom MCP that I write, it should be fine." Unblocked. Own-server code with `modelcontextprotocol/typescript-sdk` (v2.4.0, 2026-10-23) was the other option; AgentCore Gateway was chosen later (D-162).
- 2026-11-25 (D-151): owner asked whether Backstage should call the Gateway too, long term. Answer: yes, once MCP is allowed, 1 Gateway can front both (Backstage through an HTTP passthrough target, agents through MCP), with 1 Entra ID token check. API Gateway must then accept only the Gateway (IAM), or there are 2 doors. Not before MCP is allowed.
- 2026-11-25 (late evening, D-154): owner: not MVP ("the MCP isn't MVP right now"); first clients Cursor and Kiro; AgentCore Gateway or our own code with the MCP TypeScript SDK: undecided. The identity provider for MCP clients is part of the shelved Entra work (ticket 77), a to-do. Plan and diagrams: the handoff of 2026-11-25 18:14, sections 3.3, 7 and 8 (Phase B).
- 2026-11-25 (night, D-155): the plan for when this ticket starts (moved here from the session handoff of 2026-11-25
  18:14, so it lives in the repo). Facts with links: `docs/research/why-not-x-and-aws-samples-2026-11-25.md` (deleted, in git history)
  (Gateway case), D-153 (the deleted well-architected proposal; SEC02-BP02, SEC09-BP03),
  `docs/research/backstage-entra-m2m-auth-2026-11-25.md` (deleted, in git history) (Entra token claims).
  - B0, owner gate (1 batch): the first client (Cursor or Kiro, D-154); the identity provider (Entra ID, which needs
    2 app registrations and an Entra admin; Cognito; or IAM); "one way in": production API mode `secret-header`, with
    the Gateway sending the secret (and dev too?); the company policy owner confirms the Gateway counts as our own
    MCP (D-152). The option is decided: AgentCore Gateway (D-162).
  - B1, research refresh (subagent, medium effort): API Gateway stage target versus HTTP passthrough for 1 tool
    `ask_the_docs`; the outbound `API_KEY` header for `x-rag-shared-secret`; putting the token's `sub` into
    `x-rag-user` (interceptor Lambda?); MCP client sign-in with the chosen identity provider (OAuth 2.1 with PKCE; Entra
    has no dynamic client registration `[VERIFY]`); `CfnGateway` and `CfnGatewayTarget` in aws-cdk-lib 2.277 or later
    `[VERIFY]`; per-user rate limits; how the tool result carries citations.
  - B2, ADR for the new front door: 2 ways in, limits, identity, audit; amend ADR-0020 if the API mode changes.
  - B3, build (opt-in context such as `mcpGateway=on`, test-first): the Gateway with an inbound JWT or IAM
    authorizer, a target for `POST /query`, the outbound secret header, a rate limit; synth tests; a architecture test
    that allows the Gateway only with API mode `secret-header`.
  - B4, dev pilot (owner yes): deploy, connect the first client, ask 20 golden-set questions through MCP and compare
    them with REST (the "Done when" above).

```mermaid
sequenceDiagram
    autonumber
    participant A as Coding agent (Cursor or Kiro)
    participant I as Identity provider
    participant G as AgentCore Gateway
    participant Q as API Gateway /query
    participant L as Query Lambda
    A->>I: sign in (OAuth)
    I-->>A: access token
    A->>G: tools/call ask_the_docs(question) + token
    G->>G: check token, per-user limit
    G->>Q: POST /query + x-rag-shared-secret + x-rag-user
    Q->>L: request
    L-->>G: answer, citations, refused flag
    G-->>A: tool result: answer + source links
```
