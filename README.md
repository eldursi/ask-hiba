# HIBA

HIBA is short for Home of Intelligent Business Answers. It answers employees' questions from the GitLab Markdown and Confluence pages that we import, and it runs on AWS in `eu-west-1`.

An employee asks a question in the Backstage chat, and HIBA answers with citations back to the source pages. A follow-up question continues the same conversation. When the imported pages cannot support an answer, HIBA refuses to answer.

To find the passages for an answer, HIBA searches an Amazon S3 Vectors index by meaning and by keyword at the same time, which we call hybrid search. A Bedrock Knowledge Base fills that index from the imported pages. Then a Claude model on Amazon Bedrock writes the answer from those passages, and a guardrail checks that the answer stays with its sources.

We import the pages that changed twice a day, and a large first import continues across runs until it is complete. Additionally, an organisation-wide daily question cap and a monthly budget limit the cost, and alarms notify the owner about cost and failures. All the code is TypeScript: the query Lambda, the importers and the infrastructure in AWS CDK.

## Start here

Start at the [docs home](docs/index.md). It lists the 4 pages every new reader reads first, the reading path for each role and a table of all documentation. Open the repo explorer through the docs site (run `zensical serve`, then choose "Repo explorer" in the menu), so that its links open the written pages. To run the code, start with `./scripts/toolchain-check.sh` and then follow [Developer setup](#developer-setup).

The [overview illustrations](assets/rag-system-overview-illustrations/README.md) show 3 parts of HIBA as pictures: how changed documents reach the index, how an answer finds and cites its passages, and how the grounding check works.

## Who can call HIBA

The query API has no sign-in by default, so anyone who has its URL can ask questions and read the answers. The owner has accepted this risk. The [system map](docs/system/system-map.md#access) explains the risk and the option to require a shared secret header.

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
| `contracts/` | The values and file formats that more than 1 part of the repository shares (`contracts/README.md`) |
| `deployment/` | The reviewed production configuration (`production.json`, no secrets) |
| `presentation/` | The conference talk (Slidev deck, presented from its HTML) and the Q&A preparation |
| `sample-corpus/`, `sample-confluence/` | Invented sample pages for dev and the eval cases: a dev deploy copies `sample-corpus/` into the Corpus bucket, and `sample-confluence/` is loaded by hand |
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
- [Update the dev account](docs/deploy-dev-from-a-laptop.md) and [set up a new dev account](docs/new-dev-account.md). `./scripts/deploy-dev.sh` is the only laptop deploy path.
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

The site opens at the docs home, `docs/index.md`.

### Publish the docs site to dev

The docs site can also run in the dev account on S3 and CloudFront. The optional stack `RagDocsStack` exists only when the flag `docsStack=true` is set, never because a build folder exists, so a plain `cdk synth` is unaffected. It serves a private S3 bucket through CloudFront Origin Access Control. There is no hosted chat UI: the chat runs only inside Backstage. The docs site deploys to dev only, because the production deploy accepts only `RagIngestionStack` and `RagRetrievalStack`.

1. Build the site into `site/`. With the flag set and no `site/` folder, synth fails.

   ```bash
   zensical build --strict
   ```

2. Preview, then deploy only `RagDocsStack` through the dev script. Pass your `$CTX` as well (the context arguments from [Update the dev account](docs/deploy-dev-from-a-laptop.md)), because the pre-deploy checks read `anomalyMonitorArn` from it.

   ```bash
   DEPLOY_STACKS=RagDocsStack ./scripts/deploy-dev.sh $CTX --context docsStack=true
   DEPLOY_STACKS=RagDocsStack ./scripts/deploy-dev.sh --deploy $CTX --context docsStack=true
   ```

3. Read the site URL:

   ```bash
   aws cloudformation describe-stacks --region eu-west-1 --stack-name RagDocsStack \
     --query "Stacks[0].Outputs[?contains(OutputKey,'Url')].OutputValue | [0]" --output text
   ```

To remove the stack, run `pnpm exec cdk destroy RagDocsStack --context docsStack=true`. In dev its bucket empties itself. The stack is `DocsStack` in `infra/docs-stack.ts`.
