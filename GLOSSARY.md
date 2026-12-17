# Glossary

**HIBA** (Home of Intelligent Business Answers) answers employees' Questions from the GitLab and Confluence pages configured for import. It finds the relevant passages first and then writes an Answer from them (retrieval-augmented generation, RAG).

This page fixes what each word means, and nothing else. How each term is built: the [domain model][domain-model]. Why: the [decision log][decision-log], which lists every ADR.

## Language

### The product

**HIBA**:
The name of the system, as Users see it. Docs may say "the system" for short.
_Avoid_: Ask the docs, RAG system, the bot, docs service, assistant

### People and roles

**User**:
An employee who asks Questions, through a chat UI or another Caller.
_Avoid_: colleague, client, caller (for a person), asker, end user

**Caller**:
Software that sends Questions to the system for a User: the Backstage backend, the Evaluation, the Quick check or the `ask-hiba` agent skill.
_Avoid_: client, user (for software)

**Owner**:
The person who makes the decisions for this project: scope, cost limits, accepted risks and terms. The Owner also reads a production deploy diff and gives the written yes, reads the alarm emails, and acts on the runbook (for example clears the Spend stop).
_Avoid_: project owner, product owner, stakeholder, operator, approver, on-call, support, reviewer

**Content owner**:
The person responsible for the pages of 1 GitLab project or Confluence space.
_Avoid_: source owner, page owner, owner (bare)

**Developer**:
The role that changes this repository: code, tests and docs.
_Avoid_: builder (for the role), chief of staff

**Deployer**:
The role that configures and deploys the system in the company account. It includes the AWS admin steps that an agent cannot do, such as filling secrets or attaching policies. Normally the Developer also deploys; the 2 roles are separate only for now.
_Avoid_: release manager, ops agent, administrator, admin, the human

**Backstage owner**:
The person who runs Backstage, the company's documentation website, and installs the HIBA plugins in it.

1 person may hold several of these roles.

### The 2 parts

**Ingestion**:
The part of the system that copies the documents of the configured projects and spaces into the Corpus bucket and keeps the index up to date.
_Avoid_: source sync plane, document processing plane, target stack

**Answering**:
The part of the system that takes a Question, finds Passages, and returns an Answer or a Refusal.
_Avoid_: query pipeline, retrieval strategy, serving plane, target stack, planes, layers, lanes

### Corpus

**Source**:
A system that documents come from: GitLab or Confluence.

**Corpus**:
All the documents that the system indexes and can answer from. Everyone with access to Backstage can read them.
_Avoid_: knowledge (for the Corpus), content (for the Corpus), data set, evidence

**Corpus bucket**:
The S3 bucket that holds the Corpus, a Metadata file per document, and the state files of the Sync State. We can rebuild the index from it.
_Avoid_: spine, S3 evidence spine, corpus spine, S3 spine, bucket dump

**Metadata file**:
A small file next to 1 document in the Corpus bucket that holds that document's metadata.
_Avoid_: sidecar

**Allowlist**:
The list of GitLab projects and Confluence spaces configured for import.
_Avoid_: whitelist, scope list

**Source Eligibility**:
The rule that a GitLab project or Confluence space may enter the Corpus only if every employee can already read it.

### Sync

**Sync**:
1 refresh of the Corpus: an Import, then an Ingestion job (the index run). A Sync touches only documents that are new, changed or removed.
_Avoid_: incremental sync, sync run, refresh (exception: the chat's reader-facing freshness lines say "refreshed")

**Import**:
The step that copies changed documents from a Source into the Corpus bucket.
_Avoid_: export, scope export

**Scope run**:
The shared import loop for 1 GitLab project or 1 Confluence space. Every Source runs the same loop through its own adapter.

**Index request**:
The SQS message that a usable import sends last, after all its writes. It starts the Ingestion job of that Source.
_Avoid_: ingestion request, manifest, completion record, trigger

**Ingestion job**:
The step where the Knowledge Base reads the Corpus bucket and updates the index.
_Avoid_: indexing run, ingest

**Sync machine**:
1 of the 2 workflows that run a Sync: the import workflow (ImportSource) runs the Import of 1 Source, and the index workflow (IndexSource) runs 1 Ingestion job per Index request. The AWS console and the alarm names use the words ImportSource and IndexSource.
_Avoid_: sync workflow, pipeline

**Sync State**:
The record of what 1 Source looked like at its last Import, so the next Import asks only for what changed. It is kept as 1 State file per project or space.
_Avoid_: manifest, catalogue, database

**State file**:
The 1 JSON file per project or space in the Corpus bucket. It holds the cursor, the Version identity, SHA-256 and ETag of each stored object, the held-back and failure records, a paused listing, the Owner mark and the keys of the batch that is writing now. It holds paths, ids and hashes, never document text. The next importer call resumes from it. In the code a project or space is a "scope".
_Avoid_: checkpoint, claim, manifest

**Owner mark**:
The field in a State file (`ownerMark` in the code) that names the importer call that may write that project or space now, and the time after which another call may take over. It is not the Source lock, which covers the whole Source.
_Avoid_: claim, checkpoint claim

**Version identity**:
The value that names 1 real version of 1 document, also called the change token: the blob id for GitLab, the page version with the `deprecated` label flag and a short hash of the title for Confluence. A new value means the document changed.
_Avoid_: etag (the ETag is the S3 object's own value), revision number

**Removal marker**:
The name for the deletion of a document's S3 object and metadata file by the scope run, when the Source no longer lists the document. No marker object exists. Old indexed passages can still appear in answers until a Knowledge Base ingestion job of that source ends `COMPLETE`.
For urgent removal, use the [withdrawal procedure][runbook-withdrawn].
_Avoid_: tombstone, soft delete, deletion flag

**Held-back document**:
A document that an Import does not send to the index (`heldBack` in the code). Causes: its metadata is too large for the Knowledge Base, it is not UTF-8, its metadata file is malformed, or it failed to read in 3 runs. A body has no size cap. The importer reads a document held back after 3 failed reads (`unread-3-runs`) again on every import. It reads a document held back for any other reason again only when its source version changes. Alarm and metric names also say "HeldBack".
_Avoid_: quarantine, quarantined document

**Import completeness**:
Whether an Import read every document that the Source listed (`importComplete` in the index request). An incomplete Import keeps what it could not read and must not move the Last complete sync.
_Avoid_: partial sync, export completeness

**Last complete sync**:
The time when the system last captured 1 Source completely and its Ingestion job ended with no failed documents. A run that held back documents still records it, marked Partial. It is not the time of the last attempt.
_Avoid_: source watermark, watermark, last sync time, last run timestamp

**Source lock**:
A record in the system state table that names the 1 run that may work on 1 Source, so that no other run works on that Source at the same time. It has a fixed expiry. The next schedule takes over only after the holder run ended and the recovery is safe.
_Avoid_: lease, hold, mutex, single-flight

**Skip**:
A run leaves 1 Source alone because another run has its Source lock, or because an indexing job of that Source is still active or its state could not be read. A Skip is not a failure.
_Avoid_: conflict, locked failure

**Run**:
1 start of 1 Sync machine: an import workflow run (1 Source) or an index workflow run.
_Avoid_: execution (except in AWS Step Functions text), sync run, job (an Ingestion job is a Knowledge Base step)

**Index age**:
The time since the oldest Last complete sync over all Sources. Every Answer and Refusal shows it.
_Avoid_: freshness (for the Index age; the topic name is fine), last updated

**Page edit date**:
The day a source page was last edited (the `modified_at` metadata). The answer prompt shows it as "last updated" next to each passage. It is not the Index age and not the date a rule took effect.
_Avoid_: index age (for the page edit date), freshness

**Stale**:
The Index age is unknown or over the warning limit. The system still answers, with a warning.
_Avoid_: expired (for the Index age)

**Partial**:
A Source has a held-back document, or a project or space it could not read. The system still answers, with a warning.
_Avoid_: degraded

**Rate limit**:
The most calls per minute that the Imports of 1 Source make together (`requestsPerMinute`, shared by its concurrent imports).
_Avoid_: pacer

### Retrieval

**Knowledge Base**:
The Amazon Bedrock service that cuts documents into Chunks, turns them into embeddings and stores them in the index. An embedding is a list of numbers that stands for the meaning of a text.
_Avoid_: KB (in prose), vector store

**Index**:
The searchable store of Chunks that the Knowledge Base fills.
_Avoid_: vector store, database

**Chunk**:
A piece of 1 document, as the Knowledge Base stores it in the index.
_Avoid_: segment, batch

**Passage**:
A Chunk that a search returned for 1 Question.
_Avoid_: result, hit, chunk (when you mean a returned one)

**Hybrid search**:
1 search that combines a keyword search and a meaning search and merges the 2 rankings.
_Avoid_: keyword mode, BM25 mode

**Evidence**:
The Passages that back 1 Answer, with the Citations that point into them. It holds no generated text.
_Avoid_: context, chunks, results, sources

**Identifier**:
An exact string that names a thing, for example a Jira-style key, an error code, a feature-flag name, a route, or a service or repo name. Hybrid search finds documents that contain it; there is no separate lookup.
_Avoid_: exact index, exact match, related link (retired terms)

### Answering

**Question**:
What a User asks the system: the text and, for a follow-up, the session id of the Conversation.
_Avoid_: query (except in technical names such as `POST /query`), request (for the Question; an HTTP request is fine), prompt (for the Question; the model prompt is fine), tier, lane, route (for the path a Question takes; an API route is fine)

**Answer**:
A generated reply that the Evidence supports.

**Citation**:
A link from a part of an Answer to the Passage that supports it.
_Avoid_: reference, source link, footnote

**Guardrail**:
The check that blocks a harmful Question or Answer and hides personal data in an Answer. A blocked Question gets a Refusal with a block message.
_Avoid_: content filter, safety filter, PII filter (use "guardrail" for this check only)

**Answer policy**:
The 1 check that every Answer passes before it is released. It resolves the Citations, runs the Grounding check and the Non-answer check, and returns an Answer or a Refusal.

**Grounding**:
The check that the Evidence supports an Answer. The check only lets the Answer through or refuses it; it never changes it.
_Avoid_: hallucination check, fact-check

**Non-answer check**:
The check after Grounding that the reply really answers the Question. A reply such as "I couldn't find this" passes Grounding but fails this check, and becomes a Refusal.
_Avoid_: answerability judge, answerability check, judge

**Refusal**:
The reply "I couldn't find an answer to this in the docs", given when the Evidence is not enough. A reply that the Non-answer check finds is not an answer shows the model's own reply instead, still counted as refused. A guardrail block shows "I can't help with this request."
_Avoid_: fallback, error, no-answer

**Agentic loop**:
An answer path where a model decides by itself to search again, 1 or more times, before it answers. HIBA has none.
_Avoid_: multi-hop search, agent loop

**Conversation**:
The Questions and Answers in 1 chat thread. A follow-up Question can build on earlier turns. The system forgets a Conversation after a short time.
_Avoid_: session (except in "session id"), chat history, memory, thread

**Feedback**:
A thumbs up or down, with an optional comment, that a user gives on 1 Answer. A thumbs down can also carry 1 optional category.
_Avoid_: rating, review, vote

**Audit record**:
The record of 1 Question that the Owner can read: what was asked, what the system did, and why. It holds no answer text.
_Avoid_: audit log (that is where the records are kept), trace, log line

**Trace id**:
The id of 1 Audit record. The chat UI sends it with Feedback, so the Feedback links to the Question it is about.
_Avoid_: trace (bare), request id

**Session id**:
The id of 1 Conversation.
_Avoid_: sealed token

### Access

**Backstage**:
The company's documentation website. Employees open the HIBA chat inside it.
_Avoid_: developer portal

**Chat UI**:
A screen where a user asks Questions and reads Answers: the Backstage chat widget. It only shows what the system returns.
_Avoid_: surface, chat app, leg, frontend (the code folder)

**Backstage backend**:
The server part of the Backstage plugin. It forwards each Question and adds the shared secret when configured.
_Avoid_: proxy, BFF

### Stopping the system

**Spend stop**:
A stop that makes the system refuse every Question because spend is too high. The Budget watcher sets it, or a person sets it by hand; only a person clears it.
_Avoid_: kill switch, emergency stop, circuit breaker

**Cost guard**:
The code that counts each Question against the Daily question cap and checks the Spend stop, before any model call.

**Budget watcher**:
The automatic check that sets the Spend stop when the monthly budget is used up.
_Avoid_: circuit breaker, breaker

### Cost and evaluation

**MVP**:
The first version of the system, open to every employee. More features come after it. There is no later release stage that it must pass.
_Avoid_: pilot, trial, experimental trial, general use, rollout

**Daily question cap**:
The most Questions that the whole organisation can ask in 1 day. Each Question that the system tries to answer counts once, also a retry, and also when it ends in a Refusal.
_Avoid_: reservation, quota, query budget, credit

**Quick check**:
A short script that a person runs after a deploy. It asks a few real Questions to see that answers and refusals look right. It does not replace an Evaluation.
_Avoid_: smoke test, sanity check

**Evaluation set**:
Questions from the real Corpus with known good Answers.
_Avoid_: golden set, test cases

**Evaluation**:
A run of the Evaluation set against the system, with each Answer scored. It measures quality.
_Avoid_: eval harness, eval (bare), launch gate, Gate 2, general-use gate

**Pass mark**:
The lowest score that 1 category of the Evaluation set must reach.
_Avoid_: bar, threshold, gate

**Eval judge**:
A model that scores an Answer during an Evaluation.
_Avoid_: judge (bare), grader

[runbook-withdrawn]: docs/operations.md#withdrawn-content
[decision-log]: docs/decision-log.md
[domain-model]: docs/domain-model.md
