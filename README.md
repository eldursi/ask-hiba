# Home of Intelligent Business Answers (HIBA)

HIBA answers employees' questions in Backstage, with citations from the GitLab Markdown and Confluence pages that we import.

## Start here

Start at the [docs home](docs/index.md). It lists the main journeys, the 2 pages every new reader reads first, and every page by menu section. To read the docs as a site, with the repo explorer, install the docs tools first, as [Documentation](#documentation) below shows. To run the code, follow [Developer setup](#developer-setup).

The [overview illustrations](assets/rag-system-overview-illustrations/README.md) show 3 parts of HIBA as pictures: how changed documents reach the index, how an answer finds and cites its passages, and how the grounding check works.

## Who can call HIBA

The query API runs in mode `none` by default, with no sign-in, which the owner accepted; the [API protection ADR](docs/adr/0020-the-api-is-public-unless-a-shared-secret-header-protects-it.md) gives the risk and the shared secret option.

## Repository layout

The [Code page](docs/system/code.md#what-each-folder-owns) says what each top-level folder owns, and the [repo explorer](docs/system/repo-explorer.html) explains every file.

## Developer setup

The tools are Node.js 24 or newer, pnpm at the version that `packageManager` in `package.json` pins, Python 3.11 or newer for the docs build, the AWS CLI and git.

1. Run `./scripts/toolchain-check.sh`. It prints 1 PASS or FAIL line per tool, with the version it needs and the fix under each FAIL. On a fresh clone the `cdk` line fails until step 2, and the docs packages line until step 2 installs them.
2. Run the installs and the checks:

```bash
pnpm install --frozen-lockfile
python3 -m pip install -r requirements-docs.txt                 # the docs tools, zensical among them
python3 -m pip install -r requirements-cfn.txt                  # cfn-lint for synthesized CloudFormation templates
pnpm run check    # format:check -> typecheck -> biome lint -> mermaid lint -> vitest (unit + architecture) -> cdk synth
pnpm run lint:cfn                                               # cfn-lint across default, configured and protected-eval stacks
zensical build --strict                                         # the only check on documentation links
(cd frontend  && pnpm install --frozen-lockfile && pnpm run format:check && pnpm run lint && pnpm run typecheck && pnpm run test && pnpm run pack:check)
```

- None of these commands needs AWS credentials: the CDK synth in `pnpm run check` makes no AWS call.
- `pnpm run check` does not cover the frontend or the documentation build.
- Read the vitest test count, not only the exit code: "no tests" means a broken install (`pnpm install --frozen-lockfile` fixes it).
- The same commands are the CI jobs ([`docs/ci-pipeline.md`](docs/ci-pipeline.md)).

## Deploy and operate

- [Deployment guide](DEPLOYER.md) for the company account. Production deploys run only in GitLab CI, behind a manual approval.
- A dev account: the first time, [set up a new dev account](docs/new-dev-account.md); after that, [update the dev account](docs/deploy-dev-from-a-laptop.md). `./scripts/deploy-dev.sh` is the only laptop deploy path.
- [Release checks](docs/release-checks.md), with the points that must be checked before Users get access.
- [Alarms](docs/RUNBOOK.md) for what each alarm means, and [operations procedures](docs/operations.md) for the Spend stop, a sync by hand, rollback and teardown.
- [Backstage install](frontend/packages/backstage-plugin-rag/README.md).
- [When you change something](docs/when-you-change-something.md) for where a change goes and which pages and checks to update with it.

Stacks deploy to eu-west-1 only. Every deploy must name the answer model, as an `eu.` inference profile. The setting is `modelArn`.

## Documentation

To read the docs site locally:

```bash
python3 -m pip install -r requirements-docs.txt   # once; Python 3.11 or newer
zensical serve                                    # then open http://127.0.0.1:8000
```

The site opens at the docs home, `docs/index.md`. Open the repo explorer through the site, menu entry "Repo explorer", so that its links open the written pages.

To update the **repo explorer** (`docs/system/repo-explorer.html`), edit the source files under `scripts/repo-explorer/` (never edit the generated HTML or copied player assets by hand) and rebuild:

- `scripts/repo-explorer/map.json` when you add, move, rename or delete any tracked file or folder (`tests/repo-explorer.test.ts` fails if it drifts).
- `scripts/repo-explorer/code-path-map.json` when cited file paths or line numbers in the code path map move.
- `scripts/repo-explorer/players.js`, `players.css`, and `template.html` when you change the step-by-step walkthrough players or explorer layout.

```bash
node scripts/repo-explorer/build.mjs
```

To update the **system map** (`docs/system/system-map.md`), edit that Markdown page directly (its interactive walkthroughs come from `scripts/repo-explorer/players.js`, so run `node scripts/repo-explorer/build.mjs` if you change a player step). For the full list of pages and checks tied to each kind of change, read [When you change something](docs/when-you-change-something.md).

To publish the docs site to the dev account, follow [Publish the docs site to dev](docs/deploy-dev-from-a-laptop.md#publish-the-docs-site-to-dev).
