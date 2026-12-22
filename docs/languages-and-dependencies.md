# Languages and dependencies

In order to know what the code is written in, what it depends on and what each dependency risks, we list the languages, the packages the code depends on directly and the risks of each dependency. We write everything we run in TypeScript, and Python runs only the docs builder and CloudFormation template linter. The lock files hold the exact resolved versions, so we name a version here only where we hold a package back on purpose.

## The languages

We write the query Lambda, the ingestion Lambdas, the CDK stacks, the scripts and the 2 Backstage plugins in TypeScript. None of our own Lambdas runs Python; only the CDK bucket deployment helper in the optional `RagDocsStack` runs `python3.13` (set by `aws-cdk-lib`).

| Language | Where | Runtime |
|---|---|---|
| TypeScript | The query Lambda, the ingestion ([ingestion runs on Node.js](adr/0025-ingestion-runs-on-nodejs.md)), the infrastructure, the scripts and the frontend | Node.js 24: `engines` in `package.json`, and the runtime of every Node Lambda |
| Python | The docs builder and CloudFormation template linter (`requirements.txt`) | Python 3.14 (`.python-version`, used by pyenv and the CI image); both tools need 3.11 or newer, and the toolchain check accepts any of those |

### Why TypeScript

TypeScript lets 1 language hold the contracts, the infrastructure and the layering rules, so the compiler and the tests check them together.

- The API reply, the errors and the interfaces are TypeScript types, and the infrastructure and the Lambda share 1 settings file: CDK writes the variables and the Lambda reads them.
- A lint rule and an architecture test enforce the layering, and both need the code and the rule in 1 language (AGENTS.md rule 3).
- CDK and Backstage are TypeScript first, and the CDK tests synthesise the stacks in the same run as the Lambda tests.

Python stays only because Zensical (which builds this site) and `cfn-lint` (which validates synthesized CloudFormation templates) are Python packages, so we keep 2 toolchains, and 1 script (`./scripts/toolchain-check.sh`) checks both and prints the fix for each failure.

### The rule for a new dependency

We add a library or framework only when it removes more code than it adds. We do not ban any framework by name, and a new dependency needs the Owner's approval, as [the library rule ADR](adr/0014-a-library-must-remove-more-code-than-it-adds.md) records.

## Install roots and toolchain

In order to install the code and its tools, we use pnpm with 2 independent install roots, each with its own `package.json` and frozen lock file. Both workspaces enforce a 7-day release age (`minimumReleaseAge`) and stay on the newest release that passes it, except where the Lambda runtime or Backstage host fixes the major version.

??? example "The pnpm install roots"

    ```mermaid
    flowchart TD
      P["pnpm install roots"] --> R["package.json<br/>backend src/ and CDK infra/"]
      P --> F["frontend/package.json<br/>the 2 Backstage plugins"]
      F --> BF["backstage-plugin-rag<br/>frontend plugin"]
      F --> BB["backstage-plugin-rag-backend<br/>backend plugin"]
    ```

| Concern | Choice | Declared in |
|---|---|---|
| Release age | `minimumReleaseAge: 10080` (10080 minutes, 7 days) | `pnpm-workspace.yaml`, `frontend/pnpm-workspace.yaml` |
| Package manager | pnpm, pinned by `packageManager`; `pnpm install --frozen-lockfile` in CI | `package.json`, `.gitlab-ci.yml` |
| Node | `node:24-bookworm` image in CI; `engines.node >= 24` in the frontend; the Node.js 24 runtime on every Lambda | `.gitlab-ci.yml`, `frontend/package.json`, the Lambda constructs |
| TypeScript | `target ES2022`, `module` and `moduleResolution` `NodeNext`, `strict`, `noUnusedLocals` and `noUnusedParameters` | `tsconfig.json` |
| Test runner | Vitest | `vitest.config.ts` |
| Linter and formatter | Biome (`@biomejs/biome`), formatting and linting both workspaces with 1 tool. The root config enables Biome's recommended bug-catching rules and enforces `noRestrictedImports` (banning AWS SDK and CDK imports in the core, the modules and the ingestion core); an architecture test covers the rest of the layering. `frontend/biome.json` extends `../biome.json` and adds `a11y` and React hook rules (`useExhaustiveDependencies`, `useHookAtTopLevel`) | `biome.json`, `frontend/biome.json` |
| CloudFormation linter | `cfn-lint` targeting `eu-west-1` across `default`, `configured` and `protected-eval` CDK contexts (`W3005` ignored for CDK `DependsOn` + `GetAtt`) | `.cfnlintrc.yaml`, `requirements.txt`, `scripts/lint-cfn.mjs` |
| Infrastructure | AWS CDK v2; the app runs through `tsx`, with no compile step for synth | `cdk.json` |
| Docs generator | Zensical, classic theme, Mermaid through `pymdownx.superfences`, `theme.font: false` | `mkdocs.yml`, `requirements.txt` |
| CI | GitLab CI: 6 `validate` jobs, then the manual review and production deploy | `.gitlab-ci.yml`, [CI pipeline](ci-pipeline.md) |

### Update a dependency

In order to update a dependency, we run `pnpm update <package>` in the install root that declares it (the repository root, or `frontend/`), and commit the changed lock file. pnpm applies the 7-day release age, so it picks the newest release that is at least 7 days old. A new package needs the Owner's approval. Then we run the green checkpoint (plus the frontend checks for a frontend package, see [Developer getting started](developer-getting-started.md#run-the-green-checkpoint)) and `pnpm audit --prod --audit-level=high` in the changed root, the same command that the `dependency-audit` CI job runs in both roots.

## Backend and infrastructure packages

The runtime dependencies are 13 AWS SDK v3 packages and 1 HTML parser. Every Node Lambda bundles its own copy of these packages instead of the runtime's built-in SDK, so the SDK version we pin is the version that runs.

The other development dependencies are the CDK (`aws-cdk-lib`, `constructs`, `aws-cdk`), `esbuild`, `tsx`, Vitest and Biome; `package.json` lists them. These 3 are held back on purpose:

| Package | Why we hold it |
|---|---|
| `typescript` | Version 6, for compatibility with the project toolchain; version 7 is not yet evaluated |
| `jsonata` | Version 1: version 2 makes `evaluate` async, which needs a rewrite of the test simulator that runs the sync step functions locally |
| `@types/node` | Version 24, to match the Node 24 Lambda runtime (`types: ["node"]` in `tsconfig.json`) |

`htmlparser2` is the only runtime dependency that is not an AWS SDK package. It parses the Confluence HTML in the script that drafts candidate evaluation questions.

## Frontend packages

The frontend workspace holds the 2 Backstage plugins, and its root adds TypeScript, Vitest and Biome for formatting, linting (React hooks and accessibility) and tests. To see what each plugin does, read the [chat widget](system/chat-widget.md) page.

The packages with a reason to note:

| Package | Why |
|---|---|
| `@material-ui/core`, `@material-ui/icons` | The Material UI v4 components and icons that the Backstage host uses |
| `react-markdown` (exact pin) | Renders the model's Markdown answer |
| `jsdom` (dev) | Vitest DOM environment, held at version 25 |
| `express` (exact pin) | The Backstage backend router |

<a id="python-package"></a>
## Python packages

The Python tooling is `zensical` (builds `docs/` into `site/`) and `cfn-lint` (validates the synthesised CloudFormation templates against `eu-west-1`). `requirements.txt` pins each with `==` and has no lock file.

## Code we store in the repository

We store 2 third-party assets in the repository, because the docs must render offline and behind a firewall. No package manager tracks them, so `pnpm audit` cannot see them, and a refresh is a manual copy.

| Asset | Version | Detail |
|---|---|---|
| `docs/javascripts/mermaid.min.js` (3,565,102 bytes) | Mermaid 11.16.0, the version string in the bundle | It loads before the theme's own loader, which stops the theme from fetching Mermaid from unpkg at view time |
| `docs/stylesheets/fonts/*.woff2` and `fonts.css` | Inter and IBM Plex Mono, latin and latin-ext subsets | Downloaded from Google Fonts by `node scripts/vendor-fonts.mjs`, which needs network access and which you run by hand to refresh |

## Risks

We rate each risk. High means a change can lose data or break production, medium means a version mismatch can break a build, and low means upkeep only.

### S3 Vectors has only raw CloudFormation resources (high)

Amazon S3 Vectors holds the production Index. CDK has no higher-level construct for it, so we use raw CloudFormation resources for `VectorBucket` and `VectorIndex`, and CDK performs no safety checks on them. Chunking and `nonFilterableMetadataKeys` cannot change in place (root `AGENTS.md`, "Cannot change in place").

### The answer's XSS safety is a dependency default (high)

The chat renders answers with `react-markdown`, which escapes raw HTML unless a plugin such as `rehype-raw` turns it back on, and the frontend source has no `rehype-raw`, no `dangerouslySetInnerHTML` and no `skipHtml` override. Adding `rehype-raw` would allow a malicious corpus page to run stored XSS in a colleague's browser from a one-line dependency change. No test covers this, so reviewers must reject `rehype-raw`, `dangerouslySetInnerHTML` and `skipHtml={false}` in the chat code.

### Material UI v4 in the Backstage plugin (medium)

The plugin uses the legacy v4 line of Material UI, because the targeted Backstage version forces it, so that part of the frontend uses an unmaintained UI toolkit. We replace it when the Backstage host moves to its new UI library.

### Security audit of dependencies (low)

In order to find known vulnerabilities, CI runs `pnpm audit --prod --audit-level=high` in both install roots. This is an accepted risk for 1 react-router advisory in the frontend, because every Backstage release still requires react-router 6.

### Every Node Lambda bundles its own AWS SDK (low)

All 10 Node Lambdas (query, Budget watcher, eval runner, and the 7 ingestion Lambdas: 2 importers, 2 cleanup functions, and the index consumer, acceptance and finalise functions) bundle their pinned AWS SDK clients. Artefacts are larger and an SDK security fix requires redeploying every function, which we accept so runtime versions stay pinned.
