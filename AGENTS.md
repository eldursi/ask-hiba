# AGENTS.md - HIBA

Internal question-answering over configured GitLab Markdown and Confluence pages on AWS Bedrock (Knowledge Base on S3 Vectors) in `eu-west-1`. TypeScript CDK (`infra/`), query Lambda (`src/`), ingestion (`ingestion/`, ADR-0025), and Backstage plugins (`frontend/`, own pnpm workspace).

## Two roles

- **Developer:** implements tickets from the Owner, tests them and commits. Without a ticket, build nothing; the ticket's **Done when** list is the completion check.
- **Owner:** configures, deploys and operates the production account with no code changes. Start at `DEPLOYER.md` for that branch; stop and report if code must change. An agent assisting the Owner may prepare config, run read-only checks and draft evaluation candidates, while a person settles configuration choices, approves every deploy diff, handles source tokens (agents never read, print or store tokens), approves evaluation cases/pass marks and opens user access.

## Where to look

- **Orientation & code map** → `docs/system/architecture.md` (architecture overview), `docs/system/code.md` (modules and symbols).
- **Changing code or docs** → `docs/when-you-change-something.md` (required doc and test updates), `docs/writing-style.md` (prose rules for `docs/`).
- **Terms & decisions** → `GLOSSARY.md` (use canonical terms; respect _Avoid_ lists), `docs/adr/` (active decisions; ADRs override prose; create from `docs/adr/template.md`).
- **Deploying** → `DEPLOYER.md` (production account), `docs/deploy-dev-from-a-laptop.md` and `docs/new-dev-account.md` (dev account).
- **CI, alarms & operations** → `docs/ci-pipeline.md` (CI jobs), `docs/RUNBOOK.md` (alarms), `docs/operations.md` (manual sync, Spend stop), `docs/operations-change-and-recover.md` (rollback, recover, teardown), `docs/system/status-and-risks.md` (open risks and unverified claims).
- **Editing a specific area** → read its `AGENTS.md` first: `src/AGENTS.md`, `infra/AGENTS.md`, `ingestion/AGENTS.md`, `frontend/AGENTS.md`, `tests/AGENTS.md`, `eval/AGENTS.md`.

## Rules

1. **EU only.** Deploy stacks to `eu-west-1` only. Use `eu.` inference profiles for generation and Non-answer check, a foundation model in `eu-central-1` for Rerank, and a foundation model in `eu-west-1` for embeddings (`assertEuModelArn` in `infra/config.ts`).
2. **Models are configuration.** Pass every model ARN via CDK context (`modelArn`, `nonAnswerCheckModelArn`, `embeddingModelArn`, `rerankerModelArn`) rather than hardcoding model IDs. Keep `embeddingModelArn` required with no code default.
3. **Layering.** Keep `src/core`, `src/modules` and `ingestion/core` pure TypeScript (production files). Confine AWS SDK imports in `src/` to `src/implementations/**`, keep `src/modules` independent of `src/implementations`, and wire once in `src/compose.ts`. Import only types (`import type`) from `src/` in `infra/` and `scripts/` (put shared runtime values in `contracts/`). Run `pnpm run check` (not only `pnpm run lint`) so `tests/architecture/no-aws-in-core.architecture.test.ts` checks every import direction.
4. **Errors are values (query code).** Return `Result` with discriminated unions (`src/core/errors/errors.ts`) from every fallible interface in `src/`; `FreshnessCheck.readIndex` is the 1 exception (returns `IndexRead` and logs `indexReadError`). Ingestion throws named error classes so Step Functions routes them by name (`ingestion/AGENTS.md`).
5. **1 answer check.** Route every answer through the single linear path ending in `AnswerPolicy.finalise` (passing source, query and answer together). Add an agentic loop only with evidence and a new ADR.
6. **Cost.** Enforce 1 org-wide cost cap (`user:project$ask-hiba` budget filter, `dailyCap` → `DAILY_CAP` in `contracts/query-settings.ts`); cost-reducing options win ties.
7. **Corpus.** Index only employee-readable configured `gitlabProjects` and `confluenceSpaces` via `ingestion/core/scope-run.ts` (SHA-checked writes and deletions; no per-document ACL or Jira source).
8. **Access.** API authentication is deferred (ADR-0020). Keep Backstage host sign-in and the plugin credential check; apply no per-user limits. The API has no authorizer or resource policy. Refuse answered requests if the audit write fails; log rejected requests best effort.
9. **Tests are author-owned.** Make code meet the tests. Update `*.architecture.test.ts` assertions only with an ADR (edits touching only imports or comments while preserving the asserted rule need no ADR).
10. **Fact-check.** Ground every claim in command output, an ADR or official docs; record unverified claims in `docs/system/status-and-risks.md`. On an empty grep, verify the pattern and file set before concluding absence.
11. **Libraries.** Add a dependency only when it removes more code than it adds and the Owner approves (ADR-0014).
12. **Native Knowledge Base.** Declare every Bedrock Knowledge Base as native `AWS::Bedrock::KnowledgeBase` (ADR-0016).

## Cannot change in place

- Knowledge Base chunking (`SEMANTIC`, 512 tokens, buffer 1, breakpoint 95, ADR-0021), vector index dimension, metric and `nonFilterableMetadataKeys` trigger replacement and fail with 409 on the fixed Knowledge Base name; any chunking change must also change the data source suffix (now `-sem`).
- S3 Vectors caps custom metadata at 1 KB and 35 keys per vector. Over 35 keys alarms (`KbIngestionFailure`), while over 1 KB skips silently with no alarm; the importer holds back at 921 bytes.

## Workflow for a ticket

1. Write a failing test encoding the ticket's **Done when**; confirm it goes _red_ for the intended reason.
2. Implement the smallest change inside the ticket; confirm the new test passes.
3. Run the green checkpoint below sequentially; confirm all 3 exit 0 with the vitest test count recorded (plus the frontend line for frontend changes).
4. Commit with what changed and why, and add or update an ADR whenever an architectural decision or `*.architecture.test.ts` rule changes.

## Commands

Verify a new machine first:
```bash
./scripts/toolchain-check.sh
```
Invoke scripts as `pnpm run <name>` (pnpm built-ins such as `pnpm deploy` shadow same-named scripts).

Green checkpoint — run all 3 sequentially (not parallel-safe):
```bash
pnpm run check            # read the vitest test count; "no tests" means run pnpm install --frozen-lockfile
pnpm run lint:cfn         # cfn-lint over default, configured and eval templates (eu-west-1)
zensical build --strict   # docs/ internal links (tests/docs-site-links.test.ts checks nav/home/non-docs links; tests/doc-cited-paths.test.ts checks cited paths)
```
Frontend changes: `cd frontend && pnpm run format:check && pnpm run lint && pnpm run typecheck && pnpm run test && pnpm run pack:check` (or `pnpm run check:all` from root once both workspaces and `requirements.txt` are installed).

Deploy gotchas:
- `AskHibaRetrievalStack` serves optional docs with `--context docsSite=true` and a built `site/` folder. Chat runs only inside Backstage.
- Laptops deploy dev only via `./scripts/deploy-dev.sh` (preview without `--deploy`); production deploys only via GitLab CI behind manual approval.

All pages: [docs home][home].

[home]: docs/index.md
