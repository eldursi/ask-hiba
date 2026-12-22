# frontend/ - Backstage plugins rules

Own pnpm workspace (`pnpm-workspace.yaml`) with the 2 Backstage plugins. Follow root `AGENTS.md`. For package overview and commands, read `README.md`; for chat design and copy, read `../docs/system/chat-widget.md` and `../docs/system/chat-messages.md`; for host installation, read `packages/backstage-plugin-rag/README.md`.

## Rules

- **Display decisions belong in the view model:** Components only render; wording and tones come from `packages/backstage-plugin-rag/src/chat/answer-view-model.ts` (`toAnswerView`, `toErrorView`).
- **Wire field filtering:** `RagClient` (`packages/backstage-plugin-rag/src/chat/client.ts`) never rejects and keeps only wire fields the chat draws or sends back (`toRagAnswer`).
- **Shared wire contract:** `../contracts/query-response.contract.json` is shared with `../src/`. Change it only together with `../tests/architecture/query-response-contract.architecture.test.ts` (requires an ADR per root `AGENTS.md` rule 9).
- **Typecheck includes tests:** Package `typecheck` checks tests too (`tsconfig.test.json`).
- **Copy constraints:** Name no Jira source and no IP allowlist in UI copy or comments.

## Gotchas

- **Error stub shape:** Test stubs must send `{ error, kind }`, never `{ message, kind }`. `toRagError` reads `kind` only when `body.error` is a string; otherwise it falls back to generic status messages and masks bugs.
- **Portability check:** Always run `pnpm run pack:check` (`scripts/verify-plugin-portability.mjs`) after frontend changes so both plugin tarballs stay self-contained.
- **MUI v4 peer warnings:** `pnpm peers check` reports unmet React 16/17 peers for Material UI v4; Backstage hosts on MUI v4 run on React 18 the same way.
