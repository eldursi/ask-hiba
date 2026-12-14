# Redundancy and deletion review

This review looked for code, tests, docs and assets that repeat each other, and for files we can delete. A copy is harmful when 2 copies can drift apart and cause a bug that no test catches. A copy is deliberate when a rule or a build needs it.

## What we did with it

- **The 3 high findings and the allowlist file names are fixed.** The Corpus bucket prefixes, the allowlist file names and the ingestion Lambda setting names now live in `contracts/`, and both `infra/` and `ingestion/` import them. `tests/one-home-constants.test.ts` fails on a new copy. The Backstage plugins keep their own header names, because each plugin must install on its own, and `tests/backstage-plugin-wire-contract.test.ts` compares them with the contracts.
- **The 11 "delete" candidates are deleted**, with the duplicate unknown-mode test, the 2 unused key builders and the unused test helpers.
- **Of the "ask the owner" candidates**, the deck backups, the ingestion-redesign records, the 3 finished feature specs and the spike in `.scratch/` are deleted. The ingestion-redesign spec and its research notes stay. The archive folder, the research notes and ADR-0023 are deleted, with the decision-log entries that later entries replace. The facts that live pages need are now written in those pages.
- **The other medium and low findings are open.** The text below is the review as written.

## Summary

- 20 redundancy findings: 3 high, 5 medium, 12 low. 4 more pairs are deliberate and stay.
- 29 deletion candidates: 11 delete, 9 ask the owner, 9 keep.
- The harmful duplication sits where infra and the ingestion Lambdas share a value without `contracts/`. The 3 shared values are the S3 corpus layout, the ingestion env var names and the allowlist file names. The Backstage plugins also repeat the 3 header names with no test against `contracts/http-headers.ts`. A rename on one side passes every unit test and then fails in AWS (IAM AccessDenied, a missing env var at cold start, or a 403 on every request).
- The largest dead weight is local and untracked: `cdk.out/` (240 MB), `site/` (21 MB), `.cache/` (14 MB), and 7 Python-era folders under `ingestion/` that hold only `.pyc` files. The largest tracked dead weight is 9.0 MB of old deck PDFs in 5 backup folders and 3.8 MB of diagram PNGs that no page shows.
- Side findings (not redundancy, found on the way):
  - The appendix slide uses `<EuDataMap>` (`presentation/slidev/sections/appendix.md:91`), but no `EuDataMap.vue` and no `europe-map.json` exist. Git has no record of either file.
  - ADRs 0024 to 0026 were missing from the `mkdocs.yml` nav.

Terms used below:
- A *contract* is a file in `contracts/` that both sides of a boundary import or test against.
- A *one-home test* is `tests/one-home-constants.test.ts`, which fails when a listed literal comes back in a second file.

## Section 1. Redundancy findings, ranked by harm

### High

**R1. The S3 corpus layout lives in infra and in ingestion separately.** Harmful.
- What: the prefixes `gitlab/`, `confluence/` and `ingestion-state/<source>/` decide where the importers write. The same prefixes decide what the importer IAM policy allows and what the KB data sources read.
- Where:
  - `ingestion/core/state.ts:68` (`STATE_ROOT = 'ingestion-state/'`) and `ingestion/core/state.ts:88` (`${source}/${scope}/`)
  - `infra/config.ts:68-69` (`CORPUS_PREFIX`, `CONFLUENCE_PREFIX`)
  - `infra/constructs/source-import-construct.ts:37,44` (`'ingestion-state/gitlab/*'`, `'ingestion-state/confluence/*'` in `objectKeyPatterns`)
  - `infra/constructs/cleanup-source-construct.ts:39` (`` `ingestion-state/${props.source}/` ``)
  - Plus 2 dead copies: `ingestion/core/gitlab-content.ts:8,98` (`S3_PREFIX`, `s3KeyFor`) and `ingestion/core/confluence-content.ts:9,38` (`PAGE_PREFIX`, `pageKey`). Only tests call them (`ingestion/tests/content.test.ts:95`, `ingestion/tests/confluence-content.test.ts:31`). Production builds keys with `documentKey` in `state.ts`.
- Why harmful: a layout change on one side passes both sides' unit tests. The importer then gets AccessDenied, or the KB indexes the state files. AGENTS.md says a value both sides share lives in `contracts/`. The architecture test enforces this only for `src/` (`tests/architecture/no-aws-in-core.architecture.test.ts:98-104`), so it does not see this case.
- Fix:
  1. Put the 3 prefixes in `contracts/runtime-constants.ts` and import them on both sides.
  2. Add the old literals to `tests/one-home-constants.test.ts`.
  3. Delete `s3KeyFor`, `pageKey`, `S3_PREFIX`, `PAGE_PREFIX` and their 2 tests.

**R2. The Backstage plugins repeat the header names, with no test against the contract.** Harmful.
- What: `x-rag-shared-secret`, `x-rag-session-id`, `x-rag-user`.
- Where:
  - `contracts/http-headers.ts:8,12,17` (home)
  - `frontend/packages/backstage-plugin-rag-backend/src/router.ts:12,18,20`
  - `frontend/packages/backstage-plugin-rag/src/chat/client.ts:110`
  - The exemption note in `tests/one-home-constants.test.ts:33`
- Evidence: `git grep http-headers -- tests frontend` finds only `tests/one-home-constants.test.ts` and `tests/serving-route-contract.test.ts`, and neither reads the plugin files. The same gap covers the error kinds the backend plugin emits (`router.ts:53,58,74`: `serving/unexpected`, `retrieval/timeout`, `request/rate-limited`). No backend plugin test reads `contracts/query-response.contract.json`.
- Why harmful: the frontend is its own workspace, so the copy itself is deliberate (`contracts/http-headers.ts:4-5`). The missing check is the problem. In `secret-header` mode, renaming the header in `contracts/` turns every request into a 403, and every test stays green.
- Fix: add a root test that reads `router.ts` and `client.ts` as text, the way `tests/wire-contract-frontend.test.ts` reads `client.ts`. The test compares the header literals with `contracts/http-headers.ts` and the error kinds with `errorKinds`.

**R3. The ingestion Lambda env var names have no contract.** Harmful.
- What: names such as `SYSTEM_STATE_TABLE_NAME`, `SOURCE_NAME`, `S3_BUCKET`, `DATA_SOURCES`, `KNOWLEDGE_BASE_ID`, `STATE_MACHINE_ARN`, `METRIC_NAMESPACE`, `IMPORT_OWNERSHIP_SECONDS` and `DRAIN_SECONDS`.
- Where:
  - Writers: `infra/constructs/source-import-construct.ts:78-79`, `infra/constructs/cleanup-source-construct.ts:32-34`, `infra/constructs/index-source-construct.ts:76,88,222`.
  - Readers: `ingestion/handlers/cleanup-removed-content.ts:39,48,49`, `ingestion/handlers/accept-index-request.ts:66-76`, `ingestion/handlers/finalise-index.ts:114-117`, `ingestion/handlers/index-consumer.ts:71`.
  - Hand-copied test envs: `ingestion/tests/lambda-entry-points-import.test.ts:3,15` ("exactly the variables the construct sets").
- Why harmful: the query Lambda has `contracts/query-settings.ts` and `tests/architecture/env-contract.architecture.test.ts`. The ingestion Lambdas have neither. A renamed variable throws `missing required env var` at cold start, and only a deploy shows it.
- Fix: a small contract per ingestion Lambda: a list of names in `contracts/`. The constructs and handlers both import it, or a test compares the synthesized env of each `ingestionFunction` with the names each handler reads.

### Medium

**R4. The allowlist file names live on both sides.** Harmful.
- Where: `ingestion/handlers/config.ts:7-8` (`ALLOWED_PROJECTS_FILE`, `ALLOWED_SPACES_FILE`), `infra/constructs/source-import-construct.ts:35,42` and `infra/constructs/cleanup-source-construct.ts:24`. Infra also repeats the names itself in 2 constructs.
- Why harmful: `tests/export-allowlist-synth.test.ts:90-105` pins only the infra side, with its own literals. A rename in ingestion alone fails at cold start (`loadAllowlist`), which is the trust boundary of ADR-0010.
- Fix: move both names to `contracts/runtime-constants.ts`.

**R5. Docs repeat the same numbers in 8 to 11 pages, with no drift check.** Harmful.
- What, with the pages found by `git grep -l -E` (excluding archive, research, decision log, deck):
  - Ownership expiry 45,000 s and 86,400 s: 8 pages (`docs/04_domain_model.md`, `docs/RUNBOOK.md`, ADR-0022, `docs/system/{architecture,diagrams,failure-modes,non-functional-requirements}.md`, `infra/AGENTS.md`).
  - Metadata hold-back at 921 bytes: 10 pages.
  - Stage throttle burst 10: 9 pages.
  - Grounding threshold 0.6: 11 pages.
  - Import duration alarm 840 s: 6 pages.
- Evidence: `tests/doc-drift.test.ts` checks only the sync hours (line 16) and the CI job list (line 46).
- Fix: keep each number on 1 home page and link to it from the others, or extend `doc-drift.test.ts` with these 5 numbers read from `SYNC_TIMING`, `STAGE_THROTTLE_BURST` and the metadata limits.

**R6. The secret-loading commands are copied between 2 deploy pages.** Harmful (security-relevant).
- Where: `DEPLOYER.md:443-455` and `docs/13_connecting_data_sources.md:261-275` (the same `describe-stack-resources`, `noclobber` write of `cf.json` and `put-secret-value` lines). The state-machine lookups also repeat: `DEPLOYER.md:557,559`, `docs/deploy-dev-from-a-laptop.md:314,316`, `docs/RUNBOOK.md:906,940`.
- Why harmful: a fix to the safe-write pattern (`.gitignore` names `gl.json` and `cf.json` because of these steps) must reach both pages.
- Fix: keep the commands in `13_connecting_data_sources.md` and link to it from `DEPLOYER.md`. The other option is a `--8<--` snippet include, which the site already uses for `docs/deployer-guide.md`.

**R7. Ingestion builds its AWS clients in 3 places, with 2 region policies.** Harmful (low impact).
- Where:
  - `ingestion/aws/clients.ts:10-16` passes no region (the SDK reads the Lambda env).
  - `ingestion/handlers/run-import.ts:48-55` and `ingestion/handlers/cleanup-removed-content.ts:82-84` build S3 and DynamoDB clients with `env.AWS_REGION || DEFAULT_REGION`.
  - The eu-west-1 literal also sits in `src/implementations/aws-client-config.ts:5` (`AWS_REGION`), `infra/config.ts:5` (`ENV`), `ingestion/handlers/run-import.ts:48` and `eval/score.ts:64`, `eval/draft-evaluation-set.ts:425`, `eval/agentcore-judges.ts:201`, `eval/run_live_eval.mjs:39`.
- Why harmful: 2 rules for 1 fact inside 1 package. Rule 1 holds today because the stack pins the Region.
- Fix: 1 client factory in `ingestion/aws/clients.ts`, used by all 7 handlers.

**R8. The apiProtection unknown-mode test exists twice.** Harmful only as maintenance cost.
- Where: `tests/api-protection.test.ts:17-18` and `tests/query-api-construct-required.test.ts:40-43`. Both call `synthRetrieval({ apiProtection: 'iam' })` and match `allowed: none`.
- The hint is partly wrong: `tests/architecture/query-api.architecture.test.ts` does not test the mode. Its line 57 tests `dailyCap`.
- Fix: delete the `describe('QueryApiConstruct apiProtection')` block and update the header comment of `query-api-construct-required.test.ts:1-2`.

### Low

**R9. The model Region rules have 2 implementations, and the tests reach them through 2 entry points.** Partly deliberate.
- `assertEuModelArn` (`infra/config.ts:88`) is 1 function. `tests/model-config.test.ts:40` tests it through CDK context, and `tests/deployment-config.test.ts:168,195` tests it through `parseDeploymentConfig`. That is deliberate: there are 2 entry points.
- The rule "a foundation model must be in eu-west-1" is written twice, in `infra/config.ts:101` and `infra/model-region-check.ts:63`.
- The reranker rule differs between the 2 files:
  - `infra/deployment-config.ts:178` requires `eu-central-1`.
  - `infra/model-region-check.ts:63` lets a reranker sit in any of the 6 `EU_INFERENCE_REGIONS`.
- `deploy:review` runs both, so the stricter rule wins. The 2 rules can still diverge. `tests/model-region-check-cli.test.ts` tests the CLI wiring, not the rule again.
- Fix: let `model-region-check.ts` use `RERANK_REGION` and `parseEmbeddingModelArn`.

**R10. `SendClient` and `AwsSendClient` are the same interface.**
- Where: `ingestion/aws/send-client.ts:4-6` and `src/implementations/aws-send-client.ts:4-6`. Only the optional `abortSignal` differs.
- No rule forbids sharing, but the 2 Lambdas are separate packages. Deliberate-or-harmless. Keep, or move to `contracts/`.

**R11. Infra imports a value from ingestion.**
- Where: `infra/constructs/sync-timing.ts:8` imports `TRANSIENT_ERROR_NAME` from `ingestion/aws/transient.ts:14`.
- The module is pure (it has no imports), so synth loads no SDK. The value is still a shared value outside `contracts/`, and the architecture rule (`no-aws-in-core.architecture.test.ts:98-104`) only scans imports from `src/`.
- Fix: move it to `contracts/runtime-constants.ts`.

**R12. AWS error-name lists repeat in 4 files.**
- Where: `ingestion/aws/transient.ts:17-22`, `ingestion/handlers/finalise-index.ts:28`, `src/implementations/dynamo/dynamo-cost-guard.ts:24`, `infra/constructs/sync-timing.ts:89-116`.
- Each list serves a different retry decision, and the Step Functions lists need `Service.` prefixes. Deliberate. Keep.

**R13. The Python-parity date parsers repeat helpers.**
- Where: `ingestion/core/iso-date.ts` (237 lines, a port of CPython `_datetimemodule.c`) and `ingestion/core/http-date.ts` (112 lines). Each has its own `isLeap` (`iso-date.ts:37`, `http-date.ts:94`) and month-length table.
- The parity was a deliberate ticket (22, item 10 and 12). The owner's later rule says ingestion is a redesign and Python is only the requirements reference.
- Ask the owner whether CPython-exact date parsing is still a requirement. If not, `Date.parse` plus a small ISO check replaces 349 lines.

**R14. `isObject` and `isRecord` exist 3 times.**
- Where: `ingestion/core/metadata.ts:70`, `ingestion/core/state.ts:120`, `frontend/packages/backstage-plugin-rag/src/chat/client.ts:174`.
- The 2 ingestion copies can share 1 helper. Low.

**R15. The AWS icon set exists twice.**
- 15 SVGs in `docs/assets/diagrams/aws-icons/` and `presentation/slidev/public/aws-icons/` are byte-identical (`cmp`).
- Slidev serves `public/`, and the Python builders read `docs/assets/diagrams/aws-icons/` (`poster.py:17`, `build_sync_architecture.py:19`).
- The copy is deliberate. It is harmless: icons do not drift into bugs. 3 docs icons have no user (see Section 2).

**R16. `ui-answer.png` exists twice.**
- `docs/assets/slides/ui-answer.png` and `presentation/slidev/public/ui-answer.png` are identical (`cmp`).
- `presentation/slidev/scripts/docs-images.mjs:117` copies the deck file into the docs, but `presentation/slidev/README.md:92` says the deck does not show it.
- Deliberate, but the deck copy has no job besides being copied. See Section 2.

**R17. The frontend contract tests overlap.**
- `frontend/packages/backstage-plugin-rag/test/contract.test.tsx:50` checks that the cap and pause kinds exist in the contract.
- `test/chat/contract.test.ts:70` checks that the whole kind set equals the contract, which covers the first check.
- The index-field checks (`contract.test.tsx:46` and `chat/contract.test.ts:64`) test the fixture and the constant, which are 2 different things. Low.

**R18. `speaker-notes.md` is a generated copy of the slide notes (2,155 lines).**
- `presentation/slidev/scripts/speaker-notes.py` writes it from `sections/*.md`. Nothing checks that it is current.
- Deliberate. Low.

**R19. `sample-confluence/bodies/` repeats `sample-confluence/corpus/`.**
- The 10 bodies reappear, wrapped in a page header, in `corpus/<SPACE>/<id>.html`. All 10 differ from their corpus copy (`cmp`).
- `sample-confluence/README.md` says no generator links them. No code reads `bodies/` or `pages.json` (`git grep -E "pages\.json|bodies"` finds only unrelated comments).
- Low. See Section 2.

**R20. TypeScript comments still name the Python twins.**
- 45 lines in TypeScript files name a Python test or file, for example "Twin of test_retry.py" (`ingestion/tests/retry.test.ts:1`). One comment calls a TypeScript file "the Python half" (`tests/document-metadata-contract.test.ts:1-2`, `src/implementations/dynamo/source-record.contract.test.ts:1`).
- Evidence: `git grep -nE "Twin of test_|test_[a-z_]+\.py|\.py:[0-9]"` finds 45 lines.
- No code effect, but the comments point at files that no longer exist. Low.

### Deliberate pairs that stay

- The contract halves are designed so that both sides test against 1 JSON file:
  - `src/implementations/dynamo/source-record.contract.test.ts` and `ingestion/tests/source-record.test.ts` test against `contracts/source-record.contract.json`.
  - `tests/document-metadata-contract.test.ts` and `ingestion/tests/document-metadata-contract.test.ts` test against `contracts/document-metadata.contract.json`.
- `NON_FILTERABLE_METADATA_KEYS` keeps its literals because it cannot change in place (`tests/one-home-constants.test.ts:21-22`).
- The fakes in `src/implementations/fake/` are used only by tests. `tests/architecture/interface-fake-coverage.architecture.test.ts` requires them.
- The 3 include-wrapper pages (`docs/glossary.md`, `docs/agent-rules.md`, `docs/deployer-guide.md`) publish root files into the docs site with `--8<--`.

## Section 2. Deletion candidates

"Local" means the file is untracked and ignored, so deleting it changes nothing in git.

| Path | Why it looks removable | Evidence | What breaks if deleted | Verdict |
|---|---|---|---|---|
| `ingestion/accept_index_request/`, `cleanup_removed_content/`, `common/`, `confluence_import/`, `finalise_index/`, `gitlab_import/`, `index_consumer/` (local) | Python-era folders; ADR-0025 moved ingestion to TypeScript | `find` shows only `__pycache__/*.cpython-314.pyc`; `git status --ignored` lists them as ignored by `.gitignore` `__pycache__/` and `*.pyc`; 0 tracked files | Nothing. `tests/no-python-ingestion.test.ts` checks `.py`, not `.pyc` | delete |
| `ingestion/tests/__pycache__/`, `ingestion/tests/support/__pycache__/` (local, 780 KB) | Bytecode of deleted Python tests (`test_checkpoint.cpython-314.pyc`, and others) | Ignored; no `.py` sources exist | Nothing | delete |
| `scripts/__pycache__/`, `docs/assets/diagrams/__pycache__/` (local) | Bytecode | Ignored; Python rebuilds it on the next run of `poster.py` | Nothing | delete |
| `cdk.out/` (local, 240 MB), `site/` (21 MB), `.cache/` (14 MB, zensical cache with its own `.gitignore`), `presentation/slidev/dist/` (3.9 MB), `.playwright-mcp/` (1.2 MB) | Build output and tool output | Ignored by `.gitignore` or `.git/info/exclude`; `pnpm run synth`, `zensical build` and `slidev build` recreate them | Nothing; the next build recreates them | delete |
| `.claude/settings.json` entries `Bash(./scripts/doctor.sh)`, `Bash(python3 -m unittest *)`, `Bash(cd eval && python3 -m unittest *)`, `Bash(mkdocs build --strict)` | Stale permissions | `scripts/doctor.sh` does not exist (`git ls-files scripts`); the repo has no Python tests (`git ls-files '*.py'` lists only diagram, deck and scratch scripts); the docs build is `zensical build --strict` (AGENTS.md, `.gitlab-ci.yml` job `documentation`) | Nothing. Edit the file, do not delete it: its hook runs `block-non-dev-deploy.sh` | delete (the 4 entries) |
| `presentation/slidev/backup/`, `backup-0112/`, `backup-13.10/`, `backup-14.25/`, `latest/` (9.0 MB tracked: 5 PDFs, 1 old `slides-2026-12-01.md`, 1 `style-2026-12-01.css`) | Old deck copies | `git grep -E "backup-0112\|backup-13\.10\|backup-14\.25\|slidev/latest\|backup/(slides\|style\|rag)"` finds nothing tracked, only ignored `.claude/` reports; `.claude/reports/presentation-handoff-2026-12-01.md:59` calls `latest/` stale | Nothing builds from them; git history keeps them | ask (deck history is the owner's) |
| `docs/assets/diagrams/answer-generation.png`, `sync-architecture.png`, `sync-import.png`, `sync-index.png` (3.8 MB) | Screenshot copies of the SVGs | `git grep -E "(answer-generation\|sync-index\|sync-import\|sync-architecture)\.png"` finds only the comment `build_sync_architecture.py:7`; every page embeds the `.svg` | Nothing in the docs site; regenerating them needs the Playwright command in the builder comment | delete |
| `docs/assets/diagrams/aws-icons/AmazonCloudWatchAlarm.svg`, `AmazonDynamoDBStream.svg`, `AmazonSimpleStorageService.svg` | Icons no builder uses | Whole-word name search over the tracked files under `docs/assets/diagrams` (script `iconref.py`): 0 hits each | Nothing | delete |
| `presentation/slidev/public/ui-answer.png` | The deck does not show it (`presentation/slidev/README.md:92`); identical to the docs copy | `cmp` same; only `scripts/docs-images.mjs:117` reads it | `docs-images.mjs` fails until line 117 goes; README lines 92 and 129 need an edit | ask (deck tooling) |
| `presentation/slidev/scripts/europe-map.py` | It writes `components/anim/europe-map.json` for `EuDataMap.vue`, and neither file exists | `ls components/anim` has no such files; `git log --diff-filter=D` finds no deletion of them | Nothing builds from it. The appendix slide (`sections/appendix.md:91`) already uses the missing component: fix or drop that slide first | ask |
| `ingestion/core/gitlab-content.ts` `S3_PREFIX` (line 8), `s3KeyFor` (line 98); `ingestion/core/confluence-content.ts` `PAGE_PREFIX` (line 9), `pageKey` (line 38); their tests `ingestion/tests/content.test.ts:95`, `ingestion/tests/confluence-content.test.ts:31` | Old key builders from the port; production uses `documentKey` (`ingestion/core/state.ts:94`) | Export scan (`deadexports.py`): callers only in the 2 tests; `S3_PREFIX` and `PAGE_PREFIX` have 1 use each, inside these functions | The 2 test cases; nothing in production | delete |
| `ingestion/tests/support/docs.ts` `gitlabDoc`, `GitLabDocOptions`; `ingestion/tests/support/gitlab-api.ts:122` `SourceOf` | Test helpers nobody calls | Whole-word search over all tracked code: only the definition | Nothing | delete |
| `tests/query-api-construct-required.test.ts:40-44` | Duplicate test (R8) | Same call and assertion as `tests/api-protection.test.ts:17-18` | Nothing; the mode stays covered | delete |
| `.scratch/ingestion-redesign/records/16-quality-gate.md`, `17-…`, `18-…`, `19-…`, `22-parity-fixes.md`, `23-review-fixes.md` | `Status: done` | AGENTS.md "Delete a ticket once it is done"; `git grep -F "ingestion-redesign/records"` outside `.scratch` finds nothing | Nothing | delete |
| `.scratch/ingestion-redesign/records/24-dev-proof.md`, `audit-python-vs-ts-2026-12-04.md`, `codex-parity-2026-12-04.md` | Dated records of finished work, no status line | No reference outside `.scratch` | Nothing | ask |
| `.scratch/ingestion-redesign/spec.md`, `requirements.md`, `research-change-state.md`, `research-gitlab-file-date.md`, `state-design-options.md` | The redesign is built | No path reference outside `.scratch`, but code comments cite their ids ("spec 2.2", "RQ-113", "DR-4", for example `ingestion/core/state.ts`, `tests/architecture/ingestion-env.architecture.test.ts:1`) | Those comment cross-references | ask |
| `.scratch/ingestion-typescript/spec.md`, `.scratch/eval-typescript/spec.md`, `.scratch/conversation-window/spec.md` | The features exist (TypeScript ingestion, TypeScript eval, `conversationWindowTurns`) | Only `docs/decision-log.md` names them | Decision-log mentions become dead paths (plain text, not links: not checked) | ask |
| `.scratch/architecture-review-2026-11/spike-82/` (`spike.py`, `score.mts`, `results.json`) | Finished spike | Only `docs/decision-log.md` names it | Same as above | ask |
| `sample-confluence/bodies/` (10 files), `sample-confluence/pages.json` | No code reads them; `corpus/` is the copy the tests read | `git grep -E "pages\.json\|bodies"` over infra, tests, ingestion and scripts finds only unrelated comments; the tests read `corpus/` (`tests/evaluation-set-corpus.test.ts:11`, `ingestion/tests/metadata-size-budget.test.ts:12`) | The README "Files" list; the human source for editing `corpus/` | ask |
| The archive folder (8 files, including the DynamoDB cutover record) | Closed decisions and a finished migration record; greenfield needs no migration notes | `mkdocs.yml` nav lists 6; `docs/decision-log.md` links to them | The nav entries and links fail `zensical build --strict` until the links and nav entries go too | ask |
| `.python-version` | Looked Python-era | Python 3.14 still runs zensical (CI `python:3.14`), the 5 diagram builders and 2 deck scripts | pyenv picks another Python locally | keep |
| `requirements-docs.txt` | Looked Python-era | `.gitlab-ci.yml` job `documentation` installs it | The CI docs job | keep |
| `mkdocs.yml` | The builder is zensical | zensical reads `mkdocs.yml`; the nav and snippets live there | The docs site | keep |
| `docs/glossary.md`, `docs/agent-rules.md`, `docs/deployer-guide.md` | Include wrappers only (1 to 9 lines) | `--8<--` includes of `GLOSSARY.md`, `AGENTS.md`, `DEPLOYER.md`; all 3 are in the nav | The 3 root files disappear from the docs site | keep |
| `scripts/try-it.sh`, `scripts/README-try-it.md` | No package.json script | Named in `infra/AGENTS.md` and `docs/deploy-dev-from-a-laptop.md`; owner-requested wizard (decision log line 1540) | The documented dev walkthrough | keep |
| `docs/assets/diagrams/build_answer_generation.py`, `build_sync_import.py`, `build_sync_index.py` | Not named by any file | They write the 3 SVGs that `docs/system/architecture.md:717,783,787` and `diagrams.md` embed | Regenerating the SVGs | keep |
| `presentation/slidev/reference/owner-images/` (26 PNGs) | No slide shows them | `presentation/slidev/owner-feedback.md:8,60,151` and section notes cite them as the owner's reference pictures | Owner feedback references | keep |
| `eval/fixtures/*` | Looked like stale copies of `eval/evaluation_set.json` and `eval/pass_marks.json` | They differ (`cmp`); used by `eval/score.test.ts` and the CI `eval-gate` job | The eval gate | keep |
| About 170 `export` keywords on names only their own file uses (Props interfaces, local constants) | Unneeded exports, not dead code | `deadexports.py`: name used only in the defining file | Nothing, but this is a style change, not a deletion | keep (mention only) |

## Section 3. What I did not check

- Runtime behaviour. I ran no tests, no synth and no docs build. "What breaks" comes from reading references, not from running the build after a deletion.
- Exports reached only through a dynamic path (a construct `ENTRY` string, `import()` with a computed path). The export scan is a text search, so it misses those, and it can also miss a re-export through `index.ts` that a package consumer imports.
- Repetition between doc pages when the wording differs. I checked identical lines (over 90 characters) and 12 numeric facts. I did not compare whole sections across `system-map`, `architecture`, `code-tour`, the journey pages, `failure-modes` and `RUNBOOK`.
- `presentation/slidev/components/anim/*.vue` for dead code inside components. I only checked that each component is used somewhere.
- The `.claude/` working folders (archive, backups, reports and the others). They are the owner's ignored working files, and I did not judge them.
- `frontend/node_modules`, `node_modules` and the lock files.
- Whether `tests/removed-features.test.ts`, `tests/no-python-*.test.ts` and similar "stays removed" tests still earn their place in a greenfield repo.
- The 8 research notes in the nav: I did not judge whether each one was still current.
- `bruno/` requests against the current API.
