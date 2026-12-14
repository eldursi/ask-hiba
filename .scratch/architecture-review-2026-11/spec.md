# Spec: architecture review 2026-11 — simpler, cheaper, measurable, ready for go-live

Status: the 2026-11 review plan; status lives in each ticket. Most tickets are done and deleted. On 2026-11-26 no ticket is open to a builder: 14, 21 and 42 wait on ticket 88 (the owner's golden set). The sync runs at 03:00 and 12:00 UTC; "nightly" below means that schedule.

Evidence and rationale: `docs/plans/architecture-review-2026-11-plan.md` (rows R0–R27). Tickets: `issues/` in this folder, numbered; build order follows the
`Blocked by` lines.

## Problem Statement

Historical, as of 2026-11-18; see D-109, D-126 and D-128.

Colleagues will ask questions inside the company Backstage portal and expect a cited answer from
approved GitLab Markdown and Confluence pages, or an honest Refusal. The system works in dev on a
11 sample pages, but it is not ready for real use:

- **Cost is not under real control.** The tag-scoped daily budget probably never sees model spend,
  there is no monthly budget or anomaly alert, and answer length and temperature are not set.
- **One broken file or repo ages the whole index.** A single unreadable file withholds the Source
  Watermark, and after 28 hours every question is refused.
- **Sync does not scale.** Every run walks every repo and downloads every Markdown file and every
  Confluence page, only to find that almost nothing changed.
- **There are more moving parts than the job needs.** Each source has its own copy of the sync
  logic; a DynamoDB lease, a switched-off Jira tier and a switched-off attachment pipeline add code
  and risk without a user.
- **Ordinary questions skip the model.** A loose identifier pattern sends questions such as "read/write access" or "not UTF-8" to the exact lane, which returns a raw chunk, checks it against itself and does not count against the cap.
- **Confluence pages lose content.** Table cells run together, code blocks are dropped and link URLs vanish.
- **Answer quality is unmeasured and retrieval is basic.** Fixed 512-token chunks lose their
  headings, search is semantic only, there is no reranking, no calibrated evaluation, and the audit record lists only cited URIs,
  not what was retrieved or its scores.
- **Access and decisions have drifted.** The IP allowlist conflicts with Backstage-only access, the
  legacy stack still sets fail-open defaults, and several ADRs and facts are stale.
- **A fresh clone is not agent ready.** The plan itself is not committed; Claude Code reads a stale 29.9 KB CLAUDE.md instead of AGENTS.md; this machine's agent settings (with its paths and account id) are tracked while no shared settings or guardrail hooks exist; Python is not pinned; there is no doctor or preflight; and the new-account guide still describes the retired Bedrock Model access page.
- **Production go-live is unclear**, including the GitLab and Confluence credentials and how Backstage reaches the API.

## Solution

State on 2026-11-27. The review shipped in small slices. Each slice keeps the safety properties: Grounding,
Citation resolution, the cost cap, Tombstones and EU residency.

1. Spend is visible and bounded. Model spend goes through a tagged inference profile. A monthly
   budget sends early and forecast alerts. Temperature and output tokens are set.
2. Sync is cheap, and a failure stays local. 1 shared engine serves both sources. Sync reads only
   changes (GitLab commits, Confluence page versions) at 03:00 and 12:00 UTC. A bad document goes to
   quarantine. A bad project keeps its documents. Every answer shows the index age instead of a refusal.
3. Parts with no user are gone: the Jira tier, attachment extraction, the IP allowlist, the
   CloudFront web app and the per-file hash manifests.
4. Every question is generated, grounded and capped. The exact lookup and the related links are
   retired (D-268). Confluence pages are stored as rendered HTML (D-126).
5. The default answer path is Converse generation on hybrid retrieval (D-180). The query Lambda reads
   the S3 Vectors index itself: 1 `QueryVectors` call combines vector and keyword search.
   There is no rollback path (D-203). Follow-up questions use the `ConversationTable`.
6. Quality is measurable through the API: a golden set and the AgentCore built-in judges (D-155).
   The bars wait for the owner's golden set (ticket 88).
7. The repo is agent ready: 1 instruction file, a doctor, a deploy preflight and a new-account guide.
   The verified dev deploy in a new account is still open (ticket 00f).

## User Stories

1. As an employee, I want to ask a question in Backstage and get an answer with Citations, so that I can trust and check it.
2. As an employee, I want an honest Refusal when the docs do not support an answer, so that I am never misled.
3. As an employee, I want answers to keep working when one repo or space fails to sync, so that one team's problem does not block everyone.
4. As an employee, I want every answer to show when the index was last updated, so that I can judge how current it is.
5. As an employee, I want a visible warning when the index is older than expected, so that I check important answers at the source.
6. As an employee, I want answers phrased consistently for the same question, so that I trust the system.
7. As an employee, I want concise answers, so that I can read them quickly.
8. As an employee, I want a Citation to point at the section that supports the answer, so that I do not search a long file.
9. As an employee, I want exact identifiers declared in docs (such as a Jira key or feature flag) to keep finding their document, and ordinary questions never mistaken for identifiers, so that every question gets a generated, grounded answer.
10. As an employee, I want to ask a follow-up like "and in prod?" (if the owner confirms the need), so that I do not repeat context.
11. As an employee, I want a distinct message when the daily question cap is reached, so that I know it is not a fault.
12. As an employee, I want a distinct message when answering is paused by an operator, so that I understand why.
13. As an employee, I want error messages that make sense inside Backstage, so that I am not told to use a VPN.
14. As an employee, I want the chat to look native in Backstage, so that it feels part of the portal.
15. As an employee, I want to rate an answer up or down, so that the team can improve quality.
16. As the owner, I want model spend attributed to this project, so that the budget sees what generation costs.
17. As the owner, I want a monthly budget with alerts at 50%, 80% and 100% and a forecast alert, so that I hear about overspend early.
18. As the owner, I want anomaly detection on this project's spend, so that sudden jumps are flagged.
19. As the owner, I want the automatic stop tied to the monthly budget, so that a planned full re-index cannot switch the service off.
20. As the owner, I want a ceiling on output tokens per answer, so that a single answer cannot run up cost.
21. As the owner, I want the model chosen by measured quality and cost, so that I pay for the cheapest model that meets the bar.
22. As the owner, I want every model, guardrail and reranker call to stay in the EU, checked against the real destination regions, so that data residency holds.
23. As the owner, I want to switch models through configuration, so that new models need no code change.
24. As the owner, I want a Converse generation path behind a switch, so that any Bedrock model and EU reranking become possible.
25. As the owner, I want a rollback to today's generation path, so that an experiment can be undone quickly.
26. As the owner, I want a calibrated golden set with real bars, run through the API, so that every change is measured on what users get.
27. As the owner, I want evaluation to run on a schedule and in CI, so that regressions are caught.
28. As the owner, I want the grounding threshold calibrated from data, so that Refusals are neither too eager nor too lax.
29. As the owner, I want prompt-attack and content filters on questions and PII masking on output, so that obvious abuse is blocked.
30. As the owner, I want query rewriting and reranking kept only if they beat the baseline, so that accuracy improves without guesswork.
32. As the owner, I want the IP allowlist removed and the accepted risk of an unauthenticated API recorded in an ADR, so that the decision is explicit.
33. As the owner, I want the unused CloudFront web app, Jira tier and attachment pipeline removed, so that there is less to run and secure.
34. As the owner, I want features that do not earn their cost (the answerability judge, the exact-ID table) removed on evidence, so that the system stays small.
35. As the owner, I want a production go-live checklist with service-account credentials, so that the first production sync works and does not depend on one person.
36. As the owner, I want a data-flow inventory with location, retention, deletion and access for each data class, so that governance questions have answers.
37. As the owner, I want the ADRs and decision log corrected, so that agents and engineers act on true facts.
38. As an operator, I want a quarantined document to raise an alert naming the source, project and path, so that I can fix it.
39. As an operator, I want transient GitLab and Confluence errors retried with backoff and `Retry-After`, so that a single hiccup does not fail a run.
40. As an operator, I want a project that cannot be read to keep its documents and raise an alarm, so that nothing is wrongly Tombstoned.
41. As an operator, I want an unchanged GitLab project to cost two API calls, so that a nightly run stays fast with many repos.
42. As an operator, I want only changed Markdown files and changed Confluence pages fetched, so that syncs stay inside rate limits.
43. As an operator, I want the ingestion job to run every night even when nothing changed, so that a job that failed the night before heals itself at no embedding cost.
44. As an operator, I want two sync runs never to overlap, so that the index is never written by two runs at once.
45. As an operator, I want a dashboard and alarms for latency, Refusal rate, throttles and errors, so that I can see health at a glance.
46. As an operator, I want each question's retrieved documents, their scores where the generation path provides them, and Citations in the audit record, so that I can tell a retrieval failure from a generation failure.
47. As an operator, I want a stale index to alarm without blocking answers, so that I fix it while users keep working.
48. As an operator, I want the operator pause to remain a hard stop, so that withdrawn content can be stopped immediately.
49. As a developer, I want one ingestion engine with a small adapter per source, so that a fix is written once and a new source is one adapter.
50. As a developer, I want each source deployed as its own function with its own role, so that least privilege and failure isolation hold.
51. As a developer, I want one env-var contract shared by infrastructure and application, so that a missing setting fails a test, not production.
52. As a developer, I want `cdk synth` to produce the same stacks on every machine, so that CI and laptops agree.
53. As a developer, I want the query construct to have no legacy default engine and no cost-table fallback, so that a missing setting fails loudly.
54. As a developer, I want source files free of NUL bytes, so that ordinary search tools work.
55. As a developer, I want current dependencies, so that security fixes are available.
56. As a developer, I want the Backstage plugin to reuse one chat component, so that there is one UI to maintain.
57. As a developer, I want the response contract to pin every field, so that a renamed field fails a test.
58. As a developer, I want one agent instruction file, so that CLAUDE.md and AGENTS.md cannot disagree.
59. As a developer, I want every ticket to state its completion check, so that I never guess when it is done.
60. As an employee, I want Confluence tables, code blocks and links preserved, so that answers about ports, commands and runbooks are correct (Confluence is stored as rendered HTML, D-126).
61. As the owner, I want one grounding check per answer and every answered question counted against the cap, so that cost is predictable.
62. As a developer, I want generation behind one seam with two adapters, so that the Converse path and reranking are adapters, not branches inside retrieval.
63. As a developer, I want each new response field to change one module, so that the response and audit record cannot drift.
64. As a developer, I want one writer and one contract for the source record, so that Python, Step Functions and TypeScript cannot disagree about the watermark.
65. As a developer, I want display decisions made once in the chat core, so that a new field is not built twice.
66. As the owner, I want to clone the repo on a new computer and have a coding agent deploy dev to a new AWS account without guessing, so that setup does not depend on this laptop.
67. As an agent, I want one instruction file that every agent loads, so that Claude Code and Codex start from the same true facts.
68. As an agent, I want a doctor and a deploy preflight that print the fix for each failure, so that I can repair the environment myself.
69. As the owner, I want production deploy commands blocked for local agents, so that only CI can deploy production.
70. As the owner, I want the system fully built and verified on the builder machine before handoff, so that the deployer agent only configures and deploys.
71. As a deployer agent, I want a list of the files I may change and a rule to stop when code would need to change, so that I stay within my role.
72. As a principal engineer, I want each change backed by a test at a stable seam and each AWS claim backed by a source, so that the design survives review.

## Implementation Decisions

- **Two roles** (owner, 2026-11-18): the builder (this machine, with dev AWS access) implements every ticket, including the measurements and experiments that need the dev account and the golden set, and pushes. The deployer (a limited coding agent on another computer) only configures and deploys from a fresh clone, following the deploy guide and editing only the files it lists; it never builds features and stops to report when code would need to change (ticket 00f, the last ticket).
- **Owner decisions are inputs** (2026-11-18): data stays in the EU (eu-west-1 storage; Bedrock calls through `eu.` geographic inference profiles, which route only to EU regions); stay on Knowledge Base + S3 Vectors because it is cheaper; models are configuration; cost first; managed services preferred; no IP allowlist and no API authentication for now (accepted risk); a stale index answers and warns; nightly batch updates are enough; GitLab is gitlab.com.
- **Shared ingestion engine**: one engine owns the run summary, writing bodies and metadata files (unchanged bytes not rewritten), exact-index rows supplied by the adapter, Tombstones, fail-closed listing, completeness, quarantine, retries and the sync state. Each source is an adapter with two operations: list changes since the stored state, and fetch one document. One handler selects the adapter from the existing `SOURCE_NAME` setting; infrastructure deploys it once per source, each function with its own role, secret, prefix grants, timeout and alarm.
- **Change-only nightly sync**: GitLab reads each project's default branch and its HEAD SHA and compares them with the sync state (2 calls when unchanged), then uses the compare API with `straight=true` to get added, changed, renamed and deleted `.md` files and fetches only those (a rename is judged on its old and new path separately against the allowed prefixes); it falls back to a full tree walk when there is no stored SHA, the default branch changed, compare fails or `compare_timeout` is true. Confluence lists each space's current pages without bodies (REST v2, 250 per page), fetches pages whose version rose or whose space, parent or title changed, moves a page's object when it changes space, and Tombstones page ids that disappeared from every configured space. The sync state (GitLab: project → default branch, SHA, status, last good sync; Confluence: page id → version) replaces the per-file hash Manifest. No webhook: with nightly batching it adds a public route and a Premium dependency and no speed.
- **Error policy**: transient errors (5xx, 429, timeouts, resets) retry up to 4 attempts with full-jitter backoff from 1 s, capped at 20 s per wait, honouring `Retry-After` up to 60 s, within 180 s of retry time per run. Permanent errors (not UTF-8, over 1 MB) quarantine the document with its GitLab blob id or Confluence version and reason (re-fetched only when that changes, also during a fallback walk), and alarm through a metric filter. An unread document keeps its object and holds back its project's SHA, so the next run retries.
- **Per-project isolation**: a project or space that cannot be read keeps its documents, is marked `stale` with its last good sync, and alarms; the rest of the run completes and the Source Watermark advances.
- **No overlapping runs**: a DynamoDB lock in the shared engine stops 2 runs of 1 source. A workflow guard was rejected: `ListExecutions` is eventually consistent, so it cannot give mutual exclusion. 2 state machines run the sync (D-133): ExportAll exports the sources in parallel, and IngestAll runs 1 ingestion job at a time, because a Knowledge Base allows only 1. Ingestion completion is polled, because Bedrock emits no ingestion event.
- **Freshness**: the gate returns `available` or `blocked`; only the operator pause blocks (503). Every response carries `index: { updatedAt, stale, partial }`: the oldest Source Watermark, whether it exceeds `indexWarnAfterHours` (default 48), and whether any source recorded projects, spaces or documents it could not update. StartIngestionJob runs every night, even with no changes, so a failed job heals itself.
- **Model residency check at deploy**: every model, guardrail-profile and reranker ARN is resolved; its destination regions must all be in an allowed-regions constant that defaults to the European regions `eu.` profiles route to. Foundation-model ARNs must be in eu-west-1, except the reranker, which must be in an allowed EU region; the guardrail profile is checked against a documented constant, because `GetInferenceProfile` cannot resolve it. Synth stays AWS-free.
- **Cost controls**: a tagged application inference profile becomes the generation model; a monthly tag-scoped budget gets 4 notifications and owns the automatic stop through the existing circuit breaker; the daily budget becomes alert-only; an anomaly monitor watches the project tag when deployed from the management account, otherwise AWS services; the daily question cap is the hard real-time limit and API Gateway throttling is best effort, because Budgets data updates up to three times a day, 8–12 hours apart. A Budget action with a deny policy was rejected (late, no clean reset, errors instead of the "paused" message).
- **Generation settings** become CDK context: temperature (default 0.2) and max output tokens (default ~800), sent through `textInferenceConfig`. Temperature is set without top_p.
- **Answer path (D-180)**: Converse is the only path, with hybrid retrieval as the only retriever (D-235). The steps are: hybrid retrieval → optional Rerank → Converse → Answer policy.
  - Retrieval: `src/implementations/s3vectors/hybrid-retrieval.ts` makes 1 Titan V2 embedding and 1 `QueryVectors` call (vector plus keyword, fused with RRF). It filters out `deprecated` pages. A Knowledge Base offers no hybrid search on S3 Vectors, so the code calls the index directly. While the keyword field is still `BUILDING`, the call is vector-only, and the audit record says `hybridFallback: true`.
  - Citations: Evidence is numbered `[1]..[k]`. An unknown marker, or no valid marker, becomes a Refusal. The Answer policy receives only resolved Evidence.
- **Guardrail on Converse**: the input-output guardrail runs inside the Converse call. Only the question is guard content, not the passages. An input block gives the guardrail refusal (D-155). A masked answer goes on to grounding.
- **Follow-ups on Converse**: the `ConversationTable` holds 1 item per session with the last 3 turns, deleted 24 h after the last turn (TTL). A follow-up is rewritten into a standalone question for retrieval. The table is read and written by key only (`GetItem`, `PutItem`). A store fault fails soft. In mode `secret-header` a session is bound to the user (D-122).
- **Retrieval accuracy**: hybrid search won the dev A/B over 25 golden cases (D-180). Reranking is built but off by default: it runs only on the Converse path when context `rerankerModelArn` is set (Bedrock Rerank in eu-central-1; eu-west-1 has none). There is no query decomposition (D-203). Ticket 21 measures the reranker.
- **Vector index mode**: the index is `ENHANCED` (dev, D-180), so metadata filters (today `deprecated`) run before the vector search and do not return fewer than top-k results. CloudFormation cannot set the mode. `pnpm run deploy:review` refuses a production index that is not `ENHANCED`.
- **Exact identifiers**: the GitLab metadata file carries the front-matter identifiers as a filterable `STRING_LIST` attribute (D-166). The exact-ID table stays. Ticket 39 asks whether a hybrid `QueryVectors` call with an identifier filter can replace it.
- **Evaluation** runs only through `/query`: Citation recall, Refusal correctness (the exact `refused` flag) and the AgentCore built-in judges (D-155). Faithfulness of 0.75 or lower fails a case. The bars in `eval/pass_marks.json` are placeholders until ticket 88. The CI `eval-gate` job runs the offline scorer; the scheduled run is opt-in (context `evalSchedule`, off). Each audit record carries the retrieval trace: retrieved keys, scores where available, and cited flags.
- **Router**: every question takes the answer lane: generated, checked by the Answer policy and counted against the daily cap. The exact lookup still runs on detected identifiers. A document it finds that is not cited comes back as a `related` link, not as Evidence. A lookup fault fails soft: the answer comes back without `related`. The chat shows the related links (D-160).
- **One grounding check**: contextual grounding runs only in the Answer policy (`ApplyGuardrail`). The input-output guardrail runs inside the Converse call: prompt attack and content filters on the question, PII masking on the answer.
- **Module shape (2026-11-18 architecture review)**: (1) answer generation is its own module with a real seam: the Converse adapter (the only one since D-203), on one retrieval module that maps results to Passages with keys and, where available, scores; the retrieval port no longer carries generated text; Rerank is a step inside the Converse adapter, not a port. (2) The router becomes a Query pipeline (freshness gate → cost guard → exact lookup → generate → Answer policy) returning one outcome; the response and the audit record are two projections of it; answered requests audit fail-closed, rejected requests best effort, stated in ADR-0019. (3) The shared ingestion engine is the only writer of the source record (`lock#` lease and `source#` watermark with `partial`); the workflow invokes an engine commit (after a `COMPLETE` job with zero document failures and a complete export: one transaction checks lease ownership, writes the watermark and releases the lease) and an engine release on failure paths; `contracts/source-record.contract.json` pins the record for the Python writer and the TypeScript reader. (4) the frontend plugin's `src/chat/answer-view.ts` owns one answer view-model; the chat widget renders it.
- **Answer gate**: Citations required + Guardrails grounding; the Non-answer check stays on (D-298).
- **Guardrails**: Standard tier through the EU guardrail profile is a switch (`guardrailTier`, default `classic`, D-99); the grounding filter stays Classic (D-106); grounding limits in eu-west-1: query 1,000, source 50,000 (service quota, not the 100,000 on the prose page), response 5,000 characters; the ApplyGuardrail call already clamps them.
- **Access**: the IP allowlist is removed; reserved concurrency, throttling and the cost cap stay; ADR-0019 records it. API protection becomes a configuration switch `apiProtection` (ticket 52): `none` in the test account, plus `secret-header` (D-95, ADR-0020). The target account's own pattern is still unconfirmed; if it is IAM signing, that is a new ticket.
- **Removals**: the Jira live tier and attachment extraction are deleted with decision-log entries; re-adding either starts from a new ticket.
- **Infrastructure cleanup**: the query construct requires an explicit engine and freshness table; optional static stacks are added only by explicit context flags; the CloudFront chat app is removed.
- **Shared env contract**: one data file lists every query-Lambda variable with required/optional and default; infrastructure writes from it and the composition root reads from it.
- **Package manager**: pnpm instead of npm (owner, 2026-11-18), pnpm 12, pinned by a `packageManager` field (pnpm switches itself to the pinned version; CI installs it with Corepack and the pinned hash, D-168; laptops use the standalone installer that `scripts/toolchain-check.sh` prints); `allowBuilds` in `pnpm-workspace.yaml` rules on every dependency build script, at least `esbuild`, because the default `strictDepBuilds` fails the install otherwise; scripts are called as `pnpm run <name>` because built-in commands such as `pnpm deploy` win over same-named scripts; done first in ticket 00c so every later ticket uses it.
- **Agent readiness (tickets 00a–00f, first in build order)**: CLAUDE.md becomes `@AGENTS.md` plus Claude-only notes (Claude Code reads AGENTS.md only when no CLAUDE.md exists in the folder or above it); the `docs/05` mirror is deleted; `.claude/settings.local.json` is untracked and a reviewed `.claude/settings.json` adds allow/ask/deny rules and a hook that blocks non-dev `cdk deploy`; `.python-version`, a pinned docs requirements file and `scripts/toolchain-check.sh`; `deploy-dev.sh --checks` checks account id, region, CDK bootstrap, model availability (inference profile → base models → `get-foundation-model-availability`; Anthropic use case via `PutUseCaseForModelAccess`) and alert email, read-only, each failure with its fix, and only warns on the cost tag (it appears after the first deploy and, in an Organization, is activated in the management account); settings deny every deploy entry point except `deploy-dev.sh`, while production protection stays in CI and IAM; the new-account guide uses one model name, marks human-only steps and has one exact expected smoke result; the dev account id and live URLs leave current docs. The plan, spec, tickets and cited reports are committed before cloning. The embedding model id becomes configuration (ticket 26).

## Testing Decisions

- A good test drives external behaviour through the highest seam: a request in, a response out; a synthesized template; a sync run against fakes. It never asserts private helpers or call order.
- **Seams (existing, preferred)**:
  1. Query behaviour: the composition root with fakes (`createFakeRouter` / `createProductionApp`) and `handleQuery`; prior art in the handler and compose tests. After ticket 48 most router tests move to this seam; generation adapters are tested only for their API mapping (ticket 47).
  2. Infrastructure: CDK synth templates and the fitness suite; prior art in the cost-controls, env-contract, query-api, sync-alarms, sync-cadence and observability architecture tests.
  3. Ingestion: `export_batch` on the shared engine with in-memory fakes of each source adapter; prior art in the ingestion unittest suite. Fakes return compare diffs, page listings and fetch results, so every sync rule is testable without GitLab or Confluence.
  4. Contract: the `query-response` contract tests (backend architecture test and the frontend plugin's `test/chat/contract.test.ts`), and the `source-record` contract tests on both the Python and TypeScript side once ticket 49 adds them.
  5. Frontend: `RagClient` and `RagChat` tests, plus `pack:check`.
  6. Quality: the golden-set evaluation through `/query` (live runner + offline scorer).
- Architecture tests are author-owned: tickets that change an architectural rule update the matching architecture test only together with the ADR or decision-log entry that changes the rule. Removing a feature removes its tests in the same change, with that entry.
- Every ticket runs the full green checkpoint (TypeScript check, both Python suites, strict docs build) and records test counts.

## Out of Scope

- API authentication, SSO and per-user document permissions (owner decision, revisit before wider rollout). This is a confidentiality risk, not only a cost risk: anyone who finds the URL can read the approved corpus through answers. The cheap controls (a proxy-injected secret header; a private API endpoint reached through a VPC endpoint) are recorded in the ADR (ticket 11); the owner chose to keep the API public for now (2026-11-18).
- Managed Knowledge Base (owner decision: the vector store must be our own S3 vector bucket, D-149). S3 Vectors hybrid search is in scope since D-180: the query Lambda calls the index directly.
- GitLab webhooks and real-time sync (nightly is enough).
- Multi-region or disaster recovery, VPC endpoints and customer-managed KMS keys.
- Agentic multi-hop retrieval and new data sources beyond GitLab and Confluence.
- Fan-out of sync per project (dropped; change-only sync removes the need).

## Further Notes

- Builder prerequisites: dev AWS credentials on the builder machine (tickets 02, 12, 14, 16, 17, 21, 39, 42, 51 need the live dev account) and the owner's golden set (13).
- The daily question cap is configuration: `dailyCap` in the deploy config, delivered as the `DAILY_CAP` environment variable; change the value and redeploy (no SSM parameter needed).
- Open owner questions: number of projects, spaces and documents; which Backstage frontend system; governance facts for the data-flow inventory; golden-set case owners and bars.
- Facts still to confirm at build time: whether a `STRING_LIST` identifier attribute ingests and filters on S3 Vectors (39, D-166); Bedrock RAG evaluation in eu-west-1 (12); that application-inference-profile tags appear on Converse spend (02).

### Sources

AWS (Bedrock and Well-Architected):
- Geographic cross-region inference keeps requests inside the geography: https://docs.aws.amazon.com/bedrock/latest/userguide/cross-region-inference.html
- S3 Vectors filter limits for the Knowledge Base (no `startsWith`/`stringContains`): https://docs.aws.amazon.com/bedrock/latest/userguide/kb-test-config.html
- Application inference profiles and cost attribution: https://docs.aws.amazon.com/bedrock/latest/userguide/inference-profiles.html , https://docs.aws.amazon.com/bedrock/latest/userguide/cost-mgmt-application-inference-profiles.html
- Knowledge Base metadata cap (1 KB, 35 keys) on S3 Vectors: https://docs.aws.amazon.com/bedrock/latest/userguide/knowledge-base-setup.html
- S3 Vectors metadata filtering (list `$eq` matches any element): https://docs.aws.amazon.com/AmazonS3/latest/userguide/s3-vectors-metadata-filtering.html
- Incremental sync and deletion of removed documents: https://docs.aws.amazon.com/bedrock/latest/userguide/kb-data-source-sync-ingest.html
- Quotas (1 concurrent ingestion job per Knowledge Base): https://docs.aws.amazon.com/general/latest/gr/bedrock.html
- Bedrock EventBridge events (no ingestion-job event): https://docs.aws.amazon.com/eventbridge/latest/ref/events-ref-bedrock.html
- Native Confluence connector (preview; OpenSearch Serverless only): https://docs.aws.amazon.com/bedrock/latest/userguide/confluence-data-source-connector.html
- Contextual grounding limits and tiers: https://docs.aws.amazon.com/bedrock/latest/userguide/guardrails-contextual-grounding-check.html
- Lambda execution roles and least privilege (one role per function is our choice): https://docs.aws.amazon.com/lambda/latest/dg/lambda-intro-execution-role.html
- `ListExecutions` is eventually consistent (why the lease stays): https://docs.aws.amazon.com/step-functions/latest/apireference/API_ListExecutions.html
- A guardrail in the Converse call applies to the input and the generated response: https://docs.aws.amazon.com/bedrock/latest/userguide/guardrails-use-converse-api.html
- Private REST APIs through an `execute-api` VPC endpoint (considered, not chosen): https://docs.aws.amazon.com/apigateway/latest/developerguide/apigateway-private-apis.html
- Well-Architected Generative AI Lens (GENSEC01, GENSEC02, GENOPS01–03, GENPERF01, GENCOST03, GENREL01): https://docs.aws.amazon.com/wellarchitected/latest/generative-ai-lens/generative-ai-lens.html

GitLab (gitlab.com):
- Compare, `straight`, `compare_timeout`, diff flags: https://docs.gitlab.com/api/repositories/
- Branches (HEAD SHA): https://docs.gitlab.com/api/branches/ ; raw files: https://docs.gitlab.com/api/repository_files/
- Group projects (no `last_activity_after`; `topic`, `visibility`, `archived`): https://docs.gitlab.com/api/groups/ ; project (`default_branch`): https://docs.gitlab.com/api/projects/
- S3 Vectors index mode (`GetIndex`, `UpdateIndexMode`, in-place upgrade): https://docs.aws.amazon.com/AmazonS3/latest/userguide/s3-vectors-index-mode.html
- S3 Vectors index (no index-mode property in CloudFormation): https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-resource-s3vectors-index.html
- Confluence content body and macros needing page context: https://developer.atlassian.com/cloud/confluence/rest/v1/api-group-content-body/
- Rate limits: https://docs.gitlab.com/user/gitlab_com/rate_limits/
- Service accounts (all tiers) and group access tokens (Premium): https://docs.gitlab.com/user/profile/service_accounts/ , https://docs.gitlab.com/user/group/settings/group_access_tokens/
- Group webhooks (Premium): https://docs.gitlab.com/user/project/integrations/webhooks/

pnpm:
- Build approvals (`allowBuilds`, `strictDepBuilds`): https://pnpm.io/settings/build ; version pinning: https://pnpm.io/package_json ; built-ins vs scripts: https://pnpm.io/cli/run ; CDK lock-file detection: https://docs.aws.amazon.com/cdk/api/v2/docs/aws-cdk-lib.aws_lambda_nodejs-readme.html

Agent readiness:
- Claude Code reads AGENTS.md only without a CLAUDE.md; `@AGENTS.md` import: https://code.claude.com/docs/en/memory
- Claude Code settings and hooks: https://code.claude.com/docs/en/settings , https://code.claude.com/docs/en/hooks
- Bedrock model access (first use; Anthropic use case; `get-foundation-model-availability`): https://docs.aws.amazon.com/bedrock/latest/userguide/model-access.html ; the API takes a foundation-model id: https://docs.aws.amazon.com/bedrock/latest/APIReference/API_GetFoundationModelAvailability.html
- Cost-allocation tags appear after tagged resources exist; management account activates them: https://docs.aws.amazon.com/awsaccountbilling/latest/aboutv2/custom-tags.html ; up to 24 h to appear and up to 24 h to activate: https://docs.aws.amazon.com/awsaccountbilling/latest/aboutv2/activating-tags.html
- Tag-based anomaly monitors only from the management account: https://docs.aws.amazon.com/cost-management/latest/userguide/getting-started-ad.html
- Grounding source quota 50 text units outside us-east-1/us-west-2: https://docs.aws.amazon.com/general/latest/gr/bedrock.html

Confluence Cloud:
- REST v2 pages (`status`, `limit` 250, cursor, `body-format`): https://developer.atlassian.com/cloud/confluence/rest/v2/api-group-page/
- Rate limiting: https://developer.atlassian.com/cloud/confluence/rate-limiting/
