# Current decisions

In order to let you check a choice before you argue it again, we list here every rule in force, grouped by topic, with one row for each. When an ADR records the reasoning, the row links to it. The ADRs hold the decisions that are hard to reverse, and the [ADR index](adr/index.md) groups them by theme.

## Product and scope

| Topic | Rule today | ADR |
|---|---|---|
| Product name | The product is HIBA, short for Home of Intelligent Business Answers. User-visible text uses the name, while code identifiers, file names and AWS resource names keep the old form. | |
| Release | HIBA has 1 release, the MVP, which is open to all employees, and there is no second stage. The Evaluation measures quality and blocks nothing. | |
| Corpus | We index only the employee-readable GitLab projects and Confluence spaces that are configured for import, with no separate approval, and everyone with access to Backstage can read what is indexed. Production needs at least 1 text source. We import no Jira, no attachments, no images and no video, and attachments are future work. | [ADR-0010](adr/0010-the-corpus-holds-only-content-that-every-employee-can-read.md) |
| Closed options | The Managed Knowledge Base and Amazon Q Business are closed. | |
| MCP server | HIBA has no MCP server or test gateway today. A production MCP server for coding tools (our own server only, hosted on AgentCore Gateway) is future work ([Future work](system/requirements.md#future-work)). | |
| Agentic loop | No answer path runs an agentic loop, in which the model plans sub-queries, retrieves several times, judges the evidence and retrieves again. The question reopens only with evidence and a new ADR. | |
| Libraries | A library must remove more code than it adds, and the Owner approves it. No framework is banned by name. | |

## Answering

| Topic | Rule today | ADR |
|---|---|---|
| Answer path | Every question takes the same path, on which the answer is generated, grounded and capped. We search S3 Vectors with hybrid search, the only retriever, and make 1 `Converse` call to generate the answer. With a reranker configured, retrieval fetches 100 candidates and Rerank passes the top 20 to the model, each with its page edit date. Each passage in the prompt sits inside a boundary that is random for each request, so a page cannot close its own passage. There is no semantic mode and no `RetrieveAndGenerate` rollback, and there is no `degraded`, `Tier` or `lane` field. | |
| Models | Model ARNs are CDK context and never appear in code. The embedding model is required in production and has no code default. CDK creates the application inference profile, which carries the `project` cost tag. Haiku 4.5 generates the answer and runs the Non-answer check, and no model comparison is planned. | |
| Follow-up questions | A conversation keeps its last 6 questions and answers, and the setting `conversationWindowTurns` allows 1 to 20. The code treats a conversation as expired 24 h after its latest question and answer. We save each question and answer after the Answer policy, and a refused question is stored with an empty answer. An answered question also keeps a capped number of its cited passages, and a follow-up can cite them and be grounded on them. Only in the `secret-header` mode is a session bound to the user in `x-rag-user`. | |
| Grounding | Each answer has 1 guardrail grounding check, in `AnswerPolicy.finalise`, which gets each distinct passage once with a header of its title and edit date. The grounding guardrail runs on the Standard tier, through the EU guardrail profile, with only the grounding filter. A custom resource creates it, because CloudFormation cannot set the tier, and a production deploy fails unless the published version is Standard. The threshold is 0.7 by default and 0.6 in production, and a dev deploy uses 0.6 only with `--context groundingThreshold=0.6`. The Deployer runs the quick check, and the Owner picks the threshold from the first Evaluation run on the real corpus. | |
| Non-answer check | The Non-answer check stays on, because it is the only check that marks a faithful non-answer as refused. It costs about 0.1 US cent a question, an estimate that we have not compared with the bill, and we review it after the first month of real use. | |
| Guardrail | The guardrail checks only the question, with 5 content filters and the prompt-attack filter: SEXUAL and HATE at HIGH, VIOLENCE, INSULTS and MISCONDUCT at MEDIUM, and PROMPT_ATTACK at HIGH. On the answer it only masks personal data, and the mask leaves out NAME, EMAIL, PHONE and USERNAME. There are no denied topics, and every block, of a question or of an answer, shows 1 block text with its own title. | |
| Exact lookup | Hybrid retrieval supplies the answer evidence and also finds identifiers, and there is no exact lookup and no related links. | [ADR-0024](adr/0024-the-application-keeps-its-data-in-3-dynamodb-tables.md) |
| Citations | The model writes `[n]` markers, and our code checks them. We do not use Converse native citations, because of their token cost. Source chips and `[n]` markers link only to the page URL. | |
| Freshness | A stale or unreadable index still answers and warns. Every answer shows the oldest last complete sync time of the sources, or an unknown age when any source has no readable record. A failed status read records `indexReadError` in the audit log. The chat says "docs", not "index". | [ADR-0027](adr/0027-a-stale-or-unreadable-index-still-answers-and-says-so.md) |
| Errors users see | When the Spend stop is set, the error is `cost/spend-stop` and the chat shows "Paused: spending limit". A busy service returns `request/rate-limited`, and a failed index status read answers with an unknown age. | |

## Cost

| Topic | Rule today | ADR |
|---|---|---|
| Daily cap and Spend stop | There is 1 org-wide daily question cap, with no cost logic per team. It is 40 by default (`DEFAULT_DAILY_CAP`) and 125 in production. Each question makes 1 strongly consistent read of the Spend stop item (`pk=spend-stop`) and 1 conditional update of the counter, both in `SystemStateTable`. | [ADR-0007](adr/0007-3-independent-layers-control-the-cost-of-the-whole-project.md) |
| AWS retries | Every AWS retry budget has 1 home, `aws-client-config.ts` in the query code. Writes and model calls get 1 attempt, token-free reads get 3 attempts, and the audit write and the ops email get 3 attempts. | |
| Budget | A monthly budget filtered on the `project` tag sets the Spend stop automatically. It is 84 USD by default and 263 USD in production. | |
| Cost visibility | The dashboard shows the cost widgets. Bedrock invocation logging is opt-in, and it is off in dev. | |

## Sync and corpus

| Topic | Rule today | ADR |
|---|---|---|
| Ingestion code | GitLab and Confluence share 1 engine, and a source is an adapter with 1 `SOURCE_IMPORTS` entry. The 7 ingestion Lambdas run TypeScript on Node.js 24, and their code is in `ingestion/`, in the folders `core`, `sources`, `aws` and `handlers`. [ADR-0026](adr/0026-ingestion-keeps-the-state-of-each-project-or-space-in-1-file.md) holds the state design and the dev check. | [ADR-0025](adr/0025-ingestion-runs-on-nodejs.md) |
| Sync machines | The ImportSource step function (15 states) runs 1 execution for each source at 03:00 and 12:00 UTC, and the setting `syncSchedulesEnabled` controls the schedules. Each execution locks its source, so that only 1 sync of that source runs at a time. A child run of a Map state (5 states) handles each project or space. Each complete or safe import sends 1 index request to SQS, and a consumer Lambda starts the IndexSource step function (10 states) for that source. The step function names in the console and in the alarms are the same as their CDK ids, so you can find a machine by the name in an alarm. Each machine has a fixed name, `<stack>-import-source` or `<stack>-index-source`, and its execution role trusts Step Functions only for that machine in this account. | [ADR-0022](adr/0022-each-source-import-ends-with-a-queued-index-request.md) |
| Sync timing alarms | The freshness alarm fires after 22 h, and the importer `Duration` alarm fires at 840 s. CDK synth refuses an import rate and concurrency for which 1 step of 25 documents takes over 60 s. | |
| Sync failures | Each source runs as its own execution, so a failure in one stops no other source, and a failed import or index run sends one email to the ops topic, `OpsAlerts`. To see when a failed import waits 960 s before it releases the lock and when it releases at once, read [ImportSource](system/sync-reference.md#importsource) in the sync reference. | |
| Ownership recovery | The next schedule checks once who holds the lock of the source, skips while an execution or an ingestion job of that source is running, and takes the lock over with a conditional write once the holder has ended; to see when it is safe to take the lock from each kind of run, and the accepted risk that an earlier Bedrock job overlaps later import writes, read [The source lock and its recovery](system/sync-reference.md#the-source-lock-and-its-recovery). | |
| Sync state | Each project or space has 1 state file at `ingestion-state/<source>/<scope>.json`. We write it only with an ETag condition, so the write fails if the file changed after we read it, and corpus writes are conditional too. The write order keeps a half-written pair of document and metadata file safe, and the next run recovers by fetching the document again. The Owner mark, the field that names the call that can write that project or space now, lives inside the state file, and each importer can read and write only its own folder. | [ADR-0026](adr/0026-ingestion-keeps-the-state-of-each-project-or-space-in-1-file.md) |
| Ingestion failures | A document that fails to read in 3 ImportSource executions in a row is held back and retried once on every scheduled import. The import counts as complete and the project or space as partial. The stored old version is marked deprecated, so it is not cited. The failure record clears when the source shows the stored version again. | |
| Removed pages and scopes | Each Confluence sync compares the full listing of current pages with the stored state, and a missing page gets a removal marker. We use no activity feed and no webhooks. A removed project or space is deleted by S3 prefix under an Owner mark. When someone else holds that mark, the run fails with `CleanupDeferred` and sends no index request. | |
| Document size | We do not cap the size of a document body. The Bedrock per-file quota is 50, and we have not confirmed its unit. | |
| GitLab | We import only Markdown (`.md`) files. The list of allowed projects ships as a file bundled with the importer, not as a Lambda setting. When a compare of 2 commits comes back truncated, the importer walks the file tree, and a project with an empty repository is reported unreadable. | |
| Confluence | We store pages as rendered HTML. Bedrock keeps tables but loses the indentation of code, and we accept that loss. The complete label listing supplies the deprecated flag, and labels embedded in the page do not decide whether a page is citable. | |
| Source clients | The source clients offer paged reads, and each handler creates its clients directly. The tests own the lists of fields and the bound on the execution history of the IndexSource step function. GitLab metadata requires the commit timestamp. Cleanup deletes, then lists the first page again. | |
| Metadata | Bedrock caps a vector at 1 KB and 35 keys of custom metadata. The importer holds a document back at 921 bytes, which always binds before the key limit. Identifiers are a filterable `STRING_LIST`. | |
| Index and chunking | We use semantic chunking with 512 tokens. The chunking, the index settings and the non-filterable keys cannot change in place: a change replaces the data source or the index. | |
| Knowledge Base | Every Knowledge Base is a native CloudFormation resource. | [ADR-0028](adr/0028-every-knowledge-base-is-a-native-cloudformation-resource.md) |

## Infrastructure and access

| Topic | Rule today | ADR |
|---|---|---|
| Region | All stacks deploy to eu-west-1, and model calls use `eu.` inference profiles. The query role can call foundation models in 6 EU Regions, and the deploy check refuses any other model destination. | |
| API access | The API runs in one of 2 protection modes. In the default mode, `none`, there is no authentication and no IP allowlist: anyone with the API URL can read the indexed corpus through the answers, and whoever holds a session id can continue that conversation. This is an accepted risk because the corpus holds only content every employee can read. The second mode, `secret-header`, accepts only requests that carry a shared secret header. | [ADR-0020](adr/0020-the-api-is-public-unless-a-shared-secret-header-protects-it.md), [ADR-0010](adr/0010-the-corpus-holds-only-content-that-every-employee-can-read.md) |
| API endpoint | The query API is always a regional REST API with the enhanced TLS 1.2 or 1.3 policy, and no context setting changes that. No check before a deploy reads a live API. The API has no `GET` method, and only browser origins on the allowlist pass. | |
| Backstage limits | The Backstage backend sets the limits for each user, and the API stage throttle allows 3 requests a second with a burst of 10. A test pins the concurrency and timeout limits of the plugin to the query Lambda. Plugin versions are pinned to Backstage 1.51.0. | |
| Query settings | One settings module, `contracts/query-settings.ts`, holds every query setting with its environment variable name, context key, parser and default, and CDK synth and the Lambda cold start run the same checks. Each value that the infrastructure and the code share has 1 home, in `contracts/runtime-constants.ts`. | |
| Resources and permissions | Each resource and each grant has a caller, and the importers get only the S3 actions they call. The API methods have no Lambda permission for the console test button, the query role has no `bedrock:GetInferenceProfile`, and there is no `CDKMetadata`. Both importers and both token secrets exist without a configured source, and a dev deploy with the source mock creates no real token secret. | |
| Security services | HIBA asks for no CloudTrail trail, GuardDuty, Security Hub or IAM Access Analyzer. They protect a whole AWS account, so whoever runs the account decides on them. | |

## Frontend

| Topic | Rule today | ADR |
|---|---|---|
| Chat UI | There are 2 Backstage plugins in 1 workspace, and the chat code lives in the frontend plugin. There is one chat UI, the chat widget, with no local chat page and no proxy route, and the chat draws no images from an answer. The client reads only the fields it draws, and `contextUsagePercent` stays in the response. All chat wording lives in `answer-view-model.ts`, and the React peer dependency is `^18`. | |

## Operations and data

| Topic | Rule today | ADR |
|---|---|---|
| Alarms | Each alarm notifies on the first event. An architecture test pins the alarm names, and each alarm has a row in the runbook. The policy of the ops topic lets CloudWatch alarms publish to it. By default, the refusals alarm counts 3 refusals in 15 minutes. | |
| Audit | The names in the audit trace tell an input block, an answer-side block and "nothing to cite" apart. On every path, the Answer policy keeps the trace steps of the draft answer, the answer before the policy checks it, ahead of its own. Context usage counts the cited passages of this question: the cited entries of `retrievedSources` over all entries, times 100, rounded, and a refusal reports 0. | |
| Personal data | Automatic expiry deletes audit records and operational logs after 1 month, feedback after 30 days and conversation questions and answers after 24 h. Only the Owner's AWS role reads the audit logs. | |
| Feedback | A thumbs-down sends 1 email to the ops topic through an EventBridge Pipe, with no daily cap. A rejected `/feedback` request carries a `kind`. | |
| Withdrawal procedure | We withdraw a page by deleting it at its source, and we remove a project or space only when another of that source remains. Removing the last project or space of a source is unsupported. For an [urgent removal](operations.md#urgent-removal), we also delete its S3 objects and metadata files, start a sync by hand, confirm that the ingestion job ended `COMPLETE` and ask about the withdrawn text. In an emergency, the Spend stop stops every answer. We keep the headings of `operations.md`, so links to them still work. | |

## Evaluation

| Topic | Rule today | ADR |
|---|---|---|
| Evaluation | The Evaluation runs only through `/query`, with the AgentCore Evaluations built-in judges, and it grades refusals by the `refused` flag. The general-use check is deleted. The Evaluation set and the Pass marks measure quality and block nothing. When a response body cannot be read or scored, the live Evaluation is inconclusive: it exits with 2 and gives no overall rate. A saved query lists unanswered questions. | |
| Evaluation set | The Deployer drafts the company set from the company corpus on the company laptop, with a script that drafts cases from Markdown and HTML pages, and the Owner approves each case. The set and its pass marks are saved in the company copy of the repository at `eval/company/evaluation_set.json` and `pass_marks.json`. The runner and the scorer use them when they exist, and the runner checks their format when it loads them. The sample set stays in this repository. | |

## Code, docs and process

| Topic | Rule today | ADR |
|---|---|---|
| Repo layout | Each deployable unit or shared input has 1 top-level folder, and no folder moves. Each rule and each test double has 1 home. A name that 2 sides share lives in `contracts/`, or a test compares the copies. | |
| Toolchain and CI | We use pnpm, pinned, and CI installs it with Corepack and a pinned hash. Production deploys only from GitLab CI. CI has 5 validate jobs, and `dependency-audit` fails on a high or critical advisory in production dependencies, except 1 accepted react-router advisory. Every dependency is its newest release that is at least 7 days old. | |
| Tests | Shared helpers live in `tests/support/`, and unit tests sit next to their code. Each fact has 1 test home. Every test checks behaviour someone depends on, through the entry point, and no test guards a removed feature. Doc tests check that the live docs match the code, hold no unsafe command and use no retired word. No test reads the Deployer's settings file. | |
| Mechanism docs | Each mechanism is explained in full in one place, and other pages give one sentence and a link: the cost limits in the cost page section "Daily question cap, Spend stop and monthly budget", the sync on Importing and indexing and the Sync reference, the question path on Answering and the Question path reference, and the procedures on Operations. | |
| Terms | The agent file `GLOSSARY.md` lists each term with the words to avoid. The [glossary](glossary.md) defines each term, how it is built and how we use it, and holds no implementation facts. The domain model holds the implementation of each term. Plain words replace code and operations jargon. We say "metadata file". | |
| Docs | The docs site has 7 menu sections, one for each reader task, and the docs home holds the "Start here" summary, the reading paths by role and the list of every page by menu section. The README links to the docs home, the menu follows the same order, and no other page publishes its own order. Architecture has the system map, the code tour and the How it works pages, which follow a request in order (Architecture, Importing and indexing, Answering, Chat widget and Code), and the repo explorer, which 1 script builds. Each deploy topic has 1 page. Each of 5 repeated facts has 1 home, and other pages link to it. A page ends with its last section, with no Related pages list and no Next link, as the [writing style](writing-style.md#pages-and-links) says. We keep no research notes and no archive, because git holds the history, and no diagram has a grey background. | |
| Visual guides | The repo explorer has 7 views. Its Ask a question, Sync, and Ops and alarms players step through 1 scenario at a time, box by box. The Code path map tab of the repo explorer is an isometric picture, which works offline, of the question, sync, operations and feedback paths. The build script of the explorer builds it from the current code and cites each step by a file and an anchor string, a string that matches exactly 1 line of that file, and a test keeps the page equal to the build. The overview illustrations explain document updates, retrieval and grounding. | |
| ADR writing | We write each ADR from `adr/template.md`: a 1-sentence Decision field on top, then Context, Decision and Consequences. We write in the present tense and the active voice, with no idioms or hedges and few cross-references, and the [writing style](writing-style.md#adrs) gives the rules for titles, file names and the Where it lives table. | |
