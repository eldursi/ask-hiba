# Home of Intelligent Business Answers (HIBA)

HIBA answers employees' questions in Backstage, with citations from the GitLab Markdown and Confluence pages that we import.

## Start here

Start the docs site first. It needs only Python 3.11 or newer, so it runs before any other install:

```bash
python3 -m pip install -r requirements.txt
zensical serve                                    # then open http://127.0.0.1:8000
```

The site opens at the docs home, which lists the main journeys, the pages every new reader reads first, and every page by menu section. Without the site, start at [docs/index.md](docs/index.md). To run the code, follow [Developer setup](#developer-setup).

The [overview illustrations](assets/rag-system-overview-illustrations/README.md) show 3 parts of HIBA as pictures: how changed documents reach the index, how an answer finds and cites its passages, and how the grounding check works.

## Who can call HIBA

The query API runs in mode `none` by default, with no sign-in, which the owner accepted; the [API protection ADR](docs/adr/0020-the-api-is-public-unless-a-shared-secret-header-protects-it.md) gives the risk and the shared secret option.

## Repository layout

The [Code page](docs/system/code.md#what-each-folder-owns) says what each top-level folder owns, and the [repo explorer](docs/system/repo-explorer.html) explains every file.

## Developer setup

The tools are Node.js 24 or newer, pnpm at the version that `packageManager` in `package.json` pins, Python 3.11 or newer for the docs build and CloudFormation linter, the AWS CLI and git.

1. Run `./scripts/toolchain-check.sh`. It prints 1 PASS or FAIL line per tool, with the version it needs and the fix under each FAIL. On a fresh clone the `cdk` and python packages lines fail until step 2 installs them.
2. Run the installs and the checks:

```bash
pnpm install --frozen-lockfile
python3 -m pip install -r requirements.txt                      # zensical (docs build) and cfn-lint (CloudFormation linter)
pnpm run check    # format:check -> typecheck -> biome lint -> mermaid lint -> vitest (unit + architecture) -> cdk synth
pnpm run lint:cfn                                               # cfn-lint across default, configured and protected-eval stacks
zensical build --strict                                         # the only check on documentation links
(cd frontend  && pnpm install --frozen-lockfile && pnpm run format:check && pnpm run lint && pnpm run typecheck && pnpm run test && pnpm run pack:check)
```

- Or run `pnpm run check:all` after installing both workspaces and `requirements.txt` to execute all checks in order.
- None of these commands needs AWS credentials: the CDK synth in `pnpm run check` makes no AWS call.
- `pnpm run check` does not cover the frontend or the documentation build.
- Read the vitest test count, not only the exit code: "no tests" means a broken install (`pnpm install --frozen-lockfile` fixes it).
- The same commands are the CI jobs ([`docs/ci-pipeline.md`](docs/ci-pipeline.md)).

### Linting and formatting

In order to keep formatting, architecture boundaries and CloudFormation templates checked with one small toolchain, both TypeScript workspaces use Biome (`@biomejs/biome`) and Python runs `cfn-lint`. Run `pnpm run format` in the root or in `frontend/` to format files in place.

| Check | Configuration | What it enforces |
|---|---|---|
| Root Biome (`pnpm run format:check`, `pnpm run lint`) | `biome.json` | Formatting, Biome's recommended bug-catching rules, and `noRestrictedImports` (no AWS SDK or CDK imports in `src/core/`, `src/modules/` and `ingestion/core/`) |
| Frontend Biome (`format:check`, `lint` in `frontend/`) | `frontend/biome.json` (extends `../biome.json`) | Shared formatting and recommended rules, plus accessibility (`a11y`) and React hook rules (`useExhaustiveDependencies`, `useHookAtTopLevel`) |
| Mermaid lint (`pnpm run lint:mermaid`) | `scripts/lint-mermaid.mjs` | No semicolons inside Mermaid diagram blocks in `docs/` |
| CloudFormation lint (`pnpm run lint:cfn`) | `.cfnlintrc.yaml`, `scripts/lint-cfn.mjs`, `requirements.txt` | Validates the `default`, `configured` and `protected-eval` synthesised CDK stacks against `eu-west-1`, ignoring CDK's `W3005` |

To follow the full machine setup step by step, read [Developer getting started](docs/developer-getting-started.md); to see every package and version pin, read [Languages and dependencies](docs/languages-and-dependencies.md#install-roots-and-toolchain).

## Deploy and operate

- [Deployment guide](DEPLOYER.md) for the production account. Production deploys run only in GitLab CI, behind a manual approval.
- A dev account: the first time, [set up a new dev account](docs/new-dev-account.md); after that, [update the dev account](docs/deploy-dev-from-a-laptop.md). `./scripts/deploy-dev.sh` is the only laptop deploy path.
- [Release checks](docs/release-checks.md), with the points that must be checked before Users get access.
- [Alarms](docs/RUNBOOK.md) for what each alarm means, and [operations procedures](docs/operations.md) for the Spend stop, a sync by hand, rollback and teardown.
- [Backstage install](frontend/packages/backstage-plugin-rag/README.md).
- [When you change something](docs/when-you-change-something.md) for where a change goes and which pages and checks to update with it.

Stacks deploy to eu-west-1 only. Every deploy must name the answer model, as an `eu.` inference profile. The setting is `modelArn`.

## Documentation

To read the docs site locally:

```bash
python3 -m pip install -r requirements.txt        # once; Python 3.11 or newer
zensical serve                                    # then open http://127.0.0.1:8000
```

The site opens at the docs home, `docs/index.md`. Open the repo explorer through the site, menu entry "Repo explorer", so that its links open the written pages.

To update the **repo explorer** (`docs/system/repo-explorer.html`), edit the source files under `scripts/repo-explorer/` (`map.json`, `code-path-map.json`, or `template.html`) and rebuild:

```bash
node scripts/repo-explorer/build.mjs
```

To update the step-by-step walkthrough players, edit `docs/javascripts/players.js` and `docs/stylesheets/players.css` directly (no build step is needed). For the step-by-step procedure to update the repo explorer or add walkthrough scenarios, read [Update the repo explorer and walkthrough players](docs/when-you-change-something.md#update-the-repo-explorer-and-walkthrough-players). To update the **AWS architecture** page (`docs/system/architecture.md`), edit that Markdown page directly.

To publish the docs site to the dev account, follow [Publish the docs site to dev](docs/deploy-dev-from-a-laptop.md#publish-the-docs-site-to-dev).
