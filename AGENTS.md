# AGENTS.md - HIBA

Internal question-answering over the GitLab Markdown and Confluence pages configured for import, on AWS Bedrock
(Knowledge Base on S3 Vectors) in eu-west-1. TypeScript CDK `infra/`, TypeScript Lambda `src/`,
TypeScript ingestion `ingestion/` (Node.js, ADR-0025), React `frontend/` (own pnpm workspace).

## Two roles
- The **developer** implements tickets on this repo, tests them, and commits.
- The **owner** decides scope, cost and risk, configures, deploys, and operates HIBA in the company account. Start at `DEPLOYER.md` when configuring and deploying without changing code: change only the settings that page lists
  (`deployment/production.json`, the CI variables) and the 2 company evaluation files,
  `eval/company/evaluation_set.json` and `eval/company/pass_marks.json` (D-226). The folder `eval/company/` does not exist in this repository: the owner creates it in the company copy. Stop and report when code would need to change. An agent assisting the owner may prepare files, run read-only checks and draft evaluation candidates, but a person must settle the 11 items in Prepare, approve each deploy diff, handle tokens (never read, print or store a token as an agent), approve evaluation cases and pass marks, and decide when to open access.

## Picking work
The owner gives each ticket. Its **Done when** list is the completion check. Without a ticket, build nothing.
Record finished work in the commit message: what changed and why. A `D-` id in a code comment or older text names an entry of the former decision log; to read it, run `git log --all --oneline -- docs/decision-log.md` and `git show <commit>^:docs/decision-log.md` on the commit that deleted it.

## Where to look

### Understand the system and its decisions

- **System map (start here for agents; people start at the docs home, "Start here")** → `docs/system/system-map.md`. **Repo explorer for people** (step-by-step players for a question, a sync and an alarm, the people and their journeys, every file explained, and a "Code path map" tab) → `docs/system/repo-explorer.html`; after a file is added or deleted, add or remove its entry in `scripts/repo-explorer/map.json`; after that, when a cited line moves, or when you change a player in `scripts/repo-explorer/players.js` or `players.css`, run `node scripts/repo-explorer/build.mjs` (see `scripts/repo-explorer/`). **Finding code** → `docs/system/code.md` (cites files by symbol); the question path → `docs/system/answering.md`, detail in `docs/system/question-path-reference.md`; the sync → `docs/system/importing-and-indexing.md`, detail in `docs/system/sync-reference.md`; the architecture → `docs/system/architecture.md`; AWS services → `docs/system/aws-resources.md`; dependencies → `docs/languages-and-dependencies.md`.
- **Naming things** → `GLOSSARY.md` (the terms and their _Avoid_ lists; respect them); meaning of each term: `docs/glossary.md`; implementation of each term: `docs/domain-model.md`.
  Plain words for code and operations jargon: D-215.
- **Why is it like this?** → the "Current decisions" table in `docs/current-decisions.md`. **Changing a decision** →
  `docs/adr/` and the Current decisions table. ADRs override prose. Write an ADR from
  `docs/adr/template.md`: a 1-sentence Decision field on top, then Context, Decision and Consequences (D-295).
### Change code

- **Per area** (read before you change that area):
  - query Lambda → `src/AGENTS.md`; its env variables → `contracts/query-settings.ts` (D-104)
  - infra, deploy scripts and alarms → `infra/AGENTS.md`
  - ingestion and adding a source → `ingestion/AGENTS.md`
  - chat UIs → `frontend/AGENTS.md`
  - repo and architecture tests → `tests/AGENTS.md`
  - evaluation → `eval/AGENTS.md`
- **Keeping the docs in step with a change** (which pages to update, the check that catches each, where a new page goes) → `docs/when-you-change-something.md`.
### Deploy and operate

- **Deploying** → `DEPLOYER.md` (company account, also a new AWS account); `docs/deploy-dev-from-a-laptop.md` and `docs/new-dev-account.md` (dev only).
  Backstage install: `frontend/packages/backstage-plugin-rag/README.md`.
- **CI pipeline** → `docs/ci-pipeline.md` (D-103).
- **Operating** → `docs/RUNBOOK.md` (each alarm and what to check or do first); `docs/operations.md` (procedures); `docs/system/failure-modes.md`.
- **Status** (what is proven live, open risks) → `docs/system/status-and-risks.md`.
- **Personal data and retention** → `docs/system/data-flow-inventory.md`.
- **Querying the API directly** → `docs/call-the-api-by-hand.md`.

## Rules
1. **EU only.** Stacks deploy to eu-west-1. Generation and Non-answer check calls use `eu.` inference profiles; Rerank uses a
   foundation model in eu-central-1 and the embedding model is a foundation model in eu-west-1.
   `assertEuModelArn` (`infra/config.ts`) refuses other geographies.
2. **Models are configuration.** Read model ARNs from CDK context (`modelArn`, `nonAnswerCheckModelArn`,
   `embeddingModelArn`, `rerankerModelArn`); write no model ID into code. Dev: `scripts/deploy-dev.sh` looks up the model, and env `MODEL_ARN` overrides it (and `EMBEDDING_MODEL_ARN` to override the `cdk.json` embedding model). Production: `context.modelArn` and
   `context.embeddingModelArn` in `deployment/production.json`, validated by
   `parseDeploymentConfig` (`infra/deployment-config.ts`). `embeddingModelArn` is required and has no code default.
3. **Layering.** No AWS SDK or CDK import in `src/core`, `src/modules` or `ingestion/core` (production files). In the query code, AWS SDK imports live only in `src/implementations/**`; `src/modules` imports
   nothing from `src/implementations`. Only 1 wiring file names implementations: `src/compose.ts`. Lint catches `@aws-sdk` in `src/core`,
   `src/modules` and `ingestion/core`; only `tests/architecture/no-aws-in-core.architecture.test.ts` catches the modules-to-implementations
   direction, so run `pnpm run check`, not `pnpm run lint`. The same test keeps `infra/` and `scripts/` to `import type`
   from `src/`: a value both sides share (a header name, a table key) lives in `contracts/`.
4. **Errors are values.** Fallible interfaces return `Result`; errors are discriminated unions in `src/core/errors/errors.ts`.
   The freshness check returns `IndexRead`: a failed status read answers with an unknown index age and records `indexReadError` in the audit log.
5. **1 answer check.** Every answer path ends in `AnswerPolicy.finalise`, the only grounding check
   (D-49). Contextual grounding needs all 3 inputs: source, query, answer. No answer path runs an
   agentic loop: an owner decision on cost and control. It reopens only with evidence and a new ADR (D-142).
6. **Cost.** The cost cap is org-wide; the budget keeps its `user:project$rag-system` filter, and no per-team
   cost logic exists. Cost-reducing options win ties. The daily question cap lives in
   `src/implementations/dynamo/dynamo-cost-guard.ts`; its value: context `dailyCap` → env `DAILY_CAP`
   (default `DEFAULT_DAILY_CAP`, `contracts/query-settings.ts`).
7. **Corpus.** Index only employee-readable GitLab projects and Confluence spaces configured for import (`gitlabProjects`,
   `confluenceSpaces`); everyone with Backstage access can read what is indexed (D-269). Ingestion writes only changed
   content (SHA check) and deletes removed documents. All sources share one scope run,
   `ingestion/core/scope-run.ts`; a new source is an adapter (D-50). No document-level ACL, no Jira source.
8. **Access.** The intended route is Backstage via its backend plugin. Context `apiProtection` (`infra/api-protection.ts`)
   has 2 modes:
   - `none` (default, owner-accepted risk, ADR-0020): no authentication. Anyone with the
     URL can read the corpus, and whoever holds a session id can continue that conversation.
   - `secret-header` (ADR-0020): the API accepts only requests with the shared `x-rag-shared-secret`, and a
     follow-up conversation is bound to `x-rag-user` (`src/modules/serving/session-binding.ts`, D-122).

   Answered requests refuse the request when the audit write fails; rejected requests log best effort. There is no IP allowlist.
9. **Tests are author-owned.** Make code meet the tests; `*.architecture.test.ts` encode architecture
   rules and change only with an ADR. An edit that changes only import lines or comments, and keeps the asserted rule and values, needs no ADR.
10. **Fact-check.** Ground each change in command output, an ADR or official docs. List an unproven
    claim under "Claims we have not verified" in `docs/system/status-and-risks.md`, with its page and what would settle it; reader pages state only what is known. An empty grep result is a question: check the pattern and the file set.
11. **A library must remove more code than it adds.** Add a library or framework when it removes more code than it adds, and ask the
    owner first (D-151).
12. **No custom-resource Knowledge Base.** Declare every Bedrock Knowledge Base as a native CloudFormation resource (D-109). A future Managed Knowledge Base
    uses `AWS::Bedrock::KnowledgeBase` with `Type: MANAGED` (ADR-0028).

## Cannot change in place (replacement, not configuration)
- Knowledge Base chunking settings, and the vector index dimension, metric and `nonFilterableMetadataKeys`:
  changing any replaces the data source or index; the fixed Knowledge Base name then fails with a 409 (D-22).
  Chunking is `SEMANTIC` (512 tokens, buffer 1, breakpoint 95; ADR-0021, D-128). A chunking change
  must also change the data source name suffix (now `-sem`), or the replacement collides with the old name.
- Metadata budget: a Bedrock Knowledge Base on S3 Vectors caps custom metadata at 1 KB and 35 keys per vector (D-25, D-44).
  Over 35 keys fails that document (`KbIngestionFailure` alarms); a metadata file over 1 KB is skipped
  silently, with no alarm (D-163). The importer holds back a document at 921 bytes.

## Workflow for a ticket
1. Write a failing test that encodes the ticket's **Done when**. Done: it fails for the intended reason.
2. Implement the smallest change inside the ticket. Done: the new test passes.
3. Run the green checkpoint below. Done: both exit 0, with the test count recorded. A frontend change
   also runs the frontend line.
4. Record it: a commit message that says what changed and why, and the ADR amendment the plan
   row names. Done: `zensical build --strict` exits 0.

## Commands
Start on a new machine with the toolchain check. It prints one PASS or FAIL line per tool, with the fix:
```bash
./scripts/toolchain-check.sh
```
Call scripts as `pnpm run <name>`: pnpm built-ins such as `pnpm deploy` win over same-named scripts.

Green checkpoint, both, one at a time (the suite is not parallel-safe):
```bash
pnpm run check                                        # biome format:check, tsc, biome lint, mermaid lint, vitest, cdk synth
pnpm run lint:cfn                                     # cfn-lint over default, configured and protected-eval templates (eu-west-1)
zensical build --strict                               # the only check of documentation links
```
Frontend changes: `cd frontend && pnpm run format:check && pnpm run lint && pnpm run typecheck && pnpm run test && pnpm run pack:check`.
Backstage plugins: `frontend/AGENTS.md`.

Gotchas:
- Read the vitest **test count**. "no tests" is a broken install (`pnpm install --frozen-lockfile` fixes it), not a pass.
- The shell is zsh: `$var` does not word-split; use arrays or `${=var}`.
- `RagDocsStack` needs `--context docsStack=true` (D-51). There is no chat-app stack; the chat runs only inside Backstage.
- Deploys: a laptop deploys dev only, via `./scripts/deploy-dev.sh` (preview without `--deploy`).
  Production runs only in GitLab CI behind the reviewed diff.

All pages: [docs home][home].

[home]: docs/index.md
