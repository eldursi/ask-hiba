# HIBA

HIBA is short for Home of Intelligent Business Answers. It answers employees' questions from the GitLab Markdown and Confluence pages that we import, and it runs on AWS in `eu-west-1`.

An employee asks a question in the Backstage chat, and HIBA answers with citations back to the source pages. A follow-up question continues the same conversation. When the imported pages cannot support an answer, HIBA refuses to answer.

To find the passages for an answer, HIBA searches an Amazon S3 Vectors index by meaning and by keyword at the same time, which we call hybrid search. A Bedrock Knowledge Base fills that index from the imported pages. Then a Claude model on Amazon Bedrock writes the answer from those passages, and a guardrail checks that the answer stays with its sources.

We import the pages that changed twice a day, and a large first import continues across runs until it is complete. Additionally, an organisation-wide daily question cap and a monthly budget limit the cost, and alarms notify the owner about cost and failures. All the code is TypeScript: the query Lambda, the importers and the infrastructure in AWS CDK.

## Start here

Every new reader reads the same 4 pages first, in this order. None of them needs AWS access.

1. [System map](docs/system/system-map.md)
2. [Repo explorer](docs/system/repo-explorer.html)
3. [Code tour](docs/system/code-tour.md)
4. [Glossary](GLOSSARY.md)

The [docs home](docs/index.md) says what each page holds, and it gives the map of all documentation and the reading path for each role. Open the repo explorer through the docs site (run `zensical serve`, then choose "Repo explorer" in the menu), so that its links open the written pages. To run the code, start with `./scripts/toolchain-check.sh` and then follow [Developer setup](#developer-setup).

The [overview illustrations](assets/rag-system-overview-illustrations/README.md) show 3 parts of HIBA as pictures: how changed documents reach the index, how an answer finds and cites its passages, and how the grounding check works.

## Who can call HIBA

The query API has no sign-in by default, so anyone who has its URL can ask questions and read the answers. The owner has accepted this risk. The [system map](docs/system/system-map.md#access) explains the risk and the option to require a shared secret header.

In dev, a test gateway also lets AI coding tools such as Claude Code, Cursor and Kiro ask HIBA. That gateway has no sign-in either, and the company gateway does not exist yet. [Use HIBA from an AI coding tool](docs/connect-ai-coding-tool.md) explains how to connect a tool.

## Repository layout

| Path | What |
|---|---|
| `infra/` | AWS CDK app: `RagIngestionStack`, `RagRetrievalStack` (`infra/app.ts`) and their constructs |
| `src/` | The query Lambda (`POST /query`, `POST /feedback`): core, modules, implementations. The thumbs-down email is an EventBridge Pipe in `infra/`. Unit tests sit next to the code |
| `ingestion/` | TypeScript importers (GitLab, Confluence) on 1 shared scope run |
| `eval/` | Answer and refusal regression harness through `/query` |
| `frontend/` | The 2 Backstage plugins: the chat widget (frontend) and the backend plugin that forwards to the API |
| `skills/` | The agent skill `ask-hiba`: it sends 1 question to `POST /query` and returns the cited answer (`skills/ask-hiba/SKILL.md`) |
| `bruno/` | Bruno collection to call the deployed API by hand (`bruno/README.md`) |
| `contracts/` | The wire contract, the source-record contract and the query settings module, shared by code and tests |
| `deployment/` | The reviewed production configuration (`production.json`, no secrets) |
| `presentation/` | The conference talk (Slidev deck, presented from its HTML) and the Q&A preparation |
| `sample-corpus/`, `sample-confluence/` | Seed documents for dev deploys and the eval cases |
| `docs/` | Documentation (the home page is [`docs/index.md`](docs/index.md)) |
| `scripts/` | Toolchain check, dev deploy and pre-deploy checks, production deploy, quick check, dev wizard, the repo explorer builder (`scripts/repo-explorer/`). `infra/AGENTS.md` lists the deploy and check scripts |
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

- [Deployer guide](DEPLOYER.md) for the company account. Production deploys run only in GitLab CI, behind a manual approval.
- [Dev account from a laptop](docs/deploy-dev-from-a-laptop.md). `./scripts/deploy-dev.sh` is the only laptop deploy path.
- [Sources and tokens](docs/sources-and-tokens.md).
- [Checks before access opens, and rollback](docs/checks-before-access.md).
- [Operations runbook](docs/RUNBOOK.md) for alarms, the Spend stop, re-ingest and rollback.
- [Backstage install](frontend/packages/backstage-plugin-rag/README.md).

Stacks deploy to eu-west-1 only. Every deploy must name the answer model, as an `eu.` inference profile. The setting is `modelArn`.

## Documentation

To read the docs site locally:

```bash
python3 -m pip install -r requirements-docs.txt   # once; Python 3.11 or newer
zensical serve                                    # then open http://127.0.0.1:8000
```

The site opens at the docs home, `docs/index.md`.
