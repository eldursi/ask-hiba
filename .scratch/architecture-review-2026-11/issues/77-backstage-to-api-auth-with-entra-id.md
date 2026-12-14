# 77 — Authenticate the Backstage backend to the API with Microsoft Entra ID (research; owner gives details)

Status: needs-info
Blocked by: owner details of the Backstage auth setup
Plan row: owner input 2026-11-25 (D-150); ADR-0020 (modes `none` and `secret-header`)
Spec: ../spec.md (Access)

## Owner input (2026-11-25)
The company Backstage signs users in with Azure AD (Microsoft Entra ID): it registers
`@backstage/plugin-auth-backend`, a custom auth module for the Azure provider and
`@backstage/plugin-auth-backend-module-guest-provider`; the sign-in resolver redirects users to Azure to log in.
The owner will give more details.

## Questions to research
1. Machine-to-machine: can the Backstage backend get an Entra ID token (client credentials) for an app
   registration that represents our API, and can the API check it? Options: (a) keep `secret-header`
   (ADR-0020); (b) an API Gateway Lambda authorizer that checks the Entra token; (c) AgentCore Gateway with an
   HTTP passthrough target and a JWT authorizer on the Entra discovery URL (not MCP); its `API_KEY` outbound auth
   can inject our secret header (checked 2026-11-25); (d) IAM SigV4, only if the Backstage host has AWS
   credentials; (e) an API Gateway HTTP API, which checks JWTs natively
   (https://docs.aws.amazon.com/apigateway/latest/developerguide/http-api-jwt-authorizer.html); list what a
   move from the REST API would lose (for example the `THROTTLED` body, D-143) `[VERIFY]`. Compare effort,
   secrets to rotate, cost and EU. Long term, see ticket 76 (1 Gateway for Backstage and agents, D-151).
2. Per-user: is a per-user token needed, or does the authenticated Backstage backend plus the hashed `x-rag-user`
   header suffice (D-93, D-122)?
3. The guest provider: Backstage says it "should only ever be enabled for `development`" and is disabled outside
   development unless `dangerouslyAllowOutsideDevelopment` is set
   (https://backstage.io/docs/auth/guest/provider, read 2026-11-25). Check the production config.
4. Which "custom auth module Azure provider" is used: the Microsoft provider
   (https://backstage.io/docs/auth/microsoft/provider) or a custom module `[VERIFY with the owner]`.

## Done when
- [ ] Research note with sources and a recommendation; the owner decides; an ADR-0020 amendment if the mode changes.

## Comments
- 2026-11-25 (research): `docs/research/backstage-entra-m2m-auth-2026-11-25.md` (deleted, in git history). New fact: REST APIs have a native JWT authorizer since 2026-11, so option (b) needs no Lambda. Proposal: a new mode with that authorizer, Entra v2 app-only tokens, claim rules on `azp` and `idtyp`, assignment required in Entra; keep `secret-header` until it runs in dev. Owner details still open: auth module package name, app registrations and an Entra admin, the guest provider flag in production, where the Backstage host runs.
- 2026-11-25 (evening, D-153): shelved by the owner ("Maybe shelve the Enter ID token chain"). Mode `secret-header` stays. Reopen only when the owner asks; the research note is the record.
- 2026-11-25 (late evening, D-154): owner described the company Backstage auth setup (recorded in `docs/research/backstage-host-auth-2026-11-25.md` (deleted, in git history)): custom module `authModuleAzureProvider` in the host's `plugins/auth.ts` (Microsoft Entra ID), guest provider module registered unconditionally, allow-all permission policy, `auth.environment: development` in the production config. To-do, not now (owner): the package details and the auth work. Check first: whether the guest provider is reachable in production (see that page).
