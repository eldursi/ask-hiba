# frontend/ - Backstage plugins rules

Own pnpm workspace (`pnpm-workspace.yaml`) holding the 2 Backstage plugins. Package overview and commands → `README.md`. Chat design and copy → `../docs/system/chat-widget.md`, `../docs/system/chat-messages.md`. Host install → `packages/backstage-plugin-ask-hiba/README.md`.

## Rules

- **View-model boundary:** Keep components render-only; put every wording and severity decision in `packages/backstage-plugin-ask-hiba/src/chat/answer-view-model.ts` (`toAnswerView`, `toErrorView`).
- **Wire field filtering:** Keep `AskHibaClient` (`packages/backstage-plugin-ask-hiba/src/chat/client.ts`) non-rejecting and filter responses in `toAskHibaAnswer` to only the fields the chat renders or sends back.
- **Shared wire contract:** Update `../contracts/query-response.contract.json` only together with `../tests/architecture/query-response-contract.architecture.test.ts` (requires an ADR per root rule 9).
- **Test typechecking:** Package `typecheck` checks tests via `tsconfig.test.json`.
- **Theme styling:** Style components with `makeStyles` and the Material UI v4 theme in `src/components/`; do not add CSS files, CSS custom properties or hard-coded colours. `Notice` (`noticeColors`) draws the warning and error boxes, and `test/Notice.test.tsx` checks their contrast; `citationNumberColors` (`CitationList`) does the same for the source numbers in `test/CitationList.test.tsx`.
- **Verbatim imports:** The chat plugin sets `verbatimModuleSyntax` in its own `tsconfig.json`, so write `import type` for type-only imports there. The backend plugin builds to CommonJS, which that option rejects, so `tsconfig.base.json` leaves it off.
- **Backstage versions:** `pnpm-workspace.yaml` pins every `@backstage/*` package to its Backstage 1.51.0 release version; keep a new `@backstage/*` dependency in that list.
- **Copy scope:** Keep UI copy and comments scoped to GitLab, Confluence and the Backstage host sign-in and public API access (omit Jira and IP allowlists).

## Gotchas

- **Error stub shape:** Send `{ error, kind }` in test stubs, never `{ message, kind }`; `toAskHibaError` reads `kind` only when `body.error` is a string, otherwise falling back to generic status messages and masking failures.
- **Tarball portability:** Run `pnpm run pack:check` (`scripts/verify-plugin-portability.mjs`) after changes to confirm both plugin tarballs install standalone.
- **MUI v4 peers:** `pnpm peers check` warns on React 16/17 peers for Material UI v4; Backstage hosts run it on React 18 the same way.
