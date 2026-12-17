# Requirements

On this page we list what HIBA must do and how well it must do it, in plain words and with no code. Each row describes what the system does. You will find what is outstanding on [Status and risks](status-and-risks.md), where each requirement keeps its id: the requirements we do not meet yet, and the requirements, such as CHAT-9 and SEC-2, that have not yet run in the company account or Backstage host.

To find the files, tests and decisions behind each row, read the [requirements evidence](requirements-evidence.md). The [Architecture page](architecture.md) explains the design, and you will find the values of the limits and settings in the [configuration reference](../deploy/configuration-reference.md) and in the limits section of the [Importing and indexing page](importing-and-indexing.md#limits-and-trade-offs).

A requirement id is a theme and a number, such as ANS-3. The ids stay stable, and a new requirement takes the next free number in its theme. A requirement marked "Off by default" is built and tested, but it runs only after a deploy setting turns it on.

## Answering

For each question, HIBA finds passages, writes an answer and decides whether to refuse. A refusal is a reply that gives no answer instead of a guess. Most refusals use the fixed text "I couldn't find an answer to this in the docs." A blocked question gets its own text, and when the second check, which tests whether a grounded reply actually answers the question, judges a reply to be a non-answer, the reply keeps the model's wording.

| Id | Requirement | Limit or note |
|---|---|---|
| ANS-1 | Every answer must pass 1 final check, and no path may return an answer that skipped it. | |
| ANS-2 | When we cannot ground an answer, the system must return a refusal, not a guess or an error page. | A refusal is a normal reply with its own text. |
| ANS-3 | The guardrail grounding check must block an answer whose grounding score is below a set threshold, and it must check the answer against the sources and the question together. | Neither the code default of the threshold nor the production value is calibrated, so a borderline question can be refused on one run and answered on another. |
| ANS-4 | When a grounded reply does not answer the question, a second check must turn it into a refusal. | When that check is unavailable, the grounded answer goes out unchecked. |
| ANS-5 | Every citation must point to a passage we retrieved, each source must get 1 number, and the system must refuse when no citation resolves. | |
| ANS-6 | A follow-up question must be answered with the earlier questions and answers of the conversation as context. | We use a window of the latest questions and answers, and a conversation expires a set time after its last saved question and answer. |
| ANS-7 | When the index is old, never synced or unreadable, the system must still answer and say so. | The answer warns when the index is older than a set age. When the index age cannot be read, the answer reports it as unknown. |
| ANS-8 | The system must refuse a question that looks like a prompt attack, and must mask 6 types of personal data in an answer. | Names, email addresses, phone numbers and usernames are not masked. |
| ANS-9 | Retrieval must combine keyword search and vector search. | |
| ANS-10 | The Deployer must be able to set how many passages retrieval returns, without a code change. | [Stage 6: Reranking](answering.md#stage-6-reranking) gives the default. A wider setting of 20 to 40 is an idea on the [quality roadmap](../quality-roadmap.md). |
| ANS-11 | Retrieval must leave out documents marked deprecated, unless a setting turns that filter off. | |
| ANS-12 | The system must rerank the retrieved passages before it writes the answer. | Off by default, and a deploy setting turns it on. Reranking runs in eu-central-1, because eu-west-1 has no reranking model. No measurement shows a gain. |

## Chat and API

Employees ask in the chat in Backstage, which calls the question API. The requirements below cover what the API returns and what the chat shows. The chat runs only inside Backstage, through a backend plugin that checks sign-in. The Spend stop is the switch that blocks every question once the monthly budget is spent.

| Id | Requirement | Limit or note |
|---|---|---|
| CHAT-1 | Every response must carry its time taken and a trace id, and every answer must also carry the index state and the share of retrieved passages it cited. | A request rejected at the API entry carries only an error and its kind. |
| CHAT-2 | The API must check each request and reject one that is not valid. | A question has a length limit, and the guardrail grounding check reads the first 1,000. A feedback comment has at most 2,000 characters and a trace id at most 256. |
| CHAT-3 | Each error must map to a fixed HTTP status, and no error may be thrown between modules. | Over the cost limit gives 429, a backend failure 502, a timeout 504 and an invalid request 400. |
| CHAT-4 | The chat client must never throw, and must return a result that the caller checks. | |
| CHAT-5 | The chat must run as a Backstage plugin. | |
| CHAT-6 | Each citation must show its number and its title, linked to the source. | The citation shows no snippet. It shows the date when the source has one, as CHAT-10 on [Status and risks](status-and-risks.md#outstanding-requirements) describes. |
| CHAT-7 | A user must be able to rate an answer and report a problem with it. | Thumbs up or down, an optional category and a comment. |
| CHAT-8 | The chat must show the Spend stop under its own title, apart from the daily limit. | |
| CHAT-9 | The Backstage backend must check sign-in before a question reaches the API, and must limit the load. | Limits on questions at a time and a minute per user, and on questions at a time in total. |

## Sync

In order to answer from the GitLab and Confluence pages, we copy them into storage with a sync. A sync must write only what changed, and it must never treat a page it cannot read as deleted.

| Id | Requirement | Limit or note |
|---|---|---|
| SYNC-1 | The system must import Markdown only from the GitLab projects on an explicit list. | An empty list is an error. |
| SYNC-2 | The system must import the selected Confluence spaces with the same rules as GitLab. | Off by default, and a deploy setting turns it on. Nothing imports until spaces are configured. |
| SYNC-3 | The system must write a document only when its content changed, so an unchanged document is never embedded again. | |
| SYNC-4 | The system must remove a document from storage when it leaves the source. | |
| SYNC-5 | The system must never treat a document it cannot read as deleted. | An unreadable project or space keeps its documents. The import fails, with 1 email, only when every one is unreadable. |
| SYNC-6 | The system must stop citing withdrawn content. | A page labelled deprecated, a confirmed deletion, and an old version whose newer version could not be read. |
| SYNC-7 | The system must hold back a document it cannot use, raise an alarm and sync the rest. | A body has no size cap. |
| SYNC-8 | The system must write a metadata file for each document, in the shape Bedrock requires. | |
| SYNC-9 | Each document's metadata must fit the store's limits. | We hold a document back before its metadata reaches the store's size limit. |
| SYNC-10 | The system must split a source that is too large for one call into projects or spaces, and resume each one after a call stops. | Progress is saved after every batch. An import has a time limit. |
| SYNC-11 | A stopped call must leave no half-written document that a later run misses. | |
| SYNC-12 | The system must sync every configured source twice a day. | The schedules stay off until the Deployer turns them on. |
| SYNC-13 | Only 1 run may write a source at a time, and a failed source must not stop the other. | |
| SYNC-14 | A last complete sync, the time of the last run that read its source completely, must come only from such a run. | A run with held-back documents still counts, marked partial. |
| SYNC-16 | Failed run starts must be kept for inspection and retry. | Kept in a dead-letter queue. |
| SYNC-17 | Every sync call must stop before its time limit. | An importer call stops 2 minutes before its 15-minute limit. |

## Indexing

Bedrock parses, chunks and embeds the stored pages, and an S3 Vectors index holds the result. The requirements below set how that happens.

| Id | Requirement | Limit or note |
|---|---|---|
| INDEX-1 | Bedrock must parse, chunk and embed the documents with fixed settings. | Semantic chunking and Titan Text Embeddings V2. A change to them replaces the data source or the index. |
| INDEX-2 | Vectors must live in an S3 Vectors index, with 1 data source per source folder. | |
| INDEX-3 | The sync state files must stay outside the indexed folders. | |
| INDEX-4 | The system must start 1 indexing job for each index request, so a failed job heals on the next run. | Bedrock runs 1 indexing job at a time. |
| INDEX-5 | Starting an indexing job must be safe to repeat and must survive throttling. | A busy or throttled start retries 3 times, 5 minutes apart. |

## Cost

In order to keep spend inside a limit that the Owner sets, we cap the daily questions and set budgets. The Spend stop is the switch that blocks every question once the monthly budget is spent. The Budget watcher is the Lambda function that AWS Budgets notifies, and that sets the Spend stop.

| Id | Requirement | Limit or note |
|---|---|---|
| COST-1 | The system must enforce 1 daily question cap for the whole organisation, with no per-team logic. | The cap is a deployment setting. The count resets at 00:00 UTC. |
| COST-2 | The system must check the cap before retrieval, and must count each question once, including a retry. | A question takes 1 unit, however many model calls it makes. |
| COST-3 | The system must block every paid question as soon as the Spend stop is set. | It does not stop sync spend. |
| COST-4 | The system must set the Spend stop automatically when the monthly budget is spent. | The monthly budget is a deployment setting. |
| COST-5 | Cost alerts must reach the Owner before the monthly stop. | A daily budget and an anomaly alert. AWS updates budget data up to 3 times a day. |

## Evaluation and feedback

In order to measure answer quality, we use an evaluation set and pass marks. An evaluation set is a list of questions, each with the source that should answer it, and a pass mark is the lowest score a category of questions may reach.

| Id | Requirement | Limit or note |
|---|---|---|
| EVAL-2 | The scorer must check that the expected source is among the cited sources. | |
| EVAL-3 | The scorer must check refusals, and must count a refusal case that did not run as failed. | |
| EVAL-4 | The scorer must compare each category with its pass mark, and fail the run when one falls below it. | |
| EVAL-6 | We must be able to run the evaluation set end to end against a deployed system. | A reply that cannot be read makes the run inconclusive. |
| EVAL-7 | The evaluation set must be able to run on a schedule against the deployed system. | Off by default, and a deploy setting turns it on. Dev only. Each case takes 1 unit of the daily cap. A run has 15 minutes, which fits about 25 cases at the 35-second limit per question; the starter set holds 28. The run sends no shared secret, so the protected mode refuses it. |
| EVAL-9 | CI must run the evaluation scorer on every change. | It scores live results only when a live run's results are supplied. The Evaluation reports and blocks nothing. |
| EVAL-10 | The system must record feedback on each answer without slowing or changing the answer. | No source IP is stored. Feedback expires. |
| EVAL-11 | A quick check must test the contract of a deployed system. | 4 cases with 7 checks. |
| EVAL-13 | An out-of-corpus question must be refused on every repeated run. | The refusal comes from the check in ANS-4. |

## Speed and scale

In order to serve about 25 daily users at the lowest running cost, we run the system as an internal tool.

| Id | Requirement | Limit or note |
|---|---|---|
| SPEED-1 | A question must finish within the serving time limit, and past it the caller must get our own timeout error. | The question Lambda has a timeout. Our handler ends the request 4 seconds before it, so it can still return its own error and write the audit record. |
| SPEED-2 | Slow answers must raise an alarm before users see timeouts. | When the slowest 5 percent of answers take 20 seconds or more over 5 minutes. |
| SPEED-5 | The API must throttle runaway traffic before it reaches a paid step. | The API Gateway stage throttle. |
| SPEED-6 | The question Lambda must run a bounded number of copies at a time. | 20 at a time. |
| SPEED-7 | The index must suit low traffic at the lowest running cost. | |

## Reliability

When a part fails, the system behaves as the requirements below describe. We set no uptime figure. To see what else we left out and why, read Left out by decision below.

| Id | Requirement | Limit or note |
|---|---|---|
| REL-1 | A missing part of an answer must be visible, never silent. | |
| REL-2 | A step may fail without stopping the answer only when the answer does not depend on it. Every other failure must be reported. | The second answer check, the index age read and the conversation steps may fail. |
| REL-3 | Bad configuration must fail when the Lambda starts, not later as an error to a user. | No model id is made up. |
| REL-4 | Answers must survive a model outage in 1 Region. | The model call routes across EU Regions. |

## Operations

The Owner and the Deployer need the following to run the system.

| Id | Requirement | Limit or note |
|---|---|---|
| OPS-1 | The system must audit every question request, including the ones it rejects. | An answered request is refused when its audit write fails. A rejected request is logged as far as possible. |
| OPS-2 | Every response must lead to its server logs. | |
| OPS-3 | Serving failures must raise alarms. | 5 server errors or 5 Lambda errors in 5 minutes, any throttle, and any Budget watcher error. |
| OPS-4 | Sync failures must raise alarms. | |
| OPS-5 | Every alarm and its recovery must go to 1 shared alert topic. | |
| OPS-7 | Every log group must keep its logs for a bounded time. | |
| OPS-8 | Each refusal must be logged with the steps that led to it. | |
| OPS-9 | An operations dashboard must show the question metrics. | |
| OPS-10 | Documented procedures must let a person start a sync by hand and roll back a deploy. | |
| OPS-11 | A runbook must give each alarm its meaning and what to check or do first, and a list must say what can fail and what catches it. | |
| OPS-12 | A change to an index setting that cannot change in place must follow a documented maintenance window. | |
| OPS-13 | A new machine, a target account and a deployment must each have a check. | |
| OPS-14 | A collection of 8 requests must let a person call the deployed API by hand. | |
| OPS-15 | Production must deploy only through CI, after a reviewed diff and a manual approval. Laptops deploy dev only. | |
| OPS-16 | Production stacks must resist accidental deletion. | |
| OPS-17 | Every deploy must name the model, and a deploy without it must fail. | |
| OPS-19 | A person or agent new to the repo must be able to deploy to the company account from the deployer guide. | |

## Security and data

In order to control who can reach the system and what happens to the data, we meet the requirements below. We accept 3 risks: no per-user sign-in at the API, no access control per document, and a public API in the open mode.

| Id | Requirement | Limit or note |
|---|---|---|
| SEC-1 | In the open mode, the API must be public with no IP allowlist, bounded only by throttling, the Lambda limit and the daily cap. | Anyone with the address can read the indexed content. |
| SEC-2 | In the protected mode, the API must accept only callers that send the shared secret, and a conversation must belong to the user who started it. | |
| SEC-3 | The system must index only GitLab projects and Confluence spaces that every employee can read and that are configured for import. | The configuration is the record. |
| SEC-4 | Credentials must live in Secrets Manager, and the code must read them at run time. | |
| SEC-5 | Stored pages must be private, encrypted and reachable only over TLS. | |
| SEC-7 | Browser origins must be an explicit list. | This controls what a browser may read, not who may call. |
| SEC-8 | Audit records must be kept long enough to stand in for sign-in records. | Audit and operational logs, and feedback, expire after the periods that [Personal data and retention](data-flow-inventory.md) gives. |
| SEC-10 | Storage must stay in eu-west-1 and model calls must stay in the EU. | A deploy outside the EU fails. |
| SEC-11 | The grounding guardrail must check grounding only, and a separate guardrail on the model call must hold the prompt-attack, content and personal-data rules. | |

## Code and documents

In order to keep the code testable and the documents correct, we meet the requirements below.

| Id | Requirement | Limit or note |
|---|---|---|
| CODE-1 | Only the AWS code folders may import AWS packages. | |
| CODE-2 | Every outside service must sit behind 1 interface with 1 production version and 1 fake. | |
| CODE-3 | The architecture rules must run as tests. | 19 test suites. |
| CODE-4 | One checkpoint must check every change. | 2 commands, run 1 at a time. |
| CODE-5 | The question path must run end to end with fakes and no AWS. | |
| CODE-6 | The sync tests must run with no AWS calls. | The live suites are opt-in. |
| CODE-7 | A dependency must be added only when it removes more code than it adds or does platform work. | |
| CODE-8 | CI must run the checkpoint on every change. | |
| CODE-9 | Decisions must be recorded, in line with the documents and the glossary. | |
| CODE-10 | The API response and the source record must each have 1 contract file that both sides test against. | |

## Left out by decision

We left these out on purpose, and adding one starts with a new decision.

- Streaming answers. The guardrail grounding check needs the complete answer, so a streamed answer would reach the employee before it was checked.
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
- Images. We excluded images and video, and the parser keeps only an image's alt text. These questions are open before we add images:
    - The answer has no field for an image, and no signed-in route serves one. Public image links are not acceptable while the API is open.
    - Each vision-model call adds cost and run time, with no limit per run.
    - The page check misses an image that changes while the page text stays the same.
    - A generated image description raises grounding and prompt-injection questions.
    - EU options are limited. Nova Multimodal Embeddings is US East only, Bedrock Data Automation as a parser in the EU is unconfirmed, and Titan Multimodal Embeddings accepts only 256 text tokens. A parser change cannot change in place.
- A production MCP server, so coding tools can ask the corpus through the Model Context Protocol. We chose to use only our own server, for Cursor and Kiro first, hosted on AgentCore Gateway.
