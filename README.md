# HIBA

HIBA is short for Home of Intelligent Business Answers. It answers employees' questions from the GitLab Markdown and Confluence pages that we import, and it runs on AWS in `eu-west-1`.

An employee asks a question in the Backstage chat, and HIBA answers with citations back to the source pages. A follow-up question continues the same conversation. When the imported pages cannot support an answer, HIBA refuses to answer.

To find the passages for an answer, HIBA searches an Amazon S3 Vectors index by meaning and by keyword at the same time, which we call hybrid search. A Bedrock Knowledge Base fills that index from the imported pages. Then a Claude model on Amazon Bedrock writes the answer from those passages, and a guardrail checks that the answer stays with its sources.

We import the pages that changed twice a day, and a large first import continues across runs until it is complete. Additionally, an organisation-wide daily question cap and a monthly budget limit the cost, and alarms notify the owner about cost and failures. All the code is TypeScript: the query Lambda, the importers and the infrastructure in AWS CDK.

## Who can call HIBA

The query API has no sign-in by default, so anyone who has its URL can ask questions and read the answers. The owner has accepted this risk. The [system map](docs/system/system-map.md#read-this-first-access-and-status) explains the risk and the option to require a shared secret header.

In dev, a test gateway also lets AI coding tools such as Claude Code, Cursor and Kiro ask HIBA. That gateway has no sign-in either, and the company gateway does not exist yet. [Use HIBA from an AI coding tool](docs/connect-ai-coding-tool.md) explains how to connect a tool.

## Start here

This section gives every new reader the same 4 pages to read first. Read them in this order; none of them needs AWS access.

1. **[System map](docs/system/system-map.md).** Start with the system map, because it shows the parts of HIBA, where each part runs, what works today and what is still to prove.
2. **[Repo explorer](docs/system/repo-explorer.html).** Then open the repo explorer, which plays a question, a sync and an alarm step by step and explains every file in the repository. Its Code path map tab shows the same paths as a picture that you can rotate, with the code behind each part.

    Open the explorer through the docs site, so that every link on it works: run `zensical serve` and choose "Repo explorer" in the site menu. When you open the file straight from your clone instead, its links open the Markdown source of the written pages.
3. **[Code tour](docs/system/code-tour.md).** After that, follow 1 question through the code, from the chat to the answer. The tour ends with a worked example that follows a sample document and a sample question from start to end.
4. **[Glossary](GLOSSARY.md).** Keep the glossary open while you read, because every page uses its names, such as Spend stop and Last complete sync.

After these 4 pages, the [docs home](docs/index.md) gives the reading path for each role: employee, content owner, owner, developer and deployer. To run the code, start with `./scripts/toolchain-check.sh` and then follow [Developer setup](#developer-setup).

The [overview illustrations](assets/rag-system-overview-illustrations/README.md) show 3 parts of HIBA as pictures: how changed documents reach the index, how an answer finds and cites its passages, and how the grounding check works.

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
