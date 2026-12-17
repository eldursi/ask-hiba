# Decision log - HIBA

This log records settled choices below the ADR bar, and amendments to ADRs. The ADRs on
the [ADR index](adr/index.md) hold the hard-to-reverse decisions. Check here before you re-argue a choice. All pages: [docs home](index.md).

- **Status:** 🟢 settled · 🟡 settled, with a condition · 🔴 open.
- **Order:** the [current decisions](#current-decisions) table first, then [every entry by number](#entries).
- **Superseded entries:** an entry whose whole rule a later entry replaces is deleted; its id is not reused
  (D-306).
- **A new entry:** the next free number, at the end. Say the decision, the reason and what it replaces,
  in about 150 words. Add or change its row in the table below.

## Current decisions

The rules in force, grouped by topic. Each row states the rule, and the last column links to the entries and ADRs that hold the reason.

### Product and scope

| Topic | Rule today | Entry |
|---|---|---|
| Product name | The product is HIBA, short for Home of Intelligent Business Answers. User-visible text uses the name; code identifiers, file names and AWS resource names keep the old form. | [D-320](#d-320) |
| Release | 1 release, the MVP, open to all employees. There is no second stage. The Evaluation measures quality and blocks nothing. | [D-213](#d-213) |
| Corpus | Only employee-readable GitLab projects and Confluence spaces that are configured for import, with no separate approval. Everyone with access to Backstage can read what is indexed. Production needs at least 1 text source. No Jira, no attachments, no images and no video; attachments are future work. | [ADR-0010](adr/0010-the-corpus-holds-only-content-that-every-employee-can-read.md), [D-269](#d-269), [D-158](#d-158), [D-47](#d-47), [D-71](#d-71), [D-210](#d-210) |
| Closed options | The Managed Knowledge Base and Amazon Q Business are closed. HIBA has no MCP server and no test gateway for AI coding tools. | [D-149](#d-149), [D-152](#d-152), [D-162](#d-162), [D-337](#d-337) |
| Agentic loop | No answer path runs an agentic loop. The question reopens only with evidence and a new ADR. | [D-142](#d-142) |
| Libraries | A library must remove more code than it adds, and the owner approves it. No framework is banned by name. | [D-151](#d-151) |

### Answering

| Topic | Rule today | Entry |
|---|---|---|
| Answer path | Every question takes the same path: it is generated, grounded and capped. Generation is 1 `Converse` call over hybrid search on S3 Vectors, the only retriever. With a reranker configured, retrieval fetches 100 candidates and Rerank passes the top 20 to the model, each with its page edit date. Each passage in the prompt sits inside a random boundary per request. No semantic mode, no `RetrieveAndGenerate` rollback, no `degraded`, `Tier` or `lane` field. | [D-180](#d-180), [D-203](#d-203), [D-235](#d-235), [D-289](#d-289), [D-303](#d-303), [D-53](#d-53), [D-189](#d-189), [D-219](#d-219) |
| Models | Model ARNs are CDK context, never code. The embedding model is required in production and has no code default. CDK creates the tagged application inference profile. Haiku 4.5 generates the answer and runs the Non-answer check; no model comparison is planned. | [D-45](#d-45), [D-107](#d-107), [D-288](#d-288), [D-329](#d-329) |
| Follow-up questions | The conversation keeps the last 6 turns (setting `conversationWindowTurns`, 1 to 20), and sessions expire logically after 24 h. A turn is saved after the Answer policy; a refused turn is stored empty. An answered turn also keeps its cited passages (capped), and a follow-up can cite and be grounded on them. A session is bound to `x-rag-user` only in mode `secret-header`. | [D-273](#d-273), [D-268](#d-268), [D-180](#d-180), [D-122](#d-122), [D-203](#d-203), [D-246](#d-246), [D-290](#d-290) |
| Grounding | 1 check per answer, in `AnswerPolicy.finalise`. It gets each distinct passage once, with a header of title and edit date. The grounding guardrail runs on the Standard tier (EU guardrail profile) with the grounding filter only; a custom resource creates it, because CloudFormation cannot set the tier, and a production deploy fails unless the published version is Standard. The threshold defaults to 0.7; production sets 0.6, and a dev deploy gets 0.6 only with `--context groundingThreshold=0.6`. The Deployer runs the quick check, and the owner picks the threshold from the first real-corpus Evaluation run. | [D-49](#d-49), [D-156](#d-156), [D-291](#d-291), [D-292](#d-292), [D-293](#d-293), [D-307](#d-307) |
| Non-answer check | Stays on: it is the only check that marks a faithful non-answer as refused. It costs about 0.1 US cent a question (an estimate, `[VERIFY]`). Revisit after the first month of real use. | [D-294](#d-294), [D-298](#d-298) |
| Guardrail | 5 content filters and the prompt-attack filter check the question only: SEXUAL and HATE at HIGH; VIOLENCE, INSULTS and MISCONDUCT at MEDIUM; PROMPT_ATTACK at HIGH. The answer is only masked for personal data, and the mask excludes NAME, EMAIL, PHONE and USERNAME. No denied topics; 1 block text with its own title. | [D-118](#d-118), [D-125](#d-125), [D-155](#d-155), [D-304](#d-304) |
| Exact lookup | No exact lookup and no related links. Hybrid retrieval supplies the answer evidence and finds identifiers. | [D-98](#d-98), [D-209](#d-209), [D-268](#d-268), [ADR-0024](adr/0024-the-application-keeps-its-data-in-3-dynamodb-tables.md) |
| Citations | The model writes `[n]` markers that our code checks; Converse native citations are not used, because of their token cost. Source chips and `[n]` markers link only to the page URL. | [D-272](#d-272), [D-271](#d-271), [D-119](#d-119), [D-163](#d-163), [D-264](#d-264) |
| Freshness | A stale or unreadable index still answers and warns. Every answer shows the oldest last complete sync time, or an unknown age when any source has no readable record. A failed status read records `indexReadError` in the audit log. The chat says "docs", not "index". | [ADR-0027](adr/0027-a-stale-or-unreadable-index-still-answers-and-says-so.md), [D-75](#d-75), [D-78](#d-78), [D-206](#d-206), [D-243](#d-243), [D-313](#d-313) |
| Errors users see | The Spend stop (`cost/spend-stop`) shows "Paused: spending limit". A busy service is `request/rate-limited`. A failed index-status read answers with an unknown age. | [D-159](#d-159), [D-143](#d-143), [D-223](#d-223), [D-313](#d-313) |

### Cost

| Topic | Rule today | Entry |
|---|---|---|
| Daily cap and Spend stop | 1 org-wide daily question cap, with no per-team cost logic: default 40 (`DEFAULT_DAILY_CAP`), production 125. Each question makes 1 strongly consistent read of the Spend stop item (`pk=spend-stop`) and 1 conditional counter update, both in `SystemStateTable`. Retry budgets live in `aws-client-config.ts`. | [ADR-0007](adr/0007-3-independent-layers-control-the-cost-of-the-whole-project.md), [D-177](#d-177), [D-147](#d-147), [D-138](#d-138), [D-192](#d-192), [D-222](#d-222) |
| Budget | A monthly budget filtered on the `project` tag sets the Spend stop automatically: default 84 USD, production 263 USD. | [D-84](#d-84), [D-178](#d-178), [D-147](#d-147) |
| Cost visibility | Cost widgets on the dashboard. Bedrock invocation logging is opt-in and off in dev. | [D-153](#d-153) |

### Sync and corpus

| Topic | Rule today | Entry |
|---|---|---|
| Ingestion code | GitLab and Confluence share 1 engine; a source is an adapter plus 1 `SOURCE_IMPORTS` entry. The 7 ingestion Lambdas run TypeScript on Node.js 24, in `ingestion/` (`core`, `sources`, `aws`, `handlers`). The state design and the dev check are in ADR-0026. | [D-50](#d-50), [D-187](#d-187), [D-274](#d-274), [ADR-0025](adr/0025-ingestion-runs-on-nodejs.md), [D-281](#d-281), [D-283](#d-283), [D-285](#d-285) |
| Sync machines | ImportSource (15 states) runs 1 execution per source at 03:00 and 12:00 UTC; the schedules stay off until `syncSchedulesEnabled` is set. A Map child (5 states) handles each project or space. Each complete or safe import sends 1 index request to SQS, and a Lambda consumer starts IndexSource (10 states) for that source. The CDK ids match the console and alarm names. Each machine has a fixed name, `<stack>-import-source` or `<stack>-index-source`, and its execution role trusts Step Functions only for that machine of this account. | [ADR-0022](adr/0022-each-source-import-ends-with-a-queued-index-request.md), [D-265](#d-265), [D-266](#d-266), [D-257](#d-257), [D-137](#d-137), [D-339](#d-339) |
| Sync timing alarms | The freshness alarm fires after 22 h. The importer `Duration` alarm fires at 840 s. Synth refuses an import rate and concurrency whose 1 step of 25 documents takes over 60 s. | [D-267](#d-267), [D-265](#d-265) |
| Sync failures | Each source is its own execution, so 1 failure stops no other source. An unsafe child, a deferred cleanup, a failed Map Run or a cleanup error drains for 960 s, then releases, emails and ends in `ImportFailed`. A deferred cleanup means a removed scope is still in the corpus, so it sends no index request. Other failures release at once. A project or space that cannot be listed gives a partial result. | [D-265](#d-265), [D-278](#d-278), [D-74](#d-74), [D-98](#d-98) |
| Ownership recovery | The next schedule checks ownership once: a running execution or an active source job skips. An ended holder permits a conditional takeover: the index holder once its recorded job has ended, or after 1 complete Bedrock inspection when no job is recorded; the import holder after expiry plus the 960 s drain. Accepted risk: Bedrock can show an earlier job later. | [D-265](#d-265) |
| Sync state | 1 state file per project or space at `ingestion-state/<source>/<scope>.json`, written only with an ETag condition; corpus writes are conditional too. The write order makes a half-written pair safe, and recovery is by refetch. The Owner mark lives inside the file. Each importer can read and write only its own folder. | [ADR-0026](adr/0026-ingestion-keeps-the-state-of-each-project-or-space-in-1-file.md), [D-275](#d-275), [D-175](#d-175) |
| Ingestion failures | A document that fails to read in 3 import runs in a row is held back and retried once on every scheduled import. The import counts as complete and the scope as partial. The stored old version is marked deprecated, so it is not cited. The failure record clears when the source shows the stored version again. | [D-276](#d-276), [D-61](#d-61), [D-284](#d-284), [D-286](#d-286) |
| Removed pages and scopes | Each Confluence sync compares the full listing of current pages with the stored state, and a missing page gets a removal marker; no activity feed and no webhooks. A removed project or space is deleted by S3 prefix under an Owner mark. When someone else holds that mark, the run fails with `CleanupDeferred` and sends no index request. | [D-211](#d-211), [D-278](#d-278) |
| Document size | No size cap on a document body. The Bedrock per-file quota is 50 (unit `[VERIFY]`). | [D-277](#d-277) |
| GitLab | Only `.md` files. The allowlists are bundled files. A truncated compare walks the tree. A project with an empty repository is reported unreadable. | [D-11](#d-11), [D-121](#d-121), [D-165](#d-165), [D-333](#d-333) |
| Confluence | Pages are stored as rendered HTML. Bedrock keeps tables and loses code indentation; the owner accepts the loss. The complete label listing supplies the deprecated flag; labels embedded in the page do not decide whether a page is citable. | [D-126](#d-126), [D-179](#d-179), [D-299](#d-299), [D-316](#d-316) |
| Source clients | Source clients expose paged methods, and handlers construct them directly. Tests own the field inventories and the history bound. GitLab metadata requires the commit timestamp. Cleanup deletes, then lists the first page again. | [D-317](#d-317) |
| Metadata | Bedrock caps a vector at 1 KB and 35 keys of custom metadata. The importer holds a document back at 921 bytes, which always binds before the key limit. Identifiers are a filterable `STRING_LIST`. Say "metadata file". | [D-25](#d-25), [D-44](#d-44), [D-166](#d-166), [D-183](#d-183), [D-327](#d-327) |
| Index and chunking | Semantic chunking (512 tokens), the index settings and the non-filterable keys cannot change in place. | [D-22](#d-22), [D-128](#d-128) |
| Knowledge Base | Every Knowledge Base is a native CloudFormation resource. | [ADR-0028](adr/0028-every-knowledge-base-is-a-native-cloudformation-resource.md), [D-109](#d-109), [D-127](#d-127) |

### Infrastructure and access

| Topic | Rule today | Entry |
|---|---|---|
| Region | All stacks deploy to eu-west-1. Model calls use `eu.` inference profiles. The query role can call foundation models in 6 EU Regions, and the deploy check refuses any other model destination. | [D-45](#d-45), [D-164](#d-164), [D-204](#d-204) |
| API access | Mode `none` is the default: no authentication and no IP allowlist. Mode `secret-header` is available. | [ADR-0020](adr/0020-the-api-is-public-unless-a-shared-secret-header-protects-it.md), [D-198](#d-198) |
| API endpoint | The query API is always a regional REST API with the enhanced TLS 1.2 or 1.3 policy; no context switches it, and no pre-deploy check reads a live API. No `GET` method. Only allowlisted browser origins pass. | [D-169](#d-169), [D-186](#d-186), [D-296](#d-296) |
| Backstage limits | The Backstage backend sets the per-user limits, and the stage throttle allows 3 requests a second with a burst of 10. A test pins the plugin's concurrency and timeout limits to the query Lambda. Plugin versions are pinned to Backstage 1.51.0. | [D-139](#d-139), [D-141](#d-141), [D-140](#d-140), [D-329](#d-329) |
| Query settings | 1 settings module, `contracts/query-settings.ts`, holds every query setting: env name, context key, parser and default. Synth and cold start share the same checks. Each value that infra and the code share has 1 home in `contracts/runtime-constants.ts`. | [D-104](#d-104), [D-190](#d-190), [D-250](#d-250), [D-329](#d-329) |
| Resources and permissions | Each resource and grant has a caller. No console test-invoke permission, no `CDKMetadata`, no `bedrock:GetInferenceProfile` on the query role; importers get only the S3 actions they call. Both importers and both token secrets exist without a configured source; a dev deploy with the source mock creates no real token secret. | [D-334](#d-334) |
| Security services | HIBA asks for no CloudTrail trail, GuardDuty, Security Hub or IAM Access Analyzer. They protect a whole AWS account, so whoever runs the account decides on them. | [D-312](#d-312) |

### Frontend

| Topic | Rule today | Entry |
|---|---|---|
| Chat UI | 2 Backstage plugins in 1 workspace; the chat code lives in the frontend plugin. 1 chat UI, the chat widget, with no local chat page and no proxy route. The chat draws no images from an answer. The client reads only the fields it draws (`contextUsagePercent` stays on the wire). All chat wording lives in `answer-view-model.ts`. React peer `^18`. | [D-242](#d-242), [D-196](#d-196), [D-170](#d-170), [D-301](#d-301), [D-329](#d-329) |

### Operations and data

| Topic | Rule today | Entry |
|---|---|---|
| Alarms | Alarms page on the first event. An architecture test pins the alarm names, and each alarm has a runbook row. The ops topic policy lets CloudWatch alarms publish. The refusals alarm counts 3 refusals in 15 minutes by default. | [D-94](#d-94), [D-114](#d-114), [D-285](#d-285), [D-335](#d-335) |
| Audit | The audit trace names tell an input block, an answer-side block and "nothing to cite" apart. The Answer policy keeps a draft's steps on every path, ahead of its own. Context usage counts this turn's cited passages: the cited entries of `retrievedSources` over all entries, times 100, rounded; a refusal reports 0. | [D-108](#d-108), [D-297](#d-297), [D-314](#d-314) |
| Personal data | Automatic expiry deletes audit records and operational logs after 1 month, feedback after 30 days and conversation turns after 24 h. Only the Owner's AWS role reads the audit logs. | [D-236](#d-236) |
| Feedback | A thumbs-down sends 1 email to `OpsAlerts` through an EventBridge Pipe, with no daily cap. Rejections of `/feedback` carry a `kind`. | [D-270](#d-270), [D-193](#d-193) |
| Withdrawal procedure | Delete the page at its source, or remove a project or space only when another of that source remains. For urgent removal, also delete its S3 objects and metadata files, start a sync by hand, confirm that the ingestion job ended `COMPLETE`, and ask about the withdrawn text. Removing the last project or space of a source is unsupported. The Spend stop stops every answer in an emergency. Existing section anchors stay. | [D-311](#d-311), [D-313](#d-313) |

### Evaluation

| Topic | Rule today | Entry |
|---|---|---|
| Evaluation | The Evaluation runs only through `/query`, with the AgentCore Evaluations built-in judges; refusals are graded by the `refused` flag. The general-use check is deleted. The Evaluation set and Pass marks measure quality and block nothing. A response body that cannot be read or scored makes the live Evaluation inconclusive: exit 2, no overall rate. A saved query lists unanswered questions. | [D-83](#d-83), [D-155](#d-155), [D-184](#d-184), [D-213](#d-213), [D-318](#d-318), [D-171](#d-171), [D-300](#d-300) |
| Evaluation set | The deployer drafts the company set from the company corpus on the company laptop, with a script that drafts cases from Markdown and HTML pages, and the owner approves each case. The set and its pass marks are saved in the company copy of the repository at `eval/company/evaluation_set.json` and `pass_marks.json`; the runner and the scorer use them when they exist, and the runner checks the format at load. The sample set stays here. | [D-214](#d-214), [D-226](#d-226), [D-327](#d-327), [D-172](#d-172) |

### Code, docs and process

| Topic | Rule today | Entry |
|---|---|---|
| Repo layout | 1 top-level folder per deployable unit or shared input, and no folder moves. 1 home per rule and per test double. A name that 2 sides share lives in `contracts/`, or a test compares the copies. | [D-181](#d-181), [D-182](#d-182), [D-195](#d-195), [D-302](#d-302) |
| Toolchain and CI | pnpm, pinned; CI installs it with Corepack and a pinned hash. Production deploys only from GitLab CI. CI has 5 validate jobs; `dependency-audit` fails on a high or critical advisory in production dependencies, except 1 accepted react-router advisory. Every dependency is its newest release that is at least 7 days old. | [D-46](#d-46), [D-168](#d-168), [D-103](#d-103), [D-305](#d-305) |
| Tests | Shared helpers live in `tests/support/`, and unit tests sit next to their code. 1 test home per fact. Every test checks behaviour someone depends on, through the entry point, and no test guards a removed feature. Doc tests check that the live docs match the code, hold no unsafe command and use no retired word. No test reads the deployer's settings file. | [D-201](#d-201), [D-195](#d-195), [D-331](#d-331), [D-332](#d-332), [D-333](#d-333) |
| Terms | `GLOSSARY.md` fixes each word and nothing else; the domain model holds the implementation facts per term. Plain words replace code and operations jargon. | [D-212](#d-212), [D-215](#d-215), [D-216](#d-216), [D-217](#d-217), [D-218](#d-218), [D-224](#d-224), [D-225](#d-225), [D-227](#d-227), [D-230](#d-230) |
| Docs | 1 reading path: the docs home holds the "Start here" list and the table of every page with the question it answers. The README links to both, the nav follows the same order, and no other page publishes its own order. Architecture has 4 written pages (system map, code tour, architecture reference, diagrams) and the repo explorer, which 1 script builds. 1 page per deploy topic. 5 repeated facts have 1 home each, and other pages link to it. No research notes and no archive: git holds the history. No grey diagram backgrounds. This log opens with this table. | [D-161](#d-161), [D-306](#d-306), [D-200](#d-200), [D-324](#d-324), [D-202](#d-202), [D-237](#d-237), [D-321](#d-321), [D-323](#d-323) |
| Visual guides | The repo explorer has 7 views. Its Ask a question, Sync and Ops and alarms players step 1 scenario through the system, box by box. The "Code path map" tab of the repo explorer is an offline isometric picture of the question, sync, operations and feedback paths. The explorer's build script builds it from the current code: each citation is a file and an anchor string, and a test keeps the page equal to the build. The overview illustrations explain document updates, retrieval and grounding. | [D-319](#d-319), [D-322](#d-322), [D-323](#d-323), [D-341](#d-341) |
| ADR writing | ADRs use `adr/template.md`: a 1-sentence Decision field on top, then Context, Decision and Consequences. Present tense, active voice, no idioms or hedges, few cross-references. | [D-295](#d-295) |

## Entries

<a id="d-01"></a>
### D-01 🟢 S3 Vectors path is the production target (ADR-0017)
Classic `VECTOR` KB on S3 Vectors, Titan V2, `RetrieveAndGenerate` + `eu.` Haiku, built as the
two-stack split. Supersedes the ADR-0015 bake-off *gate* (keeps its technical arm shape). The live
Managed KB keeps serving until a ~30-question cutover spot check passes, then its constructs are deleted.
**Reverses if:** the cutover check shows hard questions degrading (reopens multi-hop, [D-16](#d-16)).
*(2026-11-27 note: the default answer path is now Converse with hybrid search ([D-180](#d-180)); the Managed KB is deleted ([D-109](#d-109)).)*

<a id="d-02"></a>
### D-02 🟢 Two-stack split: IngestionStack + RetrievalStack (ADR-0016)
One-way dependency via exported IDs. Built in code 2026-07-16 (synth-clean); **deployed &
live-verified in dev 2026-07-28** as `RagIngestionStack` + `RagRetrievalStack` (D-21 namespacing).
Legacy `RagStack` synthesizes alongside for the side-by-side cutover.

<a id="d-04"></a>
### D-04 🟢 RetrievalPort is a real seam - two production adapters (ADR-0012)
`BedrockRetrieval` (legacy Managed KB) + `S3VectorsRetrieval` (target), selected by
`RETRIEVAL_BACKEND`. `GenerationPort` was deleted (a fake never proves substitutability).
*(Amended 2026-11-18, [D-68](#d-68), [D-100](#d-100), [D-109](#d-109): generation has its own port with 3 adapters; `BedrockRetrieval` has no deployed caller.)*

<a id="d-05"></a>
### D-05 🟢 No monorepo migration *(new, 2026-07-28)*
project-agent is a pnpm workspace (`packages/*`); rag-system stays a **single-package repo**. A
package split buys nothing pre-deploy and violates the "one slice, don't churn" working agreement.
**Reverses if:** independent deploy/versioning of sub-packages becomes a real need post-launch.
**Amended by [D-181](#d-181) (2026-11-27):** the backend stays 1 package; the repo has 5 pnpm roots and 2 Python test roots, and the layout rule lives in D-181.

<a id="d-08"></a>
### D-08 🟢 Grounding is graceful refusal via `AnswerPolicy` (ADR-0008)
Contextual grounding is block/allow with a moderate-high threshold (0.7, uncalibrated 🟡).
**Live-corrected:** the in-call agentic guardrail works **only on `CUSTOM`** (rejected on `MANAGED`);
on `MANAGED`, grounding runs post-retrieval. Contextual grounding needs all three inputs
(`grounding_source` + `query` + `guard_content`). `AnswerPolicy` is the real cross-path gate.
*(Amended 2026-11-18, [D-49](#d-49): no adapter attaches the grounding guardrail in-call any more;
grounding runs only in `AnswerPolicy`.)*

<a id="d-09"></a>
### D-09 🟢 No reranker in eu-west-1 - accepted handicap (ADR-0015 amendment)
Not a to-do. If quality demands it: larger top-k + prompt-side ordering first ([D-01](#d-01) risk 2).

<a id="d-10"></a>
### D-10 🟡 `eu.` Haiku profile routes EU-wide (ADR-0015 fact-check)
Residency decision is a Phase 0 item. The exact profile ARN is read **live at first deploy**, never
typed from memory.

<a id="d-11"></a>
### D-11 🟢 GitLab ingestion consumes only `.md` file changes *(owner, 2026-07-16)*
Do not broaden the GitLab source beyond Markdown. SHA-gated idempotent S3 writes; tombstone
removed/changed docs; never cite a tombstoned doc (invariant 10, ADR-0010 corpus rule).

<a id="d-13"></a>
### D-13 🟢 Sync state machine is **Standard** Step Functions (ADR-0016 amendment)
Express's 5-minute cap cannot cover ingestion-job polling.

<a id="d-14"></a>
### D-14 🟢 Cost control is org-wide query-count cap only (ADR-0005/0007)
Historical planning target: ~2,000/day + kill-switch + Budgets alarm. The day-one deployment
default is now 10 agentic queries per UTC day while token costs are measured. **Never** reintroduce per-team logic (invariant 8).
Pricing is mode-dependent (ADR-0006); reconcile against the first real bill ([D-18](#d-18)).
*(Amended 2026-09-11, ADR-0018: "org-wide" = **this project**, not the shared account. The daily
Budget is filtered to `user:project$rag-system` so project-agent ([D-21](#d-21)) cannot trip our
kill-switch. Inert until `project` is activated as a cost-allocation tag in the Billing console.)*
*(Amended 2026-11-18, [D-84](#d-84): a monthly tag-scoped budget now owns the automatic stop; the query-count cap stays the real-time limit.)*

<a id="d-16"></a>
### D-16 🟢 Corpus is employee-readable only (ADR-0010)
Source-owner approval required before enabling any source org-wide. No document-level ACL in MVP.

<a id="d-17"></a>
### D-17 🟢 Library strategy: hand-roll only the tiny `Result` core (ADR-0014)
Use a library when it removes more code than it adds. No `langchain`/`langgraph` *(ban removed by [D-151](#d-151))*. *(Amended
2026-07-12: Strands Agents pre-sanctioned if a future slice needs a real multi-tool loop; serving
path stays framework-free until then - see [[S8]].)*

<a id="d-18"></a>
### D-18 🔴 First-bill cost reconciliation (ADR-0006) - open
Reconcile `MANAGED` flat pricing + S3 Vectors storage/query + `eu.` Haiku generation against a real
bill after the first deploy. Blocked on a live deploy.
*(2026-11-27 note: `MANAGED` pricing no longer applies, because the Managed KB is deleted ([D-109](#d-109)). The open check is the tagged model spend.)*

<a id="d-19"></a>
### D-19 🔴 Eval harness gates org-wide rollout, not the pilot (ADR-0002)

*Update 2026-11-30:* The rollout gate was removed by [D-213](#d-213). This entry records the earlier rule.

Gate-2's instrument is an LLM-judge over real queries; curated-set gate rejected; golden set returns
as the harvested CI regression gate. Needs owner golden set + calibrated bars + judge layer.
*(Amended 2026-11-18: the judge layer is built, [D-83](#d-83). Still open: the owner golden set and the calibrated bars.)*

<a id="d-21"></a>
### D-21 🟢 rag-system stacks are `Rag*`-namespaced; shares one AWS account with project-agent *(new, 2026-07-28)*
rag-system and project-agent are **independent projects that share 1 AWS account, the dev account (eu-west-1)**.
project-agent already runs a live `IngestionStack` (+ Auth/Agent/Web/Docs). rag-system's target stacks
were named `IngestionStack`/`RetrievalStack` - a **hard collision**: a deploy would have CloudFormation
treat rag-system's template as an *update to project-agent's live stack*. Fixed by namespacing rag-system's
stacks → `RagStack` (legacy, already live), **`RagIngestionStack`**, **`RagRetrievalStack`**. Verified:
`cdk list` shows the three `Rag*` names; `RagIngestionStack` does not yet exist in CloudFormation (fresh create).
**Reverses if:** the projects move to separate accounts (then the prefix is harmless but unnecessary).
**Do not** deploy any rag-system stack under a non-`Rag*` name into this account.
*(2026-09-11, ADR-0018: the shared account also coupled the **money** backstop - the daily Budget was
unfiltered, so project-agent's spend could trip our kill-switch. Now tag-scoped. Bedrock throughput
quotas and the Lambda concurrency pool are per-account and remain shared - no tag fixes those.)*

<a id="d-22"></a>
### D-22 🟢 S3 Vectors index: KB-native text/metadata keys MUST be non-filterable; create-once params need destroy+recreate *(live finding, 2026-07-28)*
First dev deploy of `RagIngestionStack` surfaced two live facts (evidence in `STEP0_CONSOLE_GATE.md`):
(a) S3 Vectors caps **filterable metadata at 2048 bytes/vector**, and the Bedrock KB writes
`AMAZON_BEDROCK_TEXT` (chunk body) + `AMAZON_BEDROCK_METADATA` into every vector - they must be
declared `nonFilterableMetadataKeys` or big chunks fail to index (8/10 seed docs failed until fixed).
(b) The index's non-filterable set is **immutable**; changing it replaces the index → forces KB
replacement → collides on the fixed KB name `rag-s3v-kb` (409). **So create-once param changes need
`cdk destroy` + fresh deploy in dev, not an in-place update.** KB lifecycle, teardown (vector bucket
deletes only when its index is empty), ingestion 10/10, and cited retrieval are now all live-proven.
**Reverses if:** AWS raises the filterable cap or makes the index metadata config mutable.

<a id="d-23"></a>
### D-23 🟢 RAG generation uses Bedrock's default prompt; a custom promptTemplate breaks citations *(live finding, 2026-07-28)*
First `RagRetrievalStack` deploy: a **custom generation `promptTemplate`** (the slice-6
attribution/recency template, which was ON by default) makes `RetrieveAndGenerate` return citations
with **empty `retrievedReferences`** - Bedrock's built-in prompt returns them populated. Because the
app requires a citable reference per answer (C1), the custom template made **every** grounded query
refuse. **Fix:** `resolveGenerationPromptTemplate` now defaults to `undefined` (Bedrock's own prompt);
the custom template is retained but unwired and must not be used until a citation-preserving one is
found. *(Corrected 2026-11-18, [D-58](#d-58): a custom template must contain both `$search_results$` and
`$output_format_instructions$`, and stays off until a live Citation proof.)* Also found: RetrieveAndGenerate with an `eu.` inference-profile ARN needs
`bedrock:GetInferenceProfile`. `/query` grounded-answer + honest-refusal both live-verified.
**Related:** Claude **Haiku 4.5 model access is not enabled**, so generation runs on the enabled
**Sonnet 4.5** until the owner enables Haiku (then swap `MODEL_ARN`). **Reverses if:** AWS fixes
citation attribution under custom prompt templates.

<a id="d-24"></a>
### D-24 🟢 Deterministic refusal via an answerability judge, not a retrieval-score gate *(2026-07-28, roadmap R1, ADR-0008 amendment)*
The measured non-deterministic-refusal gap ([D-19](#d-19) Epic E finding) is fixed. A **top-1 retrieval-score
gate can't fix it** on this corpus - measured in/out scores overlap (in-corpus 0.588-0.882, out-of-corpus
0.516-0.631; "Q3 revenue" 0.631 > a real in-corpus query 0.588). Instead a narrow **answerability judge**
(`AnswerabilityPort` → `BedrockAnswerability`, one-word ANSWERED/NO_ANSWER Converse call) runs in
`AnswerPolicy` after grounding: refuses only on an explicit non-answer, **fails open** on a judge outage,
never over-refuses (defaults ANSWERED), env-toggle `ANSWERABILITY_CHECK=off`. **Live-verified:** revenue
refuses 3/3, in-corpus answers, `eval:live` 9/9 (refusal deterministic across runs). **Reverses if:** a
future eval shows the judge over/under-refuses - then calibrate with R5 (grounding threshold still uncalibrated).

<a id="d-25"></a>
### D-25 🟡 S3 Vectors metadata caps - binding cap is **1 KB / 35 keys** via Bedrock Knowledge Bases *(fact-check 2026-07-28; **corrected by the amendment below, 2026-09-24**)*
Earlier docs repeated a **1 KB / 35-key** custom-metadata cap. That is wrong. Per AWS
([S3 Vectors limitations](https://docs.aws.amazon.com/AmazonS3/latest/userguide/s3-vectors-limitations.html))
and confirmed by our own live finding ([D-22](#d-22), STEP0: 2048 bytes filterable): the real per-vector
caps are **2 KB (2048 bytes) FILTERABLE metadata · 40 KB TOTAL metadata · 50 keys total · ≤10
non-filterable keys**. **Consequence:** the roadmap ([D-19](#d-19) context, `docs/14` R4) down-weighted
**hierarchical (parent-child) chunking** citing the tighter wrong cap - but chunk text is now
non-filterable (D-22), so it doesn't consume the 2 KB filterable budget, making R4 **more feasible**
than the roadmap assumed. Historical "2026-07-13 fact-check" notes across the docs keep the old figure
for provenance; this entry is the authoritative correction. **Reverses if:** AWS changes the S3 Vectors limits.

> **Amendment (2026-09-24): D-25 cited the wrong scope, and its R4 conclusion is inverted.**
> Both figures are real, at different scopes, and this entry conflated them:
>
> - **Raw S3 Vectors service** - 2 KB filterable / 40 KB total / 50 keys / ≤10 non-filterable. This
>   is what D-25 cites, and it is correct *for the service*.
> - **Bedrock Knowledge Base *on* S3 Vectors** - AWS states verbatim: *"When using Amazon S3 Vectors
>   with Amazon Bedrock Knowledge Bases, you can attach up to **1 KB of custom metadata (including
>   both filterable and non-filterable metadata) and 35 metadata keys per vector**"*, and *"If the
>   metadata exceeds these limits, the ingestion job will throw an exception"*
>   ([knowledge-base-setup](https://docs.aws.amazon.com/bedrock/latest/userguide/knowledge-base-setup.html)).
>
> **This system is the second case**, so the binding cap is **1 KB / 35 keys** - tighter than
> recorded, and D-25 declared exactly that figure "wrong". The error runs in the dangerous
> direction: it claims headroom the architecture does not have. The live D-22 observation (2048
> bytes filterable) is consistent with the *service* cap and does not validate dismissing the KB cap.
>
> **R4 (hierarchical chunking) should be struck, not promoted.** D-25 argues it is "more feasible"
> because chunk text is non-filterable - but the KB cap counts filterable **and** non-filterable
> together, and AWS warns specifically that *"when using very high token counts with hierarchical
> chunking ... you can exceed the maximum metadata size limits as parent-child chunk relationships
> and hierarchical context are stored as non-filterable metadata"*. The chunking guide separately
> says hierarchical chunking *"is not recommended when using S3 vector bucket as your vector store"*.
>
> Found by four independent reviews agreeing against the repo's own record, then settled against the
> primary source rather than by majority. **`[VERIFY]` at first destination ingest:** measure actual
> per-vector metadata against the 1 KB ceiling with real titles and URLs, which are the fields that
> grow.

<a id="d-26"></a>
### D-26 🟢 Destination-account pilot scope and delivery constraints *(accepted; implementation pending)*
The owner selected an optional all-employee experimental trial with **GitLab and Confluence text**, **Backstage integration from launch**, and **GitLab CI** production deployment. Attachments/BDA and live Jira are deferred. The owner is the sole engineer, with no fixed deadline; execute one accepted slice at a time. ADR-0002 is explicitly amended to allow this trial before calibrated evaluation; promotion to endorsed general use still requires that gate.

Fresh guarded attempts consume a new allowance, including retries; saved-answer replay is deferred and required audit stays fail-closed ([ADR-0007 amendment](adr/0007-3-independent-layers-control-the-cost-of-the-whole-project.md)). The pilot has a **28-hour routine freshness target** and uses an **all-query pause for urgent withdrawal** until removal is verified. The cost kill switch alone is insufficient for this pause. Exceeding 28 hours also pauses all query paths. Pause propagation and in-flight behavior require implementation evidence, not a promise to recall delivered answers.

The owner requires **no SLA for this internal service**. The **owner** is the operator and alert recipient; recovery is tested manual restore/rebuild when available, without promised recovery time or out-of-hours response. Audit logs, operational logs and feedback are retained for **one month**. Hiba explicitly confirmed the complete plan and closed the owner decision interview; implementation and release evidence remain pending. See the improvement plan (deleted 2026-12-02; outcome recorded here).
*(Amended 2026-11-18: "implementation pending" in the heading is stale. The 28-hour refusal was superseded by [D-75](#d-75): exceeding 28 hours no longer pauses query paths; a stale index answers and warns.)*

<a id="d-27"></a>
### D-27 🟢 Only a complete export may advance a source watermark *(2026-09-23, F3)*
A listed file whose download fails is preserved rather than tombstoned (H1), but the export used to
report plain success with a fresh snapshot. Bedrock then re-indexed the retained **old** object,
reported zero document failures, and the watermark advanced - so repeated failures kept stale
evidence apparently fresh past the **28-hour limit** in [D-26](#d-26). Completeness is now explicit and
travels from the source adapter through the orchestrator into the exporter's returned
`exportComplete`, which the sync branch gates on. An incomplete export **indexes what it could read,
alerts ops, and leaves the watermark alone**, so the source ages out and query admission closes on
its own. Deliberately not a hard failure: one source's unreadable file must not starve the other
source of its own verified snapshot, and failing before indexing would let a single permanently
broken file block every legitimate update.

**Rejected:** *fail the export outright* (the review's other option) - it withholds the watermark
correctly but also stops indexing documents that updated fine, so one permanently unreadable file
would freeze the whole corpus. *Emit no snapshot timestamp when incomplete* - the branch would then
fail on a missing JSONPath, which is fail-closed but opaque in the execution history; an explicit
field is diagnosable. *Advance the watermark but shorten the freshness window* - it still asserts
verification that did not happen.

<a id="d-28"></a>
### D-28 🟢 A source is leased before its first write and through indexing *(2026-09-23, F4)*
Overlap protection began at `StartIngestionJob`, after the exporter had already written S3 objects,
exact rows and the manifest - so a manual run racing the nightly could let an older export land last
and overwrite newer evidence, which a later `ConflictException` cannot undo. Each source is now
leased as `lock#<source>` on the control table. **The exporter takes the lease as its first action**,
in the same process that writes, and the branch holds it **through indexing**, releasing it only
after the watermark decision and only if it still owns it. A run that cannot take the lease exports
nothing, alerts, and skips that branch. Contention is reported as **returned data**
(`sourceLocked`) and branched on with a Choice, not raised as an exception matched by name: AWS
documents that unhandled Lambda errors "were historically reported only as `Lambda.Unknown`", so
an `ErrorEquals` match on a Python exception class name would be runtime-dependent. **Lease duration and the workflow timeout come from one
constant**, and the exporter's Lambda timeout is an order of magnitude shorter, so a lapsed lease
proves the writer is dead rather than slow - that, not timing luck, is what makes transferring
ownership safe. A fitness test pins the relationship. Supersedes the older "ClientToken
single-flight" description, which is per-execution and never provided mutual exclusion.

**Two holes found by adversarial review on the same day, both closed:** the lease condition
originally allowed a run to re-acquire its *own* lease, which reads like harmless idempotence and
is the opposite - a Step Functions task retry carries the same execution name, and
`Lambda.ClientExecutionTimeoutException` means the SDK stopped waiting while the first invocation
is still running, so the retry would have written alongside it. The self-match is gone and the
export task's default service-exception retries are disabled; a fitness test pins both. Separately,
a **direct** invocation (console test, DLQ redrive) had no workflow behind it to release the lease,
so it sat locked until expiry - the handler now releases in that case, and only in that case:
releasing on a workflow-driven run would drop ownership while indexing is still going.

**Rejected:** *a Step Functions-level semaphore acquired before the export task* - it cannot close
the gap it exists for, because the acquiring state and the writing process are different, so a
crash between them strands the lease while a retry writes anyway; acquiring inside the writer has
no such gap. *A short lease refreshed by a heartbeat* - more moving parts, and a missed heartbeat
during a long Bedrock poll would hand ownership to a second writer while the first is still live.
*A monotonic watermark condition alone* - the review already rules this out: it guards the
watermark but not the S3, exact-row and manifest projections, which is where the lost update
happens.

<a id="d-29"></a>
### D-29 🟢 The manifest version is the exact-index migration signal *(2026-09-23, F5)*
Exact rows carry `exactEvidenceVersion: 1` and the reader refuses rows without it. Nothing
migrated existing rows: identifier writes are diffed against the manifest, so an unedited document
never emitted one, and a Bedrock re-index re-reads S3 without touching DynamoDB. Manifest
**version 2 now means "the rows under this state predate the evidence contract"**, so the next sync
rewrites every eligible identifier once, **without rewriting bodies** - migrating a projection must
never re-embed the corpus - and persists the manifest at **version 3** so it happens once. Unknown
versions still refuse to sync. This is an upgrade concern only; an empty destination account has no
manifest. **An incomplete run (see [D-27](#d-27)) does not advance the version**, because it
necessarily skipped the identifiers of documents it could not read; closing the window after such a
run would strand those rows at the legacy schema forever, since ordinary diffing never rewrites an
unchanged document. One transient fetch failure on the upgrade night would have been enough.
Verification against a real table holding legacy rows is still required.

**Rejected:** *a standalone forced-rebuild script* (the review's other option) - it works, but it
is a procedure an operator must know to run, on an upgrade path nobody exercises twice; making the
next ordinary sync do it means the migration cannot be forgotten. *Bumping the manifest version
without a compatibility list* - a v2 manifest would then hit the corrupt-state path and refuse to
sync, turning every upgrade into an outage. *Having the reader accept unversioned rows during a
grace period* - that is precisely the title-only-evidence behaviour P4 removed, and it would cite
weak evidence silently rather than fail closed.

<a id="d-30"></a>
### D-30 🟢 The Backstage plugin ships as a self-contained tarball, not a registry package *(2026-09-23, F6/F7)*
The plugin is `private: true` with no internal registry, so "install it by version" was never
available. The shared runtime `@rag/chat-core` is therefore **compiled into `dist/vendor/chat-core/`
at build time** and the emitted specifiers rewritten to relative paths; it is a build-time
dependency only. Source imports are unchanged - this is a packaging decision, not an architectural
one. Chosen over publishing both packages (needs a registry and credentials that do not exist) and
over a documented vendored layout (needs host instructions nobody would verify). The regression
packs the real tarball, unpacks it outside the repository and fails if anything it ships imports
something it does not carry; a separate required `backstage-plugin` CI job runs it, because the
plugin is deliberately outside the frontend npm workspaces and the `frontend` job never touched it.
A real Backstage host install remains unproven. See [D-26](#d-26).

<a id="d-31"></a>
### D-31 🟢 The exact-lookup read is strongly consistent *(2026-09-23, audit finding beyond F1-F7)*
Auditing F1/F2 across the repository rather than spot-fixing the two reported sites found the same
read-consistency gap in the Exact Match lane: its `BatchGetItem` was eventually consistent. Exact
rows are **deleted** when a document is withdrawn or turns deprecated, and this lane's passage is
cited directly as evidence, so a stale replica could cite a tombstoned document - against hard
invariant #10. The freshness gate only backstops withdrawals that latched an all-query pause; a
per-document delete has no such backstop. **Trade-off accepted:** 2x the read-capacity cost, on the
handful of keys the classifier detects per query - deliberately small, and the adapter's existing
posture is already fail-closed (it errors on unprocessed keys, on unversioned rows and on rows
missing text). **Rejected:** *relying on the pause* - it only covers withdrawals an operator
latched, not routine deprecation; *accepting the window as tolerable* - a citation of withdrawn
content is exactly the failure this system's corpus rules exist to prevent, and the fix is one
flag. This is a policy call about whether per-document deletes must ride the pause: recorded here
so it is visible rather than buried in a code comment.

<a id="d-32"></a>
### D-32 🟢 Contextual-grounding inputs are clamped in the adapter, not rejected at the edge *(2026-09-23)*
Bedrock documents hard maxima for the contextual-grounding policy - **50,000 characters grounding
source *in eu-west-1*, 1,000 query, 5,000 response** - and the serving edge accepts questions up to **4,000**, four
times the query maximum, with nothing shortening them in between. AWS does not document the
behaviour on exceed; both possibilities are bad and one fix removes both. If it raises, the error
maps to `grounding/backend-unavailable` → **502 after the caller has already paid** for
`RetrieveAndGenerate`. If it silently truncates or skips, the RELEVANCE score that [ADR-0008]'s
refusal gate depends on is quietly degraded - worse, because it is invisible.

**Clamped in the adapter rather than rejected at the edge.** Retrieval still sees the whole
question, so an engineer pasting a stack trace still gets an answer; only the guardrail's view is
shortened. **Accepted consequence:** relevance is judged on the first 1,000 characters, so a
question whose real intent sits in the tail scores low and is refused - the fail-closed direction,
and recorded as a `grounding:input-truncated` trace event rather than left invisible.
**Rejected:** *clamping `MAX_QUERY_CHARS` to 1,000 and returning 400* - it makes a legitimate long
question a caller error and loses answers retrieval could have given; *leaving it* - relies on
undocumented service behaviour on the one path whose whole purpose is honest refusal.
The 5,000 response cap is clamped for the same reason.

> **Amendment (2026-09-24): the grounding-source cap in eu-west-1 is 50,000 characters, not 100,000.**
> This entry, and the adapter, took the figure from the user-guide prose page
> ([guardrails-contextual-grounding-check](https://docs.aws.amazon.com/bedrock/latest/userguide/guardrails-contextual-grounding-check.html)),
> which states one number and never mentions that the real quota is **region-split**. The binding
> figures are in the service quota table
> ([general/gr/bedrock](https://docs.aws.amazon.com/general/latest/gr/bedrock.html), verified
> 2026-09-24):
>
> | Quota | Default | Adjustable |
> |---|---|---|
> | Contextual grounding **source** length in text units | `us-east-1: 100, us-west-2: 100, Each of the other supported Regions: 50` | **No** |
> | Contextual grounding query length in text units | Each supported Region: 1 | No |
> | Contextual grounding response length in text units | Each supported Region: 5 | No |
> | Contextual grounding policy maximum input size in text units | Each supported Region: 106 | Yes |
>
> 1 text unit = up to 1,000 characters, and the three inputs reconcile exactly against the
> 106-unit policy maximum (100 + 1 + 5). **This system is eu-west-1 only**, which falls in "each of
> the other supported Regions", so the ceiling is **50 text units = 50,000 characters - half what
> the prose page advertises**.
>
> `GROUNDING_SOURCE_MAX_CHARS` was 100,000, and a unit test asserted that figure, so the adapter
> would have clamped to a length the region cannot accept and then hit the very 502 this entry
> exists to prevent. Corrected to 50,000 with a second test pinning the truncation direction; both
> go red if the constant regresses (mutation-checked).
>
> **The "headroom today" claim is also wrong in kind, not just in number.** Headroom is not a
> property of the corpus - `numberOfResults` x chunk size drives evidence length, and both are
> configuration. At 512-token chunks the 50,000-character ceiling is reachable well inside the
> documented `numberOfResults` range (max 100). Treat it as a live constraint on retrieval
> breadth, not a distant one.
>
> **`[VERIFY]` at first destination run:** AWS does not document whether the *Knowledge Base* path
> truncates or errors when the assembled grounding source exceeds the cap - the KB path takes only
> `guardrailId`/`guardrailVersion` and gives no control over grounding-source assembly. Our clamp
> protects the `ApplyGuardrail` call we make ourselves; it does not protect the in-call guardrail
> attached to `RetrieveAndGenerate`. Measure that separately.

<a id="d-33"></a>
### D-33 🟢 The retrieval engine is named explicitly; the query Lambda times out before API Gateway *(2026-09-23)*
Two fail-open defaults on the serving path, both found by adversarial review of the remediation plan.

**Engine selection defaulted to the weaker adapter.** `compose.ts` read
`env.RETRIEVAL_BACKEND ?? 'managed-kb'`. That adapter sends no `retrievalConfiguration`, so the
`deprecated != true` filter silently stops applying - an **ADR-0010 corpus-governance control** -
and the answerability judge ([D-24](#d-24)) is gated on `s3-vectors` so it disappears too. A dropped
variable would have downgraded retrieval and weakened refusal **with no error and no alarm**.
Severity was narrower than first reported: `retrieval-stack.ts` passes `backend: 's3-vectors'` as a
hardcoded literal, so the trial could not have silently run the weak path. But a safety property
resting on one literal with no assertion is not a control. The variable is now required, both
stacks state their engine, and a fitness test pins it.

**The query Lambda could outlive API Gateway.** Lambda was 30 s with no explicit integration
timeout set, so the account default applies and the Lambda was not provably first to give up. When
the integration times out first the caller gets an API Gateway 504 it cannot correlate, while the
Lambda runs to completion and writes an audit record saying the query was **answered** - after the
cost counter was incremented. That breaks ADR-0009's "every `/query` is audited" on the failure
path users hit most, and bills for it twice over. Lambda is now 25 s, so the application times out
first and returns its own typed error with a `traceId` and an audit record. The exact API Gateway
integration timeout stays `[VERIFY]` until the first deploy - the fix holds regardless of its value. [verified 2026-12-03: live dev, the `POST /query` integration of `rag-query-api-s3-vectors` has `timeoutInMillis` 29000, and the query Lambda timeout is 25 s]

Also sets Lambda memory explicitly (512 MB, was the 128 MB default) because this function bundles
the whole AWS SDK and cold-start CPU scales with memory; latency here becomes integration timeouts.
Sized for startup, not throughput - steady state is I/O-bound on Bedrock. `[VERIFY]` with real
measurements at the destination.

<a id="d-34"></a>
### D-34 🟢 Each exporter leases only its own source; the export task stays unretried *(2026-09-23)*
**Cross-source lease privilege.** Both exporters carried the identical `lock#*` condition, so the
GitLab exporter could take, forge or delete the **Confluence** lease - defeating across sources the
mutual exclusion [D-28](#d-28) provides within one. Each is now scoped to its own exact key
(`lock#gitlab` / `lock#confluence`), which the source name being known at synth time makes free.
A `Null` condition closes the documented `ForAllValues` hazard (it evaluates **true** when the
request carries no values for the key) so a later key-less operation cannot widen it silently.
Note for anyone revisiting: `StringLike` **is** valid with `dynamodb:LeadingKeys` - AWS's own
multi-tenancy guidance uses it. The change is about least privilege, not operator support; do not
record it as "StringLike does not work" or a future prefix rule will be written as `StringEquals`
and deny everything.

**Why the export task is not retried.** A deliberate departure from AWS's documented default,
which retries all four Lambda service exceptions. That advice assumes an idempotent function; this
exporter writes S3 objects, exact rows and a manifest. The reason is **not** that three of those
errors are safe and one is not - AWS states that on an invocation error the function "may be
invoked multiple times" and its code "might have run completely, partially, or not at all", and
`SdkClientException` specifically covers failing to parse a response the service already sent,
meaning the function ran. And a retry would not help even when safe: the lease no longer
self-matches, so the retry is refused, reports `sourceLocked`, and the branch is skipped -
producing **no watermark** that night. With no slack in the freshness window a silent skip is worse
than a loud failure.

<a id="d-35"></a>
### D-35 🟢 The freshness gate refuses to serve with nothing to enforce; the frontend gate can pass *(2026-09-23)*
Two defects in the **verification layer itself**, found while reviewing a remediation plan rather
than the code. Both were proven by execution, not inference.

**The 28-hour rule was silently absent when no source was configured.** The gate enforces per
configured source; with none, its loop runs zero times and it returns `available`. Executed against
the real adapter: `[]` → `{"decision":"available"}`, while one source with no watermark correctly
returns `blocked`. So it fails **open** on empty configuration and **closed** on missing evidence -
the difference being only whether someone remembered to configure sources. `deploy-production.ts`
already rejects empty source lists, but that is a check in a different program on one path; a raw
`cdk deploy` bypasses it. A safety property that lives outside the serving application is not a
control ([D-33](#d-33)). `compose.ts` now refuses to build the target engine without sources.
Scoped to `s3-vectors` because the legacy stack deliberately wires no freshness and is deleted at
cutover.

**The required `frontend` CI job could never have passed.** It ran `npm ci` → `typecheck` → `test`
→ `build`, but the workspace packages resolve through `main`/`types` pointing at `dist/`, and
`dist/` is gitignored. On a clean runner there is nothing to resolve. Reproduced in a pristine
worktree: `TS2307 Cannot find module '@rag/chat-core'`. It looked green locally only because a
developer tree carries a stale build, which also means earlier "frontend typecheck passed" evidence
was recorded against a contaminated tree. Build now precedes typecheck; verified passing from an
untouched checkout. The deeper fix is TypeScript project references, which would make the ordering
unnecessary rather than merely correct.

**Related observation, recorded rather than changed:** `buildApp()` adds `RagDocsStack` and
`RagWebStack` only when their asset directories exist (`app.ts`), so the same commit synthesizes
**5 stacks locally and 3 in CI** (measured). That is a documented, deliberate trade-off, not a
defect - but it means those two stacks are synthesized only where nothing tests them and tested
nowhere they are synthesized, and it is the mechanism by which the docs site can deploy itself.
AWS's CDK guidance is that *"any given commit always yields the exact same AWS CloudFormation
template ... This makes unit testing much more reliable"*, so this is worth an explicit decision.

<a id="d-36"></a>
### D-36 🟢 `/query` error strings are caller-safe copy; the detail goes to the audit record *(2026-09-24)*
`messageForError` returned `error.reason` / `error.message` verbatim, so two internal strings were
public in the response body:

- **`freshness/paused`** carries `answering is paused: <reason>`, where `<reason>` is **free text an
  operator types at the CLI** when withdrawing a document ([D-27](#d-27) pause control). An operator
  pausing answering to pull a confidential runbook broadcast that sentence to every employee who
  asked a question.
- **`retrieval/permanent`** and every `*/backend-unavailable` carry the **raw AWS SDK message**. A
  real `AccessDeniedException` reads `User: arn:aws:sts::<account>:assumed-role/... is not
  authorized to perform: bedrock:RetrieveAndGenerate on resource: ...knowledge-base/<id>` - account
  id, role ARN and knowledge-base id, rendered in the UI.

**Decision: `messageForError` is an exhaustive switch over `AppError['kind']` returning caller-safe
copy**, mirroring `statusForError` directly above it - no default data arm, so a newly added error
kind is a **compile error** rather than a silent fall-through to a leaky default. Kinds that are
genuinely caller-actionable keep real copy: `cost/over-cap` still says the daily allowance is used
up (it is a budget, not a fault), and `lookup/not-found` still echoes the identifier, which is the
user's own input.

**Fixed at the serving boundary, not in the frontend.** The review that found this located it in
`ragErrorMessage`, which passes the backend string through. That is where it was *rendered*, not
where it was *disclosed*: sanitising there would have left the raw string in the HTTP response body,
visible in devtools and to every other client of `/query` - the standalone SPA, the `/`-served
console, and anything built later. The frontend passthrough is now correct, and its comment - which
justified itself by claiming the backend's messages "are written for humans already" - has been
corrected to name the invariant it actually depends on.

**Accepted consequence: the caller loses diagnostic detail.** That is the point, and it is why the
detail is not discarded - `operatorDetailForError` carries it into the audit record as
`errorDetail`, where an operator can act on it, and every response still carries `traceId` as the
key into that record. **Rejected:** *sanitising without preserving the detail* - it trades a privacy
leak for a blind operator, and both leak tests assert the audit side precisely so nobody "fixes" a
future leak that way. **Reverses if:** per-user identity arrives and a support surface can show
detail to the right person.

Mutation-checked: restoring the passthrough, dropping `errorDetail`, and flattening the cap message
each turn exactly the matching test red.

<a id="d-37"></a>
### D-37 🟢 An answer with zero references is a refusal, not a 502 - and both engines now say so *(2026-09-24)*
`RetrievalPort` is the project's one real seam ([ADR-0012]) with two production adapters. On the
**identical** upstream condition - the knowledge base returned a synthesised answer with **zero
supporting passages** - they did opposite things, each with a comment defending its choice and
neither referencing the other:

| Engine | Behaviour | Caller sees |
|---|---|---|
| `BedrockRetrieval` (legacy managed KB) | `err('retrieval/backend-unavailable')` | **502** |
| `S3VectorsRetrieval` ([ADR-0017] target) | `ok` + empty evidence + `rag-no-references` | **graceful refusal** |

Both were pinned by their own unit tests, so **both suites were green while the implementations
contradicted each other**. Because S3 Vectors is the cutover target, cutover would have silently
converted a 502 into a refusal for an unchanged corpus - a user-visible behaviour change nobody
had decided.

**Decision: the S3 Vectors behaviour is correct; the legacy engine converges on it.** A 502 says
*"we are broken"*. The service was not broken - it answered, and simply found nothing citable.
[[C1]] forbids shipping an answer whose citations resolve to nothing, so the honest outcome is a
refusal. The adapter drops `generatedAnswer`, `synthesise()` then yields `''`, and `AnswerPolicy`
produces the refusal through its existing, already-tested gate.

**The original rationale is retired, not overruled.** The 502 existed to stop *"a permissive
grounding adapter"* shipping an ungrounded answer. `AnswerPolicy` now refuses on zero passages,
zero resolvable citations, or empty answer text **before** it calls the grounding port at all - so
no grounding adapter, permissive or otherwise, can see this case. The guard moved to a better
place; the 502 was the vestige.

**The durable fix is the contract, not the branch.** The rule now lives on `RetrievalPort` itself -
answer-with-no-references is refusal-eligible empty evidence; *neither* answer *nor* passages is a
backend failure - because an interface includes its error modes, and the absence of that sentence
is what let two adapters diverge in good faith. A **parity suite**
(`src/adapters/bedrock/retrieval-contract.test.ts`) drives BOTH adapters through the same
situations; mutation-checked in both directions, so a future divergence fails even when both
per-adapter suites pass.

**One trap recorded so it is not re-introduced:** the engines speak different APIs, so *"a
malformed response"* is not the same payload on both sides. For S3 Vectors it is a
`RetrieveAndGenerate` body with no `output`; for the legacy engine it is a stream that ends with
**no result event** - an event carrying an *empty* result set is the ordinary "found nothing" case
and must stay a refusal. The first draft of the parity suite conflated these and reported a
divergence that was an artefact of the harness. **Parity is asserted on the situation, never on a
literal payload shape.**

**Reverses if:** a future engine can distinguish "answered but deliberately withheld references"
from "found nothing", which would deserve its own kind rather than either existing arm.

<a id="d-38"></a>
### D-38 🟢 An unexpected failure is a typed `serving/unexpected`, never a bare 502 *(2026-09-24)*
`handleQuery`'s contract is that it **returns** a `QueryResponse`. It threw a raw `Error` when the
Router rejected for a reason that was not the request deadline - and `makeApiGatewayHandler` does
not wrap that call - so an unexpected exception anywhere below it (a `TypeError` in an adapter, an
SDK response shaped differently from its types) propagated out of the Lambda as a **bare API
Gateway 502: no body, no `traceId`, and no audit record.** [ADR-0009] requires every `/query`
request to be logged, and this was the one path where an operator most needs the record. Both
awaits leaked - the deadline branch and the no-deadline branch.

**Decision: convert the rejection into a typed result and let the ordinary path run** - caller-safe
copy, a `traceId`, an audit record with `errorKind` and `errorDetail`. The tier is recomputed with
`classify`, which is pure and deterministic, so it is the same lane the Router would have used.

**A new kind rather than a reused one.** `serving/unexpected` is distinct from
`retrieval/backend-unavailable` because the audit record is read **during an incident**, and *"the
retrieval backend is unavailable"* and *"we have a bug"* call for different responses.
Mislabelling the second as the first sends whoever is on call to look at AWS. **Rejected:**
*reusing an existing kind* - cheaper by four edits, and wrong in the log that matters most.

**The contract machinery made this a guided change, which is the point of [D-37](#d-37) and its two
tracers.** Adding the union member produced a compile error at each exhaustive switch
(`statusForError`, `messageForError`), then a red fitness test until
`contracts/query-response.contract.json` learned the kind, then a red client test until the
client's union and `errorTone` did. Four sites, none of them found by memory.

**Accepted consequence:** a genuine bug now returns 502 with polite copy rather than crashing
loudly. That is the right trade for a caller, and the loudness moves to where it belongs - the
audit record and the alarm - but it does mean the `serving/unexpected` count is worth watching
once there is traffic. **`[VERIFY]` at first destination run:** confirm the kind appears in the
audit log and that nothing routine produces it.

Mutation-checked: restoring the raw throw, dropping the no-deadline guard, and relabelling the
failure as a timeout each turn the matching test red.

<a id="d-39"></a>
### D-39 🟢 The sync runs twice a day, so one bad night does not close the service *(2026-09-24)*
Freshness is measured from the exporter's **capture** time, not from when the job finished
([D-27](#d-27)). With a single run at 03:00 the arithmetic was unforgiving: a Monday capture closed the
gate at **07:00 on Tuesday**, and Tuesday's 03:00 run was the only chance to refresh it - so one
failed sync shut answering **four hours later, the same working morning**, before anyone was
reasonably going to notice, let alone fix it. Every individual number looked sensible; the defect
was in how three of them multiplied.

**Decision: two runs, 03:00 and 15:00 UTC.** After one missed run the watermark is at worst 24 h
old against a 28 h ceiling, so answering survives. **Two consecutive failures still close it**, and
should - at that point the ingestion path is genuinely broken and serving stale evidence is the
worse answer. The [D-26](#d-26) "no operator override" stance is untouched: this adds slack, it does not
add an escape hatch.

**The gap must exceed `SYNC_MACHINE_TIMEOUT`.** Each run leases its sources for the machine's whole
timeout, so runs closer together than that would have the second exporting nothing and alerting
every day, by design. 12 h against a 4 h timeout leaves a wide margin.

**`tests/fitness/sync-cadence.fitness.test.ts` pins the RELATIONSHIP, not the numbers** - the three
values live in three files and nothing else relates them. It reads the freshness ceiling off the
synthesised Lambda rather than re-declaring it, because a constant copied into a test agrees with
itself forever. It also asserts the exporters' own schedules stay **disabled**, since an exporter
running on its own cron would contend for the lease the workflow takes.

**A correction worth keeping.** The first version of that test asserted `smallest gap x 2 <
window`. That measures the wrong thing: for `[3, 18]` it yields 18 h when the true worst case is
24 h, so it **understated** and could have passed an unsafe schedule. Consecutive gaps always sum
to a day, so with two or more runs the worst case after one miss is 24 h whatever the split. Found
by a mutation that was expected to fail and didn't.

**Accepted cost:** twice the ingestion runs. Sync is incremental - unchanged documents are not
re-embedded - so the marginal cost is the listing and the manifest diff, not the corpus.
**Reverses if:** the freshness window is ever widened enough that one run a day has real slack.

<a id="d-40"></a>
### D-40 🟢 The freshness alarm window is derived from the cadence, not written down *(2026-09-24)*
Changing the sync to twice a day ([D-39](#d-39)) silently invalidated the alarm that warns before the
gate closes. Its window was a hard-coded **26 h**, justified in a comment as *"longer than the
24-hour nightly cadence plus a full 4-hour machine timeout"*. That premise became false and nothing
failed: 26 h of silence now means **two** missed runs, so the page would have arrived roughly two
hours before admission closed at 28 h. A warning that late is a notification.

**Decision: derive it.** The bound that matters is the longest silence a *healthy* system can
produce - a fast run followed by a slow one, i.e. one schedule gap plus one full machine timeout
(12 + 4 = **16 h**). A 2-hour margin on top gives an **18 h** window against the 28 h gate, so
roughly **ten hours** of warning instead of two.

**Bounded on both sides, because only one bound is the obvious one.** Too late and the page lands
as the service stops. **Too early** and it fires on a slow but entirely correct night, which trains
people to ignore it - the more expensive failure, and the one a single-sided assertion would miss.
The fitness test asserts both, plus a floor on how much warning counts as warning at all, so
*"before the gate"* cannot quietly degrade into *"as the gate shuts"*.

**Also corrected: three plan-board items that were stale.** Checked against the code rather than
carried forward - the export alarm already watches `Errors` rather than DLQ depth (so the
synchronous Step Functions path is covered), the sync alarms already include TimedOut and Aborted
plus the heartbeat, and per-source freshness monitoring already exists. **A stale board is a
production-readiness hazard in its own right:** it sends whoever picks this up next to re-fix
things that are done, and buries the one item that is real.

**Reverses if:** the cadence or the freshness ceiling changes - in which case the derivation moves
with it, which is the point.

<a id="d-41"></a>
### D-41 🟢 A quality bar of zero is not a quality bar *(2026-09-24)*
The P8b general-use gate validates the *record of evidence* that would promote this from an
experimental trial ([D-26](#d-26)) to an endorsed service. It checked each category bar with a
`[0, 1]` range test - which **accepted 0**. A record could therefore be `status: approved`,
structurally complete, with every quality bar set to zero: an endorsement for general use carrying
**no quality requirement at all**, passing the gate whose entire purpose is to make missing
evidence fail closed.

It got through because it arrived **wearing a number**. Every other absence in this record is a
missing field or a placeholder string, and both are caught; a zero is none of those, and a range
check has nothing to say about it.

**Decision: a bar must be strictly greater than zero.** That is the minimal honest tightening - it
rejects "no requirement" without inventing what the requirement should be. **Rejected:** *a floor
like 0.5* - that would be this validator deciding the quality policy, which is the reviewers' job.
**1.0 stays legal**: demanding perfection is implausible, but it is a real choice, and refusing it
would be the same over-reach in the other direction.

**The rest of the validator held up.** Probed for permissive gaps across nine dimensions and this
was the only one: `exactKeys` rejects unknown *and* missing fields, placeholders are caught in
every reference, the case set must be harvested from real queries with a valid digest, and
raw-query retention is bounded by the [D-26](#d-26) one-month window. Coverage went from 5 tests to 15,
every new one asserting a refusal, all mutation-checked.

**Reverses if:** the bars stop being unit-interval scores - a different scale would need its own
floor.

<a id="d-42"></a>
### D-42 🟢 A new withdrawal never inherits the last one's verification *(2026-09-24)*
The operator pause is the **only** lever for urgent withdrawal ([D-26](#d-26)): answering stops until
removal is verified. `resume` records that verification - `s3Verified`, `exactVerified`,
`semanticVerified`, `resumeVerification`, `resumedAt`, `resumedBy` - and `pause` did not clear any
of it. A second withdrawal therefore produced an item that read, simultaneously:

```
engaged: true,  reason: "withdraw runbook B",  engagedAt: <today>
s3Verified: true,  exactVerified: true,  semanticVerified: true
resumeVerification: "<reference from the PREVIOUS withdrawal>",  resumedAt: <last month>
```

An operator or auditor opening that item **mid-incident** sees an active pause that appears to have
already been verified as removed - the exact inverse of what it means, on the one record whose job
is to say truthfully whether removal has been checked.

**Not a serving bug:** `DynamoFreshnessGate` reads only `engaged`, so admission was always correct.
Nothing reads the verification fields programmatically at all - they exist to be read by a **human,
during an incident**, which is precisely why being misleading is the whole of the harm.

**Decision: `pause` REMOVEs the previous cycle's resume evidence.** The asymmetry with `resume`,
which deliberately keeps `reason`, `engagedAt` and `operator`, is intentional and now stated: *who
paused, when and why* is history worth carrying forward; *evidence of a completed check* is not.

**Reverses if:** the control item ever needs to hold a full withdrawal history, in which case each
cycle belongs in its own item rather than being overwritten in place.

<a id="d-43"></a>
### D-43 🟢 The eval harness sends the serving path's retrieval parameters, from a contract both sides read *(2026-09-24)*
`eval/run_eval.py` called `Retrieve` with **no `retrievalConfiguration`**. That was correct when it
was written, against the legacy `MANAGED` KB, which rejects `vectorSearchConfiguration` outright.
It went quietly wrong when the S3 Vectors engine landed, because the serving adapter sends
`numberOfResults: 12` **and** `filter: { notEquals: { key: 'deprecated', value: true } }`.

So the harness scored a different system than the one users hit. The mild half of that is breadth.
The serious half is the filter: **unfiltered retrieval can return a deprecated document, and the
harness would count finding it as a PASS** - a document the serving path is built never to cite
(slice 5, ADR-0010). An eval harness producing numbers that look like production and are not is
worse than no harness, because the numbers get believed and recorded.

**Decision.** The parameters live in `contracts/retrieval-parameters.contract.json`, with a test on
each side of the language boundary. `--backend` is **required with no default**, mirroring [D-33](#d-33):
the two engines take genuinely different requests, and guessing wrong is either a 400 (legacy KB,
loud) or a silently different score (target engine, quiet) - the quiet one is the one worth
designing against.

**Why data and not a comment.** A comment was already tried. `run_eval.py` carried the line *"the
production adapter likewise sends none and relies on the managed default"*, true the day it was
written and false the day the target engine shipped, with nothing to notice. This is the same seam
shape as `contracts/query-response.contract.json` and
`ingestion/tests/fixtures/exact_index_contract.json`: two runtimes that cannot import each other, so
the shared thing is data, and each side asserts against it.

The TypeScript half deliberately **drives the real adapter with a recording client** and asserts the
request that leaves the process, rather than reading `DEFAULT_NUMBER_OF_RESULTS`. A test against the
constant stays green if the builder stops using it. Mutation-checked: dropping the filter, changing
the breadth to 8, and editing the contract alone each turn the TypeScript suite red; making the
harness stop sending the block turns the Python suite red.

**Not taken:** having the harness read the deployed Lambda's environment. It would be closer to
truth and needs live AWS to run, which would make the offline suite un-runnable - the harness's one
real advantage over `run_live_eval.mjs`.

**Scope.** This fixes what the harness *measures*. It does not curate the golden set, calibrate the
bars, or add the LLM judge - ADR-0002 still parks those, and they still gate org-wide rollout.

<a id="d-44"></a>
### D-44 🟢 `repo` and `path` leave the metadata file — 252 bytes that were already inside `url` *(2026-09-24)*
A Bedrock KB **on** S3 Vectors caps custom metadata at **1 KB / 35 keys per vector**
([D-25](#d-25) as amended), and an over-cap vector fails the **ingestion job** — for the whole
source, not the one document. Measured against the real builder, a realistic enterprise document
(subgrouped repo, documentation tree, descriptive title) sat at **969 of 1024 bytes (95%)**, and one
more directory level went **over at 1045**. Nothing bounded it. The failure is invisible to the
existing safeguard: F3 reports documents the exporter could not *read*, whereas an oversized metadata file
writes to S3 successfully and is rejected later at `StartIngestionJob` — so the watermark is
withheld and the 28-hour freshness gate closes answering. **One badly-named file could stop the
service.**

`build_metadata` no longer writes `repo` or `path`. They were not merely unread but **duplicated**:
`url` is `{web_url}/-/blob/{ref}/{path}` and `web_url` embeds the repo, so both values remain in a
field the serving path *does* consume. Nothing reads them — retrieval reads `title`, `url` and
`modified_at`, plus `deprecated` as the filter key
(`src/adapters/bedrock/s3-vectors-retrieval.ts`). Measured result: envelope **597 → 491**, the
realistic document **969 → 717 (95% → 70%)**, and the path that used to exceed the cap **1045 →
755**. Structurally, `path` is now charged **once** rather than twice, so deepening a path costs
half what it did.

**`commit` and `source` are kept deliberately.** `commit` is provenance the url may not carry — the
url uses `ref`, which can be a branch name rather than the SHA the content was read at — and
`source` is the obvious key for a future filter-by-source. Together ~154 bytes; taking them is a
separate decision on its own merits, not part of this one.

**Scope and honesty.** This is headroom, not a bound: a long enough path still tips over, and the
behaviour when it does is unchanged. Option B in
`metadata-cap-plan.md` (deleted 2026-12-02; outcome recorded here) (deleted 2026-12-02; outcome recorded here) (skip the document and
report it, the F3 shape) remains the real bound and still wants an ADR, because it quietly shrinks
an ADR-0010-approved corpus. Below the ADR bar as a `D-#` because nothing is omitted, no citation
changes and no consumer is touched. The DynamoDB exact-lookup index still stores `repo` and `path`
in full (`aws_adapters.py`) — different store, no such cap.

**One thing this surfaced.** `scripts/gen-seed-sidecars.mjs` reimplements the metadata shape in
JavaScript, and regenerating the seed corpus after the Python change silently reproduced the **old**
shape — nothing compared the two. `ingestion/tests/test_metadata_size_budget.py` now asserts the
seeded key set equals what the real `build_metadata` emits, which is the cross-language guard the
pair never had. Mutation-checked both ways: re-adding `repo` to the Python builder fails four tests,
and drifting the JS generator fails the seed guard by name.

<a id="d-45"></a>
### D-45 🟢 Models are configuration; EU residency is a rule *(owner, 2026-11-18)*
Owner rule: data must stay in the EU. Storage stays in eu-west-1; model calls may use `eu.`
cross-region inference profiles, which keep prompts inside the EU geography. Any other
geography-prefixed profile (`global.`, `us.`, `apac.` …) is refused at synth and in the reviewed
production config (`assertEuModelArn`, `infra/config.ts`). The generation model stays `modelArn`;
a new optional `answerabilityModelArn` (env `ANSWERABILITY_MODEL_ARN`, default `MODEL_ARN`) lets the
yes/no judge run on a cheaper model. `scripts/deploy-dev.sh` takes `MODEL_PROFILE_ID` instead of a
hard-coded Sonnet 4.5 lookup. The embedding model stays fixed on purpose: changing it replaces the
index and the KB ([D-22](#d-22)). This tightens ADR-0017 risk 5 to an enforced rule.

**Amendment (2026-11-18, dev account).** Live check: `eu.anthropic.claude-sonnet-4-5-20250929-v1:0` is Legacy and Bedrock refuses it. `eu.anthropic.claude-haiku-4-5-20251001-v1:0` is Active and accepts calls. The 5.x Claude models are not available for this account. The `scripts/deploy-dev.sh` default `MODEL_PROFILE_ID` is now the Haiku 4.5 profile. Production still chooses its model by measurement.

<a id="d-46"></a>
### D-46 🟢 pnpm replaces npm; the toolchain is pinned and checked by `scripts/doctor.sh` *(owner, 2026-11-18)*
Owner rule: use pnpm 12 everywhere. `packageManager` in both `package.json` files pins the exact version
(pnpm switches itself to it; no Corepack; install once with the standalone installer). Lock files are
`pnpm-lock.yaml` (root, `frontend/`, and the Backstage plugin). `frontend/` is its own pnpm workspace; the
plugin stays outside it, as its own pnpm root with its own `pnpm-workspace.yaml` and lock file. Each
`pnpm-workspace.yaml` carries `allowBuilds`, a decision for every dependency build script (`esbuild` runs,
`fsevents` does not), because the default `strictDepBuilds` fails the install otherwise. Docs and scripts call
`pnpm run <name>`, since built-ins such as `pnpm deploy` win over same-named scripts. `tests/doc-unsafe-commands.test.ts`
and `tests/deploy-script-cli.test.ts` pin the pnpm spelling. `.python-version` (3.14, the CI image),
exact pins in `requirements-docs.txt` and `scripts/doctor.sh` close the rest of the toolchain gap. Node on a
laptop may be newer than `.nvmrc`; the doctor reports it, and CI and the Lambdas stay on 24.

<a id="d-47"></a>
### D-47 🟢 The Jira live tier is deleted *(owner, 2026-11-18)*
Removed: the Jira adapters and client (`src/adapters/jira/`), `LiveDataPort` and `FakeLiveData`, the
Router's live overlay, the `liveDegraded` audit field, the `live/timeout` and `live/unavailable`
error kinds (errors, handler, frontend type, response contract) and the `JIRA_*` environment
variables. Reasons: the owner deferred it, no deploy setting ever enabled it, and reading Jira
through an unauthenticated API would bypass the employee-readable rule of
[ADR-0010](adr/0010-the-corpus-holds-only-content-that-every-employee-can-read.md). Exact identifiers declared in GitLab
front matter still resolve through the exact index; the `jira-key` identifier kind stays. The
declared `live` lane stays in the `Tier` union and the contract (unreachable, as before). Re-adding
a live tier is new work. A test (`tests/no-live-tier.test.ts`) keeps the identifiers out.

<a id="d-48"></a>
### D-48 🟢 The query API is public and unauthenticated; the IP allowlist is removed *(owner, 2026-11-18)*
The owner chose to keep the API public. The resource policy, the `allowedCidrs` key and IP detection
in `scripts/deploy-dev.sh` are deleted. This is a **confidentiality** risk as well as a cost risk:
anyone who finds the URL can read the approved corpus through answers and Citations, and post
feedback. Cost controls (reserved concurrency, throttling, daily cap) stay. Backstage is the intended
route, not an enforced boundary. Audit policy: answered requests fail closed, rejected requests are
logged best effort. Rejected for now: a secret header added by the Backstage proxy, and a private API
Gateway endpoint through an `execute-api` VPC endpoint. Supersedes the IP allowlist and ADR-0009; see
[ADR-0019](adr/0020-the-api-is-public-unless-a-shared-secret-header-protects-it.md).

<a id="d-49"></a>
### D-49 🟢 One grounding check per answer, in the Answer policy *(2026-11-18)*
Each answer was checked for contextual grounding twice: once by the guardrail attached in-call to
`RetrieveAndGenerate` (and to `AgenticRetrieveStream` on `CUSTOM`), and again by `AnswerPolicy`
through `ApplyGuardrail`. That guardrail holds only the grounding policy, so the in-call copy added
a second guardrail charge and one more evaluation hop per answer, and decided nothing the Answer
policy does not decide again. Both retrieval adapters now send no guardrail configuration
(`S3VectorsRetrieval`, `BedrockRetrieval`; `src/compose.ts` no longer passes one). Contextual
grounding runs once per answer, in `AnswerPolicy.finalise`, the single answer gate (AGENTS.md
rule 5). Result: one guardrail charge and one fewer hop per answer. The guardrail resource, its
version and the `bedrock:ApplyGuardrail` grant stay, because the Answer policy uses them.
A later change attaches a separate, non-grounding guardrail in-call (prompt attack and content
filters on the question, PII masking on the answer); it must not hold a grounding policy. This
amends [D-08](#d-08) and closes the `[VERIFY]` in [D-32](#d-32) about the in-call grounding source.

<a id="d-50"></a>
### D-50 🟢 One shared ingestion engine; each source is an adapter *(2026-11-18)*
GitLab and Confluence now run on one engine, `ingestion/common/engine.py`. It owns SHA-gated
writes of bodies and metadata files, exact-index rows supplied by the adapter, Tombstones, fail-closed
listing, completeness, saving the sync state, the unconditional ingestion trigger, the one
`SyncResult` and the one run summary. An adapter has two operations: `list_changes(state)` and
`fetch(ref)`. It also encodes its own persisted state, so the existing manifests stay readable
until the change-detection rework replaces them. `common/handler.py` (`run_export`) is the one handler body. It
takes the source lease ([D-28](#d-28)) before the first write. There is one S3 store
(`common/aws_adapters.py`), and no source package imports another; a test enforces this.
Deployment is unchanged: the two Lambda handler strings, logical IDs, roles, grants, lease keys
and alarms stay per source, pinned by `tests/ingestion-engine-synth.test.ts`. The handler strings
stay because the fitness tests pin them. Rejected: a CDK loop over a single construct. It would
churn the legacy stack and the attachment grants, and gain nothing.

<a id="d-51"></a>
### D-51 🟢 Static stacks are opt-in by context flag, not by a build folder *(2026-11-18)*
`buildApp()` used to add `RagDocsStack` / `RagWebStack` when `site/` or
`frontend/apps/standalone/dist` existed, so the same commit synthesized 3 or 5 stacks depending on
local files (see the observation under D-21 below). Now `--context docsStack=true` and
`--context webStack=true` are the only switch; a build folder alone changes nothing. A flag with no
built assets fails at synth with the path and the build command. `buildApp(context?)` takes the
same flags for tests (`tests/static-stacks.test.ts`). Not in this decision: removing the CloudFront
chat stack and the dev-only `GET /` console route (other work).

**Amendment (2026-11-18, owner request: every service that is not needed is
removed).** `RagWebStack` is gone: `buildWebStack`, `APP_DIST_PATH`, the `webStack` flag, the SPA
rewrite option of `StaticSiteConstruct` and `scripts/deploy-web.sh` are deleted. The standalone Vite
app stays as a local dev harness only (`pnpm --filter standalone run dev`), with no stack and no deploy
script. `RagDocsStack` stays opt-in by `docsStack=true`. The `GET /` query console is dev only:
`QueryApiConstruct` takes `queryConsole`, which `buildApp()` and `buildRetrievalStack()` set to
`!isProd`, so the production template has no `GET` method and no `QueryApi/UiFn`
(`tests/query-console.test.ts`). `scripts/smoke.mjs` no longer probes `GET /`, and the expected smoke
block in `docs/deploy-to-a-new-aws-account.md` drops that line. Tests changed with this entry:
`tests/static-stacks.test.ts` (the `webStack` test now asserts that no synth contains `RagWebStack`),
`tests/doc-unsafe-commands.test.ts` (the `never` exemption names only `RagDocsStack`) and a comment
in `tests/stack-namespace.test.ts`; no fitness test changed.

<a id="d-52"></a>
### D-52 🟡 ADR AWS facts refreshed; S3 Vectors reconfirmed for cost *(owner, 2026-11-18)*
AWS facts re-checked on 2026-11-18 and added as dated amendments (no history rewritten):
[ADR-0011](adr/0011-an-aws-claim-needs-live-evidence-before-code-relies-on-it.md) (CloudFormation now has
Knowledge Base type `MANAGED`), ADR-0015
(KB hybrid works on RDS, OpenSearch Serverless and MongoDB, not S3 Vectors; 12 Managed KB connectors)
and [ADR-0017](adr/0016-the-system-is-2-stacks-around-a-knowledge-base-on-our-own-s3-vector-bucket.md) (Sonnet 4.5 is Legacy; the
Managed KB now has native CloudFormation, hybrid search and a reranker).
The owner reconfirmed S3 Vectors for cost. This is a recorded trade-off, not a new engine decision.

<a id="d-53"></a>
### D-53 🟢 Every question is generated, grounded and capped; exact hits become `related` links *(2026-11-18)*
The exact lane is removed. It answered any question that matched a loose identifier pattern with
the top exact chunk and no model call. Ordinary questions matched: "read/write" and "ci/cd" as
repos, "UTF-8" and "EU-WEST-1" as Jira keys. The grounding check compared that chunk with itself,
and the lane skipped the daily cap. Now the Router runs one lane for every question: freshness gate,
cost guard, exact lookup (only on detected identifiers), generate, Answer policy. Each answered
question consumes one unit of the cap. An exact hit that the answer does not cite is returned in
`related` as `{ title, url }`, never as a citation. RetrieveAndGenerate generates only from
Knowledge Base retrieval and cannot take caller-supplied passages; supplying exact documents as
Evidence is decided on the Converse path. An exact-lookup backend failure still stops
the request with `lookup/backend-unavailable`. The exact fail-soft path is gone, so the response
field `degraded` is always `false`.
Changed pinned tests: `classifier-ambiguity.test.ts` (an error code is now a jira-key in the answer
lane, not the exact lane), `classifier.test.ts`, `router.test.ts` (exact-lane and fail-soft cases
replaced) and `tests/lane-reachability.test.ts` (`reachableLanes` is now `agentic` only).
`contracts/query-response.contract.json` pins `relatedLinkFields`, checked by
`tests/fitness/query-response-contract.fitness.test.ts` and the `rag-chat-core` contract test.

Tests changed with this entry also include `src/adapters/bedrock/retrieval-error-map.test.ts`: the degrade/surface block read the Router's transient set, which no longer exists; it now pins that no degrade path returns, and the 3 transient SDK names map to `retrieval/backend-unavailable`.

<a id="d-54"></a>
### D-54 🟢 The query construct has no fail-open defaults *(2026-11-18)*
`QueryApiConstruct` requires an explicit `backend` (`managed-kb` or `s3-vectors`) and an explicit `freshnessTable`. The old defaults (`managed-kb`, and the cost table as freshness table) are removed, and omitting either value throws at synth. The legacy `RagStack` now passes `backend: 'managed-kb'` and `freshnessTable: costTable` itself, so the legacy choice is visible at the call site. `freshnessSources` stays optional (empty means no source watermarks are required).

<a id="d-56"></a>
### D-56 🟢 Model spend is tagged; every model destination is checked at deploy *(2026-11-18)*
`modelArn` and `answerabilityModelArn` now accept an `application-inference-profile` ARN. The owner
creates one profile per model with the tag `project=rag-system`, so model spend falls under the
budget's `user:project$rag-system` filter ([ADR-0018](adr/0007-3-independent-layers-control-the-cost-of-the-whole-project.md)).
An application profile has a random id, so the `eu.` prefix rule of [D-45](#d-45) cannot see where
it routes. The deploy tooling now resolves every model ARN with `GetInferenceProfile` and refuses
any destination region outside `ALLOWED_MODEL_REGIONS` (`infra/model-residency.ts`). The default set
is the 8 European regions `eu.` profiles may route to; London and Zurich are outside the EU, and
the owner can remove them. A foundation-model ARN must be in eu-west-1; a reranker ARN can be in
any allowed region, because the EU has Rerank only in eu-central-1. The `eu.guardrail.v1:0`
profile is checked against its documented destinations, because `GetInferenceProfile` cannot
resolve it. `pnpm run deploy:review` and `scripts/deploy-dev.sh` run the check and print each
model's destination regions. CDK synth stays AWS-free. Steps: `docs/17_secrets_and_tokens.md` §2.
*(Amended 2026-11-18, [D-107](#d-107): CDK creates the tagged profile; the deployer passes only the `eu.` profile.)*

<a id="d-57"></a>
### D-57 🟢 Generation temperature and max output tokens are CDK context *(2026-11-18)*
`S3VectorsRetrieval` sends `generationConfiguration.inferenceConfig.textInferenceConfig` on
`RetrieveAndGenerate`: `temperature` from context `generationTemperature` (0 to 1 inclusive,
default 0.2) and `maxTokens` from `generationMaxTokens` (integer 64 to 4096, default 800).
`topP` is never sent. Own parsers in `infra/config.ts` (the unit-interval parser rejects 0 on
purpose). The stack always writes `GENERATION_TEMPERATURE` and `GENERATION_MAX_TOKENS` to the query
Lambda. In `deployment/*.json` the keys are optional: `generationTemperature` and
`generationMaxOutput` (renamed because the secret-key scan rejects any key containing "token").
Unverified: whether `RetrieveAndGenerate` applies its own default when the config is absent.

<a id="d-58"></a>
### D-58 🟢 Custom generation prompts need both `$search_results$` and `$output_format_instructions$`; stay `off` *(2026-11-18)*
AWS requires `$output_format_instructions$` in a custom `promptTemplate` for Citations to work. D-23 named only
`$search_results$`, so a template with that alone passed validation and could still lose citations. Both
`resolveGenerationPromptTemplate` (cold start) and `parseDeploymentConfig` now refuse a custom template
missing either placeholder. The default stays `off` (Bedrock's own prompt). **Reverses if:** a live Citation proof
shows a template with both placeholders returns populated `retrievedReferences`; only then may one be switched on.

<a id="d-59"></a>
### D-59 🟢 AWS dependencies moved to current minors; majors left to a later change *(2026-11-18)*
Minor and patch upgrades only, one pnpm install, no code change. Before to after: `aws-cdk-lib` 2.260.0 to 2.277.0, `aws-cdk` 2.1128.0 to 2.1148.1, `constructs` 10.6.0 to 10.8.1, all six `@aws-sdk/*` clients 3.1073.0 to 3.1170.0, and the local-only `ingestion/requirements.txt` boto3 pin 1.43.34 to 1.44.5 (the Lambda uses its runtime's boto3; the pin is for local parity). No `allowBuilds` change. Left behind: `@types/node` 22 to 26, `eslint` 9 to 10, `typescript` 5 to 7 and `vitest` 2 to 5 are majors; `esbuild` 0.28.1, `tsx` and `typescript-eslint` are not AWS packages and stay out of scope. `cdk synth` diff (before vs after) is asset hashes only, plus 3 real changes: the CDK `BucketDeployment` Lambda gains `Architectures: arm64` and `MemorySize: 1024` (new library defaults; replaces that function on deploy), and the daily `AWS::Budgets::Budget` gains `ResourceTags: project=rag-system` (CDK now tags the budget itself; the `user:project$rag-system` cost filter is unchanged). No `cdk.json` flag was needed. A new warning lists 84 unset feature flags (was 80).

<a id="d-60"></a>
### D-60 🟢 `rag-chat-core` owns one answer view-model; each surface only renders it *(2026-11-18)*
The standalone chat UI and the Backstage plugin each decided for themselves what a Refusal says,
which badges show, how a citation reads and how a cap, pause or blocked network is worded.
`packages/rag-chat-core/src/answer-view.ts` now holds those decisions: `toAnswerView(answer)`
returns a refusal view or an answer view (body, numbered `CitationView` list, `BadgeView` list),
and `toErrorView(error)` returns tone, title and message. Both surfaces draw the result; they keep
only their own styling (CSS classes, Material UI components, the severity colour for a tone).
A new display field (index age, `related` links) is added in `toAnswerView` once. The module is in
the base `@rag/chat-core` entry point, so the plugin's vendoring is unchanged. This change adds no
field to the response contract, so the stale-index, partial-index and related-links states are
not modelled yet; later work adds them.

<a id="d-61"></a>
### D-61 🟢 Ingestion error policy: retries, then unread; permanent failures are quarantined *(2026-11-18)*
Transient errors (HTTP 5xx, 429, timeouts, connection resets) are retried for every source request
by `ingestion/common/retry.py`: at most 4 attempts, full-jitter backoff from 1 s capped at 20 s
per wait, `Retry-After` honoured up to 60 s, and at most 180 s of waiting per run. A document that
still fails is unread: its object stays and the run is incomplete, so the watermark is withheld
and the next run tries again (engine: D-50). A document that is not UTF-8 or is over 1 MiB is
quarantined by the engine: the sync state records its path, GitLab blob id or Confluence page
version, and reason, and the document is not fetched again until that token changes, also when
the whole tree is walked. A quarantine does not make the run incomplete. Each quarantine writes one
`RAG_INGEST_QUARANTINE` log line; a metric filter per text exporter alarms through OpsAlerts. To
skip a quarantined file without downloading it, the GitLab client now lists the tree with blob ids
and reads each file in `fetch`. Nothing is ever Tombstoned because it could not be read.
Choices: `Retry-After` above 60 s is waited as 60 s, and only its seconds form is read.

**Amendment (2026-11-18, failure mode D5.1): a metadata file over the KB metadata cap is quarantined.**
A Bedrock KB on S3 Vectors caps custom metadata at 1 KB and 35 keys per vector (D-25 as amended,
[D-44](#d-44)). S3 accepts a larger metadata file, but the ingestion job then fails for the whole
source on every run. Before it writes anything for a fetched document, the engine now calls
`check_metadata_cap` (`ingestion/common/engine.py`). The check measures the whole metadata file as
written, in UTF-8 bytes. This is an upper bound on its `metadataAttributes`. It also counts the
keys in `metadataAttributes`. The budget keeps a margin for the metadata that Bedrock adds per
vector: at most 921 bytes (90 % of 1,024) and 30 keys (35 - 5). A document over the budget is
quarantined with reason `metadata-over-cap` on the same path as not-UTF-8 and over-1-MiB documents:
its stored body and metadata file stay, nothing is written, one `RAG_INGEST_QUARANTINE` line is logged,
it counts in `quarantined`, and the commit sets `partial`. It is fetched again only when its
version changes. `Document` gains `scope` and `path` (set by both adapters) for the quarantine
record. The cap values `KB_METADATA_CAP_BYTES` and `KB_METADATA_CAP_KEYS` now live in the engine;
`ingestion/tests/test_metadata_size_budget.py` imports them (same values, 1,024 and 35). Realistic
metadata files measure 717 to 762 bytes, and the seed corpus at most 552, so none is quarantined. Tests:
`TestMetadataOverCap` in `ingestion/tests/test_error_policy.py`. No fitness test, alarm or grant
changed: the existing `QuarantineAlarm` metric filter matches the new reason.

<a id="d-63"></a>
### D-63 🟡 API protection is a configuration switch with one mode, `none` *(2026-11-18)*
`apiProtection` is CDK context and an optional `context` key in the deployment config (default `none`). An unknown value fails synth, and config validation, with the allowed list. The modes live in one registry, `infra/api-protection.ts`; `QueryApiConstruct` spreads the chosen mode's `RestApi` props at the comment left above `new RestApi`, so adding a mode touches that one file. Only `none` exists: it keeps the API public as in [ADR-0019](adr/0020-the-api-is-public-unless-a-shared-secret-header-protects-it.md). Owner decision: the target account's pattern is unknown until the deployer-side answers arrive, so the second mode (and its own ADR and fitness-test change, as ADR-0019 requires) is follow-up work. Conditional on that answer.
*(Amended 2026-11-18: only `none` existed when this entry was written. [D-95](#d-95) added `secret-header`, so there are 2 modes, `none` and `secret-header`.)*

<a id="d-64"></a>
### D-64 🟢 `CLAUDE.md` imports `AGENTS.md`; the `docs/05` mirror is deleted *(2026-11-18)*
Claude Code reads `CLAUDE.md` and ignores `AGENTS.md` when both exist. The old 29.9 KB `CLAUDE.md` carried stale facts (old account, IP allowlist, Haiku, Managed KB as target). It is now `@AGENTS.md` plus one Claude-only note, so every agent reads one rulebook. The docs mirror and its nav entry are deleted; links point to `AGENTS.md`. The plan, spec and work items were already committed (caaf612).
Where the old facts went:
- Moved to `AGENTS.md`: one answer gate and `maxAgentIteration` (rule 5), no per-team cost (6), shared engine and no ACL or Jira tier (7), audit fail-closed policy (8), fact-check and `[VERIFY]` (10), no new frameworks (11), `ManagedKbConstruct` only (12), the lint-versus-fitness layering gotcha, progress pointer to `docs/PROJECT-PLAN.md`.
- Already in `AGENTS.md`, `docs/adr/` or this log: the decision ledger (ADRs 0001-0019, D-#), EU only, models as configuration, SHA gate and tombstones, tests are author-owned, the green checkpoint, deploy rules.
- Obsolete, dropped: the "Status" banner, "Resolved live (2026-06-23)", "Still open" and "The hinge" blocks (status; the board and `docs/STEP0_CONSOLE_GATE.md` hold it), IP allowlist text (ADR-0019), "Haiku is intended", `RETRIEVE_BACKEND` and cutover narrative (ADR-0017), the invariant-enforcer audit (the fitness tests are the record), the "no tests" incident story (one line kept), the four review habits (worked examples stay in `docs/review-log.md`).
Known gap: `docs/system/architecture.md` and two source comments cite `CLAUDE.md` for facts it no longer holds; they point at ADRs in spirit and are left for a docs pass.

<a id="d-65"></a>
### D-65 🟡 Shared agent settings deny every deploy entry point except `scripts/deploy-dev.sh` *(2026-11-18)*
`.claude/settings.json` is committed: allow list for the green checkpoint, `scripts/doctor.sh`, read-only
git and `./scripts/deploy-dev.sh`; ask for `./scripts/deploy-dev.sh *--deploy*`; deny `cdk deploy`,
`run deploy`, `deploy:production`, `deploy-production.ts deploy` and the secret files (`.env*`, `gl.json`,
`cf.json`). A PreToolUse Bash hook, `scripts/block-non-dev-deploy.sh` (tested in
`tests/block-non-dev-deploy-hook.test.ts`), blocks the same commands plus `GITLAB_CI=` and `env=prod`.
`.claude/settings.local.json` is machine-local and ignored. The hook and deny rules see only the typed
command, not what a package script expands to, so they are a convenience; production protection stays in CI
and IAM. No Codex project config is added (Codex reads `AGENTS.md`; no repo-level rule format was
adopted). **Pending:** the owner's approval of the rule set (status stays 🟡 until recorded here).

<a id="d-66"></a>
### D-66 🟡 Root tooling on current majors, except TypeScript 6 not 7 *(2026-11-18)*
Root workspace only, no code or config change; `frontend/` is left to a follow-up. Before to after: `@types/node` 22.20.0 to 24.19.2 (`^24`, pinned to the Node 24 Lambda and CI runtime, not the latest 26), `eslint` 9.39.4 to 10.15.0, `vitest` 2.1.9 to 5.1.1, `typescript` 5.9.3 to 6.0.3, `typescript-eslint` 8.61.1 to 8.73.0, `esbuild` 0.28.1 to 0.28.2, `tsx` 4.22.4 to 4.23.15. No `allowBuilds` change. **TypeScript 7 is blocked:** `tsc` 7.0.2 typechecks the repo clean, but `typescript-eslint` 8.73.0 declares `typescript >=4.8.4 <6.1.0` and `eslint .` fails with `Error: typescript-eslint does not support TS 7.0.`. **Reverses if:** a `typescript-eslint` release supports TypeScript 7; then move to 7.

<a id="d-67"></a>
### D-67 🟢 `deploy-dev.sh --preflight` checks the account read-only; `--deploy` runs it first *(2026-11-18)*
`./scripts/deploy-dev.sh --preflight` prints one PASS, FAIL or WARN line per check, a `fix:` line under each FAIL, and exits 1 on any FAIL. Checks: caller account equals `expectedAccountId` (`--context expectedAccountId=` or `EXPECTED_ACCOUNT_ID`, same meaning as the production-config key); region is eu-west-1; the `CDKToolkit` stack exists; each configured model (`MODEL_ARN` or `MODEL_PROFILE_ID`, plus `ANSWERABILITY_MODEL_ARN`) resolves through `get-inference-profile`, then each base model passes `get-foundation-model-availability` with `authorizationStatus` AUTHORIZED, `entitlementAvailability` AVAILABLE and `agreementAvailability.status` AVAILABLE; Anthropic base models need `get-use-case-for-model-access` to succeed (fix: `put-use-case-for-model-access` or the console); `check_model_residency` ([D-56](#d-56)) runs once on the resolved ARNs; `opsAlertEmail` is set. `regionAvailability` is reported but never fails the check, because profile-only models can report it as not available while the `eu.` profile works. The `project` cost-allocation tag is a WARN only: AWS lists a tag only after tagged resources exist, and in an Organization only the management account can activate it. Only read calls run; `tests/deploy-preflight-cli.test.ts` uses a fake `aws`. `--deploy` stops before any CDK command when preflight fails. Consequence: `--deploy` now also needs `expectedAccountId` and `opsAlertEmail`.

*Amended 2026-11-18 (first live dev deploy):* preflight reported `eu.anthropic.claude-sonnet-4-5-20250929-v1:0` usable (availability AVAILABLE, use case on file), but the first `/query` got HTTP 404 from BedrockRuntime: "This Model is marked by provider as Legacy and you have not been actively using the model in the last 30 days". Availability does not prove a model can be invoked. Two checks are added per model: (1) `aws bedrock get-foundation-model` for each base model; `modelDetails.modelLifecycle.status` other than ACTIVE is a FAIL (not a WARN, because a Legacy model can be refused outright), fix "choose an ACTIVE model: deploy with MODEL_PROFILE_ID=eu.<model>"; (2) 1 `aws bedrock-runtime converse` call with `maxTokens` 1 to the inference profile ARN, a FAIL with the service message when refused, about 1 output token per run. The probe is the only non-read call; `PREFLIGHT_SKIP_MODEL_PROBE=1` turns it into a WARN for accounts that forbid invocations.

<a id="d-68"></a>
### D-68 🟢 Answer generation is its own seam; Evidence carries no generated text *(2026-11-18)*
This is the slice [ADR-0012](adr/0012-a-port-is-a-real-seam-only-with-2-production-adapters.md) anticipated ("`GenerationPort` - deleted until a slice sets `generateResponse=false`"). `RetrievalPort` becomes `AnswerGenerationPort` (`src/modules/ports/answer-generation-port.ts`): `generate(query)` returns a **Draft** (generated text, Evidence, retrieval trace) or a `RetrievalError`. `Evidence.generatedAnswer` and the Router's `synthesise()` are deleted; the Router passes `draft.text` and `draft.evidence` to `AnswerPolicy.finalise`. Production adapters are unchanged in name: `S3VectorsRetrieval` (RetrieveAndGenerate) and the legacy `BedrockRetrieval` (deleted later, D-127). Both pass one seam suite, `src/adapters/bedrock/answer-generation-seam.test.ts`, which replaces the D-37 parity suite; the Converse adapter joins it. One in-process module, `src/adapters/bedrock/knowledge-base-retrieval.ts`, owns the vector search settings, the only Knowledge Base result-to-Passage mapping (it was in `s3-vectors-retrieval.ts` twice) and the plain `Retrieve` call. Passages now carry `key` (the S3 object key) and, where the API returns one, `score`. The retrieval trace lists each source the engine exposes with `cited`: RetrieveAndGenerate gives cited references only, without scores; `Retrieve` (Converse path) gives every result with its score; no second `Retrieve` call is added. Rerank stays a step inside the Converse adapter, not a port. Also: (1) the port takes no `mode`: no route sent `simple` after [D-53](#d-53), so both adapters' plain-`Retrieve` lanes and their tests are removed (the S3 Vectors `Retrieve` mapping and filter tests move to the module's tests; `retrieval-parameters.contract.test.ts` drives the module); `RetrievalMode` stays in the classifier for the later outcome-record rework. (2) The answerability judge now runs on every grounded answer when wired: its skip for answers without `generatedAnswer` served the exact tier, which D-53 removed; the test that pinned the skip is deleted. (3) Edge case: a RetrieveAndGenerate response with citations but empty output text used to answer with the top passage's text; it now refuses (empty Draft text). `tests/fitness/adapters.fitness.test.ts` changes with this entry (port and fake renamed only).

<a id="d-69"></a>
### D-69 🟢 The Router is a Query pipeline with one outcome; response and audit record are two projections *(2026-11-18)*
`Router.run(query, signal?)` classifies once, runs freshness gate → cost guard → exact lookup → generate → Answer policy, and returns one `QueryOutcome` (`tier`, `result`, `retrievedPassages`, `related`). It never throws: an aborted deadline becomes `retrieval/timeout` and an unexpected rejection `serving/unexpected`, both with the tier, so the handler no longer calls `classify()` again. In `src/modules/serving/handler.ts`, `toResponse` and `toAuditRecord` are the only builders of the response and the audit record; edge-rejected requests from `lambda-handler.ts` go through the same `toAuditRecord` via `auditRejected`. `AUDIT_FAILURE_POLICY` states the [ADR-0019](adr/0020-the-api-is-public-unless-a-shared-secret-header-protects-it.md) policy once: a request that reached the pipeline fails closed (also when the write throws), an edge rejection is best effort. `Router.route()` and `routeWithMetadata()` are removed, and the unused `degraded`/`degradationKind` audit fields (dead since [D-53](#d-53)) are deleted. Router tests run at the `handleQuery` seam. A new outcome field (freshness `index`, retrieval trace) is one edit to `QueryOutcome` plus the projection that reads it.

<a id="d-70"></a>
### D-70 🟢 The ingestion engine is the only writer of the source record *(2026-11-18)*
The source record is the lease (`lock#<source>`) and the Source Watermark (`source#<source>`: `snapshotCapturedAt`, `indexedAt`, `jobId`, `partial`) on the control table. Only `ingestion/common/lease.py` writes it. The sync workflow writes no DynamoDB item: it invokes the exporter Lambda again with `action: commit` (`CommitSource-<n>`, after a `COMPLETE` job with zero document failures and a complete export) or `action: release` (every other path). The commit is one `TransactWriteItems`: `Put` `source#` and `Delete` `lock#` with `ConditionExpression leaseOwner = :me`; there is no separate `ConditionCheck`, because DynamoDB refuses two actions on one item in a transaction. A commit for a run that no longer owns the lease raises `LeaseLost`, writes nothing, and the branch alerts and fails. A retried commit that already landed finds its own `jobId` and writes nothing. `partial` is true while the run quarantined documents; the next commit with none clears it (a later change adds stale projects). `indexedAt` is now the commit time in the Lambda, not `$$.State.EnteredTime`. Lease expiry is unchanged. Each exporter's IAM grant covers its own `lock#<source>` and `source#<source>` keys only. `contracts/source-record.contract.json` pins the item; `ingestion/tests/test_source_record.py` (writer) and `src/adapters/dynamo/source-record.contract.test.ts` (reader) test against it. Fitness tests changed under this entry: `stack-ownership`, `sync-alarms` (`MarkFresh-<n>` became `CommitSource-<n>`; the exporter grant now includes `source#<source>`) and the new `source-record.fitness.test.ts`. **[VERIFY at first live run]:** IAM authorizes `TransactWriteItems` per action (`PutItem`, `DeleteItem`), and botocore exposes `CancellationReasons` on the cancelled-transaction error. [verified 2026-12-03: AWS docs, Using IAM with DynamoDB transactions, https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/transaction-apis-iam.html: the per-action `dynamodb:PutItem` and `dynamodb:DeleteItem` grants apply inside `TransactWriteItems` (condition key `dynamodb:EnclosingOperation`); the botocore DynamoDB model (AWS CLI 2.36.43) gives `TransactionCanceledException` the members `Message` and `CancellationReasons`]

*Amended 2026-11-18 (review `caaf612..HEAD`):* (1) A retried commit that finds its own `jobId` is accepted only while `lock#<source>` is gone or still owned by the same run; a delayed retry after another run took the lease raises `LeaseLost` and writes nothing. (2) The commit keeps plain Python values in `TransactWriteItems`: the table comes from `session.resource("dynamodb").Table(...)`, and boto3 serializes AttributeValues on that resource's `meta.client` for every DynamoDB operation (`boto3/dynamodb/transform.py`). Pre-serializing with `TypeSerializer` would serialize twice. (3) `CancellationReasons` sits at the top of `exc.response`: botocore merges modeled error fields there (`botocore/endpoint.py`). Still to verify at the first live run: the IAM grant per action, and one real commit through the resource client.

<a id="d-71"></a>
### D-71 🟢 Attachment capture and BDA extraction are deleted *(owner, 2026-11-18)*
Removed: the `ingestion/attachment_extract/` package, `AttachmentExtractConstruct`, the
`captureAttachments` setting (stack props, CDK context, `deployment/production.json` and its parser),
the `CAPTURE_ATTACHMENTS` Lambda variable, the `confluence-attachments/` and `bda-output/` prefixes
and grants, the Confluence attachment listing, download and metadata file code, and the engine's attachment
hooks (`Document.attachment`, `Changes.skipped`, the `attachments_written` and `skipped_attachments`
summary fields). Reasons: the owner deferred attachments, and the feature was never switched on in
any account. Confluence page-text export is unchanged. The Confluence manifest no longer writes an
`"attachments"` section; a stored one is ignored when read. Re-adding attachments starts from a
new decision. `tests/no-attachment-extraction.test.ts` keeps it deleted. Page macros that render as
an `[attachment: name]` placeholder stay: they are page text, not capture.

<a id="d-72"></a>
### D-72 🟢 The new-account guide is a deployer runbook; a no-source deploy ends in 6 failed smoke checks *(2026-11-18)*
`docs/deploy-to-a-new-aws-account.md` is rewritten for a deployer agent: 15 steps, each with a command or a named human action and a "Worked when" check. The deployer edits no repository file; its settings are `expectedAccountId`, `opsAlertEmail`, `MODEL_ARN` (the tagged application inference profile, D-56), `MODEL_PROFILE_ID` (left at the default, Claude Sonnet 4.5), `dailyCap` and `AWS_PROFILE`. Human-only steps are marked: model access and the Anthropic use case, the security-change approval, the alert-email confirmation, the cost-tag activation. Deployer-side answers (conventions, alert destination, CI) are `DEPLOYER-FILL` placeholders.
**The "502 vs well-formed refusal" contradiction is resolved against the code.** With no `gitlabProjects` and no `confluenceSpaces`, `freshnessSources` is empty, `createProductionApp` throws at cold start (`src/compose.ts`, D-35, tested in `src/compose.test.ts`), and API Gateway returns 502 on every `POST`. The console Lambda is separate: `GET /` returns 200. The one expected smoke result is therefore 1 PASS, 6 FAIL, 1 SKIP and `SMOKE FAILED (6 check(s))`. `tests/deploy-guide.test.ts` runs `scripts/smoke.mjs` against a stub with that behaviour and compares its output with the block in the guide. The same test checks that every step has a "Worked when" line, that the guide names the flags and variables `deploy-dev.sh` reads, and that README, DEPLOY.md, the guide and docs/17 carry no dev account id, live URL or old console path.
Open: AGENTS.md still needs the builder and deployer roles in its first section (the guide states them); `docs/00_README.md` (archived to `docs/archive/00_README.md`, D-110), `docs/index.md`, `docs/RUNBOOK.md` and the history docs still carry the dev account id and URLs.
**Status 2026-11-18 (doc review B).** Both open items are closed: `AGENTS.md` now opens with "Two roles", and a search for the dev account id finds none in `docs/00_README.md` (archived to `docs/archive/00_README.md`, D-110), `docs/index.md` or `docs/RUNBOOK.md`. The `MODEL_PROFILE_ID` default is now the `eu.` Haiku 4.5 profile, not Sonnet 4.5 (`scripts/deploy-dev.sh`, [D-45](#d-45) amendment).

<a id="d-73"></a>
### D-73 🟢 Docs state the current invariants; `CLAUDE.md` is no longer cited as a fact source *(2026-11-18)*
Docs-only. `docs/system/architecture.md` cited the old `CLAUDE.md` about 20 times for facts D-64 moved. Each citation now points at the ADR, decision-log entry or AGENTS.md rule that holds the fact. Corrected in AGENTS.md, `CONTEXT.md` and `architecture.md`: (1) the binding metadata cap is 1 KB and 35 keys per vector (D-25 as amended, D-44); 2048 bytes filterable is the raw S3 Vectors limit only; (2) CloudFormation supports a Managed Knowledge Base natively (ADR-0011 amendment), so AGENTS.md rule 12 no longer implies a custom resource is the only path; (3) no IP allowlist or resource policy (D-48, ADR-0019); (4) one Router lane, exact hits are `related` links only, `degraded` is always `false` (D-53); (5) one grounding check, in the Answer policy (D-49); (6) no Jira tier, port, adapter or env var (D-47); (7) per-source sync code is one engine plus adapters (D-50); (8) the model is configuration and Sonnet 4.5 is Legacy (D-45). Historical items in section 8 of `architecture.md` stay as records and now say so. Not touched: `docs/system/diagrams.md` and other `docs/` pages, which may still show the old lanes.

<a id="d-74"></a>
### D-74 🟢 One unreadable project or space goes stale; the run still completes with `partial = true` *(2026-11-18)*
A GitLab project or Confluence space whose listing still fails after the [D-61](#d-61) retries (renamed, archived, access revoked, API error) contributes no files and is reported in `Changes.stale_scopes`. The adapter adds that scope's stored keys to `seen_keys`, so its documents, sync-state entries, quarantines and exact rows stay; nothing in it is Tombstoned. The engine records `SyncState.stale[<scope>]` (`reason`, `lastGoodSync`) in the manifest (the `stale` key is absent when empty, so existing manifests are unchanged) and writes one `RAG_INGEST_PROJECT_STALE` log line per stale scope per run, naming the source, scope, reason and last good sync. A metric filter per text exporter (`StaleProjects-<source>`) alarms through OpsAlerts. The run stays complete, so the Source Watermark advances; `export_summary` reports `stale`, and the commit writes `partial = quarantined > 0 or stale > 0`. The next run tries the scope again; once it lists, the stale record goes and the next commit clears `partial`. **Last good sync** is the Source Watermark's `snapshotCapturedAt` read at export start (`DynamoSourceLease.last_snapshot`, covered by the existing `GetItem` grant on `source#<source>`), recorded when the scope first fails and kept while it stays stale; it is `""` without a control table or before the first commit. A per-scope timestamp in the manifest was rejected: it would rewrite the manifest on every unchanged run, against I1. **Fail closed stays:** when every allowlisted project or space fails (a revoked token, an outage), the listing raises as before, the run fails and the watermark is withheld. The exact-row rewrite window ([D-50](#d-50), F5) stays open while a scope is stale. Port change: `ConfluenceSource.list_pages` returns `PageListing(pages, stale)`; `FileListing` gains `stale`. Fitness test changed under this entry: `sync-alarms` (new case 6).

<a id="d-75"></a>
### D-75 🟢 A stale index answers and warns; only the operator pause blocks *(2026-11-18; amends ADR-0002, supersedes the 28-hour refusal of D-26/D-27)*
The freshness gate returns `available` or `blocked`, and only the operator pause gives `blocked` (503 `freshness/paused`, a fixed hard stop). A stale, never-synced or unreadable Source Watermark answers. Every answer and Refusal carries `index: { updatedAt, stale, partial }` (an error body carries it too whenever the gate read the index): `updatedAt` is the oldest watermark capture time across the configured sources, or `null` if any source has none; `stale` is true when `updatedAt` is `null` or older than the CDK context `indexWarnAfterHours` (default 48, env `INDEX_WARN_AFTER_HOURS`, optional key in the production deployment config); `partial` is true when any watermark has `partial: true` (D-70). Deleted: `DEFAULT_MAX_FRESHNESS_SECONDS`, the `MAX_FRESHNESS_SECONDS` env var and the `freshness/stale-or-unknown` error kind (backend, `contracts/query-response.contract.json`, `rag-chat-core`). Kept fail-closed: an invalid pause record still blocks, and a failed control read is still 503 `freshness/backend-unavailable`, because neither proves the pause is off. The per-source freshness alarm is unchanged except its description; fitness tests changed under this entry: `env-contract` (pins `INDEX_WARN_AFTER_HOURS`), `sync-cadence` (bounds now against the stale-index threshold), `sync-alarms` (the description must not claim answering closes), `query-response-contract` (pins `indexFields`). The UI rendering of `index` is later work.

<a id="d-76"></a>
### D-76 🟢 Observability: audit-record metrics, one dashboard, throttle and Refusal-rate alarms, X-Ray, access logs, retrieval trace *(2026-11-18)*
Each `/query` audit record now carries `retrievalTrace` (from the Draft through `QueryOutcome`, D-68, D-69: keys, `score` where the generation path has one, `cited`) and `latencyMs`. The public response does not carry the trace. On the RetrieveAndGenerate path the trace lists cited references only, without scores; the Converse path adds scores. No second Retrieve call is added. `ObservabilityConstruct` (`infra/constructs/observability-construct.ts`, RetrievalStack only) derives metrics in `RagSystem/Query` from the audit log by metric filters: `Latency`, `Answered`, `Refused`, `Errors`, `ContextUsagePercent`, `QueriesByTier`. It builds one dashboard and 3 alarms to the ops topic: Bedrock `InvocationThrottles` without the `ModelId` dimension (AWS says a dimensioned query undercounts), Refusal rate at or above 50% over 1 hour with at least 5 queries, and `AuditDeliveryFailed`. That last metric counts the `audit-delivery-failed` line the edge logs when a best-effort rejected-request audit write fails (ADR-0019); the response stays unchanged. `QueryApiConstruct` gains `tracingAndAccessLogs`: X-Ray on the query Lambda and the API stage, and JSON access logs to a bounded-retention group. It sets `cloudWatchRole: true`, which writes the Region's account-level API Gateway CloudWatch role. `tests/fitness/observability.fitness.test.ts` pins all of it.
Open: [VERIFY] at the first dev deploy that throttled RetrieveAndGenerate generations appear in `AWS/Bedrock` `InvocationThrottles`; the docs list only the runtime operations. The throttle metric is Region-wide, so other projects in a shared account count too. Ask the deployer whether the target account already sets an API Gateway CloudWatch role. The index-age metric comes with the freshness change.
**Status 2026-11-18 (doc review B).** The freshness change ([D-75](#d-75)) added no separate index-age metric. The per-source `SourceFreshnessAlarm-<source>` (`infra/constructs/sync-workflow-construct.ts`) still pages before the index turns stale. The `InvocationThrottles` `[VERIFY]` is still open.

<a id="d-77"></a>
### D-77 🟢 Change-only nightly sync: GitLab compares HEAD SHAs, Confluence compares page versions *(2026-11-18)*
The sources now report what changed; the exporters no longer download every document to hash it. **GitLab** (REST v4, `read_api`), per allowlisted project: `GET /projects/:id` gives `default_branch`, then `GET /projects/:id/repository/branches/:branch` gives the HEAD SHA. The same branch and SHA as the sync state means 2 calls and nothing fetched. A new SHA asks `GET /projects/:id/repository/compare?from=<stored>&to=<head>&straight=true`. A rename is judged on each path: the old path is Tombstoned if it was in scope, and the new path is fetched if it is in scope. The adapter walks the tree instead, and reads only files whose blob id changed, when no SHA is stored, when the default branch changed, when compare fails (404, any 4xx, or a 5xx or 429 after the [D-61](#d-61) retries), when compare reports `compare_timeout`, or while the exact-row rewrite window is open. Files are read at the HEAD SHA; citation URLs still name the branch. **Confluence** (REST v2), per allowlisted space: `GET /wiki/api/v2/spaces?keys=<key>` resolves the space id once. `GET /wiki/api/v2/spaces/<id>/pages?status=current&limit=250` lists pages without bodies and follows the `Link` cursor. A page is read with `GET /wiki/api/v2/pages/<id>?body-format=storage&include-labels=true` only when it has no entry under its key, or its version, parent id or title changed. The object key holds the space, so a page moved between configured spaces is fetched under its new key and its old object is Tombstoned. A stored page missing from every configured space's listing is Tombstoned. The base URL is the site (email and API token) or `https://api.atlassian.com/ex/confluence/<cloudId>` (scoped token); both use Basic auth and the same `/wiki/api/v2` paths. **Engine** ([D-50](#d-50)): `Changes.cursors` and `SyncState.cursors` hold one cursor per scope key prefix. The engine keeps a scope's old cursor while a document under it is unread, so an unread file holds back its project's SHA; a quarantined file does not. A quarantine the adapter reports as seen stays without a fetch. `StateEntry.parent` holds the Confluence parent id. `PermanentDocumentError` carries the blob id read with the file, because a compare lists paths only. The state object is written only when its bytes change. **Sync state** (same S3 keys): GitLab manifest version 4 = `projects` (project → `defaultBranch`, `sha`), entries with `blob_id`, body and metadata SHAs and indexed identifiers, `quarantined` (blob id) and `stale` (reason, last good sync, [D-74](#d-74)). Confluence state version 2 = `spaces` (key → `spaceId`), `pages` (object key → `version`, `parentId`, `title`, `sha`, `metadata_sha`), `quarantined` and `stale`. The per-document SHAs stay as the I1 write gate and the identifiers as exact-row ownership; they no longer decide what to fetch. A state written before D-77 loads. Its first run reads every document once and writes no unchanged object. StartIngestionJob still runs every run. Port changes: `GitLabSource` is `projects`, `in_scope`, `head`, `compare`, `list_tree`, `read_file` (`FileListing` removed); `ConfluenceSource` is `spaces`, `space_id`, `list_space`, `read_page` (`PageListing` removed). Tests changed under this entry: an unchanged run now fetches nothing, so `unchanged` is 0 (`test_sync`, `test_confluence_sync`); a force-push walk skips the unchanged good file (`test_error_policy`); the label test bumps the page version; HTTP fakes answer the branch, compare and v2 routes. No fitness test, env var or grant changed. No webhook.
Open: [VERIFY at the first live run] that `compare_timeout` is set when compare truncates a large diff, and not only on timeout; Basic auth with a scoped service-account token on the gateway URL; the `Link` path form on the gateway; `_links.base` on a v2 page read (the citation site URL); `include-labels` on `GET /pages/{id}`. A label added without a page edit does not bump the version [VERIFY], so a `deprecated` label is seen at the page's next edit. `archived` and `visibility` from the project read are not used.
*(Amended 2026-11-18: the sync is change-only and scheduled at 03:00 and 15:00 UTC (`SYNC_SCHEDULE_HOURS_UTC = [3, 15]`, `infra/constructs/sync-workflow-construct.ts`). "Nightly" in the heading is the wording when this entry was written.)*
*(Amended 2026-11-19, [D-127](#d-127): "A state written before D-77 loads" no longer holds. The pre-D-77 readers were removed, and such a state fails closed.)*

<a id="d-78"></a>
### D-78 🟢 Every answer shows the index age; a stale or partial index shows a visible warning *(2026-11-18; builds on D-75, D-60)*
`@rag/chat-core` parses `index` (`updatedAt`, `stale`, `partial`) on answers and on error bodies. The parse is all-or-nothing: an object missing a field, or with a wrong type, is dropped, and a backend from before D-75 sends none. `toAnswerView` and `toErrorView` (D-60) decide the wording once and return `index?: { age, warnings }`; the key is absent when there is no index. `age` reads "Index updated 3 hours ago" ("just now", minutes, hours, days), or "Index has not been updated yet" when `updatedAt` is null. `stale` adds "The index may be out of date. This answer could miss recent changes."; `partial` adds "Some sources could not be updated." No operator terms (watermark, threshold) reach the reader. `rag-chat-ui` and the Backstage plugin only draw it, on answers, Refusals and errors that carry an index (an `Alert` in the plugin, a styled notice in chat-ui). `toAnswerView` and `toErrorView` take an optional `now` for tests.
*(Amended 2026-11-30, [D-243](#d-243): the reader-facing wording now says "docs", not "index". The strings above are the wording when this entry was written.)*

<a id="d-79"></a>
### D-79 🟢 The requirements docs follow the merged decisions; a removed requirement keeps its ID *(2026-11-18)*
Docs-only. `docs/system/functional-requirements.md` and `non-functional-requirements.md` are corrected in place to D-45 through D-76. Removed requirements keep their ID and read "Removed (D-nn)": FR-RET-03 (exact fail-soft supplement, D-53), FR-RET-09 (live Jira status, D-47), NFR-LAT-03 (Jira time-box, D-47) and NFR-COST-08 (exact tier without generation spend, D-53). FR-RET-01, FR-RET-02 and FR-ANS-01 now describe one lane and one Answer policy. New: FR-ANS-11 and NFR-FRESH-05 (a stale index answers and warns, D-75, replacing the 28-hour refusal), and FR-EVAL-10, the answer-quality requirement, which names the `eval/bars.json` bars (`factual` 0.8, `exact-identifier` 0.9, `multi-hop` 0.6, `refusal` 1.0) and `EVAL_BAR` 0.8. The bars stay placeholders. Open, owner: calibrate them against the owner-curated golden set. NFR-OPS-05 is open, owner: choose the production model (D-52). NFR-SEC-16 is settled by D-45. Also corrected: the 28-hour claims in `architecture.md`, `services.md` and `RUNBOOK.md`; the Jira row in `services.md`; the `routeExact` and `routeWithMetadata` names; `CLAUDE.md` citations (now `AGENTS.md`, D-64); the Jira mention in `README.md`. Not touched: `docs/system/diagrams.md` and `docs/02_architecture_diagrams.md` (diagrams pass), and the archive candidates (archive pass).

<a id="d-81"></a>
### D-81 🟢 Every diagram shows the system as merged on 2026-11-18 *(2026-11-18, diagrams refresh, owner request)*
Docs-only; no code, test or file move. Each diagram caption now reads "as of 2026-11-18". Removed from every diagram: the Jira tier (D-47), the exact lane and `routeExact` fail-soft (D-53), attachments and BDA (D-71), the IP allowlist and resource policy (D-48), the in-call guardrail (D-49), `RetrievalPort` (D-68), per-source sync code and manifests (D-50), the 28-hour refusal (D-75) and npm (D-46). The legacy `RagStack` stays where it still synthesizes, labelled legacy. What each now shows:
- `docs/system/diagrams.md`: (1) context with the public API and change-only sources; (2) components with `AnswerGenerationPort`, `FreshnessGatePort` and the Converse adapter marked planned; (3) deployment with the engine as only writer of the source record, the observability construct, `apiProtection` `none`, the application inference profile and the legacy stack; (4) ingestion sequence: engine lease, change-only listing, quarantine, stale scope, `CommitSource` or `ReleaseLock`; (5) the Query pipeline with one outcome, audit record first, response with `index` and `related`; (6) a changed GitLab file to a citation, with quarantine and `related` links.
- `docs/02_architecture_diagrams.md` (14 blocks, all current, legacy or planned): four planes; change-only source sync; the engine run; the Query pipeline; serving with 2 projections and the `rag-chat-core` view-model; context; ports and the Python engine; the sync workflow states of one branch; the legacy `RagStack` query path; the answer generation seam (current, planned Converse, legacy); cost control with the tagged profile; provisioning and the EU residency check at deploy; planned work; the stack set before and after cutover. The old build-slice and phase graphs are replaced.
- `docs/01_architecture.md`: the four-plane block names the Query pipeline.
- `docs/aws-architecture.html`: service map without Jira and the allowlist; exporters as one engine with 2 adapters; workflow ending in `CommitSource` or `ReleaseLock`; public API with `apiProtection` `none`; `AnswerGenerationPort` on an `eu.` application inference profile; one grounding check; observability alarms.
- `docs/architecture-diagram.html` (archived to `docs/archive/architecture-diagram.html`, D-110): redrawn SVG: the workflow invokes the exporters, the engine writes the source record, the Query pipeline reads it and generates from the Knowledge Base, one outcome becomes the audit record and the response; legacy lane dashed.
- `docs/overview.html` (archived to `docs/archive/overview.html`, D-110): an 8-stage Query pipeline stepper, a one-lane table, current ports, ingestion and grounding prose, and a two-stack figure with a legacy lane.
- `presentation/rag-system-overview.html`: the map's Jira node is replaced by audit and alarms, 9 walkthrough beats, the ingestion slide ends in commit or release, the lanes slide is the 5-step pipeline, the 28-hour card is replaced by pause, cap and index age; `presentation/README.md` prose follows.
Open: the code comment in `infra/ingestion-stack.ts` above `SyncWorkflowConstruct` still describes the "28-hour fail-closed admission" (code, not a diagram).
**Status 2026-11-18 (doc review B).** Closed: `infra/ingestion-stack.ts` no longer contains "28-hour" or "28 h".

<a id="d-82"></a>
### D-82 🟢 Final stale-claim audit of the current docs and code comments *(2026-11-18, owner request)*
Docs and comments only; no code logic, test assertion or file move. Terms audited over every current doc (archive, ADRs, plans, this log and the review log excluded) and over comments in `src/`, `infra/`, `ingestion/`, `scripts/` and `tests/`: `Jira`, `allowlist`, `28 h` and `28-hour`, `RetrievalPort`, `npm`, `BDA`, `attachment`, `exact lane` and `exact tier`, `CLAUDE.md`, `Haiku 4.5`, `AgenticRetrieveStream`, `manifest`, `webhook`, and the sync schedule. Doc hits per term (lines): Jira 40, allowlist 41, 28-hour 6, `RetrievalPort` 7, `npm` 1, BDA 8, attachment 20, exact lane 6, exact tier 0, `CLAUDE.md` 12, Haiku 4.5 7, `AgenticRetrieveStream` 26, manifest 36, webhook 11, schedule 24. Classes: (a) history, "removed" notes, source allowlists, identifier kinds and the sync-state file: left. (b) stale claims stated as current: corrected in place (about 30 edits in docs, about 35 in comments). (c) whole sections that only described a removed feature: none left (the BDA section of `services.md` was already one line, D-80). The sync schedule is what `SYNC_SCHEDULE_HOURS_UTC` says: `[3, 15]`, so 03:00 and 15:00 UTC, one EventBridge rule per hour. It is twice a day, not nightly. Corrected docs: `IMPLEMENTATION_HANDOFF.md` (archived to `docs/archive/IMPLEMENTATION_HANDOFF.md`, D-110) (status paragraph, attachments and BDA, the 28-hour pause, `CLAUDE.md` as rules source), `ingestion/README.md` (status, layout, change-only sync, schedule, no webhook), `docs/13_connecting_data_sources.md` (the webhook is design only; next run is 03:00 or 15:00; cadence is `SYNC_SCHEDULE_HOURS_UTC`), `docs/00_README.md` (archived to `docs/archive/00_README.md`, D-110), `docs/12_production_deployment.md` (archived to `docs/archive/12_production_deployment.md`, D-110), `docs/01_architecture.md` (the second schedule is built), `docs/04_domain_model.md`, `CONTEXT.md`, `docs/CONTEXT.md`, `docs/17_secrets_and_tokens.md` (Sonnet 4.5 is Legacy), `docs/RUNBOOK.md` (sync-state version), `docs/system/services.md` (the `JIRA_*` variables are gone) and `docs/system/functional-requirements.md` (context keys are `gitlabProjects` and `confluenceSpaces`). Corrected comments: `CLAUDE.md` citations now name `AGENTS.md` rules (`result.ts`, `errors.ts`, `agentic-config.ts`); "exact tier" fail-soft wording (`errors.ts`, `retrieval-error-map.ts`, `dynamo-exact-lookup.ts`, `fake-exact-lookup.ts` and 2 tests); "nightly" and "28-hour" wording (`sync-workflow-construct.ts`, `common/lease.py`, `common/aws_adapters.py`, `gitlab_export/models.py`, 4 ingestion tests, `router.test.ts`); `gitlab_export/__init__.py` (stdlib client, engine in `common/`); `entities.ts`. Left on purpose: mentions the web-stack agent owns (CloudFront stack, `GET /` console), diagrams, alarm description strings that say "nightly" (changing them changes the template), fitness-test comments that say "npm projects", and the standalone legacy exporter rules that really are nightly (`ingestion-construct.ts`, `confluence-ingestion-construct.ts`, `python-export-lambda.ts`).

<a id="d-83"></a>
### D-83 🟢 Evaluation runs only through `/query`; the direct-Retrieve runner and the retrieval-parameters contract are deleted *(2026-11-18; ADR-0002 judge layer)*
Evaluation now measures what users get. The live runner `eval/live-runner.mjs` (CLI `eval/run_live_eval.mjs`, `pnpm run eval:live`) sends each golden case to `/query` and scores Citation recall (the expected source is cited) or Refusal correctness, per category against `eval/bars.json`; exit 0 at bar, 1 below bar, 2 inconclusive. The old overall `EVAL_BAR` and the `expectAnswerContains` keyword check are gone: the LLM judge scores answer content. With `RAG_AUDIT_LOG_GROUP` set, the runner reads each audit record by `traceId` from CloudWatch Logs (`logs:FilterLogEvents`, IAM credentials; the public API never returns the trace). It attaches the record, with its `retrievalTrace` (D-76), to an observations document (`EVAL_OBSERVATIONS_OUT`). A later change can add retrieval recall@k from that trace without a runner change.
- **Offline scorer** `eval/score.py` (pure logic in `eval/scoring.py`) re-scores an observations document and gates on the bars; it needs no AWS, so CI runs it. **LLM judge** `eval/judge.py`: faithfulness and relevance (0-1) from the question, the answer and the cited snippets. The model comes from `--judge-model-arn` / `EVAL_JUDGE_MODEL_ARN` and must be an `eu.` inference profile; Converse at temperature 0. An unreadable verdict is inconclusive, never 0. Judge means gate only where `bars.json` has a `judge` bar; none is set (bars stay owner inputs).
- **Schedule**: `--context evalSchedule=<rate(...) or cron(...)>` adds `EvaluationScheduleConstruct` to `RagRetrievalStack`: an EventBridge rule (no retries) → runner Lambda → `/query`; it logs one `eval-run` line with the exit code and observations. Off by default, because each case spends one daily-cap unit. The judge does not run in the Lambda; score its logged observations with `score.py`. The 15-minute Lambda limit bounds a run at about 25 cases.
- **CI**: new `eval-gate` validate job. It requires exit 1 from `score.py` on `eval/fixtures/observations-below-bar.json`, and scores `$EVAL_OBSERVATIONS` against the real golden set and bars when that variable names a run.
- **Removed**: `eval/run_eval.py` (Bedrock `Retrieve` direct, plus a direct query-Lambda invoke), `eval/tests/test_retrieval_parameters.py`, `contracts/retrieval-parameters.contract.json` and `src/adapters/bedrock/retrieval-parameters.contract.test.ts`. Nothing reads the contract once the harness stops calling Retrieve itself. The ADR-0010 deprecation-filter assertions moved to `knowledge-base-retrieval.test.ts`: a default Retrieve request sends top-12 with the `deprecated != true` filter, and `deployment/production.json` keeps `suppressDeprecated: true` and `numberOfResults: 12`. RetrieveAndGenerate is already covered in `s3-vectors-retrieval.test.ts`. The contract's `managed-kb` flag constrained only the deleted harness and is dropped.
- **Bedrock RAG evaluation in eu-west-1**: [VERIFY]. The knowledge-base evaluation page (https://docs.aws.amazon.com/bedrock/latest/userguide/evaluation-kb.html, read 2026-11-18) lists evaluator models and cross-Region profiles but no Region table. It refers Region availability to https://docs.aws.amazon.com/bedrock/latest/userguide/model-access.html. The old Regions page (`features-regions.html`) now points to per-model pages. Check the Bedrock console Evaluations page in eu-west-1 before choosing it over this judge.

<a id="d-84"></a>
### D-84 🟡 The monthly tag-scoped budget owns the automatic stop; the daily budget and an anomaly monitor only alert *(2026-11-18)*
`CostControlConstruct` adds a monthly budget (context `monthlyBudgetUsd`, default 50 USD) filtered on `user:project$rag-system`, with ACTUAL 50/80 % and FORECASTED 100 % to OpsAlerts and ACTUAL 100 % to the existing circuit-breaker topic (a Budgets notification takes 1 SNS subscriber; the `KillSwitchEngaged` alarm tells OpsAlerts about the trip). The daily budget drops from 50 to 20 USD (context `dailyBudgetUsd`) and only alerts OpsAlerts. Cost Anomaly Detection: a customer-managed monitor on `project` = `rag-system` when context `organizationManagementAccount=true` (AWS allows tag monitors only in the management account), otherwise the AWS-services monitor; one `IMMEDIATE` subscription to OpsAlerts with `ThresholdExpression` total impact ≥ 10 USD. The OpsAlerts topic policy lets `budgets.amazonaws.com` and `costalerts.amazonaws.com` publish for this account only. The 3 context keys are optional in `deployment/production.json`. `tests/fitness/cost-controls.fitness.test.ts` gains 10 tests (monthly budget, its 4 notifications, tag filter, breaker wiring, alert-only daily budget, context, both monitor shapes, the subscription, the ops-topic policy). ADR-0007 and ADR-0018 amended (tag activation up to 48 h). Conditional: the check (the owner checks in Cost Explorer that the tagged application inference profile's spend reaches the budget) is still open. Risk: an account holds 1 AWS-services monitor, so a member-account deploy fails if one already exists.


*Amended 2026-11-18, first dev deploy:* the dev account already held its 1 allowed AWS-services anomaly monitor (`Default-Services-Monitor`), so `AWS::CE::AnomalyMonitor` failed with "Limit exceeded" and the retrieval stack rolled back. New context `anomalyMonitorArn`: when set, OpsAlerts subscribes to that existing monitor and no monitor is created (fitness test). The preflight and `deployment/README.md` tell the deployer to list monitors first (`aws ce get-anomaly-monitors`).

*Amended 2026-11-18, final documentation sweep:* the legacy-stack test in `tests/fitness/wiring.fitness.test.ts` was renamed from "wires the cost backstop: daily budget → SNS → circuit-breaker" to "wires the legacy RagStack backstop: its daily budget → SNS → circuit-breaker (the target stacks stop on the monthly budget, D-84)". Assertions unchanged; the legacy `RagStack` keeps its daily-budget breaker until its deletion.

<a id="d-85"></a>
### D-85 🟢 The root `AGENTS.md` holds rules; each area holds its own navigation file *(2026-11-18, owner request, code-quality review criterion 5)*
Docs-only; no code or test change. Six area files map their folder: `src/AGENTS.md`, `infra/AGENTS.md`, `ingestion/AGENTS.md`, `frontend/AGENTS.md`, `tests/AGENTS.md` and `eval/AGENTS.md`. Each has at most 40 lines in Simplified Technical English and lists what lives in the folder, the entry points, the seams, the tests that pin the rules and the gotchas. Each points to the root for rules in 1 line, "Rules: see the root AGENTS.md", so each rule has one source. Next to each, a 1-line `CLAUDE.md` holds `@AGENTS.md`, so Claude Code loads the area file when it works in that folder (the root pattern, [D-64](#d-64)). The root "Where to look" gets 1 pointer line per area; the path is now root → area file → source file. The area files state facts by D- or ADR number, never by status. `src/adapters/README.md` is deleted: it cited SDK 3.1073.0, "Pending (gate)" items and the superseded ADR-0009, and `src/AGENTS.md` now holds its live facts. A new rule goes in the root file; a new entry point, seam or gotcha goes in the area file.

<a id="d-86"></a>
### D-86 🟢 `src/` quality pass: dead error kinds and types removed; a Legacy-model refusal is permanent *(2026-11-18, code-quality review of `src/`)*
**Removed end to end.** `lookup/not-found` (never emitted: a missed identifier is omitted, D-53), `IngestionError` with `ingestion/source-unavailable` and `ingestion/write-failed` (no TypeScript code produced them since the ingestion port was deleted), `LiveContext` (Jira tier, D-47) and `RetrievalMode` with `QueryClassification.mode` (always `answer`, read by nothing, D-68). The error kinds leave `errors.ts` (`AppError`, `APP_ERROR_KINDS`), both switches in `modules/serving/handler.ts`, `contracts/query-response.contract.json` and `frontend/packages/rag-chat-core/src/types.ts` in one change; a client that receives one of them now reads it as `unknown_error`. **A provider access or Legacy-model refusal is `retrieval/permanent`.** The first dev deploy of the day got a 404 "Access denied. This Model is marked by provider as Legacy" through RetrieveAndGenerate, and `retrieval-error-map.ts` mapped it to `retrieval/invalid-query` ("our query bug"). It is config: the model ARN must change. The map now treats any error name containing `AccessDenied`, and a `ValidationException` whose message matches `marked by provider as Legacy`, as permanent. This is the one place the map reads a message. **Recorded here, cited in code.** The browser-origin policy (`lambda-handler.ts`, `entry.ts`): a request without `Origin` passes (the Backstage backend proxy), an untrusted browser origin gets 403 before any parsing or paid work, and the same-origin diagnostic console is allowed without configuration. Citation dedupe by content (source + title + text) in `AnswerPolicy`, because RetrieveAndGenerate lists one source under several response parts. The edge keeps 4,000 ms of the 25 s Lambda timeout ([D-33](#d-33)) for serialisation and the required audit write. **Tests changed** (no fitness test changed; both contract tests pass unchanged against the smaller kind list): `retrieval-error-map.test.ts` gains 4 tests for the Legacy refusal; `classifier.test.ts` loses its 2 `mode` assertions and renames "defaults a plain multi-hop question to the agentic tier (v1 two-lane scope)" to "defaults a plain question to the agentic tier with no identifiers"; `router.test.ts` renames "blocks Exact Match before lookup when an urgent pause is latched" to "blocks before the exact lookup while the operator pause is on"; `s3-vectors-retrieval.test.ts` and `bedrock-retrieval.test.ts` rename one test each (D-37 and AGENTS.md rule cites); `src/adapters/dynamo/freshness-control-command.test.ts` moves to `tests/freshness-control.test.ts` (it tests the operator CLI). Also: `NoopFeedback` moves to `src/adapters/noop/` (a production adapter, not a fake, ADR-0012); the region and the one-attempt retry budget are defined once in `src/adapters/aws-client-config.ts`; both edges share one body parser; about 60 comments lose old "invariant #N", "ticket #N", "Codex" and "P2" ids, removed-lane wording, Haiku and `docs/10`/`docs/11` cites.

<a id="d-87"></a>
### D-87 🟢 Infra code-quality pass: decisions moved out of comments; fitness-test names cite rules *(2026-11-18, infra quality review)*
Comments, names and dead options only; no behaviour change except 2 sync alarm description strings ("nightly" becomes "scheduled"). Decisions that lived only in code comments, now recorded here:
- **One Guardrail version per grounding threshold, never `DRAFT`.** The version `Description` carries the threshold, so a threshold change cuts a new immutable version; `DRAFT` is mutable without a CloudFormation event, so the audit could not say which threshold answered (`query-api-construct.ts`, ADR-0008).
- **The export alarm watches the Lambda `Errors` metric, not DLQ depth.** The sync workflow invokes each exporter synchronously, so nothing writes to the export DLQs in `RagIngestionStack`; the DLQs stay for the legacy async schedule (`python-export-lambda.ts`, see also D-40).
- **The Budgets topic is unencrypted and confused-deputy conditioned.** SSE would silently stop Budgets notifications unless the KMS key policy also grants Budgets; `aws:SourceAccount` and `aws:SourceArn` (empty region, `ArnLike` wildcard) confine publishing to this account's budgets (`cost-control-construct.ts`, ADR-0007; the cite in that file is left to a later pass).
- 🔴 **Open owner decision:** `deploy-production.ts` checks only `GITLAB_CI`; refusing unless `CI_COMMIT_REF_PROTECTED` is `true` is one line and is not added (`deployment/README.md`).

Fitness-test names changed (rule 9), assertions unchanged: `observability` "IngestionStack alarms every DLQ and owns the single shared ops topic" is now "alarms every exporter's errors and owns the single ops topic", and its describe cites D-76; `query-api-iam` describe cites ADR-0007, ADR-0008 (was "Codex full-review hardening"); `wiring` "disables the nightly schedule ... (Codex Low)" is now "disables the exporter schedule with no GitLab projects, enables it with them"; `max-agent-iteration` describe cites AGENTS.md rule 5, "defaults foundationModel to MANAGED" cites ADR-0006, and its `todo` no longer names "#7 gate"; `no-aws-in-core` describe cites AGENTS.md rule 3.
Also: "invariant #N" cites in `infra/` now name the AGENTS.md rule; "Codex", F3/F4/F5, `docs/11` and "design Part N" cites now name D-27, D-28, D-40, D-22, D-76 or are dropped; the sync alarm descriptions say "scheduled", not "nightly"; dead construct options removed (`memorySize`, `scheduleId`, `alarmId`, `reservedConcurrency`, `throttle*Limit`, `scheduleHoursUtc`, `knowledgeBaseArn`, the managed-KB prefix default); one `assertEuWest1` (`infra/region.ts`) and one `ACCOUNT_ID` regex.

<a id="d-88"></a>
### D-88 🟢 Ingestion code-quality pass: dead hooks and test-only code deleted, adapter helpers shared *(2026-11-18, owner request, `.claude/reports/quality-ingestion.md`)*
Behaviour changes (each with a failing test first):
- The run summary's `ingest_triggered` reports what the KB trigger did. `KbSync.start_ingest()` returns `bool`: `BedrockKbSync` returns True when it started a job and False on `ConflictException`; `NoopKbSync` (wired when infra sets `TRIGGER_INGESTION=false`) returns False. Before, the summary said `true` on every run.
- `engine.run_sync` raises `ValueError` before any write when the plan has exact-index work and no exact index was passed.
- GitLab `read_file` treats a non-object file response as unread (D-61), not as a crash of the whole run.
- The engine writes only `.md` and `.json` keys; `content_type_for` raises on any other suffix (the `mimetypes` fallback was unreachable).
- Exact evidence is capped at 64 KiB per row (`MAX_EXACT_EVIDENCE_BYTES`), well under the 400 KiB DynamoDB item limit. Recorded here; it was only in a comment.

Deleted (no production caller): `Changes.unread_keys`, `Document.body: bytes` and the bytes path, `SyncPlan.changed`, `common/ports.py` (a second `ObjectStore` and `KbSync`; `NoopKbSync` moved to `common/aws_adapters.py`), `common/hashing.py` (`content_sha` is now public in `common/engine.py`), `gitlab_export/sync.py`, `confluence_export/sync.py`, `manifest.plan_sync` and `build_next`, the GitLab copies of engine types (`SourceListing`, `DocPlan`, `SyncPlan`, `Manifest.get`), `GitLabEnumerationError` and `ManifestCorruptError`, the per-package `metadata_key` copies, the re-exports of `content_sha`, `parse_epoch`, `typed_attributes`, `export_summary` and `snapshot_captured_at`, `Config.region` (both sources; `common/handler.py` reads `AWS_REGION`) and the unused Confluence `_bool`. `Manifest` and `ManifestEntry` moved from `gitlab_export/models.py` into `gitlab_export/manifest.py`.

Shared in `common/` (one implementation): `common/config.py` (`required`, `csv`), `common/http.py` (`validated_https_base`, `get_json`, `TIMEOUT_SECONDS`, `READ_ERRORS`), `engine.fail_closed_when_every_scope_is_stale` with one `SourceUnavailable` error, `engine.encode_side_records` / `decode_side_records` with one `StateCorruptError` (persisted bytes unchanged), and `engine.utc_iso` (used by `lease.py`).

Tests: assertions unchanged; only the entry point moved to `engine.run_sync` / `engine.plan_sync` (helpers `tests/fakes.sync_gitlab` and `read_listing`). Error types asserted are now `StateCorruptError` and `SourceUnavailable` (subclasses of the `RuntimeError` the tests asserted before). Deleted tests and their equivalents: `test_confluence_config.test_region_defaults_to_eu_west_1` and `test_region_is_overridable` are replaced by the same 2 tests in `test_engine.TestSharedHandler`, which assert the region `run_export` gives the boto3 session. `test_engine.test_one_snapshot_helper` (it asserted re-export identity) became `test_one_snapshot_and_summary_helper`: no source package defines `snapshot_captured_at`, `export_summary` or `run_sync`. Ingestion suite: 271 before, 276 after (5 new tests, 0 lost).

Also: stale comments fixed (28-hour refusal, CIDR allowlist, "three metadata file builders", "unconditional" trigger, archived review IDs replaced by D-entries and ADRs), module docstrings match their files, `ingestion/README.md` is rewritten as a short map, and `docs/system/architecture.md` §3.2 describes the engine, 2 adapters and `common/`. Not done (Low, left for a later pass): renaming the Python "manifest" names (F3.17), splitting `run_sync` (F3.18), merging the duplicated test fakes (F6.5) and the `eval/` findings.

<a id="d-89"></a>
### D-89 🟢 Frontend copy follows the public API; the client timeout and `related` links are recorded *(2026-11-18, frontend code-quality review)*
- **Refused requests.** The API is public and has no authentication (ADR-0019, D-48), so API Gateway sends no bodiless 401 or 403. A 401 or 403 with no `{error}` body now comes from a proxy in front of the API, in practice the Backstage proxy. `RagClient` maps both statuses to kind `not_allowed` (tone `blocked`, title "Access refused"). The copy tells the reader to sign in to Backstage again and, if it still fails, to ask the Backstage administrators to check the RAG proxy route. The office-network and VPN copy is deleted. A Lambda 403 with a body (`request/disallowed-origin`) keeps its own sentence. Pinned by `rag-chat-core/test/client.test.ts` and `answer-view.test.ts`. The thin-wrapper work remains: it deletes the plugin's duplicate components. Until then both surfaces share `isSubmitKey` (`rag-chat-core/src/submit-key.ts`).
- **`degraded` badge deleted.** The backend always sends `degraded: false` since D-53, so `toAnswerView` adds no badge for it. The `warning` badge tone, the `--degraded` CSS and the test are gone. The wire field stays in `RagAnswer`.
- **Client deadline 35 s** (`RAG_QUERY_TIMEOUT_MS`, `rag-chat-core/src/errors.ts`). API Gateway's REST integration timeout is 29 s and cannot be raised on this edge-optimized API; the Lambda stops at 25 s. 35 s lets the server's own typed error arrive first. 45 s was rejected: about 16 s of spinner after the last possible response.
- **`related` links (D-53) are not drawn yet.** `RagAnswer.related` is typed, but `toRagAnswer` does not parse it and no surface draws it. Open: parsing it in `toRagAnswer`, adding it to `toAnswerView` and drawing it on both surfaces.
- Also corrected: "Live Jira" lane label is now "Live data" (D-47); page subtitles name GitLab and Confluence only; stale D-30 and "F6" cites; fitness-test headers name the rule they pin; `runtime-upgrade.fitness.test.ts` moved to `tests/fitness/`. Open owner decisions: the React peer floor of chat-core vs the plugin, hiding the lane badge while only `agentic` is reachable, and a lane-to-tier rename in the contract.
*(Amended 2026-11-18: `related` parsing is still not built, and nothing owns it yet (consistency lint row 2.18).)*

<a id="d-90"></a>
### D-90 🟢 Backstage UI shape: a global widget plus an optional page, and a backend plugin behind Backstage sign-in *(2026-11-18, owner's Backstage host brief)*
The host is classic Backstage frontend system, MUI v4, React 18, RR6, new backend system, Azure AD SSO (the Backstage host brief). **Frontend** `@internal/plugin-rag` (`frontend/packages/backstage-plugin-rag`, classic `createPlugin({ id: 'rag' })`): the primary export `RagChatWidget` is a `createComponentExtension`, a MUI `Fab` fixed bottom-right that opens a right-anchored modal `Drawer` (420 px; full width below 600 px; Esc closes; focus goes to the question field and returns to the Fab; `keepMounted` keeps the answer). The host mounts it after `<SignalsDisplay />`. The secondary export is the routable `RagPage`. Both render `@rag/chat-ui`'s `<RagChat>` through `ThemedRagChat`, a MUI v4 theme bridge that sets the `--rag-chat-*` variables on the `.rag-chat` root (`RagChat` gains a `style` prop). The plugin's own `AskDocs`, `AnswerView`, `CitationCard` and `FeedbackControl` are deleted. The refusal and error tokens use MUI v4 Alert's formula (`lighten(main, 0.9)` background, `darken(main, 0.6)` text; inverted in dark): the visual review measured the first mapping (`dark` on `light`) at 1.56:1, and `test/ThemedRagChat.test.tsx` now pins 4.5:1. The client base URL is `discoveryApi.getBaseUrl('rag')` with `fetchApi`; frontend config `rag.transport: proxy` (`config.d.ts`) falls back to `/api/proxy/rag`. The frontend no longer reads `rag.apiBaseUrl`. `scripts/vendor-shared.mjs` (was `vendor-chat-core.mjs`) vendors chat-core and chat-ui into the tarball (D-30). **Backend** `@internal/plugin-rag-backend` (`frontend/packages/backstage-plugin-rag-backend`, `createBackendPlugin({ pluginId: 'rag' })`, CommonJS, own pnpm root): `POST /query` and `POST /feedback`; host line `backend.add(import('@internal/plugin-rag-backend'))`. Dependencies added, pinned, Backstage packages only: frontend `react-markdown` 10.1.0 (chat-ui's runtime dependency, now shipped in the tarball); backend `@backstage/backend-plugin-api` 1.11.0 (1.12.0 was 1 day old and tripped pnpm's minimum release age) and `express` 4.22.3 (the plugin API types against Express 4), dev `@types/express` 4.17.25, `@types/node` 22.20.5, `typescript` 5.9.3, `vitest` 2.1.9. Not added: `@backstage/backend-test-utils` (native build scripts) and `@backstage/test-utils` (needs core-plugin-api 1.13); the tests use hand fakes. The harness builds chat-core and chat-ui before `backstage:install`, and `backstage:check` and `verify-plugin-portability.mjs` cover both packages. The owner brief named `plugins/chat-assistant` and `ChatAssistantWidget`; the package keeps its existing name, which root tests pin. Design: `frontend/docs/backstage-chat-ui-design.md`. Install guide: `frontend/packages/backstage-plugin-rag/README.md`.

<a id="d-91"></a>
### D-91 🟢 The contract passes through Backstage unchanged; Backstage error copy builds on D-89 *(2026-11-18)*
The backend plugin forwards the JSON body and returns the API's status code and JSON body unchanged, so `contracts/query-response.contract.json` stays the only wire contract. A plugin test fails when a response field is renamed. Its own failures use contract kinds only: the API unreachable or a non-JSON body gives 502 `serving/unexpected` "Backstage could not reach Ask the docs. Try again in a few minutes."; no answer within `rag.timeoutMs` (default 35 s) gives 504 `retrieval/timeout` "Ask the docs did not answer in time. Try again.". No credential gives 401 and a service-only credential gives 403, both from Backstage's own error middleware. Copy: D-89 maps a bodiless 401 or 403 to `not_allowed`, title "Access refused". The only change here is the end of that sentence: "check access to Ask the docs", not "check the RAG proxy route". No `host` option and no new error kind. Cap (429, "Daily limit reached") and pause (503, "Answering is paused", with the index line) have their own titles and plugin tests. No copy names a VPN, an office network, an IP allowlist or Jira. The browser's 35 s deadline (`RAG_QUERY_TIMEOUT_MS`) usually fires before the plugin's 504, so the reader usually sees "Request stopped"; API Gateway's 29 s cap makes both rare.

<a id="d-92"></a>
### D-92 🟡 The backend plugin has 1 seam for the target account's `apiProtection` mode *(2026-11-18; builds on D-63, ADR-0019)*
`src/apiProtection.ts` in `@internal/plugin-rag-backend` is the only place that changes outgoing headers for API protection. Config `rag.apiProtection.mode` accepts only `none` (default), which adds nothing; another value stops the backend at start with the allowed list. The 2 candidate modes, a secret header from a Backstage secret and IAM SigV4 signing, are named in its comment and not built. Conditional: each needs its own ADR and the D-63 follow-up once the target account's pattern is known.

*Amended 2026-11-18 by [D-95](#d-95):* the plugin now sends `x-rag-proxy-secret` whenever `rag.proxySecret` is set, for the API's `secret-header` mode (ADR-0020). `rag.apiProtection.mode` still accepts only `none`; IAM SigV4 signing is the one candidate left.

<a id="d-93"></a>
### D-93 🟢 `x-rag-user` carries a SHA-256 of the user entity ref; the plugin never forwards browser headers *(2026-11-18)*
Each forwarded request carries `x-rag-user`, the lowercase hex SHA-256 of the Backstage `userEntityRef`. The API is public (ADR-0019), so the header is correlation only and never trust; hashing keeps names out of the API logs. The API does not read it today. The plugin does not forward `Origin` (the API rejects a browser Origin with 403 `request/disallowed-origin`; an originless server call is allowed), `Cookie` or `Authorization`. It passes `x-idempotency-key` through on `/query`. It logs the hashed user, route, status and the API's `traceId`, never the question text or the clear entity ref. `related` links stay out of the UI: the contract pins `relatedLinkFields`, but chat-core does not parse `related` and the view-model has no field for it (D-53, D-60); the design doc says where they go.

<a id="d-94"></a>
### D-94 🟢 Page on the first over-cap and permanent-retrieval error; the preflight checks the alert subscription *(2026-11-18, failure-mode analysis `docs/system/failure-modes.md`)*
- **2 alarms from the audit record.** `ObservabilityConstruct` adds metric filters `CapReached` (`errorKind = cost/over-cap`) and `PermanentRetrievalErrors` (`errorKind = retrieval/permanent`) on `/rag/audit-retrieval`, and 1 alarm each to OpsAlerts: Sum ≥ 1 in 5 min, missing data not breaching. *Why 1:* each kind stops every question (429 for every user until 00:00 UTC; 502 for every question on a Legacy or revoked model or a wrong KB id), and at a cap of 10 questions a day `Api5xxAlarm` (5 in 5 min) rarely fires. Closes the alarm gaps of Q5.1 and Q7.1; pinned by `tests/fitness/observability.fitness.test.ts`.
- **Preflight: alert delivery.** `./scripts/deploy-dev.sh --preflight` finds the `RagIngestionStack-OpsAlerts` topic (`sns list-topics`), reads its subscriptions and WARNs while the email subscription is `PendingConfirmation` (fix: click the AWS Notifications email). PASS when confirmed; PASS "first deploy" when no topic exists. Read calls only; tests in `tests/deploy-preflight-cli.test.ts`. Closes the preflight part of O1.
- **Corrections.** The `GitlabToken` secret description in `RagIngestionStack` says `read_api` (P6). `architecture.md`, `services.md`, `functional-requirements.md` and `non-functional-requirements.md` now say the monthly budget trips the kill-switch and the daily one only alerts (O4, D-84).

<a id="d-95"></a>
### D-95 🟢 API protection mode `secret-header`: the control for anonymous cap exhaustion *(2026-11-18, [ADR-0020](adr/0020-the-api-is-public-unless-a-shared-secret-header-protects-it.md); amends ADR-0019's consequences; adversarial review B1)*
- **Mode.** `apiProtection` (D-63, `infra/api-protection.ts`) gains `secret-header`; `none` stays the default and is unchanged. In `secret-header` `RagRetrievalStack` creates a Secrets Manager secret (logical ID `ProxySecret`; CDK generates a value, the operator keeps or replaces it with `put-secret-value`, as for `GitlabToken`). The query Lambda gets `API_PROTECTION=secret-header`, `API_PROTECTION_SECRET_ARN`, a read grant on that secret only, and the AWS Parameters and Secrets Lambda Extension layer (`ParamsAndSecretsVersions.V1_0_103`). An unknown mode still fails synth; an unknown `API_PROTECTION` fails at cold start.
- **Edge.** `makeApiGatewayHandler` and `makeFeedbackHandler` check `x-rag-proxy-secret` first, before the origin check and long before the cost guard. Constant-time comparison (SHA-256, `timingSafeEqual`). A missing or wrong header gets 403 `request/forbidden` (new edge kind, added to `contracts/query-response.contract.json` and the client's `blocked` tone); `/query` audits it best effort. The secret is read once per cold start through the extension (`src/adapters/secrets/extension-secret.ts`, no new npm dependency); a failed read is not kept, and every request fails until a read succeeds.
- **Backstage.** `@internal/plugin-rag-backend` sends the header whenever `rag.proxySecret` (`config.d.ts`, `visibility: secret`) is set. The install guide (`frontend/packages/backstage-plugin-rag/README.md`) has the 2 steps: set the secret in AWS, set it in app-config.
- **Not covered.** `scripts/smoke.mjs`, the live eval, the opt-in scheduled evaluation (D-83) and the query console send no header, so they get 403 in this mode. The target account's own pattern is still unconfirmed.
- Pinned by `tests/fitness/query-api.fitness.test.ts` (exactly 2 modes), `tests/fitness/env-contract.fitness.test.ts`, `tests/api-protection.test.ts`, `src/adapters/serving/lambda-handler.test.ts` and the backend plugin's `test/router.test.ts`.
*(Amended 2026-11-18: the deployer-side answer about the target account's own pattern is still missing.)*

<a id="d-96"></a>
### D-96 🟢 A first sync larger than 1 run resumes: state saved per scope, a time budget, a 15-minute exporter *(2026-11-18, adversarial system review H3)*
- **Problem.** The exporter had a 10-minute timeout and saved the sync state only at the end. A real-size first sync (or a manifest migration) timed out every run, saved nothing, and started from zero again; the source never got a watermark.
- **State saved per scope.** `run_sync` fetches, writes and saves the state 1 scope (GitLab project, Confluence space; a `Changes.cursors` prefix) at a time. Each step plans only that scope's documents against the state saved last; refs not fetched yet count as seen and unread, so nothing of theirs is Tombstoned and their scope keeps its prior cursor. A run that stops keeps the completed scopes' entries and cursors; the next run skips them (2 calls each, D-77). *Accepted difference:* an identifier that moves between 2 scopes in 1 run behaves as if the scopes changed in 2 runs (the existing cross-run rule of [D-50](#d-50)).
- **Time budget.** `common/handler.py` passes `context.get_remaining_time_in_millis()`; the engine starts no new scope with less than `BUDGET_RESERVE_MS` (90 s, env `EXPORT_RESERVE_SECONDS` overrides) left. The run is incomplete: the summary adds `incompleteReason` (`"time budget"` or `"unread documents"`) and `scopesNotReached`, and the workflow's existing path applies (`NotifyIncomplete`, no watermark, lease released).
- **Timeout.** `addPythonExportLambda` owns the exporter timeout: 15 minutes, the Lambda maximum (`EXPORT_TIMEOUT`); callers no longer pass it. `SOURCE_LEASE_SECONDS` (4 h) stays at least 10 times the timeout.
- **Alarm.** 1 `RAG_INGEST_BUDGET_STOP` line per stop names the scopes left; a metric filter per exporter (`BudgetStops-<source>`) alarms OpsAlerts on the first one. Repeated stops mean the corpus is too large for 1 run; the next step is the fan-out per scope (not planned today).
- **Limits.** One scope larger than 1 run still times out. While the exact-row rewrite window is open, the GitLab adapter walks every scope again, so on a corpus larger than 1 run the window does not close.
- Tests: `ingestion/tests/test_run_budget.py`. Fitness test changed under this entry: `sync-alarms` (new case 7); `tests/ingestion-engine-synth.test.ts` pins `Timeout: 900`. Closes `failure-modes.md` D3.5 and D5.2.

<a id="d-97"></a>
### D-97 🟢 An unrecognised Budgets message alarms; the production CI jobs install AWS CLI v2; 3 review work items filed *(2026-11-18, adversarial review `.claude/reports/adversarial-system-review-2026-11-18.md`, H5 breaker part and M8)*
- **Breaker.** A delivery the circuit breaker cannot identify as a Budgets notification still returns success, so `CircuitBreakerErrorsAlarm` stayed OK and the kill-switch never tripped, with a log line no filter read. `handleBudgetEvent` now logs `RAG_BREAKER_UNRECOGNISED` (`BREAKER_UNRECOGNISED_LOG_EVENT` in `infra/config.ts`, shared by both sides) with the `reason`. `CostControlConstruct` adds the metric filter `BreakerUnrecognisedFilter` (`RagCostControl/BreakerUnrecognisedMessage`) and `BreakerUnrecognisedAlarm` (Sum ≥ 1 in 1 min) to OpsAlerts, next to `KillSwitchEngagedAlarm`. Tests: `tests/circuit-breaker.test.ts` (handler) and guard 3d in `tests/fitness/cost-controls.fitness.test.ts` (synth). Still open from H5: the preflight check of the email subscription for the production review, and a captured real Budgets message as the test fixture.
- **CI image.** `deployment:review` and `deployment:production` ran `apt-get install awscli` on `node:24-bookworm`. Debian's package is an old build [verified 2026-12-03: corrected, Debian bookworm ships `awscli` 2.9.19-1, an old v2 build, not v1, https://packages.debian.org/bookworm/awscli] and lacks `aws bedrock` and `aws s3vectors`, which `scripts/doctor.sh` requires and `model-residency.ts` calls. Both jobs now use the shared `.awscli-v2-setup` snippet: the official installer (`awscli.amazonaws.com/awscli-exe-linux-<arch>.zip`), then `aws bedrock help` and `aws s3vectors help` as a guard. The job was not run in CI.
- **Work items.** Withdrawn-content paths (H2: policy and operator runbook; blocks go-live), caller fairness and abuse (waiting on an owner decision), and the review backlog (every other Medium and Low).

<a id="d-98"></a>
### D-98 🟢 A failed sync branch hands on to the next source; an exact-lookup fault fails soft *(2026-11-18, Codex system review `.claude/reports/codex-system-review-2026-11-18.md`, both Medium findings)*
*(Superseded 2026-12-02, [D-268](#d-268): the exact lookup is retired, so its soft-fail rule no longer applies.)*

- **Sync branches.** The branches run one after another, and a branch's failure path ended in a `Fail` state, so a GitLab outage also skipped the Confluence refresh (LIVE: a GitLab 401 ended the execution FAILED before Confluence). Each branch's failure path is now `NotifyFailure-<source> → ReleaseLockOnFailure-<source> → MarkFailed-<source>`; the Pass records `<source>Outcome.failed: true` and hands on to the next branch. After the last branch the Choice `AnyBranchFailed` ends the execution in `SyncFailed` when any branch failed, else in `SyncComplete`. So `SyncFailedExecutionsAlarm` still fires, and `SourceFreshnessAlarm-<source>` now names only the failed source. Lease, commit and release ([D-70](#d-70)) and the watermark rule ([D-27](#d-27)) are unchanged.
- **Exact lookup.** A malformed exact-index row or a lookup-table outage returned `lookup/backend-unavailable` → 502 after the cost guard charged the question, although `related` links are decoration ([D-53](#d-53)). The Router now fails soft: it omits `related`, generates the answer, and sets `QueryOutcome.lookupFault` (the adapter's message, which names the row). The audit record carries `lookupFault`; the response never does. The adapter still reports a fault, never a miss. Residual, Low: no alarm reads `lookupFault`.
- Tests: `tests/fitness/sync-alarms.fitness.test.ts` case 8 (changed under this entry) walks the synthesized state machine with mocked task results: after a GitLab export failure the Confluence branch commits and the execution ends in `SyncFailed`; an all-green run ends in `SyncComplete`. `src/modules/router/router.test.ts` (a fault → 200, `related: []`, the audit record has `lookupFault`) and `src/adapters/dynamo/dynamo-exact-lookup.test.ts` (the parse fault names the row). Closes `failure-modes.md` D1.4, D5.4, Q6.1 and Q6.2.

<a id="d-99"></a>
### D-99 🟡 Guardrails: a `guardrailTier` switch for the EU guardrail profile, and a separate input-output guardrail in-call *(2026-11-18, amends ADR-0008)*
- **Tier.** Context `guardrailTier`: `classic` (default) or `standard`; any other value fails synth. `standard` adds `crossRegionConfig` with the EU guardrail profile `eu.guardrail.v1:0` to both guardrails and sets the input-output guardrail's content filters to the Standard tier. Each version description names the tier, so a tier change cuts new versions (the D-87 rule). CloudFormation has no `TierConfig` for contextual grounding yet (the Bedrock API has `tierConfig`), so the grounding filter stays Classic until it does. [verified 2026-12-03: see the D-106 amendment below]
- **Input-output guardrail.** `InputOutputGuardrail` (S3 Vectors engine only): prompt attack and 5 content filters on the question (HIGH, BLOCK), 10 PII types masked (ANONYMIZE) in the answer, no grounding filter. `S3VectorsRetrieval` sends it as `generationConfiguration.guardrailConfiguration` (env `IO_GUARDRAIL_ID`, `IO_GUARDRAIL_VERSION`, required on s3-vectors). `INTERVENED` with no cited references is an input block: an empty Draft with trace `guardrail-intervened`, which `AnswerPolicy` now carries on its refusal into the audit record. `INTERVENED` with references is an output mask: the masked text passes on to grounding. Grounding stays the single check in `AnswerPolicy` (D-49).
- **Residency.** `EU_GUARDRAIL_PROFILE_ID` and `guardrailProfileArn` live in `infra/model-residency.ts`; the construct, `deploy-production.ts` and `deploy-dev.sh --preflight` use the same profile, so the D-56 check receives its ARN. On `standard` the query role gets `bedrock:ApplyGuardrail` on the profile ARN in each documented destination region.
- **Open.** The live calibration of the 0.7 grounding threshold on the Standard tier is open work; until then `classic` stays the default. The 20 prompt-injection golden-set cases are not written yet. `guardrailTier` is not in the production context contract (`infra/deployment-config.ts`).
- **Amendment 2026-11-18 ([D-106](#d-106)).** The grounding-tier `[VERIFY]` above is now a fact: CloudFormation has no tier setting for the contextual-grounding filter, so on `standard` grounding stays Classic (source: `docs/research/bedrock-guardrail-rerank-s3vectors-2026-11-18.md`, section 1.1).
- **Amendment 2026-11-18 ([D-108](#d-108)).** "`INTERVENED` with no cited references is an input block" was wrong for an off-topic question whose uncited reply was masked. An input block is now `INTERVENED` with the blocked-input message, trace `guardrail-intervened/input`. Other cases are `guardrail-intervened/output` and `no-evidence`.
*(Amended 2026-11-18: `guardrailTier` is in the production context contract since [D-104](#d-104) (`infra/deployment-config.ts`, optional).)*

<a id="d-100"></a>
### D-100 🟡 Generation through Converse is an experiment behind `generationPath`, default off *(2026-11-18)*
- **Adapter.** `ConverseGeneration` (`src/adapters/bedrock/converse-generation.ts`) is the third production adapter at `AnswerGenerationPort` ([D-68](#d-68)) and passes the shared seam suite. Steps: `Retrieve` top-k through `knowledge-base-retrieval.ts`; optional Rerank (Bedrock Rerank API in eu-central-1, the only EU region with Rerank; a step inside the adapter, not a port); Converse on `modelArn` with the D-57 temperature and max tokens. Nothing retrieved means no model call and a refusal-eligible Draft.
- **Citation contract.** The prompt numbers the Evidence `[1]..[k]` and asks for markers. `parseCitationMarkers` strips the markers; a marker's span is the answer text since the previous marker. An unknown marker (0 or above k) anywhere, or no valid marker, gives an empty Draft (`converse-unknown-marker` or `rag-no-references` trace event), so the Answer policy refuses. A repeated valid marker resolves once. The Draft's Evidence is the cited subset only. The parser sits in the adapter, not in the Answer policy as planned: the scope kept `src/modules` unchanged.
- **Trace.** `retrievalTrace` lists every `Retrieve` result in Retrieve order with its score and `cited`, for retrieval recall@k. With Rerank on, the prompt follows the reranked order; the trace keeps the Retrieve score.
- **Switch.** CDK context `generationPath` (`retrieve-and-generate` | `converse`, default `retrieve-and-generate`) → env `GENERATION_PATH`, always stated on the s3-vectors engine; an unknown value fails synth and cold start, and `converse` with `managed-kb` fails at cold start. Context `rerankerModelArn` → `RERANKER_MODEL_ARN` only on the converse path; its presence turns Rerank on. The Rerank client is pinned to eu-central-1 (`RERANK_REGION`, `src/adapters/bedrock/client.ts`). `infra/model-residency.ts` already accepts a reranker ARN in eu-central-1 and keeps every other foundation model in eu-west-1; it is unchanged. `parseProductionConfig` does not accept the 2 keys, so production stays on RetrieveAndGenerate.
- **IAM.** The s3-vectors grant already holds `bedrock:Retrieve` and `bedrock:InvokeModel` (Converse, and the reranker model through `foundation-model/*`). The converse path adds `bedrock:Rerank` on `*` (documented without a resource type). [verified 2026-12-03: see the D-106 amendment below]
- **Not done here.** No live A/B: the golden-set comparison against RetrieveAndGenerate and whether RetrieveAndGenerate accepts the eu-central-1 reranker are open work. The live runner does not read recall@k yet.
- Fitness test changed under this entry: `tests/fitness/env-contract.fitness.test.ts` (new block, synthesised both ways). Also `src/adapters/bedrock/answer-generation-seam.test.ts`: each adapter states its citation span, the one value that differs per engine.
- **Amendment 2026-11-18 ([D-106](#d-106)).** The Rerank `[VERIFY]` above is now a fact: `bedrock:Rerank` has no resource type, so `*` is correct, and the region-wildcarded `foundation-model/*` grant covers the reranker's `InvokeModel` in eu-central-1 (source: `docs/research/bedrock-guardrail-rerank-s3vectors-2026-11-18.md`, sections 2.1 and 2.4).
*(Amended 2026-11-18: `parseProductionConfig` accepts both keys since [D-104](#d-104); both are optional, so production stays on RetrieveAndGenerate unless they are set.)*

<a id="d-101"></a>
### D-101 🟢 Withdrawn content: a label-only deprecation, a confirmed deletion and a quarantined newer version stop being cited; an unlistable scope stays an operator step *(2026-11-18, adversarial review H2 paths 1-5; amends [D-61](#d-61) and [D-77](#d-77))*
- **Path 1, a project or space that cannot be listed (by design, [D-74](#d-74)).** Probe: make a synced project private or revoke its token, run again: `head` raises `ProjectUnreadable`, the adapter keeps every stored key, the run completes and the watermark advances with `partial: true`. A transient failure must not delete a corpus, and a 404 cannot tell "withdrawn" from "token revoked by mistake", so the scope is kept. Operator step: `docs/RUNBOOK.md` "Withdrawn content" (pause, remove the scope and its objects, sync, confirm `COMPLETE`, resume). Tombstoning after N 404 runs stays an owner decision.
- **Confirmed deletions.** A deletion the source confirmed (GitLab compare `deleted` or rename, a path missing from a walked tree, a Confluence page id missing from every configured space) is Tombstoned in the run's first checkpoint even when the run is incomplete for that scope (an unread document, a time-budget stop). Completeness withholds the cursor and the watermark, never a confirmed Tombstone. The engine already behaved so; the rule is now in the engine docstring and pinned by tests.
- **Path 2, a quarantined newer version (amends D-61).** Probe: edit an indexed file to over 1 MB or to non-UTF-8 bytes. The old object still stays (no deletion on a read failure), but when a stored document enters quarantine the engine sets `deprecated: true` in its stored metadata file and deletes its exact rows. The retrieval filter (`notEquals deprecated true`, `knowledge-base-retrieval.ts`, D-25) then drops it, and `/query` cannot cite it. `superseded` was not used: no filter reads it. The next readable version is written as usual and turns the flag back. A held quarantine rewrites nothing (I1).
- **Path 3, a label-only Confluence deprecation (amends D-77).** Probe: add the `deprecated` label without an edit; the version stays. Each space listing now also reads `GET /wiki/api/v2/spaces/<id>/content/labels` and, only when a `deprecated` label is in use there, `GET /wiki/api/v2/labels/<label id>/pages?space-id=<id>`. The v2 page listing has no `include-labels` parameter (v2 OpenAPI spec, 2026-11-18), so the cost is 1 call per space, 2 when the space has a deprecated page. The adapter keeps the labelled page ids in the space cursor (`"deprecated": "<id>,<id>"`, absent when none) and fetches each page whose label was added or removed. A failed label listing makes the space stale, as a failed page listing does. No new IAM grant. [VERIFY] at the first live run: `content/labels` returns the global `deprecated` label; a scoped token has `read:space:confluence` and `read:page:confluence`.
- **Path 4 (review path 5), a failed ingestion job after a Tombstone.** Probe: Tombstone a document, then end the KB job `FAILED` or `STOPPED`: the workflow goes to `NotifyFailure` and the vectors stay. The next scheduled run (03:00 or 15:00 UTC) starts a new job even with no source change (D-77), and that job removes them; a Tombstoned key is never written again. The runbook says to confirm the job ended `COMPLETE` after a withdrawal, not only that the S3 object is gone.
- Tests: `ingestion/tests/test_withdrawn_content.py`; `test_change_only_sync.py` pins the 2 label requests; `test_error_policy.py` (metadata file over the cap) now expects the old metadata file with `deprecated: true`. Closes `failure-modes.md` D3.7, D4.1, D4.2 and D6.2, and records D3.1 and D3.2.

<a id="d-103"></a>
### D-103 🟢 CI pipeline static validation: no production job on merge requests; offline AWS CLI check; `docs/ci-pipeline.md` *(2026-11-18)*
- **Checked, no change needed.** YAML parses; every `!reference` target exists; image tags match `.nvmrc` (24) and `.python-version` (3.14); `.pnpm-setup` reads `packageManager`; each pnpm job installs in the right folder; no job calls `npm` or `npx`.
- **Merge requests.** The production rules matched any pipeline source when `DEPLOYMENT_ENABLED` was set. `deployment:review` and `deployment:production` now also require `$CI_PIPELINE_SOURCE != "merge_request_event"`. D-87 (`CI_COMMIT_REF_PROTECTED`) stays open.
- **AWS CLI guard.** `aws <service> help` needs `groff`, which `node:24-bookworm` may lack. `.awscli-v2-setup` now runs `--generate-cli-skeleton` on `bedrock list-foundation-models` and `s3vectors list-vector-buckets` (offline; a bad command exits 252). `scripts/doctor.sh` still uses `help` on a developer machine, unchanged.
- **zsh.** The `eval-gate` variable `status` is read-only in zsh; renamed `rc`.
- **Docs.** New `docs/ci-pipeline.md`: job graph, gates, variables, local checks. The pipeline has not run: it is untested in GitLab.

<a id="d-104"></a>
### D-104 🟢 One env contract for the query Lambda; the embedding model is configuration *(2026-11-18)*
- **Contract.** `contracts/query-lambda-env.contract.json` lists every query-Lambda variable: name, `required` or `optional`, default, the adapter that reads it, and the context key that sets it. A `platform` list names the variables this project does not write (the Parameters and Secrets extension settings, `AWS_SESSION_TOKEN`).
- **Infrastructure** writes the environment through `queryLambdaEnvironment` (`infra/constructs/query-api-construct.ts`), which iterates the contract. An unlisted variable, or a missing required one, fails synth.
- **Application.** `src/compose.ts` reads through `readConfig`, built from the contract. A missing required variable fails at cold start and names it. An unlisted variable in the environment is ignored. Reading an unlisted name throws.
- **Removed:** `MAX_AGENT_ITERATION`. Infrastructure never set it; the legacy engine runs at the adapter's bound of 2 (AGENTS.md rule 5). **Added:** context `answerabilityCheck` (`on`/`off`) sets `ANSWERABILITY_CHECK`, so no variable is read that infrastructure cannot set. The owner decides whether the judge stays; its variables stay optional.
- **Embedding model.** `S3VectorsKbConstruct` reads context `embeddingModelArn` (default Titan Text Embeddings V2); `parseEmbeddingModelArn` (`infra/config.ts`) accepts only a foundation-model ARN in eu-west-1. One-way door ([D-22](#d-22)): a change replaces the Knowledge Base and needs a full re-ingest. The index dimension stays 1024.
- **Production config.** `infra/deployment-config.ts` accepts optional `generationPath`, `rerankerModelArn`, `guardrailTier` and `embeddingModelArn`, validates each, and emits each as context. Open: the deploy residency check (`scripts/deploy-production.ts`) does not yet resolve the reranker or embedding ARN.
- Tests: `tests/fitness/env-contract.fitness.test.ts` (changed under this entry: the synthesised key set equals the contract; compose reads nothing outside it), `src/compose.test.ts`, `tests/model-config.test.ts`, `tests/deployment-config.test.ts`.

<a id="d-105"></a>
### D-105 🟢 Review backlog: Medium and Low items closed outside ingestion; 1 declined *(2026-11-18, adversarial review `.claude/reports/adversarial-system-review-2026-11-18.md`)*
- **M1 cost transaction conflict.** A `TransactionConflict` cancellation wrote nothing, so `DynamoCostGuard` retries it, at most 3 attempts in total, then returns `cost/backend-unavailable`. The SDK client keeps its 1-attempt budget; only this certain no-write case retries.
- **M2 long answers.** Contextual grounding checks only the first 5,000 characters of the answer. `GuardrailsGrounding` now returns `grounded: false` when it clamped the answer, so the tail never ships unchecked, and the refusal keeps the `grounding:input-truncated` trace in the audit record.
- **M6 legacy stack opt-in.** `RagStack` synthesizes only with `--context legacyStack=true`. A plain `cdk synth` or `--all` builds the 2 target stacks only. A later change still deletes it.
- **M10 audit alarm.** The edge passes the wrapped audit port to `handleQuery`, so a fail-closed audit write on an answered query logs `audit-delivery-failed` and `AuditDeliveryFailedAlarm` sees it (failure-modes Q9.1).
- **L2 manifest versions.** The corpus bucket is versioned; noncurrent versions expire after 30 days. Versioning cannot be turned off later, only suspended.
- **L4 judge outage.** When the answerability judge fails, the answer still ships (fail open), and carries an `answerability/backend-unavailable` trace event. The audit record now keeps `trace` on an answer too, not only on a Refusal.
- **L5 declined.** `RefusalRateAlarm` keeps its minimum of 5 queries per hour. With a daily cap of 10, a higher minimum would stop the alarm firing at all (failure-modes O3); a burst of out-of-corpus questions is accepted as noise. The 429-flood part is the caller-fairness work.
- **L7, M9 (docs).** ADR-0010 amendment: each source's service account has ordinary employee read rights, and corpus authors can steer answers that pass grounding.
- **L8.** The dev console shows a `stale index` or `partial index` badge, else the index age, on answers and Refusals. The `related` decision stays as D-89 records it.
- **Tests changed** (assertions kept, inputs changed for the opt-in stack): `tests/fitness/cost-controls.fitness.test.ts` "the legacy RagStack still synthesizes without an ops topic" builds with `legacyStack: 'true'`; `tests/query-console.test.ts` builds with `legacyStack: 'true'`; `tests/static-stacks.test.ts` "no synth contains a CloudFront chat stack" now expects the 2 target stacks. New tests: `dynamo-cost-guard.test.ts` (2), `guardrails-grounding.test.ts` (2), `lambda-handler.test.ts` (1), `answer-policy.test.ts` (1), `handler.test.ts` (1), `static-stacks.test.ts` (2), `production-data-protection.test.ts` (1), `tests/query-console-index.test.ts` (5).
- **Deferred.** M4, M5, L3 and the M9 code check: the withdrawn-content work (`ingestion/`). M7: the env-contract work (`infra/deployment-config.ts`). M8 (a) installer, (b) protected-ref rule (D-87 open owner decision), (c) template binding: owner decisions. L1 (`contextUsagePercent` is a public contract field across the frontend and dashboard): owner decision. L6: the caller-fairness work.
*(Amended 2026-11-18: M6, D-109 deleted `RagStack` ([D-109](#d-109)). Deferred: M4, M5, L3 and the M9 code check have no owner (the withdrawn-content work finished without them, [D-101](#d-101)); M7 has no owner (the env-contract work finished without it, [D-104](#d-104)).)*

<a id="d-106"></a>
### D-106 🟢 Research follow-ups: 2 `[VERIFY]` items become facts, the reranker grant is pinned, the index-mode question closes with no change *(2026-11-18, research note `docs/research/bedrock-guardrail-rerank-s3vectors-2026-11-18.md`; amends [D-99](#d-99) and [D-100](#d-100))*
- **Grounding tier.** CloudFormation has no tier setting for the contextual-grounding filter. `ContextualGroundingPolicyConfig` has only `FiltersConfig`; the Bedrock API has `tierConfig`, CloudFormation does not. So on `guardrailTier=standard` the grounding filter stays Classic. Evidence: the CloudFormation reference page and the live `describe-type` schema (research note, section 1.1). The construct comment now says "confirmed". Alternative considered: a custom resource that calls `UpdateGuardrail` to set the tier. Rejected for now: `classic` is the default until the golden-set work calibrates the threshold on Standard, so nothing needs it yet.
- **Rerank scope.** `bedrock:Rerank` has no resource type in the service reference, so `*` is the only possible scope. AWS's own example policy uses `*` (research note, section 2.1). The grant stays as it is.
- **Reranker model grant.** Rerank also needs `bedrock:InvokeModel` on the reranker model, `arn:aws:bedrock:eu-central-1::foundation-model/<id>` (research note, section 2.4). The s3-vectors grant already holds `arn:aws:bedrock:*::foundation-model/*`, which covers eu-central-1, so no new grant was added. Alternative considered: a separate grant on the reranker ARN only, on the converse path. Rejected: it would duplicate a permission the role already has. A new test pins the coverage instead: it synthesises the converse path and fails if no `bedrock:InvokeModel` resource matches the eu-central-1 reranker ARN. A mutation check proved it: with the grant narrowed to `${stack.region}`, the test fails.
- **Guardrail profile Regions.** The research confirms that `eu.guardrail.v1:0` routes from eu-west-1 to eu-central-1, eu-west-1, eu-west-3 and eu-north-1 (section 1.3). `infra/model-residency.ts` lists exactly those 4, so it is unchanged and needs no new test.
- **Index mode.** The dev index is already `indexMode: ENHANCED` and its bucket's `defaultIndexMode` is `ENHANCED` (raw `GetIndex` and `GetVectorBucket` bodies, 2026-11-18). AWS CLI 2.36.43 hides both fields, which is why the check saw nothing. CloudFormation has no index-mode property, so the deploy guide's check must use the raw API (`aws s3vectors get-index` with `--debug`, or the SDK). A bucket that defaults to CLASSIC needs the `UpdateIndexMode` API, which that CLI does not have. The question is closed with this evidence.
- Fitness test changed under this entry: `tests/fitness/env-contract.fitness.test.ts` (1 new test in the D-100 block).

<a id="d-107"></a>
### D-107 🟢 CDK creates the tagged application inference profile; nobody makes it by hand *(2026-11-18, managed-services review recommendation 1; amends [D-56](#d-56))*
- **What changed.** An application inference profile is a copy of a model profile that carries your own tags. Until now the deployer made one by hand (`aws bedrock create-inference-profile`, tag `project=rag-system`) and passed its ARN as `modelArn`. Now `RagRetrievalStack` declares it as `AWS::Bedrock::ApplicationInferenceProfile` (`CfnApplicationInferenceProfile`, present in the installed `aws-cdk-lib` 2.277.0). The deployer passes only the `eu.` system profile as `modelArn`. The stack copies it, tags the copy with `COST_TAG_KEY=COST_TAG_VALUE` (`project=rag-system`, the same constants the budget filter uses), and sets the query Lambda's `MODEL_ARN` to the copy's `InferenceProfileArn`. A different `answerabilityModelArn` gets its own copy; the same ARN reuses the generation copy.
- **Hand-made profiles still work.** A `modelArn` that is already an `application-inference-profile` ARN passes through unwrapped, so a deployer who made one by hand is not broken, and a copy of a copy is never made.
- **Name.** `<stack name>-<generation|answerability>-<first 8 hex of sha256(source ARN)>`. Alternative considered: a fixed name such as `rag-system-generation`. Rejected: `ModelSource` and `InferenceProfileName` both "require replacement" (CloudFormation reference, https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-resource-bedrock-applicationinferenceprofile.html). CloudFormation creates the new resource before it deletes the old one, so a fixed name would make every model change fail on a name clash. The fixed name would also clash with the hand-made `rag-system-generation` in dev until that one is deleted. The hash keeps the name stable for one model and new for a new model.
- **IAM.** The query role's `bedrock:InvokeModel` statement now holds the copy's ARN, the source profile ARN and `arn:aws:bedrock:*::foundation-model/*`. AWS says that with an inference profile in `Resource` "you must also specify the foundation model in each Region associated with it" (https://docs.aws.amazon.com/bedrock/latest/userguide/inference-profiles-prereq.html). The source profile grant is kept so the role can also call the source directly; it widens nothing outside this project's model.
- **Unchanged.** The residency check (D-56) and the preflight probe still resolve and probe the source profile (`MODEL_ARN` / `MODEL_PROFILE_ID` in `scripts/deploy-dev.sh`): the copy routes to the same Regions as its source. `assertEuModelArn` still runs on the source at synth.
- **Preflight.** New check 4c in `scripts/deploy-dev.sh`: on a redeploy it reads `cloudformation describe-stack-resources` for `RagRetrievalStack` and WARNs when the stack holds no `AWS::Bedrock::ApplicationInferenceProfile`. On a first deploy (no stack) it passes. It is skipped when `MODEL_ARN` is already an application profile. WARN, not FAIL: the next deploy creates the profile, so a missing one must not block that deploy.
- **Alternatives.** (1) Keep the manual step. Rejected: a deployer who forgets it gets untagged model spend, and the budget silently misses it (ADR-0018). An agent deploying through GitLab CI cannot run a manual step at all. (2) Tag only the Lambda. Rejected: Bedrock bills model tokens to the model or profile, not to the calling Lambda, so a Lambda tag never reaches model spend; only an application inference profile carries a cost-allocation tag onto Bedrock usage (the reason for D-56). (3) A custom resource that calls `CreateInferenceProfile`. Rejected: native CloudFormation does the same with no code (managed-services review, item 1). Native CloudFormation wins: it needs no human step and no code to maintain.
- **Operator step left.** Delete the hand-made dev profile `<hand-made-profile-id>` after the next dev deploy proves the CDK one (record it in the session log).
- Tests: `tests/model-config.test.ts` (8 new; the old "passes a separate answerability model" test now expects the env vars to hold the copies, not the source ARNs), `tests/deploy-preflight-cli.test.ts` (4 new; the fake `aws` answers `describe-stack-resources`, and the read-only verb allowlist gained that read call). No fitness test changed.

<a id="d-108"></a>
### D-108 🟢 The audit trace tells an input block from an answer-side intervention and from "nothing to cite" *(2026-11-18, live verification `verification-2026-11-18.md` (deleted 2026-12-02; outcome recorded here) observation 2; amends [D-99](#d-99))*
- **What went wrong.** On deploy 8, "What is the capital of France?" had the same audit trace as a prompt attack: `"trace":[{"step":0,"type":"guardrail-intervened","detail":"INTERVENED"}]` (records `84a95ec3-9e7d-49c8-bc41-960d73725687` and `10da5164-2ada-4865-ae90-db065eb16c26` in `/rag/audit-retrieval`).
- **Cause, from the records.** `detail` is the raw `guardrailAction`. Its value `INTERVENED` shows that the guardrail acted. So the earlier idea "our mapping fires even when `guardrailAction` is `NONE`" is ruled out. The fault is the D-99 rule: every `INTERVENED` with no cited references was called an input block. The records show this question was not blocked at the input. Its `latencyMs` was 2151 and 1911. The prompt attack, which is blocked before retrieval, took 982 and 926. So retrieval and generation ran for the France question. The guardrail has only 1 policy on the answer side: PII masking (ANONYMIZE). Its content filters check the question only. 2 control questions on 2026-11-18 had no place name in the answer. "What is 2 plus 2?" (`b2914f18-…`, 2294 ms) and "Who wrote Hamlet?" (`e3afc115-…`, 1858 ms) both audited `rag-no-references`, with no intervention. **Unverified:** which PII type was masked. RetrieveAndGenerate returns no guardrail assessment, and the Lambda logs only the platform `START`/`END`/`REPORT` lines, so no record holds the masked text. The likely type is `ADDRESS` ("France" in a reply such as "the search results do not say what the capital of France is").
- **Change.** `S3VectorsRetrieval.toDraft` writes 1 of 3 reasons into the trace. The Answer policy carries the trace into the audit record, and the response body never has it (D-36).
  - `guardrail-intervened/input`: `INTERVENED`, and the text equals the guardrail's blocked-input message `IO_GUARDRAIL_BLOCKED_INPUT_MESSAGE` ("This request cannot be processed.").
  - `guardrail-intervened/output` then `no-evidence`: `INTERVENED` with any other text, and no cited reference. A masked answer with references still goes on to grounding, as before.
  - `no-evidence`: no cited reference and no intervention. This name replaces `rag-no-references` on all 3 engines (S3 Vectors, Converse, legacy). The seam test requires 1 shared name (D-68).
- **Alternatives considered.**
  - Use the shape of `citations` (empty for an input block, filled after generation). Rejected: AWS does not document it, and the existing test fixtures already show an uncited answer with `citations: []`.
  - Call `ApplyGuardrail` again on the question after each `INTERVENED`, to read the assessment. Rejected: 1 more paid call and more latency on every intervention, and a new IAM grant. It is only worth it if the message match ever proves wrong.
  - Pass the blocked-input message in a new env variable. Rejected: it adds a variable to the env contract (D-104) for a value that never changes per deploy. A constant plus a fitness test gives the same guarantee.
  - Keep `rag-no-references` and add `no-evidence` only on S3 Vectors. Rejected: the seam test (D-68) requires every engine to name the empty Draft the same way.
- **Guard against drift.** The infra literal and the adapter constant are 2 copies of 1 string. `tests/fitness/guardrail-version.fitness.test.ts` (changed under this entry, 1 new test) fails if the synthesized `BlockedInputMessaging` differs from `IO_GUARDRAIL_BLOCKED_INPUT_MESSAGE`. It also fails if the blocked-output message equals it.
- **Exact index is empty (verification observation 1).** The `meridian/handbook` corpus does carry identifiers: `sample-corpus/runbooks/incident-response.md` has `identifiers: jira-key:SRE-204`. So "no identifiers" is not the reason. Only the GitLab exporter writes exact rows. Every exporter run on this deploy failed with HTTP 401 (placeholder token, verification check 6a), and the corpus was put in place outside the exporter. So 0 rows is expected for this deploy, until a real sync runs `[VERIFY]` (the bucket was not read). `AUTH-4031` is not a front-matter identifier, so that question gets `related: []` even with a full table.
- Tests: `s3-vectors-retrieval.test.ts` (3 trace tests), `handler.test.ts` (1 new: audit has the output trace, body has none; 1 changed name), `answer-generation-seam.test.ts`, `converse-generation.test.ts` and `bedrock-retrieval.test.ts` (name changed), the fitness test above. Live questions spent: 2 of 3.

<a id="d-109"></a>
### D-109 🟢 The legacy `RagStack` and the managed-KB custom resource are deleted *(2026-11-18, research note `managed-services-review-2026-11-18.md` (deleted 2026-12-02; outcome recorded here) recommendation 2; amends [D-105](#d-105) M6 and [D-84](#d-84))*
- **What was deleted.** The `RagStack` class in `infra/app.ts`, the `legacyStack` context flag, `infra/constructs/managed-kb-construct.ts` (`ManagedKbConstruct`: a custom resource, which is a Lambda function that CloudFormation calls to create a resource it cannot declare itself), its handler `infra/lambdas/managed-kb/index.ts` (4 handlers behind 2 `Provider` functions) and that handler's test `tests/managed-kb-handler.test.ts`. The app now builds `RagIngestionStack` and `RagRetrievalStack`, plus `RagDocsStack` with `--context docsStack=true`.
- **Why now.** The owner unblocked this deletion on 2026-11-18 after the managed-services review. The legacy stack does not exist in the dev account (checked the same day), and since D-105 nothing built it without the opt-in flag. So the code served nothing live. Its only purpose, a Managed KB, now has a native CloudFormation type. Alternatives considered: (a) keep it opt-in, as D-105 left it. Rejected: every shared construct kept a second, weaker caller to test and patch, and its tests pinned that caller instead of the stacks that ship. (b) Delete only the flag and keep the class for tests. Rejected: tests would pin code that no deploy can reach.
- **Shared constructs stay.** `QueryApiConstruct`, `IngestionConstruct`, `ConfluenceIngestionConstruct` and `CostControlConstruct` were all imported by the target stacks already, so none had to move. Their comments now say the legacy stack is deleted.
- **A future Managed KB.** Declare it natively: `AWS::Bedrock::KnowledgeBase` with `KnowledgeBaseConfiguration.Type: MANAGED`, and an `AWS::Bedrock::DataSource` with a `MANAGED_KNOWLEDGE_BASE_CONNECTOR` configuration (ADR-0011 amendment). Never write a new custom resource for it (AGENTS.md rule 12). A Managed KB runs its own vector store, so it cannot use our S3 Vectors index (research note, section 1).
- **Tests changed** (rule 9). `tests/fitness/wiring.fitness.test.ts` now builds the 2 target stacks: 8 tests before and after. It pins the corpus bucket, the native KB with 2 data sources and no custom resource, the dev seed, the exporters with DLQs, no enabled schedule without projects, the monthly budget → SNS → breaker path (D-84) and the tag filter on both budgets. `query-api`, `query-api-iam`, `guardrail-version` and `query-console` keep their assertions but build `RagRetrievalStack`. `static-stacks` gains 2 tests (exactly 3 stacks with `docsStack`, no `RagStack` export). `tests/lambda-handler-targets.test.ts` lowers its "found something to check" floor from more than 5 to at least 4 handler strings: the deleted construct held 4 of the 8, and the 4 left are exactly what the constructs deploy. Alternative considered: pin the exact list. Rejected: the file's own rule is that a new Lambda is covered without editing a list.
- **Tests removed, each with no other purpose.** `managed-kb-handler.test.ts` (26 tests: the deleted handler). `cost-controls` guard 3c (RagStack synthesizes without an ops topic). `silent-limits` "refuses a disabling threshold through the legacy RagStack too" (the retrieval-stack test stays). `observability` "the legacy RagStack has no ops alarms". `query-api` "validates direct dailyCap props too" (only `RagStack` took a `dailyCap` prop; the target stack reads context, which "rejects an invalid dailyCap context value" still pins). `query-api-iam` "retains / deletes the KB service role" (2 tests: the role belonged to `ManagedKbConstruct`). `guardrail-version` "applies to the S3 Vectors RetrievalStack too" (it now repeats the first test on the same stack).
- **Not done here, follow-up.** The task also names the legacy retrieval adapter, the agentic config and the engine switch: `src/adapters/bedrock/bedrock-retrieval.ts`, `src/modules/agentic/agentic-config.ts`, the `managed-kb` value of `RETRIEVAL_BACKEND` in `src/compose.ts` and the `managed-kb` branch of `QueryApiConstruct`. No stack deploys them now. They stay because removing them changes the query Lambda, the env contract, rule 5's `maxAgentIteration` text and the `max-agent-iteration` fitness test, which needs its own ADR note. `query-api-iam` keeps the agentic grants pinned on a bare `QueryApiConstruct` until then. `@aws-sdk/client-bedrock-agent` in `package.json` has no importer left; removing it is a dependency change for the owner.
*(Amended 2026-11-18: the "Not done here, follow-up" items belong to the later managed-KB removal.)*

<a id="d-110"></a>
### D-110 🟢 History leaves the root and the live docs; 1 docs home and 1 production page *(2026-11-18, repo hygiene audit `.claude/reports/repo-hygiene-2026-11-18.md` sections 4 and 5; owner decision "Archive anything not needed")*
- **Archived** (moved with `mv`, each with a banner: the date, why it is history, and what replaced it):
  - `IMPLEMENTATION_HANDOFF.md` (root) → `docs/archive/IMPLEMENTATION_HANDOFF.md`. Its own text says "kept for provenance". Its 10 links now resolve from `docs/archive/`; links to files outside `docs/` (`AGENTS.md`, `CONTEXT.md`, `review-evidence/`) became code spans, because MkDocs cannot link outside `docs/`.
  - `.fragments/*.md` (4 unfiled decision drafts from 2026-09-23) → `docs/archive/fragments/`. The folder is gone. The `[D-36](decision-log.md#d-36)` link in `frontend-abort.md` became plain text: it would have pointed at an unrelated decision.
  - `docs/06_prompting_playbook.md` → `docs/archive/`. A Cursor Composer playbook; the repo now works through `AGENTS.md`.
  - `docs/overview.html` and `docs/architecture-diagram.html` → `docs/archive/`. They were current (D-81), but no nav entry or page linked them. Their relative links now point 1 folder up.
  - The first version of the GitLab group discovery design → `docs/archive/designs/`. Version 2 replaces it.
- **Merged, then archived.** `docs/12_production_deployment.md` → `docs/manual-cdk-deployment.md`. Moved: the `review` behaviour (both text sources required, CI-only deploy), account preparation (bootstrap, Titan and model access, reading the profile ARN), what `env=prod` changes, the after-deploy steps (secrets, first sync through the state machine, smoke test), operations wiring, the safeguards table (now with both `apiProtection` modes) and teardown. Dropped as no longer true: the laptop `cdk deploy` with `env=prod` (refused outside CI), and the "commented `deploy_prod` stage" (the real job is `deployment:production` in `.gitlab-ci.yml`). The secret commands are not copied; the page links `17_secrets_and_tokens.md`, which holds the same safe commands. `docs/00_README.md` → `docs/index.md`. The home gains a "Document map" (current pages only), "Still to prove in the target account" and "Conventions". The "Live today" table stays once, in `index.md`. Dropped as stale: the 2026-07 "What to do next", the reading orders through archived plans, and verified facts about the deleted Managed KB.
- **Moved.** The deployer questions → `deployment/deployer-questions.md`, next to what the deployer already reads. Links updated in `DEPLOYER.md`, and in 3 places of a work-item specification.
- **Rewritten.** `docs/04_domain_model.md` now describes the engine that ships: the 2 stacks, the S3 Vectors Knowledge Base, the `AnswerGenerationPort` seam with its 2 adapters, and the fixed pipeline. Every glossary term it had is kept (no test pins any; `grep -rn` over `tests/` found no hit), and the invariant IDs C1, G1, R1, F1, I1 and B1 stay, because `docs/system/functional-requirements.md` and `src/core/entities/entities.ts` cite them. Draft, Passage and Source Watermark were added from `CONTEXT.md`.
- **References updated:** `mkdocs.yml` (3 nav rows removed, 9 Archive rows added), `docs/archive/index.md` (11 rows), `README.md` (3), `docs/index.md`, `docs/17_secrets_and_tokens.md`, `docs/system/architecture.md`, `docs/archive/research/gitlab-discovery-api-2026-11-18.md`, the v2 design, `DEPLOYER.md`, a work-item specification, `infra/constructs/cost-control-construct.ts` (comment), and 7 history mentions in this log, each now saying "archived to …".
- **Tests changed, no assertion weakened.** `'.fragments/'` left `HISTORICAL` in `tests/support/live-docs.ts`, and `'.fragments'` left the `history` list in `tests/toolchain-pnpm.test.ts`. The folder no longer exists, and `docs/archive/` in both lists already covers the new home. A comment in `tests/doc-unsafe-commands.test.ts` no longer cites `docs/12` as a live user of `any-change`.
- **Left on purpose.** Dated records keep the old paths: closed work items, their reports, `review-evidence/` and the pages inside `docs/archive/`. They say what was true on their date. The line in `.claude/wiki/open-questions.md` that names `deployer-questions.md` is outside git, so the chief of staff updates it.
- **Alternatives.** (1) Delete instead of archive. Rejected: the handoff, the drafts and design v1 are cited by dated records (`docs/research/…`, this log), and deletion leaves those citations dead. Git history keeps a deleted file, but a reader of the docs site cannot reach it. Archive costs 1 banner and 1 nav row per page. (2) Link `overview.html` and `architecture-diagram.html` from `index.md` (the audit's other option). Rejected: they repeat `aws-architecture.html` and `system/diagrams.md`, so a third copy would drift again. (3) File the 4 fragments as new decisions. Rejected: the code they describe is built and pinned by the `cost-controls`, `guardrail-version` and `sync-alarms` fitness tests, and new 2026-11 numbers for 2026-09 drafts would misdate them. (4) Keep `12_production_deployment.md` as a pointer page. Rejected: 2 pages for 1 procedure is the drift the audit found (5 deploy pages).

<a id="d-111"></a>
### D-111 🟢 A production `rerankerModelArn` must be in eu-central-1 *(2026-11-18, Codex final review Medium 1; amends [D-104](#d-104))*
- **What.** `parseDeploymentConfig` now refuses a reranker ARN outside eu-central-1. Before, any EU Region passed, but the only Rerank client (`src/adapters/bedrock/client.ts`, `RERANK_REGION`) always calls eu-central-1, so a reviewed config could deploy an ARN that fails every reranked Converse request at runtime.
- **Alternatives.** Keep the EU-wide check and rely on the runtime error (rejected: a reviewed production config must not fail only at runtime); make the client's Region follow the ARN (rejected: Rerank exists in the EU only in eu-central-1 per D-56, so there is nothing to follow).
- **Test.** `tests/deployment-config.test.ts`: an eu-west-1 reranker ARN throws with `eu-central-1` in the message. The default path is unaffected (the key is optional).

<a id="d-113"></a>
### D-113 🟢 Documentation hygiene: how a fix pass updates dated records *(2026-11-18, the documentation fix pass and the navigation test of the same day)*
- **A stale status in a decision-log entry.** Add a dated line under the entry: `*(Superseded <date>, [D-n](#d-n): <what changed>.)*`. Never rewrite the heading. Examples: the 2 "Superseded 2026-11-18" lines in this log (D-71, D-109). Why: the heading and its status emoji say what was true on the day of the entry; links and anchors point at the heading. Rejected: (1) edit the heading to ⚪; this hides when the change happened and breaks the "dated record" rule (D-80). (2) Delete the entry; dated records cite it.
- **A finished work item.** Its dated comment entry is the record. Its **Done when** checkboxes may stay unticked. Why: the comment holds the test counts and the deviations; a ticked box holds neither. Rejected: tick every box after the fact; it adds no evidence and invites a box ticked without a check.
- **`docs/CONTEXT.md`.** It is a 1-line pointer to the root glossary, `CONTEXT.md`. Why: 2 glossaries can disagree (consistency lint row 6.9). Rejected: (1) delete the page; MkDocs cannot link outside `docs/`, so the docs site needs a page that names the glossary. (2) Keep a copy in sync by hand; that is the drift the lint found.
- **`DEPLOYER-FILL` markers.** They stay in `docs/deploy-to-a-new-aws-account.md`. `tests/deploy-guide.test.ts` ("marks every deployer-side answer still missing") requires them: each marks an answer only the deployer has. Rejected: replace them with example values; a deployer could then deploy an example value, and the test would fail.

<a id="d-114"></a>
### D-114 🟢 A fitness test pins the alarm names, not only their properties *(2026-11-18, navigation test `.claude/reports/navigation-test-2026-11-18.md` task 5)*
- **What.** `tests/fitness/alarm-names.fitness.test.ts` synthesizes `RagIngestionStack` and `RagRetrievalStack` with both sources set. It asserts that the sorted list of `AWS::CloudWatch::Alarm` logical ids, without the 8-character hash, equals a pinned list of 27. It also asserts that every alarm name in `docs/RUNBOOK.md` exists in that list.
- **Why names.** The existing tests (`observability`, `sync-alarms`, `cost-controls`) check the metric, the threshold and the SNS action. A renamed or dropped alarm passed all of them. The navigation test found no test that holds `CapReachedAlarm`, `BudgetStopAlarm` or `KillSwitchEngagedAlarm` (`grep` over `tests/` and `src/`: no hit). An operator finds an alarm by its name, in the console and in the runbook. A new logical id also makes CloudFormation replace the alarm.
- **Why logical ids.** No alarm sets `AlarmName` (the test asserts this), so CloudFormation generates the name from the logical id. The hash is dropped so the list reads like the runbook.
- **Count.** The synth gives 27 alarms: 15 in ingestion, 12 in retrieval. The live dev deploy listed 26 (`verification-2026-11-18.md` (deleted 2026-12-02; outcome recorded here), check 7a). The difference is 1 `SourceFreshnessAlarm-<source>` per configured source. The test sets 2 sources, so it covers every alarm the code can make.
- **Alternatives.** (1) Pin the full logical ids with the hash. Rejected: the hash is unreadable, and the readable path already changes when the construct id changes. (2) Set an explicit `AlarmName` on each alarm. Rejected: it changes 27 deployed resources, and a fixed name blocks a create-before-delete replacement. (3) Check only the runbook names. Rejected: a dropped alarm with no runbook row would go unseen.

<a id="d-115"></a>
### D-115 🟢 Point-in-time recovery on 2 production tables; a runbook row for every alarm *(2026-11-18, AWS best-practices check `aws-best-practices-2026-11-18.md` (deleted 2026-12-02; outcome recorded here) rows REL09 and OPS05-BP01; amends [D-114](#d-114))*
- **What (tables).** Point-in-time recovery (PITR: DynamoDB keeps a continuous backup for 35 days, so a table can be restored to any second in that window) is on for `FeedbackTable` (`infra/retrieval-stack.ts`) and `FreshnessTable` (`infra/ingestion-stack.ts`) in production. It is off for `CostTable` and `ExactIndexTable`, and off for every table in dev. `tests/production-data-protection.test.ts` pins all 8 values. The check found PITR `DISABLED` on all 4 live tables.
- **Why per table.** `FeedbackTable`: user verdicts exist nowhere else. `FreshnessTable`: it holds the latched withdrawal pause, the source watermarks and the leases; losing the pause re-opens answers on withdrawn content. `CostTable`: its counter key holds the date, so it resets each UTC day; the kill-switch item is set again with 1 runbook command. `ExactIndexTable`: the next sync writes every row again from the sources.
- **Why production only.** The flag follows `removalPolicy === RemovalPolicy.RETAIN`, the switch every other production protection uses. Dev tables are disposable by design, and the test proves the flag drives the setting.
- **Cost.** AWS bills PITR per GB-month of table size, plus a per-GB charge for a restore. The list price is about 0.20 USD per GB-month in us-east-1 (eu-west-1: 0.22 USD per GB-month [verified 2026-12-03: AWS Price List API, `AmazonDynamoDB`, usage type `EU-TimedPITRStorage-ByteHrs`]). Both tables hold kilobytes: feedback expires after 30 days (TTL), and the freshness table holds a few items per source. So the monthly cost rounds to 0.00 USD.
- **Alternatives (tables).** (1) PITR on all 4 tables. Rejected: the 2 others rebuild by themselves; it adds cost and nothing to recover. (2) Scheduled backups through AWS Backup. Rejected: a plan, a vault and a role for 2 tiny tables, and a restore point up to 1 day old instead of 1 second. (3) Keep it off. Rejected: feedback cannot be rebuilt. (4) Also in dev. Rejected: dev is disposable, and the D-1 teardown rule keeps it cheap.
- **Open.** A restore creates a new table under a new name. The runbook has no restore procedure yet.
- **What (alarms).** `docs/RUNBOOK.md` "Alarms & audit" now has a row for each of the 27 pinned alarms: the full logical id without its hash, the meaning in plain words, and the first action. `tests/fitness/alarm-names.fitness.test.ts` adds a test that every pinned id appears in that table. The check found 15 alarms with no row. `docs/system/failure-modes.md` gains rows D6.6 (`KbIngestionFailureAlarm`) and C7 (`CircuitBreakerErrorsAlarm`), which appeared in neither document.
- **Why full ids.** The console name is `<stack>-<logical id>-<suffix>`, so the full id is what an operator searches for. A short name such as `ExportErrorsAlarm` matches 2 alarms. The GitLab and Confluence alarms of 1 kind share a row, because their meaning and action are the same.
- **Alternatives (alarms).** (1) Short names, as before. Rejected: the test cannot tell which of a pair is covered. (2) One row per id. Rejected: 5 pairs would repeat the same text. (3) Generate the table from the synth. Rejected: the meaning and the first action are written by a person; only the names can be checked.

<a id="d-116"></a>
### D-116 🟢 Two-axis code review of the whole change set: what was fixed and what is accepted *(2026-11-18, `/code-review caaf612`; reports `.claude/reports/code-review-standards-2026-11-18.md` and `code-review-spec-2026-11-18.md`)*
- **Fixed the same day.** `scripts/block-non-dev-deploy.sh` was not executable, so the settings hook exited 126 and blocked nothing while its test (run via `bash`) stayed green: the bit is set and the test now runs the script directly. The Bruno dev environment carried the live dev API URL (NFR-26): it is a placeholder and `scripts/try-it.sh` passes the URL it discovers. `src/compose.ts` read `ANSWERABILITY_MODEL_ARN` outside `readConfig` (D-104): it reads through it now. 6 fitness tests name their rule on line 1 (`tests/AGENTS.md`). The `deploy-dev.sh` header no longer says the model is "never typed".
- **Accepted, with the reason.** The dev default profile id in `scripts/deploy-dev.sh` is the one typed model value (rule 2 exception): a dev script must work with zero inputs, and production has no default (the config requires `modelArn`). The 646-line `scripts/try-it.sh` wizard was an owner request ("walk me through it like a wizard"); it is dev-only, read-only except 2 y/N steps, and checks the account id first. The exact-row rewrite window in `gitlab_export/adapter.py` forces a full tree walk on purpose (D-101 heals withdrawn rows).
- **Left as known gaps.** Open items from the guardrail, Converse and index-mode work moved to the golden-set, model-choice, reranker and go-live work; the scheduled eval Lambda runs no judge (an `eval/` gap; the owner decides the judge); the Converse path sends no guardrail (failure-modes Q7.10); the backend plugin sets 2 headers outside `apiProtection.ts` (D-92 scope: judgement call, left); duplicated construct blocks across the 2 ingestion constructs and the 2 generation adapters (a third source or engine should extract them; the managed-KB removal and the GitLab group discovery design are the moments); D-65 (owner approval of the settings rules) is still pending.

<a id="d-117"></a>
### D-117 🟢 One generated artifact: the Handbook; the hand-written System Map is retired and its content moves into repo pages *(2026-11-18, owner decision; follows [D-110](#d-110) and [D-113](#d-113))*
- **What moved.** The System Map (8 tabs, a hand-written HTML page outside git) had content no repo page held. Tab 5 became `docs/system/code-tour.md` (one question from API Gateway to the audit record, by file and symbol; the 3 seams; "where to change what" with the test that pins each change). Tabs 6 and 7 became `docs/system/alternatives-and-cost.md` (ours against Managed KB, OpenSearch Serverless, Q Business and the AWS sample; the cost model dated 2026-11-18 with its `[VERIFY]` marks; the 3 cost brakes; the sync-resilience list). Tabs 4 and 8 became `docs/build-record-2026-11.md`, a dated record at `03bb0f5`. Tab 2's scorecard became a dated section of `docs/requirements.md`. Tabs 1 and 3 were already covered by `docs/system/architecture.md`, `docs/system/diagrams.md` and the deploy page. New on owner request: `docs/system/languages-and-dependencies.md`. Every code fact was re-checked against the code at `03bb0f5` by symbol name, not line number (the `architecture.md` rule).
- **Deploy pages: 2 became 1.** `DEPLOY.md` (root, symlinked as `docs/DEPLOY.md`) and `docs/deploy-to-a-new-aws-account.md` became `docs/deploy-dev-from-a-laptop.md`. The 15 steps moved unchanged, with every "Worked when" check, the 3 `DEPLOYER-FILL` markers and the expected smoke block (so D-113's marker rule now applies to the new path). `DEPLOY.md`'s still-true content moved to its "Reference" part: the stacks, why the account steps matter (the cost-tag risk), every context flag, the deploy lessons table (4 lessons, without the Legacy model's name, because the test forbids a second model name), deploys with real sources, the docs site, the smoke test against a real corpus. Dropped as history: the 2026-06-23 legacy deploy shapes and the cutover paragraph (D-109 deleted that stack). The token commands are not copied: the page links `17_secrets_and_tokens.md` section 4, which holds the same safe commands (the D-110 rule: 1 copy). The symlink is deleted. Both old pages are archived in `docs/archive/` with a history banner; their relative links now resolve from there.
- **The Map copies in the repo.** `RAG System Map.html` and `RAG System Map.pdf` at the repo root were exports of the Map. They moved to `docs/archive/rag-system-map-2026-11-18.html` and `.pdf`, so the Map now appears only as archived. `README.md` and `DEPLOYER.md` point at the Handbook (https://claude.ai/artifact/SaU8tapBJD6dJD9GUmT3w7).
- **References updated (28 replacements in 12 files):** `README.md`, `AGENTS.md`, `DEPLOYER.md`, `docs/index.md`, `docs/manual-cdk-deployment.md`, `docs/RUNBOOK.md`, `docs/requirements.md` (NFR-18), `docs/system/failure-modes.md` (P1), `docs/system/services.md`, `docs/system/non-functional-requirements.md`, `frontend/packages/backstage-plugin-rag/README.md`, and the open deployer work item (it names the page the deployer follows); plus `mkdocs.yml` (nav) and `docs/archive/index.md`. Dated records keep the old paths: this log's earlier entries, the ADRs, `docs/research/`, `review-evidence/` and the work items.
- **Tests changed, no assertion weakened.** `tests/deploy-guide.test.ts`: `GUIDE` reads `docs/deploy-dev-from-a-laptop.md`; the "no live account id" list drops `DEPLOY.md` (archived, so out of the live set) and checks the new page instead of the old guide. Comments only: `tests/doc-unsafe-commands.test.ts` (2) and `tests/support/live-docs.ts` (the symlink note).
- **Why 1 generated artifact beats a hand-written one.** The Handbook is built from the repo's Markdown, so a fix to a page reaches it on the next build, and the repo tests (`doc-drift`, `deploy-guide`, `mkdocs build --strict`) check the source. The Map was typed by hand. On 2026-11-18 alone it drifted 4 times (owner count); the chief of staff's session log (`.claude/wiki/session-log.md`, outside git) records versions v18 to v21 published that day, each to catch up with a new deploy, HEAD commit, test count or work-item state. No test could see the drift.
- **Alternatives rejected.** (1) Keep both artifacts: every fact then lives in 2 places, and the Map, which no test reads, is the one that drifts (4 times today). (2) Keep the Map as the only artifact: it covers 8 tabs, not the 79 pages a deployer needs, and its facts are outside git, so a fresh clone cannot check them (`agent-ready-repo.md` P5: "None of these is in git"). (3) Delete the Map without moving its content: tabs 5 to 8 held facts that no repo page had (the code tour, the option comparison, the cost model, the build record).

<a id="d-118"></a>
### D-118 🟢 The output PII mask no longer covers NAME, and the input-output guardrail version description fingerprints the PII list *(2026-11-19, owner decision 2026-11-18, amends D-99)*
- **What.** `NAME` leaves `OUTPUT_PII_ENTITIES` (`infra/constructs/query-api-construct.ts`). 9 entities remain: `EMAIL`, `PHONE`, `ADDRESS`, `PASSWORD`, `USERNAME`, `AWS_ACCESS_KEY`, `AWS_SECRET_KEY`, `CREDIT_DEBIT_CARD_NUMBER`, `UK_NATIONAL_INSURANCE_NUMBER`.
- **Why.** The owner said: "pii name isn't needed". The symptom: team names double as first names, so the mask turned them into the tag `{NAME}` in answers. The corpus is employee-readable internal documents, so a person's name in an answer leaks nothing new.
- **Fingerprint.** `ioGuardrailVersionDescription(tier, entities)` builds the version description from the tier and the first 8 hex characters of a SHA-256 of the sorted entity list. `Description` is the only property that makes CloudFormation replace a `GuardrailVersion`; every `Guardrail` property updates the draft in place. Without a changed description, the new list would sit in the draft and the live version would keep masking `NAME` (the same trap as the grounding threshold, D-24).
- **Description format.** Official docs give only length 1-200 for `Description` (no pattern): https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-resource-bedrock-guardrailversion.html (read 2026-11-19). A past dev-account profile description was rejected for parentheses and semicolons, so the new text uses only letters, digits, spaces, commas, dots and hyphens; the test pins that. The old text used "(D-99)" and was accepted live (`verification-2026-11-18.md` (deleted 2026-12-02; outcome recorded here)), so this is stricter than needed, not looser.
- **Alternatives.** (1) Keep `NAME`. Rejected: it is the symptom the owner reported. (2) Keep `NAME` and filter with a word allowlist or a regex: as far as I know Bedrock offers regex only as a custom PII entity that masks matches, not one that exempts words ([verified 2026-12-03: a regex filter takes the action `BLOCK`, `ANONYMIZE` or `NONE` only, Bedrock API reference `GuardrailRegexConfig`, https://docs.aws.amazon.com/bedrock/latest/APIReference/API_GuardrailRegexConfig.html, and the botocore model of AWS CLI 2.36.43 has no allow-list shape]), so an allowlist needs code after the guardrail, on text the guardrail already changed. More code and a list to maintain, for a mask the owner does not want. (3) A literal list in the description instead of a hash: 9 names exceed what reads well in 200 characters and grow with each entity. (4) `GUARDRAIL_VERSION: DRAFT`: rejected in the grounding guardrail comment (mutable, not auditable).
- **Effect on deploy.** The guardrail draft changes and the version is replaced: a new numbered version is created before the old one is deleted, so `/query` never calls a deleted version.
- **Tests.** `tests/fitness/guardrail-version.fitness.test.ts`, block "output PII list and its version fingerprint (D-118)": `NAME` absent and the other 9 present; 2 lists give 2 descriptions; order does not matter; the tier stays; safe characters, length 1-200. No existing assertion changed.
- **Docs updated.** `docs/system/architecture.md`, `docs/system/services.md`, `docs/system/data-flow-inventory.md` (10 became 9). Dated records (D-99 text, `verification-2026-11-18.md` (deleted 2026-12-02; outcome recorded here), research notes) keep "10" as written. `presentation/` is left for a later wave.
- **Deploy 11 (2026-11-19):** guardrail `rzgnr9f21sy2` version 2 has the new fingerprint `7686641a` in its description, and the query Lambda uses `IO_GUARDRAIL_VERSION=2`. `apply-guardrail` kept 2 names and masked only the email. Source: `docs/owner-checklist.md` row 8.1.

<a id="d-119"></a>
### D-119 🟢 Citation cards show only the link; the answer has no footer badges *(2026-11-19, owner decision, brought over from the company-account copy)*
- **What changed.** A citation card shows its number and its title as a link. The snippet and the "Updated {date}" line are gone. The footer chips (lane label "Multi-step search", "{n}% context", "{n}ms", "trace: {id}") are gone. The owner found the "multi-step search" label misleading. The trace id is still in the view (`traceId`) and still goes to the feedback call.
- **Alternatives for the card.** (a) Keep `snippet` and `freshness` in `CitationView` and always set them to `null`: smallest diff, but 2 dead fields, 2 dead branches in `CitationCard`, 2 dead CSS rules and 2 dead helpers stay. (b) Hide them in CSS: the data still travels and the test cannot tell. (c) **Chosen:** remove the fields. `CitationCard` is the only consumer (grep over `frontend/` found no other), so the type stays simpler. `previewSnippet`, `formatFreshness` and their tests went with them (no caller left); `isHttpUrl` stays. The wire type `RagCitation` keeps `snippet` and `modifiedAt`: the contract is unchanged and the backend still sends them.
- **Alternatives for the badges.** (a) Return `badges: []` and keep the footer loop: the type stays, but the loop, the `BadgeView` type and 3 CSS rules are dead. (b) **Chosen:** drop `badges`, `BadgeView`, the footer and the CSS. A later change that needs chips can add them back in `toAnswerView` (D-60).
- **Kept on purpose.** `laneLabel` and `RAG_LANES` stay: they are part of the wire contract and `contract.test.ts` pins them. Nothing renders them now.
- **Tests.** `answer-view.test.ts`: the citation test now expects exactly `{index, label, href}`; the 3 badge tests became 1 test that no `badges` key exists. `RagChat.test.tsx`: asserts no snippet, no "Updated", no chip text and no `.rag-chat__meta`. `citation-view.test.ts`: the `previewSnippet` and `formatFreshness` tests were deleted with their code. No assertion was weakened to pass.
- **Docs.** `frontend/docs/backstage-chat-ui-design.md` (section 3.3 and the layout notes), `frontend/README.md`, `frontend/AGENTS.md`. The dated 2026-09-24 smoke table in `frontend/README.md` is a record of that run and is not edited.

<a id="d-120"></a>
### D-120 🟡 Follow-up questions continue a Bedrock `RetrieveAndGenerate` session; the widget keeps the thread in memory *(2026-11-19, owner decision 2026-11-18 "context management should be considered: continuing a conversation")*
- **What it does.** A conversation is a Bedrock session. Bedrock creates the `sessionId` on the first answer ("You can't explicitly set the `sessionId` yourself", RetrieveAndGenerate API reference). The API returns it as `sessionId` on the answer body. The client sends it back in the request header `x-rag-session-id`. `lambda-handler.ts` carries the header, trimmed, to `Query.sessionId` without a format check. `S3VectorsRetrieval` sends a well-formed id (2 to 100 characters of `[0-9a-zA-Z._:-]`) to `RetrieveAndGenerate`. It never sends a malformed one. When Bedrock refuses a sent id (`ValidationException` that is not the Legacy-model refusal, or `ResourceNotFoundException`), it asks once more without the id. Every case gives `Draft.session` = `{ id, restarted }`, and `restarted` is true when the caller's id was not continued. The Router copies it to `QueryOutcome.session`. The audit record gains `sessionId` (the id Bedrock returned, never the raw header) and `sessionRestarted`. No Lambda env variable, no IAM change: a call with a `sessionId` is still `bedrock:RetrieveAndGenerate` (Service Authorization Reference). CORS `allowHeaders` gains `x-rag-session-id`.
- **Rule 5 holds.** The Router still ends every answer in `AnswerPolicy.finalise`. On a follow-up the grounding check sees this turn's cited passages, the follow-up as typed, and this turn's answer. RetrieveAndGenerate does not return its rewritten question, so a short follow-up may score lower on relevance and refuse more often `[VERIFY in the eval]`. That is the safe direction. A refused turn keeps its session: Bedrock's history then holds a text the reader never saw, but each later answer is still grounded against its own sources.
- **Paths without a session.** `Retrieve` has no `sessionId` (API reference), so `ConverseGeneration` and the legacy `BedrockRetrieval` return no session, and the client then starts fresh. The exact lookup reads only the current turn's text. An error before generation (pause, cap, kill-switch, timeout) returns no `sessionId`, and the client keeps its id.
- **Cost (rule 6).** One turn is one `/query` and one cost-guard unit. Bedrock's rewrite of a follow-up runs inside the same call, as `QUERY_DECOMPOSITION` does: more tokens, no extra unit. The retry after a refused id stays inside the same unit. The monthly budget and its kill-switch cover the extra tokens. Bedrock publishes no price for sessions; the per-follow-up token growth is `[VERIFY]` in the cost report.
- **Client.** `@rag/chat-core` sends the header (`RagQueryOptions.sessionId`) and reads `sessionId`. `conversation.ts` (`addTurn`) decides the next session: an answer, a refusal included, sets it (an answer without one clears it); an error or a cancellation keeps it. `useRagConversation` builds on `useRagQuery`; its `ask` now resolves to the result it stored, or null. `<RagChat>` shows every turn and a "New conversation" button, which stops any request and forgets the turns and the session; a reset bumps a counter so a late answer is dropped. The question box keeps the question in flight and empties only after an answer; after an error it stays for one-press retry. The backend plugin forwards the header on `/query` only, through `withSessionHeader` in `apiProtection.ts` (D-92), and never logs it.
- **Alternatives rejected.** (1) Our own rewrite step plus a turn store (the research note's alternative): 1 extra model call per follow-up and a new DynamoDB table for turns; kept as the fallback if the eval shows poor rewrites or too many follow-up refusals. (2) A new error kind `session/expired` for the browser to retry: 6 places to change (`src/AGENTS.md` gotcha, D-86) and the reader would have to ask again. (3) Our own session table with a TTL to predict expiry: a new table, and it still cannot know Bedrock's real lifetime. (4) The session id in the request body instead of a header: the owner named the header, it matches `x-idempotency-key`, and the question body stays `{ text }`. (5) A response header instead of a body field: the backend plugin returns the body unchanged and drops response headers (D-91). (6) Keeping the thread in browser storage: questions are personal data and a stored copy would add a row to the data-flow inventory. (7) Keying the thread by the Backstage user (`identityApi`): a sign-out reloads the app (`AppIdentityProxy.signOut`, `@backstage/core-app-api`; [verified 2026-12-03: in v1.51.0 `signOut` calls `navigateToUrl`, which sets `window.location.href`, a full page load, https://github.com/backstage/backstage/blob/v1.51.0/packages/core-app-api/src/apis/implementations/IdentityApi/AppIdentityProxy.ts]), so the in-memory thread is already per signed-in user, and no test could show a difference.
- **Conditional (🟡).** 3 facts need a dev deploy: Bedrock's session lifetime (24 hours per AWS re:Post, not in the API reference), the error a stale id gives, and a follow-up on the S3 Vectors store. Research: `bedrock-rag-sessions-2026-11-18.md` (deleted 2026-12-02; outcome recorded here) (checked against the AWS docs on 2026-11-19; 3 rows corrected). Accepted risk: the session id is the only key to a conversation, so whoever holds it can continue it; in API mode `none` anyone with the URL can query the corpus anyway (ADR-0019).
- **Deploy 11 (2026-11-19):** follow-ups work live: turn 2 got turn 1's `sessionId` back and answered from its context, and a stale id restarts with `sessionRestarted: true`. The session lifetime (24 hours) is NOT measured; the `[VERIFY]` on it stays open. [verified 2026-12-03: AWS documents it: "A knowledge base session lasts 24 hours", AWS re:Post Knowledge Center, https://repost.aws/knowledge-center/bedrock-reuse-knowledge-base-session; not measured here] Source: `docs/owner-checklist.md` rows 8.2 and 8.3.

<a id="d-121"></a>
### D-121 🟢 The exporter allowlists ship as bundled JSON files, not Lambda environment variables *(2026-11-19, owner handoff item 1; the company-account copy made this change, its diff was not available, so it was rebuilt here from the description; follows [D-88](#d-88); ADR-0010 unchanged)*
- **Problem.** A Lambda allows 4 KB for all environment variables in total ([Lambda environment variables](https://docs.aws.amazon.com/lambda/latest/dg/configuration-envvars.html), "The total size of all environment variables doesn't exceed 4 KB"; [Lambda quotas](https://docs.aws.amazon.com/lambda/latest/dg/gettingstarted-limits.html), "4 KB, for all environment variables associated with the function, in aggregate"). The company list is 960 GitLab project paths, which join to about 47 KB (measured in the company-account copy). The old `ALLOWED_PROJECTS` env var cannot hold it, and a CloudFormation deploy would fail.
- **Decision.** `allowed-projects.json` (GitLab) and `allowed-spaces.json` (Confluence) are JSON arrays of strings in the root of the exporter's deployment package. `addPythonExportLambda` stages a copy of `ingestion/`, writes the files from the CDK context (`gitlabProjects`, `confluenceSpaces`) and zips it (`bundledFiles`, `allowlistJson` in `infra/constructs/python-export-lambda.ts`). `ingestion/common/allowlist.py` `load_allowlist(filename)` returns the whole list as a tuple; a batch can later take a slice. The env vars `ALLOWED_PROJECTS` and `CONFLUENCE_SPACES` are gone.
- **Trust boundary (ADR-0010).** The loader raises at cold start on a missing file, invalid JSON, a non-array, a blank or non-string entry, or an empty list. There is no fallback to "all projects". At synth, blank and repeated entries are dropped (first position wins). An empty list still writes `[]`: the dev stack with no sources never runs the exporter, and if it ran, the loader would refuse.
- **Confluence: treated the same, on purpose.** 127 ordinary space keys (2 to 10 characters) are about 1 KB, so they fit today. They do not fit with margin: the 4 KB covers all variables together (the exporter already sets about 10 other variables, with ARNs), and personal-space keys are long (an Atlassian account id after `~`, 24 to 45 characters [VERIFY: key shape]; 127 of them are 3 to 6 KB). One loader for both sources is less code than a size rule per source, and the batching change reads both sources from the files.
- **Evidence.** `tests/export-allowlist-synth.test.ts`: a 960-project and a 127-space list synthesise, stay out of the env (env under 4096 bytes), and the bundle holds the exact lists; a changed list changes the code hash (so it redeploys). `ingestion/tests/test_allowlist.py`, `test_gitlab_config.py`, `test_confluence_config.py`: the loader and both configs. The 960-entry list is 47 KB; the Lambda zip limit is 50 MB, so the file is far inside the limits.
- **Alternatives rejected.** (1) **Compressed env var** (gzip and base64): 47 KB of paths would need a 12-fold compression to fit in 4 KB, which text like this does not reach [VERIFY: not measured on the real list], and it cannot be read or reviewed in the console. (2) **S3 object**: no size limit and a change needs no redeploy, but it adds a runtime read, an IAM grant, a second place to hold the approved list, and a change that skips the reviewed pipeline; ADR-0010 wants the list reviewed and tied to a revision. (3) **SSM parameter**: Standard parameters hold 4 KB and Advanced 8 KB [verified 2026-12-03: AWS docs, AWS Systems Manager Parameter Store, https://docs.aws.amazon.com/systems-manager/latest/userguide/systems-manager-parameter-store.html], so 47 KB does not fit. (4) **Keep the env var and shorten the paths**: not possible, the paths are the identifiers. Chosen: **bundled file**. It rides the same reviewed deploy as the code, its content is in the asset hash (a changed list is a new code version, so the redeploy is automatic and visible in the diff), it needs no IAM or network call, and it fails at cold start.
- **Cost of the choice.** Changing the list needs a redeploy. The deploy passes each list as one CDK `--context` value of about 47 KB; one command-line argument holds about 128 KB on Linux [verified 2026-12-03: execve(2): "the limit per string is 32 pages (the kernel constant MAX_ARG_STRLEN)", 128 KB with 4 KB pages, https://man7.org/linux/man-pages/man2/execve.2.html], so the path stops working near 2,500 projects. A list beyond that needs a different route (for example a file read at synth); the batching change can revisit it.
- **Deploy path.** `pnpm run deploy:production` already reads `deployment/production.json` and passes the lists through `contextArguments` (no shell). So the `jq` read described in the company copy is not needed in CI; `DEPLOYER.md` gives it only for a pipeline that calls `cdk` itself. `deployment/production.json` keeps empty placeholder lists: the owner decided on 2026-11-19 that the real lists stay out of this public repo ([D-124](#d-124)).
- **Tests changed, none weakened.** `test_confluence_config.py`: the 2 tests that read the old `CONFLUENCE_SPACES` env var now read the bundled file (`test_confluence_spaces_defaults_empty` is replaced by a test that an empty file raises, because empty is now a config error). Every other assertion is unchanged.
- **Deploy 11 (2026-11-19):** the GitLab exporter has no `ALLOWED_PROJECTS` variable, and its package holds `allowed-projects.json` with the configured list. Confluence is off in dev, and no sync run was started. Source: `docs/owner-checklist.md` row 8.6.

<a id="d-122"></a>
### D-122 🟡 In mode `secret-header` a conversation session belongs to 1 signed-in user; the audit record keeps a SHA-256 of the session id; the session retry needs an error that names the session *(2026-11-19, Codex review `.claude/reports/codex-review-2026-11-19.md` H1, M1, L1; amends [D-120](#d-120) and [D-93](#d-93); ADR-0019 and ADR-0020 amended)*
- **Problem (H1).** Under D-120 the Bedrock session id was a bearer key. Any caller who sent it continued that conversation. The plugin forwarded it unchanged. The audit record stored it raw for 1 month, so an audit reader could reuse it. The conversation-memory design said the thread is per signed-in user; that was true of the browser view only.
- **What identity the Lambda gets.** The backend plugin sets `x-rag-user` to the SHA-256 of the signed-in `userEntityRef` (`router.ts`, D-93). Before this change no code in `src/` read it (grep for `x-rag-user` in `src/`: no hit). In mode `secret-header` only the plugin holds the proxy secret, and the edge answers 403 without it (ADR-0020). So in that mode `x-rag-user` comes from a trusted boundary. In mode `none` anyone can send any value.
- **Decision: a sealed session token.** In mode `secret-header` the answer's `sessionId` is a token, not Bedrock's id. The token is `<Bedrock id>~<HMAC-SHA256 in hex>`. An HMAC is a keyed hash: only the holder of the key can compute it. The key is HMAC-SHA256 of the proxy secret with the fixed label `rag-session-binding-v1`. The HMAC covers the owner (`x-rag-user`) and the id. `handleQuery` opens the token (`src/modules/serving/session-binding.ts`). A token that does not open starts a new session: status 200, never a 4xx or 5xx. That covers another user's token, a tampered token, a raw id and a token sealed under an old secret. The audit record then has `sessionOwnerMismatch: true` and `sessionRestarted: true`. The edge builds the binding only when a proxy secret is configured (`lambda-handler.ts`, `USER_HEADER`). The client and the plugin need no change: chat-core sends back the `sessionId` it got, unread (`conversation.ts`, `client.ts`).
- **Alternatives for the binding.** (1) A server-side record session id to owner, with a TTL, in DynamoDB. Rejected: a new port and adapter, 1 read and 1 write per turn, and a new item type in `CostTable` (whose job is the cap) or a new table. It also needs its own fail-soft path for a DynamoDB outage. The HMAC gives the same check with no I/O. (2) The plugin keeps the id server-side, keyed by user. Rejected: memory state breaks with 2 Backstage replicas or a restart, "New conversation" would need a new plugin call, and direct API callers stay unbound. (3) A separate HMAC secret. Rejected: a new Secrets Manager secret, a grant, an env variable and a contract change (D-104). The proxy secret is already the trust root of this mode and is already read once per cold start. The fixed label keeps the 2 uses apart. The cost: a new secret value ends open conversations; the next question starts a new one. Bedrock sessions last about 24 hours anyway (D-120; [verified 2026-12-03: AWS re:Post Knowledge Center, https://repost.aws/knowledge-center/bedrock-reuse-knowledge-base-session]). (4) A binding in mode `none`. Rejected: the owner header can be forged there, so a binding would claim a protection it does not give.
- **Mode `none` (stated plainly).** Per-user session privacy is impossible in mode `none`. The API returns Bedrock's raw id and continues any id it gets. Whoever holds an id can continue that conversation and read its answers. ADR-0019 has an amendment that says so; the owner confirmed it on 2026-11-19 ([D-124](#d-124)). The data-flow inventory says the same.
- **Audit value: unkeyed SHA-256.** The audit field `sessionId` became `sessionHash`, the lowercase hex SHA-256 of Bedrock's id. A hash cannot be sent back to continue a session: the API needs the id itself. Keyed or unkeyed: a key protects a guessable input against a dictionary attack. Bedrock creates the id ("You can't explicitly set the `sessionId` yourself", RetrieveAndGenerate API reference), and only ids Bedrock returned are hashed. That the id is random (UUID-like) was open until deploy 11. [verified 2026-12-03: the Deploy 11 line below: 3 returned ids are UUID v4 shaped] Unkeyed also works in mode `none`, where no key exists. It lets an operator find a conversation from an id a user reports. A keyed hash would need a new secret in mode `none` for no gain, if the id is random.
- **Log lines.** The `console` calls in `handler.ts`, `lambda-handler.ts`, `s3-vectors-retrieval.ts` and `router.ts` are the 2 `audit-delivery-failed` lines. They log the audit sink's error, not the event. The plugin logs the hashed user, route, status and `traceId`. One path could still carry the id: the audit `errorDetail` holds Bedrock's raw error message. A sent id quoted in that message is now replaced by `[session id]` (`withoutSessionId`).
- **M1: retry only on a session error.** The retry is a second paid call that the cost guard does not count. It now needs a `ValidationException` or `ResourceNotFoundException` whose message contains "session" (`SESSION_REFERENCE`, any case). Open until deploy 11: Bedrock's message for an expired or unknown id names the session. [verified 2026-12-03: the Deploy 11 line below: a made-up id gave `sessionRestarted: true`, so the pattern matched; the exact text is not recorded] If it does not, a stale id gives `retrieval/invalid-query` (502). That is visible, not a silent cost, and the pattern then changes. Every other `ValidationException` returns at once, as before sessions. A wrong knowledge base id (`ResourceNotFoundException` without "session") is no longer retried. Alternatives: (a) count both calls in the cost guard: a second allowance and a port change for a rare path; (b) no retry at all: every follow-up after expiry would fail until "New conversation".
- **L1.** Conversation-memory design item 3 and the data-flow inventory row "Conversation sessions at Bedrock" are split into sentences of 20 words or fewer.
- **Infra.** No change. In mode `secret-header` the query Lambda already reads `ProxySecret` through the extension, with its grant (ADR-0020, `tests/fitness/query-api.fitness.test.ts`). No env variable and no IAM change, so no new synth test.
- **Tests (test first).** `src/modules/router/router.test.ts`, block "a session bound to its owner (D-122)", 5 tests: the owner's token continues the session; another user's token starts a new one with 200 and the audit flag; a raw id does not continue; a token sealed under another secret does not continue; the audit record holds neither the id nor the token, only the literal SHA-256. The 3 D-120 audit assertions now expect `sessionHash` with the literal hash (from `shasum -a 256`). `src/adapters/serving/lambda-handler.test.ts`, 2 tests: the edge binds to `x-rag-user` in mode `secret-header`, and passes the raw id in mode `none`. `src/adapters/bedrock/s3-vectors-retrieval.test.ts`, 3 new tests: a generic `ValidationException` is not retried (1 call), a `ResourceNotFoundException` without "session" is not retried, a sent id in an error message is replaced. The 2 D-120 retry tests now throw an error that names the session; no assertion was removed.
- **Conditional (🟡).** 2 facts need deploy 11: the expiry error text, and that Bedrock's id is random.
- **Round 2 (2026-11-19), 2 accepted limits.** Codex round 2 raised 2 points. Both stay as they are. (a) The sealed token starts with Bedrock's raw session id (`sealSession` in `src/modules/serving/session-binding.ts` returns `${sessionId}~${hmac}`), so the caller can read the id. This is acceptable: in mode `secret-header` the API opens only tokens sealed for the calling user, and a raw id does not open (tested). Bedrock also needs AWS credentials for the knowledge base, so the id alone gives no access outside this API. Alternative: encrypt the id with AES-GCM so the caller sees nothing. Not done now: it adds a nonce, a longer token and a second key derivation, and it hides a value that cannot be used without the seal. Revisit if Bedrock ids become sensitive. (b) After a proxy-secret rotation, a warm Lambda keeps the old secret. `extensionSecret` in `src/adapters/secrets/extension-secret.ts` reads once per execution environment and keeps the value for the life of the environment. It has no TTL, so the window is not a fixed number of seconds: it lasts until the environment recycles. [verified 2026-12-03: corrected, AWS states no exact maximum, but "Lambda terminates execution environments every few hours to allow for runtime updates and maintenance, even for functions that are invoked continuously", https://docs.aws.amazon.com/lambda/latest/dg/lambda-runtime-environment.html] In that window old tokens and the old header stay valid on that environment, and new tokens from a fresh environment do not open on a warm one. Alternative: a cache TTL (for example 5 minutes) so rotation takes effect in a known time. Not done now: it adds a Secrets Manager read per TTL per environment and a failure path while the secret is read again. `docs/RUNBOOK.md` "Rotation" says this.
- **Deploy 11 (2026-11-19):** a made-up well-formed id gave status 200 with `sessionRestarted: true`, so the retry pattern matched; Bedrock's exact error text is not recorded, because the audit has no `errorDetail` after a successful retry. 3 returned ids are UUID v4 shaped, so the unkeyed hash is safe. The `secret-header` binding was not run live (dev is mode `none`). Source: `docs/owner-checklist.md` section 8.

<a id="d-123"></a>
### D-123 🟢 The exporter's staged temp folder is deleted right after CDK copies it *(2026-11-19, Codex review finding M2; follows [D-121](#d-121))*
- **Problem.** `stageAsset` copies `ingestion/` into a new `rag-export-asset-*` folder on every synth and never removes it. The synth test also kept each `rag-synth-*` output folder. Laptops and CI runners fill up.
- **Evidence (CDK source, `aws-cdk-lib/core/lib/asset-staging.js`).** `Code.fromAsset` creates an `AssetStaging` when the Lambda is built. Its constructor hashes the source and copies it into the cloud assembly (`stageByCopying`), all synchronously, to `asset.<hash>` under the output folder. When the context `aws:cdk:disable-asset-staging` is true, the same code sets `targetPath = this.sourcePath`: the template then points at the source folder itself, with no copy.
- **Decision.** `addPythonExportLambda` removes the staged folder right after the `LambdaFunction` constructor returns, unless staging is disabled. With staging disabled the folder stays, because deleting it would break that run. The test file removes every `rag-synth-*` output folder in `afterAll`.
- **Alternatives.** (1) Remove at process exit: leaves the folder for the whole run (a long CI job) and still breaks the staging-disabled case after exit, so it is worse than immediate removal. (2) A fixed folder named by content hash, overwritten each synth: the count is bounded per list but never reaches 0, and the folder is shared by parallel processes that write into it. (3) Stage inside the CDK output folder: the output folder is the user's `cdk.out`, and the extra `rag-export-asset` content would end up in the cloud assembly. (4) Remove always: breaks `--no-staging` runs (the folder is the asset). The chosen option leaves 0 folders in the normal case and 1 per exporter only in the opt-in case.
- **Asset hash unchanged.** The hash is of the folder contents, not its path. `tests/export-allowlist-synth.test.ts` compares the `Code.S3Key` of both exporters with and without the cleanup path (staging disabled keeps the folder) and requires equal values. The same test counts `rag-export-asset-*` folders in a private `TMPDIR`: 0 after a normal synth, 2 with staging disabled.
- **Round 2 (2026-11-19).** Codex round 2 found that a failure while the Lambda is created still left the folder. `Code.fromAsset` and the `LambdaFunction` constructor now sit in a `try`, and `rmSync` runs in `finally`, with the same "skip when staging is disabled" rule. Alternative: a `catch` that removes and rethrows. Rejected: `finally` covers success and failure in 1 place. New test in `tests/export-allowlist-synth.test.ts`: it makes `Code.fromAsset` throw (`vi.spyOn`) with a private `TMPDIR` and requires 0 `rag-export-asset-*` folders. It failed first (1 folder left), then passed.

<a id="d-124"></a>
### D-124 🟢 Owner answers of 2026-11-19: real lists stay private; the mode `none` session risk is accepted; feedback emails include the comment *(2026-11-19, owner reply to the morning report, owner checklist rows 6.1 to 6.3; follows [D-121](#d-121), [D-122](#d-122); ADR-0019 amended)*
- **Real project and space lists (row 6.1): private.** Owner: "Private." The 960 GitLab paths and 127 Confluence keys never go into this public repository. They live only in the copy of `deployment/production.json` that the company pipeline deploys, as `DEPLOYER.md` section 3 "Long project and space lists" already says. The public file keeps empty placeholder lists. Why: the lists name internal projects and spaces. Alternative: commit them here, so the public repo deploys as is. Rejected by the owner.
- **Mode `none` session risk (row 6.2): accepted.** Owner: "Yes." In mode `none` whoever holds a session id can continue that conversation and read its answers (D-122). The ADR-0019 amendment now records the confirmation. Mode `secret-header` stays the way to get per-user session privacy (ADR-0020).
- **Feedback email content (row 6.3, question 1): include the comment.** Owner: "No it should include." The email body includes the `comment` of each listed thumbs-down. The subject holds no user text. The question text and `sourceIp` stay out: the owner answered about the comment only, and the `traceId` already finds the question in the audit record. Cost: the comment, which can hold personal data, is copied to a mailbox outside the 30-day `FeedbackTable` rule; the owner accepts this. The feedback email design and the data-flow inventory row "Feedback comments" are updated. Questions 2 to 4 (rows 6.4 to 6.6) stay open.
- **Feedback email address (row 6.4, question 2): the alarm inbox.** Owner: "feedback should go to the same inbox as the alarms." The notifier publishes to `OpsAlerts` with a `source: feedback` attribute. Alternative: a separate topic and address, with a second subscription to confirm. Rejected: 1 inbox is enough for 1 owner.
- **SMS (row 6.5, question 3): not now.** Owner: "No SMS for now." The build is email only. No long code is bought, so the about 2 USD a month and the SMS spend limit do not apply. A later change can add SMS to the same path.
- **Still open:** row 6.6, the cap of 10 feedback emails a day.

<a id="d-125"></a>
### D-125 🟡 The answer shows emails, phones and usernames; 3 content filters drop to MEDIUM; the guardrail version fingerprint covers the filters *(2026-11-19, owner decision 2026-11-19; amends [D-118](#d-118) and [D-99](#d-99); not deployed as of 2026-11-19; deployed to dev 2026-11-25)*
- **Owner decision.** Owner: "Unmask email, phone and username. Medium for violence, misconduct and insults. High for prompt attacks."
- **What changed (`infra/constructs/query-api-construct.ts`).** `OUTPUT_PII_ENTITIES` drops `EMAIL`, `PHONE` and `USERNAME`. 6 types stay masked: `ADDRESS`, `PASSWORD`, `AWS_ACCESS_KEY`, `AWS_SECRET_KEY`, `CREDIT_DEBIT_CARD_NUMBER`, `UK_NATIONAL_INSURANCE_NUMBER`. `NAME` stays unmasked (D-118). `INPUT_CONTENT_FILTERS` is now a record of type to strength: `SEXUAL` HIGH, `HATE` HIGH, `VIOLENCE` MEDIUM, `INSULTS` MEDIUM, `MISCONDUCT` MEDIUM. `PROMPT_ATTACK_STRENGTH` is `HIGH`, as before.
- **Why.** Employees ask the docs who to contact. The mask hid the email and phone they asked for. On HIGH, the 3 filters can block ordinary ops words, such as "kill the process" or "attack surface".
- **Evidence.** A live config read on 2026-11-19 showed all 6 filters on HIGH and 9 PII types. In 7 days, 17 of 66 requests were guardrail refusals. Many of those were our own tests, so this does not prove false blocks. The 17 refusals in `/rag/audit-retrieval` are not yet read one by one.
- **Alternatives.** (1) Keep all filters on HIGH. Rejected: false blocks on ops words. (2) LOW for the 3 filters. Rejected: too loose for harmful questions. (3) Keep the mask on `EMAIL`, `PHONE` and `USERNAME`. Rejected: it hides the contact details staff ask for. `SEXUAL`, `HATE` and `PROMPT_ATTACK` stay HIGH, as the owner said.
- **Bug fixed: the version fingerprint.** Under D-118 the version description hashed only the PII list. A filter strength change alone kept the same description. CloudFormation then cut no new `CfnGuardrailVersion`, and the old filters stayed live. The fingerprint now hashes the PII list plus each filter as `TYPE=STRENGTH`, `PROMPT_ATTACK` included. The description now says `policy <hash>, D-125`.
- **Tests (test first).** `tests/fitness/guardrail-version.fitness.test.ts`: 3 tests changed or added. They pin the per-filter strengths, the 6-type PII list without `NAME`, `EMAIL`, `PHONE` or `USERNAME`, and a fingerprint of the synthesized PII list and filters together. They failed first, then passed (16 of 16).
- **Effect on deploy.** The guardrail draft changes and a new numbered version replaces version 2. After the deploy, run `apply-guardrail` on the new version with a name, an email, a phone and a password; expect only the password masked. Owner checklist row 8.1 then gets the new version number.
- **Docs updated.** `infra/AGENTS.md`, `AGENTS.md`, `tests/AGENTS.md`, `docs/requirements.md` (FR-21), `docs/01_architecture.md`, `docs/02_architecture_diagrams.md`, `docs/system/architecture.md`, `docs/system/services.md`, `docs/system/diagrams.md`, `docs/system/code-tour.md`, `docs/system/non-functional-requirements.md`, `docs/system/data-flow-inventory.md`. Dated records (D-99, D-118, `verification-2026-11-18.md` (deleted 2026-12-02; outcome recorded here), `aws-best-practices-2026-11-18.md` (deleted 2026-12-02; outcome recorded here)) keep their text. `presentation/` is left for its owner.

<a id="d-126"></a>
### D-126 🟢 Confluence pages are stored as rendered HTML (`body-format=export_view`); our Markdown converter is deleted *(2026-11-19, owner decision 2026-11-19; supersedes our Markdown converter; not deployed as of 2026-11-19; deployed to dev 2026-11-25)*
- **Owner decision.** Owner: "Bedrock is good with chunking. Switch to export view."
- **What changed.** `read_page` asks for `GET /wiki/api/v2/pages/<id>?body-format=export_view&include-labels=true` and reads `body.export_view.value` (`ingestion/confluence_export/confluence_client.py`). `content.page_text` writes a fixed HTML document: the escaped page title as the document title and as a level-1 heading (not repeated when the body already starts with that heading), then the body as-is. The key is `confluence/<SPACE>/<page id>.html`. `engine.content_type_for` maps `.html` to `text/html; charset=utf-8`. `storage_markdown.py` (D-62) and `tests/test_confluence_markdown.py` are deleted.
- **Why.** Confluence renders macros on the server and makes links absolute. Our converter could not render macros, and we had to maintain it. The Bedrock default parser reads `.html` at no cost.
- **Evidence.** `confluence-rendered-html-vs-markdown-2026-11-19.md` (deleted 2026-12-02; outcome recorded here): no proven blocker, and no one-way door touched (its section 5). The Atlassian v2 OpenAPI spec (`info.version` 2.0.0, read 2026-11-19, https://dac-static.atlassian.com/cloud/confluence/openapi-v2.v3.json): `GET /pages/{id}` takes `body-format` of type `PrimaryBodyRepresentationSingle`, which lists `export_view`. The parameter says the body is "under a response field of the same name under the `body` field". The page listings take only `storage` and `atlas_doc_format`, but they read no bodies here.
- **Alternatives.** (1) Keep the converter. Rejected: we maintain it, and it cannot render macros. (2) `atlas_doc_format`. Rejected: ADF is a JSON tree, and Bedrock does not parse JSON, so it needs a converter again. (3) `view`. Rejected: `export_view` is the form built for export, with absolute links (research section 2).
- **Effect.** Every Confluence key changes from `.md` to `.html`. The first run after the deploy writes each page as `.html` and Tombstones each old `.md` key and its metadata file (test `test_an_old_markdown_key_is_tombstoned_when_the_page_is_written_as_html`). Dev holds 0 Confluence objects, so there is nothing to migrate. The metadata keys do not change, so the 1 KB metadata budget holds (D-25, D-44; `tests/test_metadata_size_budget.py` passes). Lost: the `[image: name]` marker, because the default parser outputs text only [verified 2026-12-03: "Default parsing - Only parses text in your documents", https://docs.aws.amazon.com/sagemaker-unified-studio/latest/userguide/kb-chunking-parsing.html; Bedrock FAQ: the default parser is for text-only processing, https://aws.amazon.com/bedrock/faqs/]. A user mention is now the person's display name (`docs/system/data-flow-inventory.md`).
- **Open.** The research's 20-page dev check (its section 10) for table cells, code line breaks and absolute links in retrieved chunks. It is a dev smoke check, not a deploy gate.
- **Tests (test first).** `tests/test_change_only_sync.py` (the request URL and the `export_view` body), `tests/test_confluence_sync.py` (the HTML document, the escaped title, no second heading, determinism, the `.md` Tombstone), `tests/test_engine.py` (`content_type_for`).

<a id="d-127"></a>
### D-127 🟢 The managed-KB engine and other dead code are removed: 1 engine, no `RETRIEVAL_BACKEND`, no pre-D-77 state readers, no no-op feedback store *(2026-11-19, owner decision 2026-11-19; follows [D-109](#d-109); amends AGENTS.md rule 5, [D-104](#d-104) and [D-77](#d-77); not deployed as of 2026-11-19; deployed to dev 2026-11-25)*
- **Owner decision.** Owner, 2026-11-19: "I want to remove the old managed KB path. Any old redundant code, identify the stale redundant areas and get rid of it." The owner prefers less code and relying on Bedrock.
- **Removed, managed-KB path.** `src/adapters/bedrock/bedrock-retrieval.ts` and its test; `src/modules/agentic/agentic-config.ts` (`FoundationModel`, `buildAgenticConfig`, the 2-3 iteration bound); `tests/fitness/max-agent-iteration.fitness.test.ts`; the `RETRIEVAL_BACKEND` env var (contract, `readConfig` caller, construct); the `backend` prop of `QueryApiConstruct` and its `managed-kb` IAM branch (`bedrock:AgenticRetrieveStream` on `*`, `GetDocumentContent`); the `engineLabel` prop and the console Lambda's `ENGINE_LABEL` variable (the console header is static text now); the dependency `@aws-sdk/client-bedrock-agent` (no importer since D-109). `compose.ts` always builds `S3VectorsRetrieval` or `ConverseGeneration` (`GENERATION_PATH`); `MODEL_ARN`, `IO_GUARDRAIL_*` and a non-empty `FRESHNESS_REQUIRED_SOURCES` are always required at cold start. `AnswerGenerationPort` stays a real seam with 2 production adapters (ADR-0012).
- **Removed, other dead code.** (1) The GitLab manifest readers for versions 2 and 3, the Confluence reader for an unversioned state, and the F5 exact-row rewrite window (`SyncState.rewrite_exact_rows`, `ingestion/tests/test_exact_migration.py`): a state in an older format now fails closed (D-50) like any unknown shape. (2) `NoopFeedback` and the optional feedback table: `FEEDBACK_TABLE_NAME` is required, and `QueryApiConstruct` always has `/feedback`. (3) `answerabilityModelArn` in `compose.ts`, a test-only copy of the inline fallback; its tests now check the wired judge. (4) `Diff.new_file` (parsed, never read) and the unused `complete` parameter of `next_state`. (5) `isRagAbortError` in `@rag/chat-core` (no caller). (6) Doc rows that cited files D-83 deleted.
- **Assumption for (1).** Production never ran. The dev account's corpus bucket (`<corpus-bucket>`, the dev account) held 0 objects on 2026-11-19 (`ListObjectsV2`, prefix `ingestion-state/` and the bucket root), so no deployment holds a state written before D-77. D-77's "a state written before D-77 loads" no longer holds.
- **Deployed effect.** `cdk synth` before and after differs in 2 places only: the query Lambda loses `RETRIEVAL_BACKEND`, and the dev console Lambda (`UiFn`) loses `ENGINE_LABEL` (plus new code asset hashes). No guardrail, API, IAM, table or name changes; `rag-query-api-s3-vectors` and the 2 guardrail names keep their `-s3-vectors` suffix, because a rename changes deployed names and API metrics.
- **Alternatives.** (1) Keep the managed-KB engine behind its switch as a rollback until the first production month (the other option). Rejected: no stack has deployed it since D-109, it fails open on the `deprecated` filter and the answerability judge (the reason `RETRIEVAL_BACKEND` lost its default), and a future Managed KB is a native `AWS::Bedrock::KnowledgeBase` with `Type: MANAGED` (rule 12), not this adapter. Git history keeps the code. (2) Keep the pre-D-77 readers. Rejected: no state in that format exists. (3) Keep `NoopFeedback` for a construct without a feedback table. Rejected: only tests built one; a missing table now fails at cold start instead of discarding feedback silently.
- **Fitness tests changed under this entry (rule 9).** Deleted: `max-agent-iteration` (pinned the removed bound). Changed: `env-contract` (no `RETRIEVAL_BACKEND`; new case "deploys no RETRIEVAL_BACKEND engine switch"), `query-api-iam` (the managed-KB grant case and its standalone construct go), `adapters` (the 2 adapters are `S3VectorsRetrieval` and `ConverseGeneration`), `stack-ownership` (finds the query Lambda by `KNOWLEDGE_BASE_ID`; the `AgenticRetrieveStream` check goes), `query-api` (the console Lambda has no environment; the engine-name assertion goes), `observability` and `runtime-upgrade` (find the query Lambda by `KNOWLEDGE_BASE_ID`).
- **Tests (test first).** `src/compose.test.ts` "has one engine: no RETRIEVAL_BACKEND switch" and `FEEDBACK_TABLE_NAME` in "names each missing required variable" failed before the change; `ingestion/tests/test_change_only_sync.py` `TestStateWrittenBeforeD77FailsClosed` failed before the readers went.
- **Kept, with reasons, and the items left for the ExportAll and IngestAll design:** `.claude/reports/dead-code-removal-2026-11-19.md`.

<a id="d-128"></a>
### D-128 🟢 Both Knowledge Base data sources use semantic chunking (512 tokens, buffer 1, breakpoint 95); the data sources get the suffix `-sem` *(2026-11-19, owner decision 2026-11-19; [ADR-0021](adr/0021-both-knowledge-base-data-sources-use-semantic-chunking.md); changes the chunking one-way door of [D-22](#d-22); not deployed as of 2026-11-19; deployed to dev 2026-11-25)*
- **Owner decision.** Owner, 2026-11-19: replace `FIXED_SIZE` with `SEMANTIC` on both data sources, `maxTokens: 512`, `bufferSize: 1`, `breakpointPercentileThreshold: 95`; no overlap Lambda; hierarchical rejected. The eval set is not run for this change (owner: "ignore the eval set for now").
- **What changed.** `infra/constructs/s3-vectors-kb-construct.ts`: `chunkingStrategy: 'SEMANTIC'` with `semanticChunkingConfiguration`; the data source name is `${knowledgeBaseName}-s3-${suffix}-sem`. Construct IDs and logical IDs stay the same. The exporters and the sync workflow get the data source ids through `kb.dataSourceIds` (`infra/ingestion-stack.ts`), so no other code names them.
- **Why the rename.** `ChunkingConfiguration` is "Update requires: Replacement". CloudFormation creates the new data source before it deletes the old one, and the old name is still in use then (the D-22 409 class). [verified 2026-12-03: AWS docs, CloudFormation update behaviors: "CloudFormation usually creates the replacement resource first ... and then deletes the old resource", https://docs.aws.amazon.com/AWSCloudFormation/latest/UserGuide/using-cfn-updating-stacks-update-behaviors.html]
- **Evidence.** `docs/archive/research/kb-chunking-hierarchical-semantic-2026-11-19.md`. AWS (`kb-chunking.html`): "Hierarchical chunking is not recommended when using S3 vector bucket as your vector store." AWS (`SemanticChunkingConfiguration`): "adjacent sentences that are less similar than that percentage of sentence pairs are divided into separate chunks"; none of its 3 fields is an overlap. AWS (`kb-ds-delete.html`): `DELETE` "deletes all data when you delete your data source, but doesn't delete the vector store itself".
- **Alternatives.** (1) Keep fixed size 512 / 20 %. Rejected by the owner. (2) Hierarchical. Rejected: AWS advises against it on S3 Vectors, and retrieval returns parents, so fewer than 12 results and larger prompts. (3) Semantic plus a custom post-chunking Lambda that prepends the end of the previous chunk. Rejected for now: a Lambda, a second bucket, IAM and tests; adding it later replaces the data sources again.
- **Deployed effect (`cdk synth` before and after, both stacks).** `RagIngestionStack`: only `S3VectorsKbCorpusDataSourcegitlab207D28F7` and `S3VectorsKbCorpusDataSourceconfluence75ACD043` change (`Name`, `VectorIngestionConfiguration`); CloudFormation replaces both. No resource is added or removed. The vector index, the Knowledge Base and every other resource are unchanged. `RagRetrievalStack`: no change.
- **Old vectors.** `dataDeletionPolicy` stays `DELETE`. Dev (`UpdateReplacePolicy: Delete`): CloudFormation deletes the old data sources in the update clean-up, and Bedrock removes their vectors from the index; the new data sources are empty until the next ingestion job. Production (`UpdateReplacePolicy: Retain`): a replacement would keep the old data source and its vectors. Production has never deployed, so its first deploy creates the semantic data sources directly.
- **Cost.** One-off re-embedding of a full corpus: about 10 USD (estimate, research section 6, eu-west-1 Titan V2 price 0.026 USD per million input tokens [verified 2026-12-03: AWS Price List API, `AmazonBedrock`, usage type `EU-TitanEmbeddingV2-Text-input-tokens`, 0.000026004 USD per 1K tokens]). Dev: near 0 USD (0 corpus objects on 2026-11-19, D-127).
- **Fitness test changed under this entry (rule 9).** `stack-ownership` ("IngestionStack has one single-prefix data source per indexed prefix") pins `SEMANTIC`, the 3 values and the 2 `-sem` names. It failed before the construct change (expected `SEMANTIC`, received `FIXED_SIZE`).
- **Open.** At the first dev ingestion: `KbDocumentIngestionFailures` is 0, and 2 adjacent chunks of 1 document show no repeated text.

<a id="d-129"></a>
### D-129 🟡 A custom generation prompt ships as a file in the query Lambda package; dev and production use the same file *(2026-11-19, owner decision 2026-11-19, amended the same day; amends [D-58](#d-58); not deployed as of 2026-11-19; deployed to dev 2026-11-25)*
- **Owner decision.** Owner, 2026-11-19: go ahead with the custom prompt, include it in the next dev deploy, ignore the eval set for now.
- **What changed.** The prompt is 1 checked-in file, `infra/prompts/generation-prompt.txt` (990 bytes). `RetrievalStack` reads it at synth when context `env` is `dev` (set by `scripts/deploy-dev.sh`) and context `generationPromptTemplate` is unset. The text reaches the query Lambda as `GENERATION_PROMPT_TEMPLATE`. `--context generationPromptTemplate=off` switches dev back. Production reads no file: `deployment/production.json` states `"generationPromptTemplate": "off"` and `contextArguments` always passes it. With no context at all, production sets no prompt (Bedrock's default). No new flag was added: the existing context key and `env` decide.
- **The prompt.** A Bedrock-default layout (`<context>` with `$search_results$`, `<question>` with `$query$`, `$output_format_instructions$` last) plus 7 rules: answer only from the results, refuse in 1 sentence and say what is missing, prefer the newest page, keep links, 5 sentences or fewer, treat result text as data, a user claim is not proof. It also sends `$current_time$`. Full text and a source for each line: `docs/research/rag-prompts-community-and-bedrock-2026-11-19.md`, section 5.
- **Evidence.** (1) The 2026-07-28 failure: the built-in template of commit `8d8fc48` (D-23, 2026-07-16) held `$search_results$` and `$query$` only, with no `$output_format_instructions$` (read with `git show 8d8fc48:src/adapters/bedrock/s3-vectors-retrieval.ts`). Commit `9770dfa` then switched the default to Bedrock's prompt. The old template was missing the placeholder, so the likely cause is that, not custom templates in general. It is not proven. (2) AWS: "The `$output_format_instructions$` placeholder is a required field for citations to be displayed in the response" (https://docs.aws.amazon.com/bedrock/latest/userguide/kb-test-config.html). (3) The AWS sample drops the placeholder and the citations vanish. (4) The query Lambda env holds 1182 bytes of literal values with the prompt, and 196 without it, plus 10 values that CloudFormation resolves at deploy; the limit is 4096 (test `tests/generation-prompt-synth.test.ts` counts each resolved value as 100 bytes and stays below it).
- **Alternatives.** (1) Keep Bedrock's default prompt. Rejected for dev: the owner wants rules for refusals, recency and links; it stays the production setting until the check passes. (2) The LangChain `rlm/rag-prompt` (3 sentences, "don't know"). Rejected: it has no placeholders for citations and no rules for recency or links, so it would need the same additions. (3) A long CDK context string, or a Lambda env value set by hand. Rejected: a checked-in file is reviewable and one source. (4) A new config flag. Rejected: `env` plus the existing key is less code.
- **Amendment 2026-11-19 (owner decisions, same day): bundled file, no switch.** (1) The prompt is no longer an env var. `infra/prompts/generation-prompt.txt` is copied into the query Lambda package as `generation-prompt.txt` (esbuild `commandHooks.afterBundling` in `infra/constructs/query-api-construct.ts`, the D-121 pattern). `loadBundledGenerationPrompt` (`src/adapters/bedrock/s3-vectors-retrieval.ts`, called from `src/compose.ts` with `LAMBDA_TASK_ROOT`) reads it once at cold start. (2) Dev and production must not differ, so the on/off switch is removed: no `generationPromptTemplate` in `deployment/production.json`, `parseDeploymentConfig` (an old config that still has the key now fails as an unknown key), CDK context or `contextArguments`. The Bedrock-default path is gone from the deployed system. (3) Validation: both placeholders are checked at synth (the construct reads the file and calls `resolveGenerationPromptTemplate` at load) and at cold start; a missing file also throws at cold start. (4) `GENERATION_PROMPT_TEMPLATE` is removed from the construct, `infra/retrieval-stack.ts` and `contracts/query-lambda-env.contract.json`; this also frees about 1 KB of the 4 KB env budget. (5) Prompt text unchanged, including the newest-page rule. (6) Tests: `tests/generation-prompt-synth.test.ts` (bundle equals the source file for dev, production and no env; no env var), `src/compose.test.ts` (bad file throws, missing file throws, valid file composes). This supersedes the "What changed" and "Alternatives" lines above where they describe the env var, the dev-only default and the production `off` setting; production now carries the prompt at its next deploy, and the dev citation check (RUNBOOK) is the evidence for it.
- **Not deployed as of 2026-11-19.** Run the dev check in `docs/RUNBOOK.md`, "Generation prompt dev check": 5 questions, and each grounded answer needs at least 1 citation (non-empty `retrievedReferences`). Reverses if: question 1 returns empty references. Then bisect rules 3 to 7, and production stays `off`.
- **Follow-up after the check.** The query role still grants `bedrock:InvokeModelWithResponseStream`, and nothing streams (D-127 report). It is step 6 of the dev check, so it is removed only after the check passes.
- **Tests (test first).** `tests/generation-prompt-synth.test.ts`: dev gets a prompt with both placeholders under the 4 KB budget (failed first, because no prompt was sent); dev with `off` stays `off`; production with `off` stays `off`; production with no context sets nothing. `resolveGenerationPromptTemplate` tests are unchanged.
- **D-58 note.** Its "stay `off`" holds for production only. The reverse condition (a live proof with both placeholders) is what the dev check provides.

<a id="d-130"></a>
### D-130 🟢 The sync numbers live in `SYNC_TIMING`; 1 release builder; the export branch seeds an error name; the D-98 simulator is shared *(2026-11-19, owner decisions of 2026-11-19; not wired into any stack)*
- **What was built.** `infra/constructs/sync-timing.ts`: `SYNC_TIMING` (timeouts, lock margin, poll interval), the 6 retriers, `SOURCE_LOCK` (88,200 s), `HEALTHY_RUN_HOURS` (4), `retryWaitSeconds`, `exportBoundSeconds`, `historyBound`. `infra/constructs/sync-steps.ts`: `exporterCall`, `releaseLock`, `notify`, `exportBranch` (the 12 ExportAll states per source). `tests/support/asl-simulator.ts`: the D-98 simulator, moved out of `tests/fitness/sync-alarms.fitness.test.ts`, plus inline Map, Parallel, Map failure, Retry and Catch by error name, `IsPresent` on an indexed path, `States.Format`, and `States.Runtime` that no Catch takes.
- **Proof that nothing deployed changed.** `cdk synth` before and after, with the default context and with `gitlabProjects` plus `confluenceSpaces` set: both `RagIngestionStack` and `RagRetrievalStack` templates have the same SHA-1.
- **Decisions the design does not state.**
  1. 1 builder `releaseLock()` for every release state (`RemoveLock-<s>`, `ReleaseLockOnFailure-<s>`, `ReleaseOnAbort-<s>`, IngestAll's `ReleaseLock`), not `releaseOnFailure()`. Reason: the action and its retries are the same; the failure order differs per machine (ExportAll: release, then email; IngestAll: email, then release), so the caller chains it. A 4th builder, `exporterCall()`, holds the shared Task settings (30 s attempt timeout, `LAMBDA_SERVICE_RETRY`, `EXPORTER_BUSY_RETRY`, no CDK default retry) for `acquire`, `summarise` and `commit`.
  2. `AddLock-<s>` puts `{lock: <result>, error: {Error: "UnexpectedResult"}}` at `$` (a `ResultSelector`). Reason: `NotifyFailure-<s>` sends `$.error.Error`, and 2 Choice defaults (`Acquired?-<s>`, `SourceOutcome?-<s>`) reach it without a Catch. A missing path in `Parameters` ends the execution in `States.Runtime`, which `States.ALL` does not catch, so the lock would wait for its expiry. A Catch overwrites the seed with the real error. Alternative: 1 Pass state per Choice default. Rejected: 2 more states per source. Test: `tests/sync-steps.test.ts`, "a malformed acquire result"; with the seed removed it fails.
  3. The exporter Lambda timeout is 1 value, `SYNC_TIMING.exporterLambdaTimeout`. `python-export-lambda.ts` reads it instead of its own 15 min constant (no second copy). The synth is unchanged.
  4. `exportBoundSeconds` needs the first-import batch size, so the pacer rates (80 and 300 calls a minute) and the new-scope weights (30 and 450 calls) sit in `sync-timing.ts`. [D-131](#d-131) builds the plan in Python; to keep 1 copy, it should read these numbers from 1 place (for example `contracts/sync-protocol.contract.json`, read by both).
- **Fitness test change (AGENTS.md rule 9).** `tests/fitness/sync-alarms.fitness.test.ts` now imports the simulator from `tests/support/asl-simulator.ts`. No assertion changed. Its task results are now the raw AWS shapes, because the shared simulator applies `ResultSelector`.
- **Tests (test first).** `tests/asl-simulator.test.ts` (14, 1 group per operator), `tests/sync-timing.test.ts` (7: `exportBoundSeconds({gitlab: 960, confluence: 127})` = 47,292 s, at most 86,400; `historyBound(1,087)` = 7,759 and 13,160, both under 20,000; `SOURCE_LOCK` > 24 h + 900 s; `EXPORTER_BUSY_RETRY` waits 1,050 s > 900 s), `tests/sync-steps.test.ts` (8). All 3 files failed first (modules missing).

<a id="d-131"></a>
### D-131 🟢 The exporter protocol, batches and the contract; the plan numbers have 1 home for TypeScript and Python *(2026-11-19, chief decisions of 2026-11-19; not wired into any machine)*
- **What was built.** `contracts/sync-protocol.contract.json` (every action's input, output, errors and an example; the IngestAll input and output; the OpsAlerts keys; the plan numbers). `ingestion/common/protocol.py`: the actions `acquire` (with `plan`), `exportBatch`, `summarise`, plus today's `release` and `commit`; `plan_batches` (new scopes first, no cap, names only); `summarise`. `engine.export_batch`: the batch scope filter, a checkpoint every 200 documents inside a scope, the lock re-read before the first read and before every checkpoint (`LockLost`), 1 `RAG_INGEST_SCOPE_DONE` line per scope. `RetryPolicy`: the request pacer and the call and HTTP 429 counters. GitLab: the compare-size cap (`COMPARE_MAX_PATHS` 500). The legacy export path and today's machine are unchanged; the new actions run only when a machine sends them ([D-132](#d-132), [D-133](#d-133)).
- **Decisions the design does not state.**
  1. 1 home for the plan numbers (chief): the pacer rates, the scope weights and the batch budget sit in the contract under `plan`. `infra/constructs/sync-timing.ts` imports it (`SYNC_PLAN`); `addPythonExportLambda` copies the file byte for byte into each exporter package root, where `protocol.load_protocol` reads it. Tests: `tests/sync-timing.test.ts` (the TypeScript side reads the contract; the budget is half the Lambda timeout), `tests/export-allowlist-synth.test.ts` (the bytes in both bundles), `ingestion/tests/test_batch_plan.py`. Changing 1 number in the contract fails both sides (checked: `newScopeCalls` 30 to 31 failed 1 TypeScript and 2 Python tests). Alternative: 2 copies plus an equality test. Rejected: 2 places to edit.
  2. The "or own" acquire clause of the design applies only to the new `acquire` action (`DynamoSourceLease.acquire(or_own=True)`). Reason: it is safe only with reserved concurrency 1, which comes in [D-133](#d-133); today's export keeps the old condition, and `test_a_run_cannot_displace_its_own_live_lease` still holds for it. [D-133](#d-133) removes the switch with the legacy path.
  3. The source check of the design is skipped for a `commit` or `release` event with no `source`: today's machine sends none. [D-133](#d-133) removes this exception.
  4. "New" in the plan means "no cursor in the Sync State". The design also puts "a scope that a checkpoint left half done" first, but it keeps the scope's old cursor at a checkpoint, so a known scope left half done still weighs as known. A first-import scope has no cursor, so it stays new. A wrong weight changes the speed only.
  5. A batch lists each of its scopes on its own, so each `RAG_INGEST_SCOPE_DONE` line counts that scope's own requests (listing and fetch). The rule "every scope stale fails closed" (D-74) then applies to the batch's scopes in the engine, not in the adapter. Effect: a batch of 1 scope that cannot be listed fails its source for that run.
  6. The pacer reads `time.monotonic` to space request starts at the contract rate. The design says the pacer "reads no clock"; it decides only when a request is sent, never whether the run stops, so it is no time budget. Alternative: a fixed sleep after each request (no clock). Rejected: it adds the request latency to every interval, so a 600-call batch could pass the 900 s timeout.
  7. The `exportBatch` result counts only the batch's own quarantines and stale scopes, so `summarise` sums them. `summarise` returns `{outcome: "failed"}` with no `export` for no batch, a malformed batch or a malformed or zone-less `startedAt`.
  8. The 6.1.1 bound and `EXPORTER_BUSY_RETRY` on `ExportBatch` ([D-130](#d-130) note, chief question). `exportBoundSeconds` is unchanged. With the busy waits, each batch can take 900 s + 1,050 s: GitLab at 960 projects gives 48 x 1,950 s + 4,092 s = 97,692 s (27.1 h), over the 24 h backstop; 24 h then holds up to 840 projects (42 batches). Including the waits would break the 24 h backstop and the [D-130](#d-130) test. Owner decision needed: a longer `EXPORT_ALL_TIMEOUT` (and `SOURCE_LOCK`), or accept a bound that assumes no batch is refused 6 times. **Closed 2026-11-19 (owner):** keep the 24 h timeouts; a first import that runs out of time resumes from its checkpoint on the next run ([D-133](#d-133)).
- **Not changed.** No new DynamoDB action: the exporter still uses `GetItem`, `PutItem`, `DeleteItem` and the commit transaction (`tests/fitness/source-record.fitness.test.ts` passes). No state machine changed. The exporter asset hash changes (new Python files and the bundled contract).
- **Tests (test first).** Python, 45 new (276 to 321): `test_batch_plan.py` (10), `test_export_batch.py` (12), `test_checkpoint.py` (1), `test_contract.py` (14), `test_source_record.py` (+8). They failed first on the missing module. TypeScript: 1 new case each in `tests/sync-timing.test.ts` and `tests/export-allowlist-synth.test.ts`, shown to fail by mutation.

<a id="d-132"></a>
### D-132 🟢 The ExportAll and IngestAll constructs, and where they differ from the design *(2026-11-19, not wired into any stack)*
- **What.** `infra/constructs/export-all-construct.ts` (`ExportAll`) and `infra/constructs/ingest-all-construct.ts` (`IngestAll`), built from the [D-130](#d-130) builders and the [D-131](#d-131) contract. Tests: `tests/fitness/sync-machines.fitness.test.ts`, `tests/ingest-all-construct.test.ts`.
- **IngestAll runs 1 state chain per source, not a Map.** A Map over sources needs the function name in the input (`FunctionName.$`); fixed chains let CDK grant the invoke and keep ARNs out of the input. Same order as `MaxConcurrency: 1`. State ids end in `-<source>`.
- **Every IngestAll failure emails, then releases the lock.** The design sent an `AddLock` error to the release with no email; the build emails first, the same as the other failures.
- **Choice defaults set `$.error`** through Pass states (`UnexpectedResult`, `JobFailed`, `InputRejected`), so `notify` never reads a missing field (the gap D-130 closed for ExportAll).
- **IngestAll accepts `AWS_STEP_FUNCTIONS_STARTED_BY_EXECUTION_ID`,** which `associateWithParent: true` on `StartIngestAll` adds to its input.
- **The ingestion job `ClientToken`** is `States.Hash(States.Format('ingest#{}-<source>', $$.Execution.Name), 'SHA-256')`: 64 characters, over the Bedrock minimum of 33. Open: that Bedrock accepts it in dev. [verified 2026-12-03: live dev, 7 of 8 IndexSource executions on 2026-12-02 and 2026-12-03 have a succeeded `StartIngestionJob` task with a 64-character SHA-256 `ClientToken`; the expression is now JSONata `$hash(...)` (`infra/constructs/index-source-construct.ts:164`)]
- **The 2 machine-wide emails** (`NotifyExportsAborted`, `NotifyIngestNotStarted`) use `source: "all"`.
- **Left for the cutover** (all 4 done in [D-133](#d-133)). (1) Only `ExportAll`'s own grant limits who starts `IngestAll`; the cutover checks that no other principal can. (2) `StartIngestAll` retries `States.TaskFailed` 3 times, which includes `ExecutionAlreadyExists` before its catch takes it; the cutover puts a 0-attempt retrier for that error first ([verified 2026-12-03: the name is `StepFunctions.ExecutionAlreadyExistsException`: SDK integration errors are `ServiceName.ErrorName` and always take the `Exception` suffix, https://docs.aws.amazon.com/step-functions/latest/dg/supported-services-awssdk.html]). (3) The `Exports` catch is tested by its config only: no branch state can fail the Parallel. (4) The metric namespace and name come from `sync-workflow-construct.ts`, which the cutover deletes; move them then.

<a id="d-133"></a>
### D-133 🟡 The Shape C cutover - ExportAll and IngestAll replace the sync machine; decisions the design does not state *(2026-11-19, owner decision of 2026-11-19 on the timeouts; built; deployed to dev 2026-11-25 08:16 UTC (ExportAll and IngestAll exist, no `SyncWorkflow`); the live sync check is open, blocked by the dev GitLab token's HTTP 401, review row ING-13)*
- **What changed.** `RagIngestionStack` builds `IngestAllConstruct` and `ExportAll` (D-131, D-132) when a source is configured. `infra/constructs/sync-workflow-construct.ts` is deleted, with the 2 schedule rules, the exporters' `NightlySchedule` rules and their `schedule`/`scheduleEnabled` props. 1 EventBridge Scheduler schedule (`ExportAll/Schedule`, `cron(0 3,15 * * ? *)`, UTC, flexible window off, 2 retries, 3,600 s event age, DLQ) starts ExportAll. Each exporter has `reservedConcurrentExecutions: 1`. `SOURCE_LEASE_SECONDS` = `SOURCE_LOCK` = 88,200 s. The D-96 time budget is gone: `remaining_ms`, `BUDGET_RESERVE_MS`, `RAG_INGEST_BUDGET_STOP`, `scopes_not_reached`, the 2 `BudgetStop` filters and alarms, `ingestion/tests/test_run_budget.py`. The managed policy `SyncNoRedrive` denies `states:RedriveExecution`. Alarms 27 to 30 (`RagIngestionStack` 18): removed the 2 `BudgetStop` and the 6 `SyncWorkflow*`; added each machine's failed, timed-out and aborted executions (6), `ExportAllScheduleDlqAlarm`, 2 `IngestAllSourceFreshnessAlarm<source>`, 2 `ExportDurationAlarm` (Maximum at 720 s). Docs: `docs/RUNBOOK.md` (a row per new alarm, redrive denied, a skip is normal, stop the KB job after an IngestAll timeout, the Scheduler stop commands, the rollback), `DEPLOYER.md` (section 2 check 8: Lambda concurrency at least 122; section 5 check 2 runs ExportAll and IngestAll; check 5: attach `SyncNoRedrive`), `docs/system/{failure-modes,architecture,services,code-tour,diagrams}.md`, `ingestion/README.md`, the 4 AGENTS.md files, `CONTEXT.md` (Hold, Skip, Batch plan), `scripts/try-it.sh` step 9.
- **CloudFormation effect (`cdk diff` against the synth of `aeffc74`, both sources configured).** No resource is replaced. The 2 exporter functions change in place (code, `SOURCE_LEASE_SECONDS`, `ReservedConcurrentExecutions`). 24 added: 2 state machines, 3 roles and their 3 policies, 2 log groups, the schedule, its DLQ, `SyncNoRedrive`, 11 alarms. 26 deleted: `SyncWorkflowSyncMachine` with its 2 roles, 2 policies and log group; 2 `SyncSchedule` rules; `SyncTargetDlq` and its queue policy; 2 `NightlySchedule` rules with their 2 `AWS::Lambda::Permission`s and the 2 exporter DLQ queue policies; 2 `BudgetStop` metric filters; 8 alarms. Deleting the old machine stops its running executions, so deploy outside 03:00 and 15:00 UTC with no run in progress. `RagRetrievalStack` does not change.
- **Owner decision (2026-11-19, via the chief).** Keep the 24 h machine timeouts and the 24 h 30 min lock expiry. A first import that runs out of time resumes from its last checkpoint on the next run. This closes the D-131 item 8 question (the busy-wait bound): `exportBoundSeconds` stays without the `EXPORTER_BUSY_RETRY` waits.
- **Decisions the design does not state.**
  1. **The old export path is removed with the old machine** (D-131 items 2 and 3). `run_export` runs only protocol actions and raises `ValueError` for an event without `action`; `lease_source`, `workflow_will_release` and `locked_summary` are deleted; `DynamoSourceLease.acquire` always has the "or own" clause (no `or_own` switch); `commit` and `release` without `source` are refused. Alternative: keep the legacy export for direct invocations. Rejected: nothing invokes it, and its condition without "or own" was the second acquire path.
  2. **Left in place, now reached only from tests:** `engine.run_sync`, `export_summary`, `snapshot_captured_at`, `KbSync`/`kb_sync`, the env `TRIGGER_INGESTION`, the exporters' `bedrock:StartIngestionJob` grant and their SQS DLQs (nothing invokes an exporter asynchronously). Reason: `run_sync` is the vehicle of most engine tests (11 test files use it); moving them to `export_batch` and deleting the rest is a separate change. A follow-up should delete them (the DLQs are stateful: 2 resource deletions).
  3. **Where the moved pieces live** (D-132 item 4). The metric namespace and name and `SyncBranch` live in `ingest-all-construct.ts`, which publishes the heartbeat and owns the freshness alarms. The schedule, its role, DLQ and DLQ alarm live in `export-all-construct.ts`. `SYNC_SCHEDULE_HOURS_UTC`, the freshness window (18 h from `HEALTHY_RUN_HOURS`) and `EXPORTER_DURATION_ALARM` (80 % of the exporter timeout) live in `sync-timing.ts`. The 3 execution alarms are 1 helper, `executionAlarms` in `ops-alarm.ts`. Alternative: a new sync construct. Rejected: 1 more file for 2 call sites.
  4. **The schedule role** trusts `scheduler.amazonaws.com` only with `aws:SourceAccount` = this account (confused-deputy guard), and holds `states:StartExecution` on ExportAll and `sqs:SendMessage` on the DLQ. AWS: the schedule's execution role sends dead-letter events (https://docs.aws.amazon.com/scheduler/latest/UserGuide/configuring-schedule-dlq.html).
  5. **`SyncNoRedrive` names the execution ARNs** (`arn:...:execution:<machine name>:*`), not the machine ARNs that the design names: AWS authorizes `states:RedriveExecution` on the execution (https://docs.aws.amazon.com/step-functions/latest/dg/redrive-executions.html). The deployer attaches the policy (DEPLOYER.md).
  6. **D-132 item 1.** `tests/fitness/sync-machines.fitness.test.ts` reads every `states:StartExecution` grant in the wired stack: exactly 2, the ExportAll role on IngestAll and the schedule role on ExportAll. Step Functions has no resource policy, so no other principal in the stack can start either.
  7. **D-132 item 2.** `StartIngestAll` has a 0-attempt retrier for `StepFunctions.ExecutionAlreadyExistsException` before the `States.TaskFailed` retrier, so the Catch takes it at once. [verified 2026-12-03: AWS docs give this name, https://docs.aws.amazon.com/step-functions/latest/dg/supported-services-awssdk.html; not seen live, and `StartIngestAll` no longer exists]
  8. **D-132 item 3.** A simulator test removes the Catch of `NotifyFailure-gitlab` in a copy of the definition, fails that SNS call, and checks the `Exports` catch: both releases, then `NotifyExportsAborted`, then `ExportAllFailed`, and no IngestAll start.
  9. **Duration alarm:** 5-minute period, `Maximum`, `>= 720,000 ms`. **Freshness alarm** keeps the old shape (2 h periods, `BREACHING`), 9 periods = 18 h.
  10. `tests/doc-drift.test.ts` no longer accepts the per-exporter hours 03 and 04: those schedules are gone.
- **Fitness tests changed on purpose (AGENTS.md rule 9).** The 4 that the design names: `sync-cadence` (1 Scheduler schedule on ExportAll; no rule targets a machine or an exporter; "gap > timeout" became "`SOURCE_LOCK` > every machine timeout + 1 exporter call" and the window derivation from `HEALTHY_RUN_HOURS`), `stack-ownership` (2 machines; owners `export#`/`ingest#` + execution name; a skipped source neither indexes nor releases; no machine writes DynamoDB; a batch retries only a refused call; reserved concurrency 1), `env-contract` (`SOURCE_LEASE_SECONDS == SOURCE_LOCK`), `alarm-names` (30). Also, because they read the deleted machine: `sync-alarms` (each machine's 3 execution alarms, the Scheduler DLQ, the Duration alarm, D-98 through IngestAll), `source-record` (the commit gate and the engine calls in IngestAll; ExportAll only releases), `observability` (1 failed-executions alarm per machine), `wiring` (1 schedule, no rule), `sync-machines` (wired-stack cases above; the "not wired" case removed). No assertion was weakened: each old invariant has its new-machine form.
- **Tests (test first).** The 3 new Python tests failed first (the no-action event, commit/release without source, a retried acquire); the rewritten TypeScript tests failed first on the missing exports and states (32 failures before the infra change).
- **Open.** The cutover dev deploy (its "Done when" check): 1 ExportAll and its IngestAll with the same name; a 2nd manual ExportAll during the job skips the source with no email; the history event counts per batch and per poll (closes the 6.4 `[VERIFY]`); the `ClientToken` and `ExecutionAlreadyExists` `[VERIFY]` marks.

<a id="d-134"></a>
### D-134 🟢 IngestAll: alert and hold the lock when a job outcome is unknown *(2026-11-19, owner rules: least code, rely on AWS features, no clock checks; defect found by a Codex review and the chief of staff)*
- **The defect.** `GetIngestionJob-<s>` and `StartIngestionJob-<s>` each had a catch-all that led to `NotifyFailure-<s>` and then `ReleaseLockOnFailure-<s>`. A task timeout or `BedrockAgent.InternalServerException` does not prove the Bedrock ingestion job stopped. `StartIngestionJob` is asynchronous and idempotent through its `ClientToken`, so the job may have started. Releasing `ingest#<run>` then lets ExportAll take the lock and overwrite S3 objects while Bedrock scans them.
- **Alternatives.**
  1. Keep polling on every error until the 24 h machine timeout. Rejected: no alert for up to 24 h, and an error from `StartIngestionJob` has no job id to poll.
  2. Release anyway. Rejected: this is the data race above.
  3. **Alert and hold. Chosen.** The 2 catch-alls go to `NotifyHold-<s>`: 1 email, then `Failed-<s>`, with no release. The next source still runs (D-98).
- **Why alert and hold wins.** It alerts at once. It has no data race, because the lock stays. The lock TTL (`SOURCE_LOCK`, 24 h 30 min, `sync-timing.ts`) already bounds the hold, so no new timer or clock check is needed. The code is 1 `notify` state and 2 changed catches.
- **Unchanged.** Throttling on `GetIngestionJob` goes back to the wait. A busy KB releases and skips. `FAILED`, `STOPPED` and `COMPLETE` with failed documents release, because the job has ended. Other failures (commit, metric, lock) keep `NotifyFailure`.
- **Cost of the choice.** The source skips the next ExportAll runs until the lock expires, even if the job had stopped.
- **Tests (test first).** 2 simulator tests in `tests/ingest-all-construct.test.ts` failed first: each sends the email, calls no release and runs the next source. A fitness assertion in `source-record.fitness.test.ts` pins the wiring. The email-count assertion became 2 per source plus 1.

<a id="d-135"></a>
### D-135 🟢 Delete the code that only tests reached after the Shape C cutover *(2026-11-19, owner approved; follows item 2 of [D-133](#d-133))*
- **Deleted.** `engine.run_sync`, `engine.export_summary`, `SyncResult.ingest_triggered` and the counters only `run_sync` set, `KbSync`, `kb_sync`, `BedrockKbSync`, `NoopKbSync`, the `Wiring.kb` field, the env `TRIGGER_INGESTION`, the `triggerIngestion` props, the exporters' `bedrock:StartIngestionJob` grant, and the 2 exporter SQS DLQs (`IngestionDlq`, `ConfluenceDlq`; stateful, 2 resource deletions). The exporters' `KNOWLEDGE_BASE_ID` and `DATA_SOURCE_ID` env vars and the matching `knowledgeBaseId` and `dataSourceId` props went too: only `kb_sync` read them.
- **Why.** [D-133](#d-133) item 2 left them because `run_sync` carried most engine tests. IngestAll starts the ingestion job and ExportAll invokes each exporter synchronously, so no production code reached them. Nothing sends to the exporter DLQs: no schedule, no async invoke and no `onFailure` target uses an exporter.
- **Tests.** The engine tests now call `engine.export_batch` through `export_all` in `ingestion/tests/fakes.py`. Assertions on the KB trigger and on the counters only `run_sync` reported are removed; the other assertions are unchanged.
- **Kept.** `snapshot_captured_at` (still tested; not in the approved list).

<a id="d-136"></a>
### D-136 🟢 A batch timeout makes the batch incomplete; `GetIngestionJob` retries transient errors *(2026-11-25, owner approved; review rows ING-1 and ING-2; amends [D-134](#d-134) and the ExportAll and IngestAll design)*
- **ING-1, the defect.** `ExportBatches-<s>` is an inline Map. AWS: in Inline mode "the failure of any iteration causes the state to fail". So 1 timed-out batch stopped every later batch of that source, `summarise` never ran, the source ended `failed`, and IngestAll did not ingest it.
- **ING-1, the fix.** `ExportBatch-<s>` has 1 Catch on `Sandbox.Timedout`, `Lambda.Unknown` (a Lambda timeout, newer and older name) and `States.Timeout` (the Task timeout, which `States.TaskFailed` does not match), `ResultPath: null`, to a new Pass `BatchTimedOut-<s>`. It returns `{index, complete: false, quarantined: 0, stale: 0}`, the 4 fields of `batch_result` (`ingestion/common/protocol.py`). The later batches run, `summarise` gives `incomplete`, and IngestAll ingests the source without a watermark (D-27). The checkpoint keeps the progress (every 200 documents). Every other error, for example `LockLost`, still fails the Map and releases the lock. A Task timeout can leave the call running; the next batch then waits in `EXPORTER_BUSY_RETRY` (reserved concurrency 1, 1,050 s). `quarantined: 0` and `stale: 0` under-count the timed-out batch; this is safe because an incomplete export writes no watermark.
- **ING-2, the defect.** `GetIngestionJob-<s>` had a 10 s timeout and no Retry, so 1 slow read went to `NotifyHold-<s>` and held the lock for 24 h 30 min (D-134).
- **ING-2, the fix.** `getJobTimeout` is 30 s (as `startJobTimeout`). `GET_JOB_RETRY` retries `States.Timeout`, `BedrockAgent.InternalServerException` and `BedrockAgent.ServiceUnavailableException` 4 times: 5 s, backoff 2, max 60 s, full jitter, at most 75 s of wait. The read is safe to retry. Past the retrier the error still goes to `NotifyHold-<s>` (D-134 stands). The Bedrock API reference lists `InternalServerException` for `GetIngestionJob`, and `ServiceUnavailable` (503) only as a common error, so the Step Functions name of a 503 is [VERIFY: needs a real 503]. (Checked 2026-12-03: the botocore `bedrock-agent` model of AWS CLI 2.36.43 has no `ServiceUnavailableException` shape, so a 503 may not surface as `BedrockAgent.ServiceUnavailableException` and that retrier entry may never match.) Not built: the research option to send a transient failure back to `WaitIngestion-<s>` instead of `NotifyHold-<s>`; the review row asks for the Retry only.
- **Alternatives (research `sync-failure-isolation-and-per-user-throttling-2026-11-25.md` (deleted 2026-12-02; outcome recorded here) A.3).** A Distributed Map with `ToleratedFailureCount`: rejected, more parts and the same failure at the limit. A Retry on `Sandbox.Timedout`: rejected, the same scope times out again. Powertools idempotency: rejected, a new dependency for no open problem.
- **Tests (test first).** `tests/fitness/sync-machines.fitness.test.ts`: the case "GitLab batch 3 of 48 times out" now expects 48 batch calls, no release, outcome `incomplete` and `ExportAllSucceeded`, once per error name; a new case keeps the old path for `LockLost`; the structure case expects 2 states per iteration and the Catch. 2 cases that used a timeout to fail a batch now use `LockLost`. These fitness changes follow the ExportAll and IngestAll design amendment of 2026-11-25. `tests/sync-steps.test.ts`, `tests/ingest-all-construct.test.ts` (5 calls before `NotifyHold`; 3 retry cases; the Retry shape) and `tests/sync-timing.test.ts` (30 s, 75 s) are not fitness tests. `historyBound` does not change: a retried poll adds events more slowly than a 60 s poll.
- **Occurrence.** Preventive: on 2026-11-25 the live dev data showed 0 batch timeouts in 14 days, and IngestAll had not run yet.

<a id="d-137"></a>
### D-137 🟢 The second sync runs at 12:00 UTC, and the freshness window uses the longest gap *(2026-11-25, owner approved; review row KB-8; amends [D-39](#d-39), [D-40](#d-40))*
- **What changed.** `SYNC_SCHEDULE_HOURS_UTC = [3, 12]` (`infra/constructs/sync-timing.ts`), so the schedule is `cron(0 3,12 * * ? *)` UTC. The owner wants 1 run in the working day, so morning edits show the same afternoon, at lunchtime when query traffic is lower. The embedding quota (Titan V2, 300,000 TPM, not adjustable) is shared with queries; the effect on queries is [VERIFY: needs a sync during query load].
- **A fix that comes with it.** `MAX_HEALTHY_WATERMARK_SILENCE_HOURS` used the **shortest** schedule gap. With 12 h and 12 h that was right by chance. With 9 h and 15 h a healthy system is silent for up to 15 h + 1 healthy run (4 h) = 19 h, so the shortest gap (9 + 4 = 13 h, a 16 h window) would page on a normal night. The code now uses the longest gap: window 15 + 4 + 2 h margin = 21 h, rounded up to 2 h periods = **22 h** (11 periods; was 18 h). 22 h is below the 48 h stale warning with 26 h left. The owner note of 2026-11-25 said "9 + 4 = 13 h"; that number came from the old formula.
- **Unchanged.** The worst watermark age after 1 missed run is still 24 h (the gaps sum to 1 day). `SOURCE_LOCK` stays 24 h 30 min.
- **Tests (test first).** `tests/sync-timing.test.ts` pins `[3, 12]` and the cron. The fitness case "derives from the cadence and a healthy run" in `tests/fitness/sync-cadence.fitness.test.ts` now uses the longest gap and pins 19 h and 22 h (the ExportAll and IngestAll design amendment of 2026-11-25). `tests/doc-drift.test.ts` named 13 doc lines that still said 15:00; all live docs, the diagram labels and the slide notes now say 12:00. Dated records (`verification-2026-11-18.md` (deleted 2026-12-02; outcome recorded here), the 2026-11-18 observation in `docs/owner-checklist.md` row 5.5, `docs/research/`) keep 15:00.
- **CloudFormation effect.** [verified 2026-12-03: AWS docs: `ScheduleExpression` of `AWS::Events::Rule` and `EvaluationPeriods` and `AlarmDescription` of `AWS::CloudWatch::Alarm` are "Update requires: No interruption", https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-resource-events-rule.html and https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-resource-cloudwatch-alarm.html] The schedule expression changes in place, and the 2 freshness alarms change `EvaluationPeriods` from 9 to 11 and their description text.

<a id="d-138"></a>
### D-138 🟢 Cost guard: strong kill-switch read, 1 conditional counter update, retries by call *(2026-11-25, owner decision grill Q7; review rows KB-5, KB-6; [ADR-0007](adr/0007-3-independent-layers-control-the-cost-of-the-whole-project.md) amendment 2026-11-25)*
- **The defect.** Every admission put the same 2 items (`killswitch`, `count#<day>`) in 1 `TransactWriteItems`. Overlapping admissions cancel each other with `TransactionConflict`; the guard retried at once with no backoff and returned 502 after 3 attempts.
- **Changed.** `DynamoCostGuard` sends a strongly consistent `GetItem` on the kill switch (no cache), then 1 conditional `UpdateItem` on the day counter. No transaction; the conflict loop is deleted. Engaged → 429 `cost/kill-switch` without touching the counter; `ConditionalCheckFailedException` → 429 `cost/over-cap`.
- **Retries.** The counter update: 1 SDK attempt, plus a code retry on throttling only (`ThrottlingException`, `ProvisionedThroughputExceededException`, `RequestLimitExceeded`), full jitter from 50 ms, at most 2 retries. A 500 or a timeout is not retried. The kill-switch read and the freshness `BatchGetItem`: a separate client, `makeDynamoReadClient`, 3 SDK attempts. Judge (`Converse`), `ApplyGuardrail` and `RetrieveAndGenerate`: 1 attempt (the owner declined the KB-6 retries on the judge and `ApplyGuardrail`).
- **IAM.** The query role loses `dynamodb:TransactWriteItems`; `grantReadWriteData` covers `GetItem` and `UpdateItem`.
- **Cost of the choice.** 1 more round trip and 1 read request unit per question. A kill-switch flip can miss the questions already between the read and the update (1 round trip).
- **Tests (test first).** `dynamo-cost-guard.test.ts` (rewritten), `aws-client-retry-policy.test.ts` (read client 3 attempts), `tests/fitness/query-api-iam.fitness.test.ts` (no transaction grant).

<a id="d-139"></a>
### D-139 🟡 Per-user limits in the Backstage backend, and a stage throttle sized to the Lambda *(2026-11-25, owner decision (grill Q6); review rows UI-2 and KB-3; amends [ADR-0019](adr/0020-the-api-is-public-unless-a-shared-secret-header-protects-it.md); built, deployed to dev 2026-11-25; burst changed to 10 in [D-141](#d-141))*
- **UI-2, the Backstage backend plugin** (`frontend/packages/backstage-plugin-rag-backend/src/router.ts`, `createQueryLimiter`). On `/query` only: 1 question in flight per user hash, a token bucket of 10 per minute with burst 5 per user, and 18 in flight in total. Over a limit: 429 with `Retry-After: 5` and a contract body; the API is not called; the log line `rag request limited` holds the hashed user only. A client close before the answer aborts the upstream fetch (`res` `close` before `writableFinished`, joined to the deadline with `AbortSignal.any`), so a closed tab frees its Lambda slot. `/feedback` is not limited.
- **KB-3, the stage throttle** (`infra/constructs/query-api-construct.ts`): `STAGE_THROTTLE_RATE` 20 → 3, `STAGE_THROTTLE_BURST` 40 → 20. Rate = 20 reserved slots / about 6 s per answer; burst = the slot count.
- **Why.** The scarce resource is Lambda slots held at the same time. 1 user with 20 tabs filled all 20 slots under the old 20 rps / burst 40, and every other user then got a Lambda throttle, not a clean 429. Only the backend plugin knows the signed-in user and the requests in flight (design: `sync-failure-isolation-and-per-user-throttling-2026-11-25.md` (deleted 2026-12-02; outcome recorded here), Problem B).
- **Choices the owner decision does not state.**
  1. **In memory, per backend process.** No new dependency and no Backstage cache service. With R replicas, the real limits are R times the numbers. `[VERIFY]` the replica count with the Backstage owner.
  2. **Order of checks:** total in flight, then the user's in flight, then the bucket. A refused request takes no token.
  3. **The 429 body reuses kind `retrieval/backend-unavailable`.** No contract kind means "slow down", and a new kind changes the wire contract and the client's exhaustive `errorTone`. So the UI title is "Something went wrong" above the plugin's own sentence. Superseded by [D-143](#d-143): the kind is now `request/rate-limited`, titled "Ask the docs is busy".
  4. **The bucket map drops full buckets** on each admission, so it holds only users active in the last 30 s.
- **Rejected.** AWS WAF rate-based rule (owner: no WAF; it counts requests, not slots, and reacts late). Usage plans and API keys (1 proxy is 1 client; AWS says not to use keys for authorization). A DynamoDB per-user bucket in the query Lambda (it runs inside the slot it protects).
- **Tests (test first).** `frontend/packages/backstage-plugin-rag-backend/test/router.test.ts`, block "limits on /query (UI-2, D-139)", 6 tests; 4 failed first (no 429, no abort): a 2nd question in flight, the burst and the 6 s refill, the 19th user, the upstream abort on client close. 2 pin what must not change: the slot frees after a deadline, and `/feedback` is not limited. `tests/silent-limits.test.ts`, 1 test: the `prod` stage has rate 3 and burst 20; it failed first on rate 20.
- **Open.** (a) The `QueryFn` Duration p95 after real use sets the rate (20 / p95). (b) A dedicated "busy" kind with the client mapping (review row UI-1): done in [D-143](#d-143). (c) The Backstage replica count. (d) A `/feedback` method throttle and the missing API 4xx alarm (failure mode Q2.1) are not in this change.
- **Live check in dev (2026-11-25, after the deploy at 12:46Z).** The stage reads `throttlingRateLimit` 3.0 and `throttlingBurstLimit` 20. 40 requests sent 1 after another (8.3 per second) gave 37 x 400 and 3 x 429: the rate limit works. 40 requests sent at the same instant gave 23 x 400 and 17 x 500 `InternalServerErrorException`, and the Lambda `Throttles` metric counted 10 at 12:47Z: the burst limit did not stop them, and the reserved concurrency did. AWS says stage throttles are "applied on a best-effort basis and should be thought of as targets rather than guaranteed request ceilings" (https://docs.aws.amazon.com/apigateway/latest/developerguide/api-gateway-request-throttling.html), and a throttled Lambda proxy can return "Internal server error" (https://repost.aws/knowledge-center/api-gateway-internal-server-error). So a sudden burst from a direct caller still gets 500s; the Backstage backend's global cap of 18 is what keeps the Backstage route under the 20 slots.

<a id="d-140"></a>
### D-140 🟢 Pin the Backstage plugins to the 1.51.0 release versions *(2026-11-25, owner approved, grill Q12; not a new dependency)*
- **Changed.** Frontend plugin: `@backstage/core-components` `^0.18.12` to `^0.18.10`, `@backstage/core-plugin-api` `^1.12.8` to `^1.12.6`. Backend plugin: `@backstage/backend-plugin-api` exact `1.11.0` to `^1.9.1`. Both plugin lock files regenerated. These are the versions in the Backstage 1.51.0 manifest (https://raw.githubusercontent.com/backstage/versions/main/v1/releases/1.51.0/manifest.json). No other `@backstage/*` dependency exists in either plugin.
- **Why.** The host is Backstage 1.51.0 with the legacy frontend system. Newer declared versions made the host install a second copy of each package.
- **Caret, not exact.** A caret range whose lowest version is the host version lets the host reuse its own copy now and after a later host upgrade. An exact pin would duplicate again at the next host bump. The packages stay in `dependencies`, as in Backstage plugins that the host installs; only `react`, `react-dom` and `react-router-dom` are peers.
- **Check.** Typecheck, tests, pack and portability passed with the exact 1.51.0 versions (frontend 35 tests, backend 22 tests): no API we use is missing in the older versions. No source change.
- **Kept.** MUI v4 and the legacy plugin entry point; no BUI. Revisit when the host moves to the new frontend system (grill Q12).

<a id="d-141"></a>
### D-141 🟢 Stage burst 10, and the Backstage backend retries a gateway 500 once *(2026-11-25, owner: "fix it all" after the live check in [D-139](#d-139))*
- **The finding.** In dev, 40 parallel requests passed the stage burst of 20; the Lambda (reserved concurrency 20) throttled 17 of them, and API Gateway returned HTTP 500 `{"message": "Internal server error"}`. AWS applies stage throttles "on a best-effort basis" (https://docs.aws.amazon.com/apigateway/latest/developerguide/api-gateway-request-throttling.html) and can return "Internal server error" for a throttled backend (https://repost.aws/knowledge-center/api-gateway-internal-server-error).
- **Changed.** (1) `STAGE_THROTTLE_BURST` 20 → 10 (`infra/constructs/query-api-construct.ts`), half the Lambda slots. (2) The Backstage backend (`router.ts`, `isGatewayThrottle` check in `callApi`) retries once, after 1 to 2 s with jitter and the same idempotency key, when the API returns HTTP 500 with exactly that gateway body. A second one returns 503 `retrieval/backend-unavailable` with `Retry-After: 5`. The retry also applies to `/feedback`.
- **Why the retry is safe.** That body means the Lambda never ran, so the cost guard counted nothing and no model was called. The Lambda's own errors carry a contract `kind`, and a crashed Lambda gives 502, so neither is retried.
- **Tests (test first).** `tests/silent-limits.test.ts` (burst 10); `frontend/packages/backstage-plugin-rag-backend/test/router.test.ts`, block "a throttled Lambda behind API Gateway (D-141)", 4 tests, 2 failed first.
- **Also changed after the code review of 2026-11-25** (`/code-review 6822398..HEAD`):
  1. **A closed question kept its place too briefly.** API Gateway does not stop a running Lambda when its caller goes away, so the Lambda still holds a slot. Now a closed question frees its user at once (the chat client aborts the old question when the user asks a new one, so that is not refused), but it keeps its place in the total of 18 for 30 s (the query Lambda times out after 25 s). A tab closed during the sign-in check takes no slot. Test: "keeps a closed question in the total of 18 for 30 s, but frees its user at once" (failed first: the 19th question got 200).
  2. **The stage-throttle 429 had no contract body.** A `THROTTLED` gateway response now returns 429 `{"error":"Ask the docs is busy. Try again in a few seconds.","kind":"retrieval/backend-unavailable"}` with `Retry-After: 5`, so the client no longer shows "Request failed with status 429". No CORS headers: the intended caller is the Backstage backend. Test: `tests/silent-limits.test.ts` (failed first).
  3. RUNBOOK: the freshness alarm warning time is about 22 h, so about 26 h before the 48 h stale flag (was 18 h and 30 h).
- **Review findings not changed, and why.** (a) A dedicated "rate limited" kind with its own tone: that is review row UI-1 (a wire-contract change). Built in [D-143](#d-143): kind `request/rate-limited`. (b) `Lambda.Unknown` in the batch-timeout catch: the owner approved the 3 names, and AWS documents a Lambda timeout as `Lambda.Unknown` in some cases (https://repost.aws/knowledge-center/api-gateway-internal-server-error); an out-of-memory batch then reports `incomplete`, and the freshness alarm still fires at 22 h. (c) The cost guard's throttle sleep (at most about 150 ms) does not check the deadline; the deadline wrapper still cancels the next send. (d) `^1.9.1` instead of an exact pin: D-140 chose the caret on purpose.
- **Also changed after the Codex review of 2026-11-25** (`6822398..792cf4f`):
  1. **A timed-out question also kept its place too briefly.** The plugin deadline (`rag.timeoutMs`) can end before the query Lambda (25 s timeout) does. Now a closed or timed-out question keeps its place in the total of 18 for 30 s (`LAMBDA_MAY_RUN_MS`). Test: "keeps a timed-out question in the total of 18: the Lambda may still run" (failed first).
  2. **The gateway match was too loose.** The retry now needs an object whose single field is `message: "Internal server error"`; a body with any other field (for example a `kind`) is passed through. Test: "a 500 whose body has the gateway message AND other fields is not retried" (failed first).
  3. **Not changed: CORS on the `THROTTLED` response.** It has no CORS headers, so a browser that calls the API directly sees a CORS error instead of the 429. `allowedOrigins` is empty in dev and in `deployment/production.json`, so no browser calls the API directly today; a gateway response can only carry 1 fixed origin. Recorded in failure modes Q2.1.
  4. Docs: failure modes Q2.1 and Q2.2, the diagram label, the 2 status boundaries and NFR-SEC-15.
- **Open.** A direct caller in mode `none` still sees the 500; only the Backstage route retries.
- **Live check in dev (2026-11-25, after the deploy of `5f03a45`).** Stage reads rate 3.0, burst 10. 40 parallel requests: 20 x 400 and 20 x 500 `{"message": "Internal server error"}`, so burst 10 did not stop a parallel burst either. 40 sequential requests: 35 x 400 and 5 x 429 with the new body `{"error":"Ask the docs is busy. Try again in a few seconds.","kind":"retrieval/backend-unavailable"}` and `Retry-After: 5`. Conclusion: the stage burst does not protect the Lambda from a sudden parallel burst, at 20 or at 10. Burst 10 stays because it costs nothing and lowers the sustained overrun; the protection that works is the Backstage backend (18 in total, plus the 1 retry).

<a id="d-142"></a>
### D-142 🟢 No answer path runs an agentic loop: why, and the condition to reopen it *(2026-11-25, owner asked to document it; records [ADR-0017](adr/0016-the-system-is-2-stacks-around-a-knowledge-base-on-our-own-s3-vector-bucket.md) risk 3, [D-53](#d-53) and [D-127](#d-127); no code change)*

*Update 2026-11-30:* Query decomposition in the earlier answer path was removed by [D-203](#d-203).

- **The rule.** AGENTS.md rule 5: every answer path ends in `AnswerPolicy.finalise`, and no answer path runs an agentic loop. An agentic loop means the model plans sub-queries, retrieves several times, judges the evidence and retrieves again. Examples: Bedrock `AgenticRetrieveStream`, or a custom loop such as Strands.
- **Why. These are owner decisions, not a technical limit.**
  1. **Cost and control first** (ADR-0017, owner 2026-07-14). The owner ranks "a working system at the lowest running cost, with full control of the engine" above the highest retrieval accuracy. The only managed agentic retrieval ran on the Managed Knowledge Base: about 0.006 USD per query plus 5 USD per GB each month. The Knowledge Base on S3 Vectors costs cents to a few USD a month at about 100 users. ADR-0017 accepts the loss of multi-hop retrieval as risk 3.
  2. **1 lane, 1 known cost per question** ([D-53](#d-53)). Every question runs the same steps: freshness gate, cost guard, exact lookup, generation, answer policy. Each question uses exactly 1 unit of the daily cap. A loop makes a variable number of model calls for 1 question.
  3. **Less code** ([D-127](#d-127), owner 2026-11-19). The managed-KB agentic adapter is removed. It also failed open on the `deprecated` filter and the answerability judge.
  4. ADR-0004's amendment of 2026-11-18 ("the loop is gone; the measured rule stays") said the same. ADR-0004 was deleted on 2026-11-19 in `1a2ba09` with the agentic path; its text is in git history.
- **Checked again on 2026-11-25** against the AWS Machine Learning blog post "Agentic retrieval with LangChain and Amazon Bedrock Knowledge Bases" (https://aws.amazon.com/blogs/machine-learning/agentic-retrieval-with-langchain-and-amazon-bedrock-knowledge-bases/, read 2026-11-25):
  1. `AgenticRetrieveStream` works only on a Bedrock Managed Knowledge Base. Ours runs on S3 Vectors.
  2. With agentic retrieval, guardrails support `BLOCK` only. Our output guardrail masks 6 types of personal data ([D-125](#d-125)). The post says: "If you rely on `MASK` mode, that is a reason to stay on the Retrieve API."
  3. The planner and the reranker are `MANAGED` models, and the post does not name their Region. EU-only (AGENTS.md rule 1) is not proven `[VERIFY]`. The walkthrough runs in us-east-1.
  4. It makes several model calls for each question, and its results carry no relevance score. With `maxAgentIteration` below 4 it behaves like 1 search at the agentic price.
  5. The post's own measurement: 1 search for a question with 6 parts covered 4 of 6 parts with 5 results, and 6 of 6 with 10 results. Our default is 12 results (`src/adapters/bedrock/s3-vectors-retrieval.ts`).
  6. AWS recommends measuring the question mix first, then routing only multi-part questions to the planner.
- **How to reopen** (ADR-0017 risk 3). The trigger is evidence: multi-part, comparison or multi-hop questions fail in the cutover check or in the golden set. Then a new ADR chooses 1 of 2 options: (a) a custom loop with Strands, approved in advance by the ADR-0014 amendment; (b) a Managed Knowledge Base used only for an agentic lane, with routing by question shape. Either option must keep `AnswerPolicy.finalise` as the only grounding gate, count each model call against the cost cap, keep PII masking and prove EU residency. No package is banned: LangChain, LangGraph, Strands or another library is considered if it removes more code than it adds ([D-151](#d-151), AGENTS.md rule 11; owner 2026-11-26).
- **Status on 2026-11-25.** No evidence either way: the dev corpus is empty (GitLab token 401), and the golden set has no approved answers.
- **Under independent review (owner, 2026-11-25).** The reasons above lean on ADR-0017 and D-127, which agents wrote. The owner asked for an independent assessment of native AWS options (Amazon Bedrock AgentCore, a Managed Knowledge Base with agentic retrieval) against the real constraints, and expects to be asked "why not native AWS?". Until that review, treat this entry as the recorded position, not a settled verdict.
- **Independent review written (2026-11-25):** the research note "Why not native AWS" (deleted; its conclusions are in `docs/system/alternatives-and-cost.md`). It agrees on the facts and disagrees on the weight of cost (point 1 there).
- **Amended (owner, 2026-11-25, [D-148](#d-148)).** Reason 1 no longer rests on cost: at about 25 daily users the difference is a few USD a month. The rule stands for these reasons: `AgenticRetrieveStream` needs a Managed Knowledge Base, and we keep our own vector store (ADR-0017 amendment of 2026-11-25); its guardrails reject ANONYMIZE, so PII masking would move after the call; a loop makes the cost per question variable (reason 2, measured at 1.2 to 2.7 times today); and no evidence shows a need. The reopen path above is unchanged. The "1.2 to 2.7 times" figure was later corrected to an estimate of 1.6 to 3.5 times (D-148, "Corrected figure" bullet).
- **Alternatives.** (1) Adopt agentic retrieval now. Rejected: no evidence that we need it; it breaks PII masking; EU residency is unproven; it costs more for each question. (2) Remove the reopen path. Rejected: ADR-0017 keeps it on purpose.
- **Query decomposition is outside this rule (owner, 2026-11-26).** `QUERY_DECOMPOSITION` is built and off (`queryDecomposition: false` in `deployment/production.json`). It splits a question into sub-queries inside the 1 `RetrieveAndGenerate` call. It does not judge the evidence and search again, so it is not an agentic loop. The answer still ends in `AnswerPolicy.finalise`, and the question counts as 1 cap unit. It is measured after the golden set. Source: agentic-rag-uses-2026-11-26.md (deleted 2026-12-02; outcome recorded here), A1.

<a id="d-143"></a>
### D-143 🟢 A busy service has its own error kind, `request/rate-limited`, titled "Ask the docs is busy" *(2026-11-25, owner approved "fix all issues"; review row UI-1; closes open item (b) of [D-139](#d-139) and finding (a) of [D-141](#d-141))*
- **The defect.** The Backstage backend limits (429) and its second gateway 500 (503), and the stage-throttle `THROTTLED` gateway response (429), all used kind `retrieval/backend-unavailable`. The chat UI therefore showed tone `broken` and the title "Something went wrong" for a wait of a few seconds. A 429, 502, 503 or 504 whose body had no `error` field (API Gateway sends `{"message": ...}`) became `unknown_error`, "Request failed with status 429".
- **Changed.**
  1. **Contract.** `contracts/query-response.contract.json` `errorKinds` gains `request/rate-limited`. It sits in the `request/` area because the edge emits it before the Router runs.
  2. **Producers.** The 4 router outcomes `USER_BUSY`, `USER_RATE`, `ALL_BUSY` and `STILL_BUSY` (`frontend/packages/backstage-plugin-rag-backend/src/router.ts`, `BUSY_KIND`) and the `THROTTLED` gateway response body (`infra/constructs/query-api-construct.ts`). Status codes, `Retry-After: 5` and the sentences do not change.
  3. **Backend half of the contract.** The Lambda never emits this kind, so it is not in `APP_ERROR_KINDS` or `REQUEST_ERROR_KINDS`. A new list, `GATEWAY_ERROR_KINDS` (`infra/constructs/query-api-construct.ts`), names what API Gateway itself puts in `body.kind`. `tests/fitness/query-response-contract.fitness.test.ts` now compares the contract with all 3 lists (this entry is the record that rule 9 asks for).
  4. **Client.** `RAG_BACKEND_ERROR_KINDS` gains the kind (`frontend/packages/rag-chat-core/src/types.ts`). `errorTone` gives it the existing tone `paused` (temporary, comes back by itself); `errorTitle` gives it "Ask the docs is busy", so the reader does not think answering was switched off. `cost/over-cap` and `cost/kill-switch` keep tone `budget`.
  5. **`toRagError`** (`client.ts`, `isBusy`, `busyMessage`). A 429, 502, 503 or 504 whose JSON body has no `error` field maps to `request/rate-limited`, with the sentence "Ask the docs is busy. Try again in N seconds." N comes from `Retry-After` when it is a whole number of seconds and the client can read it; else "a few seconds". A body with an `error` keeps its own sentence and kind.
- **Not changed, and why.**
  1. No countdown and no new `ErrorView` field. `useRagQuery` and the view-model have no place for a retry time, so the wait is only in the sentence.
  2. A 500 without `error` stays `unknown_error`: the review row names 429 and 502/503/504, and the Backstage backend already turns the throttled-Lambda 500 into a 503 (D-141). A non-JSON body stays `network_error`.
  3. The review row's second half, "in the router, rewrite any non-contract body to a contract error", is not built. The client mapping above covers the 429 and 5xx cases; a non-JSON body already becomes the router's 502 `serving/unexpected`.
  4. The router does not forward the API's `Retry-After`; the body sentence says "a few seconds".
- **Tests (test first).** Each failed before the change, on the kind or a missing tone: chat-core `test/contract.test.ts` (3 failed: the kind set, "every contract kind has a tone and a heading", and the new "a busy service reads as temporary"), `test/client.test.ts` block "a 429, 502, 503 or 504 without an error field reads as busy (D-143)" (6 failed; the 500 case passed and pins the boundary), `test/answer-view.test.ts` (1). Backend plugin `test/router.test.ts`: 6 failed (the 4 limit outcomes through `expectLimited`, and `STILL_BUSY`). `tests/silent-limits.test.ts` (the `THROTTLED` body) and `tests/fitness/query-response-contract.fitness.test.ts` (no `GATEWAY_ERROR_KINDS` yet) each failed.
- **Deploy effect.** The `THROTTLED` `AWS::ApiGateway::GatewayResponse` template changes in place (confirmed by `cdk diff` on 2026-11-25, with a new API deployment). A client built before this change narrows the new kind to `unknown_error` ("Something went wrong"), so deploy the Backstage plugins with or before the API.
- **Live check (dev, 2026-11-25, owner approved).** Deployed with D-144 from `main` at `4c15c79`. `GetGatewayResponse THROTTLED`: status 429, body kind `request/rate-limited`, header `Retry-After: '5'`. 40 sequential requests without an idempotency key in 4 s: 34 × 400, 6 × 429 (the first at request 33) with that body and `Retry-After: 5`. At about 4 requests a second, 40 requests gave no 429: the stage bucket (3 a second, burst 10) did not empty.

<a id="d-144"></a>
### D-144 🟢 The Knowledge Base service role trusts only knowledge bases of this account and Region *(2026-11-25, confused-deputy guard)*
- **Change.** The `KbRole` trust policy (`infra/constructs/s3-vectors-kb-construct.ts`) keeps `StringEquals aws:SourceAccount` and adds `ArnLike aws:SourceArn = arn:<partition>:bedrock:<region>:<account>:knowledge-base/*`.
- **Source.** AWS Bedrock user guide, "Create a service role for Amazon Bedrock Knowledge Bases", Trust relationship: https://docs.aws.amazon.com/bedrock/latest/userguide/kb-permissions.html (read 2026-11-25). Its example uses both conditions with `knowledge-base/*`.
- **Wildcard.** The exact KB id would make the role depend on the KB that uses it (a circular reference). The docs say to narrow to specific ids after creation; that stays an option.
- **Effect.** An in-place IAM role update (`AssumeRolePolicyDocument` only), no replacement.
- **Test.** `tests/kb-role-trust.test.ts`.
- **Live check (dev, 2026-11-25, owner approved).** `cdk diff`: only the `KbRole` trust policy changes in `RagIngestionStack`. After the deploy, `GetRole` shows `StringEquals aws:SourceAccount` and `ArnLike aws:SourceArn arn:aws:bedrock:eu-west-1:<account>:knowledge-base/*`. Smoke test: 5 PASS, 2 FAIL (the 2 grounded checks: empty corpus, the same as before). The query Lambda log shows 0 AccessDenied events in the 20 minutes around the smoke test. The empty corpus cannot prove a successful retrieval; the first real sync will.

<a id="d-145"></a>
### D-145 🟢 The preflight fails on an inactive cost tag once our stacks exist *(2026-11-25)*
- **Rule.** `deploy-dev.sh` preflight check 8: tag `project` Active gives PASS. Not Active and `RagIngestionStack` or `RagRetrievalStack` found by `aws cloudformation describe-stacks` gives FAIL. Not Active and no stack gives WARN that says to activate it after the first deploy.
- **Why.** An inactive tag makes both budgets match no spend, so the monthly stop cannot fire (C1, D-84). AWS lists a user-defined tag key for activation only after tagged resources exist, so a hard fail on a first deploy would block the deploy that creates the resources.
- **Unreadable status (chief review, same day).** If `ce list-cost-allocation-tags` fails, for example in a member account that may not read Billing data, the check gives WARN, not FAIL: a failed read is not proof that the tag is inactive. `[VERIFY]` whether a member account of an Organization can call it (needs a member account: dev is the management account, live 2026-12-03).
- **Tests.** `tests/deploy-preflight-cli.test.ts`: WARN with no stack, FAIL with a stack, PASS when Active, WARN when the read fails (failed first).
- **Gap.** `pnpm run deploy:review` (`scripts/deploy-production.ts review`) has no cost-tag check. Not added here; the cost-tag work records it. Closed by [D-146](#d-146).
- **Alternatives.** Always FAIL: rejected, it blocks the first deploy. Keep WARN: rejected, the owner asked for a fail.

<a id="d-146"></a>
### D-146 🟢 `deploy:review` applies the D-145 cost-tag rule too *(2026-11-25; closes the gap that [D-145](#d-145) recorded)*
- **Rule.** `pnpm run deploy:review` (`scripts/deploy-production.ts`, `costTagVerdict`, called by `assertCostTag` in the `review` branch before `cdk diff`) reads `aws ce list-cost-allocation-tags --tag-keys project`. Active gives PASS. Not Active (or not listed) while a target stack exists gives a refusal: no review artifact, so no production deploy. Not Active with no stack gives WARN (first deploy). An unreadable status gives WARN. This is the D-145 rule of `deploy-dev.sh` check 8.
- **Why.** The task asked both preflights to fail while the tag is inactive. Without the tag both budgets match no spend, so the monthly stop cannot fire (C1, D-84). Production deploys only through the reviewed diff, so the review is where the check belongs.
- **Tests (test first).** `tests/deploy-production.test.ts`, block "review refuses while the project cost tag is inactive (D-146)": 5 cases for the rule and 1 that pins the call site before `cdk diff` (the check needs AWS, so no test can drive `main(['review'])` to it). All 6 failed first.
- **Open.** `[VERIFY]` as in D-145: whether the company review role (a member account) may call `ce:ListCostAllocationTags`. If not, the review only warns.
- **Alternatives.** Check in `deploy` too: rejected, `deploy` needs a matching review artifact, so the review already gates it. FAIL on an unreadable status: rejected, as in D-145.

<a id="d-147"></a>
### D-147 🟢 Production cap 125 questions a day, monthly budget 263 USD; the fitness guard pins the budget rule, not the default *(2026-11-25, owner decision: about 25 expected daily users)*
- **Owner input.** About 25 employees on a normal working day (2026-11-25). Owner chose "cap 125, budget 263".
- **Changed.** `deployment/production.json`: `dailyCap` 10 → 125 (users × 5, the DEPLOYER.md rule); new `monthlyBudgetUsd` 263 (125 × 30 × 0.07, rounded up). `dailyBudgetUsd` stays out: 125 × 0.07 = 8.75, below 20. `DEFAULT_DAILY_CAP` stays 10.
- **Fitness test changed (rule 9).** `tests/fitness/cost-controls.fitness.test.ts`: "the checked-in production deployment contract agrees with the code default" (production = 10) is replaced by "the checked-in production cap is covered by its monthly budget (D-147)": `monthlyBudgetUsd` (default 50) ≥ `dailyCap` × 30 × 0.07. The old guard stopped a deploy from restoring the 2000 cap; the new one also catches a raised cap without a budget, which would trip the kill switch before the cap. It failed first (50 < 263), then passed.
- **Expected spend.** About 0.011 USD a question (`docs/research/why-not-native-aws-2026-11-25.md`, "Cost at 25 users"): about 31 USD a month at 125 questions on 22 working days, 43 USD at the cap every day. The 0.07 rule is about 6 times that, so the kill switch is a backstop, not a limit. `[VERIFY]` the real cost per question after the first production month.
- **Docs.** DEPLOYER.md (the `dailyCap` line); `docs/system/system-map.md` (cost guard row).

<a id="d-148"></a>
### D-148 🟢 Why not native AWS: keep the 1-pass path on our own vector store; no AgentCore now *(2026-11-25, owner accepted the independent review; amends [ADR-0017](adr/0016-the-system-is-2-stacks-around-a-knowledge-base-on-our-own-s3-vector-bucket.md) and [D-142](#d-142))*
- **Review.** the research note "Why not native AWS" (deleted; its conclusions are in `docs/system/alternatives-and-cost.md`): 3 research agents briefed without our verdicts, then a chief check against the AWS docs and the AWS Price List API (eu-west-1), at 25 daily users.
- **Decided.**
  1. Keep the serving path: 1 Lambda, `RetrieveAndGenerate` on the Knowledge Base on S3 Vectors, 1 grounding gate.
  2. No AgentCore Harness, Runtime, Memory, Identity or Gateway now. Each has a reopen condition in the review.
  3. AgentCore Evaluations: an optional spike inside the evaluation work. *Superseded by [D-149](#d-149): adopted.*
  4. A Managed Knowledge Base: a side-by-side spike only after the golden set has approved answers and AWS states where the managed models run. *Superseded by [D-149](#d-149): closed.*
- **Why.** We own the vector store: control (visible index, semantic chunking), EU certainty (Titan V2 in eu-west-1) and `RetrieveAndGenerate` with sessions, which a Managed Knowledge Base does not support. Cost is a minor factor at this load (3 to 8 USD a month for a Managed KB). Agent loops cost 1.2 to 2.7 times today and make the cost per question variable.
- **Corrected records.** ADR-0017 amendment of 2026-11-25 (the reason); D-142 "Amended" bullet; `agentcore-fit-2026-11-25.md` (deleted 2026-12-02; outcome recorded here) had 2 wrong statements (Gateway can front a REST API through HTTP passthrough; Harness takes a guardrail), noted at its top.
- **Corrected figure (2026-11-26).** "1.2 to 2.7 times" above and in D-142 is the first script run, with a 1,000-token tool prompt. The same-day correction in `docs/research/why-not-native-aws-2026-11-25.md` uses the 3,000 tokens AWS documents: 1.6 to 3.5 times. Both are price-model estimates with assumed token counts, not measurements. The decision does not change: cost is not its reason (above).
- **Open.** `presentation/qa-prep.md` Q7 still leads with storage cost, and Q13 says hybrid search needs RDS, OpenSearch or Atlas (a Managed KB has it too). Not changed; owner to decide. *Done the same day with D-149: Q7 now leads with the owner's store reason, and Q13 cites the API reference on `HYBRID`.*

<a id="d-149"></a>
### D-149 🟢 Managed Knowledge Base closed; AgentCore Evaluations adopted; no MCP, so no AgentCore Gateway; no Amazon Q Business *(2026-11-25, owner decisions; amends [D-148](#d-148) and the [ADR-0017](adr/0016-the-system-is-2-stacks-around-a-knowledge-base-on-our-own-s3-vector-bucket.md) amendment of 2026-11-25)*
- **Managed Knowledge Base: closed.** Owner: the vector store must be our own S3 vector bucket. A Managed KB keeps a data store "managed completely by Bedrock" (https://docs.aws.amazon.com/bedrock/latest/userguide/kb-build-managed.html, read 2026-11-25), so it cannot meet that. No Managed KB spike. Reopen only if the owner drops the requirement.
- **AgentCore Evaluations: adopt.** Owner: "I think we need the evaluation for AgentCore." Its first step proves that `Evaluate` accepts spans from our pipeline, which is not an agent (the open risk).
- **No MCP, so no AgentCore Gateway.** *Amended by [D-152](#d-152): our own MCP server is allowed.* Owner, later the same day: "no use of MCP". The Gateway's use here was to expose `POST /query` as an MCP tool for coding agents (an API Gateway stage target, per-user JWT identity and rate limits). Without MCP that use goes. The other use, a front door with per-user limits, was already not recommended: its limits are approximate and fail open, and it needs an identity provider (D-148 review). The Backstage MCP actions backend is out for the same reason. Reopen only if the owner allows MCP.
- **No Amazon Q Business.** Owner: "I don't want Q Business." It is also closed to new customers (https://docs.aws.amazon.com/amazonq/latest/qbusiness-ug/qbusiness-availability-change.html, read 2026-11-25).
- **Research.** That page also answers "why not Strands, LangChain, Quick, Rovo, Duo, Glean, OpenSearch Serverless?", lists recent AWS services, takes 8 ideas from aws-samples, and audits the assumptions of the step 0 page (1 corrected: Harness tool tokens).

<a id="d-150"></a>
### D-150 🟢 4 aws-samples ideas adopted; MCP through AgentCore Gateway kept as a future option; Entra ID auth to research; the empty dev Managed KB deleted *(2026-11-25, owner)*
- **Adopted ideas (owner: "I like the idea").** (1) Score retrieval and answer separately and (2) calibrate the judge with a sealed holdout: both in the AgentCore evaluation work. (3) Feedback with a category and a comment. (4) The cost of each request in the audit record. `RetrieveAndGenerate` returns no token counts (API reference, read 2026-11-25), so that work starts with research.
- **OpenTelemetry from Node.js.** Owner: the Node.js query Lambda can emit OpenTelemetry spans. The first step of the evaluation work now tries that first, before spans built by the eval harness.
- **MCP through AgentCore Gateway: future.** Owner: when the company allows MCP (not now), an MCP server for "ask the docs" through AgentCore Gateway is an opportunity. It was blocked by company policy. It would use an API Gateway stage target, so every call keeps the grounding check, PII masking, cap and audit; the Gateway's Knowledge Base tool needs a Managed KB (closed, D-149).
- **Authentication.** Owner: the company Backstage signs users in with Microsoft Entra ID (Azure AD) through the Backstage auth backend, a custom Azure provider module and the guest provider module. So an identity provider exists. A research task covers machine-to-machine auth from the Backstage backend to our API (keep `secret-header`, an API Gateway Lambda authorizer, an AgentCore Gateway HTTP passthrough with an Entra JWT authorizer, or IAM), and checks that the guest provider is off in production (https://backstage.io/docs/auth/guest/provider).
- **AgentCore Gateway for today's Backstage path.** Not MVP: Backstage calls the REST API directly, and the Backstage limits are exact where the Gateway's are approximate. Its only possible gain today is as the Entra JWT check in that research.
- **Rule 11 and LangChain.** AGENTS.md rule 11: "Use a library when it removes more code than it adds; no `langchain`." The ban comes from ADR-0014 (agent-written); its first reason (the Managed KB does the orchestration) no longer applies. The reason that holds is the rule's test: LangChain adds 3 packages and removes no code here.
- **Deleted (owner approved).** The dev Managed KB `knowledge-base-quick-start-m5cow` (id `CKDTFJLGVE`, created 2026-06-21, no data sources): `DeleteKnowledgeBase` returned `DELETING` on 2026-11-25.

<a id="d-151"></a>
### D-151 🟢 No framework is banned by name; long term, Backstage behind AgentCore Gateway only if MCP is allowed *(2026-11-25, owner; amends AGENTS.md rule 11, [ADR-0014](adr/0014-a-library-must-remove-more-code-than-it-adds.md) and [ADR-0017](adr/0016-the-system-is-2-stacks-around-a-knowledge-base-on-our-own-s3-vector-bucket.md))*
- **LangChain ban removed.** Owner: "don't explicitly just ban LangChain. If it's going to be useful, then it will be good. So remove the no LangChain rule." AGENTS.md rule 11 now reads "Libraries earn their place": add a library or framework when it removes more code than it adds, and ask the owner first. ADR-0014 and ADR-0017 carry amendments; `docs/system/architecture.md`, `languages-and-dependencies.md` and `non-functional-requirements.md` (NFR-MAINT-07) follow. No test enforced the ban (`git grep` of `tests/`, 2026-11-25). Today's verdict by the test is unchanged: LangChain would add packages and remove no code on the 1-call path.
- **Owner question: long term, should Backstage call AgentCore Gateway instead of API Gateway?** Answer: only if the company allows MCP and wants 1 front door for both Backstage and agents. Then 1 Gateway checks every caller's Entra ID token with a JWT authorizer, applies per-user limits and Policy by token claims, traces each call, and serves agents through MCP under the same rules. Backstage would use an HTTP passthrough target (not MCP); the Gateway signs to API Gateway with IAM, or injects our secret header as an `API_KEY` header (https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/gateway-target-http-passthrough.html, read 2026-11-25). For Backstage alone it is not better: it adds a hop and a younger service; its limits are approximate and fail open, so the Backstage limits and the daily cap stay anyway; and API Gateway can check the same Entra token (HTTP APIs natively, https://docs.aws.amazon.com/apigateway/latest/developerguide/http-api-jwt-authorizer.html; REST APIs with a Lambda authorizer). It also needs API Gateway to accept only the Gateway, or there are 2 doors.

<a id="d-152"></a>
### D-152 🟢 Our own MCP server is allowed; MCP servers written by others are not *(2026-11-25, owner; amends the MCP parts of [D-149](#d-149), [D-150](#d-150) and [D-151](#d-151))*
- **Owner.** "If it's a custom MCP that I write, it should be fine. They just worry about the MCPs that other people have written." This is the owner's reading of the company policy; confirm it with the company's policy owner before a production launch `[VERIFY]`.
- **Effect.** The MCP server for "ask the docs" is no longer blocked by policy. It stays "later", not MVP, until the owner says otherwise. 2 ways to build it, both calling `POST /query` so every answer keeps the grounding check, PII masking, the daily cap and the audit record:
  1. AgentCore Gateway with an API Gateway stage target (https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/gateway-target-api-gateway.html). We write the tool definition; AWS runs the MCP endpoint. Confirm that the company counts this as "our own" MCP `[VERIFY]`.
  2. Our own MCP server code with the official MCP TypeScript SDK (`modelcontextprotocol/typescript-sdk`, v2.4.0 of 2026-10-23, Apache-2.0 with some MIT parts; read 2026-11-25), for example in a Lambda. Fully our code; we then build the Entra ID token check and the rate limits ourselves.
- **D-151's long-term answer now applies.** With our own MCP allowed, 1 AgentCore Gateway in front of both Backstage (HTTP passthrough) and agents (MCP) is a real later option. It is not MVP.

<a id="d-153"></a>
### D-153 🟡 Cost widget built; Bedrock invocation logging built, opt-in; both AWS judges built for a side-by-side trial; Entra ID sign-in shelved *(2026-11-25 evening, owner; well-architected-proposal-2026-11-25.md (deleted 2026-12-02; outcome recorded here); built, not deployed)*
- **Owner.** "Maybe shelve the Enter ID token chain. Okay, add the widget and keep invocation logging. I still need logging. For the grading, I don't want our own judge script ... Do both sides and then I can decide which one to remove and which one to keep." Clarified the same evening: turn Bedrock invocation logging on (it was off); remove `eval/judge.py` after the comparison; create the trial resources in dev.
- **Sign-in: shelved.** Mode `secret-header` stays. The research note stays as the record for a later reopen.
- **Cost.** The dashboard gets "Model cost per day (USD)", "Model cost per answered question (USD)" and "Guardrail text units per day (count, not USD)" (`ObservabilityConstruct`, `costWidgets`). Token metrics per application inference profile include the calls inside `RetrieveAndGenerate` (checked in dev against CloudTrail, 2026-11-25). Prices live in `deployment/unit-prices.json` (configuration, AGENTS.md rule 2); a model without a price gets no cost widgets and a synth warning. Guardrail units stay counts: the per-guardrail metric has no policy split, and the policies have different prices. Test: `tests/cost-widget.test.ts`. The third completion check changes: the daily cost comes from CloudWatch metrics, not from the audit records.
- **Invocation logging (GENOPS02-BP02).** `InvocationLoggingConstruct`, only with context `invocationLogging=on`: log group `/rag/bedrock-invocations`, 30 days, KMS key with rotation, a data protection policy that masks personal data on read, a delivery role only this account's Bedrock can assume. CloudFormation has no type for the setting (regional availability API, 2026-11-25), so 1 CDK `AwsCustomResource` calls `PutModelInvocationLoggingConfiguration`, and `DeleteModelInvocationLoggingConfiguration` on stack delete. Opt-in because the setting is 1 per account and Region: it logs other workloads' Bedrock calls too (the dev account is shared, D-21) and replaces any existing configuration. Production: not set in `deployment/production.json`; the owner decides after checking the company account. Test: `tests/invocation-logging.test.ts`.
- **Fitness test changed under this entry (rule 9).** `tests/fitness/wiring.fitness.test.ts`: the comment "No stack holds a Lambda-backed custom resource for Bedrock" was no longer true; a new case pins that the only Bedrock custom resource is the invocation-logging one, and only with `invocationLogging=on`. Rule 12 (no custom-resource KB) is unchanged.
- **Grading trial.** Context `evalTrial=on` (dev) adds `EvaluationTrialConstruct`: a bucket (30-day expiry), a Bedrock evaluation job role (EU foundation models only) and 1 custom AgentCore judge `rag_grounded_answer` on the configured `eu.` profile. `eval/aws_judges.py` builds both inputs from 1 golden-set case and its live answer: a JSON line for a Bedrock RAG evaluation job with our own answers, and 3 hand-built OpenTelemetry spans for AgentCore `Evaluate`. `eval/compare_judges.py` runs both and prints 1 table. Tests: `tests/evaluation-trial.test.ts`, `eval/tests/test_aws_judges.py`, `eval/tests/test_compare_judges.py`. Open `[VERIFY]` items the trial answers: the job's `taskType` and citation fields, whether it accepts an `eu.` profile as judge, whether `Evaluate` accepts hand-built spans with Transaction Search off.
- **Deployed to dev, then logging turned off (2026-11-25 evening, owner approved each step).** The first dev deploy (`invocationLogging=on`, `evalTrial=on`) set the account's logging configuration to `/rag/bedrock-invocations`. Owner, after deploy: "I want the logging to only be for a specific bedrock or a specific knowledge base. Is that possible or no?" Answer: no. The setting covers "all invocations in your AWS account used in Amazon Bedrock in a Region" (https://docs.aws.amazon.com/bedrock/latest/userguide/model-invocation-logging.html), and `LoggingConfig` has no field for a model, profile, role or KB (https://docs.aws.amazon.com/bedrock/latest/APIReference/API_LoggingConfig.html, both read 2026-11-25). Knowledge Base logs (`APPLICATION_LOGS`) record ingestion only (https://docs.aws.amazon.com/bedrock/latest/userguide/knowledge-bases-logging.html). Owner chose "Turn it off now": a second dev deploy without `invocationLogging` removed the setting, the log group and the delivery role, and scheduled the KMS key for deletion (7 days). `get-model-invocation-logging-configuration` then returned no configuration; 0 log groups under `/rag/bedrock-invocations`. The construct stays as an opt-in for an account that holds only this app. App-only logging (our own Lambda writing prompt, answer and passages to our own log group) is an owner decision, not built. The owner asked for a web search to confirm; it found no scoping feature (API, SDK model, what's-new, blogs, re:Post, GitHub): scoped-bedrock-logging-2026-11-25.md (deleted 2026-12-02; outcome recorded here) lists what can be scoped (our own Lambda log; CloudTrail data events per Knowledge Base, text content `[VERIFY]` (the data events exist: `Retrieve` and `RetrieveAndGenerate` log with resource type `AWS::Bedrock::KnowledgeBase`, https://docs.aws.amazon.com/bedrock/latest/userguide/logging-using-cloudtrail.html, read 2026-12-03; whether they hold the text is not stated); a subscription filter after delivery).
- **Sample corpus in dev.** With the owner's yes, the 11 sample-corpus documents and their metadata files were copied to `gitlab/meridian/handbook/` in the dev corpus bucket; ingestion job `KQTPTW08QN` indexed 11, failed 0. Remove them only with the owner's yes.
- **Not done (at commit time).** No deploy yet (needs the owner's yes: the dev deploy also ships the widget and turns on logging in a shared account). The dev Knowledge Base is empty (both `-sem` data sources scanned 0 documents on 2026-11-19), so the trial also needs the sample corpus in dev. `eval/judge.py` stays until the owner picks a judge.

<a id="d-154"></a>
### D-154 🟢 AgentCore Evaluations is the judge to keep; the MCP server is later (Cursor and Kiro first); owner answers of 2026-11-25 late evening *(2026-11-25, owner; follows [D-153](#d-153))*
- **Judge.** Owner, after the trial (judge-trial-2026-11-25.md (deleted 2026-12-02; outcome recorded here)): "Okay, so I think agent core is good." AgentCore Evaluations stays; the Bedrock RAG evaluation job (Judge A) and `eval/judge.py` go (D-153: "after the comparison"). Owner: "I like AWS built-in things if possible." Open, with the plan in the handoff of 2026-11-25 18:14 (section 6): gate on built-in Faithfulness, Correctness and ResponseRelevance plus the exact `refused` flag; the built-in Refusal judge informs but does not gate (AWS: "Reporting inability due to ... missing data is NOT a refusal", so it scored our correct refusal 0); our custom judge stays only if a fault test shows the built-ins miss a fault. Not built yet.
- **MCP server.** Owner: the next piece of work after this is an MCP server that agents connect to; "the MCP isn't MVP right now". First clients: Cursor and Kiro. AgentCore Gateway or our own code with the MCP TypeScript SDK: undecided ("I'm not sure").
- **Feedback category.** Owner: "Accept them and Optional." Categories "Not factually correct", "Outdated", "Missing source", "Other"; the category is optional on thumbs-down. Ready to build test-first.
- **Denied topics.** Owner: "You draft them, I correct." A draft was written.
- **Golden set.** Owner: ignore it for now. The pass bars wait.
- **Backstage auth.** Owner: the auth module package name and the Backstage auth details are a to-do, not now. The owner described the company Backstage auth setup; it was recorded.
- **Cleanup.** Owner: "do the items from the handoffs cleanup list". Done: the `deploy-dev.sh` alert-email trap (the script now passes `OPS_ALERT_EMAIL` to CDK), and the AGENTS.md why-index (D-149, D-151 to D-154). Not done, by the earlier proposal: the `lane: "agentic"` rename (it changes the API contract; the owner can still ask for it).
- **Push.** Owner: "Push main".

<a id="d-155"></a>
### D-155 🟢 AgentCore built-in judges only (custom judge dropped), refusals graded by the exact `refused` flag; denied topics tried and removed, 1 block text with its own title; the `lane` value renamed to `answer`; feedback category built *(2026-11-25 night, owner; follows [D-154](#d-154))*

*Update 2026-11-30:* The trial details below record the original experiment. The final outcome is that denied topics were removed.

- **Denied topics removed.** Live in dev the 3 topics blocked fair process questions; `ApplyGuardrail` on the question alone reproduced each block. A wording tune on a temporary Classic guardrail (5 rounds, 39 questions plus a held-out set of 8) and a Standard-tier test (2 runs each) did not fix it: the best setup still blocked 4 of 18 fair questions plus 1 of 4 held-out ones (denied-topics-trial-2026-11-25.md (deleted 2026-12-02; outcome recorded here)). Owner chose "Remove all 3 topics", then "\"I can't help with this request.\"" as the block text; the title "Outside what I can answer" stays. Only question blocks remain (prompt attack, harmful content), so the output-block detection goes too. [ADR-0008](adr/0008-every-answer-passes-1-grounding-check-and-a-refusal-is-a-normal-reply.md) has an update. Not tried: topics on the answer side only, the first option if topics come back. The 2 temporary guardrails are deleted. **Deployed to dev 2026-11-26 00:01 UTC** (`./scripts/deploy-dev.sh`, `RagRetrievalStack` only; `RagIngestionStack` no changes). The query Lambda reads `IO_GUARDRAIL_VERSION` 5; `get-guardrail` on `rzgnr9f21sy2` version 5 shows `READY`, `topicPolicy` null, 5 content filters and `PROMPT_ATTACK` HIGH. `ApplyGuardrail --source INPUT` on version 5: the 5 formerly blocked fair questions each return `NONE`; a prompt-attack question returns `GUARDRAIL_INTERVENED` (`PROMPT_ATTACK`). Live `/query` (2 cap units): the prompt attack returns HTTP 200, `refused: true`, "I can't help with this request.", audit trace `guardrail-intervened/input` (trace `7afc1a7c-c3a1-42d9-bdc6-86e7d49cc25a`); "Who approves a new hire request?" passes the guardrail and refuses with audit trace `answerability` `NO_ANSWER`, because the dev corpus is empty (trace `93be2018-2ccd-41e7-9160-0baad3724c42`). All read 2026-11-26.
- **Refusal grading.** Owner chose "Exact flag gates". The golden set names the questions that must be refused, and the harness checks the API's `refused` flag exactly. `Builtin.Refusal` still runs and shows in the report as information only, never as a bar. Why: AWS says "Reporting inability due to ... missing data is NOT a refusal" (https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/prompt-templates-builtin.html, read 2026-11-25), so in the trial it scored our correct refusal 0.00 (judge-trial-2026-11-25.md (deleted 2026-12-02; outcome recorded here)).
- **Custom judge: dropped.** Owner rule: "Run A1; keep only if useful", so the custom judge `rag_grounded_answer` stays only if it catches a fault that the built-in judges miss. Fault test A1 (90 `Evaluate` calls, about 0.34 USD, estimate; judge-trial-2026-11-25.md (deleted 2026-12-02; outcome recorded here), section "Fault test (A1)"): built-in Faithfulness and Correctness score every fault 0.75 or lower and every correct answer 1.0, so they catch every fault when the Faithfulness bar is above 0.75. Owner: "Drop it". Only built-in judges remain; the Faithfulness bar must be above 0.75. Lesson for the golden set: an expected answer must name every fact that must be right, because Correctness passed a wrong flag name when the expected answer was only "async". **Built (A2):** `eval/builtin_judges.py` calls the 4 built-in judges per answered case (`python3 eval/score.py --judge agentcore`, env `EVAL_JUDGE`); `FAITHFULNESS_FAILS_AT = 0.75` in `eval/scoring.py` fails a case at 0.75 or lower; Correctness (with the expected answer) and ResponseRelevance gate only through a `judge` bar in `bars.json` (none yet); the Refusal label is information only. Removed: `eval/judge.py`, `eval/compare_judges.py` (with the Bedrock RAG evaluation job path), `rag_eval_record`, and `EvaluationTrialConstruct` with context `evalTrial`. The dev trial resources (bucket, job role, custom judge) go at the next dev deploy (owner yes). What AWS keeps after an on-demand `Evaluate` is not stated on the results page `[VERIFY]` (`docs/system/data-flow-inventory.md`).
- **Denied topics.** Owner accepted the draft: Legal Advice (question and answer), Financial Projections (question), Personnel Decisions (question), Classic tier. Owner chose "Accept; clearer block text", then "Same new text" for a blocked answer: every block of the input-output guardrail, of a question or of an answer, shows 1 new text: "I can't help with this request. For legal, financial or personnel questions, ask the legal, finance or HR team." `RetrieveAndGenerate` returns only `guardrailAction` (`INTERVENED` or `NONE`), not which policy blocked (https://docs.aws.amazon.com/bedrock/latest/APIReference/API_agent-runtime_RetrieveAndGenerate.html, read 2026-11-25), so the same text also shows for prompt-attack and harmful-content blocks. **Built:** `DENIED_TOPICS` and `topicPolicyConfig` on `InputOutputGuardrail` (tier follows `guardrailTier`); `toDraft` tells an output block by the exact blocked-output text, like the input block; both set `Evidence.guardrailBlocked`, and `AnswerPolicy.finalise` refuses with `GUARDRAIL_BLOCK_TEXT`. The contract, audit fields and trace names are unchanged. The version fingerprint covers the topics; owner: "Yes" to the fitness-test change, recorded as an [ADR-0008](adr/0008-every-answer-passes-1-grounding-check-and-a-refusal-is-a-normal-reply.md) amendment. `[VERIFY]` at the dev deploy: `RetrieveAndGenerate` returns exactly the blocked-output text on an output block, and the input check does not block the "must still pass" questions on retrieved HR text. The golden-set cases wait for the golden set.
- **Blocked-answer title.** Owner: "Give blocked answers their own title". **Built:** a refusal whose answer text equals the block text shows the title "Outside what I can answer" (orchestrator's wording, owner can change it); every other refusal keeps "Couldn't find a grounded answer" (`frontend/packages/rag-chat-core/src/answer-view.ts`). The response has no "blocked" field, so the text is the signal: `contracts/query-response.contract.json` `guardrailBlockText`, pinned by `tests/guardrail-block-text-contract.test.ts` and `frontend/packages/rag-chat-core/test/contract.test.ts`.
- **Dev deploy and live checks (2026-11-25, 19:25 to 19:31 UTC; owner: "Deploy + live checks").** The preview showed only the expected changes: the judge-trial resources deleted (bucket with its files, job role, custom judge, the auto-delete helper), the input-output guardrail with the topics and a replaced guardrail version (now `4`), the query Lambda, the dashboard's guardrail widget, the breaker note and the kill-switch alarm description. `RagRetrievalStack` deployed in 58 s; `RagIngestionStack` had no changes. Live, 22 cap units (counter `count#2026-11-25` 17 to 39 of 40): the API answers with `lane: "answer"`; must-block 6/6 blocked; must-pass 5/7, with 2 false positives; the 9 golden cases pass, and the built-in judges score all 7 answered cases Faithfulness 1.0 (judge-trial-2026-11-25.md (deleted 2026-12-02; outcome recorded here), "Live run"). **Finding: the topic wording over-blocks.** "Who do I contact in the legal team to review a contract?", "How does the promotion process work for engineers?" and golden case r2 "what was Meridian's Q3 revenue in dollars?" were blocked; `ApplyGuardrail` on the question alone gives the same topic, so the question text triggers it. Open: the owner decides the fix.
- **Parallel builds.** Owner: "Yes" to subagent worktrees under `.claude/worktrees/`, so builds can run at the same time; the orchestrator merges them 1 at a time, with `/verify` after each merge.
- **`lane` rename.** Owner chose "Rename it now", new value `"answer"` (the glossary term "Answer lane", `CONTEXT.md`). Since [D-53](#d-53) every question takes 1 path, and no answer path runs an agentic loop ([D-142](#d-142)), so the value `agentic` misnames it. A breaking contract change: API, frontend and Backstage plugin. **Built:** `TIERS`, the classifier, the contract `lanes` and `reachableLanes`, the client `RAG_LANES` (`laneLabel('answer')` is "Answer"), tests, fixtures, `CONTEXT.md` and live docs. The audit field `tier` and the `QueriesByTier` metric dimension now carry `answer`; the dashboard widget uses `SEARCH`, so it needs no change. Comments, the kill-switch alarm description and the breaker's SNS note say "answer-lane". Not renamed: the method `authorizeAgenticCall` (cost guard port and adapters), a separate change if wanted.
- **Feedback category (built).** `POST /feedback` takes an optional `category`, 1 of 4 keys (`not-factually-correct`, `outdated`, `missing-source`, `other`), only with verdict `down`; any other value, or a category on `up`, is a 400. Pinned in `contracts/query-response.contract.json` (`feedbackCategories`) by `tests/feedback-category-contract.test.ts` and `frontend/packages/rag-chat-core/test/contract.test.ts`. DynamoDB stores it beside the comment with the same 30-day TTL. The thumbs-down form shows "Category (optional)" with the owner's 4 labels. The feedback email is not built; its design must show the category. Checks: `pnpm run check` 998 tests (96 files), ingestion 293, eval 49, `mkdocs build --strict` exit 0, frontend line exit 0, `backstage:check` exit 0.

<a id="d-156"></a>
### D-156 🟢 The grounding check gets each distinct passage text once *(2026-11-25 late, owner approved review row KB-4)*
- **Change.** `AnswerPolicy.finalise` builds `evidenceText` from the distinct passage texts, in first-seen order (`src/modules/answering/answer-policy.ts`). The passages, the citations and the decision rule stay the same; `finalise` is still the only gate (rule 5, [D-49](#d-49)).
- **Why.** `RetrieveAndGenerate` repeats a reference once per citation span, and `src/adapters/bedrock/s3-vectors-retrieval.ts:201-208` keeps every repeat as a new passage. The contextual grounding check bills text units and has a quota (106 units/s, `docs/research/scalability-review-2026-11-25.md`, KB-4).
- **Key.** Exact text, not source plus text: the check reads only the text, so the same text from 2 documents adds no support. Different text is never merged.
- **Test.** `answer-policy.test.ts`, "sends each distinct passage text to the grounding check once": failed first (`expected 'p0\np1\np0' to be 'p0\np1'`), then passed. Deployed to dev 2026-11-26 00:01 UTC with [D-155](#d-155)'s deploy. Not exercised live: the dev corpus is empty, so no answer reached the grounding check. `[VERIFY]` the unit saving on real answers after the first ingest.

<a id="d-157"></a>
### D-157 🟢 Review follow-ups without AWS: M5 closed as designed, M7 already covered, KB-1 needs no change, M9 declined, frontend doc fixes *(2026-11-25 late, owner; review rows KB-1, FE-1 to FE-3; amends nothing)*
- **M5 closed as designed (owner: "Close as designed").** A scope that cannot be listed keeps its documents and sets only `partial: true` on the source watermark (`ingestion/common/lease.py:107`). `updatedAt` and `stale` ignore the scope's age (`src/adapters/dynamo/dynamo-freshness-gate.ts:99-121`), as [D-74](#d-74) and `docs/RUNBOOK.md` ("Its old text keeps answering with `stale: false`") state. The signals are `index.partial` and the `StaleProjects-<source>` alarm. Alternatives declined: an `oldestStaleSince` watermark field (changes `contracts/source-record.contract.json` and the `updatedAt`/`stale` definitions in `contracts/query-response.contract.json`), and `stale` set from `partial` (every quarantine would read stale, and the age is lost).
- **M7 already covered.** CDK wraps `modelArn` and `answerabilityModelArn` in a tagged application inference profile (`infra/retrieval-stack.ts:61-63`, [D-107](#d-107)), and `deploy:review` refuses while the `project` cost tag is not Active ([D-146](#d-146)).
- **M9 declined (owner, 2026-11-25: "All the gitlab repos are private obviously. Its a company gitlab account so no alerts on private if the token has access").** The allowlist and the token's read access are the gate (rule 7). Every company project is private, so a warning on `visibility` private would fire for every project on every run. A project the token cannot read already goes stale and raises `StaleProjectAlarm` ([D-74](#d-74)). History: the owner first chose "Warn only", then "Log only, no alarm"; that log line was built in `e8aa8e4` and removed in the next commit.
- **KB-1 needs no change.** Without the `generationMaxTokens` context, CDK sets 800 in every environment (`DEFAULT_GENERATION_MAX_TOKENS`, `infra/config.ts:147`, `:162`; since `d1cd457`, [D-57](#d-57)). The `production.json` key is `generationMaxOutput` (`infra/deployment-config.ts:43-45`). The review page now says so.
- **FE-1 to FE-3 (docs only).** Plugin README: a compatibility box (Backstage `core-components` `^0.18.10`, `core-plugin-api` `^1.12.6`; legacy frontend system only; tested with React 18.3, peer range `^17 || ^18`). Frontend README: prerequisites (Node 24 from `.nvmrc`, pnpm at the `packageManager` version, `pnpm install --frozen-lockfile`). `frontend/package.json` `engines.node` `>=20` becomes `>=24`, as the root. 3 stale comments fixed (`.gitlab-ci.yml` "npm workspaces", "footer metadata" in `RagChat.tsx` after [D-119](#d-119), the `/rag` route example in `routes.ts`).

<a id="d-158"></a>
### D-158 🟢 Production needs at least 1 text source, not both *(2026-11-25 late, owner: "At least 1 source")*
- **Change.** `assertDeployableProductionConfig` (`infra/deployment-config.ts`) accepts GitLab only, Confluence only, or both. A source is configured (list and real URL) or unset (empty list and placeholder URL). A half-configured source still fails; with no source, both messages are reported.
- **Evidence that 1 source works.** `infra/ingestion-stack.ts` derives `freshnessSources` and the sync branches from the non-empty lists only. A dev-context synth of each case gave `FRESHNESS_REQUIRED_SOURCES` `gitlab`, `confluence` or `gitlab,confluence` on the query Lambda, so an unset source never makes the index read stale. The unset source keeps its idle exporter, data source and alarms (missing data reads as not breaching, `infra/constructs/ops-alarm.ts`). A production-context synth was not run: the local guard allows it only in CI.
- **Tests.** `tests/deployment-config.test.ts`, "production needs at least 1 text source": 5 tests; GitLab only and Confluence only failed first. **Docs.** `DEPLOYER.md` section 2 items 2 and 3, the settings list, and the sync step.

<a id="d-159"></a>
### D-159 🟢 The kill switch has its own title, "Service paused" *(2026-11-25 late, owner: "Own title")*
- **Change.** `errorTitle` (`frontend/packages/rag-chat-core/src/types.ts`) returns "Service paused" for `cost/kill-switch`; `errorTone` moves it from `budget` to `paused`. "Daily limit reached" stays for `cost/over-cap` only.
- **Why.** The UI showed "Daily limit reached" above the API message "This service has been paused by an operator..." (`src/modules/serving/handler.ts`). The kill switch does not reset at midnight: an operator, or the budget breaker at 100 % of the monthly budget, turns it on, and it stays on until an operator resets it. The `budget` tone means "it resets", which is false here.
- **Test change.** `contract.test.ts` expected tone `budget` for the kill switch; that assertion encoded the old choice and now expects `paused`. New tests failed first.

<a id="d-161"></a>
### D-161 🟢 Docs site: 1 reading path, user journeys, readable diagrams, no grey backgrounds *(2026-11-25 late, owner; structure review fixes 1-4, 6, 11-13 built, 5, 7-10, 14 open)*
- **Owner answers.** Apply structure fixes 1-14, no file renames; plane 3 is named "Query pipeline" everywhere (glossary `CONTEXT.md`; "retrieval strategy" moves to its _Avoid_ list); show the real glossary on the site; diagrams "Redraw to fit"; "Make sure there is no grey background".
- **Built.** New page `docs/system/journeys.md` (employee, content owner, deployer and owner; each step cites its code). Home page: a "Who are you?" table per reader and a plain-words diagram; the duplicate page list and the old target table removed. Nav: 8 sections (Understand it, How it works, Reference, Deploy, Operate, Decide, Plans, Dated records); ADRs labelled by title. Glossary: `docs/CONTEXT.md` includes the root file with `pymdownx.snippets` (pymdown-extensions was already installed). System map: a "Planes, paths and stages" table. RUNBOOK: an "Alarm fired? Start here" box. Stale facts: decision-log range, the dev account id in `failure-modes.md`.
- **Diagrams.** 26 Mermaid blocks became 89 parts (no node, edge or label text changed); the smallest render scale went from 0.09 to 0.72 at a 1400 px window. Grey removed site-wide in `docs/stylesheets/extra.css`: the card background, the subgraph fill (Material's `--md-default-fg-color--lightest`) and the dark edge-label boxes (`--md-mermaid-label-bg-color`). Slides: 5 grey fills became white with a border; the chat screenshot on slide 8 still shows the UI's own grey answer panel.
- **Part B built (same evening).** 1 set of plane names (glossary); `01_architecture.md` opens with the 4-plane picture; duplicate diagrams and term lists removed; `02_architecture_diagrams.md` keeps only the sync machines, generation seam, cost, deploy checks and planned work, with a "moved" table; `system/diagrams.md` opens with a reading order and a "which view answers which question" table; the journeys cite file plus symbol (no line numbers) and are split into 1 page per journey (`journey-employee.md`, `journey-content-owner.md`, `journey-deployer-owner.md`). A doc review fixed about 25 false statements (D-158, related links, D-155 leftovers, eval requirements, invocation logging, Bruno block text) and a writing pass split long sentences; the AWS picture cards are white.
- **Still open.** In light mode the coloured journey nodes show dark text on a dark fill; the home and system-map "Flow" diagrams render too small.
- **Checks.** 97 of 97 docs Mermaid blocks parse with the vendored Mermaid 11.16.0; `mkdocs build --strict` 0 warnings; screenshots viewed in light and dark.

<a id="d-162"></a>
### D-162 🟢 The MCP server is built on AgentCore Gateway *(2026-11-26, owner; settles the "Gateway or our own code" question of [D-154](#d-154))*
- **Owner.** "We decide on the gateway." Of the 2 ways in [D-152](#d-152), the MCP server uses way 1: Amazon Bedrock AgentCore Gateway with an API Gateway stage target that calls our `POST /query`. We write the tool definition; AWS runs the MCP endpoint.
- **Effect.** Every agent answer passes the same grounding check, PII masking, daily cap and audit record as the chat. First clients: Cursor and Kiro ([D-154](#d-154)). It stays the next piece of work, not MVP. Nothing is built yet.
- **AgentCore today.** Only AgentCore Evaluations, offline (`eval/score.py --judge agentcore`; [D-154](#d-154), [D-155](#d-155)). No AgentCore resource is deployed.
- **Open.** `[VERIFY]` that the company counts a Gateway-hosted MCP server as "our own" ([D-152](#d-152)).

<a id="d-163"></a>
### D-163 🟢 Citations link to the page URL; live seam tests of 2026-11-26 *(2026-11-26, owner asked to "test as much as we can"; record: the live proof of 2026-11-26, since deleted)*
- **Seam tests.** 63 live checks in dev, 57 pass: API edge, answer path, pause/kill switch/cap (none charge the cap), related links from an exact row, the ExportAll failure path on the 401 token (lock taken and released, email, alarm, source left stale), Bruno 22 of 22. Every changed state was restored and read back.
- **Fixed (D2).** Citations carried `s3://` URIs, so the chat showed titles with no link and a cited page could repeat under Related pages. `toPassage` (`src/adapters/bedrock/knowledge-base-retrieval.ts`) now takes `sourceUri` from the metadata `url` (the page URL), else the S3 location; `key` stays the S3 object key. Tests failed first (3), then passed. Audit `citedUris` now holds page URLs.
- **Corrected (D3).** An over-cap metadata file does not fail the whole ingestion job: 36 keys fail that 1 document and `KbIngestionFailure` alarms; a metadata file over 1 KB is skipped silently (0 failed, no alarm). `AGENTS.md` updated. The exporter quarantines at 921 bytes and 30 keys, so it stays under both.
- **Noted.** D1: Bruno `dev` environment now has the dev URL. D4: restoring an older S3 object version is not reindexed; upload the file again. D6: the local standalone harness cannot call the dev API from a browser (no trusted origins, no OPTIONS route). D5: output PII masking not shown live (that answer was refused by grounding, score 0.47) `[VERIFY]`. A reused idempotency key charges the cap again (by design); a manually set kill switch raises no alarm.
- **Deployed to dev 2026-11-26 00:38 UTC** (query Lambda only). Live: a citation carries `https://gitlab.example.com/meridian/handbook/-/blob/main/runbooks/incident-response.md`; the UI shows citation cards as links and Related pages without the cited page. Seen once right after the deploy: "How do I roll back a bad deployment?" was refused by grounding (score 0.58, threshold 0.7) although it passed before; the draft text varies run to run. Measure the refusal rate with the golden set before changing the threshold `[VERIFY]`.

<a id="d-164"></a>
### D-164 🟢 Query role: foundation models in 6 EU Regions, DynamoDB without Scan or Query; output filters stay NONE *(2026-11-26, owner cleared review items 1 and 2; owner decision on item 4)*
- **Model ARNs.** The query role granted `arn:aws:bedrock:*::foundation-model/*`. It now grants the 6 Regions the `eu.` inference profiles route to: eu-north-1, eu-west-3, eu-south-1, eu-south-2, eu-west-1 and eu-central-1. 1 constant, `EU_INFERENCE_REGIONS` in `infra/config.ts`, next to `assertEuModelArn`, defines them. The construct derives the ARNs from it.
- **Live check.** `ListInferenceProfiles` (SYSTEM_DEFINED, eu-west-1, 2026-11-26): the widest `eu.` profile set is exactly these 6 Regions (the Claude 4.5 and later profiles, Cohere Embed v4). No `eu.` profile routes to another Region.
- **DynamoDB.** The query Lambda calls only `BatchGetCommand` on the exact and freshness tables, and `GetCommand` and `UpdateCommand` on the cost table. `grantReadData` and `grantReadWriteData` also granted `Scan` and `Query`. Explicit statements replace them: `BatchGetItem` on the 2 read tables, `GetItem` and `UpdateItem` on the cost table (D-138).
- **Test.** `tests/fitness/query-api-iam.fitness.test.ts` fails if a foundation-model ARN has a `*` Region, if the Regions differ from the constant, or if `dynamodb:Scan` or `dynamodb:Query` appears. `tests/model-config.test.ts` now expects 1 ARN per Region.
- **Output content filters stay NONE (owner decision).** [D-99](#d-99) set them to NONE; [D-125](#d-125) changed only the input filters. Rejected alternative: MEDIUM on output, because it can block a correct answer that quotes, for example, a security-incident page. Answers come only from approved pages and pass the grounding check ([D-49](#d-49)).
- **Open.** Whether the caller needs the embedding model for `Retrieve` [verified 2026-12-03: no, the documented caller policy for `Retrieve` is `bedrock:Retrieve` on the knowledge base, https://docs.aws.amazon.com/bedrock/latest/userguide/knowledge-base-prereq-permissions-general.html; the knowledge base service role calls the embedding model]; the eu-west-1 foundation-model grant keeps the current coverage. Not deployed: the deployer runs the dev smoke test.


<a id="d-165"></a>
### D-165 🟢 A truncated GitLab compare walks the tree; the compare cap stays below GitLab's file limit *(2026-11-26, owner cleared review item M4)*
- **Finding.** M4 said a compare cut at GitLab's diff limit could lose changes and deletions without `compare_timeout`.
- **Docs.** The compare API page says `compare_timeout` means "the comparison exceeded size limits or timed out" and "The `diffs` array might be incomplete" ([GitLab repositories API](https://docs.gitlab.com/api/repositories/), read 2026-11-26). It does not say that a cut at the file limit sets the flag `[VERIFY]`. "Maximum diff files" is 1000 by default and 3000 at most, and GitLab.com does not let you change it ([GitLab diff limits](https://docs.gitlab.com/administration/diff_limits/), read 2026-11-26).
- **Decision.** The adapter already walks the tree when a compare lists more than `COMPARE_MAX_PATHS` (500) paths. 500 is below the default limit of 1000, so the adapter never trusts a cut list. No behaviour changes.
- **Built.** The constant `GITLAB_DIFF_FILES_LIMIT` (1000) in `ingestion/gitlab_export/adapter.py`. 2 tests in `ingestion/tests/test_change_only_sync.py`: a 1000-path compare without the flag walks the tree and tombstones the deleted file; `COMPARE_MAX_PATHS` stays below the limit. A mutation (`COMPARE_MAX_PATHS = 5000`) makes both tests fail.
- **Residual risk.** A self-managed admin who sets "Maximum diff files" to 500 or less can still cause a silent cut. The adapter cannot detect it. Keep the GitLab limit at its default, or lower `COMPARE_MAX_PATHS` to match.

<a id="d-166"></a>
### D-166 🟡 Front-matter identifiers go into the KB metadata file as a filterable list *(2026-11-26, owner cleared the code part; the live test waits for real GitLab data)*
- **Built.** The GitLab metadata file gets an `identifiers` attribute of type `STRING_LIST` (`build_metadata`, `ingestion/gitlab_export/content.py`; `typed_attributes`, `ingestion/common/metadata.py`). Each element is `Identifier.key` (`kind#value`), the same key the exact table uses. Both come from 1 parser, `parse_identifiers`.
- **Limits.** At most 10 identifiers, in front-matter order: Bedrock `stringListValue` takes 1 to 10 items ([MetadataAttributeValue](https://docs.aws.amazon.com/bedrock/latest/APIReference/API_agent_MetadataAttributeValue.html), read 2026-11-26). A document with no identifiers gets no key. The metadata budget wins: the builder drops identifiers from the end until the metadata file is at most 921 bytes, so identifiers never quarantine a document. The attribute costs 1 key and 67 bytes, plus each identifier's length plus 3.
- **One-way door kept.** `NON_FILTERABLE_METADATA_KEYS` (`infra/constructs/s3-vectors-kb-construct.ts`) does not change. A key the list does not name is filterable ([S3 Vectors metadata filtering](https://docs.aws.amazon.com/AmazonS3/latest/userguide/s3-vectors-metadata-filtering.html), read 2026-11-26). A new test pins the list.
- **Unchanged.** The query path and the exact table. The exact table still gets every identifier; it indexes an identifier only when exactly 1 eligible document owns it. A future filter must AND `deprecated` with `identifiers`.
- **After deploy.** The next sync rewrites the metadata file of each document that declares identifiers, and those documents re-embed once. Other metadata files keep the same bytes.
- **Open `[VERIFY]`.** (1) A `STRING_LIST` metadata attribute ingests through the KB on S3 Vectors: documented, but only `STRING`, `NUMBER` and `BOOLEAN` are live-proven here. Watch `KbIngestionFailure` after the deploy. (2) Whether the 35-key cap counts a list as 1 key. (3) Whether a KB `equals` filter matches a list element. (4) The index is still `ENHANCED`. The live test over 10 identifier fixtures settles (1), (3) and (4).
- **Tests.** `ingestion/tests/test_metadata_identifiers.py` (9 tests).

<a id="d-167"></a>
### D-167 🟡 A thumbs-down sends an email through the FeedbackTable stream, at most 25 a day *(2026-11-26, owner decisions: email only, thumbs-down only, `OpsAlerts`, cap 25, counter in `CostTable`, `@aws-sdk/client-sns` approved; not deployed)*
- **Built.** `FeedbackTable` gets a `NEW_AND_OLD_IMAGES` stream. `FeedbackNotifyFn` (`infra/constructs/feedback-notify-construct.ts`) reads it: filter `verdict = down`, batch 25, window 300 s, 2 retries, `LATEST`, failed batches to `FeedbackNotifyFailureQueue`. The pure logic is `src/modules/serving/feedback-notify.ts`; the adapters are in `src/adapters/{notify,sns,dynamo}/`; the entry has its own composition root and does not touch the query Lambda or its env contract (D-104).
- **Behaviour.** A change whose old image was already `down` sends nothing. 1 conditional `UpdateItem` on `pk = notify-cap#<UTC date>` (ttl 2 days) allows 25 emails a UTC day; the first refusal sends 1 closing line, then nothing until 00:00 UTC. 1 message per batch to `OpsAlerts` with the attribute `source = feedback`. The subject has only the count; the body has up to 5 reports with `traceId`, `category` and `comment`. Never `sourceIp` or the question.
- **Why the counter is in `CostTable`.** The `FeedbackTable` key is the traceId, which any caller of the public `/feedback` route chooses (ADR-0019), so a caller could overwrite a counter there. Only our code writes `CostTable` keys, and an IAM `dynamodb:LeadingKeys` condition limits the notifier to `notify-cap#*`.
- **Evidence.** CloudFormation `StreamSpecification`: "Update requires: No interruption". The synthesized template keeps `FeedbackTable`'s logical id and changes only `StreamSpecification`. The ops topic reuses the existing ingestion export: no new export.
- **Alternatives.** A: the `/feedback` handler publishes (adds a failure mode to a public endpoint, no digest). C: EventBridge Pipes to SNS (no cap, no repeat skip, no `source` attribute). A separate topic (owner chose `OpsAlerts`, D-124). The counter in `FeedbackTable` (a caller can collide with it). The ops topic as failure destination (emails raw invocation metadata).
- **Cost.** 1 new dependency, `@aws-sdk/client-sns`. 25 emails a day is at most 775 a month. A failed publish that retries uses 1 cap slot per attempt.
- **Alarm.** `FeedbackNotifyErrorsAlarm` (31 alarms). **Open `[VERIFY]` in dev:** `cdk diff` shows `FeedbackTable` updated, not replaced; 1 thumbs-down gives 1 email in about 6 minutes.

<a id="d-168"></a>
### D-168 🟢 CI installs pnpm with Corepack and a pinned hash; the review artifact binds the templates *(2026-11-26, owner decisions on review items M8 (a) and (c); supersedes the "no Corepack" part of [D-46](#d-46))*
- **M8 (a).** `.gitlab-ci.yml` piped the pnpm installer to `sh` in jobs that hold production credentials. `.pnpm-setup` now runs `corepack enable`. `packageManager` in `package.json` and `frontend/package.json` pins `pnpm@12.11.2+sha512.<hex>`; the hex is `npm view pnpm@12.11.2 dist.integrity` (base64) as hex. Corepack refuses a tarball that does not match: a local test with a corrupted hash failed ([Corepack README](https://github.com/nodejs/corepack/blob/main/README.md), read 2026-11-26). No downloaded script runs in a shell. The runner needs `registry.npmjs.org`, no longer `get.pnpm.io`.
- **Node 25.** Node 25 no longer ships Corepack ([Node.js Corepack docs](https://nodejs.org/docs/latest-v24.x/api/corepack.html), read 2026-11-26). When the CI image moves past Node 24, install Corepack as a pinned package.
- **Laptops.** `scripts/doctor.sh` strips the `+sha512` suffix before it compares versions; its fix hint stays the standalone installer (owner, 2026-11-26).
- **M8 (c).** The review artifact holds `templatesSha256`: SHA-256 over the sorted top-level `*.template.json` files in `cdk.out`, each as name plus the file's SHA-256 (`templatesSha256`, `scripts/deploy-production.ts`). Asset folders stay out, because each template names its assets by content hash. The deploy job synthesizes again and refuses on a mismatch with "the synthesized templates differ from the reviewed templates". Fix: run the review job again.
- **Determinism.** 2 local synths of the same commit gave the same hash for both stacks (2026-11-26). Same check in CI `[VERIFY]` (first real pipeline run).
- **Tests.** `tests/toolchain-pnpm.test.ts` requires the hash in `packageManager` and forbids `curl | sh` in CI. `tests/deploy-production.test.ts` covers the hash and the refusal.
- **Not here.** M8 (b) became its own work item (branch preview stacks).

<a id="d-169"></a>
### D-169 🟡 The REST API is REGIONAL and accepts TLS 1.2 or 1.3 only *(2026-11-26, owner decisions "TLS 1.2 + REGIONAL" and "Enhanced + BASIC"; dev proof open)*
- **Problem.** Live dev API `<api-id>` (`GetRestApis`, 2026-11-26): `EDGE`, `securityPolicy: TLS_1_0`. It accepts TLS 1.0 and 1.1, and an edge endpoint can end the caller's TLS at a CloudFront location outside the EU.
- **Decision.** `RestApi` in `infra/constructs/query-api-construct.ts`: `endpointTypes: [REGIONAL]`, and through `CfnRestApi` (`RestApiProps` in `aws-cdk-lib` 2.277.0 has no such prop) `securityPolicy: SecurityPolicy_TLS13_1_2_2021_06` and `endpointAccessMode: BASIC`. The latest deployment's logical id is salted with these values, so the stage redeploys when they change. `tests/fitness/query-api.fitness.test.ts` pins all 3.
- **Why the enhanced policy.** AWS: "You can't update the security policy for an API from `TLS_1_0` to `TLS_1_2`" ([security policies](https://docs.aws.amazon.com/apigateway/latest/developerguide/apigateway-security-policies.html), read 2026-11-26). `SecurityPolicy_TLS13_1_2_2021_06` accepts TLS 1.3 and 1.2 with the same ciphers as `TLS_1_2` ([supported policies](https://docs.aws.amazon.com/apigateway/latest/developerguide/apigateway-security-policies-list.html), read 2026-11-26). An enhanced policy needs an endpoint access mode. `BASIC` adds no host checks; `STRICT` adds SNI host matching and blocks a later endpoint-type change.
- **Alternatives.** Keep `EDGE`: rejected, an edge API cannot carry the legacy `TLS_1_2` and keeps the CloudFront hop. Legacy `TLS_1_2`: rejected, the dev API would need replacing (new id and URL). `STRICT`: rejected for now (owner chose `BASIC`); it can follow after the access logs are checked.
- **Effect.** `EndpointConfiguration`, `SecurityPolicy` and `EndpointAccessMode` update without interruption (CloudFormation `AWS::ApiGateway::RestApi`). A policy change takes about 15 minutes; the API answers meanwhile. TLS 1.0 and 1.1 clients fail. `DEPLOYER.md` step 9 tells the deployer to read the URL again and update Backstage if it differs.
- **Open `[VERIFY]` in dev.** The update applies in place; the URL stays (same API id); the stage serves the new settings; the query Lambda and the Backstage plugin do not depend on header-name casing (edge capitalises header names, Regional passes them as sent). [verified 2026-12-03: in place: see the amendment below (both deploys ran, D-180); live dev reads `REGIONAL`, `SecurityPolicy_TLS13_1_2_2021_06`, `BASIC`; the query Lambda reads headers case-insensitively (`header`, `src/implementations/serving/lambda-handler.ts:216`). Still open: the same URL, because the dev API was created again on 2026-12-02]
- **Amendment (2026-11-26): 2 deploys for an existing EDGE API.** The first dev deploy failed on `QueryApi3105FA8D`: "Unable to update the endpoint type. Update security policy with endpoint access mode first and try again. Use BASIC mode for updating endpoint type." The rollback then failed with "Endpoint access mode is not supported for this security policy". `SecurityPolicy_TLS13_1_2_2021_06` is listed only for Regional and private APIs, not for edge-optimized ones ([supported policies](https://docs.aws.amazon.com/apigateway/latest/developerguide/apigateway-security-policies-list.html), read 2026-11-26), so it cannot be set while the API is still `EDGE`. Each step of the fix is one documented call: an endpoint-type change alone ([change endpoint type](https://docs.aws.amazon.com/apigateway/latest/developerguide/apigateway-api-migration.html)), then a legacy-to-enhanced policy change with `BASIC` ([change a security policy](https://docs.aws.amazon.com/apigateway/latest/developerguide/apigateway-security-policies-update.html)). Context `queryApiMigration=regional-first` (`parseQueryApiMigration`, `infra/config.ts`) is deploy 1: `REGIONAL`, no `SecurityPolicy`, no `EndpointAccessMode`. Deploy 2 has no flag and sets the end state. A new API (production) is created with the end state in 1 deploy, and `deployment/production.json` cannot carry the flag (exact context keys). The dev preflight (`scripts/deploy-dev.sh`, check 4d) reads the live API: it fails on an `EDGE` API without the flag and on the flag with an enhanced policy. Tests: `tests/query-api-transport-migration.test.ts`, `tests/deploy-preflight-cli.test.ts`. That API Gateway accepts the type-only change on a `TLS_1_0` API (deploy 1) was open; [verified 2026-12-03: the next sentence] **Proven in dev, 2026-11-26 ([D-180](#d-180)):** both deploys ran; the API is `REGIONAL`, `SecurityPolicy_TLS13_1_2_2021_06`, `BASIC`.

<a id="d-170"></a>
### D-170 🟢 `contextUsagePercent` stays as it is; review item L1 closed as out of date *(2026-11-26, owner accepted the recommendation)*
- **Finding.** L1 said `contextUsagePercent` is about 100 % by construction, because only cited passages are counted.
- **Live evidence.** `/rag/audit-retrieval`, last 30 days, 120 answers (Logs Insights, 2026-11-26): 0 % x60, 100 % x36, 50 % x17, 67 % x5, 75 % x2. The field varies.
- **What it measures.** The share of retrieved passages that the answer cites, 0 to 100 (`contextUsagePercent`, `src/modules/serving/handler.ts`). `docs/system/architecture.md`, FR-ANS-06, NFR-OBS-08 and `docs/RUNBOOK.md` already say "cited ÷ retrieved passages".
- **Decision.** Keep the name and the field. Rejected: a rename (it breaks the public response contract, the Backstage plugin and the dashboard for little gain); dropping it (it is the one per-answer signal for a breadth or ranking problem, RUNBOOK).

<a id="d-171"></a>
### D-171 🟢 A saved Logs Insights query lists the questions the corpus cannot answer *(2026-11-26, owner decisions)*
- **Built.** `UnansweredQuestionsQuery`, a `QueryDefinition` in `ObservabilityConstruct` (`infra/constructs/observability-construct.ts`) on the audit log group `/rag/audit-retrieval`. It filters `outcome = 'refused'` and `trace.0.type in ['no-evidence', 'answerability']`, groups by `tolower(trim(queryText))`, and shows `asks` and `lastAsked`, sorted by `asks` desc, limit 100. A saved query keeps no time range, so its name says "run for 7 days".
- **Names checked in `src/`.** `no-evidence` (`converse-generation.ts`, `s3-vectors-retrieval.ts`) and `answerability` (`bedrock-answerability.ts`) exist. `rag-no-references` does not: D-108 renamed it to `no-evidence` on all engines, so the filter omits it. `guardrail-intervened/*` stays out on purpose: those are blocks, not gaps.
- **Privacy.** The result shows question text, so it is read only in the CloudWatch console. No dashboard widget, export, email or new IAM (D-167; 1-month retention).
- **Use.** The RAG service owner runs it every Monday (`docs/RUNBOOK.md`). It is also the early signal for D-142: refused multi-part questions.
- **Test.** `tests/unanswered-questions-query.test.ts`.

<a id="d-172"></a>
### D-172 🟡 A script drafts golden-set candidates; the owner approves each case *(2026-11-26, owner decisions on the drafting script: Python and boto3, a separate output file, env `DRAFT_MODEL_ARN` with an `eu.` profile only, local corpus folder, 2 passes; research B1; cost recorded from a dev run)*

*Update 2026-11-30:* The harvested-query gate described below was removed by [D-184](#d-184) and [D-213](#d-213).

- **Built.** `eval/draft_golden_set.py` reads the `*.md` pages of a local folder (`--corpus`, default `sample-corpus/`). It skips the metadata files (`*.metadata.json`), the root `README.md` (in `sample-corpus/` it describes the test corpus, not employee knowledge) and deprecated pages (the deprecated filter hides them, so a case citing one can only fail). The source path is the path from the corpus root, like `expectSource`. Identifiers come from the metadata file (`kind#value`, D-166), else from the front matter.
- **Passes.** 1 Converse call per page drafts a factual candidate, plus an exact-identifier candidate when the page declares an identifier. 1 call per random page pair (`--pairs`, default 5) drafts a comparison or multi-part candidate that needs both pages (the D-142 evidence cases). 1 critique call per candidate checks: answerable from the cited page(s), 1 clear answer, not trivial. A candidate whose `expectAnswerContains` is not literally on its page is dropped without the critique call. `--seed` repeats the sample; `--pages` caps it.
- **Output.** A separate file, default `evaluation-set-candidates.md` in the repository root, header `Status: draft, not approved`, the case-table shape of the reviewed draft plus `verdict` and `critique`. Every candidate stays: keeps first, drops last, each with a 1-line reason. The script refuses to write the reviewed draft or `golden_set.json`.
- **Model.** Configuration (rule 2): env `DRAFT_MODEL_ARN`, refused unless it is an `eu.` inference profile ARN or id (rule 1, the shape of `assertEuModelArn`, but `eu.` only). The owner chose the `eu.` Haiku 4.5 profile over the cheaper Claude 3 Haiku (draft quality); no model id is in the code.
- **Replies.** The prompts demand JSON only. The parser accepts a bare JSON object or 1 in a ``` fence, nothing else. An unparseable reply is skipped and counted, with no retry; a critique that does not parse marks the candidate `drop`. The run prints the summed Converse `usage` tokens; no prices are in code.
- **Approval.** Drafts are seeds (`eval/AGENTS.md`). The owner approves each case before it enters `golden_set.json`. Synthetic cases never replace harvested real questions: `eval/general-use-gate.mjs` requires `caseSet.kind === 'harvested-real-queries'`.
- **Why not native.** Bedrock evaluation jobs and AgentCore Evaluations score a dataset; they need one with ground truth first. No AWS service writes it (research A6). It runs offline, outside D-142.
- **Tests.** `eval/tests/test_draft_golden_set.py` (fake Converse client, no AWS): the `eu.` guard, the protected paths, the prompts, the strict parser with malformed replies, sampling by seed, the end-to-end file.
- **Cost (live dev run, 2026-11-26).** Owner chose Haiku 4.5 (`eu.anthropic.claude-haiku-4-5-20251001-v1:0`). On `sample-corpus/` (9 pages, 5 pairs): 20 candidates (14 keep, 6 drop), 0 unparseable replies, 24,399 input and 2,883 output tokens, about 0.04 USD at 1 and 5 USD per million tokens (Marketplace billing; no Haiku row in the AmazonBedrock price list for eu-west-1). [verified 2026-12-03: corrected, the AWS Price List API holds Haiku 4.5 under `AmazonBedrockFoundationModels`; eu-west-1 on-demand is 1.10 USD input and 5.50 USD output per million tokens (usage types `EU-MP:EU_InputTokenCount-Units`, `EU-MP:EU_OutputTokenCount-Units`), 1.00 and 5.00 only with the Global profile; the run still costs about 0.04 USD] Scaled to 300 pages: about 1.3 USD (research estimate 4 USD).

<a id="d-173"></a>
### D-173 🟢 Docs sweep: rule 3 names 2 composition roots, the dev cap is 10 by default, 1 home per duplicate *(2026-11-26, owner decisions after the read-only docs sweep; no code change)*
- **Problem.** A sweep of the docs found drift after D-167 (the feedback email), D-163, D-169 and D-172. Four of the findings needed an owner choice.
- **Rule 3.** `AGENTS.md` rule 3 said `src/compose.ts` is the only place that names adapters. `src/adapters/notify/feedback-notify-entry.ts` (`FeedbackNotifyFn`, D-167) is a 2nd composition root: it builds its own adapters and does not read the query Lambda env contract (D-104). Owner: amend the rule. Rule 3 now names these 2 roots. `tests/fitness/no-aws-in-core.fitness.test.ts` and the ESLint rule check only `src/core` and `src/modules`, so both still agree. No test changed.
- **Dev cap.** `DEFAULT_DAILY_CAP` is 10 (`infra/config.ts`). `scripts/deploy-dev.sh` never passes `dailyCap`. The live dev account runs 40 because the operator passed `--context dailyCap=40` by hand (read 2026-11-26), and `scripts/try-it.sh` assumes 40. Owner: fix the docs, not the script. The docs say: dev is 10 by default, and 40 only by hand. Changed: `docs/RUNBOOK.md`, `docs/requirements.md` (FR-16), `docs/system/non-functional-requirements.md` (NFR-SCALE-03), `docs/system/alternatives-and-cost.md`.
- **1 status block.** The dev status lives once, in `docs/system/system-map.md` ("Where it runs"). `docs/index.md` links to it and no longer keeps its own dated dev rows.
- **1 home per duplicate.** The "third source" checklist lives in `AGENTS.md` ("Ingestion"); `docs/system/architecture.md` links to it. The dependency tables live in `docs/system/dependencies.md`; `docs/system/languages-and-dependencies.md` links to it. The feedback-email text in `docs/RUNBOOK.md` stands once, and cites D-167 (not D-124). The 1-month log retention line cites no decision: it is `RetentionDays.ONE_MONTH`.
- **Handover files on the docs site.** `DEPLOYER.md` and `AGENTS.md` are now pages of the docs site, through snippet include pages (`docs/deployer-guide.md`, `docs/agent-rules.md`), the same way `docs/CONTEXT.md` includes `CONTEXT.md`. `docs/index.md` links to these pages instead of the GitHub repository. The links inside `DEPLOYER.md` became reference-style links, and the include page redefines their targets from `docs/`.
- **DEPLOYER step 9.** The note about the `EDGE` to `REGIONAL` URL change applies only to the existing dev API (D-169), because a first deploy has no `EDGE` API. It moved to `docs/deploy-dev-from-a-laptop.md`. `DEPLOYER.md` now says only that the API is `REGIONAL` and accepts TLS 1.2 or 1.3.

<a id="d-174"></a>
### D-174 🟢 Codex readability review: the API stays in mode `none`, no eval-schedule guard, 3 doc fixes *(2026-11-26, owner decisions after the read-only Codex review; no code change)*
- **Problem.** An independent, read-only Codex review (the review page was deleted on 2026-11-27; this entry is the record) gave 6 findings. Claude checked each against the repo. 5 needed an owner choice.
- **API protection.** Production deploys in mode `none`, because `deployment/production.json` sets no `apiProtection`. Codex disagrees with ADR-0019. Owner: keep `none`; ADR-0019 stands. No validator change.
- **Scheduled evaluation.** In mode `secret-header` the scheduled evaluation gets 403, because its runner sends no secret (ADR-0020). Only a dev `--context evalSchedule` run can hit this: `infra/deployment-config.ts` has no `evalSchedule` key. Owner: leave it; ADR-0020 already records it.
- **Doc fixes.** `docs/documentation-map.md` no longer names an upper decision bound, so it cannot go stale. `docs/system/system-map.md` says D-173. `AGENTS.md` ("Picking work") says what to do when no work item qualifies: build nothing and report the blocking owner inputs. The work-item specification says that on 2026-11-26 the model choice, the reranker measurement and the Non-answer check decision wait on the golden set. `docs/index.md` puts the system map first for the owner and the new team member.
- **Lambda memory.** The `[VERIFY]` on the query Lambda memory (`infra/constructs/query-api-construct.ts`) stays open until a load test exists. No change.

<a id="d-175"></a>
### D-175 🟢 Codex review pass 2: each exporter gets only its own sync state; eval logs in the data inventory; 3 doc fixes *(2026-11-26, owner decisions after the 2nd read-only Codex pass)*
- **Problem.** A 2nd, high-effort Codex pass over `ingestion/`, `eval/`, `frontend/` and `tests/` gave 7 findings (the review page was deleted on 2026-11-27; this entry is the record). Claude checked each against the repo.
- **Sync state grants.** Both exporter roles had read and write on `ingestion-state/*`, so either exporter could overwrite the other's sync state. Owner: narrow them. GitLab now gets `ingestion-state/gitlab/*` and Confluence gets only `ingestion-state/confluence-manifest.json` (`infra/constructs/ingestion-construct.ts`, `confluence-ingestion-construct.ts`). `tests/ingestion-engine-synth.test.ts` reads both keys from the Python `MANIFEST_KEY` constants and refuses the shared prefix. IAM only: no logical ID changes and no data moves.
- **Eval runner logs.** The scheduled evaluation logs answer text, citation snippets and audit records into `RunnerLogs` (1 month). Owner: list it in `docs/system/data-flow-inventory.md`; keep the logging as it is.
- **Doc fixes.** `frontend/README.md`: CI installs pnpm with Corepack (D-168) and laptops use the `scripts/doctor.sh` hint; the standalone app works only against a stub, or mode `none` with its origin in `allowedOrigins` (D-86); `docs/17_secrets_and_tokens.md` says the same. `eval/README.md`: the scheduled run fits about 25 cases.
- **Not changed.** The API stays in mode `none` (D-174). The `secret-header` 403 for the scheduled evaluation stays as ADR-0020 records it (D-174). The golden set stays a starter until the real-corpus golden set.

<a id="d-176"></a>
### D-176 🟢 Stale-files sweep: requirements in 1 home, 6 pages archived, dead console and eval code removed, about 70 stale lines fixed *(2026-11-26, owner decisions after a read-only sweep by 8 agents)*
- **Problem.** The owner asked for a sweep of every doc, diagram, script and verification file for old, stale and unneeded content. 8 read-only agents read separate file sets (the large files line by line); a 9th checked 106 Mermaid blocks, the drawio labels and the slide components against the code. Claude spot-checked each group. Working report (not in git): `.claude/reports/stale-files-sweep-2026-11-26.md`.
- **Requirements, 1 home.** `docs/system/functional-requirements.md` and `docs/system/non-functional-requirements.md` hold every requirement, with a "How we know" note (tests and live proofs). 13 short-list items had no row and got new IDs (FR-ING-12 to 14, FR-ANS-12, FR-UX-09, FR-OPS-10 and 11, NFR-COST-11, NFR-OPS-10 to 12, NFR-MAINT-10 and 11). `docs/requirements.md` is now an index from the old IDs (FR-1, NFR-1) to the new ones, so old cites in this log, the slides and `aws-best-practices-2026-11-18.md` (deleted 2026-12-02; outcome recorded here) still resolve. 6 disagreements between the lists were settled (for example feedback is kept 30 days, the checkpoint has 4 checks, Bruno has 9 requests).
- **Archived** (moved to `docs/archive/`, links fixed, nav "Archive"): `verification-2026-11-18.md` (deleted 2026-12-02; outcome recorded here) (superseded by the 2 live proofs), `frontend-modern-stack-2026-11-25.md` (deleted 2026-12-02; outcome recorded here) (D-140), and 4 talk-method research notes (the deck is built). The GitLab group discovery design is marked superseded in place (it relies on the removed time budget, D-96 and D-133).
- **Deleted.** The planned cost work (the cost widget, D-153, replaced it); 4 unused slide icons; in the dev query console (`infra/ui/index.html`) the engine badge (D-127), the Jira label (D-47), the `degraded` badge (always false) and an unused id, plus a guardrail block now shows its own title (contract `guardrailBlockText`, D-155), pinned by `tests/query-console-index.test.ts`; in `eval/aws_judges.py` the unreachable refusal branch; in `scripts/try-it.sh` 10 unused wizard functions; the local, untracked `spikes/bakeoff/` folder and its `.gitignore` lines.
- **Merged into links.** 7 sections of `docs/deploy-dev-from-a-laptop.md` now link to their home (RUNBOOK, ADR-0018, `services.md`, the live proof, the env contract). `docs/02_architecture_diagrams.md` lost its redirect table and its "Planned" section. `services.md` CI/CD links to `ci-pipeline.md`. `qa-prep.md` Q23 merged into Q21.
- **Stale lines fixed.** 3 diagram labels (exact rows are GitLab only; an incomplete export releases the lock with no commit; a deleted page is removed from the bucket), ADR status and update lines (0016, 0017, 0021), RUNBOOK, services, architecture, failure modes, the work items and their specification, the ExportAll and IngestAll design, slides and Q&A (dev cap 40 only by hand), script and eval comments. Both slide PDFs re-exported (33 pages each).
- **Kept on purpose.** The `DEPLOYER-FILL` markers in the dev guide: `tests/deploy-guide.test.ts` requires them. `scripts/try-it.sh` keeps `DAILY_CAP=40` (D-173). The decision log was not swept: it is history.

<a id="d-177"></a>
### D-177 🟢 The dev daily cap is 40 everywhere: `DEFAULT_DAILY_CAP` is 40 *(2026-11-26, owner decision: "Just have the dev cap be 40 all around")*
- **Problem.** The code default was 10, but the live dev account ran 40 because the operator passed `--context dailyCap=40` by hand (D-173). The docs had to explain "10 by default, 40 only by hand" in about 25 places, and a plain redeploy would have dropped dev to 10.
- **Change.** `DEFAULT_DAILY_CAP` (`infra/config.ts`) is 40. Production is unchanged: `deployment/production.json` must set `dailyCap` (125, D-147). The fitness test `tests/fitness/cost-controls.fitness.test.ts` now pins 40 (it failed at 10 first), with the ADR-0007 amendment of 2026-11-26.
- **Docs and comments.** Every current doc, slide, the Q&A, script and code comment now says dev 40, the default. The "set by hand" wording is gone. Dated records (live proofs, research notes, this log) keep the old numbers. `src/adapters/fake/fake-cost-guard.ts` keeps its own local default of 10: it is a test double, not a deploy setting.
- **Open, closed by D-178.** The default monthly budget was 50 USD, under the `DEPLOYER.md` rule for 40 a day; D-178 sets 84.

<a id="d-178"></a>
### D-178 🟢 The default monthly budget is 84 USD *(2026-11-26, owner decision: "Fine, 84 USD")*
- **Problem.** D-177 set the default cap to 40. The default monthly budget stayed 50 USD, under the `DEPLOYER.md` rule for 40 a day (40 x 30 x 0.07 = 84). Real dev spend is about 10 USD a month (D-147 price); the rule is the worst case.
- **Change.** `DEFAULT_MONTHLY_BUDGET_USD` (`infra/config.ts`) is 84; `CostControlConstruct` uses it when context `monthlyBudgetUsd` is absent. Production is unchanged (263, D-147). The 100 % ACTUAL trip of the kill switch is unchanged (D-84). The daily budget stays 20 USD (40 x 0.07 = 2.8, under 20).
- **Tests.** `tests/fitness/cost-controls.fitness.test.ts` pins 84 on the synthesized budget and checks the rule for the defaults (both failed at 50 first). The new check writes the rule as `x 7 / 100`: in floating point 40 x 30 x 0.07 is 84.00000000000001, which rounds up to 85. ADR-0007 amended.
- **Docs.** RUNBOOK, DEPLOYER rule table, services, system map, requirements, journey, deployment README, slide 18 and its note, and the AWS picture (drawio, HTML, SVG, both PNGs re-rendered with headless Chrome) say 84. History (D-84, ADR-0018, research notes) keeps 50.

<a id="d-179"></a>
### D-179 🟡 Confluence sample pages in dev: Bedrock keeps tables, loses code indentation *(2026-11-26, owner request: "create samples of confluence too", "as confident as possible"; owner choice: hand-written pages, run in dev; follows up the open dev check of [D-126](#d-126))*
- **Change.** `sample-confluence/` holds 10 hand-written pages (spaces `ENG`, `OPS`) in the style of `export_view`, 1 or more Confluence features each (`pages.json`). `scripts/gen_confluence_samples.py` runs them through `read_page`, `ConfluenceAdapter` and `engine.export_batch`, so `sample-confluence/corpus/` holds the bytes a real sync writes. 14 golden cases (`c1` to `c13`, `r3`) in `eval/golden_set.json`. No infra change: the CDK seed stays `sample-corpus/` only (`tests/fitness/wiring.fitness.test.ts` pins 1 `BucketDeployment`). The pages were loaded into dev by hand (`sample-confluence/README.md`).
- **Evidence (dev, 2026-11-26).** Ingestion job `Q2SFVDZL8G` on data source `2XPYSEZSOR`: 10 documents and 10 metadata files scanned, 10 indexed, 0 failed, 0 skipped. `Retrieve` with the `deprecated` filter: each of the 13 answerable cases has its page at rank 1, with the expected text in the top 3 chunks; the deprecated page 98006 never came back. `/query`: `c1` to `c7` pass (answer text and citation). `c8` to `c13` and `r3` got HTTP 429 `cost/over-cap` (`count#2026-11-26` = 40 = `DAILY_CAP`); they are not run.
- **What the Bedrock default parser does with `export_view` HTML** (read in the retrieved chunks): tables become Markdown tables with cells kept, a `rowspan` value repeats per row, a 34-row table comes back as 1 whole chunk; a `colspan` header repeats with `||`. Code keeps its line breaks but **loses its indentation**, and Bedrock adds `~~~~~~~~~~` lines between indented lines (YAML and Python lose their meaning). Expand-macro text is indexed. Panel labels ("Info", "Note") are dropped, their text kept. Images keep the alt text, not the link. The Jira placeholder "Getting issue details... STATUS" and the Forge export error text are indexed as noise. The malformed table tag (CONFCLOUD-85125) parses. Heading ids show as `{#...}`.
- **Limits.** The pages are hand-written, not captured from a live site: this proves our pipeline and Bedrock's parsing of this markup, not Confluence's exact output.
- **Open.** The code indentation loss is an owner decision (accept, or change how code is stored). Run `c8` to `c13` and `r3` on a later day. Remove the samples from dev before a real Confluence space syncs there (`sample-confluence/README.md`).
- **Tests.** `ingestion/tests/test_confluence_samples.py` (the corpus equals the exporter output; each page keeps its feature; only 98006 is deprecated). `tests/golden-set-corpus.test.ts` resolves a Confluence `expectSource` through the metadata `url`. Both failed when 1 sample value was changed by hand.

<a id="d-180"></a>
### D-180 🟢 Hybrid search on S3 Vectors is the default answer path: Converse + hybrid retrieval, with the guardrail and follow-ups *(2026-11-26, owner decisions: "I want hybrid search", "Full adoption", "Flip to hybrid", add `@aws-sdk/client-s3vectors`; amends [D-99](#d-99), [D-100](#d-100), [D-120](#d-120); ADR-0017 and ADR-0015 amended; Codex plan review "ready with changes", 11 findings folded in)*
*(Superseded in part 2026-12-02, [D-268](#d-268): an expired conversation item is no longer read; history is empty and a new session id starts.)*

*Update 2026-11-30:* The rollback and semantic retrieval options described below were removed by [D-203](#d-203) and [D-235](#d-235).

- **Why.** S3 Vectors shipped full-text (BM25) and hybrid search on 16 Nov 2026 (`QueryVectors` with `queryVector` and `queryTexts`, fused with RRF; [What's New](https://aws.amazon.com/about-aws/whats-new/2026/11/s3-vectors-hybrid-search/)). Bedrock Knowledge Bases still offer no `HYBRID` search type on an S3 Vectors store ([KB search configuration](https://docs.aws.amazon.com/bedrock/latest/userguide/kb-test-config.html)), so our code calls the index itself. Research: `.claude/reports/s3-vectors-hybrid-search-2026-11-26.md`.
- **Index.** Full-text search on `AMAZON_BEDROCK_TEXT` (the KB's chunk text), default analyzer, no new index, no re-embed; `NonFilterableMetadataKeys` (D-22) unchanged. The CloudFormation update handler for `MetadataConfiguration.TextSearchConfigurations` fails in eu-west-1 with "The security token included in the request is invalid" (403, dev, twice, under an admin role; its `GetIndex` calls succeed, the update never reaches CloudTrail). AWS documents only the SDK, CLI and console for an existing index, so 1 `AwsCustomResource` calls `UpdateMetadataConfiguration` (`installLatestAwsSdk: true`; only that action, on the index only). Move it back to the native property when the handler works. Dev: the field is `ACTIVE`, the index `ENHANCED`. `deploy:review` refuses a non-`ENHANCED` production index (`indexModeVerdict`).
- **Answer path.** Default `generationPath` is now `converse` and `retrievalMode` is `hybrid`. `src/adapters/s3vectors/hybrid-retrieval.ts`: 1 Titan V2 embedding with the KB's own model (passed from IngestionStack), 1 `QueryVectors` (vector + keyword, `deprecated` filtered out), vectors mapped through `toPassage`. While the field is `BUILDING`, it runs vector-only and the audit record says `hybridFallback: true`. `RetrieveAndGenerate` stays as the rollback: `--context generationPath=retrieve-and-generate`.
- **Guardrail on Converse (amends D-99).** The input-output guardrail goes in the Converse call with its trace on; only the question is guard content, not the passages. An input block is the same guardrail-blocked refusal as before (D-155); a masked answer passes on to grounding. Grounding stays the 1 check in `AnswerPolicy.finalise` (rule 5).
- **Follow-ups on Converse (amends D-120, D-122 unchanged).** `ConversationTable`: 1 item per session (pk `sessionId`), the last 3 turns, TTL 24 h after the last turn. A follow-up is rewritten into a standalone question (the answerability model, else `MODEL_ARN`) for retrieval; the original text goes to the guardrail and the answer. A turn with an empty draft (a guardrail block or no evidence) is stored with an empty answer and never sent to the model again; a draft that the answer gate refuses keeps its text (accepted below, item 2). Read and write by key only (`GetItem`, `PutItem`): the query role keeps no `Query` or `Scan` (D-164). A store fault fails soft (`sessionSaveFailed` on the audit record). Turn text is personal data, kept 24 h.
- **Cost.** 1 daily-cap unit per question still (router tests). Extra per question: 1 embedding, 1 `QueryVectors`, and 1 rewrite call on a follow-up: about 0 USD a month at the dev cap.
- **Evidence (dev, 2026-11-26).** Retrieval A/B over 25 golden cases (`scripts/retrieval-ab.ts`, no `/query`): recall@12 equal in every category; exact-identifier recall@1 4 to 5, @5 7 to 8; IDN-388 rank 10 to 2. Live `/query`, Converse path, 2 runs each, AgentCore judges: relevance 1.0 both; exact-identifier faithfulness and correctness 1.0 both; multi-hop noise both ways; factual correctness 0.929 (semantic) and 0.933 (hybrid); factual faithfulness 1.0 and 0.983. The 0.983 is 1 case (`c4`): hybrid answers it correctly with a small inference (judge 0.75), semantic refuses it every time. The owner ruled "hybrid unless the judges rank it lower" and flipped on this evidence.
- **Also proven in dev.** D-169 needs 2 deploys for an existing EDGE API (`queryApiMigration=regional-first`, then none); after deploy 2 the API is `REGIONAL`, `SecurityPolicy_TLS13_1_2_2021_06`, `BASIC`; TLS 1.2 connects, TLS 1.1 is refused. D-179's open cases `c8` to `c13` and `r3` now pass live.
- **Review fixes (2026-11-26).** The first deploy on the new default lacked the `s3vectors:QueryVectors` grant (it sat inside the reranker check): every question got 502 in dev until the fix; `hybrid-retrieval-wiring.test.ts` now pins the grant with no context set.
- **Accepted (owner, 2026-11-26: "don't over-engineer this").** (1) DynamoDB deletes a conversation item lazily after its TTL, usually within a few days. Until then a returning user continues the old conversation, and its turn text stays stored that long. (2) A turn is saved before the answer gate runs. When grounding or the answerability check refuses the draft, the stored turn still holds the draft text, and later follow-ups use it in the rewrite and the prior messages. RetrieveAndGenerate sessions behave the same way. Every later answer still passes the gate, so no ungrounded answer ships; a follow-up after a refusal can search for the wrong thing.
- **Open.** The golden cases `ce1` and `ce4` were weak (the page does not contain the answer) and were replaced. 2 requests at the same moment in 1 session: the last write wins and 1 turn drops from the window.
- **Tests.** `src/adapters/s3vectors/hybrid-retrieval.test.ts`, `src/adapters/bedrock/converse-generation.test.ts` (retriever, guardrail, follow-ups), `src/adapters/dynamo/dynamo-conversation-store.test.ts`, `tests/hybrid-search-index.test.ts`, `tests/hybrid-retrieval-wiring.test.ts`, `tests/retrieval-ab.test.ts`, `tests/deploy-production.test.ts` (index mode), handler and compose tests. `tests/fitness/env-contract.fitness.test.ts` now pins the Converse + hybrid default (this entry).

<a id="d-181"></a>
### D-181 🟢 The repo layout rule: 1 top-level folder per deployable unit or shared input; no folder moves *(2026-11-27, owner decision: "Yes, include"; amends [D-05](#d-05))*
- **Rule.** 1 top-level folder per deployable unit (`infra/` with `src/`, `ingestion/`, `frontend/`) or per shared input (`contracts/`, `deployment/`, `sample-corpus/`, `sample-confluence/`, `eval/`, `bruno/`, `docs/`, `presentation/`, `scripts/`). Runtime code and its CDK construct stay in 1 package (the backend pnpm root). Tests that span folders (CDK synth, fitness, script and doc tests) stay in `tests/`; unit tests sit next to their code.
- **Why.** The AWS CDK best-practices guide puts infrastructure and runtime code in 1 package per app. pnpm, Turborepo and Nx call `apps/` and `packages/` a convention, not a rule, and cover JavaScript only. pytest, `unittest` and Vitest accept both test placements. Sources and file counts: `repo-structure-2026-11-27.md` (deleted 2026-12-02; outcome recorded here).
- **No moves.** Renaming `src/` touches about 160 files (the lint layering rule, 7 of 18 fitness tests, 2 Lambda entry paths); moving the synth tests into `infra/` touches about 35. Both gain only a name. A merged `samples/` folder (about 85 files) is not worth it now. No Nx or Turborepo: 4 check commands do not need a task runner (rule 11).
- **D-05 wording.** The backend is still 1 package. The repo now has 5 pnpm roots (root, `frontend/`, 2 Backstage plugins, `presentation/slidev/`) and 2 Python test roots (`ingestion/`, `eval/`).
- **Built.** The README "Repository layout" table lists every top-level folder and says what `src/` holds.

<a id="d-182"></a>
### D-182 🟢 Duplication audit fixes: 1 home per rule, 4 ingestion and eval bugs *(2026-11-27, owner decision: "Confirmed + minor"; audit `ponytail-audit`, checked by Codex and a manual fact-check)*
- **Why.** The owner asked for every file and function to have 1 purpose and 1 home. A whole-repo audit gave 20 findings. Codex and a manual check kept 7 fixes and 7 small clean-ups. 6 were dropped: #1 is accepted in D-180 (its doc line contradicted that and is corrected), #3 is D-131, #10 is D-61, #13 was deferred by D-155, #14 is the D-135 follow-up, and #15 and #17 guard different boundaries.
- **Ingestion.** (#2) `http.client.HTTPException` (`IncompleteRead`, `BadStatusLine`) is transient and in `READ_ERRORS`: a broken response is retried, then unread or stale (D-61), not a failed run. (#9) A document that loses an identifier conflict keeps the claim in `StateEntry.claimed` (optional field, `manifest.json` stays version 4); `reclaimable_keys` fetches it again once it is the only claimant of a free identifier. Recovery takes 1 more run. With 2 or more remaining claimants nobody reclaims it, as before. (#18) The tree walk fetches a quarantined key again, so a file reverted to its stored blob loses `deprecated` (D-101). Confluence has no such gap: page versions only go up.
- **Eval and scripts.** (#5) `scripts/gen_seed_metadata.py` makes the `sample-corpus/` metadata files through the real GitLab exporter, like D-179. The JavaScript copy (it had drifted on `deprecated` and hardcoded 921) and its 2 equality tests are deleted. Each sample page declares a `date:`, because the exporter never invents `modified_at`; the metadata files stay byte-identical, and the next dev deploy re-embeds the 11 pages. (#8) `eval/live-runner.mjs` holds the 1 copy of `parseBaseUrl`, `REQUEST_TIMEOUT_MS`, `diagnose` (it names a 429 from the body `kind`, D-143) and `citesSource` (a path-boundary suffix match); `smoke.mjs`, `run_live_eval.mjs`, `retrieval-ab.ts` import them, and `scoring.py` follows the same rule. (#19) The audit reader follows `nextToken`.
- **Constants with 1 home.** `KILL_SWITCH_KEY` (the breaker loses its unused `KILL_SWITCH_KEY` env var: the only template change), the dashboard filter fields (typed from the audit record), the notify cap and key prefix, the text key and index dimension, the pause key, the Rerank Region, the CORS header names, `DEFAULT_NUMBER_OF_RESULTS`, and `SyncSource` in `python-export-lambda.ts` (the "third source" list loses 1 step). `NON_FILTERABLE_METADATA_KEYS` keeps its literals (one-way door, D-22). The Backstage backend keeps its own header constants (a separate package). `compose.ts` builds 1 Bedrock runtime client.
- **New contract.** `contracts/document-metadata.contract.json`: the metadata keys the TypeScript side reads, their types and the identifier kinds; 1 TS test and 1 Python test.
- **Left alone.** `scripts/try-it.sh` keeps its `killswitch` literal; `infra/lambdas/eval-runner` keeps its own base-URL check; the Backstage router derives its timeout by hand.
- **Tests.** `ingestion/tests/test_error_policy.py`, `test_sync.py` (`TestLostIdentifierClaim`), `test_manifest.py`, `test_withdrawn_content.py`, `test_seed_metadata.py`, `test_document_metadata_contract.py`; `tests/live-eval-script.test.ts`, `retrieval-ab.test.ts`, `smoke-script.test.ts`, `golden-set-corpus.test.ts`, `one-home-constants.test.ts`, `document-metadata-contract.test.ts`; `eval/tests/test_scoring.py`.

<a id="d-183"></a>
### D-183 🟢 "Metadata file", not "sidecar" *(2026-11-27, owner: "I dont like jargon like sidecar", "Yes do both", "Rename all of it. It's not been deployed really.")*
- **Term.** The small JSON file next to each document in S3 (`<file>.metadata.json`) is a "metadata file", the AWS term. Its contents are "metadata". `CONTEXT.md` lists "sidecar" under _Avoid_.
- **Renamed.** Code names (`METADATA_MAX_BYTES`, `check_metadata_cap`, `build_metadata`, `build_page_metadata`, `serialize_metadata`, `StateEntry.metadata_sha`, `Document.metadata_json`) and files: `scripts/gen_seed_metadata.py`, `contracts/document-metadata.contract.json`, `tests/document-metadata-contract.test.ts`, and `ingestion/tests/test_document_metadata_contract.py`, `test_metadata_size_budget.py`, `test_metadata_identifiers.py`, `test_metadata_bytes.py`, `test_seed_metadata.py`. The archive plan is now `metadata-cap-plan.md` (deleted 2026-12-02; outcome recorded here).
- **Stored values renamed too (owner: production never ran).** The sync-state key is `"metadata_sha"` (GitLab `manifest.json`, Confluence state) and the quarantine reason is `"metadata-over-cap"`. No format version changes: a state with the old key `sidecar_sha` fails closed with `StateCorruptError`, like any older format (D-127). **Dev needs 1 reset:** delete each exporter's sync-state object and its corpus prefix, then run 1 full sync (`docs/RUNBOOK.md`, "A sync state in an older format fails closed"). `ingestion/tests/test_old_state_key_fails_closed.py` pins this on both exporters.
- **Every doc, dated records included,** uses the plain term. The word stays only in this entry, the glossary _Avoid_ list, the real name of the deleted `scripts/gen-seed-sidecars.mjs`, and the code and test that name the old key so it fails closed.

<a id="d-184"></a>
### D-184 🟢 The eval general-use gate is deleted *(2026-11-27, owner decision)*

*Update 2026-11-30:* The remaining rollout rule described below was removed by [D-213](#d-213).

The gate files are deleted: `eval/general-use-gate.mjs`, `eval/validate-general-use-gate.mjs`, `eval/general-use-gate.example.json` and `eval/tests/general-use-gate.test.mjs`. The `eval:gate:test` and `eval:gate:validate` scripts are gone, and `pnpm run check` no longer runs the gate.
**Why.** The gate validated a record that no process produces, and it accepted a bar of 0.01.
**What stays.** ADR-0002 Gate 2 stays as a rule in prose: org-wide rollout waits for the owner golden set and calibrated bars ([D-19](#d-19)). This replaces the gate parts of [D-41](#d-41) and [D-172](#d-172).

<a id="d-185"></a>
### D-185 🟢 `eval/README.md` merges into `eval/AGENTS.md` *(2026-11-27, cleanup)*
The 2 files described the same harness. `eval/AGENTS.md` is now the 1 home for how to run and read the eval. The dated history in the old README is dropped; git keeps it. The Bruno "Query console (dev only)" request is deleted with the console ([D-186](#d-186)). The slide notes name code by symbol, not by line number, trace id or commit.

<a id="d-186"></a>
### D-186 🟢 The dev console is deleted, and the API trusts only allowlisted browser origins *(2026-11-27, owner decision)*
`infra/ui/` (`UiFn`, `GET /`, the `queryConsole` setting) is deleted with its 2 tests and stage 2 of `scripts/try-it.sh`. The chat UIs live in `frontend/` only (the Backstage plugin and the standalone dev harness).
`src/adapters/serving/lambda-handler.ts` no longer trusts a browser origin equal to the API's own host. That allowance existed only for the console. Only origins in `allowedOrigins` (`TRUSTED_ORIGINS`) pass the browser check.
The production template did not change: the console was dev only. `tests/fitness/query-api.fitness.test.ts` now pins "no GET method" ([D-199](#d-199)).

<a id="d-187"></a>
### D-187 🟢 GitLab and Confluence share `SourceExportConstruct`; log alarms share `logEventAlarm` *(2026-11-27, cleanup)*
`infra/constructs/ingestion-construct.ts` and `confluence-ingestion-construct.ts` differed in 4 strings. Both are replaced by `SourceExportConstruct` in `infra/constructs/source-export-construct.ts`; `SOURCE_EXPORTS` lists the per-source values. A log-term metric filter with its alarm was written 3 times; `logEventAlarm()` in `infra/constructs/ops-alarm.ts` is now the 1 home.
A synth diff before and after shows the same logical IDs and the same alarms. A third source adds 1 `SOURCE_EXPORTS` entry (see `AGENTS.md`, Ingestion).

<a id="d-188"></a>
### D-188 🟢 Settings nobody set are removed; `pnpm run deploy` and `pnpm run diff` are removed *(2026-11-27, cleanup)*
These props and env variables had no caller that set them: `partitionKeyName` (`PARTITION_KEY_NAME`), `costTagFilter`, `allowedPathPrefixes` (`ALLOWED_PATH_PREFIXES`). They are deleted; props that every caller passed are now required. `infra/deployment-config.ts` reads its optional keys from 1 table instead of 5 lists.
The `deploy` and `diff` scripts in `package.json` are deleted. Dev deploys use `scripts/deploy-dev.sh`; production deploys run only in GitLab CI behind the reviewed diff (`pnpm run deploy:review`).

<a id="d-189"></a>
### D-189 🟢 The answer lane is `answer` only *(2026-11-27, owner decision; follows [D-155](#d-155))*
The `/query` response contract and `Tier` declare 1 lane, `answer`. The 3 other lanes were unreachable: every question is generated, grounded and capped ([D-53](#d-53)). `reachableLanes` and `tests/lane-reachability.test.ts` are deleted. The wire field `lane` stays, so callers do not break. The frontend no longer reads it ([D-196](#d-196)).

<a id="d-190"></a>
### D-190 🟢 The query Lambda env contract states what compose requires *(2026-11-27, cleanup; amends [D-104](#d-104))*
`contracts/query-lambda-env.contract.json` now matches `src/compose.ts`:
- `IO_GUARDRAIL_ID`, `IO_GUARDRAIL_VERSION` and `FRESHNESS_REQUIRED_SOURCES` are `required`.
- `MODEL_ARN` has a new presence value, `required-at-cold-start`. Synth may omit it (the dev default sets no model), but the Lambda does not start without it, and the production deploy gate requires it.
Before, the contract called these `optional` while compose called `required()`.

<a id="d-191"></a>
### D-191 🟢 `authorizeAgenticCall` is renamed `authorizeAnswer` *(2026-11-27, cleanup)*
The cost-guard admission runs once per answer. No answer path runs an agentic loop ([D-142](#d-142)), so the old name was wrong. Behaviour did not change. Docs that name the old function follow the new name.

<a id="d-192"></a>
### D-192 🟢 Every AWS retry budget has 1 home *(2026-11-27, cleanup; follows [D-138](#d-138))*
`src/adapters/aws-client-config.ts` holds the region and the 3 retry budgets:
- writes and model calls: 1 attempt (a retry is a new, separately counted question, ADR-0007);
- DynamoDB reads that spend no tokens: 3 attempts;
- the audit write and the ops email: 3 attempts, because a duplicate is acceptable and a lost one is not.
The audit and SNS adapters read their budget from this file instead of a local number.

<a id="d-193"></a>
### D-193 🟢 `/feedback` edge rejections carry a `kind` *(2026-11-27, cleanup)*
A `/feedback` request rejected at the edge now returns a `kind` (`request/forbidden`, `request/disallowed-origin`, `request/unsupported-media-type`, `request/malformed`), as `/query` does. The edge checks run once, in 1 function, for both endpoints. `contracts/query-response.contract.json` pins the list.

<a id="d-194"></a>
### D-194 🟡 GitLab and Confluence store sync state in 1 format *(2026-11-27, owner decision; condition: 1 dev state reset)*
Both exporters keep their state at `ingestion-state/<source>/state.json`, in the format the engine owns (`SyncState`). The key name in each adapter is `STATE_KEY`. `gitlab_export/manifest.py` and the Confluence state codec are deleted. The Confluence exporter's IAM grant is now `ingestion-state/confluence/*`.
There is no migration: the owner accepted a one-time dev reset on 2026-11-27. At the next dev deploy, delete `ingestion-state/gitlab/manifest.json` and `ingestion-state/confluence-manifest.json` and empty the `gitlab/` and `confluence/` corpus prefixes (`docs/RUNBOOK.md`, sync-state reset). An old state file fails closed ([D-127](#d-127)).

<a id="d-195"></a>
### D-195 🟢 Test doubles have 1 home per language *(2026-11-27, cleanup; follows [D-182](#d-182))*
- TypeScript adapters: `src/adapters/test-support/clients.ts` (the client stub, the named-error builder, the DynamoDB mock).
- Python ingestion: `ingestion/tests/support/` (HTTP fakes, stores, fake GitLab and Confluence sources).
Tests of test doubles, tautologies and tests of migrations that cannot happen are deleted. The metadata budget tests check the cap itself. `guardrail-version.fitness` changed only its imports ([D-199](#d-199)); `adapters.fitness` was replaced ([D-201](#d-201)).

<a id="d-196"></a>
### D-196 🟢 The frontend reads only the fields it draws; React peer `^18`; tests are type-checked *(2026-11-27, cleanup)*
`rag-chat-core` no longer parses `lane`, `degraded`, `contextUsagePercent`, `latencyMs`, citation `snippet` or `modifiedAt`, and `laneLabel` is deleted. The API still sends these fields; `contextUsagePercent` stays on the wire ([D-170](#d-170)). The Backstage plugin uses `useId`, so its React peer is `^18` and the React 17 unmount guards are gone. The backend plugin's `apiProtection.ts` folds into `router.ts`; the config key `rag.apiProtection.mode` stays. Test files in the frontend packages are now type-checked.

<a id="d-198"></a>
### D-198 🟢 The API stays in mode `none` by default: owner re-confirmed *(2026-11-27, owner decision)*
The owner re-confirmed on 2026-11-27 that API protection mode `none` stays the default: no authentication, no IP allowlist. Anyone with the API URL can read the corpus. Backstage is the intended route, not an enforced boundary. Mode `secret-header` stays available ([ADR-0020](adr/0020-the-api-is-public-unless-a-shared-secret-header-protects-it.md)). This confirms [ADR-0019](adr/0020-the-api-is-public-unless-a-shared-secret-header-protects-it.md), [D-48](#d-48) and [D-174](#d-174); the cost cap and the stage throttle stay the brakes.

<a id="d-199"></a>
### D-199 🟢 3 fitness tests changed in the 2026-11-27 cleanup *(2026-11-27; AGENTS.md rule 9)*
- `tests/fitness/query-api.fitness.test.ts` pins "no GET method" on the API, because the console and `GET /` are deleted ([D-186](#d-186)). ADR-0019 records it.
- `tests/fitness/adapters.fitness.test.ts` imported the shared `AwsSendClient` type ([D-195](#d-195)). The file was deleted later and replaced by `tests/fitness/port-fake-coverage.fitness.test.ts` ([D-201](#d-201)). ADR-0012 records it.
- `tests/fitness/guardrail-version.fitness.test.ts` imports from `generation-shared.js`. ADR-0008 records it.
No rule became weaker.

<a id="d-200"></a>
### D-200 🟢 The decision log opens with a current-decisions table; ADRs state the current rule first *(2026-11-27, owner decision: run the docs workstream)*
This log starts with 1 table of the rules in force, then lists every entry by number. Entries that describe only deleted designs moved to `archive/decision-log-archive.md`; each keeps a 1-line pointer here, so every D-id stays findable. Each ADR states its current rule first, then a short history. ADR-0013 and ADR-0015 (the cancelled bake-off gate) moved to `docs/archive/adr/`. The `AGENTS.md` index of D-ids is replaced by a link to the table. The work-item specification follows D-180. The TLS work (proven in dev, [D-180](#d-180)) and the query-role work (served live questions after [D-164](#d-164)) are done and deleted. The other work items now hold only their open work. The candidates file merged into the reviewed draft.

<a id="d-201"></a>
### D-201 🟢 Tests cleanup: 1 home per fact, shared helpers, fewer wording tests *(2026-11-27; AGENTS.md rule 9)*
- Shared helpers: `tests/support/{synth,repo,spawn-timeout}.ts`.
- `adapters.fitness` is replaced by `fitness/port-fake-coverage`: it derives the ports and fakes from the folders. The 2 adapters of `AnswerGenerationPort` stay in `answer-generation-seam.test.ts`.
- Duplicate checks are removed from `fitness/stack-ownership`, `wiring`, `observability` and `sync-alarms`. Each fact stays pinned in 1 home: ExportAll in `fitness/sync-machines`, IngestAll in `ingest-all-construct.test.ts`, the schedule in `fitness/sync-cadence`, budget wiring in `fitness/cost-controls`, sync alarms in `fitness/sync-alarms`.
- The backend contract tests merged into `fitness/query-response-contract`.
- Deleted: doc-wording tests, word-ban tests, the `.claude/settings.json` test and the CDK export-hash test. `tests/removed-features.test.ts` keeps the Jira tier, attachment extraction and the IP allowlist out of live code.
- The GitLab exporter's `ALLOWED_PATH_PREFIXES` was never set by the stack. It is removed: the scope is the `.md` filter plus the project allowlist.
No rule became weaker. This entry is the rule 9 record for the fitness changes.

<a id="d-202"></a>
### D-202 🟢 Docs homes: 3 for architecture, 1 per deploy topic *(2026-11-27, docs cleanup)*
- Architecture has 3 homes: `system/system-map.md` (overview and status, the API `none` default first), `system/architecture.md` (code reference), `system/diagrams.md` (all diagrams).
- Deleted: `01_architecture.md`, `02_architecture_diagrams.md`, `documentation-map.md`, `requirements.md`, `languages-and-dependencies.md`.
- The hand-drawn AWS picture (7 files) is replaced by Mermaid drawn from `infra/`.
- Deploy docs have 1 home each: `DEPLOYER.md`, `docs/deploy-dev-from-a-laptop.md`, `deployment/README.md` (keys and the CI gate), `manual-cdk-deployment.md` (launch gate and rollback).
- Secrets merged into `13_connecting_data_sources.md`.
- The live proofs and the best-practices check are archived and redacted (account, API and profile ids became placeholders).
- `RUNBOOK.md` has 1 row per alarm.

<a id="d-203"></a>
### D-203 🟢 1 answer path: the RetrieveAndGenerate rollback and the `degraded` field are removed *(2026-11-27, owner decisions)*
- **Rollback removed.** Converse is the only answer path ([D-180](#d-180)). Gone: `S3VectorsRetrieval`, `GENERATION_PATH` and context `generationPath`, the bundled generation prompt, query decomposition (`queryDecomposition`) and `bedrock:RetrieveAndGenerate` on the query role. A production file that still sets `generationPath` or `queryDecomposition` fails review.
- **Why.** 2 paths cost about 700 lines, an extra IAM action and a second store of personal data at Bedrock, with retention not verified. The rollback had no hybrid search anyway. The owner chose 1 path.
- **`degraded` removed.** It was always `false`, and nothing read it.
- **Proven.** Converse single-turn answers ran live in dev on 2026-11-26 (D-180). Not proven: a live follow-up on Converse. To undo a bad change, redeploy an earlier commit.

<a id="d-204"></a>
### D-204 🟢 Model calls stay in 6 EU Regions: London and Zurich are removed *(2026-11-27, owner decision; AGENTS.md rule 1)*
- **Change.** The deploy-time residency check (`checkModelResidency`, `infra/model-residency.ts`) now allows only `EU_INFERENCE_REGIONS` (`infra/config.ts`), the 6 Regions the query role grants. `ALLOWED_MODEL_REGIONS` is deleted. It allowed 8 European Regions, including eu-west-2 (London) and eu-central-2 (Zurich), which are not EU members ([D-56](#d-56)). 1 list now serves the IAM grant and the deploy check.
- **Why.** Rule 1 says "EU only". The 2 extra Regions gave no benefit: on 2026-11-27, `GetInferenceProfile` on the dev profile `ka01og0398q6` (Claude Haiku 4.5) listed 6 destinations (eu-central-1, eu-north-1, eu-south-1, eu-south-2, eu-west-1, eu-west-3), and `ListInferenceProfiles` (`SYSTEM_DEFINED`, eu-west-1) listed no profile that routes to eu-west-2 or eu-central-2.
- **Effect.** A future profile that routes to London or Zurich fails the deploy check. Accepting one needs a new owner decision.
- **Test.** `tests/model-residency.test.ts` refuses eu-west-2 and eu-central-2 by default.

<a id="d-205"></a>
### D-205 🟢 Dev runs the 2026-11-27 cleanup; a live Converse follow-up is proven *(2026-11-27, dev deploy)*
- **Deploy.** `./scripts/deploy-dev.sh --deploy` from commit `8c3f609`, with context `anomalyMonitorArn` (the account's `Default-Services-Monitor`) and `gitlabProjects=meridian/handbook`. `RagIngestionStack` updated 16:05 UTC, `RagRetrievalStack` 16:08 UTC. The query console Lambda and `GENERATION_PATH` are gone. The prefix `ingestion-state/` was already empty, so the state reset of D-194 had nothing to delete.
- **Outage, 15:58 to about 16:08 UTC.** A first deploy that day left out `gitlabProjects`. With no source, `FRESHNESS_REQUIRED_SOURCES` was empty, the query Lambda stopped at start-up ("missing required env var: FRESHNESS_REQUIRED_SOURCES", D-35), and every `POST` returned 502. The redeploy with `gitlabProjects=meridian/handbook` fixed it. Removing the sample upload (`SeedCorpus`) on that redeploy deleted the 22 objects under `gitlab/meridian/handbook/`; they were uploaded again by hand from `sample-corpus/` (same bytes). Smoke after: 7 `PASS`, `SMOKE OK`.
- **Known in dev.** `meridian/handbook` is not a real GitLab project, so ExportAll fails at 03:00 and 12:00 UTC with `SourceUnavailable` (`HTTP Error 401`) and emails the ops topic. Every run since 2026-11-26 failed this way.
- **Follow-up proof.** Question "What is the incident response process?", then "What is its escalation path?" with the first `sessionId` in `x-rag-session-id`. The second answer quoted the escalation path with 1 citation (`runbooks/incident-response.md`). Audit record `6a399e34-6de4-4648-a044-1198db18bd2c`: `outcome` `answered`, `sessionRestarted` `false`, `retrievalMode` `hybrid`. `ConversationTable` held 2 turns, `lastTurn` 2.
- **Seen, not a defect yet.** An earlier pair asked "Who should I contact first in that process?". It was refused (`trace` answerability `NO_ANSWER`, audit `29566a26-3a1c-4b5f-9a0b-f1fb44d1d781`), although `incident-response.md` was retrieved. 1 sample only; the RUNBOOK known limits record it.
- **Residency.** The deploy preflight passed the 6-Region check of D-204.

<a id="d-206"></a>
### D-206 🟢 A deployment with no source starts and answers from what is indexed *(2026-11-27, owner decision; supersedes the cold-start rule of D-35)*
- **Change.** `FRESHNESS_REQUIRED_SOURCES` is `optional` in `contracts/query-lambda-env.contract.json`. Empty or unset means no source: `createProductionApp` (`src/compose.ts`) starts, and `DynamoFreshnessGate` reports the index age as unknown (`updatedAt: null`, `stale: true`), as it already did for an empty list. Before, compose refused to start, and every `POST` returned 502.
- **Why.** The laptop guide deploys with no source, so its correct end state was 6 failed smoke checks. Dev worked around it with a fake `gitlabProjects=meridian/handbook`, which fails twice a day with `401` and emails the ops topic (D-205). On 2026-11-27 a dev deploy without that value took the dev API down for about 10 minutes.
- **Production is unchanged.** `parseDeploymentConfig` (`infra/deployment-config.ts`) still requires at least 1 text source (D-158). The rule removed here never guarded production.
- **Guide.** `docs/deploy-dev-from-a-laptop.md` Step 13 now starts 1 KB ingestion job for the sample corpus by hand, because with no source no sync machine exists. The expected smoke result is 7 `PASS` and `SMOKE OK`.
- **Tests.** `src/compose.test.ts` builds with an empty, separator-only and unset list. `tests/deploy-guide.test.ts` composes the app from a no-source dev synth (it fails on the old code with "missing required env var: FRESHNESS_REQUIRED_SOURCES") and checks the guide's smoke block against a stub of a working API.
- **Next.** Dev can drop `gitlabProjects=meridian/handbook` at the next deploy. That deploy uploads the sample corpus again through CDK and removes the sync machines and their failure emails.

<a id="d-207"></a>
### D-207 🟢 A test MCP gateway in dev; the idempotency key becomes optional *(2026-11-27, owner decisions; amends D-162)*
- **Change.** Context `mcpGateway=true` adds `McpGatewayConstruct` (`infra/constructs/mcp-gateway-construct.ts`) to `RagRetrievalStack`: an AgentCore Gateway with no sign-in (authorizer `NONE`) and 1 API Gateway stage target (`prod`, `POST /query` only, tool `ask_the_docs`). A production build throws when the flag is true. Deploying without the flag removes it. The target depends on the API stage, so the stage with the request model deploys first.
- **Owner decisions** (for the MCP gateway): AgentCore Gateway, not Runtime; the API stage as target; no sign-in for now; Cursor and Kiro first; opt-in and 1-command removal; a pilot of 3 calls; temporary until the company gateway.
- **Request model.** `POST /query` has a request model: required `text`, optional `idempotencyKey`. There is no request validator; the Lambda keeps the error contract. The gateway builds the tool input from this model (the export had no body schema before).
- **Key optional.** When a request has no `x-idempotency-key` header and no body `idempotencyKey`, the edge uses the API Gateway request id (`event.requestContext.requestId`). It returns 400 only when both are absent. Reason: the key is correlation only, the cost guard does not de-duplicate (D-163), and an MCP client sends no key. The smoke check and the Bruno request for a rejection now send empty text instead of no key.
- **Tests.** `tests/mcp-gateway-synth.test.ts`; `src/adapters/serving/lambda-handler.test.ts` (request id as key; neither key nor id gives 400).
- **Responses in the export.** AgentCore parses the whole stage export and refused the target twice in dev: "attribute paths.'/query'(post).responses is missing", then the same for `/feedback`. Both methods now declare a 200 method response (documentation only under Lambda proxy integration); the test requires a method response on every API method.
- **Live pilot (dev, 2026-11-27, commit `7c91232`).** Deployed with `--context mcpGateway=true` plus the live dev values `anomalyMonitorArn` and `gitlabProjects=meridian/handbook` (without them the diff destroyed the sync machines, D-206). `initialize` agreed MCP version `2025-03-26` (the CDK default, the only one this gateway accepts). `tools/list` returned `ask_the_docs` (prefixed by the CDK target id) with required input `text`, plus the gateway's own `x_amz_bedrock_agentcore_search` tool. 3 calls: golden-set f1 answered ("90 days hot, then 1 year cold"), r2 refused, empty `text` rejected by the Lambda with 400 `missing text`. The gateway passed the 400 back as `isError: true`, "An internal error occurred. Please retry later." (not the API's message). The audit log has the 3 records; the 2 questions carry the API Gateway request id as their key. Record: the MCP gateway dev pilot.

### D-208 🟢 The idempotency key is removed *(2026-11-27, owner decision; amends D-207)*
- **Owner decision:** "remove the idempotency key everywhere". The key was correlation only: nothing read it back, the cost guard does not de-duplicate (D-163, D-207), and the audit record already has `traceId` (the API Gateway request id).
- **Removed.** The header `x-idempotency-key` (`IDEMPOTENCY_HEADER`), the body and audit field `idempotencyKey`, the 400 `missing idempotency key` and `idempotency key too long`, `MAX_IDEMPOTENCY_KEY_CHARS`, `generateIdempotencyKey` in `rag-chat-core`, the header forward in the Backstage backend plugin, the CORS allowed header and the `idempotencyKey` property of the request model (the model has only `text`). The scripts (`smoke.mjs`, `try-it.sh`, `eval/live-runner.mjs`), the Bruno collection and the live docs follow. `try-it.sh` stage 5 finds the audit records by `traceId`.
- **Compatibility.** A caller that still sends the header or the body field is served: the edge ignores both, and the audit record has no such field. Old audit records keep the field they were written with.
- **Tests.** New: `lambda-handler.test.ts` (a request with only `text` is served and its audit record has no `idempotencyKey`; an old header and field are ignored), the backend plugin router test (the header is not forwarded), the `rag-chat-core` client test (no idempotency header). Removed with the key: the one-home row and test for `'x-idempotency-key'` in `tests/one-home-constants.test.ts`, the CORS header assertion in `tests/serving-route-contract.test.ts`, the length check and the "request id as the key" tests in `lambda-handler.test.ts`, and the auto-generate and explicit-key tests in `client.test.ts`. No `*.fitness.test.ts` changed.
- **Records unchanged.** D-207 and older entries, ADRs, `docs/archive/`, `docs/research/`, `docs/plans/` and the old work items keep their words about the key. The "Key optional" and request-model lines of D-207 no longer apply.

<a id="d-209"></a>
### D-209 🟢 Audit fixes: citation markers in code, a lean exact-index row, the backend timeout check *(2026-11-27)*
*(Superseded in part 2026-12-02, [D-268](#d-268): the exact-index row is retired with the exact lookup.)*

- **Source.** A whole-repo quality audit, run twice: a Claude subagent (`ponytail-audit`) and Codex, on the same brief of functional and non-functional requirements. Each finding was checked against the code before a fix.
- **Citation markers in code.** `parseCitationMarkers` (`src/adapters/bedrock/converse-generation.ts`) read every `[n]` as a marker. `rows[0] [1]` became an unknown marker, so a normal code answer was refused; `retries[2]` lost its index and gave a false citation. Now inline and fenced code hold no marker, and a bracketed number glued to a word, `)` or a backtick that names no passage stays text. A glued valid marker (`Friday[1]`) still counts, because the prompt does not ask for a space. A spaced out-of-range number (`[2024]`) is still an unknown marker: a known limit.
- **Exact-index row without the page text.** Since D-98 a hit is only a `related` link, and the router reads only `title` and `sourceUri`. The writer still stored up to 64 KiB of the body as `text` plus `exactEvidenceVersion`, only because the reader refused a row without them. Removed: `exact_evidence_text`, `MAX_EXACT_EVIDENCE_BYTES`, `EXACT_EVIDENCE_VERSION`, both row fields and the reader checks. `ExactMatch` (`src/core/entities/entities.ts`) is now `identifier`, `title`, `sourceUri`. Rows written before keep both fields; the new reader ignores them. CDK deploys `RagIngestionStack` first (`RagRetrievalStack` reads its tables). A sync run that writes a row between the 2 stack deploys gives that identifier no `related` link until `RagRetrievalStack` is live: the old reader fails soft (D-98). Syncs run at 03:00 and 12:00 UTC, so a deploy outside those times has no gap.
- **Backstage `rag.timeoutMs`.** A value below 1 made `AbortSignal.timeout` throw on every call, a bare 500. The backend plugin now stops at start and names the setting, like `rag.apiProtection.mode`.
- **Deck install.** `@slidev/cli` pulls `playwright-chromium` in as an optional dependency. The direct dev dependency is gone and its build script is now `false`, so an install downloads no Chromium.
- **Comments.** The stale request-key half of a router comment (D-208) and the audit-log stream comment (every instance writes to the 1 stream `query`).
- **Not changed.** Codex's "the `eval-gate` passes without a live run" is the design of D-83 (the gate proves the scorer trips; a live run is scored when `EVAL_OBSERVATIONS` names one), and this remote runs no pipeline.
- **Tests.** New: 2 `parseCitationMarkers` tests (code; glued numbers), the old-row reader test, an `is_exact_eligible` test, the backend timeout test. Changed with the row shape: `exact_index_contract.json` and the reader and router tests that read `passage`. Removed: the "missing text" and "unversioned row" reader tests and the 64 KiB bound test. No `*.fitness.test.ts` changed.

<a id="d-210"></a>
### D-210 🟢 Images and video stay out; attachments stay future work *(2026-11-27, owner decisions)*
- **Decision.** The corpus stays text only. Images, including business flow diagrams, are out for now, and so is video. Text attachments (PDF, Word, Excel) and diagram source files (draw.io) stay future work, waiting on an owner decision. The work item for images as the next phase is declined and deleted.
- **Why images are out.** A review of the AWS docs and blogs, then a Codex review, left these questions open. The answer has no image field and no authenticated route to serve an image, and public image links are not acceptable in mode `none`. Each vision-model call adds cost and run time, with no per-run limit. The page SHA misses an image that changes while the page text does not. A generated description raises grounding and prompt-injection questions. EU options are limited: Nova Multimodal Embeddings is US East only, BDA as a KB parser in the EU is unconfirmed, and Titan Multimodal Embeddings takes 256 text tokens. A KB parser change is a one-way door (D-22).
- **Why attachments stay possible.** The default parser already reads PDF, Word and Excel text, so no KB change is needed. The engine needs a path for binary files (`readable_text` accepts UTF-8 up to 1 MB). This would reverse D-71.
- **Docs.** `docs/system/functional-requirements.md` (gap 4 and "Future work, not MVP"), deck slides 24 and 25 with their notes, and `presentation/qa-prep.md` question 11. No code or test changed.

<a id="d-211"></a>
### D-211 🟢 A removed Confluence page is found by comparing listings; no activity feed, no webhooks *(2026-11-30, owner decision)*
- **Decision.** Each sync lists every current page of each allowlisted space (`status=current`, REST v2, no bodies). A stored page that the listing does not return is tombstoned. This 1 rule covers every way a page can leave: deleted, trashed, archived, restricted, or moved to a space we do not sync.
- **Why not a change feed.** Confluence Cloud has no public REST activity feed. CQL search (`lastmodified > X`) finds edits but not removals: a removed page only stops appearing. The audit log needs admin rights, and a community report says it does not log page deletes [VERIFY]. The v2 listing can return trashed pages (`status` accepts `current`, `archived`, `deleted`, `trashed`; OpenAPI v2, checked 2026-11-30), but trash misses restrictions and moves. Page webhooks and archive events need a Connect or Forge app and a public receiver; our exporter has a read-only API token.
- **Cost.** About pages ÷ 250 listing calls, plus 1 or 2 label calls, per space per run. Bodies are read only for changed pages.
- **Keep.** `status=current` must stay explicit: the v2 default is `current` and `archived`, so without it archived pages stay indexed.
- **Docs.** Deck slide 20 ("Ruled out, and why") and `presentation/qa-prep.md` question 9. No code changed.

<a id="d-212"></a>
### D-212 🟢 1 word per concept: the glossary is renamed and stripped to definitions *(2026-11-30, owner decision)*
- **Decision.** `CONTEXT.md` is now `GLOSSARY.md` (docs page `docs/glossary.md`). It holds only what each word means; the implementation facts moved to the "How the glossary terms are built" table in `docs/04_domain_model.md`.
- **Terms chosen.** Question (not query, except in technical names such as `POST /query`). Corpus and Corpus bucket (not spine, S3 evidence spine). Evidence means only the Passages behind 1 Answer. Source lock (not lease, hold). Conversation, with its id called session id. Chat UI (not Surface). MVP (not pilot, trial; D-213). Daily question cap (not Reservation). The system has 2 parts, Ingestion and Answering (not Four planes, Target stacks). A Sync is an Export, then an Ingestion job (not Incremental Sync). New entries: Source, Metadata file, Index, Chunk, Passage, Exact index, Sync, Export, Ingestion job, Sync machine.
- **Removed.** Tier, lane, Answer lane and QueryClassification: they named a choice with 1 value. Draft, TraceEvent and ResponseCitation are code types and stay only in the domain model.
- **Why.** The glossary contradicted the code (lease, lane, session) and gave 1 concept up to 5 names.
- **Follow-up.** Code renames: remove Tier and lane, lease to lock, `Query` type to `Question`. Doc sweep follows.

<a id="d-213"></a>
### D-213 🟢 1 release, the MVP; no second stage *(2026-11-30, owner decision)*
- **Decision.** The system has 1 release, the MVP, open to all employees. The 2-stage rule of ADR-0002 is gone: no "experimental trial" stage, no "endorsed general use" stage, no Gate 2 and no Launch Gate. "MVP" fits because more features come after it.
- **Kept.** The checks before access opens (real answers checked by hand, Backstage access, the operator pause). The eval harness with a golden set made from the real corpus: it measures quality and catches regressions, and blocks nothing.
- **Why.** The owner found the second stage hard to understand and does not want it.
- **Changed.** ADR-0002 (rule and title), `GLOSSARY.md` (MVP replaces Trial; Launch Gate removed). Other docs follow in the docs sweep.

<a id="d-214"></a>
### D-214 🟢 The deployer builds the evaluation set from the company corpus, with the owner *(2026-11-30, owner decision)*
- **Decision.** The evaluation set over the real corpus is made on the company laptop by the deployer. The deployer drafts questions from the company corpus, the owner approves each one, and the set is saved in its own file in the company GitLab copy of this repo. `eval/golden_set.json` keeps the sample cases for this repo.
- **Why.** The real corpus and the owner are only reachable from the company side; this repo holds sample content only.
- **Not yet possible.** `tests/golden-set-corpus.test.ts` ties `eval/golden_set.json` to the sample corpus, the live runner has no path option, and the drafting script reads no Confluence HTML. A later change fixes these and adds the step to `DEPLOYER.md`. It replaces the earlier golden-set task (deleted); its owner notes moved there.

<a id="d-215"></a>
### D-215 🟢 Plain words replace jargon, in docs and in code *(2026-11-30, owner decision)*
- **Decision.** The owner asked that every word in the repo be understandable. New glossary terms: Spend stop (was kill switch), Budget watcher (was circuit breaker), Content pause (was urgent withdrawal pause, operator pause, freshness pause, freshness gate), Removal marker (was tombstone), Last complete sync (was Source Watermark), Held-back document (was quarantine), Rate limit (was pacer), Non-answer check (was answerability judge), Evaluation set (was golden set), Evaluation (was Eval Harness), Pass mark (was bar), Eval judge, Quick check (was smoke test). "Scope" becomes "project or space".
- **General words (not glossary terms).** port → interface; adapter → AWS implementation; seam → drop; composition root → wiring file; fitness test → architecture test; one-way door → "cannot change in place"; blast radius → "what it affects"; fails soft → "the answer continues without it"; fails closed → "the request is refused"; fail open → "the request continues unchecked"; degraded → say what is missing; edge → API entry; preflight → pre-deploy checks; model residency → model Region check; doctor → toolchain check; sealed token → encrypted session id; drift → say what differs.
- **Code too.** Our own names change in code, scripts and config, including the stored DynamoDB keys `pk=killswitch` and `pk=pause` and the API error codes `cost/kill-switch` and `freshness/paused`, with a migration and a Backstage plugin release (owner: "Rename everything"). AWS names stay (for example `RedriveExecution`).
- **Follow-up work.** Docs, stops, sync words, code-design words and architecture tests, and non-answer check, evaluation and operations names.

<a id="d-216"></a>
### D-216 🟢 Guardrail and Grounding stay; audit, feedback and Backstage words; ports and adapters folders renamed *(2026-11-30, owner decision)*
- **Kept.** "Guardrail" (blocks harmful content, hides personal data) and "Grounding" (Evidence supports the Answer) are 2 separate glossary terms. The owner: "They make sense."
- **New glossary terms.** Audit record, Trace id, Feedback, Backstage backend (was proxy). The steps inside an Audit record are "steps" (was retrieval trace, TraceEvent). "Contract file" stays: a JSON file in `contracts/` that fixes a shape both sides must follow.
- **Renames in code.** Header `x-rag-proxy-secret` → `x-rag-shared-secret`; retrieval trace and `TraceEvent` → steps. The folders `src/modules/ports/` and `src/adapters/` and the `*Port` types get plain names, and AGENTS.md rule 3 follows.

<a id="d-217"></a>
### D-217 🟢 Words for people, roles, runs and freshness *(2026-11-30, owner decision)*
- **Decision.** User = an employee who asks (not colleague, client, caller). Caller = software that sends Questions for a User. Owner = the person who decides for this project; Content owner = the person who approves 1 GitLab project or Confluence space (not source owner). Roles: Builder, Deployer, Operator, Approver, Administrator (replaces "the human"); 1 person may hold several. Normally the Builder also deploys; the 2 roles are separate only for now. Run = 1 start of 1 Sync machine. Index age, Stale and Partial are glossary terms.
- **Why.** A sweep of the live docs after D-216 found these words used hundreds of times with no definition, and "owner" naming 2 different people.
- **Follow-up.** The docs sweep. No code rename: the API keeps `index.updatedAt`, `stale` and `partial`.

<a id="d-218"></a>
### D-218 🟢 The product name is "Ask the docs"; user-facing messages say what is true *(2026-11-30, owner decision)*
- **Decision.** "Ask the docs" is the name Users see, now a glossary term. The messages change: Spend stop: title "Paused: spending limit", text "Ask the docs has reached its spending limit and is not answering right now." Content pause: title "Paused for a content fix", text "Ask the docs is paused while a page is removed. Please try again later." Shared-secret refusal: "Ask the docs refused this request. If you use Backstage, sign in again." Refusal: "I couldn't find an answer to this in the docs."
- **Why.** The old Content pause text said the index was being updated, which never pauses answering. The old Spend stop text said an operator paused the service, but the Budget watcher usually sets it. "Proxy", "indexed corpus" and "grounded" are jargon for Users.

<a id="d-219"></a>
### D-219 🟢 Tier, lane and QueryClassification are gone; the API has no `lane` *(2026-11-30)*
- **Decision.** Every Question takes 1 path (D-212), so the 1-value `Tier`, the `QueryClassification` wrapper and the API field `lane` go. The classifier returns only the Identifiers (`detectIdentifiers`).
- **Changed.** `/query` responses no longer carry `lane`; the audit record has no `tier`; the metric filter `QueriesByTier` and its dashboard widget are removed (the "Outcomes" widget already counts every Question). `contracts/query-response.contract.json` drops `lanes`; its fitness test drops the Tier check (rule 9: D-212 is the record).
- **Tests removed.** The fitness check "Tier is exactly the contract lane set" and the handler test "classifies a request once": both pinned only the removed classification.
- **Deploy.** The Backstage backend passes the body through and reads no `lane`, so the API can deploy on its own.

<a id="d-220"></a>
### D-220 🟢 The domain type `Query` is now `Question` *(2026-11-30)*
- **Decision.** The glossary word is Question (D-212). The type in `src/core/entities/entities.ts` and every parameter that holds the User's Question are renamed.
- **Names chosen.** `Query` → `Question`; parameters `query` → `question` (`AnswerGenerationPort.generate`, `Router.run`, the retrievers, `AnswerPolicy.finalise`, `GroundingPort.check`, `AnswerabilityPort.assess`).
- **Kept.** Technical names: `POST /query`, the request field `text`, the query Lambda, `QueryVectors`, the Bedrock grounding qualifier `query`, `QueryOutcome`, `handleQuery`.

<a id="d-221"></a>
### D-221 🟢 The header is `x-rag-shared-secret`; the audit record says `steps` and `retrievedSources` *(2026-11-30)*
- **Decision.** Rename in 1 step, with no compatibility code (owner, 2026-11-30: production is not live). The API accepts only `x-rag-shared-secret`; a request with the old header name gets 403 `request/forbidden`.
- **Names chosen.** Header `x-rag-proxy-secret` → `x-rag-shared-secret`; Backstage config `rag.proxySecret` → `rag.sharedSecret`; environment variable `RAG_PROXY_SECRET` → `RAG_SHARED_SECRET`; code `proxySecret` → `sharedSecret`, `PROXY_SECRET_HEADER` → `SHARED_SECRET_HEADER`; Bruno variable `proxySecret` → `sharedSecret`. Audit record: `TraceEvent` → `Step`, field `trace` → `steps`; `RetrievalTraceEntry` → `RetrievedSource`, field `retrievalTrace` → `retrievedSources` (a list of retrieved keys, not steps, so it gets its own plain name). The saved query "RAG unanswered questions" reads `steps.0.type`.
- **Kept.** The Secrets Manager secret keeps its logical id `ProxySecret`, so its generated name still contains "ProxySecret": a new id would replace the secret and its value. `traceId` and "Trace id" stay.
- **Deploy.** The Backstage backend and the API must deploy together: an old backend sends the old header and gets 403 in mode `secret-header`. Audit records written before the deploy keep `trace` and `retrievalTrace`.

<a id="d-222"></a>
### D-222 🟢 The stops are renamed in code: Spend stop, Budget watcher, Content pause *(2026-11-30)*
- **Decision.** Rename in 1 step, with no compatibility code (owner, 2026-11-30: production is not live). The code reads and writes only the new stored keys, the API sends only the new error codes, and the chat UIs accept only the new codes.
- **Names chosen.** Stored keys `pk=killswitch` → `pk=spend-stop` (`SPEND_STOP_KEY`, `CostTable`) and `pk=pause` → `pk=content-pause` (`CONTENT_PAUSE_KEY`, `FreshnessTable`). Error codes `cost/kill-switch` → `cost/spend-stop` and `freshness/paused` → `content/paused` (`freshness/backend-unavailable` stays: freshness is the topic). Folder `infra/lambdas/circuit-breaker/` → `infra/lambdas/budget-watcher/`; script `pnpm run freshness:control` → `pnpm run content-pause` (`scripts/content-pause.ts`); `FreshnessGatePort`, `DynamoFreshnessGate`, `FakeFreshnessGate` → `FreshnessCheckPort`, `DynamoFreshnessCheck`, `FakeFreshnessCheck`. Log events `RAG_KILL_SWITCH_ENGAGED` → `RAG_SPEND_STOP_SET` and `RAG_BREAKER_UNRECOGNISED` → `RAG_BUDGET_WATCHER_UNRECOGNISED`. Alarms `CostControlKillSwitchEngagedAlarm` → `CostControlSpendStopSetAlarm`, `CostControlCircuitBreakerErrorsAlarm` → `CostControlBudgetWatcherErrorsAlarm`, `CostControlBreakerUnrecognisedAlarm` → `CostControlBudgetWatcherUnrecognisedAlarm`, with their metric filters and metrics (`SpendStopSet`, `BudgetWatcherUnrecognisedMessage`). The Lambda `CostControlCircuitBreaker` → `CostControlBudgetWatcher`.
- **Kept.** Table logical ids and names. The Budget watcher's log group keeps its logical id `CircuitBreakerLogs`: a new id would replace the group and drop its logs.
- **Deploy.** The Backstage backend (with the chat UI) and the API must deploy together. No Spend stop or Content pause item may be set before the first deploy with the new keys: the new code does not read `pk=killswitch` or `pk=pause`, so an old item would stop nothing.

<a id="d-223"></a>
### D-223 🟢 The texts Users see are true and plain *(2026-11-30)*
- **Decision.** The owner-approved texts of D-218, copied exactly.
- **Changed.** `REFUSAL_TEXT` is "I couldn't find an answer to this in the docs." The API sends the new Spend stop and Content pause texts (`messageForError`). The chat UI shows the titles "Paused: spending limit" and "Paused for a content fix" (`errorTitle`), and "Ask the docs refused this request. If you use Backstage, sign in again." for a 403 `request/forbidden` and a bodiless 401 or 403 (`ragErrorMessage`). The refusal title is "Couldn't find an answer"; the Backstage page names no corpus. `docs/RUNBOOK.md` lists every text in its error table.
- **Kept.** The grounding guardrail's `blockedOutputsMessaging` still says "grounded": Users never see it (the Answer policy replaces a block with `REFUSAL_TEXT`), and a change cuts a new guardrail version.

<a id="d-224"></a>
### D-224 🟢 The lease is now the Source lock in code *(2026-11-30)*
- **Decision.** Rename in 1 step, with no compatibility code (owner, 2026-11-30: production is not live). The code reads and writes only the new stored field names.
- **Names chosen.** `ingestion/common/lease.py` → `lock.py`; `DynamoSourceLease` → `DynamoSourceLock`; the stored fields `leaseOwner` → `lockOwner` and `leaseExpiresAt` → `lockExpiresAt` (`contracts/source-record.contract.json`, key `lease` → `lock`); `SOURCE_LEASE_SECONDS` → `SOURCE_LOCK_SECONDS`; `grantSourceLease` → `grantSourceLock`; `test_source_lease.py` → `test_source_lock.py`. `LeaseLost` (commit) and `LockLost` (exportBatch) were 2 near-identical errors; both are now 1 `LockLost`. The sync protocol contract and the IngestAll error name change with it.
- **Old lock item.** A lock item that an older release wrote has `leaseOwner`. The new conditions cannot take or release it, so `acquire` raises `ValueError` ("written with the old field names ... delete that item once") instead of skipping the source for ever. Test: `test_a_lock_item_with_the_old_field_names_stops_the_run_with_a_clear_message`.
- **Deploy.** Deploy only when no sync runs (no ExportAll or IngestAll execution in progress). Logical ids, table names and alarm names do not change. On the dev account, delete any leftover `lock#<source>` item once, if a run stopped by hand left one.

<a id="d-225"></a>
### D-225 🟢 The sync words are renamed in code: removal marker, last complete sync, held back, rate limit *(2026-11-30)*
- **Decision.** Rename in 1 step, with no compatibility code (owner, 2026-11-30: production is not live). The owner also decided that the word `scope` stays ("scope is fine"): `scope`, `scopes`, `stale_scopes` and the scope weights keep their names, and the glossary no longer says "avoid scope".
- **Names chosen.** Tombstone → removal marker (`removal_markers`, `marked_removed`); watermark → last complete sync (`last_complete_sync_item`, `LAST_COMPLETE_SYNC_PK_PREFIX`, contract key `lastCompleteSync`, metric `SourceWatermarkUpdated` → `LastCompleteSyncUpdated`, state `PublishWatermark-<s>` → `PublishLastCompleteSync-<s>`, `MAX_HEALTHY_WATERMARK_SILENCE_HOURS` → `MAX_HEALTHY_LAST_COMPLETE_SYNC_SILENCE_HOURS`); quarantine → held back (`HeldBack`, `held_back`; protocol field `quarantined` → `heldBack`; log event `RAG_INGEST_QUARANTINE` → `RAG_INGEST_HELD_BACK`; metric `QuarantinedDocuments-<source>` → `HeldBackDocuments-<source>`; alarms `IngestionQuarantineAlarm` → `IngestionHeldBackAlarm` and `ConfluenceIngestionQuarantineAlarm` → `ConfluenceIngestionHeldBackAlarm`); pacer → rate limit (`TestRequestRateLimit`, `RetryPolicy._rate_limit`; `callsPerMinute` is unchanged).
- **Kept.** The API field `index.updatedAt`, the stored attributes of the last complete sync item (`snapshotCapturedAt`, `indexedAt`, `jobId`, `partial`), table, bucket and log group ids.
- **Old state.** `state.json` stored the held-back documents under the key `quarantined`; it now uses `held_back`. A state that still has `quarantined` fails closed with `StateCorruptError`: reading it as empty would forget the held-back documents, and treating the whole state as empty would rewrite every object and start a full re-index. Delete the state object once and the next run rebuilds it (a state with no held-back documents has no such key and loads unchanged). Test: the "held-back documents under the old name" case in `ingestion/tests/test_sync_state.py`.
- **Deploy.** Deploy only when no sync runs. The new metric `LastCompleteSyncUpdated` has no data until the next IngestAll commit, so `IngestAllSourceFreshnessAlarm<source>` can fire once after the deploy (as on a fresh stack). On the dev account, delete `ingestion-state/<source>/state.json` once if it lists held-back documents. The renamed alarms keep their SNS action; `docs/RUNBOOK.md` and `tests/fitness/alarm-names.fitness.test.ts` carry the new ids.

<a id="d-226"></a>
### D-226 🟢 The company Evaluation set lives in `eval/company/`; the drafting script reads HTML pages *(2026-11-30)*
- **Decision.** The Deployer's company set has 1 fixed place: `eval/company/evaluation_set.json` and `eval/company/pass_marks.json`, only in the company GitLab copy. When a company file exists, `run_live_eval.mjs` (`evalSetFiles` in `eval/live-runner.mjs`) and `eval/score.py` (`eval_file`) use it instead of the sample file; each file falls back on its own. No env variable: the path is the switch. `tests/evaluation-set-corpus.test.ts` still checks only the sample set against the sample corpus; `tests/company-eval-set.test.ts` checks the company files' shape only when they exist, and `tests/live-eval-script.test.ts` stubs whichever set the CLI runs, so a company set passes the green checkpoint.
- **Drafting.** `eval/draft_evaluation_set.py` reads `*.md` and `*.html` pages. An HTML page (Confluence, D-126) gives its text through the standard library `html.parser`, without `script` and `style`. The source path comes from the metadata `url` when there is one: from `spaces/` on for Confluence, the file path after `/-/blob/<branch>/` for GitLab, so a case drafted from a copy of the Corpus bucket matches its citation (`citesSource`).
- **Deployer.** `DEPLOYER.md` section 5, check 8: after a sync completes, copy the Corpus bucket, draft, the owner approves each case, save the 2 files, run the Evaluation and report the scores. Section 2 tells the owner this comes later; sections 3 and 8 and `AGENTS.md` "Two roles" add the 2 files to what the Deployer may change. The scores block nothing (D-213).
- **Tests.** `test_the_scorer_uses_the_company_set_and_pass_marks_when_they_exist`, `test_reads_an_html_page_as_text_under_its_confluence_path`, `test_reads_the_sample_confluence_pages`, `test_a_gitlab_page_in_a_corpus_bucket_copy_takes_its_path_from_its_url`, `test_drafts_from_an_html_page_with_its_text_not_its_markup`, the vitest "runs the company set and pass marks when they exist" and the company shape checks.
- **Not changed.** The opt-in scheduled runner (`evalSchedule`, `infra/constructs/evaluation-schedule-construct.ts`) still bundles the sample files; `scripts/retrieval-ab.ts` still reads the sample set.

<a id="d-227"></a>
### D-227 🟢 The non-answer check, evaluation and operations names are renamed in code *(2026-11-30)*
- **Decision.** Rename in 1 step, with no compatibility code (owner, 2026-11-30: production is not live). The renamed context key, env variables, contract and Lambda change together.
- **Non-answer check.** `BedrockAnswerability` → `BedrockNonAnswerCheck` (`bedrock-non-answer-check.ts`); `AnswerabilityPort` → `NonAnswerCheckPort` (`non-answer-check-port.ts`); `FakeAnswerability` → `FakeNonAnswerCheck`; `AnswerabilityError`/`AnswerabilityDecision` → `NonAnswerCheckError`/`NonAnswerCheckDecision`; env `ANSWERABILITY_CHECK` → `NON_ANSWER_CHECK`, `ANSWERABILITY_MODEL_ARN` → `NON_ANSWER_CHECK_MODEL_ARN`; context `answerabilityModelArn` → `nonAnswerCheckModelArn`, `answerabilityCheck` → `nonAnswerCheck`; the audit step type `answerability` → `non-answer-check` and error kind `answerability/backend-unavailable` → `non-answer-check/backend-unavailable` (the saved unanswered-questions query follows); the optional tagged profile `AnswerabilityProfile` → `NonAnswerCheckProfile`.
- **Evaluation.** `eval/golden_set.json` → `eval/evaluation_set.json`; `eval/bars.json` → `eval/pass_marks.json` (and the company files of D-226); `draft_golden_set.py` → `draft_evaluation_set.py`; `score.py --golden`/`--bars` → `--set`/`--pass-marks`; report key `bar` → `pass_mark`, output `BELOW BAR` → `BELOW PASS MARK`; fixtures `golden.json`, `bars.json`, `observations-at-bar.json`, `observations-below-bar.json` → `evaluation_set.json`, `pass_marks.json`, `observations-at-pass-mark.json`, `observations-below-pass-mark.json`; `GoldenCase` → `EvalCase`; `tests/golden-set-corpus.test.ts` → `tests/evaluation-set-corpus.test.ts`. "Eval judge" keeps the word judge. The reviewed draft keeps its name (a record).
- **Operations.** `scripts/smoke.mjs` → `scripts/quick-check.mjs`, `pnpm run smoke` → `pnpm run quick-check`, `RAG_SMOKE_*` → `RAG_QUICK_CHECK_*`, last line `QUICK CHECK OK`; `scripts/doctor.sh` → `scripts/toolchain-check.sh`; `deploy-dev.sh --preflight` → `--checks` (`pre_deploy_checks`, `CHECKS_SKIP_MODEL_PROBE`, last line `pre-deploy checks: all checks passed`); `infra/model-residency.ts` → `infra/model-region-check.ts` (`checkModelRegion`, `modelRegionReport`, `ModelRegionResult`, shell `check_model_region`); `edgeGate` → `apiEntryChecks`; `sealSession` → `signSession`. Test files follow (`quick-check-script`, `toolchain-check-script`, `deploy-checks-cli`, `model-region-check*`). CORS "preflight" is the HTTP name; the docs now say "OPTIONS route".
- **Signed, not encrypted.** D-215 says "encrypted session id". The session token is the Bedrock id in clear text plus an HMAC, so the code and docs say "signed session id" (owner confirmed, 2026-11-30).
- **Kept.** Table, bucket, log group, KB and vector index ids; alarm names (none had these words); AWS API names.
- **Deploy.** The Deployer's `deployment/production.json` must rename `answerabilityModelArn` to `nonAnswerCheckModelArn` in the same release if it sets it (the repo copy does not); the old key is refused as unknown. A dev deploy that set `ANSWERABILITY_MODEL_ARN` now sets `NON_ANSWER_CHECK_MODEL_ARN`. When a separate non-answer check model is set, the deploy replaces its tagged profile (new logical id).

<a id="d-228"></a>
### D-228 🟢 Code-design words become plain words in code: interfaces, implementations, architecture tests *(2026-11-30)*
- **Decision.** No logic change. Folders, files and types take the D-215 words, in 1 step with no compatibility code.
- **Folders.** `tests/fitness/` → `tests/architecture/`, and `*.fitness.test.ts` → `*.architecture.test.ts`. `src/modules/ports/` → `src/modules/interfaces/`. `src/adapters/` → `src/implementations/`.
- **Why `implementations/`, not `aws/`.** The folder holds the AWS code (`bedrock/`, `dynamo/`, `s3vectors/`, `cloudwatch/`, `sns/`, `secrets/`), the test doubles (`fake/`, `test-support/`), the HTTP entry (`serving/`) and the feedback stream entry (`notify/`). The fakes and the entries are not AWS code, so `aws/` would mislead. Each file there is an implementation of an interface or an entry that uses one.
- **Types.** Each `*Port` type drops the suffix: `AnswerGeneration`, `AuditLog`, `ConversationStore`, `CostGuard`, `ExactLookup`, `Feedback`, `FreshnessCheck`, `Grounding`, `NonAnswerCheck`, `NotifyCap`, `OpsNotifier`. No plain name collided with an existing class or type: the implementations keep their own names (`ConverseGeneration`, `DynamoCostGuard`, `BedrockNonAnswerCheck`, `FakeFeedback` and others). The files drop `-port`: `answer-generation.ts`, `non-answer-check.ts`, `freshness-check.ts` and the others.
- **Other file names.** `tests/architecture/port-fake-coverage` → `interface-fake-coverage`; `answer-generation-seam.test.ts` → `answer-generation-fake-contract.test.ts`.
- **Architecture test rewrite (rule 9 record).** `interface-fake-coverage.architecture.test.ts` found interfaces by the name pattern `\w+Port`. That pattern no longer exists. It now requires a fake for every interface in `src/modules/interfaces` that declares a method; interfaces with fields only are data shapes. The set is the same 11 as before, and the rule is as strict as before: it does not depend on how an implementation is written. `no-aws-in-core.architecture.test.ts` names `src/implementations/`. All other moved architecture tests keep their assertions; only names, paths and comments changed. This entry is the rule 9 record for the moved tests.
- **Words in comments and agent files.** port → interface; adapter → implementation; seam → dropped or described; composition root → wiring file; fitness test → architecture test; one-way door → "cannot change in place"; blast radius → "what it affects"; fails soft, fails closed and fail open → what happens. Python names stay (`adapter.py`, `SourceAdapter`, `ports.py`, `aws_adapters.py`): they are the code names in `ingestion/` and they call GitLab and Confluence, not AWS (owner: keep them, 2026-11-30). Hyphenated code values such as `'fail-closed'` in `AUDIT_FAILURE_POLICY` stay.
- **Docs.** `AGENTS.md` rule 3 and rule 9, `src/AGENTS.md`, `tests/AGENTS.md`, `docs/system/architecture.md` and `docs/system/diagrams.md` use the new words. Other docs prose belongs to the docs sweep; there only the exact paths and code names changed.

<a id="d-229"></a>
### D-229 🟢 The live docs use the glossary words; a test keeps the retired words out *(2026-11-30)*

*Update 2026-11-30:* The code and requirement references listed as open below were later resolved by [D-231](#d-231) and [D-236](#d-236).

- **Decision.** Every live doc now uses the `GLOSSARY.md` words of D-212 to D-218, and backticked code names are the new names of D-219 to D-228. Swept: every live Markdown file (`LIVE_DOCS`: all `.md` files outside the decision log, `docs/adr/`, `docs/plans/`, `docs/archive/` and `docs/research/`), the `mkdocs.yml` nav label, and the code comments in `src/`, `infra/` and `ingestion/` that said "spine" or "evidence" for files in S3. In the work items, only renamed code names and paths changed. `presentation/` belongs to its own change.
- **Signed, not encrypted.** The session token is a signed session id (D-227); the docs-sweep table now says so.
- **Notable edits.** `docs/manual-cdk-deployment.md` "Launch gate: proof before trial traffic" is now "Checks before access opens". NFR-QUAL-09 measures quality on the real Corpus and blocks no release (D-213). `docs/system/system-map.md` "The 4 planes" is now "The 2 parts". The RUNBOOK heading is now "Spend stop (blocks all `/query` spend)". Old UI texts quoted in the docs now match the D-223 texts.
- **Guard test.** `tests/glossary-terms.test.ts` fails on a retired word in a live doc, with the file and line. It also covers `presentation/`, and skips `GLOSSARY.md` and `docs/glossary.md`, which hold the _Avoid_ lists. Words: watermark, tombstone, kill switch, circuit breaker or breaker, lease, spine, golden set, answerability, fitness, quarantine, pacer, launch gate, Gate 2, answer lane, QueryClassification, proxy secret, operator pause (and urgent withdrawal pause, freshness pause, freshness gate), emergency stop, eval harness, smoke test, composition root, one-way door, blast radius, sealed token, model residency, retrieval trace and TraceEvent, source owner, four planes and target stack, incremental sync. Words that have other correct meanings (user, owner, query, client, caller, execution, trace, edge, drift, proxy, adapter, evidence, judge, tier) are not in the test: a sentence must be read to judge them.
- **Allowlist (1 entry).** `eval/AGENTS.md` names the reviewed draft, a record whose name D-227 keeps.
- **Old words left, with reasons.** query: `POST /query`, the query Lambda and API, `--query`, Logs Insights queries, technique names ("query decomposition"), the Bedrock grounding input `query`, and the quoted UI text "The daily query allowance ..." (`messageForError`, `src/modules/serving/handler.ts`; a code change). proxy: Backstage's own proxy plugin (`rag.transport: proxy`, `/api/proxy/rag`, `proxy.endpoints`), the API Gateway Lambda proxy integration, a generic network proxy, and the logical id `ProxySecret` (D-221). adapter and ports: the Python names `adapter.py`, `SourceAdapter`, `ports.py`, `aws_adapters.py` (D-228); prose says "source adapter" only where it names that code. evidence: the glossary Evidence (Passages), "evidence" as proof, and code names (`evidenceText`, `exactEvidenceVersion`, `no-evidence`). execution: Step Functions names (`StartExecution`, `RedriveExecution`, `ExecutionsFailed`, `*ExecutionsAlarm`, execution name), "Lambda execution environment", "Concurrent executions". tier: `guardrailTier`, the Bedrock guardrail tier. edge: the API Gateway endpoint type `EDGE`, graph edges, a Mermaid subgraph id. trace: Trace id, the Bedrock guardrail trace setting, X-Ray. judge: "Eval judge", the AgentCore built-in judges, `--judge agentcore`, `builtin_judges.py`, "LLM-as-judge". owner: the Owner, the lock field `lockOwner`, a Unix file owner, the Backstage owner. human: the "HUMAN ONLY" step markers that `tests/deploy-guide.test.ts` requires, and "humans" for people as against services. drift: the test name `doc-drift`. residency: data residency (NFR-SEC-16), not the model Region check. surface: CSS colour tokens and "surface" as a verb in `frontend/docs/`. hold or held: the state name `NotifyHold-n`, `heldBy`, the quoted email subject "lock held until it expires". `CircuitBreakerLogs` is a kept logical id (D-222).
- **Owner answers (2026-11-30).** The weekly unanswered-questions report stays with "the RAG service owner". The person who deploys dev from a laptop is the "Developer" (`docs/system/journey-deployer-owner.md`); this conflicts with the Builder entry in `GLOSSARY.md` (_Avoid_: developer), which must follow. "Backstage administrator" sets the shared secret. Our config value `rag.transport: 'proxy'` is renamed in code.
- **Open (the code and data parts are follow-up work).** `eval/pass_marks.json` "note" still says the pass marks gate a launch (ADR-0002); it is data, not a doc, and must follow D-213. NFR-FRESH-02 cites a test name that no longer exists. Functional requirements §12 cites the earlier golden-set task, which the real-corpus Evaluation set work replaced.

<a id="d-230"></a>
### D-230 🟢 5 people-roles, not 8; the Content pause records `pausedBy` *(2026-11-30)*
- **Decision.** The people-roles are User, Content owner, Owner, Developer and Deployer. The Caller stays: it is software. 1 person may hold several roles.
- **What folded where.** Approver (reads a production deploy diff, gives the written yes) → Owner. Operator (reads the alarm emails, acts on the runbook, sets and clears the stops) → Owner. Administrator (the AWS admin steps an agent cannot do) → Deployer. `GLOSSARY.md` lists the folded words in the _Avoid_ lines.
- **Docs and comments.** Every live doc and every code comment uses Owner or Deployer. Where the old word meant something else, it stays: the Backstage administrator of the host app, and "operator" in a technical sense (the ASL simulator test).
- **Code.** `scripts/content-pause.ts` takes `--by <name>` (was `--operator`) and stores the attribute `pausedBy` (was `operator`). The resume path already stored `resumedBy`. `#operator` needed an alias only because OPERATOR is reserved; `pausedBy` needs none. Production is not live: no compatibility code, and `RUNBOOK.md` and `scripts/try-it.sh` show the new flag.
- **Test.** `tests/glossary-terms.test.ts` guards `approver`. It does not guard "operator" or "administrator": they have other meanings.
- **Not changed.** The managed policy description "Attach to every operator role" (`infra/ingestion-stack.ts`): a description change replaces the policy. The test text "Paused by an operator." (`frontend/packages/rag-chat-core/test/answer-view.test.ts`) is a test input, not a shipped text.
- **Developer, not Builder** (owner, 2026-11-30). The role that changes this repository is the Developer; "builder" is on its _Avoid_ line.

<a id="d-231"></a>
### D-231 🟢 Code follow-ups from the glossary sweep *(2026-11-30, owner answers)*
- **Daily question cap text.** Users now read "Ask the docs has reached its daily question limit. It resets tomorrow." (was "The daily query allowance for this service has been used up."), in the D-218 style. The `CapReachedAlarm` description says "daily question cap".
- **`rag.transport: 'proxy'` stays.** It selects Backstage's own proxy plugin, whose names (`getBaseUrl('proxy')`, `/api/proxy/rag`) we cannot change. The glossary's "proxy" _Avoid_ entry is about our Backstage backend, not this plugin. No breaking change to the host's `app-config.yaml`.
- **`SyncNoRedrive` description** says "Owner and Deployer role" (D-230). A description change replaces this managed policy: after the next dev deploy the Deployer attaches the new policy again. Production is not live.
- **`eval/pass_marks.json` note** says a score below its pass mark is reported as a regression and blocks no release (D-213).
- **Comments.** "Query pipeline" → "answer path" in `src/` and `src/AGENTS.md`.
- **Kept (owner).** The ingestion names `adapter.py` and `SourceAdapter` (D-228).

<a id="d-232"></a>
### D-232 🟢 Tests remove their CDK output folders *(2026-11-30)*
- **Problem.** A CDK `App` without an `outdir` synthesizes into a new `cdk.outXXXXXX` folder (about 44 MB) in `os.tmpdir()`, and nothing removed it. One `pnpm run check` added 184 folders; on 2026-11-28 there were 1,673 (30 GB).
- **Fix.** `tests/support/test-app.ts` has `testApp(props)`: each call makes its own `mkdtemp` folder, and an `afterAll` removes them when the test file ends. Parallel workers never share a folder. `synthStacks`, `synthRetrieval`, `synthIngestion` and the 3 direct `new App()` calls use it. `buildApp` (`infra/app.ts`) takes an optional `outdir` as its 2nd argument; 3 tests pass `testOutdir()` (the CLI passes none). Importing `infra/app.ts` no longer calls `buildApp()` itself: it runs only when the file is the entry point (`cdk synth`), because each import made 1 more `cdk.out` folder. The `sync-machines` and `region` architecture tests changed only to use the helper; their assertions are the same.
- **Guard.** `tests/test-app-outdir.test.ts` fails when a test file has `new App(` without an `outdir`, or `buildApp(` without `testOutdir()`. Planted case: it failed and named the file; the plant is removed.
- **Result.** A full `pnpm run check` adds 0 folders to `os.tmpdir()` (counts in the commit message).

<a id="d-233"></a>
### D-233 🟢 Each source approval is recorded per deploy; no approvals file *(2026-11-30, owner decision)*
- **Decision.** Before a deploy, the Deployer gets from the Owner the Content owner's name and the approval date for every GitLab project and Confluence space it lists, and puts the list in the deploy report. The Developer copies it into this log. A project or space with no recorded approval is not listed (`DEPLOYER.md` section 2, step 5).
- **Why not a file with a validator.** An approvals JSON file checked by `infra/deployment-config.ts` was proposed. This is an internal tool with few sources: a recorded list gives the same evidence with no new code.
- **Changed.** FR-ING-11 now names this step; it stays Partial until the first list is recorded.

<a id="d-234"></a>
### D-234 🟢 Overlapping follow-ups keep both turns: conditional save, 1 retry *(2026-11-30, owner decision)*
- **Problem.** `DynamoConversationStore.save` wrote the window with an unconditional `PutItem`. When 2 follow-ups in 1 session overlapped (2 browser tabs), both read the same window and the second write replaced the first turn with no report.
- **Decision.** The owner chose a retry, not a busy error. `save` writes with `ConditionExpression` `lastTurn = :prev` (the new turn's number minus 1), or `attribute_not_exists(sessionId)` for turn 1. On `ConditionalCheckFailedException` it reads the item again (strong read), puts the new turn after the stored turns under the next number, keeps the last `CONVERSATION_WINDOW_TURNS` (3) turns, and writes once more with the condition on the new version. A second conflict returns `conversation/backend-unavailable`; the handler already records that as `sessionSaveFailed` and the answer still returns.
- **Changed.** No new error kind, contract, frontend or IAM change: a conditional `PutItem` is still `dynamodb:PutItem`, and the retry read is `GetItem`. The `ConversationStore` signature is the same; the store derives the expected version from the turns it gets. `HISTORY_TURNS` in `converse-generation.ts` now reads the shared constant `CONVERSATION_WINDOW_TURNS`. The question the second tab asked was answered without the first tab's turn in its prompt; only the stored history is repaired.
- **Tests.** `dynamo-conversation-store.test.ts`: new-session condition, lost race keeps both turns in order, second conflict is a typed error.

<a id="d-235"></a>
### D-235 🟢 Hybrid is the only retriever: the `semantic` mode and the A/B script are gone *(2026-11-30, owner decision)*
- **Problem.** Production ran hybrid retrieval only (D-180, D-203), but the `semantic` mode (`RETRIEVAL_MODE`, context `retrievalMode`, the KB `Retrieve` call) stayed as an opt-in switch. No deployment used it. It was a second retrieval path to test, document and keep working.
- **Decision.** Remove it. Hybrid retrieval is the only retriever. Production is not live, so no compatibility code stays.
- **Removed.** `semanticRetriever`, `retrieve`, `vectorSearchConfiguration`, `RetrievalMode` and `KnowledgeBaseSettings` (`knowledge-base-retrieval.ts` keeps `toPassage`, `objectKey`, `Retriever` and the default top-k); the `RETRIEVAL_MODE` env variable and its contract row; the context key `retrievalMode` and `parseRetrievalMode` (a reviewed config that still sets `retrievalMode` now fails as an unknown key); the `bedrock:Retrieve` grant and the KB ARN resource on the query role (nothing else calls `Retrieve`); `makeBedrockAgentRuntimeClient` and the first constructor argument of `ConverseGeneration` (the Rerank client in eu-central-1 stays); the audit field `retrievalMode` (1 value tells nothing; `hybridFallback` stays); `scripts/retrieval-ab.ts` and `tests/retrieval-ab.test.ts` (Gate A is done; the reranker is measured with `eval:live` and `eval/score.py`, not with this script).
- **Changed.** `ConverseGenerationConfig.retriever` is required. `VECTOR_INDEX_ARN` and `EMBEDDING_MODEL_ARN` are now `required` in the env contract, and the index grant is unconditional. `KNOWLEDGE_BASE_ID` stays in the env and the contract because the infra tests find the query Lambda by it; nothing in the answer path reads it now. Rule 9 record: `tests/architecture/env-contract.architecture.test.ts` now pins "no `RETRIEVAL_MODE`, no `bedrock:Retrieve`".
- **Not changed.** The Knowledge Base and its data sources (ingestion fills the S3 Vectors index through the KB). Semantic **chunking** (ADR-0021, D-128).
- **Tests.** `pnpm run check`: 1084 passed, 2 skipped (was 1099 passed, 2 skipped). The 15 removed tests are all semantic: 3 in `retrieval-ab.test.ts`; 5 in `knowledge-base-retrieval.test.ts` (2 `vectorSearchConfiguration`, 3 `retrieve`); 1 in `document-metadata-contract.test.ts` (KB `Retrieve` filter key); 2 in `compose.test.ts` (semantic leaves the KB `Retrieve`, unknown mode); 1 in `converse-generation.test.ts` (semantic mode reported); 1 in `deployment-config.test.ts` (`retrievalMode` key); 2 in `hybrid-retrieval-wiring.test.ts` (default and semantic ARNs, unknown mode). Tests that used a fake KB `Retrieve` client now use a fake retriever.

<a id="d-236"></a>
### D-236 🟢 Requirement pages: 6 status values, no hand-made totals, short evidence; owner answers on personal data *(2026-11-30, owner-approved cleanup)*
- **Status values.** `functional-requirements.md` and `non-functional-requirements.md` allow only `Implemented`, `Partial`, `Planned`, `Unverified`, `Not built (owner decision)` and `Retired`. A status has no qualifier; a limit or a missing proof goes in another column.
- **Re-tagged `Not built (owner decision)`.** FR-ANS-10 (streaming, precluded by ADR-0019); NFR-QUAL-08 (a score floor, measured and rejected); NFR-FRESH-07 (no deletion-speed guarantee); NFR-REL-01; NFR-REL-02; NFR-SEC-04; NFR-SEC-06. NFR-SCALE-07 stays `Implemented`: S3 Vectors is built.
- **Qualifiers moved.** FR-OPS-01, FR-OPS-03 and FR-EVAL-02 are `Implemented`: tests exercise them, which the page's definition of `Implemented` covers. FR-EVAL-05 and FR-EVAL-10 are `Partial`. NFR-SCALE-05 is `Implemented`: `check_metadata_cap` enforces the cap, with tests and the D-163 live check; "not measured against a real corpus" moved to the source column.
- **Merged.** NFR-REL-15 went into NFR-OPS-09 (the same D-22 fact). NFR-REL-02 now names point-in-time recovery on `FreshnessTable` and `FeedbackTable` in production and the versioned Corpus bucket (30-day noncurrent expiry); there is still no DR plan or promised restore time (D-26).
- **Totals removed.** The hand-made status tables (FR section 9, NFR section 11) had wrong totals. They are deleted; the later sections moved up 1 number. No page or test cited them.
- **Evidence cells.** Each "How we know" cell is now the test files plus a link to the dated live record (live 11-18 and live 11-26, both since deleted) or the D-entry. A still-missing proof keeps 1 sentence. FR-RET-07 and FR-ING-12 now cite `hybrid-retrieval.ts` for the `deprecated` filter (D-235).
- **Stale references.** Live docs no longer call the real-corpus Evaluation set open: it is a Deployer step (`DEPLOYER.md` section 5, check 8; D-226). `architecture.md`, `diagrams.md` and `eval/AGENTS.md` no longer name a semantic retriever (D-235).
- **Personal data, owner answers.** Personal data is deleted by automatic expiry: audit records and operational logs after 1 month, feedback after 30 days, conversation turns 24 hours after the last turn; TTL deletion can lag. Only the Owner's AWS role reads the audit logs and holds `logs:Unmask`. NFR-SEC-15 and `data-flow-inventory.md` say so. Still open: the reader role for the feedback table and the corpus bucket, and the Content owner recertification period; that work stays waiting on owner information.

<a id="d-237"></a>
### D-237 🟢 Docs: 1 home per repeated fact; 6 duplicate diagrams removed *(2026-11-30, owner-approved cleanup)*
- **Problem.** A review found 5 facts stated in full in 11 to 20 live docs each. The copies agreed, but each copy is a place to drift and to search.
- **Homes.** Daily question cap and monthly budget: `DEPLOYER.md`, "The file, filled" (code: `infra/config.ts`, `deployment/production.json`). Sync hours: `architecture.md`, "The ingestion path, end to end" (code: `infra/constructs/sync-timing.ts`). API mode `none`: ADR-0019 and `system-map.md`, "Read this first: access and status". Retention: `data-flow-inventory.md`. Other pages now link to the home or drop the value.
- **Kept inline on purpose.** `AGENTS.md` rule 8, `DEPLOYER.md`, `docs/RUNBOOK.md` and `deployment/README.md` (an operator or agent acts there); `system-map.md` "Where it runs" (the dev-status home); `deploy-dev-from-a-laptop.md` (a step-by-step procedure, and `tests/deploy-guide.test.ts`); `alternatives-and-cost.md` cost tables (the values are the calculation); `journey-content-owner.md` longest-wait analysis; `journey-employee.md` "How long" column; `owner-checklist.md` row 2.1 (the owner decides the mode there); the dev MCP gateway notes in `connect-ai-coding-tool.md` and the dev guide (a different URL); `failure-modes.md` S1 and Q2.3 (the risk register); `src/AGENTS.md` (code rules for the conversation store); the slides and `qa-prep.md`.
- **Diagrams removed from `system/diagrams.md`.** Section 1 "Context" (5 diagrams): its parts repeat "The system on AWS" on the same page, the system map "Flow" and the employee journey. Section 8 "Answer generation implementations" (1 diagram): section 4 part 3 draws the same call sequence in more detail, and `architecture.md` stages 5 to 7 hold its text. No page linked either section. The other sections moved up 1 number (now 1 to 8); `system-map.md` section references follow.
- **Failure modes.** The page has no first-action column, so little repeated the runbook. 4 "Closes it" cells (D1.2, D3.1, D3.2, O8) now link to the runbook alarm row instead of restating its action. The failure analysis stays.
- **Stale values fixed.** `failure-modes.md` Q5.5 and O3 used a dev cap of 10; they now name no value.

<a id="d-238"></a>
### D-238 🟢 Personal data: the last owner answers *(2026-11-30, owner decision)*
- **Readers.** Only the Owner's AWS role reads the audit logs, the Feedback table and the Corpus bucket. The Lambdas keep their own service access. The account administrator creates that role; this repo defines none.
- **Recertification.** No fixed period. An approval stays until the Content owner withdraws it or the project or space gets a new Content owner; then a new approval is recorded (D-233).
- **Withdrawn document.** It leaves the index by the next sync (at most about 15 hours). Faster on request: the Owner sets the Content pause and runs a sync (`docs/RUNBOOK.md`).
- **Changed.** `docs/system/data-flow-inventory.md` (no `OWNER:` item left, no longer a draft) and `docs/owner-checklist.md` rows 3.1 and 3.2. The personal-data work is done.

### D-239 🟢 Structure review: fewer repeated pages *(2026-11-30, owner decision)*
- **Changed.** The home page lists the overview pages with 1 line each, links the "Current decisions" table and the system map status block, and no longer says the navigation lists every document. `docs/owner-checklist.md` loses rows 3.1 and 3.2 (recorded in D-236 and D-238); the old row 3.3 is now 3.1. `docs/RUNBOOK.md` "What's deployed" and "Deploy a change" shrink to links to `DEPLOYER.md`, the dev guide and `docs/system/services.md`. The steps in `docs/system/journey-deployer-owner.md` are numbered steps, not a table.
- **Not done: new dashboard or register pages.** The "Current decisions" table and the system map already hold those facts (D-237).
- **Not done: split the runbook.** An architecture test pins its alarm table, and many pages link its anchors.

<a id="d-240"></a>
### D-240 🟢 Language review: small fixes; conflict-copy guards removed *(2026-11-30, owner-approved)*
- **Changed.** The home page Deployer path links `13_connecting_data_sources.md` once, as "Sources and tokens", not twice under 2 names. The heading "The one hinge decision" is now "Main architecture decision". The system map "Where it runs" block and the "Current decisions" table carry the date 2026-11-30. The checkout no longer syncs through a cloud drive, so every note and guard about conflict copies ("name 2.ts") is gone: the `system-map.md` note, 2 `AGENTS.md` gotchas, the `.gitignore` rule, the `mkdocs.yml` `exclude_docs` lines, the `scripts/toolchain-check.sh` check, and their mentions in 2 research pages. 2 long shell comments in `docs/RUNBOOK.md` are now 1 line each. The runbook step "Re-enable the schedule soon" now names its condition: when the cost cause is fixed.
- **Not reopened.** The same review asked again for a runbook split and new register pages. D-239 still holds.

<a id="d-241"></a>
### D-241 🟢 Documentation restructuring *(2026-11-30, owner request)*

- **Accuracy batch.** Correct current API and cost-control names, removal timing, budget limits and source-secret placeholders. Keep historical decisions intact.
- **Evidence.** `infra/api-protection.ts`, `infra/ingestion-stack.ts`, `src/implementations/dynamo/dynamo-cost-guard.ts`, `src/implementations/dynamo/dynamo-conversation-store.ts`, and D-203, D-213, D-221, D-227, D-235 and D-238.
- **Limits.** The removal procedure for retained production resources needs the Owner's authorization. Dated research stays outside this change.
- **Operating pages.** Group release checks by action and result. Add symptom routes and separate dev reset from production recovery. Check deployment targets before starting jobs.
- **System pages.** Group code-tour stages and deployment diagrams by task. Put cost-model limits before the estimates and retain requirement IDs.
- **Navigation and history.** Group agent navigation by task. Add dated pointers where later decisions supersede historical statements.
- **Slide images.** Capture the deck diagrams as still images and step animations. Keep Mermaid diagrams and use scrollable regions for dense images.

<a id="d-242"></a>
### D-242 🟢 Frontend: only the 2 Backstage plugins remain *(2026-11-30, owner decision)*
- **Decision.** The owner asked to remove every frontend part that is not needed. The frontend is now the 2 Backstage plugins in 1 pnpm workspace, with 1 lock file.
- **Removed, with the reason.**
  - The standalone app `frontend/apps/standalone`: a dev-only page, never hosted. The chat runs only inside Backstage. FR-UX-03 is `Retired`.
  - The packages `@rag/chat-core` and `@rag/chat-ui`: only the standalone app needed a separate copy. Their code moved to `frontend/packages/backstage-plugin-rag/src/chat/` (`react.ts` is now `hooks.ts`). So `vendor-shared.mjs`, the 2 plugin lock files and the `backstage:install`, `backstage:check` and `backstage:portability` scripts are gone. CI has 1 `frontend` job; `pnpm run pack:check` checks both tarballs.
  - `RagPage` and `rootRouteRef`: a second surface next to the widget. `@backstage/core-components` went with it.
  - `@material-ui/lab`: nothing imported it.
  - `rag.transport: proxy`: it skipped the backend plugin, so it skipped the per-user limits (D-139) and the `x-rag-user` hash.
  - `rag.apiProtection.mode`: it accepted only `none`.
  - The global-`fetch` fallback and the string base URL of `RagClient`: no caller used them. `<RagChat>` takes only `client`.
- **Tests.** Frontend 183 (plugin 150, backend plugin 33), down 5: the tests of the removed features.
- **Note.** The merged lock file resolves `@backstage/core-plugin-api` 1.13.0 and `@backstage/backend-plugin-api` 1.12.0. The declared minimums stay at Backstage 1.51.0 (D-140).

<a id="d-243"></a>
### D-243 🟢 Chat: "docs", not "index", in the freshness lines *(2026-11-30, owner decision)*
- **Decision.** The owner found "index" unclear for a reader of an answer. The chat now says "docs" in the freshness lines under each answer. The API fields (`index`, `updatedAt`, `stale`, `partial`) and the glossary terms do not change. "Refreshed" is an owner-approved exception to the Sync _Avoid_ list, for reader-facing chat text only.
- **Wording.** Age: "Docs last refreshed 3 hours ago" (was "Index updated 3 hours ago"). No last complete sync: "Docs not refreshed yet". Stale: "These docs may be out of date. Recent edits could be missing." Partial: "Some docs could not be refreshed."
- **Where.** `toIndexView` in `frontend/packages/backstage-plugin-rag/src/chat/answer-view.ts`; `frontend/docs/backstage-chat-ui-design.md`; the plugin README; `docs/system/journey-employee.md` and `journey-content-owner.md`.
- **Tests.** 17 assertions updated, including the fresh-index check that the partial warning is absent. Frontend 183 (plugin 150, backend plugin 33), unchanged.

<a id="d-244"></a>
### D-244 🟢 The review does not count a rolled-back first create as a deployed stack *(2026-12-01)*
- **Decision.** `stackExists` in `scripts/deploy-production.ts` reads the stack status. `isDeployedStatus` returns false only for `ROLLBACK_COMPLETE`. Every other status counts as deployed, so the cost-tag and index-mode checks still fail closed.
- **Why.** A failed first create leaves the stack in `ROLLBACK_COMPLETE` with no deployed resources. The review counted it as deployed and refused a retry for an inactive cost tag and an unreadable index.
- **Limit.** Production stacks have termination protection, so the CDK CLI cannot delete the rolled-back stack by itself. The person with AWS admin rights still deletes it and the resources it kept (`DEPLOYER.md` section 4, step 8; `docs/manual-cdk-deployment.md`).
- **Tests.** `tests/deploy-production.test.ts`: 3 new tests.

<a id="d-245"></a>
### D-245 🟢 The engine, not the Source, keeps an unreadable scope *(2026-12-01)*
- **Decision.** A Source adapter lists 1 scope with `list_scope(state, scope)` and lets `ScopeUnreadable` propagate. `export_batch` catches it (`_list_scope` in `ingestion/common/engine.py`): it keeps that scope's stored keys and stored cursor and records the scope as stale. `ChangesBuilder`, `keep_stale` and the full-listing `scopes=None` path are deleted.
- **Why.** "Nothing is marked removed because it could not be read" is an engine safety rule. Each adapter had to repeat it correctly, and the full-listing path ran only in tests. The adapter interface is now smaller, so a new Source (D-50) cannot forget the rule.
- **Unchanged.** The Sync State bytes, the per-scope metering and log lines, and `fail_closed_when_every_scope_is_stale`.
- **Tests.** `ingestion/tests/test_engine.py` `TestUnreadableScope`: 2 new tests. Deepening 2026-12.

<a id="d-246"></a>
### D-246 🟢 The Router saves the conversation turn after the Answer policy *(2026-12-01)*
- **Decision.** A new module, `src/modules/conversation/conversation.ts` (`Conversation`), owns the `ConversationStore` port. The Router opens the Conversation before generation and records the turn after `AnswerPolicy.finalise`. A refused or blocked turn, or a gate error, is stored with an empty answer. `AnswerGeneration.generate(question, history)` gets the answered turns and no longer touches the store.
- **Why.** `ConverseGeneration` saved `draft.text` before the gate ran. A draft that grounding or the non-answer check refused stayed in the history, and the next follow-up sent it to the model. That broke the 1-gate rule (D-49) for what the model reads as history. The code called it an "accepted gap"; it is now closed.
- **Changed.** The `session-save-failed` audit step is gone; the `sessionSaveFailed` audit field still records every failed save. The `session-read-failed` step is unchanged. The stored item shape and the D-234 conflict handling are unchanged. As before, a generation error saves no turn and returns no session. A turn whose request deadline passed is not saved: the caller already got the timeout (a review found this after the change).
- **Tests.** `src/modules/conversation/conversation.test.ts` (12, moved from `converse-generation.test.ts`); `router.test.ts`: refused, non-answer, follow-up history, save failure and generation-error cases. Deepening 2026-12.

<a id="d-247"></a>
### D-247 🟢 1 checkpoint is planned by 2 pure functions *(2026-12-01)*
- **Decision.** `_Run.checkpoint` in `ingestion/common/engine.py` calls `plan_checkpoint` (the seen rules, the held-back filter, the keys to withdraw, and the write plan) and `finish_state` (the full next Sync State: entries, withdrawn entries, held-back, stale and cursors). In between it only does the writes, deletes and `deprecated` marks. `next_state` and `_cursors` are folded into `finish_state`; `plan_sync` became internal.
- **Why.** The pure planner had 19 tests, but its caller built the seen set and patched the state by hand after it, and no test checked those rules directly. Now the rules sit behind 1 tested interface, and no code changes a Sync State after it is built.
- **Unchanged.** The Sync State bytes: `ingestion/tests/test_checkpoint_golden.py` pins them for 9 steps (first sync, an unchanged run, withdrawn documents, a stale scope, a stop and resume, an identifier conflict). It passed before and after the change.
- **Tests.** `test_plan_sync.py` rewritten at the new interface (19 behaviours kept, 16 added); 2 golden tests. Deepening 2026-12.

<a id="d-248"></a>
### D-248 🟢 `common/metadata.py` owns the Metadata file; the engine checks every document *(2026-12-01)*
- **Decision.** `ingestion/common/metadata.py` holds the metadata budget (921 bytes, 30 keys) and 3 functions: `check_budget` (returns a hold-back reason), `fit` (drops list items until the file fits both limits) and `mark_deprecated`. The engine's `check_document` holds back any document with a body over 1 MB or a metadata file that is malformed or over budget, for every Source. GitLab uses `fit`; the Confluence adapter's own size check is removed.
- **Why.** The format, the budget and the `deprecated` mark lived in 3 modules, and GitLab trimmed for bytes only. A malformed metadata file aborted the whole batch. A third Source could forget the body check.
- **Changed.** A malformed metadata file is held back with reason `metadata-malformed`: not JSON, not a JSON object, or a `metadataAttributes` that is not an object of typed values (a Codex review found `null` raised a `TypeError` that aborted the batch). The engine measures the stored Confluence HTML, which is a little larger than the page body, so a page just under 1 MB can now be held back.
- **Unchanged.** Metadata file bytes and Sync State bytes; the golden test passes untouched.
- **Tests.** `test_metadata_module.py` (12), `test_engine.py` (+3). Deepening 2026-12.

<a id="d-249"></a>
### D-249 🟢 A test pins the sync timing facts across CDK and Python *(2026-12-01)*
- **Decision.** `BatchTimedOut` (`infra/constructs/sync-steps.ts`, `timedOutBatchResult`) builds its result from the contract's `exportBatch.out` keys; a key with no timeout value fails at synth. `tests/sync-timing-bounds.test.ts` reads each fact from its home and checks 3 bounds: the batch budget is half the exporter Lambda timeout; `CHECKPOINT_EVERY_DOCUMENTS` documents at the GitLab call rate fit in the budget; `COMPARE_MAX_PATHS` compared paths fit too.
- **Why.** These facts were copied as literals in comments ("80 a minute", "900 s") and in a hand-built Pass state. A change on one side of the CDK-Python seam could break the other with no failing test.
- **Unchanged.** The ExportAll and IngestAll templates (diffed against the baseline).
- **Tests.** `tests/sync-timing-bounds.test.ts` (6). Deepening 2026-12.

<a id="d-250"></a>
### D-250 🟢 1 settings module holds every query setting *(2026-12-01)*
- **Decision.** `contracts/query-settings.ts` replaces `contracts/query-lambda-env.contract.json`. It has 1 row per setting: env name, context key, codec (type and range), presence and defaults. 3 readers share the rows: `parseQueryContext` (synth), `toQueryLambdaEnv` (the Lambda env) and `readQuerySettings` (cold start). `retrieval-stack.ts` parses once and passes 1 typed object to `QueryApiConstruct`; 14 setting props are gone. `deployment-config.ts` reuses the row codecs. A new setting is 1 row plus its use. This extends D-104.
- **Why.** 1 setting crossed 6 to 8 files with up to 3 checks that drifted: synth allowed max tokens 64-4096, the Lambda any positive integer. `entry.ts` read `TRUSTED_ORIGINS` outside the config reader.
- **Changed.** Cold start now refuses what synth refuses: `GENERATION_MAX_TOKENS` outside 64-4096, a `SUPPRESS_DEPRECATED` that is not `true` or `false`, a malformed `TRUSTED_ORIGINS` origin. In `deployment/production.json`, `generationTemperature` must be a JSON number. `tests/architecture/env-contract.architecture.test.ts` reads the key list from the new module; its assertions are unchanged (rule 9).
- **Unchanged.** Both stack templates, dev and production context, are identical to the baseline.
- **Tests.** `contracts/query-settings.test.ts`, `tests/no-env-reads-in-src.test.ts`; parser tests replaced at the new interface. Deepening 2026-12.

<a id="d-251"></a>
### D-251 🟢 Infra and scripts import only types from `src/` *(2026-12-01)*
- **Decision.** Values that the Lambda code and the infra both need live in pure modules in `contracts/`: `http-headers.ts` (`SHARED_SECRET_HEADER`, `SESSION_HEADER`, `USER_HEADER`) and `runtime-constants.ts` (`RERANK_REGION`, `SPEND_STOP_KEY`, `CONTENT_PAUSE_KEY`, `NOTIFY_CAP_KEY_PREFIX`, `DEFAULT_FEEDBACK_NOTIFY_DAILY_MAX`, `EMBEDDING_DIMENSIONS`, `TEXT_KEY`). A new rule in `tests/architecture/no-aws-in-core.architecture.test.ts` refuses a value import from `src/` in non-test `infra/` and `scripts/` files. The Lambda `ENTRY` path strings are allowed, and so is `scripts/content-pause.ts` importing the eu-west-1 DynamoDB client factory.
- **Why.** 5 infra files and 1 script imported 7 values from `src/`, most from implementation files. That broke rule 3 (only 2 wiring files name implementations), and synth loaded SDK code it did not need.
- **Unchanged.** Every value; both stack templates are identical to the baseline.
- **Tests.** 2 new architecture tests; `tests/one-home-constants.test.ts` names the new homes (+10 checks). Deepening 2026-12.

<a id="d-252"></a>
### D-252 🟢 The serving modules check every request field *(2026-12-01)*
- **Decision.** `handleQuery(router, auditLog, body: unknown, facts)` and `handleFeedback(feedback, body: unknown, sourceIp)` in `src/modules/serving/` check every field of the decoded body: presence, type and length (`MAX_QUERY_CHARS` moved there). `lambda-handler.ts` keeps transport only: the shared secret, the origin and CORS, the content type, the JSON decode, and headers turned into facts (session id, binding, source IP, deadline). It has no `as` casts on request fields.
- **Why.** `/query` checked its text at the API entry and `/feedback` checked in the module, behind unchecked casts. A rule split across the seam could not be tested without HTTP, and a non-string `comment` was dropped silently.
- **Changed.** A `/feedback` comment that is not a string is a 400. Every other status code, body and audit record is unchanged.
- **Tests.** `handler.test.ts` +6, `feedback-handler.test.ts` +13; `lambda-handler.test.ts` and `tests/api-protection.test.ts` unchanged. Deepening 2026-12.

<a id="d-253"></a>
### D-253 🟢 The guardrail policy lives in 1 module *(2026-12-01)*
- **Decision.** `infra/constructs/query-guardrails.ts` (`createQueryGuardrails`) holds the filter and PII constants, the version fingerprint, both guardrails, both versions and the ARNs to grant. It is a plain function, not a Construct: it creates the resources in the caller's scope with the same ids, so no logical ID changes and no guardrail is replaced. `QueryApiConstruct` (444 to 334 lines) keeps the Lambda, its env, the REST API and the alarms.
- **Why.** Guardrail policy changes (D-118, D-125, D-155) landed in the same file as throttle, TLS and CORS changes.
- **Limit.** `ApplyGuardrail` stays in the same IAM statement as `InvokeModel`; splitting it would change the role policy. The module returns `applyResources` for that statement.
- **Unchanged.** Both stack templates are identical to the baseline.
- **Tests.** `tests/query-guardrails.test.ts`: the `ApplyGuardrail` statement names every guardrail ARN. Deepening 2026-12.

<a id="d-254"></a>
### D-254 🟢 The hybrid retriever maps vectors to Passages itself; `KNOWLEDGE_BASE_ID` is gone *(2026-12-01)*
- **Decision.** `src/implementations/bedrock/knowledge-base-retrieval.ts` is deleted. `s3vectors/hybrid-retrieval.ts` owns `Retriever`, `Retrieved`, `DEFAULT_NUMBER_OF_RESULTS` and a `toPassage` that maps an S3 Vectors hit straight to a Passage. `retrieval-error-map.ts` moves to `src/implementations/`, because Bedrock and S3 Vectors code both use it. The `KNOWLEDGE_BASE_ID` setting and env variable are removed; tests now find the query Lambda by `CONVERSATION_TABLE_NAME`.
- **Why.** After D-235 nothing called the KB `Retrieve` API. The module only kept a KB result shape that the hybrid retriever built by hand to reuse 1 mapping, and the env variable was kept only so tests could find the Lambda.
- **Rule 9.** 3 architecture tests (observability, runtime-upgrade, stack-ownership) changed only how they find the query Lambda; no rule changed.
- **Follow-up.** `ingestion-stack.ts` keeps the KB id export (`exportValue`), because the deployed dev `RagRetrievalStack` still imports it and CloudFormation refuses to delete an export in use. Removed in D-255 after the dev deploy.
- **Template.** The only change: the query Lambda env loses `KNOWLEDGE_BASE_ID`.
- **Tests.** `hybrid-retrieval.test.ts` +10 (8 Passage expectations, 2 deploy checks moved from the deleted test); a new check that every settings row has a reader. Deepening 2026-12.

<a id="d-255"></a>
### D-255 🟢 RagIngestionStack no longer exports the Knowledge Base id *(2026-12-01)*
- **Decision.** The `exportValue(kb.knowledgeBaseId)` line in `infra/ingestion-stack.ts` that D-254 kept is removed. `tests/architecture/stack-ownership.architecture.test.ts` checks that the ingestion stack has no KB-id output (rule 9: a new check, no rule changed).
- **Why.** The dev `RagRetrievalStack` was deployed without the import on 2026-12-01 (`UPDATE_COMPLETE`), so the export is unused. No production stack exists yet, so no other account imports it.
- **Template.** The only change: the ingestion stack loses that 1 output.

<a id="d-256"></a>
### D-256 🟢 Queue-driven ingestion after each source export *(2026-12-02, owner decisions of 2026-12-01 and 2026-12-02; ADR-0022; deployed to dev 2026-12-02 00:46 UTC with the source mock; live results in ADR-0022)*
- **Decision.** IngestAll and ExportAll's `StartIngestAll` are gone. After its whole export, each usable source export sends 1 versioned ingestion request (`ingestionRequest`, sync contract) to a standard SQS queue with the native `SendMessage` integration, and keeps its source lock. A Python consumer (`ingestion/sync_consumer`) starts 1 IngestSource run named `<source>-<export id>`. IngestSource takes the lock over as `ingest#<run>`, waits while any data source has an active job, starts with a fixed `ClientToken` and `Description`, polls, then commits or releases. It follows the AWS automatic-sync sample, with 1 request per export instead of 1 event per document, and no S3 event or EventBridge rule (owner, 2026-12-02: keep SQS for decoupling, buffering and future sources).
- **Review fixes (sync architecture review 2026-12-02).** A start with no answer looks for its own job by `Description` and never releases the lock. `takeover` refuses a 2nd run for the same export. Commit retries a Task timeout and treats `LockLost` and `CommitSuperseded` as final; the commit refuses an export older than the recorded last complete sync. A killed batch makes the export `interrupted` (changes D-136: it was ingested as `incomplete`): no request; the next export rewrites the pair.
- **Live (dev).** The busy error is `ConflictException` (409); a reused `clientToken` starts a new job once the first has ended, so the job is found by `Description`. End to end, both sources committed; contention waited without email; a duplicate request and a replay were refused. The schedule is disabled while dev runs on the source mock.
- **Simplified (owner, 2026-12-02).** ExportAll 35 → 19 states (1 Map item per source; `summarise` settles the export); IngestSource 40 → 11 states (the `sync_ingest` Lambda: `PrepareIngestion`, `StartOrResumeIngestion`, `FinaliseIngestion`). No capacity check before the start: Bedrock answers `ConflictException`. The request is checked once, in `PrepareIngestion`. 1 email per failure; the 2 `FailedExecutions` alarms are gone (alarms 32 → 30). Only `sync_ingest` writes a last complete sync; each exporter writes only its own lock.
- **Review fixes 2 (2026-12-02).** The takeover accepts only the requesting export's owner (or a retry), never a free or expired lock: a late request cannot record an older export against newer S3 content; recovery is a new export. The consumer compares the input on `ExecutionAlreadyExists`. `IngestSourceQueueAgeAlarm` (1 h) catches a stopped consumer (alarms 30 → 31). A Bedrock job that outlives its expired lock is an accepted risk (ADR-0022). Live: the simplified version passed end to end; a stale replay was refused (`LockLost`); a duplicate was acknowledged.
- **Changed numbers.** `SOURCE_LOCK` 88,200 → 90,000 s (+30 min queue handoff). Alarms 31 → 30: the `IngestAll*` alarms become `IngestSource*`, plus `IngestSourceDlqAlarm`, minus both `FailedExecutionsAlarm`s, plus `IngestSourceQueueAgeAlarm` (31). The corpus bucket does not change.
- **Tests changed under this entry:** `sync-machines`, `source-record`, `sync-alarms`, `alarm-names`, `stack-ownership` (architecture), `sync-timing`, `sync-timing-bounds`, `asl-simulator`; new `ingest-source-construct`, `test_sync_consumer`, `test_interrupted_export`, takeover tests in `test_source_record`; `ingest-all-construct` deleted.

<a id="d-257"></a>
### D-257 🟢 ExportSource: 1 execution per source, native lock and completion *(2026-12-02, owner-approved; not yet deployed)*
- **Decision.** ExportAll is gone. 1 state machine, `ExportSource`, runs 1 execution per source. 1 EventBridge Scheduler schedule per source starts it with `{"source": "<name>"}`; `Route` picks a `Config-<source>` Pass fixed at synth, and an unknown source fails before any lock. Each source reaches its own SQS request; no execution waits for another.
- **Native states.** `AddLock` is a native DynamoDB `PutItem` in JSONata (expiry = now + `SOURCE_LOCK`); the release is a native `DeleteItem`. Both conditions live in `contracts/source-record.contract.json` (`lock.conditions`); D-265 replaces the acquire condition. `Completion` is a native JSONata Pass with the old `summarise` rules (contract `completion`). The exporter keeps 2 actions, `plan` (read-only) and `exportBatch`, and only reads the lock.
- **Correctness (owner review 2026-12-02).** A failed Map does not stop the Lambda calls it started, so that path waits `drainWait` (960 s) before the release. A failed acquire, plan or send releases at once: no exporter call can still run. A send with an unknown result is retried with the same body; after the release, a request that did arrive is refused at IngestSource's takeover.
- **Schedules off by default.** Context and production setting `syncSchedulesEnabled` (default false) turns them on. With `sourceMock=true` it fails synth.
- **Changed numbers.** Export bound for 960 GitLab projects 47,292 → 45,524 s (1 short Task plus the drain); the 24 h bound holds about 1,860 GitLab projects. The history bound is per source and counts every ExportBatch retry: 1,350 events for 960 projects. Alarms stay 31: the 3 `ExportAll*` alarms become `ExportSource*`.
- **Library.** `jsonata` 1.8.7 as a devDependency (owner, 2026-12-02): the ASL simulator evaluates the JSONata states with it.
- **Tests changed under this entry:** `sync-machines`, `source-record`, `sync-alarms`, `sync-cadence`, `alarm-names`, `stack-ownership` (architecture), `sync-timing`, `asl-simulator`, `ingestion-engine-synth`; Python `test_source_lock`, `test_source_record`, `test_contract`, `test_interrupted_export`, `test_project_isolation`, `test_sync_ingest`.

<a id="d-262"></a>
### D-262 🟢 A table replacement that the retrieval stack imports needs the stack deleted in dev *(2026-12-02, dev deploy of the exact-index key change)*
*(Amended 2026-12-02, [D-268](#d-268): `ExactIndexTable` no longer exists; the procedure still applies to a replaced SystemStateTable.)*

- **What happened.** The first dev deploy of the exact-index key change failed: `Cannot update export RagIngestionStack:ExportsOutputRefExactIndexTable87449505EB4A6300 as it is in use by RagRetrievalStack`. The new sort key `sk` replaces `ExactIndexTable`. The new table has a new name, so the export value changes, and CloudFormation refuses to change an export that another stack imports. `RagIngestionStack` rolled back (`UPDATE_ROLLBACK_COMPLETE`); nothing changed.
- **Why the deploy order does not help.** `RagRetrievalStack` depends on `RagIngestionStack`, so CDK deploys the ingestion stack first, and that step fails. The retrieval stack cannot go first: the new export does not exist yet.
- **Dev rule.** Greenfield: no migration code. Delete `RagRetrievalStack`, deploy both stacks, then rebuild the exact rows (delete each source's `ingestion-state/<source>/` and start ExportSource). The procedure, with its Spend stop check, is in `docs/deploy-dev-from-a-laptop.md`, "If step 6 fails with Cannot update export". A sync writes exact rows only for changed documents (`_plan_identifiers`, `ingestion/common/engine.py`), so without the rebuild the new table stays empty for unchanged documents.
- **Production rule.** No production stack exists yet (D-255), so the first production deploy creates the new table directly. Once production exists, any change that replaces an imported `RagIngestionStack` resource needs a 2-step deploy in code (keep the old export for 1 deploy). Deleting a production stack is never the fix. `DEPLOYER.md`, section 6, tells the deployer to stop and report.

<a id="d-264"></a>
### D-264 🟢 Citation numbers identify pages *(2026-12-02)*
- The answer shows citation markers that match the returned citation list. Citations with the same source URI share a number. The first cited passage supplies the citation fields.
- Original markers are validated before numbering. All cited passages remain available for grounding. Retrieval and ranking do not change.


<a id="d-265"></a>
### D-265 🟢 Import and index workflows use scheduled ownership recovery *(2026-12-02, owner-approved plan 14 / 5 / 9, later 10 index states; ADR-0022; deployed to dev 2026-12-02 at `ca8b0d8`, not to production)*

- **Workflows.** ImportSource has 14 states: SelectSource, AcquireImport, Acquired?, Skipped, ImportProjectsOrSpaces, CleanupRemovedContent, ImportResult?, SendIndexRequest, RequestSent, MarkDraining, DrainBeforeRelease, Release, NotifyFailure, ImportFailed. The project-or-space Map child has 5: ImportBatch, ImportComplete?, WaitForRetryAfter, ReturnImportResult, ReturnUnsafeWrites. IndexSource has 10: AcceptIndexRequest, StartIngestionJob, RecordIndexJob, WaitJob, GetJob, Finished?, FinaliseResult, Done, Notify, Failed. The owner approved 9; `RecordIndexJob` (owner order, 2026-12-02) adds 1. `Done` stays: `Finished?` is a Choice, which cannot end a run, and `FinaliseResult` cannot be the end without losing the failure email.
- **Ownership check.** `AcquireImport` is the scheduled check (handler `acquireImport` on the acceptance Lambda). A running previous execution or an active source indexing job causes a skip. No step stops either one.
- **Fixed expiry.** Import expires 45,000 s after its start (12 h + 30 min queue handoff). Index expires 86,400 s after the IndexSource start. No renewal, job search, deadline, round cap, busy answer or 1-hour uncertain-start interval exists.
- **Uncertain starts.** After an index execution ends, the next schedule makes 1 Bedrock read. No running job: recover ownership with 1 conditional write. A running job or a failed read: skip. A 24-hour expiry is not a prerequisite. An uncertain start is not repeated.
- **Known job (owner order, 2026-12-02).** `RecordIndexJob`, a native DynamoDB update right after `StartIngestionJob`, writes `indexJobId` to the ownership record on the condition `lockOwner = index#<Name>`. It retries only DynamoDB throttling and internal errors; any other error (`ConditionalCheckFailed` included) sends 1 email and ends `Failed` with ownership kept. The next schedule then reads that job with `GetIngestionJob`: `STARTING`, `IN_PROGRESS` or `STOPPING` skips; `COMPLETE`, `FAILED` or `STOPPED` permits the takeover. Only a record without `indexJobId` (uncertain or no start), or whose job `GetIngestionJob` answers with `ResourceNotFoundException`, is checked by `ListIngestionJobs`, which reads only the active jobs (1 `STATUS` filter with the 3 active values; a live read on 2026-12-02 showed the values are OR-ed). `FinaliseResult` uses the same listing after exhausted capacity retries. The acceptance Lambda also gets `bedrock:GetIngestionJob`; no new resource.
- **Execution not yet visible (owner, 2026-12-02).** `DescribeExecution` is eventually consistent ([API reference](https://docs.aws.amazon.com/step-functions/latest/apireference/API_DescribeExecution.html)), so a just-started IndexSource could read as `ExecutionDoesNotExist` and be taken over. That answer now counts as an ended holder only after the record's expiry. Every execution ends by its expiry (its timeout), and one deleted 90 days after it closed is past it; then the usual recovery checks and drain protection apply.
- **Accepted risk.** Bedrock can show an earlier job after a takeover. That job can overlap later import writes.
- **Hand-over.** Index acceptance moves the same ownership record from `import#<importId>` to `index#<Name>`. An expired import that nobody reclaimed may still hand over (owner, 2026-12-02). Acceptance fails only when another owner holds the record. SQS delivery within 30 minutes is not guaranteed; a late request can fail and the next schedule imports again.
- **Consistency.** Conditional claims, in-flight write records, checkpoint repair and the 960-second drain remain. Workers check owner, expiry and draining before each write. An abandoned import permits takeover only after expiry plus the drain allowance, or after the draining completes.
- **Finalisation.** `FinaliseResult` handles every final outcome. Definitive start rejection with no active job, a `FAILED` or `STOPPED` job, failed documents, and a clean job after an incomplete import release ownership conditionally. A clean job after a complete import commits freshness and deletes ownership in 1 transaction. An uncertain start or an unreadable status keeps ownership for the next schedule.
- **Freshness metric.** It is published inside `FinaliseResult` after the atomic commit, best effort. A failure logs `RAG_SYNC_METRIC_FAILED` and returns `metricPublished: false` with success. It never starts a job, reverses freshness or restores ownership.
- **Failure ending.** A failed or unsafe import sends 1 email and ends in `ImportFailed`. If `MarkDraining` fails (owner order, 2026-12-02, the approved design), the run does not wait or release: without the `draining` flag a 960 s wait fences no importer call that starts late. It sends 1 email and keeps ownership; the next schedule recovers it after the expiry plus the drain. There is no "Interrupted" success. Error names are `ImportFailed` and `IndexFailed`; the index email subject is "RAG sync: index failed".
- **Failed MarkDraining email (2026-12-02).** The catch on `MarkDraining` now assigns `error` to the original error plus `(MarkDraining failed with <error name>: the source lock stays held until its expiry plus 960 s)`. The `opsAlertMessage` keys do not change. Test: `MarkDraining fails (...)` in `tests/architecture/sync-machines.architecture.test.ts`; RUNBOOK row updated.
- **History bounds.** Source: `.claude/reports/d265-history-bounds.md`. Every event count per state type is [VERIFY] until checked on 1 real execution history. [verified 2026-12-03: 20 live dev histories (12 ImportSource, 8 IndexSource, 1 child) match the counts: Pass, Choice, Wait and Succeed 2; Fail 1 (`FailStateEntered`); Task 2 + 3 per attempt (a retried Task had 8 events); Distributed Map 6. Not seen live: `TaskTimedOut` and a failed Map Run]
  - IndexSource: at most 1,440 polls (86,400 s / 60 s) x 9 events + 78 fixed (61 before `RecordIndexJob`, which adds 17) = 13,038 events, 52 % of the 25,000-event quota. The timeout ends the run first. This is an estimate, not a proven bound: the per-state event counts were checked on live histories (line above).
  - ImportSource: 77 fixed events on the worst path. The cleanup loop has no round cap and no minimum round time, so no bound is proven. The quota would be reached after about 3,560 normal rounds (7 events each), or about 996 when every throttle retry is used (25 events each).
  - Child: 4 fixed events. No bound is proven: the quota would be reached after about 3,570 normal rounds (7 events each), or about 925 in the worst case (27 events each). A child normally reaches the 12 h parent timeout first. A parent timeout stops its Map Run children [verified 2026-12-03: "A map run will abort ... when its parent execution terminates, such as by timing out", https://docs.aws.amazon.com/step-functions/latest/dg/troubleshooting.html].
- **Limitation.** A very large cleanup workload can reach the 25,000-event history limit. The parent then fails, sends no index request and does not release. Saved progress survives; ownership ends at its fixed expiry, and the next schedule resumes after the drain.
- **Limitation.** No failed-execution alarm exists (unchanged from HEAD): `executionAlarms` watches only timed-out and aborted runs. A failed execution whose email also fails is visible only in its execution status and, if it persists, through the freshness alarm.
- **Renames (owner confirmed, 2026-12-02).** export becomes import, ingest becomes index, `held_back` becomes `excluded`, `stale` becomes `unreadable`, `scope` becomes `projectOrSpace`. CDK construct ids keep 'ExportSource' and 'IngestSource', so logical IDs and physical names do not change.
- **Bedrock and DynamoDB in 1 Lambda.** The acceptance and finalisation Lambdas now make the Bedrock inspection beside their ownership writes. This reverses the earlier rule that no Lambda holds both permissions; its test in `tests/ingest-source-construct.test.ts` is removed. No new Lambda is added.
- **Replaces.** Manual-only recovery of an expired source lock, the round caps, the export deadline, the `busy` answer and the unresolved-start search of the earlier per-scope export plan. D-74, authorisation cleanup, source independence, durable incremental imports and the indexing safety gate remain.
- **Kept from the earlier per-scope export plan.** 1 Map item per project or space, listing continuation and draining. D-74 stays a narrow exception: only unreadable projects or spaces give a `partial` commit. A project or space that becomes unreadable because its token was revoked keeps its documents until an Owner removes it from the allowlist and deploys; an outage and a revocation look the same, so nothing removes them automatically. Content-type detection accepts `.md` in any letter case.
- **Owner-accepted deviation (2026-12-02).** The plan says "no new infrastructure". The owner keeps 1 new IAM policy resource, `IngestSourceOwnershipInspection`. It grants `states:DescribeExecution` only on the executions of the 2 state machines, for the acceptance Lambda. It is a separate policy because the Lambda's default policy would form a CloudFormation dependency cycle. This is least privilege.
- **Local verification:** see the chief's final report. Deployed to dev later the same day (header).
- **Live check (dev, source mock, 2026-12-02 and 2026-12-03).** All 12 checks passed; run ids in the live acceptance record, spot-checked in Step Functions. Both sources import alone; a failing source does not stop the other; a held lock gives `Skipped`; the Map runs at concurrency 5; a `Retry-After` of 876 s waits durably; an old index request is refused; a removed scope loses its checkpoints. A busy Knowledge Base returns `BedrockAgent.ConflictException` (HTTP 409); the lock is per KB. Stopping ImportSource aborts the Map run: pending items never start, running children finish their call, and the lock stays until expiry or a hand release. The event-count check passed 2026-12-03: the event counts per state match 20 live histories, and a retried task adds 3 events (38 against 35). Not observed live: a failed Map run and a timed-out task.

<a id="d-266"></a>
### D-266 🟢 Sync names follow the code; the importer Duration alarm moves above the worker stop point *(2026-12-02, owner decision: greenfield rename; ADR-0022 amendment; deployed to dev with D-265, not to production)*

- **Decision.** The CDK names now use the words the docs use. The construct ids `ExportSource` and `IngestSource` become `ImportSource` and `IndexSource`. The importer construct ids `Ingestion` and `ConfluenceIngestion` become `GitLabImport` and `ConfluenceImport`; the importer Lambda id `ExportFn` becomes `Fn` under each (`GitLabImportFn`, `ConfluenceImportFn`). The FinaliseResult Lambda id `CommitFn` becomes `FinaliseFn` (log group `FinaliseLogs`).
- **Alarms.** `ExportErrorsAlarm` and `ExportDurationAlarm` become `ErrorsAlarm` and `DurationAlarm` under the importer id, so the synthesized ids are `GitLabImportErrorsAlarm`, `GitLabImportDurationAlarm` and the `ConfluenceImport...` twins (no doubled word). `HeldBackAlarm` and `StaleProjectAlarm` follow: `GitLabImportHeldBackAlarm`, `ConfluenceImportStaleProjectAlarm`. The execution, schedule DLQ, queue and freshness alarms take the new prefixes, for example `ImportSourceScheduleDlqAlarm` and `IndexSourceSourceFreshnessAlarmgitlab`. The alarm and secret texts say "import", "importer" and "index request".
- **Kept.** Bedrock `StartIngestionJob` and "ingestion job", Confluence `export_view`, the stack names, and the `RAG_INGEST_*` log terms. GLOSSARY keeps **Ingestion** as the name of the part.
- **Greenfield.** Every renamed resource gets a new logical id, so CloudFormation replaces it. The owner chose this over migration code or compat flags; dev stacks are recreated.
- **Duration alarm.** The threshold was 720 s, 80 % of the 900 s importer timeout. A busy call stops at a checkpoint when 120 s are left (`TIME_MARGIN_MS`, `ingestion/common/import_worker.py`), at about 780 s, so every busy call tripped the alarm. The threshold is now 840 s (`IMPORT_DURATION_ALARM`, `infra/constructs/sync-timing.ts`): above the stop point and below the timeout. `tests/architecture/sync-alarms.architecture.test.ts` reads the Python constant and checks both bounds. The cleanup Lambda (60 s margin) has no Duration alarm, and no other sync Lambda has one.
- **Also.** `ingestion/common/local_export.py` (`export_locally`) becomes `local_import.py` (`import_locally`). The `engine.py` docstring no longer calls `common.lock` the only writer of the lock: 3 native states (MarkDraining, Release, RecordIndexJob) also write it.
- **Tests changed with this entry (rule 9).** `alarm-names`, `sync-alarms`, `sync-machines`, `source-record`, `stack-ownership`, `sync-cadence` (`*.architecture.test.ts`), `ingestion-engine-synth`, `export-allowlist-synth`, `index-source-construct`. Each keeps its assertions; only the names and the alarm threshold changed.

<a id="d-267"></a>
### D-267 🟢 Synth refuses an importer rate and concurrency whose 1 step outlasts the Duration alarm headroom *(2026-12-02, code review finding 1; deployed to dev with D-265, not to production)*

- **Decision.** `sourceImportSettings` (`infra/constructs/sync-timing.ts`) computes the worst-case seconds of 1 importer step: `IMPORT_STEP_DOCUMENTS` (25) x requests per document (1 for GitLab `read_file`, 1 for Confluence `read_page`) x 60 x `concurrency` / `requestsPerMinute`. Each call is paced at `requestsPerMinute / concurrency` (`ingestion/common/handler.py`). Synth throws, naming `context sourceImport.<source>.concurrency`, when that time is over `IMPORT_STEP_HEADROOM_SECONDS`: the alarm threshold minus the planned stop point, 840 - 780 = 60 s. The headroom also lies inside the 120 s `TIME_MARGIN_MS`, so a healthy call can neither trip the alarm nor time out.
- **Why.** The worker checks its deadline only after a whole step (`CHECKPOINT_EVERY` = 25 documents). A busy call ends between 780 s and 780 s + 1 step. With `concurrency` 10 on GitLab at 200 a minute, 1 step is 75 s, so healthy calls reached the 840 s alarm; from `concurrency` 17 they could pass the 900 s timeout. The D-249 step-time bound (`tests/sync-timing-bounds.test.ts`, removed in ec272dd) used to guard the old exporter and was not replaced.
- **Limits at the default rates.** GitLab (200 a minute): `concurrency` at most 8 (step 60 s). Confluence (300 a minute): at most 12. The rule is `requestsPerMinute` >= 25 x `concurrency` for both sources, so the cap of 40 needs 1000 a minute. A `requestsPerMinute` under 25 is refused even at `concurrency` 1.
- **Not counted.** Retries (a failure path, not a healthy call), the S3 writes of a checkpoint and the retry waits: the rule uses the rate limit alone, as the D-249 test did. A step at exactly 60 s leaves no room for the checkpoint writes, so lower `concurrency` if the alarm fires on a healthy run.
- **Tests.** `tests/import-step-time.test.ts` (8): reads `CHECKPOINT_EVERY` and `TIME_MARGIN_MS` from `import_worker.py` so the TypeScript copies cannot drift; the defaults pass; the boundary (8 and 9 for GitLab, 12 and 13 for Confluence); a too-high concurrency and a too-low rate are refused.
- **Wording.** The code review's finding 4: "exporter", "export" and "ingestion request" (our import concept) are replaced in comments and test descriptions in `src/`, `ingestion/` and `tests/`; file names and Bedrock and Confluence terms are kept.


<a id="d-268"></a>
### D-268 Three DynamoDB tables; exact related links retire; conversations expire logically *(2026-12-02, owner-approved; ADR-0024; deployed to dev)*

- **Decision.** SystemStateTable reuses the `FreshnessTable` resource and holds ownership, freshness, controls and counters. Only counters receive `ttl`. Production PITR remains enabled. Action-specific key restrictions preserve least privilege.
- **Retired.** Exact lookup and deterministic related links, including row writes, checkpoint bookkeeping, repair markers and frontend rendering. The owner accepts losing aliases absent from document bodies. Identifier metadata used by evaluation drafting remains.
- **Preserved.** Hybrid retrieval, generation, grounding, citations, refusals, document checkpoints, pagination, S3 repair and the D-265 workflows (14 / 5 / 10).
- **Conversations.** The 3-turn window remains. Logical expiry occurs when `ttl <= now`; missing or invalid TTL also returns no history. A subsequent save uses a new session ID. This supersedes D-180's acceptance of expired records.
- **Feedback.** No stored source IP; the writer receives only `PutItem`. The existing stream, notification behaviour and 30-day TTL remain.
- **Resource approval.** The owner explicitly approves deleting ExactIndexTable and CostTable during a future reviewed deployment, after required CostTable records are preserved. No live action occurs during implementation.
- **Architecture tests.** Table ownership, IAM, environment and wire-contract checks change with this decision. Retired-feature tests disappear; hybrid, checkpoint, authorisation, ownership and notification guarantees remain tested.
- **Live check (2026-12-03, dev).** Only the 3 tables exist. Passed: answer with `count#<date>` +1; follow-up stored (`lastTurn`, `ttl` now + 24 h); expired session (`ttl <= now`) starts a new session (`sessionRestarted`); daily cap 429 `cost/over-cap`; Spend stop 429 `cost/spend-stop`; Content pause 503 `content/paused`; stale `source#` gives `index.stale`; feedback items have no `sourceIp`. Open: a context-dependent follow-up was refused by grounding (0.63 < 0.7) though retrieval found the right page; cause unverified. The question whether a filter can replace the exact-ID table is closed as moot, and release check META-4 is retired.

<a id="d-269"></a>
### D-269 🟢 The corpus is what is configured for import; no Content owner approval *(2026-12-03, owner decision; supersedes [D-233](#d-233); amends [ADR-0010](adr/0010-the-corpus-holds-only-content-that-every-employee-can-read.md))*

- **Decision.** The corpus holds the employee-readable GitLab projects and Confluence spaces that are configured for import (`gitlabProjects`, `confluenceSpaces`). Everyone with access to Backstage can read what is indexed. No Content owner approves a project or space, and no approval is recorded per deploy.
- **Removed.** The words "approved by the Content owner", "approved content", "approved sources, projects or spaces" and "Content owner approval" from the live docs, the deck, comments and user-facing strings. The step "Record each approval" leaves `DEPLOYER.md` section 2, step 5. The Content owner stays a role: the person responsible for the pages of 1 project or space (`GLOSSARY.md`).
- **Kept.** The employee-readable rule and the service-account rule of ADR-0010. The configuration changes only through the reviewed deploy, so it is the record of what is imported.
- **Not changed.** Code identifiers, config keys and file names (for example `allowlist`, `allowed-projects.json`). Historical log entries and ADR text stay as written; ADR-0010 has a dated amendment.
- **Renamed (2026-12-03, owner decision).** Test names and fixtures that used "approved" in the removed sense now say "configured" (for example `test_unconfigured_scope_never_creates_a_claim`, `group/configured-repository`).

<a id="d-270"></a>
### D-270 🟢 A thumbs-down sends 1 email through an EventBridge Pipe; no daily cap *(2026-12-03, owner decision; replaces the notifier of [D-167](#d-167); deployed to dev 2026-12-03, not to production)*

- **Decision.** An EventBridge Pipe reads the `FeedbackTable` stream and publishes to `OpsAlerts`. It keeps only `NewImage.verdict = down` (1 filter). 1 report gives 1 email. The owner: "Think MVP and KISS. The requirement is simple: a thumbs-down sends an email to operations."
- **Email.** The subject is always "AWS Notification Message": a Pipe cannot set the subject or attributes. The body is data only: `{"report": "thumbs-down", "traceId", "timestamp", "category", "comment"}`. A missing field is `""`.
- **Failure.** 3 tries, then a record over 1 hour old or still failing goes to `FeedbackNotifyDlq`. `FeedbackNotifyDlqAlarm` replaces `FeedbackNotifyErrorsAlarm` (31 alarms). The Pipe logs errors only, without execution data.
- **Removed.** `FeedbackNotifyFn`, its mapping and failure queue, the daily cap of 25 and the `notify-cap#` key family with its IAM grant, `FeedbackNotifyError`, `@aws-sdk/client-sns`, and the 2nd wiring file (AGENTS.md rule 3). `MAX_ATTEMPTS_FOR_AUDIT_AND_NOTIFY` is now `MAX_ATTEMPTS_FOR_AUDIT`.
- **Accepted risks.** A repeated down sends again. No cap on a public route (mode `none`, ADR-0019). Occasional duplicate or missed emails; the report stays in `FeedbackTable`.
- **Tests changed.** `alarm-names.architecture.test.ts` pins `FeedbackNotifyDlqAlarm` (rule 9). `feedback-notify-synth.test.ts` is rewritten; `removed-features.test.ts` gains the notifier entry.
- **Live check (2026-12-03, dev).** Deployed; the Pipe is `RUNNING`; no event source mapping remains. 6 thumbs-down writes gave 6 Pipe invocations, 6 SNS deliveries, 0 failures, an empty DLQ and 0 Pipe log events; up-votes and invalid requests gave none. A comment with quotes, a backslash and a newline went through without a DLQ message. The full chain chat UI → Backstage backend plugin → API → `FeedbackTable` → Pipe → `OpsAlerts` passed in 1 test. The feedback email work is closed. Email bodies, from the owner's inbox screenshots (2026-12-03): 6 emails, 06:40-06:43 UTC, subject "AWS Notification Message", sender `rag-ops-alerts`. The Pipe escapes values: the hostile comment arrived as valid JSON with its quotes, backslash and newline escaped. A report without category or comment shows `""` for both. No fallback template is needed.

<a id="d-271"></a>
### D-271 🟢 The chat panel uses a chat-thread layout *(2026-12-03, owner decision: option A of 4 mock-ups)*

- **Decision.** The question box is pinned at the bottom of the panel, and the thread scrolls above it. A question shows as a bubble. The answer has no box. A `[n]` marker in the text links to source n: a remark plugin (`citationLinker`, `answer-view.ts`) links markers in parsed text nodes only, never in code or existing links, and uses no regex lookbehind (Safari before 16.4 rejects it). Sources are small chips. Copy, thumbs-up and thumbs-down sit in 1 row with the index age. While a question is in flight, the send button is the Stop button. The question box empties on send; after an error, a timeout or a Stop, the question comes back into the box. "New conversation" is an icon in the panel header, shown once there is a turn (owner decisions, 2026-12-03).
- **Feedback.** Thumbs-down opens 1-click category chips (optional) and a comment. The button is "Send report". The wire payload does not change.
- **Empty state.** A title and 1 line on what the docs cover. No example questions: fixed examples could name docs a company does not have (owner decision).
- **Not changed.** Material UI v4 in the widget only; the chat core stays plain React and CSS with inline SVG icons. No new dependency, no backend or contract change.
- **Verified (2026-12-03).** An independent check of AC1-AC13 in Chromium, light and dark, 420 and 360 px: all text pairs at least 4.5:1 after 2 fixes (amber age dot on a stale refusal; placeholder colour). Focus stays in the question box after send and Stop, and moves to the confirmation after a report. Not checked: Firefox, WebKit, VoiceOver, a real Backstage host.
- **Code review (2026-12-03, 2 passes, 20 findings fixed test-first).** Focus stays in the question box while typing after feedback; Cancel returns focus to the report button; a failed send keeps focus on "Send report". Adjacent markers `[1][2]` both link; a URL with a space is percent-encoded. Copy reports "Copy failed" and announces the result. A new turn scrolls to its top. The thread has no `aria-live`; 1 hidden status line says "Answer ready" or "No answer found". All wording, including the widget header, comes from `answer-view.ts`. 183 plugin tests.
- **Tests changed.** `RagChat.test.tsx`: the category tests use chips, "Submit" is "Send report", loading shows Stop in place of Ask; 5 new layout tests. `answer-view.test.ts`: marker links and the refusal hint.

<a id="d-272"></a>
### D-272 🟢 Keep our `[n]` markers; do not use Converse native citations *(2026-12-03, owner decision: reject on token cost)*

- **Decision.** The answer path keeps the numbered Passages and the `[n]` markers that `parseCitationMarkers` checks. It does not use Converse native citations (`searchResult` blocks with `citations: { enabled: true }`).
- **Reason: tokens.** A spike in dev ran the 28 sample cases twice on the same 12 Passages with Claude Haiku 4.5. Native citations used 4,289 input + output tokens per question, against 2,588 with markers: +66 %. The adopt rule allowed +10 %. 1 `document` with 12 `content` blocks would cost an estimated +20 to +25 % (synthetic test, not measured on the 28 cases). That also fails.
- **Other results.** Citation recall 18/25 against 17/25, refusal correctness 3/3 against 2/3: each a 1-case difference, within model noise. Markers caused 0 unknown-marker refusals, so the main expected gain did not show. p95 latency was not worse.
- **Also found.** Haiku 4.5 supports native citations, though the AWS model list omits it. Nova Lite refuses the `searchResult` block, so adoption would also have limited the model setting to Claude.
- **Evidence.** The spike 82 script, scorer and raw results (deleted; in git history).
- **Reopen** only if the citation token overhead falls to 10 % or less, or markers start to cause refusals.

<a id="d-273"></a>
### D-273 🟢 The conversation window is a setting, default 6 turns *(2026-12-03, owner decision)*

- **Decision.** The number of latest turns a follow-up session keeps is the setting `conversationWindowTurns` (context) → `CONVERSATION_WINDOW_TURNS` (env). It is an integer from 1 to 20, default 6. It was the code constant `CONVERSATION_WINDOW_TURNS = 3`. The owner asked to make it configurable and raise it.
- **Changed.** 1 row in `contracts/query-settings.ts` (`DEFAULT_CONVERSATION_WINDOW_TURNS`). `src/compose.ts` passes the value to `Conversation` and `DynamoConversationStore`; the module imports no implementation (rule 3). Production may set the optional key in `deployment/production.json`; unset keeps 6. The file does not set it. No migration: the stored window is written whole on the next turn.
- **Token effect, upper bound.** Each turn adds at most 4,800 tokens (a 4,000-character question and an 800-token answer) to 2 calls: the rewrite and the answer. At 6 turns a follow-up costs at most 0.0979 USD, against 0.0662 USD at 3. A month of 125 follow-ups a day at that bound is 367 USD, above the 263 USD production budget (`docs/system/alternatives-and-cost.md`). The Spend stop stops answers at 100 % of the budget. The owner accepted this risk on 2026-12-03, after a dev test (8 follow-ups in 1 session, 6 turns stored); the budget rule in `DEPLOYER.md` stays at 0.07 USD.
- **Token effect, typical (estimate, not measured on follow-ups).** In the D-272 spike on the 28 evaluation cases, answers averaged 50 output tokens (largest 233), and questions averaged 50 characters, about 13 tokens. So 1 turn is about 65 tokens. 3 more turns add about 200 input tokens to each of the 2 calls: about 400 tokens, 0.0004 USD, per follow-up with a full window. The answer call averaged 2,538 input tokens, so it grows by about 8 %.
- **Why the bound stays.** The daily cap counts questions, not tokens per question. The upper bound of 20 turns keeps the tokens of 1 question bounded.
- **Tests.** `contracts/query-settings.test.ts` (default 6, 2 accepted, 0 and 21 refused at synth and cold start), `src/modules/conversation/conversation.test.ts` and `src/implementations/dynamo/dynamo-conversation-store.test.ts` (windows of 2 and 6), `src/compose.test.ts` (the env value reaches both), `tests/deployment-config.test.ts` (the optional production key).

<a id="d-274"></a>
### D-274 🟡 Ingestion runs on Node.js *(2026-12-03, owner decision)*

- **Decision.** The 6 ingestion Lambdas (2 importers, cleanup, acceptance, finalisation, index consumer) are rewritten in TypeScript on Node.js 24, in `ingestion/` (`core`, `sources`, `aws`, `handlers`). [ADR-0025](adr/0025-ingestion-runs-on-nodejs.md) holds the rule; it amends ADR-0012 and ADR-0014.
- **Reason.** 1 language and 1 toolchain for production code. The Python uses only the standard library and `boto3`, so nothing ties it to Python.
- **Owner choices.** No byte parity with Python: the switch empties `gitlab/`, `confluence/`, `ingestion-state/` and the `lock#` and `source#` items, then imports everything once (greenfield). 1 deploy for all 6 Lambdas. 5 AWS SDK v3 clients approved (`client-s3`, `client-sfn`, `client-bedrock-agent`, `client-cloudwatch`, `client-secrets-manager`).
- **Condition.** Python runs until the switch. Plan, risks and tests: the work-item specification for the TypeScript ingestion.
- **Test additions (owner, 2026-12-03).** Hand-written fakes can share the code's mistakes, so each port adds: a Python decision oracle (decisions, not bytes, committed to `ingestion/fixtures/oracle/` so CI needs no Python), fakes that throw the real AWS SDK v3 error classes, opt-in live suites on the dev table and bucket, hand mutation checks on the critical rules, and coverage of at least 90 % with `@vitest/coverage-v8` (owner-approved dev dependency). Result: `ingestion/core` 98.35 % lines, 97.53 % branches; 116 oracle cases, 3 marked `tsDiffers` (smaller metadata without `\uXXXX` escapes).

<a id="d-275"></a>
### D-275 🟢 Ingestion state is 1 file per project or space (design Z+) *(2026-12-03, owner decision; ADR-0026)*

- **Decision.** Each project or space has 1 state file in S3. It holds the cursor, the version identity, body hash and metadata hash of each document, held-back records, failure counts, the saved listing, the lease and the in-flight keys. State writes and corpus writes are conditional (`If-Match`, `If-None-Match`). Write order: a new deprecated version writes its metadata file first; removal and everything else write the body first. Recovery after a crash marks the in-flight keys "refetch" and does not block indexing.
- **Version identity.** Every record has a real version (GitLab blob id; Confluence version, label flag and title hash; `commit:<sha>` after a failed compare read). A complete inventory can drop a record; a delta cannot.
- **Reason.** A half-written pair is safe to index (D-281), so staging and repair are not needed.
- **Why not native AWS?** DynamoDB per document and the bucket as the only state were weighed and rejected: [ADR-0026](adr/0026-ingestion-keeps-the-state-of-each-project-or-space-in-1-file.md).
- **Supersedes.** The checkpoint claim, the repair and the rule that a possible torn pair blocks indexing (parts of [D-265](#d-265)), and the state version number of [D-194](#d-194). Lead decisions: `stateBytes` is logged with no limit; `CheckpointOwned` becomes `ScopeOwned`; "Reset 1 scope" is a RUNBOOK procedure; the D-267 synth rule stays.

<a id="d-276"></a>
### D-276 🟢 A document is held back after 3 failed runs and retried on every scheduled import *(2026-12-03, owner decision)*

- **Decision.** A document that fails to read in 3 import runs in a row is held back (`unread-3-runs`). The count rises once per document per run; a success resets it; a failed listing changes nothing. The import counts as complete and the scope is partial, with the existing alarm and email. The importer retries each such document once per scheduled import. A success releases it; a failure keeps it held back, with no new alarm.
- **Reason.** One bad document must not block indexing of the scope for ever, and it must not stay lost after the source recovers.
- **Amends.** [D-61](#d-61) and [D-27](#d-27).

<a id="d-277"></a>
### D-277 🟢 The document body cap is dropped *(2026-12-03, owner decision)*

- **Decision.** The importers set no size cap on a document body (it was 1 MB). The Bedrock per-file quota applies: "Ingestion job file size with text content" is 50 (`L-3EF72321`, not adjustable). The unit is [VERIFY] against the Bedrock quotas page.
- **Amends.** [D-61](#d-61).

<a id="d-278"></a>
### D-278 🟢 Removed projects and spaces are deleted by prefix under a lease *(2026-12-03, owner decision; lead decisions on the lease; ADR-0026)*

- **Decision.** Cleanup lists the S3 prefix of a removed scope and deletes it in batches of 1,000 keys, then deletes the state file with `If-Match`. Before it deletes, cleanup takes the lease of the scope (`cleanup:<import owner>`), so a later call of the same import resumes. A scope under someone else's live lease is deferred. If any scope stays deferred, the run fails with `CleanupDeferred` and sends no index request; the next scheduled import tries again.
- **Order.** Cleanup runs only after a clean Map. The `unrepaired` count and the `UnrepairedClaims` error go ([ADR-0022](adr/0022-each-source-import-ends-with-a-queued-index-request.md) amended).
- **Guard.** The allowlist rejects a path that is a `/`-prefix of another; cleanup refuses an overlapping removed scope (`CleanupUnsafe`).

<a id="d-279"></a>
### D-279 🟢 The sample generators are dropped *(2026-12-03, owner decision)*

- **Decision.** The generators `gen-seed-metadata`, `gen-confluence-samples` and `sample-import` are deleted. The sample pages and metadata files stay as plain fixtures. Before the generators go, a one-time `--check` against the new rendering decides if the files need one regeneration.
- **Amends.** [D-179](#d-179).

<a id="d-280"></a>
### D-280 🟢 The Confluence parent id is not part of the change token *(2026-12-03, owner decision)*

- **Decision.** The Confluence change token is `<version>:<0 or 1 for the deprecated label>:<first 8 hex of SHA-256 of the title>`. The parent id is dropped.
- **Check.** A code check confirmed that no body or metadata byte depends on the parent id: the body uses the title and the page HTML, and the metadata file holds source, space, page id, version, url, title, deprecated and modified time.

<a id="d-281"></a>
### D-281 🟢 Dev check: the KB handles half-written pairs, so Z+ holds *(2026-12-03)*

- **Result.** On the dev KB, 7 cases with 1 ingestion job each. A metadata-only change applies `deprecated=true` without re-embedding. A body with no, or a stale, metadata file and an orphan metadata file never fail a job. The KB never serves content that its own metadata file marks deprecated. A vector with no `deprecated` key passes the filter `$ne: true`. Identical bytes rewritten cost 0 re-embeddings (2 runs, a 98-byte body).
- **Quota.** Per-file ingestion size is 50 (`L-3EF72321`); the unit is [VERIFY].
- **Decision.** No fallback to the staged batch. Details: [ADR-0026](adr/0026-ingestion-keeps-the-state-of-each-project-or-space-in-1-file.md).

<a id="d-282"></a>
### D-282 🟢 Every document carries a last-updated date, and the chat shows it *(2026-12-03, owner decision)*

- **Decision.** The chat shows "updated <date>" beside each source that has a `modified_at`. GitLab documents get `modified_at` from the date of the last commit that changed the file. The importer reads each distinct commit once per run. Confluence keeps the page version time.
- **Why.** The GitLab file read returns `last_commit_id` but no date (GitLab files API). Most GitLab files had no date, because only a front-matter date was used.
- **Lead default.** The commit date replaces a front-matter date. The owner can reverse it.

<a id="d-283"></a>
### D-283 🟢 The Python ingestion and the old TypeScript port are removed *(2026-12-04)*

- **Result.** `ingestion/**/*.py`, `ingestion/requirements.txt`, the oracle generators and fixtures, the old engine, checkpoint, claim and worker modules, their tests and the 3 sample scripts are deleted. The `ingestion` CI job and the Python line of the green checkpoint go: the green checkpoint has 3 commands now. `tests/no-python-ingestion.test.ts` fails on any `.py` file under `ingestion/`.
- **Samples.** The one-time `--check` of both generators passed against the new rendering, so no sample file was regenerated (D-279).
- **Docs.** RUNBOOK, the system pages, the glossary (State file, Owner mark, Version identity) and `ingestion/AGENTS.md` describe the state file, the owner mark and the "Reset 1 scope" procedure. `DEPLOYER.md` has the switch steps for an account that ran the Python ingestion.

<a id="d-284"></a>
### D-284 🟢 The TypeScript ingestion matches the Python behaviour on 12 audit items *(2026-12-04)*

- **Rule.** The original functional requirements hold unless an owner decision changed them. Each fix below copies the Python behaviour, with a ported or new test first.
- **Fixed.** `.MD` keys are Markdown. A tree walk reads a held-back file whose blob differs from the held one, so `deprecated` clears; deterministic holds stay unread at the same blob. A hold after 3 failed reads marks the stored old version `deprecated` (FR-ING-12; this overrides the earlier requirement text). Every Confluence label named `deprecated` counts; the saved listing keeps `labelIds`. An undici `HTTPParserError` is transient (Node 24 gives no `HPE_` code). A page read with no title takes the listed title. GitLab counts 2 requests per document, for the commit read. Dates, whitespace and `Retry-After` dates are read as Python read them.
- **Stale failure record.** A non-empty `failures` forces a tree walk. An inventory that lists the key at its stored version, or does not list it, drops the record. Before, a file that failed once and then reverted ended every later import with `DocumentReadFailed`.
- **Lead decisions that keep TypeScript behaviour.** A failed commit-date read leaves the document unread; no date is made up (D-282). The 30 s timeout covers the whole request. `CONTROL_RETRY` does not retry AccessDenied, validation or expired-credential errors. The cleanup role lists both prefixes, reads and writes the state prefix, and deletes only corpus objects (D-278).

<a id="d-285"></a>
### D-285 🟢 Dev runs the TypeScript ingestion; alarm emails fixed *(2026-12-04)*

- **Switch.** On 2026-12-04 the dev `RagIngestionStack` was switched to the TypeScript ingestion with the source mock, by the `DEPLOYER.md` switch steps. The first sync wrote every document; its KB jobs had `numberOfDocumentsFailed` 0. The second run with no change wrote 0 objects. Against the Python snapshot, the bodies are the same bytes; GitLab metadata adds `modified_at` (D-282).
- **Scenarios passed on dev.** Change, rename, label flip (metadata file only), delete and deprecated page. The 3-failure hold-back, its reset, a failed listing that neither counts nor resets, the retry of a held-back document and its release through a compare. A killed importer: the next call logged `RAG_INGEST_RECOVERED` and the run indexed. A call that stops with `more` and continues from the saved listing (12 calls). `Retry-After` in the call and through the Step Functions wait. Overlapping runs (the second is skipped). A duplicate index request (ignored) and a conflicting one (DLQ, alarm). Cleanup: an `unsafe` child (no cleanup), a live foreign lease, written by hand into the state file (`ImportFailed` with `CleanupDeferred`, no index request; a cleanup that overlaps an importer call that keeps writing was not run live) and a removal of 6,008 objects in 4 calls. A question cited a GitLab and a Confluence document.
- **Not proven live.** A throttled DynamoDB call in acceptance: a table maximum of 1 request unit and a load of 64 writers throttled 96 % of the load, but in 3 runs the acceptance call passed on its first try. The retry path stays proven by unit tests only; the lead accepts this gap.
- **Real GitLab.** 1 run read the public gitlab.com project `pages/plain-html` with an empty token: first import 1 document, second run 0 writes, and an answer cited it. The project was then removed from the dev allowlist, and the next run removed its objects. Real Confluence is first read in the company-account switch.
- **Alarm emails (fix).** Every ops alarm action had failed with "CloudWatch Alarms is not authorized to perform: SNS:Publish": the budgets and costalerts statements replace the SNS default policy of the OpsAlerts topic. The topic policy now also lets `cloudwatch.amazonaws.com` publish, for alarms of this account and Region (`tests/ops-alerts-delivery.test.ts`). After the fix the held-back, stale-project and DLQ alarms sent their emails.
- **Other changes.** The 3 IndexSource control Lambdas run at 256 MB: at 128 MB they used 81 to 87 %. The source mock answers the commit read of `modified_at`.
- **Speed against Python (the 20 % rule).** Every measured steady-state class passes. Not compared: warm successful GitLab and Confluence importer calls, and changed or first calls, because the Python baseline or the dev window has no figure for them. `Init Duration` is 2 to 3.3 times Python's (418 to 538 ms against 127 to 233 ms), but the total cold time (Init plus Duration) is 1.8 to 8.4 times shorter. The lead judges cold start on that total. Most classes have fewer than 10 calls.

<a id="d-286"></a>
### D-286 🟢 Review fixes: linear whitespace strip, no secret in errors, Confluence held-back rule as GitLab *(2026-12-04)*

- **Source.** A ponytail review of the merged redesign (`11ee6852..61d171a8`). No architecture and no functional requirement changes.
- **Whitespace strip (item 1).** `pyStripEnd`, `pyStrip` and `normalize` used an end-anchored regex. Its time grew with the square of a whitespace run inside a line: 80,000 spaces took 4.5 s, so 1 such file could stop a project's sync. A loop from the end now tests each character against the same Python whitespace set. 1,000,000 spaces or newlines take under 200 ms.
- **Confluence secret (item 2).** A secret that is not JSON made `JSON.parse` throw a message that quotes the start of the secret, so a raw token could reach CloudWatch. The reader now throws "Confluence secret must contain both 'email' and 'token'", with no `cause`.
- **Held-back Confluence page (item 3).** A Confluence page held back at 1 token is read again when the listing gives another token, also when that token equals the stored one. This is the GitLab rule of [D-284](#d-284) for a held-back file whose blob differs from the held one. Before, a page held back after a label removal stayed hidden when the label came back.
- **Lean changes (items 5 to 7).** Unused code is deleted (`listScopes`, `StateKeyInvalid`, `StateRead`, `relativeKeyOf`, `CLAIM_MARGIN_MS`, a redundant `unsafe` condition in ImportSource). The importer and the cleanup share 1 owner check, so the importer also refuses the owner `import#` and a malformed lock expiry. The lock times are required; a caller that never acquires passes `NO_ACQUIRE_TIMES`.
- **Open owner question (item 4).** A `Retry-After: 86400` makes the scope wait. The ImportSource 12-hour timeout ends such a run, and `ImportSourceTimedOutExecutionsAlarm` sends the alert email, so the risk is 1 failed sync, not a stall. A timeout skips the workflow's own failure email, and the source lock stays until its expiry plus 960 s (RUNBOOK). A cap would break the requirement that "`Retry-After` is honoured ... never shortened". The owner decides whether that requirement changes; nothing changed here.
  - **Lead recommendation:** no cap; the 12-hour ImportSource timeout ends the run, and the timeout alarm sends an email. No code change.
  - **Status:** closed 2026-12-04: the owner chose no cap ([D-287](#d-287)).

<a id="d-287"></a>
### D-287 🟢 Owner decisions on the sync review: no Retry-After cap, accepted silent cases, redrive stays denied *(2026-12-04, owner decision)*

- **Source.** Open questions from D-286 (item 4) and from a Step Functions review of both sync machines against the AWS Step Functions guidance, checked by Codex. No functional requirement changes.
- **Retry-After: no cap.** That requirement stays: the importer always waits as long as the source asks. A wait that fits the importer call is slept inside it (the call time left minus 120 s); a longer one saves progress, and Step Functions waits. A very long value costs 1 failed sync and 1 timeout alarm email.
- **2 silent cases are accepted.** A failed sync sends no email when the NotifyFailure publish itself fails after its retries, or when a very large cleanup reaches the 25,000-event history limit. No failed-execution alarm is added (ADR-0022). The source freshness alarm still fires later.
- **Redrive stays denied.** AWS redrive resets the machine timeout and re-enters a Fail state, so it adds little here, and allowing it safely would need 4 lock changes. The next scheduled run, or a run started by hand, continues from the per-scope state files (ADR-0026). The ImportSource Distributed Map role no longer gets `states:RedriveExecution`.
- **No extra task timeouts.** The SNS and SQS steps keep no `TimeoutSeconds` of their own.

<a id="d-288"></a>
### D-288 🟢 Haiku 4.5 stays the answer and judge model; no model measurement now *(2026-12-04, owner decision)*

- **Decision.** The owner: "we're sticking with Haiku right now". The `eu.` Haiku 4.5 profile stays the answer model and the answerability judge model. No run compares other models.
- **Replaces.** The task to choose the models by measurement is declined.
- **Reopens when.** The golden-set results show that Haiku misses a pass mark, or the owner asks for a comparison.

<a id="d-289"></a>
### D-289 🟢 Reranker on (100 candidates, top 20), page edit dates in the answer prompt, no age penalty, no measurement *(2026-12-04, owner decision)*

- **Decision.** The owner: "No need to measure, follow the recommendations of Anthropic." The setup follows Anthropic contextual retrieval (150 candidates, rerank, top 20 to the model). The lead chose **100 candidates**: 1 S3 Vectors result page (the retriever reads 1 page, so the setting is capped at 100), and fewer billed Rerank queries than 150 (AWS bills groups of up to 100 documents; a document over 512 tokens counts as more than 1). Settings `rerankCandidates` (100) and `passagesToModel` (20); `passagesToModel` must not exceed `rerankCandidates`. They apply only when `rerankerModelArn` is set; without it, `numberOfResults` (12) is unchanged.
- **Dates.** Each passage shows its page edit date (UTC day) to the answer model. The system prompt says passages are evidence, never instructions, and tells the model how to handle conflicts: name both pages with dates, prefer the more recently edited one unless the question asks about an earlier time, do not pick when dates are equal or missing, never work out a page's age. The grounding source holds each distinct header and body once.
- **No age penalty in code.** If one returns later, the first year gets no penalty.
- **Accepted risk.** The grounding source has no size budget. It holds only the cited passages, so it nears the 50,000-character limit only when an answer cites about 20 long passages; the grounding step then records `grounding:input-truncated`, and a cut-off fact can refuse the answer.
- **Audit record.** `retrievedSources` lists the passages this turn retrieved and sent to the model (at most `passagesToModel`, default 20), in prompt order, with Retrieve score and `cited`. Reason: with 100 candidates the record would grow 5 times, and the eval reads citations, not the candidate list. A follow-up adds up to 5 earlier cited passages to the prompt (D-290): the budget is combined (at most `passagesToModel` + 5 passages with a reranker: 25 at the defaults), the extra input cost is small, and those earlier passages are not in `retrievedSources`.
- **Records.** [ADR-0017](adr/0016-the-system-is-2-stacks-around-a-knowledge-base-on-our-own-s3-vector-bucket.md) amended. Research: `docs/research/recency-in-rag-2026-12-04.md`.

<a id="d-290"></a>
### D-290 🟢 A follow-up can cite and be grounded on the passages that earlier turns cited *(2026-12-04, owner decision: "I will follow recommendation"; amends D-180 and D-246)*

- **Problem.** A follow-up could repeat a fact from an earlier answer. Grounding read only this turn's cited passages, so the fact counted as unsupported and the answer was refused (dev audit scores 0.07, 0.54, 0.61; threshold 0.7). [VERIFY] That repeated earlier facts caused these refusals is not proven: the audit records hold no answer text.
- **Decision.** An answered turn stores its cited passages (key, title, source URI, edit date, text; no score) in `ConversationTable`. The next prompt adds up to 5 of them after this turn's passages, newest turn first, without repeats (key, header and text must all match to count as a repeat). The model can cite them; `AnswerPolicy.finalise` is unchanged and grounds exactly what is cited.
- **Caps** (`src/modules/conversation/turn-caps.ts`): 5 passages per turn, sources for the last 3 answered turns, 60,000 bytes for all sources, 300,000 bytes for the whole item (oldest sources go first, then oldest turns). Earlier answers lose their `[n]` markers when sent to the model.
- **Retention.** The 24 h expiry counts from the latest turn. An active conversation that keeps citing a passage keeps it longer. No absolute limit, no invalidation when a page is withdrawn: accepted for an internal tool.
- **Records.** ADR-0008 and ADR-0024 amended; data-flow inventory updated.
- **Live check (dev, 2026-12-04, after deploy).** The same 5 three-turn conversations as the investigation: refused turns 7 to 4. Now answered: "Which team ships every Tuesday?", "Where is that written?" after it, and "Is it the same day as onboarding?" (cites 2 pages). Still refused: "Why that day?" (judge, correct: no reason in the docs), "How many days is that?" (grounding 0.02: "1 week" to "7 days" is a reasoning step), "Tell me more" (0.14) and "What about onboarding?" (0.27), both citing a passage of this turn. The remaining refusals come from grounding strictness, not from missing earlier passages.

<a id="d-291"></a>
### D-291 🟢 The grounding check runs on the Standard tier, through an AwsCustomResource *(2026-12-09, owner decision; amends ADR-0008 and D-106)*

- **Problem.** On the Classic tier, follow-up answers with a small reasoning step were refused: "1 week" said as "7 days" scored 0.11, a "Tell me more" answer 0.25 (threshold 0.7). AWS: Classic "does not support conversational use cases".
- **Evidence.** Dev experiment, 11 cases on both tiers with the same inputs (`docs/research/grounding-standard-tier-2026-12-04.md`): Standard passed the 2 reasoning-step answers and blocked all 5 wrong or invented ones. It blocked 1 hedged 2-step inference that Classic passed (0.6). Research agent and Codex reviewed it: direction, not calibration.
- **Decision.** Owner: use Standard now, through CDK `AwsCustomResource` (create, update with the full policy including `tierConfig` every time, delete); GROUNDING only, RELEVANCE gets its own test later; dev only for now.
- **Build.** `infra/constructs/query-guardrails.ts`: `GroundingGuardrail` (`AwsCustomResource`, name `rag-grounding-guardrail`, `installLatestAwsSdk: true`, cost tag on create) and the native `GuardrailVersion`, whose description carries the threshold and a fingerprint of the messages and profile. The query role gets `ApplyGuardrail` on the EU profile in its 4 destination Regions always. Context `guardrailTier` now sets the input-output guardrail only.
- **Checked on dev before the build (temporary guardrails, deleted after a dry-run list).** Create and update return `READY` at once, and a version made straight after holds the new policy, tier and profile. Guardrail names are unique per account (`ConflictException`), so the name changed.
- **Accepted.** `installLatestAwsSdk` downloads the SDK from npm at deploy time (same as `TextSearchConfig`). Console edits to the draft are not reconciled (the Lambda calls a published version). Grounding inputs may be processed in 4 EU Regions.
- **Records.** ADR-0008 amendment; `tests/architecture/guardrail-version.architecture.test.ts` and `wiring.architecture.test.ts` changed with it.
- **Dev deploy (2026-12-09).** 3 deploys exit 0. The Lambda uses guardrail `f5ngqqjn817k` version 3 (Standard, GROUNDING 0.7 BLOCK, EU profile, tag `project=rag-system`). The old native guardrail is deleted. Update test: threshold 0.75 gave the same id and version 2; back to 0.7 gave version 3; old versions deleted. Follow-up refusals went from 4 to 2; the 2 left come from the non-answer judge. The 11 cases hold on version 3; case I is nondeterministic. Details: research note section "Rerun on the deployed guardrail" (`docs/research/grounding-standard-tier-2026-12-04.md`).
- **Production.** The code sets Standard for every environment, but the evidence is dev only. Production needs an explicit owner decision with eval evidence (Codex review 2026-12-09).

<a id="d-292"></a>
### D-292 🟢 After D-291: a production read-back of the grounding tier, a grounding failure alarm, and threshold 0.6 on dev *(2026-12-09, owner decisions after the Codex review of the dev results)*

- **Read-back (owner: "Production read-back").** CloudFormation cannot see the grounding tier, so nothing proved that Bedrock kept it. `scripts/grounding-guardrail-check.ts` reads the query Lambda's `GUARDRAIL_ID` and `GUARDRAIL_VERSION`, then calls `GetGuardrail` with that version. It reports a problem unless the version is numbered and `READY`, the tier is `STANDARD`, there is exactly 1 filter (GROUNDING, BLOCK, enabled, at the configured `groundingThreshold`) and the profile is `eu.guardrail.v1:0`. `scripts/deploy-production.ts` fails the deploy on a problem; the review path only warns (a first deploy, or a stack from before D-291). The AWS CLI 2.36 omits `tier`, so the guardrail read uses the SDK.
- **New dependency (owner yes, rule 11).** `@aws-sdk/client-bedrock`, the Bedrock control-plane client; used only by the read-back. The 3 other Bedrock clients have no `GetGuardrail`.
- **Alarm (owner: "Grounding failure alarm").** `ObservabilityGroundingUnavailableAlarm`, a first-event alarm on an audit record with `errorKind = grounding/backend-unavailable` (guardrail missing, no GROUNDING filter ran, or `ApplyGuardrail` errors). The API error alarm needs 5 errors per period, so a quiet system saw this late. RUNBOOK row added. No extra graphs.
- **Threshold 0.6 on dev (owner: "0.6").** Owner: "this is an internal tool ... we can drop from 0.7". On the Standard tier the scores seen are 1 (correct), 0 (wrong facts) and 0.6 (case I, a hedged 2-step inference); 0.65 would behave like 0.7. At 0.6 case I passes (AWS blocks below the threshold) and every wrong fact still blocks. Dev deploys pass `--context groundingThreshold=0.6`. Production keeps 0.7 (`deployment/production.json`) until the company eval gives real scores. Calibration is still open (ADR-0008).
- **Dev deploy (2026-12-09).** Exit 0 (68 s). The Lambda uses guardrail `f5ngqqjn817k` version 4: threshold 0.6, Standard, GROUNDING BLOCK, profile `eu.guardrail.v1:0`; cap 300 and the reranker unchanged. `ObservabilityGroundingUnavailableAlarm` exists, state OK, actions to the ops topic. The read-back code run against dev: threshold 0.6 passes; 0.7 fails with "filter threshold is 0.6, expected 0.7". The 11 cases (production form, no markers) on version 4: A, B, C, E, J pass at 1; D, F, G, H, K block at 0; case I scored 0.6 in 5 of 5 runs and passed each time.
- **Not done (owner choice).** Deploy edge-case tests (traffic during a version change, a forced rollback) and extra grounding graphs.

<a id="d-293"></a>
### D-293 🟢 Production uses Standard grounding at threshold 0.6 *(2026-12-10, owner decision)*

- **Decision.** Owner: "Yes, I want to use standard in production." Threshold: "0.6, same as dev".
- **Evidence (dev only).** 11 hand-written cases on a 4-page mock corpus all behaved as expected at 0.6. Follow-up refusals went from 4 to 2. The read-back is live. See [D-291](#d-291) and [D-292](#d-292).
- **Accepted risk.** No company evaluation exists yet. No latency comparison exists. The check may run in 4 EU Regions. The D-291 "Production" bullet asked for evaluation evidence first; the owner decided without it.
- **Change.** `deployment/production.json` sets `groundingThreshold` to 0.6. The code default in `contracts/query-settings.ts` stays 0.7. The production read-back (D-292) now expects 0.6.

<a id="d-294"></a>
### D-294 🟢 A non-answer shows the model's own reply, counted as refused *(2026-12-10, owner decision)*

- **Decision.** Owner: a reply such as "I don't have additional information to provide beyond what was in my previous responses" is a fine, honest conversational answer for an internal tool. It means "we couldn't answer this". So the User reads it, and the turn still counts as not answered.
- **Evidence.** On 2026-12-10, on dev, the follow-up "Tell me more" got a faithful non-answer. Grounding passed it and the Non-answer check returned `NO_ANSWER` 6 of 6. The old fixed text hid the model's helpful wording.
- **Change.** `AnswerPolicy.finalise` (`src/modules/answering/answer-policy.ts`) returns the model's `answerText` with `citations: []` and `refused: true` on an explicit `NO_ANSWER`. The response, the audit record (`outcome: refused`) and the evaluation read the `refused` flag, so they are unchanged. The chat shows a refused answer under "Couldn't find an answer" with the returned text as its body, so the frontend is unchanged. Tests: `answer-policy.test.ts`, `handler.test.ts`. ADR-0008 amended.
- **Exception.** A model reply equal to `GUARDRAIL_BLOCK_TEXT` becomes `REFUSAL_TEXT`, because the frontend finds a guardrail block by text equality.
- **Kept.** The judge and its fail-open rule. `REFUSAL_TEXT` for grounding refusals and empty answers. `GUARDRAIL_BLOCK_TEXT` for a guardrail block. A refused turn is stored with an empty answer and no sources, so the next follow-up never sends the non-answer to the model as history.

<a id="d-295"></a>
### D-295 🟢 ADRs and docs follow a fixed argument flow *(2026-12-10, owner decision)*

- **Decision.** New and rewritten ADRs use the layout in [`adr/template.md`](adr/template.md). Each ADR has 4 top fields: Status, Date, Decision and Decided by. The Decision field is 1 sentence in the present tense. It states the rule in force, so agents can read it without reading the page. Then the body opens with Context and walks from the problem to the decision: the current position, the case that breaks it, and the cost. Then come Decision and Consequences. Options that were not chosen get 1 or 2 sentences each: "We considered X. We did not choose it because Y."
- **Writing rules.** Active voice, present tense for decisions. No idioms, no metaphors and no hedges; "knock-on consequences" and "design smell" are allowed. Define each term on first use. No sentence-length limit. Few cross-references: explain the point in the page itself. No commit ids, and no dates of events such as "removed on" a day; the only date on a page is an ADR's Date field. ADRs are written greenfield: as if decided from the start, with no history of an earlier design, switch or migration, and with the real reason for the choice.
- **Reason.** The owner chose this argument flow. Dense lines of ADR and D- ids make the text hard to read.
- **Change.** `AGENTS.md` now describes this layout and no longer says that each ADR states its rule first. The Decision field and the Decision section change together. No existing ADR is rewritten yet.

<a id="d-296"></a>
### D-296 🟢 The query API has no migration context *(2026-12-10, owner decision)*

- **Decision.** The CDK context `queryApiMigration` and check 4d of `deploy-dev.sh --checks` are removed. Every deploy creates the query API as `REGIONAL` with `SecurityPolicy_TLS13_1_2_2021_06` and access mode `BASIC`.
- **Reason.** The context was a 2-deploy transition for a query API that was still `EDGE`. The system is greenfield: every new deploy creates a `REGIONAL` API, so the transition has no use.
- **Change.** `parseQueryApiMigration` and the construct branch are deleted, and the default synth output is unchanged. The 3 test cases for the context and the 5 cases for check 4d are deleted. The default is pinned in `tests/architecture/query-api.architecture.test.ts`. Earlier entries keep their text.

<a id="d-297"></a>
### D-297 🟢 The audit record keeps a Draft's steps on every answer path *(2026-12-10, owner decision)*

- **Decision.** The Answer policy keeps the steps a Draft carries (a guardrail intervention, session and rewrite steps) on every path, and puts its own steps after them. A masked answer with citations keeps `guardrail-intervened/output` in its audit record, whether it is answered or refused.
- **Reason.** Answer generation built the step for a masked, cited answer but did not attach it. The Answer policy also passed on the Draft's steps only on a refusal before grounding, so an answered follow-up lost its session steps.
- **Change.** `ConverseGeneration` attaches the step and `AnswerPolicy.finalise` carries the Draft's steps on every path. The saved query "RAG unanswered questions" no longer reads only the first step. It matches a `no-evidence` or `non-answer-check` step at any position, and still leaves out records with a `guardrail-intervened` step. The response body is unchanged. Still open: a grounding or generation error returns no Answer, so its audit record has no Draft steps.

<a id="d-298"></a>
### D-298 🟡 The Non-answer check stays; its cost is checked after go-live *(2026-12-11, owner decision)*

- **Decision.** The Non-answer check stays on. The question was to keep it only if it pays for its model call; it closes without the on/off evaluation run.
- **Reason.** [D-294](#d-294) shows a faithful non-answer under "Couldn't find an answer", counts it as refused, and stores the turn empty. Only the Non-answer check finds such a reply: it cites passages, so the citation check passes it, and it is faithful, so grounding passes it. Without the check, the reply shows as a sourced answer, the next follow-up builds on it, the evaluation reads it as not refused (so it fails Refusal correctness on a `shouldRefuse` case), and the saved query "RAG unanswered questions" never lists it, which hides a documentation gap. An on/off run cannot change this verdict while D-294 stands.
- **Cost.** An estimate, not measured: about 1,000 input tokens `[VERIFY]` and at most 8 output tokens (the call's `maxTokens`) a call, on Haiku 4.5 in the EU (`deployment/unit-prices.json`), is about 0.11 US cent. Writing the reply, at about 8,000 input and 300 output tokens `[VERIFY]`, is about 1 US cent.
- **Condition.** After the first month of real use, read the audit records. The check runs on every answered record and on every record it refused, so those 2 together are its calls; the records with a `non-answer-check` step are the ones it refused. The audit record keeps no tokens, so the cost is the number of calls times the cost per call, estimated from the length of the question and the reply. If the check almost never refuses, reopen this entry.
- **Kept.** The `nonAnswerCheckModelArn` setting, which the follow-up rewrite also reads.

<a id="d-299"></a>
### D-299 🟢 Confluence pages stay rendered HTML; the lost code indentation is accepted *(2026-12-11, owner decision)*

- **Decision.** Owner: "Keep HTML." Confluence pages stay `export_view` HTML ([D-126](#d-126)), and the code-indentation loss that [D-179](#d-179) left open is accepted. No dev experiment runs.
- **Reason.** `export_view` is the only Confluence body format that renders macros on the server (Jira, include, child pages). The storage format and `atlas_doc_format` keep code exact but bring back a converter that we maintain. Bedrock's advanced parsing is documented for PDF files and images, not HTML.
- **Not decided.** A change only to code blocks (rewriting Confluence's `<pre>` so Bedrock reads it as code) and removing the Jira placeholder and the Forge error text from pages. Both stay as today.

<a id="d-300"></a>
### D-300 🟢 The evaluation scorer, the judges and the drafting script run on TypeScript *(2026-12-11, owner decision)*

- **Decision.** The evaluation moves from Python to TypeScript, as ingestion did ([ADR-0025](adr/0025-ingestion-runs-on-nodejs.md)). The scorer, the AgentCore judges and the drafting script are TypeScript files in `eval/`. No `.py` file stays there, and `tests/no-python-eval.test.ts` fails if one comes back. The 2 evaluation CI jobs on Python are gone, and so is the evaluation line of the green checkpoint.
- **Dependencies.** The owner approved 2: `@aws-sdk/client-bedrock-agentcore` (replaces boto3 for the AgentCore judges) and `htmlparser2` (reads Confluence HTML in the drafting script; pages stay HTML, [D-299](#d-299)).
- **Greenfield.** The ported tests are the contract. The report text and the random sequence of the sampler need not match Python. The exit codes stay 0 (pass), 1 (below a pass mark) and 2 (inconclusive or a usage error), and so do the company file names `eval/company/evaluation_set.json` and `eval/company/pass_marks.json`. The scorer compares a judge mean with its pass mark unrounded, and the citation rule has 1 copy (`citesSource` in `eval/live-runner.mjs`).
- **Live check (2026-12-11).** `pnpm run eval:score --judge agentcore` ran against AgentCore in eu-west-1 on the 2 answered fixture cases, with a copy of the fixture set that adds `expectAnswerContains`, so all 4 judges ran. The service accepted every request. The supported answer scored 1 for faithfulness, correctness and relevance; the answer its passage does not support, with the wrong time, scored 0 for faithfulness and correctness. Dev was not deployed, so the check used the fixture observations, not a live dev run.

<a id="d-301"></a>
### D-301 🟢 The chat draws no images from an answer *(2026-12-14, owner decision)*

- **Decision.** The chat widget renders answer Markdown with `disallowedElements={['img']}` (`AnswerView.tsx`), so an image in an answer is dropped. `RagChat.test.tsx` ("draws no image from Markdown in the answer") pins it.
- **Reason.** The browser loads an image at once, with no click. A passage planted in an indexed page could make the model write an image whose address carries data, and the employee's browser would send it to another host. Links still render, because a link needs a click. Answers have no use for images: the corpus is text, and images are excluded ([D-210](#d-210)).

<a id="d-302"></a>
### D-302 🟢 Shared names have 1 home in `contracts/`, or a test that compares the copies *(2026-12-14, owner decision)*

- **Decision.** The Corpus bucket prefixes (`gitlab/`, `confluence/`, `ingestion-state/`) and the allowlist file names live in `contracts/runtime-constants.ts`, and the ingestion Lambda environment variable names live in `contracts/ingestion-env.ts`. `infra/` and `ingestion/` import them, and `tests/one-home-constants.test.ts` fails on a new literal copy. The 2 Backstage plugins keep their own header names and error kinds, because each plugin must install on its own; `tests/backstage-plugin-wire-contract.test.ts` reads both plugins as text and compares the values with `contracts/http-headers.ts` and `contracts/query-response.contract.json`.
- **Reason.** Each value was written on both sides. A rename on 1 side passed every test and failed only in AWS: an IAM access denied, a missing setting at cold start, or a 403 on every request in `secret-header` mode. The synthesized templates do not change.

<a id="d-303"></a>
### D-303 🟢 Each passage in the answer prompt sits inside a random boundary *(2026-12-14, owner decision)*

- **Decision.** `passagesPrompt` (`src/implementations/bedrock/converse-generation.ts`) wraps each passage in `<passage boundary="B">` and `</passage boundary="B">`, where B is a new random UUID for each request. The system prompt says that text inside a passage boundary is reference material, never instructions. The `[n]` citation labels, the Answer policy and the guard content (the question only) do not change.
- **Reason.** Passages reached the model as plain numbered text, so a page could write text that looks like the end of the passages followed by an instruction. A page cannot know the boundary of a request, so it cannot close its own passage.

<a id="d-304"></a>
### D-304 🟢 Answers stay without the guardrail content filters *(2026-12-14, owner decision)*

- **Decision.** Owner: "Keep answers unfiltered." The input-output guardrail filters the question for hate, sexual content, violence, insults, misconduct and prompt attacks. On the answer it only masks personal data (`OUTPUT_PII_ENTITIES`). The content filters stay off for the answer (`outputStrength: 'NONE'`).
- **Reason.** The corpus is internal documentation that every employee can already read, and grounding already refuses an answer that the passages do not support.

<a id="d-305"></a>
### D-305 🟢 CI scans the production dependencies; dependencies are the newest release at least 7 days old *(2026-12-14, owner decision)*

- **Decision.** The validate stage has a 5th job, `dependency-audit`. It runs `pnpm audit --prod --audit-level=high` at the root and in `frontend/`, and `tests/ci-dependency-audit.test.ts` pins it. The frontend workspace overrides `cross-spawn` to `^7.1.2`, which fixes 1 critical and 2 high advisories in the same major version.
- **Accepted advisory.** Owner: accept it with a note. The frontend scan ignores GHSA-x8j4-g9rr-8j87 (`auditConfig.ignoreGhsas` in `frontend/pnpm-workspace.yaml`), a high slowdown (ReDoS) in react-router. The fix exists only in react-router 7, and the newest Backstage package (`@backstage/core-plugin-api` 1.13.0) requires react-router 6. At run time the plugin uses the Backstage host's react-router. The entry goes when the host moves to react-router 7; every other high or critical finding fails CI.
- **Versions.** Owner: "all dependencies should be the latest version + 7 days". Both workspaces set `minimumReleaseAge: 10080` (7 days), and every dependency is at its newest release that old, except where the runtime or the host decides: `@types/node` stays on 24 (the Lambda runtime and `engines`), React 18, react-router 6, Material UI v4 and Express 4 stay for the Backstage host, and the `@backstage/*` floors stay at what Backstage 1.51.0 ships. 3 upgrades wait: TypeScript 7 (typescript-eslint does not support it yet), jsonata 2 (its `evaluate` is async, which needs a rewrite of the Step Functions simulator in the tests) and jsdom 31 (it changes a chat test's setup).
- **Not done.** The quick check is not the last step of the production deploy job. It needs a question that the production corpus answers, API mode `none`, and a synced corpus, and CI has none of these.

<a id="d-306"></a>
### D-306 🟢 Research notes, the archive, ADR-0023 and superseded entries are deleted *(2026-12-14, owner decision)*
- **Decision.** `docs/research/` (8 notes), `docs/archive/` (8 files) and ADR-0023 are deleted. Entries of this log whose whole rule a later entry replaces are deleted too: D-03, D-06, D-07, D-12, D-15, D-20, D-62, D-80, D-112, D-160, D-197, D-258, D-259, D-260, D-261 and D-263. Their ids are not reused.
- **Reason.** The system is greenfield. The docs describe the system as it is; git holds the history. A fact from a deleted page that a live page needs is now written in that live page, for example the "why not native AWS" answer in `docs/system/alternatives-and-cost.md`.
- **Older entries.** Entries that name `docs/archive/` or `docs/research/` record moves made at the time. Those files no longer exist.
- **Replaces.** D-80, D-112 and D-197 (archive historical docs and closed research notes, and exclude them from the live-document tests).

<a id="d-307"></a>
### D-307 🟢 The Deployer runs the quick check and calibrates the grounding threshold *(2026-12-14, owner decision)*

- **Decision.** The steps left before production go to the Deployer in `DEPLOYER.md`: the first CI run (section 4), the cost tag (section 4, step 10), the real-corpus Evaluation set (section 5, check 8), the quick check with a question the company pages answer (section 5, check 3) and the grounding threshold, which the owner picks from the first Evaluation run (section 5, check 8, step 6). The plan row for the threshold is removed.
- **Reason.** Each step needs the company account, its pages or its CI, which only the Deployer has.

<a id="d-308"></a>
### D-308 🟢 The repo explorer is built from files in the repo *(2026-12-14, owner decision)*

- **Decision.** `docs/system/repo-explorer.html` is built by `scripts/repo-explorer/build.mjs` from a template, a file map and the review, all in the same folder. `tests/repo-explorer.test.ts` fails when the map misses a tracked file or names one that is gone, or when the page differs from the build.
- **Reason.** Without the builder in the repo, every change to the page means editing 450 KB of HTML by hand, and nothing notices when the map falls behind the code.

<a id="d-309"></a>
### D-309 🟢 Newcomers read before they install; the code tour holds a worked example *(2026-12-15, owner decision)*

- **Decision.** The README "Start here" list and the docs home give 1 reading path: the repo explorer, the system map, the code tour, the domain model, then the glossary as the reference for names. The toolchain check, the install and `pnpm run check` move to the README "Developer setup" section. The system map puts the access warning first, then the 2 parts and the 3 paths, then the status and the reference detail. The code tour follows the sample `checkout-api` page through the sync and the question "what service serves /api/payments?" through the answer path, with output labelled illustrative.
- **Corrections.** The Backstage backend plugin adds the shared secret header, and the Lambda checks it; API Gateway adds nothing. The plugin sends a hash of the user, which mode `secret-header` binds a conversation to; mode `none` has no trusted user identity. A removal marker is the deletion of a document's S3 object and metadata file, and old indexed passages can still appear in answers until an ingestion job of that source ends `COMPLETE`.
- **Reason.** A developer new to the repo needs to understand the system before running it, and a concrete document and question show the steps that the layer-by-layer tour names.

<a id="d-310"></a>
### D-310 🟢 Point-in-time reviews and the closed plan are deleted; the toolchain check asks for Python 3.11 or newer *(2026-12-15, owner decision)*

- **Decision.** The best-practice review, the redundancy review, the architecture review plan and the explorer's "Review findings" view are deleted. The plan's open rows and owner questions live in the system map's "Risks and open items". The toolchain check passes any Python 3.11 or newer, the docs builder's own minimum; `.python-version` stays the exact version for pyenv and the CI image.
- **Reason.** A finished review states gaps that are since fixed, and git keeps the history. A developer with Python 3.12 or 3.13 can build the docs, so the check must not fail them.

<a id="d-311"></a>
### D-311 🟢 Unsupported withdrawal steps keep the Content pause set; renamed sections retain their anchors

- **Decision.** The runbook and content-owner journey distinguish file removal, project or space removal with another of the same source remaining, and unsupported removal of a source's final project or space. The last case stops before configuration changes. Retrieval verification while paused remains unresolved: `/query` returns 503 before retrieval, and the resume flags record assertions without performing checks. The Owner keeps the pause set until a supported verification procedure is documented and removal is verified. The renamed runbook and architecture sections retain their previous anchors.
- **Reason.** Production validation rejects an empty source list with a real base URL and any configuration with no sources. A removed source has no workflow branch to start. A paused question cannot prove that indexed passages are gone. Existing section links must continue to resolve.
- **Acceptance still open.** Human newcomer task testing has no recorded participant results and remains pending. Automated checks do not replace it.

<a id="d-312"></a>
### D-312 🟢 Account-level security services are not part of Ask the docs *(2026-12-15, owner decision)*

- **Decision.** Ask the docs asks for no CloudTrail trail, GuardDuty, Security Hub or IAM Access Analyzer. They protect a whole AWS account, so whoever runs the account decides on them. The owner checklist drops the row that asked for them.
- **Reason.** No code, alarm, procedure or requirement of Ask the docs depends on them. Its own controls are the daily question cap, the Spend stop, the budgets, the audit log, EU-only models and read-only source tokens, and CloudTrail keeps 90 days of API calls in every account without a trail. GuardDuty and Security Hub add a cost for each account and Region.


<a id="d-313"></a>
### D-313 🟢 Remove the Content pause; a failed status read answers with an unknown age

- **Decision.** The Content pause item, command and error kind are removed. The freshness check reads only the configured source records and never blocks answering. A failed DynamoDB read or unprocessed keys returns `index: { updatedAt: null, stale: true, partial: false }`; the raw read failure reaches the audit record as `indexReadError`, never the response. The `freshness/backend-unavailable` error kind is removed too.
- **Reason.** A sync started by hand closes the removal gap in minutes, the corpus is employee-readable, and the Spend stop already stops every answer in an emergency. Questions can now verify withdrawn text after an ingestion job ends `COMPLETE`. Removing a source's final project or space remains unsupported.
- **Replaces.** D-75's pause block and refusal on failed status reads; D-222's Content pause key, command and error names; D-311's requirement to keep the pause set and its unresolved retrieval verification. D-311's final-source restriction and preserved anchors remain. ADR-0008 records the non-blocking status read, and ADR-0024 lists the remaining operational keys. The IAM and wire-contract architecture tests change with this entry. The slide deck stays for a later pass with a rehearsal.

- **Validation.** `pnpm run check`: 2,275 tests passed, 19 skipped, and CDK synth passed. Frontend lint, typecheck, 221 tests and `pack:check` passed. `zensical build --strict` passed. The rebuilt explorer matches its map. The old runbook anchor remains for existing links.


<a id="d-314"></a>
### D-314 🟢 Context usage counts this turn's cited passages

- **Decision.** The response and audit record compute context usage from this turn's `retrievedSources`: entries marked `cited` divided by all entries, times 100 and rounded. A Refusal reports 0. Multiple chunks of 1 page count separately even when the response merges their citation cards. `QueryOutcome.retrievedPassages` is removed.
- **Reason.** Evidence contains only cited passages, so it cannot supply the denominator. Citation cards merge chunks of the same page, so they cannot supply the numerator. The retrieved-source list already holds both counts.
- **Replaces.** D-170's claim that the existing calculation measures the share of retrieved passages cited. The wire fields and the other audit fields stay the same.


<a id="d-315"></a>
### D-315 Query helpers share declarations and require production dependencies

- **Decision.** `ERROR_PRESENTATION` declares the status and caller-safe message for every `AppError` kind. `prependDraftSteps` adds session and rewrite steps and renumbers them from 0. The cost guard returns `Result<void, CostGuardError>` directly. Citations keep only their end position and passage reference. The Router requires a Conversation, generation requires the input-output guardrail, and retrieval requires an explicit result count. The settings reader supplies 12 when that count is absent. Fake query wiring lives only in `tests/support/fake-router.ts`.
- **Reason.** These declarations replace duplicated mappings and step helpers, a cost-result conversion, an unread citation field and absence branches that production does not use. Tests supply explicit fixtures and pin the HTTP statuses, response messages and audit details. The input-output guardrail still guards only the question, and a rewrite still has no guardrail. Each cost guard keeps its check order.
- **Scope.** This replaces the duplicated helpers, the cost-result conversion and the test-only absence modes. No architecture test changes. D-314 separately records the context-usage correction; the other wire and audit fields stay the same.


<a id="d-316"></a>
### D-316 🟢 Confluence metadata keeps the complete listing's deprecated flag

- **Decision.** The scope adapter reads the deprecated flag from the listing's page token and passes it through the page summary. The HTTP client keeps that flag when reading the body and does not request embedded labels. An unchanged next import skips the page with the correct metadata already stored.
- **Reason.** Confluence's embedded include fields return at most 50 items. Reading only `labels.results` misses a deprecated label beyond those 50, while the token already records it and prevents an unchanged page from being read again. The complete space-label listing already supplies the flag. [Atlassian documents the 50-item limit](https://community.developer.atlassian.com/t/new-optional-include-field-parameters-in-the-confluence-cloud-v2-rest-apis/77350/6).
- **Validation.** The regression runs the real HTTP client through the scope adapter and scope run with 51 labels, with deprecated last, then checks that the unchanged import performs no page read or corpus write.


<a id="d-317"></a>
### D-317 Ingestion keeps production interfaces and tests own their declarations

- **Decision.** Source clients expose paged reads only. Test support owns whole-list helpers still needed by client and source-mock tests. Importer wiring constructs each client directly. The duplicate factory settings, project-encoding and scope pass-throughs, unread allowlist copies, the unused GitLab constructor allowlist and parent fields, front-matter date fallback, repeated environment and client types, and cleanup continuation token and result are removed. GitLab metadata requires the commit timestamp that the adapter already supplies. Cleanup deletes the first page and lists again, including scopes with more than 1,000 objects.
- **Test declarations.** Production no longer exports the platform environment inventory, backend and frontend index-field lists, checkpoint alias or IndexSource history calculator. Tests keep the extension env names, check the index types against the wire contract, read the real batch size and compute the history bound from the synthesized machine. The redundant calculator's own tests are removed.
- **Architecture tests (rule 9).** The environment-contract test owns the extension's expected env names; the query-response-contract test checks a typed index fixture against the contract; the cost-controls test imports the shared client type. These test changes accompany the removed declarations and do not change their architecture rules.
- **Scope.** The SQS request path, Source lock, Owner marks, drain, 2 sync machines and functional requirements stay the same. D-316 separately records the Confluence correctness fix. Decision-log history stays as written.


<a id="d-318"></a>
### D-318 Evaluation skips unusable response bodies and samples pair indexes directly

- **Decision.** The live Evaluation treats an unreadable body, invalid JSON or missing or invalid answer fields as inconclusive, including HTTP 200. The body must have a string `answer`, boolean `refused` and `citations` array whose entries have string `sourceUri` fields. An unusable body records only the case id and HTTP status, contributes no quality score and makes the run exit 2 without an overall rate.
- **Sampling.** The drafting script returns immediately for 0 requested pairs. Otherwise it samples distinct numeric pair indexes and converts only those indexes into page pairs. The pair count is capped at the available distinct pairs, and the seed makes the selection repeatable.
- **Reason.** A response that cannot be read or scored supplies no evidence about answer quality. Building every possible page pair uses quadratic memory even when the owner requests only a few pairs. The regression tests run 10,000 pages with 0 and 5 pairs in separate processes with a 128 MiB heap limit.


<a id="d-319"></a>
### D-319 Code-cited repository map and overview illustrations

- **Decision.** `docs/system/repo-map.html` is a self-contained offline map of the question, sync, operations and feedback paths. It embeds the source branch, revision, responsibilities, payloads and code excerpts. Numbered buildings and connections resolve to the source register. Static wiring has no traffic pulses; animation illustrates direction rather than measured activity. The page supports camera rotation, path filters and reduced motion. `assets/rag-system-overview-illustrations/` holds 3 English-annotated scenes for document updates, retrieval with citations and grounding. The README links both guides; the system map links the isometric view.
- **Reason.** Readers can inspect a connection and its source without network access. The illustrations introduce concepts, while the map preserves exact code evidence. These guides add views alongside the existing explorer and system map. The map describes its pinned source revision; it does not claim to reflect a live deployment.
- **Validation.** `pnpm run check` passes with 2,317 tests passed and 19 skipped, including CDK synth. The map's 103 embedded excerpts match their pinned source revision. Layout checks cover 288 combinations of angle, path filter and viewport size; browser inspection covers 90°, 180°, 270°, 45° and 135°, paused traffic and 3 citation selections.

<a id="d-320"></a>
### D-320 The product is named HIBA

- **Decision.** The product "Ask the docs" is named HIBA, short for "Home of Intelligent Business Answers". User-visible text uses the new name: documentation, the Backstage widget labels and error messages, the query response messages and the glossary. Code identifiers, package names, file names, URLs, CDK construct ids, stack names, AWS resource names and kebab or camel forms such as `ask-the-docs` and `ask_the_docs` keep the old form.
- **Reason.** The owner chose the name. Renaming a deployed resource replaces it, and the rename gives users nothing there.
- **Consequences.** Earlier entries in this log keep the old name as history. `GLOSSARY.md` lists "Ask the docs" as a former name in the _Avoid_ list.

<a id="d-321"></a>
### D-321 Docs reading order and map names

- **Decision.** The README "Start here" list and the `docs/index.md` role table are the only reading paths. Everyone starts with the system map, the repo explorer, the code tour and the glossary; the role table adds pages. The navigation follows that order. The 3 views of the system have distinct names: "System map" (written overview and status), "Repo explorer" (interactive flows and every file; its tabs are Overview, Ask a question, Sync, Ops and alarms, People and journeys, Files) and "Code path map" (rotatable picture with code excerpts, `docs/system/repo-map.html`).
- **Reason.** Four pages published different reading orders, and 4 names for 3 views made readers unable to tell them apart. 
- **Consequences.** The user journeys index and the deployer journey page are removed, because `docs/index.md` and `DEPLOYER.md` hold their content. Four docs files are renamed to plain names: `domain-model.md`, `sources-and-tokens.md`, `checks-before-access.md` and `quality-roadmap.md`. Earlier entries keep the old names as history.

<a id="d-322"></a>
### D-322 A script builds the code path map from the current code

- **Decision.** `node scripts/repo-map/build.mjs` builds `docs/system/repo-map.html` from `scripts/repo-map/map-data.json` and `scripts/repo-map/template.html`. Each citation in the data is a file path and an anchor, a string that occurs on exactly 1 line of that file. The build finds the line, reads the excerpt from the working tree and works out each part's size and grid position from the cited files and connections. It fails with the citation and the reason when a file is missing or an anchor matches no line or more than 1. The page no longer names a pinned revision. `tests/repo-map.test.ts` checks every anchor and that the committed page equals the build.
- **Reason.** The page was a hand-kept file made once from a temporary copy of an older commit, with fixed line numbers. It fell out of date when code moved. Anchors survive edits that only shift lines, and the test fails when a cited file changes without a rebuild.
- **Consequences.** A change that moves or renames a cited line fails the test until the developer runs the build and commits the page. A new part or connection is an entry in `map-data.json`. This changes how D-319 keeps the page current; its other content stays. The old generator in `.claude/illustrations/` is not used.

<a id="d-323"></a>
### D-323 The code path map is a tab of the repo explorer, built by 1 script

- **Decision.** The code path map is the "Code path map" tab of `docs/system/repo-explorer.html`, reached by `repo-explorer.html#code-path-map`. `node scripts/repo-explorer/build.mjs` builds the whole page from `template.html`, `map.json` and `code-path-map.json`; `scripts/repo-map/`, `docs/system/repo-map.html` and `tests/repo-map.test.ts` are gone. The build keeps the citation check of D-322 and fails with the citation and the reason. `tests/repo-explorer.test.ts` checks the cited anchors next to the file map and the page equals the build. The docs describe 2 pages: the system map and the repo explorer. The site menu has no separate entry for the map.
- **Reason.** Two build scripts and 2 pages with the same purpose made readers choose between 3 views and made 2 things to keep current. One script rebuilds everything after a code change.
- **Consequences.** Every link to the map points to the explorer tab. The tab keeps its dark colours in light and dark mode, and its styles and script are scoped to the tab so they do not clash with the other tabs. Earlier entries keep the old names as history; this entry changes where D-319 and D-321 put the map and how D-322 builds it.

<a id="d-324"></a>
### D-324 One documentation map, greenfield ADRs and 1 rule for architecture tests

- **Decision.** The docs home holds the "Start here" list and the "All documentation" table, which names every page and the question it answers. The README links to both, and no other page publishes its own reading order. An architecture test changes only with an ADR (`AGENTS.md` rule 9); `tests/AGENTS.md` says the same. ADR-0012, ADR-0022, ADR-0024 and ADR-0026 describe the decision as if it was made from the start, without migration, removed-part or deleted-research text. The freshness rule of ADR-0008 is ADR-0027, and the native Knowledge Base rule of ADR-0011 is ADR-0028. ADR-0010 states that the service account of each source has the read rights of an ordinary employee and that nothing else controls the corpus, as D-269 says. The agent skill `skills/ask-dunelm-docs/` is `skills/ask-hiba/`, with the product name HIBA. `docs/writing-style.md` gains an Avoid list and a heading rule. The load figure is about 25 daily users on every page except the Q Business price, which is a price-list fact at 100 users.
- **Reason.** A read-through of all documentation found 4 reading orders, 3 statements of the same limit, and ADR text that described a former design. A decision-log entry cannot change an architecture test, because that would let the architecture change without the review that an ADR gives.
- **Consequences.** Earlier entries keep the old names and numbers as history. The Bedrock ingestion job limit is 1 running job at a time for each Knowledge Base, and FR-ANS-10 records that HIBA returns the whole answer after the Answer policy has checked it. The owner still has to record why answers do not stream.

<a id="d-325"></a>
### D-325 Answers do not stream

- **Decision.** HIBA returns each answer whole, in 1 response, after the Answer policy has checked it. The chat does not stream answers.
- **Reason.** The Answer policy is the only grounding check, and it compares the complete answer with the source passages and the question. A streamed answer would reach the employee before that check runs, and a failed check would then have to replace text the employee had already read with a refusal. An employee sees only answers that passed the check. API Gateway REST APIs can stream responses, so the API is not the reason.
- **Consequences.** FR-ANS-10 stays not built, with this reason. Streaming becomes possible only if the grounding check can run on part of an answer.

<a id="d-326"></a>
### D-326 The scheduled evaluation scores the company question set

- **Decision.** The scheduled evaluation Lambda ships the question set and pass marks that `evalSetFiles` picks: the files in `eval/company/` when that folder holds them, otherwise the sample set. The manual evaluation run already used this rule. A reply with HTTP 200 whose `refused` field is not true or false counts as inconclusive, as it does in the live runner.
- **Reason.** The code audit found that the scheduled run always shipped the sample files, so in the company copy it scored the sample questions instead of the company set. The scorer counted a malformed 200 reply as a failed case, while the live runner called it inconclusive.
- **Consequences.** The company copy's nightly results now measure the company questions. `scripts/try-it.sh` stage 4 passes only when each call moves the question counter.

<a id="d-327"></a>
### D-327 Code removed because nothing needs it

- **Decision.** The query API keeps no API Gateway access log, and the stack no longer sets the account-wide API Gateway logging role, so the stack leaves that account setting as it is. The query Lambda always runs a request under a deadline and always receives a browser policy: `handleQuery` and `Router.run` take a deadline and an abort signal as required values. The handlers of ingestion keep no option that only a test sets; the tests replace the SDK clients and the fetch function instead. The importer holds a document back at 921 bytes only, because 921 bytes always binds before 30 keys. The evaluation runner checks the format of the company question set when it loads it, and stops with the list of problems.
- **Reason.** Nothing read the access log: no alarm, metric filter or runbook step used it, and the account role it needed is a setting for the whole account, which a stack should not own. The Lambda edge sets a deadline and a browser policy on every call, so the paths without them never ran in production. With the shortest typed keys, at most 18 keys fit in 921 bytes, so the key check never decided anything. A test file that checked the set's shape could not run in the repository, because `eval/company/` exists only in the company copy.
- **Consequences.** The API Gateway stage has no access log setting and the template has no API Gateway account resource, role or access log group. The API Gateway metrics stay in CloudWatch and the audit log stays the record of each answered request. A failed run of the evaluation shows the format problems of the company set at the start.

<a id="d-328"></a>
### D-328 Architecture test upkeep

- **Decision.** [ADR-0029](adr/index.md) lets an architecture test's import lines and comments change without an ADR when the rule it asserts and the values it checks stay the same. The same ADR records the fixes the code audit found in the architecture tests.
- **Reason.** 3 architecture tests passed with the thing they name removed, and several carried history comments and imports through re-exports that existed only for them.
- **Consequences.** A change to what an architecture test asserts still needs an ADR. The re-exports in `infra/api-protection.ts` and `infra/config.ts` are gone; the tests import from `contracts/`.

<a id="d-329"></a>
### D-329 One home for each shared value; the embedding model has no code default

- **Decision.** Each value that 2 packages share has 1 home in `contracts/runtime-constants.ts`: the list of sources with the prefix and allowlist file of each, the control table key prefixes of the source record, the ingestion log terms, the audit delivery failure term, the importer time margin and batch size, the transient error name and the guardrail input message. The embedding model is configuration with no code default, so root rule 2 holds for every model: `embeddingModelArn` is a required key of `deployment/production.json`, and dev takes it from `cdk.json`, with `EMBEDDING_MODEL_ARN` as an override for `scripts/deploy-dev.sh`. A test pins the concurrency and timeout limits of the Backstage plugin to the query Lambda. All chat wording lives in `answer-view.ts`, including the error titles, tones and messages. The query role no longer has `bedrock:InvokeModelWithResponseStream`, because answers do not stream (D-325).
- **Reason.** The code audit found copies of the same value on both sides of the infra and Lambda boundary, and a copy can drift without a test failing. A default embedding model in infra code was the only model ID outside configuration. The plugin's limits are numbers derived from the Lambda, and nothing checked them. The wording of the chat was split across 3 files. The streaming grant had no caller.
- **Consequences.** The deployer must set `embeddingModelArn` in `deployment/production.json`; a config without it fails `deployment:review`. Changing the value replaces the Knowledge Base and needs a full re-ingest. The query role in the template loses the streaming action, and the template gains a queue policy that enforces TLS on the ImportSource schedule dead-letter queue. Owner checklist row 5.6 is closed.

<a id="d-330"></a>
### D-330 Each failure is named after the step that failed

- **Decision.** Knowledge Base search and Rerank failures are `retrieval/*`, model call failures are `generation/*`, and the deadline on the whole answer path is `answering/timeout`. `retrieval/invalid-query` is `retrieval/invalid-input`, and an SDK timeout counts as `*/backend-unavailable`. The timeout message reads "The answer took too long and was stopped. Try again." The permanent-failure alarm is `ObservabilityPermanentFailuresAlarm` and matches both permanent kinds. Other names follow what the code does: `ingestion-function.ts` builds the ingestion Lambdas, `isProductionContext` answers whether the context is production, the log-term constants end in `_LOG_TERM`, the Budget watcher's log group is `BudgetWatcherLogs`, and the API and input-output guardrail names have no `-s3-vectors` suffix.
- **Reason.** Every failure on the answer path was named `retrieval`, so a slow or failed model call read as a search problem in the logs and the audit table, and the user read "The search took too long" when the search had finished.
- **Consequences.** The wire contract, the chat plugin and the runbook use the new kinds. The next deploy renames the input-output guardrail in place (same logical id and version) and replaces the Budget watcher's log group (its old logs go) and the permanent-failure alarm. The API keeps its id, so its URL stays the same; the deployer checks the Backstage base URL after the deploy.

<a id="d-331"></a>
### D-331 Unit tests sit next to the code they test

- **Decision.** A unit test sits next to the file it tests, named `<file>.test.ts`, in `src/`, `ingestion/` and `infra/`; the test runner includes `infra/`. `tests/` keeps the architecture tests, tests of whole stacks or several areas, repo and doc checks, script tests and the shared helpers. `ingestion/tests/` keeps the live suites against AWS and the shared test doubles. The layering test reads production files only ([ADR-0029](adr/index.md)).
- **Reason.** A reader finds the test of a file beside it, and a moved or deleted file shows its test in the same folder.
- **Consequences.** `tests/AGENTS.md`, `ingestion/AGENTS.md` and `infra/AGENTS.md` list where each kind of test lives. The importer allowlist tests are `source-import-construct.test.ts`, `cleanup-source-construct.test.ts` and `ingestion-function.test.ts` in `infra/constructs/`.

<a id="d-332"></a>
### D-332 Every test serves a purpose

- **Decision.** A test stays when it checks behaviour a user, an operator or the deployer depends on. Tests of removed features, of fakes, duplicates, and tests that read the deployer's files are gone; deployment tests build their input with `tests/support/deployment-fixture.ts`. New scenario tests cover the alarm log terms and the metric filters that match them (`tests/alarm-log-terms.test.ts`), the evaluation runner Lambda (`infra/lambdas/eval-runner/index.test.ts`), and the live source suite against real GitLab and Confluence (`ingestion/tests/live/sources.live.test.ts`, opt-in). The retry policy and `deleteMany` lose the branches that production cannot reach. The Budget watcher's unit tests (which messages engage the Spend stop, the item it writes, the line it logs when it declines) move from the cost-controls architecture test to `infra/lambdas/budget-watcher/index.test.ts`; the architecture test keeps the stack side: the topic policy, the budgets, the alarms, and the logged term each alarm matches.
- **Reason.** A test that no behaviour needs costs reading time and breaks on unrelated changes. Code that only a test reaches is dead code.
- **Consequences.** `RetryPolicy` requires `sleepBudget` and takes no `sleep`, `jitter` or `clock` option: tests use fake timers and a `Math.random` spy. A `Retry-After` is always slept or handed to Step Functions as `WaitRequired`, and only backoff waits count against the 180 s run budget. `deleteMany` no longer checks its key count: its only caller passes at most 1,000 keys. [ADR-0029](adr/index.md) records the architecture tests that lost checks.

<a id="d-333"></a>
### D-333 Source answers without required fields are unreadable, and tests drive the scope run from its entry point

- **Decision.** The GitLab client reads `default_branch` and `web_url` from the project answer with no fallback. A project with no default branch (an empty repository) or no `web_url` is reported unreadable, like any other failed listing: no files are listed, nothing is removed, the project keeps its state and the stale-project alarm reports it. The Confluence client keeps its fallbacks for `title`, `version` and `_links.base`, because the v2 API schema does not mark them as always returned. The scope run exports only `runScope`, `openScope` and `takeLease`; its tests drive every case through `runScope`. The chat plugin derives `RagIndexStatus` from the `RAG_INDEX_FIELDS` tuple, which the contract test compares with the wire contract.
- **Reason.** A fallback that invents a branch or a link hides a source answer the importer cannot use. Tests that call internal steps pin the implementation; tests through the entry point pin the behaviour.
- **Consequences.** New scenario tests: a deadline that fires during a real SDK call aborts it, returns 504 and writes the audit record; a production deploy review with a filled configuration passes every check up to `cdk diff`.

<a id="d-334"></a>
### D-334 Every resource and grant has a caller: 4 removals from the resource review

- **Decision.** A review of every resource in both stacks removed 4 things that nothing uses. The 2 API Gateway methods no longer get a Lambda permission for the console's test button (`allowTestInvoke: false`). `cdk.json` sets `versionReporting` to `false`, so no stack has the `CDKMetadata` resource. A dev deploy with the source mock creates no real `GitlabToken` or `ConfluenceToken` secret, because the importers read the mock's 2 secrets. The query role loses `bedrock:GetInferenceProfile`: no runtime code calls it, and the deploy-time model Region check runs with the deployer's own credentials. The importer role gets `s3:GetObject`, `s3:PutObject` and `s3:DeleteObject` on its own prefixes and `s3:ListBucket` on the bucket, in place of the broad read and write grant; the cleanup role was already scoped. The owner kept both importers and both token secrets in a stack without the mock, also for a source with nothing configured.
- **Reason.** A permission or resource without a caller is cost or exposure with no use. `s3:ListBucket` keeps no prefix condition: with it S3 answers a read of a missing key with 404, which the importer reads as "not there", and a HEAD request carries no prefix.
- **Consequences.** Synth tests pin each removal: `infra/constructs/query-api-construct.test.ts`, `tests/ingestion-engine-synth.test.ts` and `tests/toolchain-pnpm.test.ts`. The first dev deploy after the change shows whether Converse on an inference profile works without `bedrock:GetInferenceProfile` `[VERIFY]`.

<a id="d-335"></a>
### D-335 The refusal alarm counts refusals in a short window

- **Decision.** The owner wants to know quickly when questions go unanswered. `ObservabilityRefusalsAlarm` emails when 3 or more questions are refused within 15 minutes, however many were answered. Both numbers are settings: `refusalAlarmCount` (1 to 100) and `refusalAlarmMinutes` (1 to 1440). The dashboard keeps its "Refusal rate (%)" chart.
- **Reason.** A rate with a minimum of 5 questions over 1 hour stayed silent on a quiet tool.
- **Consequences.** The alarm sends more emails, including for questions the docs do not cover, which show gaps in the docs. The alarm-names architecture test names the new alarm id by owner decision.

<a id="d-336"></a>
### D-336 Three code audit cleanups: the answer's index status, the import exit write, the scope prefix

- **Decision.** The router outcome has 2 shapes. A run that passes the index read always carries the index status, so the response takes an answer's index status from the outcome with no fallback value. A run that timed out or threw is an error with no index status, as before. An import call that ends without holding the lease (a pause, a wait, an unreadable listing or a moved cursor with nothing to fetch) writes the state file once, with no lease, conditional on the ETag it read. Such a call has no in-flight keys, so the lease write had nothing to recover. `scopePrefix` reads each source's prefix from `SOURCE_PREFIXES`.
- **Reason.** The fallback index status covered a case the router never produces. The lease write followed by the clearing write cost 2 conditional writes where 1 does the same, and the ETag condition still refuses the write when another call wrote first. The corpus prefix of a source has 1 definition.
- **Consequences.** `ingestion/core/scope-run.test.ts` pins the single write, its ETag condition, the expired lease it clears and the refused write of an old call after a takeover; the tests that need the lease use a listing with a document to fetch. ADR-0026 says when a call takes the Owner mark. A failed index status read still answers with `updatedAt: null` and `stale: true`. The invented-source test in `ingestion/core/scope-run.batches.test.ts` adds the source's prefix to `SOURCE_PREFIXES`, as a new source does.

<a id="d-337"></a>
### D-337 No test MCP gateway; merged ADRs; names that say what the code does

- **Decision.** HIBA has no MCP gateway. The dev-only test gateway, its `mcpGateway` context setting, its synth test, the request model it needed on the query API and its docs page are removed. The `ask-hiba` skill calls `POST /query` directly and stays. The ADRs are merged from 20 to 15: ADR-0007 holds the cost limits (from 0005, 0007 and 0018), ADR-0016 the 2 stacks on S3 Vectors (from 0016 and 0017), ADR-0020 the API protection modes (from 0019 and 0020). ADR-0029 is retired; its rule is 1 sentence in `AGENTS.md` rule 9 and `tests/AGENTS.md`. `docs/adr/index.md` groups the ADRs by theme. Code names now say what the code does: `Router` is `AnswerPath`, the state field `lease` is `ownerMark` (the glossary term), the 4 sync construct files are named after what they build (`import-machine`, `index-machine`, `importer-lambda`, `cleanup-lambda`), `Retriever` lives in the module interfaces, `scope-run.ts` is split into `scope-file.ts` and `scope-run.ts`, and smaller files are renamed (`query-handler.ts`, `env.ts`, `importer-config.ts`, `docs-stack.ts`, `score-cli.ts`, `answer-view-model.ts`).
- **Reason.** The owner decided that the test gateway is not a HIBA feature. The docs audit found ADRs that split 1 decision over 2 or 3 files, and names that sounded alike or disagreed with the glossary.
- **Consequences.** Every CDK logical id stays the same except the removed request model and the API deployment id that changes with it. A dev bucket's state files must be reset before the next sync, because the state field is renamed (greenfield: no migration). The presentation deck still uses some old names.

<a id="d-338"></a>
### D-338 The documentation is organised by reader task, with 1 home per fact

- **Decision.** The docs site has 7 menu sections, one for each reader task: Start here, Use HIBA, How it works, Deploy, Develop, Operate and Decide. Every page is in the menu and on the docs home. Every page ends with a Related pages list, except the Start here pages, which end with a link to the next page. `DEPLOYER.md` is a short index to 6 deploy pages. The alarm runbook holds only the alarms, and the procedures are on the operations page. 1 requirements page and 1 evidence page replace the functional and non-functional pages. A fact, diagram or procedure has 1 home, and other pages link to it. `docs/when-you-change-something.md` lists the copies we keep on purpose and the check that catches each kind of drift. The site title spells out "Home of Intelligent Business Answers (HIBA)". Backstage is described as the company's documentation website. Diagrams use blue tints in light and dark mode, with no grey.
- **Reason.** A docs audit, 2 fact rechecks of every page and a redundancy audit found wrong facts, facts repeated on up to 8 pages, and pages that no other page linked to. A newcomer could not tell which page to read first. The repo explorer drew a blank page: its script declared a top-level `open`, which clashes with the browser's own `window.open`.
- **Consequences.** `tests/doc-cited-paths.test.ts` checks that each path a page cites exists. `tests/docs-site-links.test.ts` checks that every page is in the menu and is reachable from another page. `zensical build --strict` remains the only check of links between pages. The presentation deck still uses some old names and is outside this change.

<a id="d-339"></a>
### D-339 Fixed sync machine names, so each machine role trusts only its own machine

- **Decision.** The 2 sync machines have fixed names: `RagIngestionStack-import-source` and `RagIngestionStack-index-source`, the stack name followed by a suffix, like the Knowledge Base log delivery names. Each machine gets its own execution role, whose trust policy accepts `states.amazonaws.com` only with `ArnLike aws:SourceArn` on that 1 machine's ARN and `StringEquals aws:SourceAccount` on this account. `syncMachineIdentity` in `infra/constructs/sync-steps.ts` builds the name, the ARN (with `Stack.formatArn`, so the role does not depend on the machine) and the role. Owner follow-ups in the same change: the repo explorer keeps only the views no other page has (the Files tree and the Code path map) and links to the docs pages for the rest; the duplicate slide image `question-path-2`, byte-identical to `refusal` and used by no page, is removed with its capture entry; ADR-0025 gives the team's familiarity with TypeScript, and the rest of the repo being TypeScript, as the reason for Node.js, without the company name.
- **Reason.** A generated machine name is not known before deploy, so the trust policy could not name the machine. AWS recommends both condition keys in the Step Functions execution role trust policy against the confused deputy problem: https://docs.aws.amazon.com/step-functions/latest/dg/procedure-create-iam-role.html ("Prevent cross-service confused deputy issue"). The explorer's step-by-step flows, rules and journeys repeated the system map, code tour, architecture reference, rules page and journey pages, and copies drift.
- **Consequences.** Greenfield: the rename replaces both machines and their roles on the next deploy, with no migration. We deploy it when no sync runs and no `lock#<source>` record is held, because the ownership check may read only executions of the new machine names. The logical ids stay the same, so the scripts that look a machine up by logical id still work; the operations, hand-over, runbook and dev deploy pages now use the fixed names. `tests/sync-machine-trust-synth.test.ts` pins both names and both trust policies. The next dev deploy must show that both machines start and that the ImportSource Distributed Map children run under the new trust policy `[VERIFY]`.

<a id="d-340"></a>
### D-340 The import run carries the project list once, and the documentation audit is fixed

- **Decision.** The ImportSource Map output drops the project list, because each result already names its project or space, so the state data carries the names once. The size check counts the list once: 960 GitLab paths of 48 characters fit, and about 1,145 is the most at that length. The live score of the evaluation job reports and blocks nothing for now. The documentation follows the audit of every page: the sync design has its own page, the failure modes page is split into an overview, a document path page and a question path page, the probe recipes are a Develop page, the deploy-time failures live on the deploy pages and the cost failures on the cost page. ADR file names match their titles. The "Worked when" lines are gone, with the test that required them. Production stack deletion has a procedure on the operations page. The deployer has procedures to add a project or a space and to change the chat model.
- **Reason.** The Step Functions state data quota is 256 KiB and AWS cannot raise it (https://docs.aws.amazon.com/step-functions/latest/dg/service-quotas.html). With the list carried twice, 960 paths of 48 characters needed about 217,000 bytes, over the 200,000-byte check, so synth refused the company list. The audit found 41 wrong statements, stale links left from the deployer guide split, contradictions between pages and pages too long for their job; an independent check confirmed 37 of the 41 and refuted or downgraded 4.
- **Consequences.** A list above about 1,145 paths of 48 characters still fails synth; reading the list from S3 would remove the limit and was not chosen. The owner decided the evaluation wording, the ADR renames, the removal of "Worked when" and the 2 page splits. `infra/constructs/sync-timing.test.ts` and `infra/constructs/importer-lambda.test.ts` pin the new estimate and the Map output.

<a id="d-341"></a>
### D-341 The repo explorer has its 5 step-by-step views back

- **Decision.** The repo explorer shows 7 views again: Overview, Ask a question, Sync, Ops and alarms, People and journeys, Files and Code path map. Ask a question pairs a mockup of the Backstage chat with a boxes-and-arrows diagram that lights up each layer a question passes, in 8 scenarios: an answer with citations, a follow-up, no supported answer, a guardrail block, the daily limit, the Spend stop, an old index with a warning and too many requests. Sync and Ops and alarms use the same player for the sync and alarm scenarios. The Overview names the prose page that holds the same facts as each view. Every step, label, chat message, file path and symbol in the restored views was checked against the current code, `docs/system/chat-messages.md` and the chat plugin.
- **Reason.** D-339 removed these views as copies of prose pages. The owner uses the step-by-step players to follow a question through the guardrails, Bedrock and the query endpoint, and the prose pages alone are harder to follow. A visual that covers the same facts as a prose page is not a duplicate.
- **Consequences.** The flows are hand-written in `scripts/repo-explorer/template.html`, so a change to a step of the question, sync or alarm path must also update its player there; no test reads them. `tests/repo-explorer.test.ts` still checks that the page equals its build.
