# Ask the docs for Backstage

> **Start page for the company account: `DEPLOYER.md` (repo root).** This page is for the Backstage install of both plugins. `DEPLOYER.md` section 4 says when to use it.

This guide is for the person who installs "Ask the docs" in the company Backstage app. "Ask the docs" lets people ask a question and get an answer with sources from the company documents.

The guide covers 2 private packages. Neither package is on a package registry. There are 2 ways to install them:

- **From 2 tarballs** (sections 1 and 2). A tarball is a single `.tgz` file that holds the package.
- **By copying the source into the Backstage repository** (section 2b). Backstage keeps plugins in the host repository by convention.

| Package | Role | What it does |
|---|---|---|
| `@internal/plugin-rag` | frontend plugin | A floating "Ask the docs" widget on every page. |
| `@internal/plugin-rag-backend` | backend plugin | Receives the question at `/api/rag`, checks the Backstage sign-in, and calls the RAG API. RAG means retrieval-augmented generation: the system finds the right passages first, then writes the answer from them. |

The browser never calls the RAG API itself. Instead, the backend plugin forwards the question and adds a hashed user id (a scrambled id that hides the real name) in the `x-rag-user` header. On `/query` it also forwards the `x-rag-session-id` header, which keeps a follow-up question in the same conversation. The plugin never logs that header, and it never forwards `Origin`, `Cookie` or `Authorization`.

Backstage is the intended route to the API, but the API does not enforce it as a barrier (ADR-0019).

> **Compatibility.** The values below come from `package.json` of this package.
>
> - Backstage packages: `@backstage/core-plugin-api` `^1.12.6` (frontend) and `@backstage/backend-plugin-api` `^1.9.1` (backend).
> - Legacy frontend system only. The plugin has no `createFrontendPlugin` entry, so a host on the new frontend system cannot use the install steps below.
> - React: 18 (the peer range is `^18.0.0`; the code uses `useId`, which React 17 lacks). The tests run on React 18.3.

## 1. Build the 2 tarballs

Run these steps in the RAG repository, in the `frontend/` folder.

1. `pnpm install --frozen-lockfile`
2. `pnpm run typecheck && pnpm run test && pnpm run pack:check`
3. `cd packages/backstage-plugin-rag && pnpm pack`
4. `cd ../backstage-plugin-rag-backend && pnpm pack`

Step 2 runs the type check and the tests for both packages. Then `pack:check` packs both and proves that they work outside this repository. Steps 3 and 4 write `internal-plugin-rag-0.1.0.tgz` and `internal-plugin-rag-backend-0.1.0.tgz`. Each tarball holds everything it needs. The Backstage repository (the host) needs no other repository.

## 2. Add the packages to the Backstage repository

1. Copy both `.tgz` files into the Backstage repository, for example into a `vendor/` folder.
2. `yarn --cwd packages/app add ../../vendor/internal-plugin-rag-0.1.0.tgz`
3. `yarn --cwd packages/backend add ../../vendor/internal-plugin-rag-backend-0.1.0.tgz`

Yarn writes the `file:` dependency into each `package.json` for you. Do not type a version range for these packages: they are private, so an install from a registry fails with a 404 error.

## 2b. Or copy the source into the Backstage repository

Use this way when the company wants the plugin source in its Backstage repository. In that case, skip sections 1 and 2. Sections 3 to 5 then apply unchanged.

1. Create 2 folders under `plugins/` in the Backstage repository. Copy into each one the `src/` folder and
   the `package.json` of 1 package from `frontend/packages/` in this repository:

   | From `frontend/packages/` | To the Backstage repository | Package name |
   |---|---|---|
   | `backstage-plugin-rag` | `plugins/rag` | `@internal/plugin-rag` (unchanged) |
   | `backstage-plugin-rag-backend` | `plugins/rag-backend` | `@internal/plugin-rag-backend` (unchanged) |

   Also copy `config.d.ts` of the backend plugin and `app-config.rag.example.yaml` of the frontend plugin.
   Do not copy `dist/` or `node_modules/`.
   The `test/` folders use Vitest. Copy them only if the host runs Vitest.
2. Match the Backstage versions. The plugins declare the Backstage 1.51.0 release versions as the lowest allowed
   version: `@backstage/core-plugin-api` `^1.12.6` and
   `@backstage/backend-plugin-api` `^1.9.1`. A host on 1.51.0 or later reuses its own copy. Do not raise them past the host.
3. Fix the package files. Replace each package's `scripts` with the scripts of the host's other plugins (usually `backstage-cli package
   build`, `lint` and `test`). Point `main`, `types` and each `exports` entry at the `src/` files, as the host's
   other plugins do [VERIFY in the host]. The frontend plugin imports its stylesheet `src/chat/styles.css` by a
   relative path, so the host's bundler must load CSS imports, as Backstage's does.
4. Fix the relative imports if the host's bundler needs it. The frontend plugin imports its own files
   with a `.js` suffix, for example `from './plugin.js'`, because this repository compiles it as Node ES
   modules. The backend plugin has no suffix. If the host's build fails with `Can't resolve './plugin.js'`,
   remove the `.js` suffix from each relative import in the frontend plugin, for example `from './plugin'`.
   Do not change package imports.
5. Add the plugins to the host apps: `"@internal/plugin-rag": "workspace:^"` in `packages/app/package.json`,
   and `"@internal/plugin-rag-backend": "workspace:^"` in `packages/backend/package.json`. Run `yarn install`.
6. Run the host's checks, for example `yarn tsc` and `yarn test`. Worked when: both pass. Then continue with section 3.

The copy is a snapshot. A later change in this repository must be copied again by hand, with steps 3 and 4.

## 3. Edit the host files

### `packages/app/src/App.tsx`

Add the import:

```tsx
import { RagChatWidget } from '@internal/plugin-rag';
```

Mount the widget in `app.createRoot(...)`, right after `<SignalsDisplay />`:

```tsx
<SignalsDisplay />
<RagChatWidget />
```

### `packages/backend/src/index.ts`

```ts
backend.add(import('@internal/plugin-rag-backend'));
```

### `app-config.yaml`

```yaml
rag:
  # The QueryApiEndpoint output of RagRetrievalStack, with the /prod stage.
  apiBaseUrl: https://<api-id>.execute-api.eu-west-1.amazonaws.com/prod
  # Optional. Milliseconds to wait for the RAG API. Default 35000 (`DEFAULT_TIMEOUT_MS` in src/router.ts).
  # A value below 1 stops the backend at start.
  # timeoutMs: 35000
  # Only when the API runs in secret-header mode (see below). A Backstage secret.
  # sharedSecret: ${RAG_SHARED_SECRET}
```

The backend reads `rag.apiBaseUrl`. The browser never sees it.

### The API's secret-header mode (optional)

We can deploy the RAG API with `apiProtection: secret-header` (ADR-0020). In this mode the API refuses a request that lacks the header `x-rag-shared-secret`, and it answers 403 `request/forbidden`. Do these 2 steps:

1. In AWS, set the secret. `RagRetrievalStack` creates it, and its logical ID contains `ProxySecret`.
   You can keep the random value that CDK generated. Or you can set your own value through a file.
   Never pass the value as a command argument: `aws secretsmanager put-secret-value --secret-id <secret ARN> --secret-string file://<file>`.
   `docs/RUNBOOK.md` ("API protection secret") has the command that reads the secret ARN.
   Do not print the generated value on screen. Give Backstage the same secret through its
   environment. Let your deployment system read it from Secrets Manager and set `RAG_SHARED_SECRET`.
   For example, use a CI job that pipes `aws secretsmanager get-secret-value --secret-id <secret ARN> --query SecretString --output text`
   straight into the Backstage secret store, never into a terminal or a log.
   The file must hold only the value, with no newline at the end. Delete the file afterwards.
2. In Backstage, give the backend the same value as `rag.sharedSecret`. Read it from the environment
   (`sharedSecret: ${RAG_SHARED_SECRET}`). `config.d.ts` marks it `visibility: secret`. The plugin then
   sends the header on every call. Never commit the value.

The query Lambda (the AWS function that answers questions) reads the secret once each time it starts from cold. So a running (warm) Lambda keeps the old value after you change the secret. Expect 403 errors until both sides hold the same value.

AWS states no exact maximum life for a warm Lambda, but Lambda ends each one "every few hours", even under constant use (AWS docs: Understanding the Lambda execution environment lifecycle, https://docs.aws.amazon.com/lambda/latest/dg/lambda-runtime-environment.html, read 2026-12-03). So plan a change of the secret as a short outage of the chat.

With mode `none`, the API needs no shared secret from Backstage, so Backstage stores no RAG secret. (The source tokens for GitLab and Confluence live in Secrets Manager on the AWS side.) Keep `backend.auth.dangerouslyDisableDefaultAuthPolicy` at `false`. The file `app-config.rag.example.yaml` in the frontend tarball shows the same keys.

## 4. Quick check

Do this test in the real Backstage, after you sign in.

1. Open any page. Select the "Ask the docs" button at the bottom right.
2. Ask: `How do I roll back a deployment?`
3. Expect an answer with at least 1 numbered citation (a link to a source), and an index line "Docs last refreshed ...".

4. Ask a follow-up in the same panel: `And who approves it?` Expect a second answer below the first, and a
   "New conversation" icon button in the panel header, next to the close button.

The question comes from `sample-corpus/runbooks/deployment-and-rollback.md`. A source can be connected but not hold that page. In that case you get a refusal, "Couldn't find an answer", instead. That result still proves the route works, because sign-in, the backend plugin and the API all answered.

With no source connected, the API answers from the sample corpus once it is indexed. See "What a no-source deploy gives you" in `docs/deploy-dev-from-a-laptop.md`.

## 5. Troubleshooting

| What you see | Cause | Fix |
|---|---|---|
| 401 or 403, "Access refused" | No Backstage user sign-in, or a service-only credential. | Sign in as a user. Check the backend auth setup. |
| 502, "Backstage could not reach Ask the docs" | The backend cannot reach the API, or the API sent a body that is not JSON. | Check `rag.apiBaseUrl` (including `/prod`) and the network path from the backend. |
| 504, "Ask the docs did not answer in time" | No answer within `rag.timeoutMs`. | Try again. Raise `rag.timeoutMs` only if it repeats. |
| 429, "Daily limit reached" | The Daily question cap is reached. | Wait for the next UTC day, or ask the Owner. |
| 429, "Paused: spending limit" | The Owner, or the Budget watcher at 100 % of the monthly budget, set the Spend stop. It stays on until the Owner clears it. | Ask the Owner. |
| 429 with `Retry-After: 5`, title "Ask the docs is busy", then "You already have a question in progress", "You asked many questions in a short time" or "Ask the docs is busy. Try again in a few seconds." (kind `request/rate-limited`) | The backend plugin limits `/query`: 1 question in flight per user, 10 per minute per user (burst 5), 18 in flight in total. The counts live in memory in each backend process, so with R replicas a user can have R questions in flight. | Wait 5 seconds and ask again. `/feedback` is not limited. |
| 503 with `Retry-After: 5`, title "Ask the docs is busy" (kind `request/rate-limited`) | The API Gateway answered twice with its own 500 for a throttled query Lambda (all 20 instances busy). The backend plugin retried once after 1 to 2 s. | Wait 5 seconds and ask again. If it repeats, tell the Owner: the `QueryApiQueryFnThrottlesAlarm` shows it. |
| 403, "Access refused", API kind `request/forbidden` | The API runs in secret-header mode and the backend sent no secret or a different one. | Set `rag.sharedSecret` to the current `ProxySecret` value. |
