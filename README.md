# Home of Intelligent Business Answers (HIBA)

HIBA answers employees' questions in Backstage, the company's documentation website, with citations from the GitLab Markdown and Confluence pages that we import.

## Start here

Start at the [docs home](docs/index.md). It lists the 4 pages every new reader reads first, the reading path for each role and a table of all documentation. To read the docs as a site, with the repo explorer, install the docs tools first, as [Documentation](#documentation) below shows. To run the code, follow [Developer setup](#developer-setup).

These pages answer the questions a newcomer asks first:

- [What HIBA cannot answer](docs/system/journey-employee.md#what-hiba-cannot-answer).
- [Code tour](docs/system/code-tour.md): 1 question from the chat to the answer, step by step, with the code.
- [Architecture](docs/system/architecture.md): the system on AWS, the services and the dependencies. [Importing and indexing](docs/system/importing-and-indexing.md) and [Answering](docs/system/answering.md) follow the sync and the question path, and [Code](docs/system/code.md) gives the code by folder.
- [Chat widget](docs/system/chat-widget.md): the 2 Backstage plugins and why there are 2.
- [Cost](docs/system/cost.md): what a question costs and what stops overspend.
- [Why this design](docs/system/why-this-design.md): the options we rejected.
- [Status and risks](docs/system/status-and-risks.md): what is not finished or not proven.
- [Glossary](docs/glossary.md): the words with a capital letter, such as Refusal and Spend stop.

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
pnpm run check    # typecheck -> eslint -> mermaid lint -> vitest (unit + architecture) -> cdk synth
zensical build --strict                                         # the only check on documentation links
(cd frontend  && pnpm install --frozen-lockfile && pnpm run lint && pnpm run typecheck && pnpm run test && pnpm run pack:check)
```

- None of these commands needs AWS credentials: the CDK synth in `pnpm run check` makes no AWS call.
- `pnpm run check` does not cover the frontend or the documentation build.
- Read the vitest test count, not only the exit code: "no tests" means a broken install (`pnpm install --frozen-lockfile` fixes it).
- The same commands are the CI jobs ([`docs/ci-pipeline.md`](docs/ci-pipeline.md)).

## Deploy and operate

- [Deployer guide](DEPLOYER.md) for the company account. Production deploys run only in GitLab CI, behind a manual approval.
- A dev account: the first time, [set up a new dev account](docs/new-dev-account.md); after that, [update the dev account](docs/deploy-dev-from-a-laptop.md). `./scripts/deploy-dev.sh` is the only laptop deploy path.
- [Release checks](docs/release-checks.md), with the points that must be proven before Users get access.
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

To publish the docs site to the dev account, follow [Publish the docs site to dev](docs/deploy-dev-from-a-laptop.md#publish-the-docs-site-to-dev).
