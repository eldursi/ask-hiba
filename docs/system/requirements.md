# Requirements

On this page we list what HIBA must do and how well it must do it, in plain words and with no code. For each requirement the page gives how we meet it and where it is checked, which is the test that checks it or "not checked yet". Each row describes what the system does. You will find what is outstanding on [Status and risks](status-and-risks.md), where each requirement keeps its id: the requirements we do not meet yet, and the requirements, such as CHAT-9 and SEC-2, that have not yet run in the company account or Backstage host.

The [Architecture page](architecture.md) explains the design, and you will find the values of the limits and settings in the [configuration reference](../deploy/configuration-reference.md) and in the limits section of the [Sync reference](sync-reference.md#limits-and-trade-offs).

A requirement id is a theme and a number, such as ANS-3. The ids stay stable, and a new requirement takes the next free number in its theme. A requirement marked "Off by default" is built and tested, but it runs only after a deploy setting turns it on. The last column names the kind of test that checks the requirement, such as a test of the question handler or an architecture test of the guardrail.

## Answering

For each question, HIBA finds passages, writes an answer and decides whether to refuse. A refusal is a reply that gives no answer instead of a guess. Most refusals use the fixed text "I couldn't find an answer to this in the docs." A blocked question gets its own text, and when the second check, which tests whether a grounded reply actually answers the question, judges a reply to be a non-answer, the reply keeps the model's wording.

| Id | Requirement and target | How we meet it | Checked by |
|---|---|---|---|
| ANS-1 | Every answer must pass 1 final check, and no path may return an answer that skipped it. | Every answer passes one answer policy, the only grounding check ([Answering](answering.md)). | Test of the question handler |
| ANS-2 | When we cannot ground an answer, the system must return a refusal, not a guess or an error page. A refusal is a normal reply with its own text. | An empty answer, no passages or no resolvable citation refuses before any guardrail call. A blocked question and a non-answer also return a normal reply with `refused` set, and the chat shows the blocked text under "Outside what I can answer". [Answering](answering.md) walks through each refusal. | Test of the question handler |
| ANS-3 | The Grounding check must block an answer whose grounding score is below a set threshold, and it must check the answer against the sources and the question together. Neither the code default of the threshold nor the production value is calibrated, so a borderline question can be refused on one run and answered on another. | The Grounding check has 1 grounding filter that blocks, and it sends the source, the question and the answer together. Production sets its own threshold. | Architecture test of the guardrail |
| ANS-4 | When a grounded reply does not answer the question, a second check must turn it into a refusal. When that check is unavailable, the grounded answer goes out unchecked. | A second check after grounding refuses only an explicit non-answer ([Answering](answering.md)). | Test of the non-answer check |
| ANS-5 | Every citation must point to a passage we retrieved, each source must get 1 number, and the system must refuse when no citation resolves. | [Answering](answering.md) explains how we number and resolve citations. | Test of the answer policy |
| ANS-6 | A follow-up question must be answered with the earlier questions and answers of the conversation as context. We use a window of the latest questions and answers, and a conversation expires a set time after its last saved question and answer. | A follow-up carries a session id, and we rewrite it into a standalone question for retrieval ([Answering](answering.md)). A stale id starts a new conversation. | Test of the answer path |
| ANS-7 | When the index is old, never synced or unreadable, the system must still answer and say so. The answer warns when the index is older than a set age. When the index age cannot be read, the answer reports it as unknown. | Every answer and refusal carries the index age and flags for stale and partial. A failed read of the sync status gives an unknown age and an entry in the audit record. | Test of the index age check |
| ANS-8 | The system must refuse a question that looks like a prompt attack, and must mask 6 types of personal data in an answer. Names, email addresses, phone numbers and usernames are not masked. | A guardrail on the model call blocks prompt attacks and masks address, password, AWS access key, AWS secret key, card number and UK National Insurance number. | Architecture test of the guardrail |
| ANS-9 | Retrieval must combine keyword search and vector search. | One query sends a vector part and a keyword part, and we fuse the two rankings ([Answering](answering.md)). | Test of hybrid retrieval |
| ANS-10 | The Owner must be able to set how many passages retrieval returns, without a code change. [Stage 6: Reranking](question-path-reference.md#stage-6-reranking) gives the default. A wider setting of 20 to 40 is an idea on the [quality roadmap](../quality-roadmap.md). | A deploy setting sets the number, with a default for a cold start. | Architecture test of stack ownership |
| ANS-11 | Retrieval must leave out documents marked deprecated, unless a setting turns that filter off. | The query filter drops documents whose deprecated attribute is true ([Answering](answering.md)). | Test of hybrid retrieval |
| ANS-12 | The system must rerank the retrieved passages before it writes the answer. Off by default, and a deploy setting turns it on. Reranking runs in eu-central-1, because eu-west-1 has no reranking model. No measurement shows a gain. | Bedrock Rerank runs only when a reranking model is configured. | not checked yet |

## Chat and API

Employees ask in the chat in Backstage, which calls the question API. The requirements below cover what the API returns and what the chat shows. The chat runs only inside Backstage, through a backend plugin that checks sign-in. The Spend stop is the switch that blocks every question once the monthly budget is spent.

| Id | Requirement and target | How we meet it | Checked by |
|---|---|---|---|
| CHAT-1 | Every response must carry its time taken and a trace id, and every answer must also carry the index state and the share of retrieved passages it cited. A request rejected at the API entry carries only an error and its kind. | The handler adds the time and the trace id to every routed response. The share is the cited passages divided by the retrieved passages, and it is 0 on a refusal or when the question retrieved or cited nothing. | Test of the question handler |
| CHAT-2 | The API must check each request and reject one that is not valid. A question has a length limit, and the Grounding check reads the first 1,000 characters. A feedback comment has at most 2,000 characters and a trace id at most 256. | The API entry accepts a JSON object with a non-empty question text within the limit, and rejects anything else with a 400. | Test of the query Lambda handler |
| CHAT-3 | Each error must map to a fixed HTTP status, and no error may be thrown between modules. Over the cost limit gives 429, a backend failure 502, a timeout 504 and an invalid request 400. | Fallible interfaces return a result, and one table maps each error type to a status. | Test of the question handler |
| CHAT-4 | The chat client must never throw, and must return a result that the caller checks. | The plugin's client for questions and feedback returns a result that is either a reply or an error. | Test of the chat plugin client |
| CHAT-5 | The chat must run as a Backstage plugin. | One plugin package holds the chat. | Test of the chat plugin entry point |
| CHAT-6 | Each citation must show its number and its title, linked to the source. The citation shows no snippet. It shows the date when the source has one, as CHAT-10 on [Status and risks](status-and-risks.md#outstanding-requirements) describes. | Each source is a chip under the answer, and a number marker in the answer text links to that source. | Test of the chat component |
| CHAT-7 | A user must be able to rate an answer and report a problem with it: thumbs up or down, an optional category and a comment. | A feedback control sits with each answer, and a thumbs down offers 4 categories. | Test of the chat component |
| CHAT-8 | The chat must show the Spend stop under its own title, apart from the daily limit. | The plugin titles the Spend stop error "Paused: spending limit" and the daily cap error "Daily limit reached" ([Chat widget](chat-widget.md)). | Test of the chat plugin contract with the API |
| CHAT-9 | The Backstage backend must check sign-in before a question reaches the API, and must limit the load. The limits are questions at a time and a minute per user, and questions at a time in total. | The backend plugin checks sign-in and applies the limits, retries a gateway 500 once, then returns 503, and has its own deadline. | Test of the Backstage backend plugin router |
| CHAT-10 | Each citation must show how fresh its source is. | Partial: shows `"updated <date>"` when dated, and no rule covers a source without a date; gap on [Status and risks](status-and-risks.md#outstanding-requirements). | not checked yet |

## Sync

In order to answer from the GitLab and Confluence pages, we copy them into storage with a sync. A sync must write only what changed, and it must never treat a page it cannot read as deleted.

| Id | Requirement and target | How we meet it | Checked by |
|---|---|---|---|
| SYNC-1 | The system must import Markdown only from the GitLab projects on an explicit list. An empty list is an error. | Deployment writes the project list into the importer package, and the importer reads only those projects. | Test of the GitLab project list |
| SYNC-2 | The system must import the selected Confluence spaces with the same rules as GitLab. Off by default, and a deploy setting turns it on. Nothing imports until spaces are configured. | One Confluence adapter applies the same rules to the configured spaces and stores each page as rendered HTML. | Test of the Confluence adapter |
| SYNC-3 | The system must write a document only when its content changed, so an unchanged document is never embedded again. | We compare a content hash per document and per metadata file, and write only the one that changed. A cosmetic change does not rewrite the body. [Importing and indexing](importing-and-indexing.md) describes the comparison. | Test of the sync |
| SYNC-4 | The system must remove a document from storage when it leaves the source. | When a document is absent from a complete listing, we delete its object and its metadata file. A document that failed to fetch in that run is kept. | Test of the sync |
| SYNC-5 | The system must never treat a document it cannot read as deleted. An unreadable project or space keeps its documents. The import fails, with 1 email, only when every one is unreadable. | A project or space that cannot be listed keeps its documents, and the import ends marked partial. | Test of source isolation |
| SYNC-6 | The system must stop citing withdrawn content: a page labelled deprecated, a confirmed deletion, and an old version whose newer version could not be read. | We mark such a document deprecated, and retrieval drops it. | Test of the sync plan |
| SYNC-7 | The system must hold back a document it cannot use, raise an alarm and sync the rest. A body has no size cap. | We hold back a document that is not UTF-8, has a malformed or oversize metadata file, or fails to read in 3 runs, and an event raises the alarm. | Architecture test of the sync alarms |
| SYNC-8 | The system must write a metadata file for each document, in the shape Bedrock requires. | The importer writes a metadata file next to each document with its title, modified time, deprecated flag and source. | Test of the metadata file |
| SYNC-9 | Each document's metadata must fit the store's limits. We hold a document back before its metadata reaches the store's size limit. | A Bedrock Knowledge Base on S3 Vectors caps custom metadata per vector in size and in keys, and the importer holds a document back at a safe size. | Test of the metadata size limit |
| SYNC-10 | The system must split a source that is too large for one call into projects or spaces, and resume each one after a call stops. Progress is saved after every batch. An import has a time limit. | One execution of the import state machine handles each project or space, and the importer saves its state file after every batch of documents. | Test of the sync worker |
| SYNC-11 | A stopped call must leave no half-written document that a later run misses. | Writes and deletes are idempotent. The state file records a batch as in flight before the first write, and the next call fetches those documents again ([Importing and indexing](importing-and-indexing.md)). | Test of sync batches and recovery |
| SYNC-12 | The system must sync every configured source twice a day. The schedules stay off until the Owner turns them on. | One schedule per source starts the import, and each usable import sends 1 index request ([Importing and indexing](importing-and-indexing.md)). | Architecture test of the sync schedule |
| SYNC-13 | Only 1 run may write a source at a time, and a failed source must not stop the other. | Each source has 1 lock, and a running owner always causes a skip ([Importing and indexing](importing-and-indexing.md)). | Test of the source lock |
| SYNC-14 | A last complete sync, the time of the last run that read its source completely, must come only from such a run. A run with held-back documents still counts, marked partial. | The index request says whether the import was complete, and an incomplete import releases the lock and keeps the old time. | Architecture test of the source record |
| SYNC-15 | A freshness target must set the longest time between an edit and its retrieval. | Not set (tracked under [Status and risks](status-and-risks.md#outstanding-requirements)). | not checked yet |
| SYNC-16 | Failed run starts must be kept for inspection and retry, in a dead-letter queue. | The schedule and the index request queue each have a dead-letter queue with an alarm. | Architecture test of the sync alarms |
| SYNC-17 | Every sync call must stop before its time limit. An importer call stops 2 minutes before its 15-minute limit. | Each importer call stops a fixed margin before its timeout, and the cleanup function does the same. | Test of the importer Lambda |

## Indexing

Bedrock parses, chunks and embeds the stored pages, and an S3 Vectors index holds the result. The requirements below set how that happens.

| Id | Requirement and target | How we meet it | Checked by |
|---|---|---|---|
| INDEX-1 | Bedrock must parse, chunk and embed the documents with fixed settings: semantic chunking and Titan Text Embeddings V2. A change to them replaces the data source or the index. | The Knowledge Base uses fixed chunking settings and the configured embedding model. | Architecture test of stack ownership |
| INDEX-2 | Vectors must live in an S3 Vectors index, with 1 data source per source folder. | One Knowledge Base on an S3 Vectors index has 1 data source for each indexed folder. | Architecture test of stack ownership |
| INDEX-3 | The sync state files must stay outside the indexed folders. | The list of indexed folders leaves out the state folder. | not checked yet |
| INDEX-4 | The system must start 1 Ingestion job for each index request, so a failed job heals on the next run. Bedrock runs 1 Ingestion job at a time. | The index state machine starts the job for each request, and the importers start none. | Test of the index state machine |
| INDEX-5 | Starting an Ingestion job must be safe to repeat and must survive throttling. A busy or throttled start retries 3 times, 5 minutes apart. | Each run uses a fixed token derived from the execution name, so a repeated start does not create a second job. | Test of the index state machine |

## Cost

In order to keep spend inside a limit that the Owner sets, we cap the daily questions and set budgets, and when the monthly budget is spent, the Budget watcher Lambda sets the Spend stop, the switch that blocks every question. To see how these limits work together, read [Cost](cost.md#daily-question-cap-spend-stop-and-monthly-budget).

| Id | Requirement and target | How we meet it | Checked by |
|---|---|---|---|
| COST-1 | The system must enforce 1 daily question cap for the whole organisation, with no per-team logic. The cap is a deployment setting. The count resets at 00:00 UTC. | The cost guard makes 1 atomic counter update per UTC day, and past the cap every question gets a 429 ([Cost](cost.md)). | Test of the cost guard |
| COST-2 | The system must check the cap before retrieval, and must count each question once, including a retry. A question takes 1 unit, however many model calls it makes. | The answer path reads the index age first, then runs the cost guard before conversation lookup, retrieval or any model call. Each attempt takes 1 unit, and a retry of the same question takes another. | Test of the answer path |
| COST-3 | The system must block every paid question as soon as the Spend stop is set. It does not stop sync spend. | The cost guard returns a 429 when the Spend stop is set. Import, embedding and indexing keep running ([Cost](cost.md)). | Test of the cost guard |
| COST-4 | The system must set the Spend stop automatically when the monthly budget is spent. The monthly budget is a deployment setting. | A monthly budget notifies the Budget watcher at 100 percent of actual spend, and the watcher sets the Spend stop ([Cost](cost.md)). | Test of the Budget watcher |
| COST-5 | Cost alerts must reach the Owner before the monthly stop. AWS updates budget data up to 3 times a day. | A daily budget and a cost anomaly subscription send alerts to the shared alert topic ([Cost](cost.md)). | Architecture test of the cost controls |
| COST-6 | The cost estimates must be checked against the first real bill before the budget is approved. | Outstanding (tracked under [Status and risks](status-and-risks.md#outstanding-requirements)). | not checked yet |
| COST-7 | The cost per ingested document or per GB indexed must be known. | Not known yet (tracked under [Status and risks](status-and-risks.md#outstanding-requirements)). | not checked yet |
| COST-8 | The Owner must be able to stop all spend within minutes. | Partial (Spend stop blocks questions only; tracked under [Status and risks](status-and-risks.md#outstanding-requirements)). | not checked yet |

## Evaluation and feedback

In order to measure answer quality, we use an evaluation set and pass marks. An evaluation set is a list of questions, each with the source that should answer it, and a pass mark is the lowest score a category of questions may reach.

| Id | Requirement and target | How we meet it | Checked by |
|---|---|---|---|
| EVAL-1 | We must keep an evaluation set of real company questions in 4 categories, each with its expected source. | Starter set only (28 cases); company set outstanding on [Status and risks](status-and-risks.md#outstanding-requirements). | not checked yet |
| EVAL-2 | The scorer must check that the expected source is among the cited sources. | The scorer reaches the system through the question API only and looks for a citation hit. | Test of the evaluation scorer |
| EVAL-3 | The scorer must check refusals, and must count a refusal case that did not run as failed. | An observation with no refusal value fails. | Test of the evaluation scorer |
| EVAL-4 | The scorer must compare each category with its pass mark, and fail the run when one falls below it. | The scorer compares each category's accuracy with its pass mark, and the command exits non-zero when one falls below. | Test of the scoring command |
| EVAL-5 | The pass marks must be calibrated on the company evaluation set. | Placeholders only (tracked under [Status and risks](status-and-risks.md#outstanding-requirements)). | not checked yet |
| EVAL-6 | We must be able to run the evaluation set end to end against a deployed system. A reply that cannot be read makes the run inconclusive. | A live runner posts each case's question to the deployed API. A non-refusal case passes only when it is not refused and cites the expected source. | Test of the live evaluation runner |
| EVAL-7 | The evaluation set must be able to run on a schedule against the deployed system. Off by default, and a deploy setting turns it on. Dev only. Each case takes 1 unit of the daily cap. A run has 15 minutes, which fits about 25 cases at the 35-second limit per question; the starter set holds 28. The run sends no shared secret, so the protected mode refuses it. | A schedule rule starts a runner function that runs the bundled set through the live runner and logs the result. | Test of the scheduled evaluation runner |
| EVAL-8 | We must score answer quality: faithfulness, relevance, context precision and context recall. | Partial (opt-in Eval judges uncalibrated, no context precision or recall; tracked under [Status and risks](status-and-risks.md#outstanding-requirements)). | not checked yet |
| EVAL-9 | CI must run the evaluation scorer on every change. It scores live results only when a live run's results are supplied. The Evaluation reports and blocks nothing. | A CI job checks that the scorer fails on a fixture below the pass mark, and scores a live run's observations when they are supplied. | not checked yet |
| EVAL-10 | The system must record feedback on each answer without slowing or changing the answer. No source IP is stored. Feedback expires. | A feedback endpoint writes one row per answer with an expiry of 30 days. | Test of the feedback handler |
| EVAL-11 | A quick check must test the contract of a deployed system, with 4 cases and 7 checks. | The quick check tests a grounded question, an out-of-corpus question, empty text and a feedback post. | Test of the quick check |
| EVAL-12 | A live run must meet an overall pass rate. | No overall floor exists (tracked under [Status and risks](status-and-risks.md#outstanding-requirements)). | not checked yet |
| EVAL-13 | An out-of-corpus question must be refused on every repeated run. The refusal comes from the check in ANS-4. | The second answer check refuses the question. | not checked yet |
| EVAL-14 | We must measure how precisely and how completely the system refuses out-of-corpus questions. | Not measured (tracked under [Status and risks](status-and-risks.md#outstanding-requirements)). | not checked yet |

## Speed and scale

In order to serve about 25 daily users at the lowest running cost, we run the system as an internal tool.

| Id | Requirement and target | How we meet it | Checked by |
|---|---|---|---|
| SPEED-1 | A question must finish within the serving time limit, and past it the caller must get our own timeout error. Our handler ends the request 4 seconds before the Lambda timeout, so it can still return its own error and write the audit record. | The API entry cancels the request before the Lambda times out. If the hard timeout fires first, the caller gets a gateway 504. | Test of the question handler |
| SPEED-2 | Slow answers must raise an alarm before users see timeouts: when the slowest 5 percent of answers take 20 seconds or more over 5 minutes. | The alarm threshold is 80 percent of the query timeout, so it follows a timeout change. | Architecture test of observability |
| SPEED-3 | Questions must meet a stated end-to-end time budget. | Response times are measured, no budget set (tracked under [Status and risks](status-and-risks.md#outstanding-requirements)). | not checked yet |
| SPEED-4 | A new retrieval step must not multiply time and cost unnoticed. | No target set (tracked under [Status and risks](status-and-risks.md#outstanding-requirements)). | not checked yet |
| SPEED-5 | The API must throttle runaway traffic before it reaches a paid step. The limit is the API Gateway stage throttle. | The stage allows a fixed rate and burst below the reserved Lambda slots. A sudden parallel burst still reaches the Lambda and throttles there. | Architecture test of the question API |
| SPEED-6 | The question Lambda must run a bounded number of copies at a time: 20 at a time. | The query Lambda has a reserved concurrency of 20. | Architecture test of the question API |
| SPEED-7 | The index must suit low traffic at the lowest running cost. | S3 Vectors fits an internal tool of about 25 daily users. | not checked yet |
| SPEED-8 | The system must handle a stated corpus size and throughput. | No target set; corpus sizing lives in [Sync reference](sync-reference.md#limits-on-the-sync-path-at-company-size) and [Status and risks](status-and-risks.md#outstanding-requirements). | not checked yet |

## Reliability

When a part fails, the system behaves as the requirements below describe. We set no uptime figure. To see what else we left out and why, read Left out by decision below.

| Id | Requirement and target | How we meet it | Checked by |
|---|---|---|---|
| REL-1 | A missing part of an answer must be visible, never silent. | A stale or partial index shows in the answer. A vector-only search and a failed conversation save show in the audit record. Every other failure is a typed error with a status. | Test of the answer path |
| REL-2 | A step may fail without stopping the answer only when the answer does not depend on it. Every other failure must be reported. The second answer check, the index age read and the conversation steps may fail. | A retrieval, cost, grounding or audit failure is a typed error: 504 on timeout, 429 on the daily cap or Spend stop, and 502 otherwise. | Test of the answer path |
| REL-3 | Bad configuration must fail when the Lambda starts, not later as an error to a user. No model id is made up. | Missing environment variables and non-positive integers throw when the Lambda starts. | Test of the wiring of the question path |
| REL-4 | Answers must survive a model outage in 1 Region. | The model call uses an EU cross-Region inference profile. | Test of the model Region check |

## Operations

The Owner needs the following to run the system.

| Id | Requirement and target | How we meet it | Checked by |
|---|---|---|---|
| OPS-1 | The system must audit every question request, including the ones it rejects. An answered request is refused when its audit write fails. A rejected request is logged as far as possible. | Each record holds the time, source IP, question text, outcome and status. A request rejected at the API entry writes a best-effort record. | Test of the question handler |
| OPS-2 | Every response must lead to its server logs. | The trace id is the API Gateway request id when present, otherwise a new id, and it matches the audit record. | Test of the question handler |
| OPS-3 | Serving failures must raise alarms: 5 server errors or 5 Lambda errors in 5 minutes, any throttle, and any Budget watcher error. | Alarms on the API, the query Lambda, the answer duration and the Budget watcher. | Architecture test of observability |
| OPS-4 | Sync failures must raise alarms. | Each importer has error and duration alarms, each sync state machine alarms on timed-out and aborted runs, and the dead-letter queues and the Knowledge Base failure count each have an alarm. | Architecture test of the sync alarms |
| OPS-5 | Every alarm and its recovery must go to 1 shared alert topic. | Both stacks use 1 alert topic with an alarm action and an OK action. | Architecture test of observability |
| OPS-6 | A person must receive the alerts. | Placeholder address in production template (tracked under [Status and risks](status-and-risks.md#outstanding-requirements)). | not checked yet |
| OPS-7 | Every log group must keep its logs for a bounded time. | A test checks every explicit log group across the stacks. | Architecture test of observability |
| OPS-8 | Each refusal must be logged with the steps that led to it. | The handler writes the recorded steps on refusals and answers. | Test of the answer policy |
| OPS-9 | An operations dashboard must show the question metrics. | A CloudWatch dashboard shows the query metrics. | Architecture test of observability |
| OPS-10 | Documented procedures must let a person start a sync by hand and roll back a deploy. | The operations page has the procedures "Start a sync by hand" and "Roll back". | not checked yet |
| OPS-11 | A runbook must give each alarm its meaning and what to check or do first, and a list must say what can fail and what catches it. | The runbook has 1 row per alarm id. | Architecture test of the alarm names |
| OPS-12 | A change to an index setting that cannot change in place must follow a documented maintenance window. | The procedure empties the index, destroys it and deploys it again. | not checked yet |
| OPS-13 | A new machine, a target account and a deployment must each have a check. | A toolchain script, a read-only account check and a quick check cover them in that order. | Test of the toolchain check script |
| OPS-14 | A collection of 8 requests must let a person call the deployed API by hand. | The Bruno collection holds the 8 requests. | Test of the Bruno collection |
| OPS-15 | Production must deploy only through CI, after a reviewed diff and a manual approval. Laptops deploy dev only. | The pipeline has 2 manual jobs, a review job that shows the diff and a deploy job. | Test of the production deploy guard |
| OPS-16 | Production stacks must resist accidental deletion. | A production deploy sets the retain removal policy and termination protection. | not checked yet |
| OPS-17 | Every deploy must name the model, and a deploy without it must fail. | The retrieval stack deploy takes the model as a required setting. | Test of the model Region check |
| OPS-18 | Answers must come from a model the Owner approved, set as configuration and inside the EU. | Production model not yet chosen (tracked under [Status and risks](status-and-risks.md#outstanding-requirements)). | not checked yet |
| OPS-19 | A person or agent new to the repo must be able to deploy to the company account from the deployment guide. | The deployment guide and its phase pages mark the steps that need AWS admin rights. | Test of the deploy guide |

## Security and data

In order to control who can reach the system and what happens to the data, we meet the requirements below. We accept 3 risks: no per-user sign-in at the API, no access control per document, and a public API in the open mode.

| Id | Requirement and target | How we meet it | Checked by |
|---|---|---|---|
| SEC-1 | In the open mode, the API must be public with no IP allowlist, bounded only by throttling, the Lambda limit and the daily cap. Anyone with the address can read the indexed content. | The mode defaults to open, and the API has no resource policy. Backstage is the intended route, not an enforced boundary. | Architecture test of the question API |
| SEC-2 | In the protected mode, the API must accept only callers that send the shared secret, and a conversation must belong to the user who started it. | The API checks the shared secret header and binds a follow-up conversation to the user header. Another user's session id starts a new conversation. | Test of the answer path |
| SEC-3 | The system must index only GitLab projects and Confluence spaces that every employee can read and that are configured for import. The configuration is the record. | The allowlists enforce the technical part. | Test of the GitLab project list |
| SEC-4 | Credentials must live in Secrets Manager, and the code must read them at run time. | The GitLab and Confluence tokens are Secrets Manager secrets, and environment variables hold only their ARNs. | Test that no file holds a credential |
| SEC-5 | Stored pages must be private, encrypted and reachable only over TLS. | The bucket blocks all public access, uses managed encryption and enforces TLS. | Test of the deployed limits |
| SEC-6 | Each permission must be the smallest that works and must name its resource. | Partial (deploy role admin, Rerank `*`; tracked under [Status and risks](status-and-risks.md#outstanding-requirements)). | not checked yet |
| SEC-7 | Browser origins must be an explicit list. This controls what a browser may read, not who may call. | A setting lists the allowed origins. | Architecture test of the question API |
| SEC-8 | Audit records must be kept long enough to stand in for sign-in records. Audit and operational logs, and feedback, expire after the periods that [Personal data and retention](data-flow-inventory.md) gives. | The audit and operational log groups keep their logs for 1 month, and feedback rows carry an expiry. | Architecture test of observability |
| SEC-9 | Personal data in the pages, the questions and the feedback must be kept to a minimum, masked where we built masking, and deleted by expiry. | Partial (raw question text in audit log; tracked under [Status and risks](status-and-risks.md#outstanding-requirements)). | not checked yet |
| SEC-10 | Storage must stay in eu-west-1 and model calls must stay in the EU. A deploy outside the EU fails. | Every stack asserts eu-west-1, and synth refuses a model profile with a non-EU prefix. | Architecture test of the Region |
| SEC-11 | The grounding guardrail must check grounding only, and a separate guardrail on the model call must hold the prompt-attack, content and personal-data rules. | The grounding guardrail sets only the grounding policy, and the other guardrail sets the content and personal-data policies. | Architecture test of the guardrail |
| SEC-12 | The stored pages and the index must use customer-managed encryption keys. | Not built (tracked under [Status and risks](status-and-risks.md#outstanding-requirements)). | not checked yet |
| SEC-13 | Calls to Bedrock must go over a private network path. | Not built (tracked under [Status and risks](status-and-risks.md#outstanding-requirements)). | not checked yet |

## Code and documents

In order to keep the code testable and the documents correct, we meet the requirements below.

| Id | Requirement and target | How we meet it | Checked by |
|---|---|---|---|
| CODE-1 | Only the AWS code folders may import AWS packages. | A lint rule and an architecture test check the imports. | Architecture test of the AWS import rule |
| CODE-2 | Every outside service must sit behind 1 interface with 1 production version and 1 fake. | Each interface has 1 production version and 1 fake, and both pass 1 shared suite. | Architecture test of interface fakes |
| CODE-3 | The architecture rules must run as tests: 19 test suites. | The suites named architecture test hold the rules, and they change only with a new decision. | The architecture tests |
| CODE-4 | One checkpoint must check every change: 3 commands, run 1 at a time. | `pnpm run check`, `pnpm run lint:cfn` and the strict documentation build. | not checked yet |
| CODE-5 | The question path must run end to end with fakes and no AWS. | A test builder wires the whole query path on fakes. | Test of the wiring of the question path |
| CODE-6 | The sync tests must run with no AWS calls. The live suites are opt-in. | The tests use in-memory fakes, and a live suite skips without its variable. | not checked yet |
| CODE-7 | A dependency must be added only when it removes more code than it adds or does platform work. | We keep the dependencies to the CDK, the test and build tools, the AWS clients and an HTML parser. | not checked yet |
| CODE-8 | CI must run the checkpoint on every change. | The CI file defines 6 validate jobs. | not checked yet |
| CODE-9 | Decisions must be recorded, in line with the documents and the glossary. | Decisions live in the architecture decision records, and a record wins over prose. | not checked yet |
| CODE-10 | The API response and the source record must each have 1 contract file that both sides test against. | One contract file describes the response and one the source record. | Architecture test of the response contract |
| CODE-11 | The documents must build with no broken links, state the numbers the code uses and use plain words. | No automatic check covers plain words. | not checked yet |

## Left out by decision

We left these out on purpose, and adding one starts with a new decision. [Why this design](why-this-design.md) explains the architectural trade-offs behind these boundaries, and [Current decisions](../current-decisions.md) lists each active decision with its ADR.

- Streaming answers. The Grounding check needs the complete answer, so a streamed answer would reach the employee before it was checked.
- A retrieval-score floor that decides whether to answer. In-corpus and out-of-corpus scores overlap, and the second answer check does that job.
- A guarantee of how fast a deleted document stops being cited. Bedrock controls that speed.
- An uptime target, a recovery point or a recovery time. Recovery is a manual restore or rebuild in eu-west-1.
- Per-user sign-in at the API, access control per document, and separate tenants.
- An agentic loop or multi-step retrieval on the answer path.
- A Jira source.
- Webhooks or real-time sync. A webhook adds a public route and a GitLab Premium dependency.
- Cost per team.
- An IP allowlist.
- Models outside the EU.

## Future work

We plan these after the first release, and each one starts with a new decision.

- Attachments. We would index the text of a page's attachments (PDF, Word, Excel) and diagram source files (draw.io). The importer accepts only UTF-8 text, so attachments need their own path for binary files, and each one needs a metadata file that points to its parent page.
- Images. We exclude images and video, and the parser keeps only an image's alt text.

??? note "Open questions before adding images"

    - The answer has no field for an image, and no signed-in route serves one (public links are not acceptable while the API is open).
    - Each vision-model call adds cost and run time, with no limit per run.
    - The page check misses an image that changes while page text stays the same.
    - Generated image descriptions raise grounding and prompt-injection questions.
    - EU options are limited (Nova Multimodal Embeddings is US East only, Bedrock Data Automation in the EU is unconfirmed, Titan Multimodal Embeddings caps text at 256 tokens, and a parser change cannot happen in place).
- A production MCP server, so coding tools can ask the corpus through the Model Context Protocol. We chose to use only our own server, for Cursor and Kiro first, hosted on AgentCore Gateway.
