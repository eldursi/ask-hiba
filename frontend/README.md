# Frontend

This folder is its own pnpm workspace (a set of packages that share 1 install). It holds the 2 Backstage plugins in `packages/`.
`pnpm-workspace.yaml` lists `packages/*`, and `pnpm-lock.yaml` is the 1 lock file for both.
The rules and entry points are in `frontend/AGENTS.md`.

- `packages/backstage-plugin-rag` (`@internal/plugin-rag`) - the Backstage frontend plugin (Material UI v4): the floating widget `RagChatWidget`.
  It renders `<RagChat>` through `ThemedRagChat`, which copies the host theme into the chat.
  The chat code is in `src/chat/`: the API client (`client.ts`), the wire types (`types.ts`), the answer view-model
  (`answer-view-model.ts`), the React hooks (`hooks.ts`) and the `<RagChat>` component with its scoped CSS (`styles.css`).
  The view-model turns an API answer into the text the chat shows.
- `packages/backstage-plugin-rag-backend` (`@internal/plugin-rag-backend`) - the Backstage backend plugin. It checks the Backstage sign-in and forwards `/query` and `/feedback` to the API. With `rag.sharedSecret` set it sends `x-rag-shared-secret` (API mode `secret-header`). On `/query` it also forwards the `x-rag-session-id` header of a follow-up and never logs it. The install guide for both plugins is `packages/backstage-plugin-rag/README.md`.

The chat runs only inside Backstage. There is no separate chat page.

## Prerequisites

- Node 24 (the version in `.nvmrc` at the repo root).
- pnpm at the version in the `packageManager` field of `package.json`. CI installs it with Corepack and the pinned hash. On your computer, `scripts/toolchain-check.sh` prints the install command.
- Run `pnpm install --frozen-lockfile` in `frontend/` before the first check.

To check your work, run `pnpm run lint && pnpm run typecheck && pnpm run test && pnpm run pack:check`.
`pack:check` packs both plugin tarballs and fails if one imports a file or package that it does not ship or declare.
`pnpm run build` writes each plugin's `dist/`.

## A test stub that looks like a bug

The backend's error body is `{ error, kind }`, not `{ message, kind }`. `toRagError` in
`src/chat/client.ts` reads `kind` *only* when `body.error` is a string. Otherwise it falls back to
`unknown_error` → "Something went wrong" (or, for a 429, 502, 503 or 504, to `request/rate-limited`
→ "HIBA is busy"; for a 401 or 403, to "Access refused"). A stub that sends `message` makes a correct client look broken.
