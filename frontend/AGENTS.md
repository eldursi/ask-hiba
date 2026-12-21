# frontend/ - the HIBA chat UI

Own pnpm workspace (`pnpm-workspace.yaml` here) with the 2 Backstage plugins. Rules: see the root AGENTS.md.
The packages and the commands: `README.md`. Why there are 2 plugins, what the backend plugin does, and the
layout, states and keyboard behaviour of the chat: `../docs/system/chat-widget.md`. The wording of every chat
message: `../docs/system/chat-messages.md`. Install guide for both Backstage plugins:
`packages/backstage-plugin-rag/README.md`.

## Entry points
The chat code is in `packages/backstage-plugin-rag/src/chat/`.
- `src/chat/client.ts` `RagClient` - calls `/query` and `/feedback`; it never rejects.
- `src/chat/answer-view-model.ts` `toAnswerView`, `toErrorView` - every display decision.
  A new display field goes here, not in a component.
- `src/chat/hooks.ts` `useRagQuery` - timeout, cancel and loading state.
  `useRagConversation` builds the thread on it: turns, the session id sent as `x-rag-session-id`, and
  "New conversation" (the model is `conversation.ts`).
- `packages/backstage-plugin-rag/src/hooks/useRagClient.ts` - the base URL is `discoveryApi.getBaseUrl('rag')`.
- `packages/backstage-plugin-rag-backend/src/router.ts` - sign-in check, per-user limits, and every
  header the plugin sends the API.

## Shared contracts
- `../contracts/query-response.contract.json` - the wire contract with `../src/`. Change it only
  together with the backend architecture test that pins it; that test changes only with an ADR (root `AGENTS.md` rule 9).

## Tests that pin the rules
- `packages/backstage-plugin-rag/test/chat/contract.test.ts` - the client half of the contract.
- `../tests/architecture/query-response-contract.architecture.test.ts` - the backend half.
- `../tests/wire-contract-frontend.test.ts` - the field names the client reads.
- `packages/backstage-plugin-rag/test/chat/RagChat.test.tsx` - chat behaviour.
- `packages/backstage-plugin-rag/test/chat/useRagQuery.test.tsx` and `useRagConversation.test.tsx` - the hooks.
- `packages/backstage-plugin-rag-backend/test/router.test.ts` - pass-through, error copy, `x-rag-user` hash, shared secret, per-user limits and abort on client close.
- `scripts/verify-plugin-portability.mjs` (`pnpm run pack:check`) - both plugin tarballs install alone.

## Rules
- Components only draw: wording and tones come from `answer-view-model.ts`.
- The client keeps only the wire fields the chat draws or sends back (`toRagAnswer` in `client.ts`).
- `typecheck` in each package also checks its tests (`tsconfig.test.json`).
- Copy and comments name no Jira source and no IP allowlist.

## Gotchas
- A test stub must send the backend's error body `{ error, kind }`, not `{ message, kind }`. `toRagError` in
  `src/chat/client.ts` reads `kind` only when `body.error` is a string. Otherwise it falls back to `unknown_error`
  ("Something went wrong"), or to `request/rate-limited` ("HIBA is busy") for a 429, 502, 503 or 504, or to
  "Access refused" for a 401 or 403. A stub that sends `message` makes a correct client look broken.
- The backend plugin limits are constants at the top of `router.ts`; the plugin README lists them for the Owner and Backstage owner.
- `pnpm peers check` lists unmet React peers of Material UI v4 (it asks for React 16 or 17). Backstage hosts on
  Material UI v4 run it on React 18 the same way.
