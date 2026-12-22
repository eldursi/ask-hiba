# AGENTS.md - HIBA

Internal question-answering over configured GitLab Markdown and Confluence pages on AWS Bedrock (Knowledge Base on S3 Vectors) in `eu-west-1`. TypeScript CDK (`infra/`), TypeScript query Lambda (`src/`), TypeScript ingestion (`ingestion/`, ADR-0025), React Backstage plugins (`frontend/`, own pnpm workspace).

## Two roles

- **Developer:** implements tickets on this repo, tests them and commits.
- **Owner:** decides scope, cost and risk, configures, deploys and operates HIBA in the company account. Start at `DEPLOYER.md` when configuring without changing code: change only `deployment/production.json`, GitLab CI settings/variables, and `eval/company/evaluation_set.json` + `eval/company/pass_marks.json` (created only in the company copy). Stop and report if code must change. An agent assisting the Owner may prepare files, run read-only checks and draft evaluation candidates, but a person must settle the 11 items in Prepare, approve each deploy diff, handle tokens (never read, print or store a token as an agent), approve evaluation cases/pass marks and decide when to open access.

## Picking work

The Owner gives each ticket; its **Done when** list is the completion check. Without a ticket, build nothing. Record what changed and why in the commit message. To read a legacy `D-` id, run `git log --all --oneline -- docs/decision-log.md` and `git show <commit>^:docs/decision-log.md` on the commit that deleted it.

## Where to look

- **Architecture & code:** `docs/system/system-map.md`, `docs/system/code.md`, `docs/when-you-change-something.md` (which pages and checks change with code).
- **Terms & decisions:** `GLOSSARY.md` (respect _Avoid_ lists), `docs/current-decisions.md`, `docs/adr/` (ADRs override prose; create from `docs/adr/template.md`).
- **Deploy & operate:** `DEPLOYER.md` (company account), `docs/deploy-dev-from-a-laptop.md` and `docs/new-dev-account.md` (dev only), `docs/ci-pipeline.md`, `docs/RUNBOOK.md`, `docs/operations.md`, `docs/system/status-and-risks.md`.
- **Per-area rules** (read before editing that folder): `src/AGENTS.md`, `infra/AGENTS.md`, `ingestion/AGENTS.md`, `frontend/AGENTS.md`, `tests/AGENTS.md`, `eval/AGENTS.md`.

## Rules

1. **EU only.** Deploy stacks to `eu-west-1` only. Generation and Non-answer check use `eu.` inference profiles; Rerank uses a foundation model in `eu-central-1`; embeddings use a foundation model in `eu-west-1`. `assertEuModelArn` (`infra/config.ts`) rejects other geographies.
2. **Models are configuration.** Read model ARNs from CDK context (`modelArn`, `nonAnswerCheckModelArn`, `embeddingModelArn`, `rerankerModelArn`); hardcode no model ID in code. `embeddingModelArn` is required and has no code default.
3. **Layering.** No AWS SDK or CDK imports in `src/core`, `src/modules` or `ingestion/core` (production files). In `src/`, AWS SDK imports live only in `src/implementations/**`, `src/modules` imports nothing from `src/implementations`, and `src/compose.ts` is the 1 wiring file. `infra/` and `scripts/` use `import type` only from `src/` (shared values live in `contracts/`). Run `pnpm run check`, not just `pnpm run lint`, because `tests/architecture/no-aws-in-core.architecture.test.ts` checks module-to-implementation and infra-to-src directions.
4. **Errors are values (query code).** In the query Lambda (`src/`), fallible interfaces return `Result` with discriminated unions in `src/core/errors/errors.ts`; `FreshnessCheck.readIndex` is the 1 exception (returns `IndexRead` and records `indexReadError` in the audit log). Ingestion intentionally throws named error classes so Step Functions routes them by name (`ingestion/AGENTS.md`).
5. **1 answer check.** Every answer path ends in `AnswerPolicy.finalise`, the only grounding check, passing source, query and answer together. No answer path runs an agentic loop without evidence and a new ADR.
6. **Cost.** The cost cap is org-wide (`user:project$rag-system` budget filter, no per-team cost logic); cost-reducing options win ties. Daily cap flows `dailyCap` → `DAILY_CAP` (`contracts/query-settings.ts`).
7. **Corpus.** Index only employee-readable configured `gitlabProjects` and `confluenceSpaces`. Ingestion writes only changed content (SHA check) and deletes removed documents through `ingestion/core/scope-run.ts`. No document-level ACL, no Jira source.
8. **Access.** `apiProtection` (`infra/api-protection.ts`) has 2 modes: `none` (default, ADR-0020) and `secret-header` (`x-rag-shared-secret`, follow-ups bound to `x-rag-user`). Answered requests refuse when the audit write fails; rejected requests log best effort. No IP allowlist.
9. **Tests are author-owned.** Make code meet the tests. `*.architecture.test.ts` encode architecture rules and change only with an ADR (edits touching only import lines or comments while preserving the asserted rule need no ADR).
10. **Fact-check.** Ground claims in command output, an ADR or official docs. List unproven claims under "Claims we have not verified" in `docs/system/status-and-risks.md`. Treat an empty grep as a question: verify pattern and file set.
11. **A library must remove more code than it adds.** Ask the Owner before adding a dependency (ADR-0014).
12. **No custom-resource Knowledge Base.** Declare every Bedrock Knowledge Base as native `AWS::Bedrock::KnowledgeBase` (ADR-0028).

## Cannot change in place

- Changing Knowledge Base chunking (`SEMANTIC`, 512 tokens, buffer 1, breakpoint 95, ADR-0021), vector index dimension, metric or `nonFilterableMetadataKeys` replaces the data source or index and fails with 409 on the fixed Knowledge Base name. A chunking change must also change the data source name suffix (now `-sem`).
- S3 Vectors caps Bedrock Knowledge Base custom metadata at 1 KB and 35 keys per vector. Over 35 keys alarms (`KbIngestionFailure`), while metadata over 1 KB is skipped silently with no alarm; the importer holds back documents at 921 bytes.

## Workflow for a ticket

1. Write a failing test encoding the ticket's **Done when**; verify it fails for the intended reason.
2. Implement the smallest change inside the ticket; verify the new test passes.
3. Run the green checkpoint below (all 3 exit 0, with the vitest test count recorded; frontend changes also run the frontend line).
4. Record what changed and why in the commit message, and add or update an ADR whenever you change an architectural decision or an `*.architecture.test.ts` rule.

## Commands

Start on a new machine with the toolchain check:
```bash
./scripts/toolchain-check.sh
```
Call scripts as `pnpm run <name>` (pnpm built-ins such as `pnpm deploy` shadow same-named scripts).

Green checkpoint, all 3, one at a time (not parallel-safe):
```bash
pnpm run check            # biome format:check, tsc, biome lint, mermaid lint, vitest, cdk synth
pnpm run lint:cfn         # cfn-lint over default, configured and protected-eval templates (eu-west-1)
zensical build --strict   # checks links inside docs/ (tests/docs-site-links.test.ts checks nav, home and non-docs Markdown; tests/doc-cited-paths.test.ts checks cited repo paths)
```
Frontend changes: `cd frontend && pnpm run format:check && pnpm run lint && pnpm run typecheck && pnpm run test && pnpm run pack:check` (or `pnpm run check:all` from root once both workspaces and `requirements.txt` are installed).

Gotchas:
- Read the vitest **test count** ("no tests" means a broken install: run `pnpm install --frozen-lockfile`).
- Shell is zsh (`$var` does not word-split; use arrays or `${=var}`).
- `RagDocsStack` requires `--context docsStack=true`. Chat runs only inside Backstage.
- Laptops deploy dev only via `./scripts/deploy-dev.sh` (preview without `--deploy`); production runs only in GitLab CI behind manual approval.

All pages: [docs home][home].

[home]: docs/index.md
