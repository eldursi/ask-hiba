# Languages and dependencies

In order to know what the code is written in, what it depends on and what each dependency risks, we list the languages, the packages the code depends on directly and the risks of each dependency. We write everything we run in TypeScript, and Python only builds the docs site. The lock files hold the exact resolved versions, so we name a version here only where we hold a package back on purpose.

## The languages

We write the query Lambda that answers questions, the ingestion Lambdas that import and index the pages, the stacks of the AWS CDK (the Cloud Development Kit that defines our infrastructure), the scripts and the 2 plugins for Backstage, the company's documentation website, in TypeScript.

Every Node Lambda runs Node.js 24.

None of our own Lambdas runs Python. The CDK bucket deployment helper Lambda does; it exists only in `RagDocsStack`, the optional stack that publishes this docs site, and runs on `python3.13`, the runtime that the installed `aws-cdk-lib` sets.

| Language | Where | Runtime |
|---|---|---|
| TypeScript | The query Lambda, the ingestion ([ingestion runs on Node.js](adr/0025-ingestion-runs-on-nodejs.md)), the infrastructure, the scripts and the frontend | Node.js 24: `engines` in `package.json`, and the runtime of every Node Lambda |
| Python | The docs builder (`requirements-docs.txt`) | Python 3.14 (`.python-version`, used by pyenv and the CI image); the docs builder needs 3.11 or newer, and the toolchain check accepts any of those |

### Why TypeScript

TypeScript lets 1 language hold the contracts, the infrastructure and the layering rules, so the compiler and the tests check them together.

- The API reply, the errors and the interfaces are TypeScript types. An error is a value of a closed union, so the compiler finds every place that must handle a new error kind.
- The infrastructure and the Lambda share 1 settings file: CDK writes the variables and the Lambda reads them.
- A lint rule blocks AWS SDK imports in the core and the modules, and an architecture test blocks the modules from importing implementations. Both checks need the code and the rule in 1 language.
- CDK is TypeScript first. Other languages reach CDK through a translation layer (jsii), and the CDK tests synthesise the stacks in the same run as the Lambda tests.
- Backstage, the company's documentation website, is built with TypeScript and React, so its plugins are TypeScript.

Python stays only because Zensical, which builds this site, is a Python package, so we keep 2 toolchains, and 1 script (`./scripts/toolchain-check.sh`) checks both and prints the fix for each failure.

### The rule for a new dependency

We add a library or framework only when it removes more code than it adds. We do not ban any framework by name, and a new dependency needs the Owner's approval, as [the library rule ADR](adr/0014-a-library-must-remove-more-code-than-it-adds.md) records.

## Install roots and toolchain

In order to install the code and its tools, we use pnpm, a package manager, with 2 independent install roots. Each root is a folder with its own `package.json`, its own lock file and an install that fails when the lock file is out of date. The root builds the backend and the CDK app, and `frontend/` builds the 2 Backstage plugins. The setting `minimumReleaseAge` in both `pnpm-workspace.yaml` files sets how old a release must be before we install it (10080 minutes, 7 days), and every dependency is the newest release that passes it, except where the Lambda runtime or the Backstage host decides the major version.

??? example "The pnpm install roots"

    ```mermaid
    flowchart TD
      P["pnpm install roots"] --> R["package.json<br/>backend src/ and CDK infra/"]
      P --> F["frontend/package.json<br/>the 2 Backstage plugins"]
      F --> BF["backstage-plugin-rag<br/>frontend plugin"]
      F --> BB["backstage-plugin-rag-backend<br/>backend plugin"]
    ```

| Root | Manifest and lock file | What it builds |
|---|---|---|
| Backend and infra | `package.json`, `pnpm-lock.yaml` | The query Lambda, ingestion, infrastructure, evaluation and scripts code |
| Frontend | `frontend/package.json`, `frontend/pnpm-workspace.yaml`, `frontend/pnpm-lock.yaml` | Both Backstage plugins |
| Docs | `requirements-docs.txt` (pip, no lock file) | The Zensical docs site |

| Concern | Choice | Declared in |
|---|---|---|
| Release age | `minimumReleaseAge: 10080` (10080 minutes, 7 days) | `pnpm-workspace.yaml`, `frontend/pnpm-workspace.yaml` |
| Package manager | pnpm, pinned by `packageManager`; `pnpm install --frozen-lockfile` in CI | `package.json`, `.gitlab-ci.yml` |
| Node | `node:24` image in CI; `engines.node >= 24` in the frontend; the Node.js 24 runtime on every Lambda | `.gitlab-ci.yml`, `frontend/package.json`, the Lambda constructs |
| TypeScript | `target ES2022`, `module` and `moduleResolution` `NodeNext`, `strict`, `noUnusedLocals` and `noUnusedParameters` | `tsconfig.json` |
| Test runner | Vitest | `vitest.config.ts` |
| Linter | ESLint flat config with `typescript-eslint`. The root config has 1 rule, `no-restricted-imports`, which bans AWS SDK and CDK imports in the core, the modules and the ingestion core; an architecture test covers the rest of the layering. Root lint excludes `frontend/**`, which has its own config with the `jsx-a11y` and `react-hooks` plugins | `eslint.config.mjs`, `frontend/eslint.config.mjs` |
| Infrastructure | AWS CDK v2; the app runs through `tsx`, with no compile step for synth | `cdk.json` |
| Docs generator | Zensical, classic theme, Mermaid through `pymdownx.superfences`, `theme.font: false` | `mkdocs.yml`, `requirements-docs.txt` |
| CI | GitLab CI: 5 `validate` jobs, then the manual review and production deploy | `.gitlab-ci.yml`, [CI pipeline](ci-pipeline.md) |

## Backend and infrastructure packages

The runtime dependencies are 13 AWS SDK v3 packages and 1 HTML parser. Every Node Lambda bundles its own copy of these packages instead of the runtime's built-in SDK, so the SDK version we pin is the version that runs.

| Package | Why we use it |
|---|---|
| `@aws-sdk/client-bedrock` | `GetGuardrail` in the grounding guardrail check, which reads the guardrail |
| `@aws-sdk/client-bedrock-agentcore` | `Evaluate` for the judges, the Amazon Bedrock AgentCore evaluators that score answers in the evaluation |
| `@aws-sdk/client-bedrock-agent` | `GetIngestionJob` and `ListIngestionJobs` |
| `@aws-sdk/client-bedrock-agent-runtime` | `Rerank` |
| `@aws-sdk/client-bedrock-runtime` | `ApplyGuardrail`, `Converse` (the answer, the question rewrite and the check that finds non-answers) and `InvokeModel` (the question embedding) |
| `@aws-sdk/client-cloudwatch` | `PutMetricData` for the metric that reports the age of the index |
| `@aws-sdk/client-cloudwatch-logs` | The audit log |
| `@aws-sdk/client-dynamodb` | Base client for the checks of the daily question limit and the Spend stop, the read of the index age, and the storage of feedback and conversation questions and answers |
| `@aws-sdk/lib-dynamodb` | Document client, so the code never touches a raw `AttributeValue` |
| `@aws-sdk/client-s3` | Corpus objects, state files and conditional writes |
| `@aws-sdk/client-secrets-manager` | `GetSecretValue` for the source tokens |
| `@aws-sdk/client-sfn` | `DescribeExecution` and `StartExecution` |
| `@aws-sdk/client-s3vectors` | `QueryVectors` for hybrid search, which ranks by the meaning of the question and by its exact words; `GetIndex` for the index mode check of the deploy review |
| `htmlparser2` | HTML parsing in the script that drafts candidate evaluation questions from the Confluence pages, stored as HTML |

The development dependencies build, test and lint the code.

| Package | Why we use it |
|---|---|
| `aws-cdk-lib`, `constructs` | All infrastructure constructs; to see the AWS services they create, read [AWS resources](system/aws-resources.md) |
| `aws-cdk` | The `cdk` command line (`pnpm run synth`, the deploy scripts) |
| `esbuild` | Bundles each Node Lambda at synth |
| `typescript` | `pnpm run typecheck`. Held at version 6: `typescript-eslint` does not support 7 yet |
| `tsx` | Runs the CDK app directly |
| `vitest`, `@vitest/coverage-v8` | Unit and architecture tests; coverage of the ingestion tests (`pnpm run test:coverage:ingestion`) |
| `eslint`, `typescript-eslint` | The flat-config lint |
| `jsonata` | Evaluates the JSONata expressions of the sync step functions in the test simulator that runs those step functions locally. Held at version 1: version 2 makes `evaluate` async, which needs a rewrite of the simulator |
| `@types/node` | Matches the Node 24 Lambda runtime (`types: ["node"]` in `tsconfig.json`) |

## Frontend packages

The frontend workspace holds the 2 Backstage plugins, and its root adds TypeScript, Vitest, ESLint and its React plugins for lint and tests. To see what each plugin does, read the [chat widget](system/chat-widget.md) page.

| Package | Plugin | Why we use it |
|---|---|---|
| `@backstage/core-plugin-api` | frontend | Plugin and API registration |
| `@material-ui/core`, `@material-ui/icons` | frontend | The Material UI v4 components and icons that the Backstage host uses |
| `react-markdown` (exact pin) | frontend | Renders the model's Markdown answer |
| `react`, `react-dom`, `react-router-dom` (peers) | frontend | Provided by the host |
| `@testing-library/react`, `@testing-library/jest-dom`, `@testing-library/user-event` (dev) | frontend | Component tests |
| `jsdom` (dev) | frontend | Vitest DOM environment. Held at version 25: version 31 reports CSS support for `field-sizing`, so 1 chat test needs a new setup |
| `@backstage/backend-plugin-api` | backend | Backend plugin registration and the sign-in check |
| `express` (exact pin) | backend | The Backstage backend router |

## Python package

The Python docs builder is a pip requirements file with no lock file; it pins each package with `==`.

| Package | Pin | Why we use it |
|---|---|---|
| `zensical` | `==0.1.4` | Builds `docs/` into `site/`, with the classic theme and the Markdown extensions. CI installs it from `requirements-docs.txt` in the `documentation` job |

## Code we store in the repository

We store 2 third-party assets in the repository, because the docs must render offline and behind a firewall. No package manager tracks them, so `pnpm audit` cannot see them, and a refresh is a manual copy.

| Asset | Version | Detail |
|---|---|---|
| `docs/javascripts/mermaid.min.js` (3,565,102 bytes) | Mermaid 11.16.0, the version string in the bundle | It loads before the theme's own loader, which stops the theme from fetching Mermaid from unpkg at view time |
| `docs/stylesheets/fonts/*.woff2` and `fonts.css` | Inter, Newsreader and IBM Plex Mono, latin and latin-ext subsets | Downloaded from Google Fonts by a script, run by hand to refresh |

## Risks

We rate each risk. High means a change can lose data or break production, medium means a version mismatch can break a build, and low means upkeep only.

### S3 Vectors has only raw CloudFormation resources (high)

Amazon S3 Vectors, the AWS service that stores the vector index, holds the production index. CDK has no higher-level construct for it, so we use the raw resources for the vector bucket (the container that holds the index) and the index (the searchable store of document vectors), and CDK makes no checks on them. Chunking, the way the Knowledge Base splits each document into pieces for the index, cannot change after the data source exists, and a change to the non-filterable metadata keys replaces the index. Root `AGENTS.md` lists the settings that cannot change in place.

### The answer's XSS safety is a dependency default (high)

The chat renders the model's answer with `react-markdown`, a package that turns Markdown into page elements, and the answer comes from employee-written documents. `react-markdown` escapes raw HTML unless a plugin such as `rehype-raw` turns it back on, and the frontend source has no `rehype-raw`, no `dangerouslySetInnerHTML` and no `skipHtml` override. Adding `rehype-raw` would turn a malicious corpus document into script in a colleague's browser, a stored cross-site scripting (XSS) attack, where a page runs an attacker's script in the reader's browser, from a one-line dependency change. No test covers this, so a reviewer must reject `rehype-raw`, `dangerouslySetInnerHTML` and `skipHtml={false}` in the chat code.

### Material UI v4 in the Backstage plugin (medium)

The plugin uses the legacy v4 line of Material UI, because the targeted Backstage version forces it, so that part of the frontend uses an unmaintained UI toolkit. We replace it when the Backstage host moves to its new UI library.

### Node 24 for build and run (low)

CI builds on Node 24, the frontend requires Node 24 or newer, and every Node Lambda runs Node 24, while bundling runs on the CI or laptop Node. A Node API that the Lambda runtime lacks fails when the Lambda starts a new instance (a cold start), not in `pnpm run check`, so we keep the same major version everywhere.

### Held-back upgrades (low)

We hold back TypeScript 7 because `typescript-eslint` does not support it yet, `jsonata` 2 because `evaluate` becomes async and the simulator needs a rewrite, and `jsdom` 31 because it reports CSS support for `field-sizing`, which breaks 1 chat test.

### Security audit of dependencies (low)

In order to find known vulnerabilities, CI runs `pnpm audit --prod --audit-level=high`, which checks the production dependencies for advisories of high severity or above, in both install roots. This is an accepted risk for 1 react-router advisory in the frontend, because every Backstage release still requires react-router 6.

### Every Node Lambda bundles its own AWS SDK (low)

The query Lambda that answers questions, the Budget watcher Lambda that sets the Spend stop, the eval runner that scores the evaluation set, and the 7 ingestion Lambdas bundle the pinned AWS SDK clients. The artefacts are larger, and an AWS SDK security fix needs a redeploy of every function, not only a runtime update. We accept this, because the functions then run the pinned SDK version.

The 7 ingestion Lambdas are:

- 2 importer Lambdas that copy pages into the Corpus bucket.
- 2 cleanup Lambdas that remove the stored content of a source by prefix (its state files, Corpus objects and source lock).
- 3 Lambdas that accept, finalise and consume an index request, the queue message that an import sends after its last write.
