# Languages and dependencies

This page lists the packages we use and the 2 primary implementation languages. It also explains why we chose those languages and
which rule governs a new dependency. For the path a question takes through the code, read the [code tour](code-tour.md).

Before we change a package, we check the lock files. For a new dependency, we follow the owner approval rule.

## 2 languages

| Language | Where | Runtime |
|---|---|---|
| TypeScript | The query Lambda (`src/`), the ingestion Lambdas that import GitLab and Confluence pages into S3 and run the index steps (`ingestion/`, ADR-0025), the CDK stacks (`infra/`), the scripts (`scripts/`), the 2 Backstage plugins with the chat widget (`frontend/`) | Node.js 24 (`engines` in `package.json`; `Runtime.NODEJS_24_X` in `infra/constructs/query-api-construct.ts` and `infra/constructs/ingestion-function.ts`) |
| Python | The docs builder (`requirements-docs.txt`), on Python 3.14. None of our own Lambdas runs Python; the CDK `BucketDeployment` helper Lambda does, on the runtime CDK sets (`python3.13` in the synthesized template) | Python 3.14 (`.python-version`, used by pyenv and the CI image); the docs builder needs 3.11 or newer, and the toolchain check accepts any of those |

### Why these 2 languages

The table gives each reason, and the Proof column names the code that shows it.

| Language | Reason | Proof |
|---|---|---|
| TypeScript | **Typed contracts.** The API reply, the errors and the interfaces are TypeScript types. An error is a value of a closed union (AGENTS.md rule 4), so the compiler finds every place that must handle a new error kind. | `src/core/errors/errors.ts`; `ERROR_PRESENTATION` exhaustively lists every error kind (`src/modules/serving/handler.ts`) |
| TypeScript | **1 env contract.** The infrastructure and the Lambda share 1 language, so both read 1 file. CDK writes the variables and the Lambda reads them. | `contracts/query-settings.ts`; `toQueryLambdaEnv`; `readQuerySettings` |
| TypeScript | **Layering is enforced.** A lint rule blocks AWS SDK imports in `src/core` and `src/modules`. An architecture test blocks the modules from importing implementations (AGENTS.md rule 3). Both checks need the code and the rule in 1 language. | `no-restricted-imports` in `eslint.config.mjs`; `tests/architecture/no-aws-in-core.architecture.test.ts` |
| TypeScript | **CDK is TypeScript first.** Other languages reach CDK through a translation layer (jsii). The CDK tests synthesize the stacks in the same run as the Lambda tests. | `tests/architecture/` |
| TypeScript | **Backstage plugins are TypeScript.** Backstage is a TypeScript and React platform. | `frontend/packages/backstage-plugin-rag*` |
| Python | **The docs builder is Python.** Zensical, which builds this site, is a Python package. | `requirements-docs.txt` |

### The cost of 2 languages

Two languages mean 2 toolchains, and we handle the cost with a script.

| Cost | What handles it |
|---|---|
| 2 toolchains: Node.js with pnpm, and Python | `./scripts/toolchain-check.sh` checks both and prints the fix for each failure. It reads `.nvmrc`, `packageManager` in `package.json`, `.python-version` and `requirements-docs.txt`. |

### The rule for a new dependency

A library or framework earns its place when it removes more code than it adds. We do not ban any framework by name. A new dependency needs the owner's approval.

Where it lives: rule 11 in `AGENTS.md`, and ADR-0014.

## Install roots

This section lists every package the repo declares, why it is here, and which version the lock files resolve.
The facts come from: `package.json`, `pnpm-lock.yaml`, `frontend/package.json`,
`frontend/pnpm-lock.yaml`, `frontend/packages/*/package.json`,
`requirements-docs.txt`, `tsconfig.json`, `vitest.config.ts`,
`eslint.config.mjs`, `cdk.json`, `mkdocs.yml` (the Zensical-compatible configuration), `.gitlab-ci.yml`.

The repo has **2 independent pnpm install roots**, and each has its own manifest, lock file and
`pnpm install --frozen-lockfile` run:

```mermaid
flowchart TD
  P["pnpm: 2 install roots"] --> R["package.json<br/>backend src/ and CDK infra/"]
  P --> F["frontend/package.json<br/>the 2 Backstage plugins"]
  F --> BF["backstage-plugin-rag<br/>frontend plugin"]
  F --> BB["backstage-plugin-rag-backend<br/>backend plugin"]
```

| Manifest | Lockfile | What it builds |
|---|---|---|
| `package.json` | `pnpm-lock.yaml` | Backend (`src/`) + CDK infra (`infra/`) |
| `frontend/package.json` + `frontend/pnpm-workspace.yaml` | `frontend/pnpm-lock.yaml` | Both Backstage plugins (`packages/*`) |

The repo also has **1 Python requirements file**. It is a **pip input, not a pnpm root**, so no `pnpm install` reads it.
It has no lock file, and it pins each package by `==` in the requirements file itself.

| Requirements file | Lockfile | Installed by | What it serves |
|---|---|---|---|
| `requirements-docs.txt` | none (pip) | `pip install -r` | The Zensical docs site (`zensical`) |

---

## Toolchain

The toolchain table shows which tool we use for each concern, which version it resolves to, and where the choice is declared.

| Concern | Choice | Declared in |
|---|---|---|
| Package manager | pnpm, pinned by `packageManager` (`pnpm install --frozen-lockfile` in CI) | `package.json`, `.gitlab-ci.yml`, `pnpm-lock.yaml` |
| Node (CI) | `node:24` image | `.gitlab-ci.yml` |
| Node (frontend floor) | `engines.node >= 24` | `frontend/package.json` |
| Node (Lambda runtime) | `Runtime.NODEJS_24_X` | `infra/constructs/query-api-construct.ts`, `cost-control-construct.ts`, `evaluation-schedule-construct.ts` |
| Node (ingestion Lambda runtime) | `Runtime.NODEJS_24_X` | `infra/constructs/ingestion-function.ts` (`ingestionFunction`) |
| TypeScript | `^6.0.3` → **6.0.3**; `target ES2022`, `module/moduleResolution NodeNext`, `strict`, `noUnusedLocals/Parameters` | `package.json`, `tsconfig.json` |
| Test runner | Vitest `^5.1.2` → **5.1.2**; globs `src/**/*.test.ts`, `contracts/**/*.test.ts`, `ingestion/**/*.test.ts`, `eval/**/*.test.ts`, `tests/**/*.test.ts` | `package.json`, `vitest.config.ts` |
| Linter | ESLint 10 flat config + `typescript-eslint`; one real rule: `no-restricted-imports` banning AWS SDK/CDK inside `src/core/**`, `src/modules/**` and `ingestion/core/**` (AGENTS.md rule 3) | `eslint.config.mjs` |
| IaC | AWS CDK v2 - library `aws-cdk-lib` **2.278.0**, CLI `aws-cdk` **2.1149.0**; app entry `pnpm exec tsx infra/app.ts` | `package.json`, `cdk.json` |
| CDK app runner | `tsx` (no pre-compile step for synth) | `cdk.json` |
| Docs generator | Zensical, classic theme variant, `docs_dir: docs`, mermaid via `pymdownx.superfences` | `mkdocs.yml`, `requirements-docs.txt` |
| CI | GitLab CI: 5 `validate` jobs (`backend` runs `pnpm run check` = `tsc → eslint → lint:mermaid → vitest → cdk synth`), then the manual `deployment:review` and `deployment:production` | `.gitlab-ci.yml`, `package.json`, `docs/ci-pipeline.md` |

---

## Backend and infra: runtime dependencies (`package.json` → `dependencies`)

The runtime dependencies are 14 packages. The 13 AWS SDK packages resolve to 3.1185.0, and `htmlparser2` resolves to 12.0.0.
The Node Lambdas **bundle** these packages instead of using the runtime's built-in SDK. We do this on purpose, so that the
functions run the pinned SDK version and not the runtime's. The setting is `bundling: { externalModules: [] }`.

| Package | Range | Resolved | Why it's here |
|---|---|---|---|
| `@aws-sdk/client-bedrock` | `^3.1185.0` | 3.1185.0 | `GetGuardrail` in the grounding guardrail check (`scripts/grounding-guardrail-check.ts`) |
| `@aws-sdk/client-bedrock-agentcore` | `^3.1185.0` | 3.1185.0 | `Evaluate` for the AgentCore judges of the evaluation scorer (`eval/agentcore-judges.ts`) |
| `@aws-sdk/client-bedrock-agent` | `^3.1185.0` | 3.1185.0 | `GetIngestionJob` and `ListIngestionJobs` for the Knowledge Base ingestion job (`ingestion/aws/inspection.ts`, `ingestion/aws/clients.ts`) |
| `@aws-sdk/client-bedrock-agent-runtime` | `^3.1185.0` | 3.1185.0 | `Rerank` (`src/implementations/bedrock/converse-generation.ts`; the Rerank client in `client.ts`) |
| `@aws-sdk/client-bedrock-runtime` | `^3.1185.0` | 3.1185.0 | `ApplyGuardrail` (grounding), `Converse` (answer, rewrite and Non-answer check) and `InvokeModel` (the query embedding) (`src/implementations/bedrock/{guardrails-grounding,bedrock-non-answer-check,converse-generation}.ts`, `src/implementations/s3vectors/hybrid-retrieval.ts`) |
| `@aws-sdk/client-cloudwatch` | `^3.1185.0` | 3.1185.0 | `PutMetricData` for the freshness metric (`ingestion/aws/freshness-metric.ts`) |
| `@aws-sdk/client-cloudwatch-logs` | `^3.1185.0` | 3.1185.0 | Immutable `/query` audit sink (`src/implementations/cloudwatch/cloudwatch-audit-log.ts`) |
| `@aws-sdk/client-dynamodb` | `^3.1185.0` | 3.1185.0 | Base client for cost guard / freshness check / feedback / conversation turns |
| `@aws-sdk/lib-dynamodb` | `^3.1185.0` | 3.1185.0 | Document client (auto-marshalling) so implementations never touch raw `AttributeValue` (`src/implementations/dynamo/client.ts`) |
| `@aws-sdk/client-s3` | `^3.1185.0` | 3.1185.0 | Corpus objects, state files and conditional writes of the ingestion (`ingestion/aws/corpus-store.ts`, `state-store.ts`, `s3-conditional.ts`) |
| `@aws-sdk/client-secrets-manager` | `^3.1185.0` | 3.1185.0 | `GetSecretValue` for the source tokens (`ingestion/aws/secrets.ts`) |
| `@aws-sdk/client-sfn` | `^3.1185.0` | 3.1185.0 | `DescribeExecution` and `StartExecution` for the index requests (`ingestion/aws/inspection.ts`, `ingestion/handlers/index-consumer.ts`) |
| `@aws-sdk/client-s3vectors` | `^3.1185.0` | 3.1185.0 | `QueryVectors` for hybrid search (`src/implementations/s3vectors/{client,hybrid-retrieval}.ts`); `GetIndex` for the index-mode check of `deploy:review` (`scripts/deploy-production.ts` `indexModeVerdict`). |
| `htmlparser2` | `^12.0.0` | 12.0.0 | HTML parsing for the draft evaluation set (`eval/draft-evaluation-set.ts`) |

## Backend and infra: dev dependencies

| Package | Range | Resolved | Why it's here |
|---|---|---|---|
| `aws-cdk-lib` | `^2.278.0` | 2.278.0 | All infra constructs (see `services.md`) |
| `aws-cdk` | `^2.1149.0` | 2.1149.0 | The `cdk` CLI (`pnpm run synth`, the deploy scripts) |
| `constructs` | `^10.8.1` | 10.8.1 | CDK construct base classes |
| `esbuild` | `^0.28.2` | 0.28.2 | Bundles each Node Lambda (`NodejsFunction`) at synth |
| `typescript` | `^6.0.3` | 6.0.3 | `pnpm run typecheck` (`tsc --noEmit`). Version 6, not 7: `typescript-eslint` does not support 7 yet |
| `tsx` | `^4.23.15` | 4.23.15 | Runs `infra/app.ts` directly as the CDK app |
| `vitest` | `^5.1.2` | 5.1.2 | Unit + architecture tests (`tests/architecture/*.architecture.test.ts`) |
| `@vitest/coverage-v8` | `5.1.2` (exact) | 5.1.2 | Coverage of the ingestion tests (`pnpm run test:coverage:ingestion`) |
| `eslint` | `^10.16.0` | 10.16.0 | Flat-config lint |
| `typescript-eslint` | `^8.74.0` | 8.74.0 | TS parser + plugin for the flat config |
| `jsonata` | `1.8.7` (exact) | 1.8.7 | Evaluates the JSONata states of the sync machines in the ASL simulator (`tests/support/asl-simulator.ts`, `infra/constructs/source-import-construct.test.ts`; owner approval, D-256). Version 1, not 2: version 2 makes `evaluate` async, which needs a rewrite of the simulator |
| `@types/node` | `^24.19.4` | 24.19.4 | Matches the Node 24 Lambda runtime. `types: ["node"]` in `tsconfig.json` (node:net, node:fs, node:url, node:path are used in infra) |

---

## Frontend workspace (`frontend/`)

The frontend has its own workspace, and its root manifest declares the workspace `packages/*` (the 2 Backstage plugins) and
dev-deps `typescript ^6.0.3` (→ 6.0.3), `vitest ^5.1.2` (→ 5.1.2), `eslint ^10.16.0`,
`typescript-eslint ^8.74.0`, `eslint-plugin-jsx-a11y ^6.10.2` and `eslint-plugin-react-hooks ^7.1.1`
(`pnpm run lint`, `frontend/eslint.config.mjs`).

### Backstage frontend plugin (`frontend/packages/backstage-plugin-rag`)
`@internal/plugin-rag` is the chat widget. It holds the API client, the contract types for `/query` and `/feedback`, and the `<RagChat>` component in its `src/chat/` folder.
It calls the backend plugin, not the HIBA API.

| Package | Range | Resolved | Why |
|---|---|---|---|
| `@backstage/core-plugin-api` | `^1.12.6` | 1.13.0 | Plugin and API registration |
| `@material-ui/core` | `^4.12.4` | 4.12.4 | Backstage v4-era MUI component set |
| `@material-ui/icons` | `^4.11.3` | 4.11.3 | Icons |
| `react-markdown` | `10.1.0` (exact) | 10.1.0 | Renders the model's Markdown answer |
| `react` / `react-dom` / `react-router-dom` (peers) | `^18.0.0` / `^6.30.2` | 18.3.1 / 6.30.6 | Host-provided |
| `@testing-library/react` / `-jest-dom` / `-user-event` (dev) | `^16.3.3` / `^8.0.0` / `^14.6.14` | 16.3.3 / 8.0.0 / 14.6.14 | Component tests |
| `jsdom` (dev) | `^25.0.1` | 25.0.1 | Vitest DOM environment. Version 25, not 31: 31 reports CSS support for `field-sizing`, so 1 chat test needs a new setup |
| `typescript`, `vitest`, `@types/react`, `@types/react-dom` (dev) | - | 6.0.3, 5.1.2, 18.3.32, 18.3.7 | Build + test |

### Backstage backend plugin (`frontend/packages/backstage-plugin-rag-backend`)
`@internal/plugin-rag-backend` serves `POST /query` and `POST /feedback` behind Backstage sign-in. It
forwards to the HIBA API with a hashed `x-rag-user` and, when configured, the shared secret.
The header logic is in `frontend/packages/backstage-plugin-rag-backend/src/router.ts`.

| Package | Range | Why |
|---|---|---|
| `@backstage/backend-plugin-api` | `^1.9.1` (resolves 1.12.0) | Backend plugin registration and the sign-in check |
| `express` | `4.22.3` (exact) | The Backstage backend router |
| `typescript`, `vitest`, `@types/node`, `@types/express` (dev) | `6.0.3`, `5.1.2`, `^24.19.4`, `4.17.25` | Build + test |

---

## Python: docs toolchain (`requirements-docs.txt`)

| Package | Pin | Why |
|---|---|---|
| `zensical` | `==0.1.4` | Static site generator for `docs/` → `site/`; includes the classic Material-compatible theme and Markdown extensions |

We install it with `python3 -m pip install -r requirements-docs.txt`, which is what the `documentation`
job in CI does. In addition, `mkdocs.yml` sets `theme.font: false`, and we vendor the fonts and mermaid locally so the
site renders offline.

---

## Vendored (not package-managed) third-party code

We copy 2 third-party assets into the repo, because the docs must render offline and behind a firewall.

| Asset | Version | Why vendored |
|---|---|---|
| `docs/javascripts/mermaid.min.js` (3.4 MB) | mermaid **11.16.0**, the version string in the bundle | Docs must render offline / behind a firewall; loading it before Material's own loader stops Material fetching mermaid from unpkg at view time |
| `docs/stylesheets/fonts/*.woff2` + `fonts.css` | Inter / Newsreader / IBM Plex Mono latin subsets | Same reason; generated by `scripts/vendor-fonts.mjs` from the Google Fonts css2 endpoint at build time |

---

## Risk notes

We rate each risk. High means a change can lose data or break production. Medium means a version mismatch can break a build. Low means upkeep only.

### 1. S3 Vectors is L1-only (High)

S3 Vectors holds the production Index. CDK has no L2 construct for it, so we use the raw L1 resources for the vector bucket and the index, and CDK makes no checks on them.
Chunking cannot change after the data source exists, and a change to the non-filterable metadata keys replaces the index.
This is the highest-impact dependency in the repo.

Mitigation: the list of settings that cannot change in place, in root `AGENTS.md`.
Where it lives: `infra/constructs/s3-vectors-kb-construct.ts` (`CfnVectorBucket`, `CfnIndex`, `nonFilterableMetadataKeys`).

### 2. Material-UI v4 in the Backstage plugin (Medium)

The plugin uses the legacy v4 line of Material-UI (`@material-ui/core 4.12.4` and `@material-ui/icons 4.11.3`), because the targeted Backstage version forces this choice.
That part of the frontend uses an unmaintained UI toolkit.

Mitigation: replace Material-UI v4 when the Backstage host moves to its new UI library.

### 3. Node 24 for build and run (Low)

CI builds on the `node:24` image, the frontend floor is `>=24`, and every Node Lambda runs Node 24. Bundling runs on the CI or laptop Node.
A Node API that the Lambda runtime lacks fails at cold start, not in `pnpm run check`.

Mitigation: the same major version everywhere.
Where it lives: `.gitlab-ci.yml`, `frontend/package.json` (`engines.node`), `Runtime.NODEJS_24_X` (`NODEJS_24_X`).

### 4. 3 upgrades wait (Low)

Every dependency is the newest release that is at least 7 days old (`minimumReleaseAge: 10080` in both `pnpm-workspace.yaml` files), except where the Lambda runtime or the Backstage host decides the major version. 3 upgrades wait: TypeScript 7 (`typescript-eslint` does not support it yet), `jsonata` 2 (async `evaluate`) and `jsdom` 31 (1 chat test setup).

CI runs `pnpm audit --prod --audit-level=high` in both workspaces. The frontend accepts 1 react-router advisory, because every Backstage release still requires react-router 6 (`auditConfig.ignoreGhsas` in `frontend/pnpm-workspace.yaml`).

### 5. Every Node Lambda bundles its own AWS SDK (Low)

The query Lambda, the Budget watcher, the eval runner and the 7 ingestion Lambdas (2 importers, 2 cleanup functions, the acceptance, finalisation and consumer functions) bundle the pinned `@aws-sdk/*` clients into each artifact.
The artifacts are larger, and an AWS SDK CVE needs a redeploy of every function, not only a runtime rollover. We accept this on purpose, because the functions run the pinned SDK version.

Where it lives: `bundling: { externalModules: [] }`, set on each of these functions (`ingestionFunction` for the ingestion Lambdas).

### 6. Vendored Mermaid has no dependency tracking (Low)

A 3.4 MB minified bundle sits in `docs/javascripts/`, and the vendored woff2 fonts are the same. The `pnpm audit` job in CI cannot see them.
A refresh is a manual re-vendor, which is acceptable for an internal docs site.

### 7. The root lint is thin (Low)

`typescript-eslint` is installed, but the root ESLint config adds no general rules for TypeScript files. Its only rule is `no-restricted-imports`, which bans AWS SDK and CDK imports in `src/core`, `src/modules` and `ingestion/core`.
Root lint excludes `frontend/**`, and `frontend/` has its own ESLint 10 config with the `jsx-a11y` and `react-hooks` plugins.

Mitigation: an architecture test.
Where it lives: `eslint.config.mjs`, `tests/architecture/no-aws-in-core.architecture.test.ts`.

### 8. XSS safety of the answer is a dependency default (High)

The `AnswerView` component renders the model's answer with `react-markdown` (`10.1.0`, exact). The answer comes from employee-written documents, and `react-markdown` escapes raw HTML unless a plugin turns it back on.
`frontend/**/src` has no `rehype-raw`, no `dangerouslySetInnerHTML` and no `skipHtml` override.
Adding `rehype-raw` would turn a malicious corpus document into script in a colleague's browser: a stored XSS from a 1-line dependency change.

No test covers this. A reviewer must reject `rehype-raw`, `dangerouslySetInnerHTML` and `skipHtml={false}` in the chat code.

All pages: [docs home](../index.md).
