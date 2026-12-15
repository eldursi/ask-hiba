# Ask the docs

Internal, org-wide question answering over the GitLab Markdown and Confluence pages configured for import, on AWS
**eu-west-1**.

- **Ask:** users ask in Backstage, which has a chat widget and a backend plugin. The system returns a grounded answer with citations, or a refusal. A follow-up question continues the same conversation.
- **Engine:** the answer comes from a vector plus keyword search on the S3 Vectors index that a Bedrock Knowledge Base fills. A Bedrock `Converse` call then writes it, with an `eu.` Claude profile and a guardrail.
- **Sync:** a twice-daily sync imports changed Markdown and page text, and a large first sync resumes across runs.
- **Limits:** an org-wide daily question cap limits cost. A monthly budget sets the Spend stop, and OpsAlerts alarms report cost and failure.
- **Code:** we write interfaces and their AWS implementations in TypeScript, infrastructure in AWS CDK (TypeScript), and ingestion in TypeScript.

> **API access.** The API has no authentication by default, which is mode `none`. The owner accepted this risk.
> What it means, and the `secret-header` option, are in the
> [system map, "Read this first"](docs/system/system-map.md#read-this-first-access-and-status). The decisions are ADR-0019 and ADR-0020.

> **Dev-only MCP route.** The company MCP gateway does not exist yet. A dev test gateway lets Claude Code, Cursor or Kiro ask the docs.
> It has no sign-in. See [`docs/connect-ai-coding-tool.md`](docs/connect-ai-coding-tool.md).

## Start here

New to the repository? Read these in order. None of them needs AWS access.

1. Open the repo explorer with `open docs/system/repo-explorer.html` (on Linux, `xdg-open`). The page plays a question, a sync and an alarm step by step, and explains every folder and file in plain words. On GitHub the link shows the page source, so open the file from your clone.
2. Read the [system map](docs/system/system-map.md): the parts, where they run, the status and the open risks.
3. Follow 1 question through the code in the [code tour](docs/system/code-tour.md). It also holds a worked example that follows a sample document and a sample question end to end.
4. Read the [domain model](docs/04_domain_model.md).
5. Keep the [glossary](GLOSSARY.md) open as the reference for names, such as Spend stop and Content pause.
6. Then follow your role:
   - Developer: [`AGENTS.md`](AGENTS.md), then the `AGENTS.md` of the folder you change.
   - Deployer: [`DEPLOYER.md`](DEPLOYER.md).
   - Owner, when an alarm fires: the [runbook](docs/RUNBOOK.md), starting at its quick check.

To run anything, start with `./scripts/toolchain-check.sh` and see [Developer setup](#developer-setup).

System status lives in the [system map](docs/system/system-map.md).

## Repository layout

| Path | What |
|---|---|
| `infra/` | AWS CDK app: `RagIngestionStack`, `RagRetrievalStack` (`infra/app.ts`) and their constructs |
| `src/` | The query Lambda (`POST /query`, `POST /feedback`): core, modules, implementations. The thumbs-down email is an EventBridge Pipe in `infra/`. Unit tests sit next to the code |
| `ingestion/` | TypeScript importers (GitLab, Confluence) on 1 shared scope run |
| `eval/` | Answer and refusal regression harness through `/query` |
| `frontend/` | The 2 Backstage plugins: the chat widget (frontend) and the backend plugin that forwards to the API |
| `bruno/` | Bruno collection to call the deployed API by hand (`bruno/README.md`) |
| `contracts/` | The wire contract, the source-record contract and the query settings module, shared by code and tests |
| `deployment/` | The reviewed production configuration (`production.json`, no secrets) |
| `presentation/` | The conference talk (Slidev deck, presented from its HTML) and the Q&A preparation |
| `sample-corpus/`, `sample-confluence/` | Seed documents for dev deploys and the eval cases |
| `docs/` | Documentation (start at [`docs/index.md`](docs/index.md)) |
| `scripts/` | Toolchain check, dev deploy and pre-deploy checks, production deploy, quick check, Content pause, dev wizard, generators (`infra/AGENTS.md` lists each) |
| `tests/` | Tests that span folders: CDK synth tests, architecture tests (architecture rules), script and doc tests (`tests/AGENTS.md`) |

## Developer setup

1. Run `./scripts/toolchain-check.sh`. It prints 1 PASS or FAIL line per tool, with the fix under each FAIL. On a fresh clone the `cdk` line fails until step 2.
2. Run the install and the checks:

```bash
pnpm install --frozen-lockfile
pnpm run check    # typecheck -> eslint -> mermaid lint -> vitest (unit + architecture) -> cdk synth
zensical build --strict                                         # the only check on documentation links
(cd frontend  && pnpm install --frozen-lockfile && pnpm run lint && pnpm run typecheck && pnpm run test && pnpm run pack:check)
```

- `pnpm run check` does not cover the frontend or the documentation build.
- Read the vitest test count, not only the exit code: "no tests" means a broken install (`pnpm install --frozen-lockfile` fixes it).
- The same commands are the CI jobs ([`docs/ci-pipeline.md`](docs/ci-pipeline.md)). The GitLab pipeline has not run. The repository remote is GitHub, which does not run `.gitlab-ci.yml`.

## Deploy and operate

- **Company account:** [`DEPLOYER.md`](DEPLOYER.md). Production deploys run only in GitLab CI, behind a manual approval. The pipeline file `.gitlab-ci.yml` exists but has not run, because the remote of this repository is GitHub.
- **Dev account from a laptop:** [`docs/deploy-dev-from-a-laptop.md`](docs/deploy-dev-from-a-laptop.md). `./scripts/deploy-dev.sh` is the only laptop deploy path.
- **Sources and tokens:** [`docs/13_connecting_data_sources.md`](docs/13_connecting_data_sources.md).
- **Checks before access opens, and rollback:** [`docs/manual-cdk-deployment.md`](docs/manual-cdk-deployment.md).
- **Operations (alarms, Spend stop, re-ingest, rollback):** [`docs/RUNBOOK.md`](docs/RUNBOOK.md).
- **Backstage install:** [`frontend/packages/backstage-plugin-rag/README.md`](frontend/packages/backstage-plugin-rag/README.md).

Stacks deploy to eu-west-1 only. The model is configuration: `RagRetrievalStack` needs `modelArn` (an
`eu.` inference profile ARN) on every deploy.

## Documentation

To read the docs site locally:

```bash
python3 -m pip install -r requirements-docs.txt   # once; Python version in .python-version
zensical serve                                    # then open http://127.0.0.1:8000
```

Start pages:

- [`docs/index.md`](docs/index.md): the docs home and reading map.
- [`docs/system/system-map.md`](docs/system/system-map.md): where each part lives.
- [`docs/system/architecture.md`](docs/system/architecture.md): the code-grounded reference.
- [`docs/system/functional-requirements.md`](docs/system/functional-requirements.md) and [`docs/system/non-functional-requirements.md`](docs/system/non-functional-requirements.md): the requirements, each with its evidence.
- [`docs/system/data-flow-inventory.md`](docs/system/data-flow-inventory.md): where personal data lives and for how long.
- [`docs/adr/`](docs/adr/) and [`docs/decision-log.md`](docs/decision-log.md): the decisions. An ADR overrides prose.
- [`AGENTS.md`](AGENTS.md): rules and navigation for agents; `CLAUDE.md` imports it.
