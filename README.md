# HIBA

HIBA is short for Home of Intelligent Business Answers.

Internal, org-wide question answering over the GitLab Markdown and Confluence pages configured for import, on AWS
`eu-west-1`. Users ask in Backstage, which has a chat widget and a backend plugin, and the system returns a grounded answer with citations, or a refusal. A follow-up question continues the same conversation. The answer comes from a hybrid (vector plus keyword) search on the S3 Vectors index that a Bedrock Knowledge Base fills, and a Bedrock `Converse` call with an `eu.` Claude profile and a guardrail writes it. A twice-daily sync imports changed Markdown and page text, and a large first sync resumes across runs. An org-wide daily question cap limits cost, a monthly budget sets the Spend stop, and `OpsAlerts` alarms report cost and failure. Interfaces and their AWS implementations, the infrastructure (AWS CDK) and ingestion are all TypeScript.

> **API access.** The API has no authentication by default, which is mode `none`. The owner accepted this risk.
> What it means, and the `secret-header` option, are in the
> [system map, "Read this first"](docs/system/system-map.md#read-this-first-access-and-status). The decisions are ADR-0019 and ADR-0020.

> **Dev-only MCP route.** The company MCP gateway does not exist yet. A dev test gateway lets Claude Code, Cursor or Kiro ask HIBA.
> It has no sign-in. See [`docs/connect-ai-coding-tool.md`](docs/connect-ai-coding-tool.md).

## Start here

New to the repository? Read these 4 in order. None of them needs AWS access.

1. Read the [system map](docs/system/system-map.md): the parts, where they run, the status and the open risks.
2. Open the repo explorer. It plays a question, a sync and an alarm step by step, and explains every folder and file in plain words. Run `zensical serve` (see [Documentation](#documentation)) and choose "Repo explorer" in the site menu; every link on the page then works. You can also open `docs/system/repo-explorer.html` directly from your clone, in which case its links to the written pages open the Markdown source. Its "Code path map" tab ([direct link](docs/system/repo-explorer.html#code-path-map)) shows a rotatable picture of the same paths with code excerpts.
3. Follow 1 question through the code in the [code tour](docs/system/code-tour.md). It also holds a worked example that follows a sample document and a sample question end to end.
4. Keep the [glossary](GLOSSARY.md) open as the reference for names, such as Spend stop and Last complete sync.

The reading path for your role (employee, content owner, owner, developer, deployer) is in the [docs home](docs/index.md). To run anything, start with `./scripts/toolchain-check.sh` and see [Developer setup](#developer-setup). The [overview illustrations](assets/rag-system-overview-illustrations/README.md) show document updates, retrieval with citations and grounding.

## Repository layout

| Path | What |
|---|---|
| `infra/` | AWS CDK app: `RagIngestionStack`, `RagRetrievalStack` (`infra/app.ts`) and their constructs |
| `src/` | The query Lambda (`POST /query`, `POST /feedback`): core, modules, implementations. The thumbs-down email is an EventBridge Pipe in `infra/`. Unit tests sit next to the code |
| `ingestion/` | TypeScript importers (GitLab, Confluence) on 1 shared scope run |
| `eval/` | Answer and refusal regression harness through `/query` |
| `frontend/` | The 2 Backstage plugins: the chat widget (frontend) and the backend plugin that forwards to the API |
| `skills/` | The agent skill `ask-dunelm-docs`: it sends 1 question to `POST /query` and returns the cited answer (`skills/ask-dunelm-docs/SKILL.md`) |
| `bruno/` | Bruno collection to call the deployed API by hand (`bruno/README.md`) |
| `contracts/` | The wire contract, the source-record contract and the query settings module, shared by code and tests |
| `deployment/` | The reviewed production configuration (`production.json`, no secrets) |
| `presentation/` | The conference talk (Slidev deck, presented from its HTML) and the Q&A preparation |
| `sample-corpus/`, `sample-confluence/` | Seed documents for dev deploys and the eval cases |
| `docs/` | Documentation (the home page is [`docs/index.md`](docs/index.md)) |
| `scripts/` | Toolchain check, dev deploy and pre-deploy checks, production deploy, quick check, dev wizard, generators (`infra/AGENTS.md` lists each) |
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
- The same commands are the CI jobs ([`docs/ci-pipeline.md`](docs/ci-pipeline.md)).

## Deploy and operate

- **Company account:** [`DEPLOYER.md`](DEPLOYER.md). Production deploys run only in GitLab CI, behind a manual approval. The pipeline file `.gitlab-ci.yml` exists but has not run, because the remote of this repository is GitHub.
- **Dev account from a laptop:** [`docs/deploy-dev-from-a-laptop.md`](docs/deploy-dev-from-a-laptop.md). `./scripts/deploy-dev.sh` is the only laptop deploy path.
- **Sources and tokens:** [`docs/sources-and-tokens.md`](docs/sources-and-tokens.md).
- **Checks before access opens, and rollback:** [`docs/checks-before-access.md`](docs/checks-before-access.md).
- **Operations (alarms, Spend stop, re-ingest, rollback):** [`docs/RUNBOOK.md`](docs/RUNBOOK.md).
- **Backstage install:** [`frontend/packages/backstage-plugin-rag/README.md`](frontend/packages/backstage-plugin-rag/README.md).

Stacks deploy to eu-west-1 only. The model is configuration: `RagRetrievalStack` needs `modelArn` (an
`eu.` inference profile ARN) on every deploy.

## Documentation

To read the docs site locally:

```bash
python3 -m pip install -r requirements-docs.txt   # once; Python 3.11 or newer
zensical serve                                    # then open http://127.0.0.1:8000
```

The docs site opens at `docs/index.md`, which gives the reading path for each role after the same 4 pages as the Start here list.
