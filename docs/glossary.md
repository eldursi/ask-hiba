# Glossary

HIBA (Home of Intelligent Business Answers) answers employees' Questions from the GitLab and Confluence pages configured for import: it finds the relevant passages first and then writes an Answer from them (retrieval-augmented generation, RAG).

## The product and the people

In order to say who does what, we name the system and each role around it. One person can hold several of these roles.

<a id="hiba"></a>
??? note "HIBA: the name of the system, as Users see it"

    HIBA is the name of the system, as Users see it.

    Employees open the HIBA chat inside Backstage, and each reply is an Answer or a Refusal. Code identifiers and AWS resource names use `rag-system` and `Rag*`, not HIBA.

<a id="user"></a>
??? note "User: an employee who asks Questions"

    A User is an employee who asks Questions, through a chat UI or another Caller.

    Software that asks on behalf of a User is a Caller.

<a id="caller"></a>
??? note "Caller: software that sends Questions to the system for a User"

    A Caller is software that sends Questions to the system for a User.

    The Callers are the Backstage backend, the Evaluation, the Quick check and the `ask-hiba` agent skill.

<a id="owner"></a>
??? note "Owner: the role that decides, configures, deploys and operates HIBA"

    The Owner decides scope, cost limits, accepted risks and terms, configures and deploys HIBA in the company account, reads the alarm emails, and runs the operational procedures (for example when to clear the Spend stop).

    Separate people named in Prepare handle steps that need rights the Owner does not hold (such as AWS admin actions, source tokens or Backstage setup).

<a id="content-owner"></a>
??? note "Content owner: the person responsible for the pages of one project or space"

    A Content owner is the person responsible for the pages of one GitLab project or Confluence space.

<a id="developer"></a>
??? note "Developer: the role that changes this repository"

    The Developer is the role that changes this repository: code, tests and docs.

<a id="backstage-owner"></a>
??? note "Backstage owner: the person who runs Backstage"

    The Backstage owner is the person who runs Backstage, the company's documentation website.

    The Backstage owner installs the HIBA plugins, the chat widget and the Backstage backend, described under Backstage and the chat.

## Ingestion and answering

The system has 2 parts: Ingestion copies and indexes the documents, and Answering answers each Question from that index.

<a id="ingestion"></a>
??? note "Ingestion: copies the configured documents into the Corpus bucket and keeps the index current"

    Ingestion is the part of the system that copies the documents of the configured projects and spaces into the Corpus bucket and keeps the index up to date.

    Ingestion runs the Sync of each Source.

<a id="answering"></a>
??? note "Answering: takes a Question and returns an Answer or a Refusal"

    Answering is the part of the system that takes a Question, finds Passages, and returns an Answer or a Refusal.


## Sources and the corpus

In order to control what HIBA can answer from, we name where the documents come from, which of them we import and where we keep them.

<a id="source"></a>
??? note "Source: a system that documents come from, GitLab or Confluence"

    A Source is a system that documents come from: GitLab or Confluence.

    Every Source runs the same import loop, the Scope run, through its own adapter.

<a id="source-eligibility"></a>
??? note "Source Eligibility: the rule that a source must be readable by every employee"

    Source Eligibility is the rule that a GitLab project or Confluence space must be readable by every employee before it enters the Corpus.

<a id="allowlist"></a>
??? note "Allowlist: the GitLab projects and Confluence spaces configured for import"

    The Allowlist is the list of GitLab projects and Confluence spaces configured for import.

    We set it in the deployment settings; the [configuration reference](deploy/configuration-reference.md) lists the keys.

<a id="corpus"></a>
??? note "Corpus: all the documents that the system indexes and can answer from"

    The Corpus is all the documents that the system indexes and can answer from. Everyone with access to Backstage can read them.

    The Corpus is kept in the Corpus bucket.

    HIBA answers from the Corpus.

<a id="corpus-bucket"></a>
??? note "Corpus bucket: the S3 bucket that holds the Corpus and the state files"

    The Corpus bucket is the S3 bucket that holds the Corpus, a Metadata file per document, and the state files of the Sync State.

    We can rebuild the index from it.

<a id="metadata-file"></a>
??? note "Metadata file: a small file next to a document that holds its metadata"

    A Metadata file is a small file next to one document in the Corpus bucket that holds that document's metadata.


## How a sync works

In order to keep the index in line with the pages, a Sync imports the changed documents of each Source and then indexes them, and these terms name its steps.

<a id="sync"></a>
??? note "Sync: one refresh of the Corpus: an Import, then an Ingestion job"

    A Sync is one refresh of the Corpus: an Import, then an Ingestion job, the index run. A Sync touches only documents that are new, changed or removed.

    The 2 Sync machines run it, ImportSource for the Import and IndexSource for the Ingestion job.

<a id="run"></a>
??? note "Run: one start of one Sync machine"

    A Run is one start of one Sync machine: an import workflow run for one Source, or an index workflow run.

    The Source lock names the one Run that can work on a Source.

<a id="sync-machine"></a>
??? note "Sync machine: one of the 2 workflows that run a Sync"

    A Sync machine is one of the 2 workflows that run a Sync. The import workflow, ImportSource, runs the Import of one Source, and the index workflow, IndexSource, runs one Ingestion job for each Index request.

    Both are workflows in AWS Step Functions, the AWS service that runs a workflow step by step; each Run is one execution of such a workflow.

<a id="import"></a>
??? note "Import: the step that copies changed documents into the Corpus bucket"

    An Import is the step that copies changed documents from a Source into the Corpus bucket.

    ImportSource runs it, and the importer Lambda, the function that copies documents, writes only the changed documents.

    When the import is usable, ImportSource sends an Index request after its last write.

<a id="scope-run"></a>
??? note "Scope run: the shared import loop for one project or space"

    A Scope run is the shared import loop for one GitLab project or one Confluence space.

    Every Source runs the same loop through its own adapter, and the loop keeps a State file for each project or space.

<a id="importer-call"></a>
??? note "Importer call: one call of the importer Lambda for one project or space"

    An Importer call is one call of the importer Lambda for one GitLab project or Confluence space.

    The Owner mark names the Importer call that can write that project or space now.

<a id="index-request"></a>
??? note "Index request: the SQS message that a usable import sends last"

    An Index request is the SQS message that a usable import sends last, after all its writes.

    It starts the Ingestion job of that Source.

<a id="ingestion-job"></a>
??? note "Ingestion job: the step where the Knowledge Base updates the index"

    An Ingestion job is the step where the Knowledge Base reads the Corpus bucket and updates the index.

    IndexSource starts it.

<a id="source-lock"></a>
??? note "Source lock: a record that lets only one Run work on a Source at a time"

    A Source lock is a record in the system state table, a DynamoDB table that holds the system's state, that names the one Run that can work on one Source, so that no other Run works on that Source at the same time.

    The lock has a fixed expiry.

    The next scheduled Run takes over once the Run that holds the lock has ended and its work can be resumed without losing data.

<a id="skip"></a>
??? note "Skip: when a Run leaves one Source alone"

    A Skip is when a Run leaves one Source alone, because another Run has its Source lock, or because an Ingestion job of that Source is still active or its state could not be read.

    A Skip is not a failure.

<a id="child-execution"></a>
??? note "Child execution: the execution that imports one project or space"

    A Child execution is the execution that ImportSource starts for each GitLab project or Confluence space, through its Distributed Map state `ImportProjectsOrSpaces`.

    It calls the importer Lambda until it gets a final answer, and it always ends in a Succeed state, even when its answer is Unsafe, so the AWS console shows every child as succeeded.

<a id="unsafe"></a>
??? note "Unsafe: the answer of a Child execution after which an Importer call may still be writing"

    Unsafe is the status that a Child execution returns when it ends without a valid final answer, for example after an importer error or an answer outside the protocol. A cleanup that ends with a deferred scope, a failed Map Run and a cleanup error have the same meaning for the whole import.

    Because an Importer call may still be writing, ImportSource does not release the Source lock at once. It marks the lock as draining, waits for the Drain, and then releases the lock.

<a id="drain"></a>
??? note "Drain: the wait of 960 s that lets an Importer call that is still writing end"

    The Drain is the wait of 960 s (`WaitForDrain`) after ImportSource marks the Source lock as draining. While the lock is marked, no new Importer call can start.

    When the wait ends, no earlier call can still write, so ImportSource releases the lock.

<a id="rate-limit"></a>
??? note "Rate limit: the most calls per minute that the Imports of one Source make"

    The Rate limit is the most calls per minute that the Imports of one Source make together (`requestsPerMinute`, shared by its concurrent imports).

## What a sync records

In order to ask each Source only for what changed and to know how complete the index is, a Sync records what it saw and what it held back.

<a id="sync-state"></a>
??? note "Sync State: the record of what one Source looked like at its last Import"

    The Sync State is the record of what one Source looked like at its last Import, so the next Import asks only for what changed.

    It is kept as one State file per project or space.

    The Corpus bucket keeps the State files next to the documents.

<a id="state-file"></a>
??? note "State file: the JSON file per project or space that holds paths, ids and hashes"

    A State file is the one JSON file per project or space in the Corpus bucket. It holds paths, ids and hashes, never document text.

    It holds the cursor, the Version identity, SHA-256 and ETag of each stored object, the held-back and failure records, a paused listing, the Owner mark and the keys of the batch that is writing now. The [domain model][domain-model] names each field.

    The next Importer call resumes from it.

<a id="owner-mark"></a>
??? note "Owner mark: the field that names the Importer call that can write a project or space"

    The Owner mark is the field in a State file (`ownerMark` in the code) that names the Importer call that can write that project or space now, and the time after which another call can take over.

    It is kept in the State file of each project or space.

    It is not the Source lock, which covers the whole Source.

<a id="version-identity"></a>
??? note "Version identity: the value that names one real version of one document"

    The Version identity is the value that names one real version of one document, also called the change token.

    For GitLab it is the blob id, and for Confluence it is the page version with the `deprecated` label flag and a short hash of the title.

    A new value means the document changed.

<a id="removal-marker"></a>
??? note "Removal marker: our name for deleting a document the Source no longer lists"

    A Removal marker is our name for the deletion of a document's S3 object and Metadata file by the Scope run, when the Source no longer lists the document. No marker object exists.

    The Scope run deletes the object and its Metadata file from the Corpus bucket.

    Old indexed passages can still appear in answers until a Knowledge Base ingestion job of that Source ends `COMPLETE`. For an urgent removal, use the [withdrawal procedure][runbook-withdrawn].

<a id="held-back-document"></a>
??? note "Held-back document: a document that an Import does not send to the index"

    A Held-back document is a document that an Import does not send to the index (`heldBack` in the code). The causes are that its metadata is too large for the Knowledge Base, it is not UTF-8, its Metadata file is malformed, or it failed to read in 3 runs. A body has no size cap.

    The importer reads a document held back after 3 failed reads (`unread-3-runs`) again on every import. It reads a document held back for any other reason again only when its source version changes.

    A held-back document marks the Last complete sync of its Source Partial.

<a id="import-completeness"></a>
??? note "Import completeness: whether an Import read every document the Source listed"

    Import completeness is whether an Import read every document that the Source listed (`importComplete` in the Index request).

    An incomplete Import keeps what it could not read and must not move the Last complete sync.

<a id="last-complete-sync"></a>
??? note "Last complete sync: when a Source was last captured completely and indexed without failures"

    The Last complete sync is the time when the system last captured one Source completely and its Ingestion job ended with no failed documents. It is not the time of the last attempt.

    A Run that held back documents still records it, marked Partial.

    We work out the Index age from it.

## Index age and warnings

In order to tell readers how up to date the answers are, every reply carries the Index age and, when it applies, a warning.

<a id="index-age"></a>
??? note "Index age: the time since the oldest Last complete sync over all Sources"

    The Index age is the time since the oldest Last complete sync over all Sources.

    Every Answer and Refusal shows it.

<a id="page-edit-date"></a>
??? note "Page edit date: the day a source page was last edited"

    The Page edit date is the day a source page was last edited (`modified_at` in the Metadata file).

    The answer prompt shows it as "last updated" next to each passage. It is not the Index age and not the date a rule took effect.

<a id="stale"></a>
??? note "Stale: the Index age is unknown or over the warning limit"

    Stale means the Index age is unknown or over the warning limit.

    The warning limit is configurable, and the [configuration reference](deploy/configuration-reference.md#optional-context-keys) gives its default.

    The system still answers, with a warning.

<a id="partial"></a>
??? note "Partial: a Source has a held-back document or a project or space it could not read"

    Partial means a Source has a held-back document, or a project or space it could not read.

    The Last complete sync of that Source records it.

    The system still answers, with a warning.

## Search

In order to find the passages that answer a Question, the Knowledge Base builds a searchable index, and Answering searches it.

<a id="knowledge-base"></a>
??? note "Knowledge Base: the Amazon Bedrock service that cuts documents into Chunks and stores them"

    The Knowledge Base is the Amazon Bedrock service that cuts documents into Chunks, turns them into embeddings and stores them in the index. An embedding is a list of numbers that stands for the meaning of a text.

    It works at ingestion, in each Ingestion job.

<a id="index"></a>
??? note "Index: the searchable store of Chunks that the Knowledge Base fills"

    The Index is the searchable store of Chunks that the Knowledge Base fills.

    It is kept in S3 Vectors.

<a id="chunk"></a>
??? note "Chunk: a piece of one document, as the Knowledge Base stores it"

    A Chunk is a piece of one document, as the Knowledge Base stores it in the index.

    A Chunk that a search returns is a Passage.

<a id="passage"></a>
??? note "Passage: a Chunk that a search returned for one Question"

    A Passage is a Chunk that a search returned for one Question.

    It holds the text and the details of its page, so the Answer can cite it.

<a id="hybrid-search"></a>
??? note "Hybrid search: one search that combines keyword and meaning search"

    Hybrid search is one search that combines a keyword search and a meaning search and merges the 2 rankings.

    It finds an Identifier in the page text.

<a id="evidence"></a>
??? note "Evidence: the Passages that back one Answer, with the Citations"

    The Evidence is the Passages that back one Answer, with the Citations that point into them. It holds no generated text.

<a id="identifier"></a>
??? note "Identifier: an exact string that names a thing, such as an error code or a repo name"

    An Identifier is an exact string that names a thing, for example a Jira-style key, an error code, a feature-flag name, a route, or a service or repo name.

    Hybrid search finds documents that contain it, and there is no separate lookup.

## Answers and refusals

In order to release only answers that the pages support, the model writes a Draft, and the Answer policy turns it into an Answer or a Refusal.

<a id="question"></a>
??? note "Question: what a User asks the system"

    A Question is what a User asks the system: the text and, for a follow-up, the session id of the Conversation.

<a id="draft"></a>
??? note "Draft: the generated text before the Answer policy checks it"

    A Draft is the generated text, its Evidence and its steps, before the Answer policy checks it.

    The Answer policy turns the Draft into an Answer.

<a id="answer"></a>
??? note "Answer: a generated reply that the Evidence supports"

    An Answer is a generated reply that the Evidence supports.

    The Answer policy releases it.

<a id="citation"></a>
??? note "Citation: a link from a part of an Answer to the supporting Passage"

    A Citation is a link from a part of an Answer to the Passage that supports it.

<a id="guardrail"></a>
??? note "Guardrail: blocks a harmful Question or Answer and hides personal data"

    The Guardrail is the input-output Bedrock Guardrail on the model call that blocks a harmful Question or Answer and hides personal data in an Answer. It is separate from Grounding, which runs afterwards in the Answer policy.

    A blocked Question gets a Refusal with a block message.

<a id="answer-policy"></a>
??? note "Answer policy: the one check that every Answer passes before release"

    The Answer policy is the one check that every Answer passes before it is released.

    It resolves the Citations, runs the Grounding check and the Non-answer check, and returns an Answer or a Refusal.

    Every answer path ends in it.

<a id="grounding"></a>
??? note "Grounding: the check that the Evidence supports an Answer"

    Grounding is the check in the Answer policy (using a separate Amazon Bedrock Guardrails contextual grounding check) that the Evidence supports an Answer.

    The check only lets the Answer through or refuses it, and it never changes it.

<a id="non-answer-check"></a>
??? note "Non-answer check: the check that the reply really answers the Question"

    The Non-answer check is the check after Grounding that the reply really answers the Question.

    Whether it runs is a setting (`nonAnswerCheck`); see the [configuration reference](deploy/configuration-reference.md).

    A reply such as "I couldn't find this" passes Grounding but fails this check, and becomes a Refusal.

<a id="refusal"></a>
??? note "Refusal: the reply given when the Evidence is not enough"

    A Refusal is the reply "I couldn't find an answer to this in the docs", given when the Evidence is not enough.

    A reply that the Non-answer check finds is not an answer shows the model's own reply instead, still counted as refused, and a guardrail block shows "I can't help with this request."

<a id="agentic-loop"></a>
??? note "Agentic loop: an answer path where a model decides by itself to search again"

    An agentic loop is an answer path where a model decides by itself to search again, one or more times, before it answers.

    HIBA has none.

## Conversations, feedback and audit

In order to let a User ask follow-ups, rate answers and let us look back at what happened, the system keeps conversations, feedback and an audit record.

<a id="conversation"></a>
??? note "Conversation: the Questions and Answers in one chat thread"

    A Conversation is the Questions and Answers in one chat thread.

    The system keeps the latest questions and answers of each Conversation in a database table. The number of questions and answers we keep is a setting (`conversationWindowTurns`); see the [configuration reference](deploy/configuration-reference.md).

    A follow-up Question can build on earlier questions and answers. The system forgets a Conversation after a short time.

<a id="session-id"></a>
??? note "Session id: the id of one Conversation"

    A Session id is the id of one Conversation.

    A follow-up Question carries the Session id of its Conversation.

<a id="feedback"></a>
??? note "Feedback: a thumbs up or down that a User gives on one Answer"

    Feedback is a thumbs up or down, with an optional comment, that a User gives on one Answer. A thumbs down can also carry one optional category.

<a id="audit-record"></a>
??? note "Audit record: the record of one Question that the Owner can read"

    An Audit record is the record of one Question that the Owner can read: what was asked, what the system did, and why. It holds no answer text.

<a id="trace-id"></a>
??? note "Trace id: the id of one Audit record"

    A Trace id is the id of one Audit record.

    The chat UI sends it with Feedback, so the Feedback links to the Question it is about.

## Backstage and the chat

In order to give employees one place to ask, the chat runs inside Backstage as a plugin.

<a id="backstage"></a>
??? note "Backstage: the company's documentation website"

    Backstage is the company's documentation website.

    Employees open the HIBA chat inside it.

<a id="chat-ui"></a>
??? note "Chat UI: a screen where a User asks Questions and reads Answers"

    A Chat UI is a screen where a User asks Questions and reads Answers: the Backstage chat widget.

    It only shows what the system returns.

<a id="backstage-backend"></a>
??? note "Backstage backend: the server part of the Backstage plugin"

    The Backstage backend is the server part of the Backstage plugin.

    It forwards each Question and adds the shared secret header when configured.

## Cost limits

In order to keep the cost of HIBA within the budget, we limit the questions each day and stop spending when the monthly budget is used up.

<a id="daily-question-cap"></a>
??? note "Daily question cap: the most Questions that the whole organisation can ask in one day"

    The Daily question cap is the most Questions that the whole organisation can ask in one day.

    Each Question that the system tries to answer counts once, also a retry, and also when it ends in a Refusal.

<a id="cost-guard"></a>
??? note "Cost guard: counts each Question against the cap and checks the Spend stop"

    The Cost guard is the code that counts each Question against the Daily question cap and checks the Spend stop.

    It reads and updates items in the system state table.

    It runs before any model call.

<a id="budget-watcher"></a>
??? note "Budget watcher: sets the Spend stop when the monthly budget is used up"

    The Budget watcher is the automatic check that sets the Spend stop when the monthly budget is used up.

<a id="spend-stop"></a>
??? note "Spend stop: makes the system refuse every Question until a person clears it"

    A Spend stop is a stop that makes the system refuse every Question because spend is too high.

    The Budget watcher sets it, or a person sets it by hand.

    Only a person clears it.

## Release and evaluation

In order to know that answers are good enough to release, we check the system after a deploy and score it against known Questions.

<a id="mvp"></a>
??? note "MVP: the first version of the system"

    The MVP is the first version of the system.

    It is open to every employee.

    More features come after it. There is no later release stage that it must pass.

<a id="quick-check"></a>
??? note "Quick check: a short script that a person runs after a deploy"

    A Quick check is a short script that a person runs after a deploy.

    It asks a few real Questions to see that answers and refusals look right.

    It does not replace an Evaluation.

<a id="evaluation-set"></a>
??? note "Evaluation set: Questions from the real Corpus with known good Answers"

    An Evaluation set is a set of Questions from the real Corpus with known good Answers.

    An Evaluation runs it against the system.

<a id="evaluation"></a>
??? note "Evaluation: a run of the Evaluation set with each Answer scored"

    An Evaluation is a run of the Evaluation set against the system, with each Answer scored.

    It measures quality.

<a id="pass-mark"></a>
??? note "Pass mark: the lowest score that one Evaluation category must reach"

    A Pass mark is the lowest score that one category of the Evaluation set must reach.

<a id="eval-judge"></a>
??? note "Eval judge: a model that scores an Answer during an Evaluation"

    An Eval judge is a model that scores an Answer during an Evaluation.

    An Evaluation uses its scores to measure quality.

[runbook-withdrawn]: operations.md#withdrawn-content
[domain-model]: domain-model.md
