# Frontend

This folder is its own pnpm workspace (a set of packages that share 1 install). It holds the 2 Backstage plugins in `packages/`.
`pnpm-workspace.yaml` lists `packages/*`, and `pnpm-lock.yaml` is the 1 lock file for both.
The rules and entry points for developers are in `frontend/AGENTS.md`. How the chat is built and why it has 2 plugins is in
`docs/system/chat-widget.md`.

- `packages/backstage-plugin-ask-hiba` (`@internal/plugin-ask-hiba`) - the Backstage frontend plugin (Material UI v4): the floating widget `AskHibaChatWidget`.
  The components are in `src/components/`, one file each, styled with `makeStyles` from the host theme. `AskHibaChatWidget` owns the conversation and draws `Thread` and `Composer`.
  The code that draws nothing is in `src/chat/`: the API client (`client.ts`), the wire types (`types.ts`), the answer view-model
  (`answer-view-model.ts`), the React hooks (`hooks.ts`) and the conversation model (`conversation.ts`).
  The view-model turns an API answer into the text the chat shows.
- `packages/backstage-plugin-ask-hiba-backend` (`@internal/plugin-ask-hiba-backend`) - the Backstage backend plugin. It checks the Backstage sign-in and forwards `/query` and `/feedback` to the API. The install guide for both plugins is `packages/backstage-plugin-ask-hiba/README.md`.

The chat runs only inside Backstage. There is no separate chat page.

## Prerequisites

- Node 24 (the version in `.nvmrc` at the repo root).
- pnpm at the version in the `packageManager` field of `package.json`. CI installs it with Corepack and the pinned hash. On your computer, `scripts/toolchain-check.sh` prints the install command.
- Run `pnpm install --frozen-lockfile` in `frontend/` before the first check.

To check your work, run `pnpm run format:check && pnpm run lint && pnpm run typecheck && pnpm run test && pnpm run pack:check` (use `pnpm run format` to format).
`pack:check` packs both plugin tarballs and fails if one imports a file or package that it does not ship or declare.
`pnpm run build` writes each plugin's `dist/`.
