# Requirements

This page lists what HIBA must do and how well it must do it, and it says for each requirement whether we meet it today. We wrote it for the owner, so it names no code: the [requirements evidence](requirements-evidence.md) page holds the files, tests and decisions behind each row, and the [architecture](architecture.md) page explains the design. The values of the limits and settings are on the [configuration reference](../deploy/configuration-reference.md) and in the [architecture](architecture.md#limits-and-trade-offs) page.

## Status words

Each requirement carries 1 of 4 status words, and the words mean only what this table says.

| Status | Meaning |
|---|---|
| Met | Built, and tests or a run in the dev account show that it works. |
| Off by default | Built and tested, but it runs only after a deploy setting turns it on. |
| Not proven live | Built and tested, but not yet run where it counts: against the company GitLab or Confluence, in the company account, or in a real Backstage host. |
| Not met | Missing, in whole or in part. The note says what is missing. |

A requirement id is a theme and a number, such as ANS-3. The ids stay stable, and a new requirement takes the next free number in its theme.

## What is not met or not proven

We start with the gaps, because they are the part of this page that asks for a decision or an action. Each gap names what closes it and who closes it, and the last column lists the requirements it affects.

| Gap | What closes it | Who | Requirements |
|---|---|---|---|
| Answer quality rests on placeholder pass marks and on starter questions over sample pages, and nothing scores context precision or recall. | A company evaluation set, drafted after the first sync, and pass marks calibrated on it. | Deployer drafts, Owner approves | ANS-3, EVAL-1, EVAL-5, EVAL-8, EVAL-12, EVAL-13, EVAL-14 |
| No sync has run against the company GitLab or Confluence. | A first deploy with the sources configured and the schedules turned on. | Deployer | SYNC-1, SYNC-2, SYNC-12, SEC-3 |
| The chat has not been installed in the company Backstage. | The plugin install in the real host. | Deployer | CHAT-5, CHAT-9 |
| The cost limits have not been checked against a real bill. The production budget rests on an estimate of 0.07 USD a question. | The first real bill. | Owner | COST-4, COST-5, COST-6, COST-7 |
| The Owner cannot stop all spend in 1 step. The Spend stop blocks questions only, and stopping sync is a manual procedure. | Not decided. | No named owner | COST-8 |
| Alarms reach nobody until a real email address is set and its subscription confirmed. | A real alert address in the production file and a confirmed subscription. | Deployer | OPS-6 |
| The CI pipeline has never run, so the production deploy path and the CI evaluation are unproven. | A first GitLab pipeline run. | Owner | OPS-15, CODE-8, EVAL-9 |
| The production model is not chosen. | An owner decision on the model. | Owner | OPS-18 |
| The personal-data rule holds only in part: no Owner role for the audit logs exists in this repo, and the full question text goes to the audit log unchanged. | An Owner role for the audit logs. | Owner | SEC-9 |
| The deploy role has administrator access, so IAM is not least privilege everywhere. | Not decided. | No named owner | SEC-6 |
| Several targets are not set: no latency budget, no corpus size or throughput target, no freshness target, and no rule for a cited source that has no date. | A stated number for each, and a rule for a source with no date. | Owner | SPEED-3, SPEED-4, SPEED-8, SYNC-15, CHAT-10 |
| 2 protections are not built: customer-managed encryption keys and a private network path to Bedrock. | Not decided. | No named owner | SEC-12, SEC-13 |
| The protected API mode and the first company deploy by a newcomer have not run. | A deploy in the company account. | Deployer | SEC-2, OPS-19 |

The current state of each live check is on the [status and risks](status-and-risks.md) page.

## Answering

These requirements cover how HIBA finds passages, writes an answer and decides to refuse. A refusal is the fixed reply "I couldn't find an answer to this in the docs.", which HIBA gives instead of a guess.

| Id | Requirement | Status | Limit or note |
|---|---|---|---|
| ANS-1 | Every answer must pass 1 final check, and no path may return an answer that skipped it. | Met | |
| ANS-2 | When we cannot ground an answer, the system must return a refusal, not a guess or an error page. | Met | A refusal is a normal reply with its own text. |
| ANS-3 | The grounding check must block an answer whose grounding score is below a set threshold, and it must check the answer against the sources and the question together. | Met | Neither the code default of the threshold nor the production value is calibrated, so a borderline question can be refused on one run and answered on another. |
| ANS-4 | When a grounded reply does not answer the question, a second check must turn it into a refusal. | Met | When that check is unavailable, the grounded answer goes out unchecked. |
| ANS-5 | Every citation must point to a passage we retrieved, each source must get 1 number, and the system must refuse when no citation resolves. | Met | |
| ANS-6 | A follow-up question must be answered with the earlier turns of the conversation as context. | Met | We use a window of the latest turns, and a conversation expires a set time after its last saved turn. |
| ANS-7 | When the index is old, never synced or unreadable, the system must still answer and say so. | Met | The answer warns when the index is older than a set age. When the index age cannot be read, the answer reports it as unknown. |
| ANS-8 | The system must refuse a question that looks like a prompt attack, and must mask 6 types of personal data in an answer. | Met | Names, email addresses, phone numbers and usernames are not masked. |
| ANS-9 | Retrieval must combine keyword search and vector search. | Met | |
| ANS-10 | The Deployer must be able to set how many passages retrieval returns, without a code change. | Met | [Stage 6: Reranking](architecture.md#stage-6-reranking) gives the default. A wider setting of 20 to 40 is an idea on the [quality roadmap](../quality-roadmap.md). |
| ANS-11 | Retrieval must leave out documents marked deprecated, unless a setting turns that filter off. | Met | |
| ANS-12 | The system must rerank the retrieved passages before it writes the answer. | Off by default | Reranking runs in eu-central-1, because eu-west-1 has no reranking model. No measurement shows a gain. |

## Chat and API

These requirements cover what the question API returns and what the chat in Backstage shows. The chat runs only inside Backstage, through a backend plugin that checks sign-in.

| Id | Requirement | Status | Limit or note |
|---|---|---|---|
| CHAT-1 | Every response must carry its time taken and a trace id, and every answer must also carry the index state and the share of retrieved passages it cited. | Met | A request rejected at the API entry carries only an error and its kind. |
| CHAT-2 | The API must check each request and reject one that is not valid. | Met | A question has a length limit, and the grounding check reads the first 1,000. A feedback comment has at most 2,000 characters and a trace id at most 256. |
| CHAT-3 | Each error must map to a fixed HTTP status, and no error may be thrown between modules. | Met | Over the cost limit gives 429, a backend failure 502, a timeout 504 and an invalid request 400. |
| CHAT-4 | The chat client must never throw, and must return a result that the caller checks. | Met | |
| CHAT-5 | The chat must run as a Backstage plugin. | Not proven live | |
| CHAT-6 | Each citation must show its number and its title, linked to the source. | Met | The citation shows no snippet. It shows the date when the source has one (CHAT-10). |
| CHAT-7 | A user must be able to rate an answer and report a problem with it. | Met | Thumbs up or down, an optional category and a comment. |
| CHAT-8 | The chat must show the Spend stop under its own title, apart from the daily limit. | Met | |
| CHAT-9 | The Backstage backend must check sign-in before a question reaches the API, and must limit the load. | Not proven live | Limits on questions at a time and a minute per user, and on questions at a time in total. |
| CHAT-10 | Each citation must show how fresh its source is. | Not met | The citation shows "updated <date>" when the source carried a date, and no date otherwise. The chat also shows the index age. |

## Sync

These requirements cover how we copy GitLab and Confluence pages into storage. A sync must write only what changed, and it must never treat a page it cannot read as deleted.

| Id | Requirement | Status | Limit or note |
|---|---|---|---|
| SYNC-1 | The system must import Markdown only from the GitLab projects on an explicit list. | Not proven live | An empty list is an error. |
| SYNC-2 | The system must import the selected Confluence spaces with the same rules as GitLab. | Off by default | Nothing imports until spaces are configured. |
| SYNC-3 | The system must write a document only when its content changed, so an unchanged document is never embedded again. | Met | |
| SYNC-4 | The system must remove a document from storage when it leaves the source. | Met | |
| SYNC-5 | The system must never treat a document it cannot read as deleted. | Met | An unreadable project or space keeps its documents. The import fails, with 1 email, only when every one is unreadable. |
| SYNC-6 | The system must stop citing withdrawn content. | Met | A page labelled deprecated, a confirmed deletion, and an old version whose newer version could not be read. |
| SYNC-7 | The system must hold back a document it cannot use, raise an alarm and sync the rest. | Met | A body has no size cap. |
| SYNC-8 | The system must write a metadata file for each document, in the shape Bedrock requires. | Met | |
| SYNC-9 | Each document's metadata must fit the store's limits. | Met | We hold a document back before its metadata reaches the store's size limit. |
| SYNC-10 | The system must split a source that is too large for 1 call into projects or spaces, and resume each one after a call stops. | Met | Progress is saved after every batch. 1 import has a time limit. |
| SYNC-11 | A stopped call must leave no half-written document that a later run misses. | Met | |
| SYNC-12 | The system must sync every configured source twice a day. | Not proven live | The schedules stay off until the Deployer turns them on. |
| SYNC-13 | Only 1 run may write a source at a time, and a failed source must not stop the other. | Met | |
| SYNC-14 | A last complete sync, the time of the last run that read its source completely, must come only from such a run. | Met | A run with held-back documents still counts, marked partial. |
| SYNC-15 | A freshness target must set the longest time between an edit and its retrieval. | Not met | No number is set. |
| SYNC-16 | Failed run starts must be kept for inspection and retry. | Met | Kept in a dead-letter queue. |
| SYNC-17 | Every sync call must stop before its time limit. | Met | An importer call stops 2 minutes before its 15-minute limit. |

## Indexing

Bedrock parses, chunks and embeds the stored pages, and an S3 Vectors index holds the result. These requirements pin how that happens.

| Id | Requirement | Status | Limit or note |
|---|---|---|---|
| INDEX-1 | Bedrock must parse, chunk and embed the documents with fixed settings. | Met | Semantic chunking and Titan Text Embeddings V2. A change to them replaces the data source or the index. |
| INDEX-2 | Vectors must live in an S3 Vectors index, with 1 data source per source folder. | Met | |
| INDEX-3 | The sync state files must stay outside the indexed folders. | Met | |
| INDEX-4 | The system must start 1 indexing job for each index request, so a failed job heals on the next run. | Met | Bedrock runs 1 indexing job at a time. |
| INDEX-5 | Starting an indexing job must be safe to repeat and must survive throttling. | Met | A busy or throttled start retries 3 times, 5 minutes apart. |

## Cost

These requirements keep spend inside a limit the owner sets. The Spend stop is the switch that blocks every question once the monthly budget is spent.

| Id | Requirement | Status | Limit or note |
|---|---|---|---|
| COST-1 | The system must enforce 1 daily question cap for the whole organisation, with no per-team logic. | Met | The cap is a deployment setting. The count resets at 00:00 UTC. |
| COST-2 | The system must check the cap before retrieval, and must count each question once, including a retry. | Met | 1 question takes 1 unit however many model calls it makes. |
| COST-3 | The system must block every paid question as soon as the Spend stop is set. | Met | It does not stop sync spend. |
| COST-4 | The system must set the Spend stop automatically when the monthly budget is spent. | Not proven live | The monthly budget is a deployment setting. |
| COST-5 | Cost alerts must reach the Owner before the monthly stop. | Not proven live | A daily budget and an anomaly alert. AWS updates budget data up to 3 times a day. |
| COST-6 | The cost estimates must be checked against the first real bill before the budget is approved. | Not met | |
| COST-7 | The cost per ingested document or per GB indexed must be known. | Not met | |
| COST-8 | The Owner must be able to stop all spend within minutes. | Not met | The Spend stop blocks questions. Sync keeps running until someone stops it by hand. |

## Evaluation and feedback

These requirements cover how we measure answer quality. An evaluation set is a list of questions, each with the source that should answer it, and a pass mark is the lowest score a category of questions may reach.

| Id | Requirement | Status | Limit or note |
|---|---|---|---|
| EVAL-1 | We must keep an evaluation set of real company questions in 4 categories, each with its expected source. | Not met | The repo holds 28 starter cases over sample pages. The Deployer drafts the real set and the Owner approves each case. |
| EVAL-2 | The scorer must check that the expected source is among the cited sources. | Met | |
| EVAL-3 | The scorer must check refusals, and must count a refusal case that did not run as failed. | Met | |
| EVAL-4 | The scorer must compare each category with its pass mark, and fail the run when one falls below it. | Met | |
| EVAL-5 | The pass marks must be calibrated on the company evaluation set. | Not met | Factual 0.8, exact identifier 0.9, multi-hop 0.6 and refusal 1.0, all placeholders. |
| EVAL-6 | We must be able to run the evaluation set end to end against a deployed system. | Met | A reply that cannot be read makes the run inconclusive. |
| EVAL-7 | The evaluation set must be able to run on a schedule against the deployed system. | Off by default | Dev only. Each case takes 1 unit of the daily cap. 1 run has 15 minutes, which fits about 25 cases at the 35-second limit per question; the starter set holds 28. The run sends no shared secret, so the protected mode refuses it. |
| EVAL-8 | We must score answer quality: faithfulness, relevance, context precision and context recall. | Not met | Opt-in judges score faithfulness, correctness and relevance, uncalibrated. Nothing scores context precision or recall. |
| EVAL-9 | CI must run the evaluation scorer on every change. | Not proven live | It scores live results only when a live run's results are supplied. |
| EVAL-10 | The system must record feedback on each answer without slowing or changing the answer. | Met | No source IP is stored. Feedback expires. |
| EVAL-11 | A quick check must test the contract of a deployed system. | Met | 4 cases with 7 checks. |
| EVAL-12 | A live run must meet an overall pass rate. | Not met | No overall floor exists. |
| EVAL-13 | An out-of-corpus question must be refused on every repeated run. | Not proven live | The refusal comes from the check in ANS-4. |
| EVAL-14 | We must measure how precisely and how completely the system refuses out-of-corpus questions. | Not met | |

## Speed and scale

These requirements cover response time and load. The target is an internal tool for about 25 daily users at the lowest running cost.

| Id | Requirement | Status | Limit or note |
|---|---|---|---|
| SPEED-1 | A question must finish within the serving time limit, and past it the caller must get our own timeout error. | Met | The question Lambda has a timeout. Our handler ends the request 4 seconds before it, so it can still return its own error and write the audit record. |
| SPEED-2 | Slow answers must raise an alarm before users see timeouts. | Met | When the slowest 5 percent of answers take 20 seconds or more over 5 minutes. |
| SPEED-3 | Questions must meet a stated end-to-end time budget. | Not met | Every response measures its time, but no budget exists. |
| SPEED-4 | A new retrieval step must not multiply time and cost unnoticed. | Not met | No target. |
| SPEED-5 | The API must throttle runaway traffic before it reaches a paid step. | Met | The API Gateway stage throttle. |
| SPEED-6 | The question Lambda must run a bounded number of copies at a time. | Met | 20 at a time. |
| SPEED-7 | The index must suit low traffic at the lowest running cost. | Met | |
| SPEED-8 | The system must handle a stated corpus size and throughput. | Not met | No target. The company holds about 960 GitLab projects and 127 Confluence spaces. |

## Reliability

These requirements say how the system behaves when a part fails. We state no uptime figure: that is an owner decision, listed under "Left out by decision" below.

| Id | Requirement | Status | Limit or note |
|---|---|---|---|
| REL-1 | A missing part of an answer must be visible, never silent. | Met | |
| REL-2 | A step may fail without stopping the answer only when the answer does not depend on it. Every other failure must be reported. | Met | The second answer check, the index age read and the conversation steps may fail. |
| REL-3 | Bad configuration must fail when the Lambda starts, not later as an error to a user. | Met | No model id is made up. |
| REL-4 | Answers must survive a model outage in 1 Region. | Met | The model call routes across EU Regions. |

## Operations

These requirements cover what the Owner and the Deployer need to run the system.

| Id | Requirement | Status | Limit or note |
|---|---|---|---|
| OPS-1 | The system must audit every question request, including the ones it rejects. | Met | An answered request is refused when its audit write fails. A rejected request is logged as far as possible. |
| OPS-2 | Every response must lead to its server logs. | Met | |
| OPS-3 | Serving failures must raise alarms. | Met | 5 server errors or 5 Lambda errors in 5 minutes, any throttle, and any Budget watcher error. |
| OPS-4 | Sync failures must raise alarms. | Met | |
| OPS-5 | Every alarm and its recovery must go to 1 shared alert topic. | Met | |
| OPS-6 | A person must receive the alerts. | Not met | The production file holds a placeholder address. |
| OPS-7 | Every log group must keep its logs for a bounded time. | Met | |
| OPS-8 | Each refusal must be logged with the steps that led to it. | Met | |
| OPS-9 | An operations dashboard must show the question metrics. | Met | |
| OPS-10 | Documented procedures must let the Owner start a sync by hand and roll back a deploy. | Met | |
| OPS-11 | A runbook must give each alarm its meaning and first action, and a list must say what can fail and what catches it. | Met | |
| OPS-12 | A change to an index setting that cannot change in place must follow a documented maintenance window. | Met | |
| OPS-13 | A new machine, a target account and a deployment must each have a check. | Met | |
| OPS-14 | A collection of 8 requests must let a person call the deployed API by hand. | Met | |
| OPS-15 | Production must deploy only through CI, after a reviewed diff and a manual approval. Laptops deploy dev only. | Not proven live | |
| OPS-16 | Production stacks must resist accidental deletion. | Met | |
| OPS-17 | Every deploy must name the model, and a deploy without it must fail. | Met | |
| OPS-18 | Answers must come from a model the owner approved, set as configuration and inside the EU. | Not met | The owner has not chosen the production model. |
| OPS-19 | A person or agent new to the repo must be able to deploy to the company account from the deployer guide. | Not proven live | |

## Security and data

These requirements cover who can reach the system and what happens to the data. The owner accepts 3 risks: no per-user sign-in at the API, no access control per document, and a public API in the open mode.

| Id | Requirement | Status | Limit or note |
|---|---|---|---|
| SEC-1 | In the open mode, the API must be public with no IP allowlist, bounded only by throttling, the Lambda limit and the daily cap. | Met | Anyone with the address can read the indexed content. |
| SEC-2 | In the protected mode, the API must accept only callers that send the shared secret, and a conversation must belong to the user who started it. | Not proven live | |
| SEC-3 | The system must index only GitLab projects and Confluence spaces that every employee can read and that are configured for import. | Not proven live | The configuration is the record. The owner review of what the service accounts can read is open. |
| SEC-4 | Credentials must live in Secrets Manager, and the code must read them at run time. | Met | |
| SEC-5 | Stored pages must be private, encrypted and reachable only over TLS. | Met | |
| SEC-6 | Each permission must be the smallest that works and must name its resource. | Not met | The deploy role has administrator access. Reranking is granted on all resources, because it has no resource type. |
| SEC-7 | Browser origins must be an explicit list. | Met | This controls what a browser may read, not who may call. |
| SEC-8 | Audit records must be kept long enough to stand in for sign-in records. | Met | Audit and operational logs, and feedback, expire after the periods that [Personal data and retention](data-flow-inventory.md) gives. |
| SEC-9 | Personal data in the pages, the questions and the feedback must be kept to a minimum, masked where we built masking, and deleted by expiry. | Not met | The full question text goes to the audit log unchanged. |
| SEC-10 | Storage must stay in eu-west-1 and model calls must stay in the EU. | Met | A deploy outside the EU fails. |
| SEC-11 | The grounding guardrail must check grounding only, and a separate guardrail on the model call must hold the prompt-attack, content and personal-data rules. | Met | |
| SEC-12 | The stored pages and the index must use customer-managed encryption keys. | Not met | |
| SEC-13 | Calls to Bedrock must go over a private network path. | Not met | |

## Code and documents

These requirements keep the code testable and the documents correct.

| Id | Requirement | Status | Limit or note |
|---|---|---|---|
| CODE-1 | Only the AWS code folders may import AWS packages. | Met | |
| CODE-2 | Every outside service must sit behind 1 interface with 1 production version and 1 fake. | Met | |
| CODE-3 | The architecture rules must run as tests. | Met | 19 test suites. |
| CODE-4 | 1 checkpoint must check every change. | Met | 2 commands, run 1 at a time. |
| CODE-5 | The question path must run end to end with fakes and no AWS. | Met | |
| CODE-6 | The sync tests must run with no AWS calls. | Met | The live suites are opt-in. |
| CODE-7 | A dependency must be added only when it removes more code than it adds or does platform work. | Met | |
| CODE-8 | CI must run the checkpoint on every change. | Not proven live | |
| CODE-9 | Decisions must be recorded, in step with the documents and the glossary. | Met | |
| CODE-10 | The API response and the source record must each have 1 contract file that both sides test against. | Met | |
| CODE-11 | The documents must build with no broken links, state the numbers the code uses and use plain words. | Not met | No automatic check covers plain words. |

## Left out by decision

We left these out on purpose, and adding one starts with a new decision.

- Streaming answers. The grounding check needs the complete answer, so a streamed answer would reach the employee before it was checked.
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

The owner wants these after the first release, and each one starts with a new decision.

- Attachments. We would index the text of a page's attachments (PDF, Word, Excel) and diagram source files (draw.io). The importer accepts only UTF-8 text today, so attachments need their own path for binary files, and each one needs a metadata file that points to its parent page.
- Images. The owner excluded images and video for now, and today the parser keeps only an image's alt text. These questions are open before images come back:
    - The answer has no field for an image, and no signed-in route serves one. Public image links are not acceptable while the API is open.
    - Each vision-model call adds cost and run time, with no limit per run.
    - The page check misses an image that changes while the page text stays the same.
    - A generated image description raises grounding and prompt-injection questions.
    - EU options are limited. Nova Multimodal Embeddings is US East only, Bedrock Data Automation as a parser in the EU is unconfirmed, and Titan Multimodal Embeddings accepts only 256 text tokens. A parser change cannot change in place.
- A production MCP server, so coding tools can ask the corpus through the Model Context Protocol. The owner decided that only our own server is used, for Cursor and Kiro first, hosted on AgentCore Gateway.

## Related pages

- [Requirements evidence](requirements-evidence.md): the code and tests behind each requirement.
- [Status and risks](status-and-risks.md): what is proven live and which risks are open.
- [Owner checklist](../owner-checklist.md): the open decisions only the Owner can take.

All pages: [docs home](../index.md).
