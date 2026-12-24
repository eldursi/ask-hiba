# Glossary

HIBA (Home of Intelligent Business Answers) answers employees' Questions from the GitLab and Confluence pages configured for import: it finds the relevant passages first and then writes an Answer from them (retrieval-augmented generation, RAG).

## The product and the people

<a id="hiba"></a>
??? note "HIBA: the name of the system, as Users see it"

    Employees open the HIBA chat inside Backstage, and each reply is an Answer or a Refusal. Code identifiers and AWS resource names use `ask-hiba` and `AskHiba*`, not HIBA.

<a id="user"></a>
??? note "User: an employee who asks Questions"

    Software that asks on behalf of a User is a Caller.

<a id="caller"></a>
??? note "Caller: software that sends Questions to the system for a User"

    The Callers are the Backstage backend, the Evaluation, the Quick check and the `ask-hiba` agent skill.

<a id="owner"></a>
??? note "Owner: the role that decides, configures, deploys and operates HIBA"

    The Owner decides scope, cost limits, accepted risks and terms, configures and deploys HIBA in the production account, reads the alarm emails, and runs the operational procedures (for example when to clear the Spend stop).

    Separate people named in Prepare handle steps that need rights the Owner does not hold (such as AWS admin actions, source tokens or Backstage setup).

<a id="content-owner"></a>
??? note "Content owner: the person responsible for the pages of one project or space"

    The project is a GitLab project and the space a Confluence space.

<a id="developer"></a>
??? note "Developer: the role that changes this repository"

    A Developer changes code, tests and docs.

<a id="backstage-owner"></a>
??? note "Backstage owner: the person who runs Backstage"

    The Backstage owner installs the HIBA plugins, the chat widget and the Backstage backend.

## Ingestion and answering

<a id="ingestion"></a>
??? note "Ingestion: copies the configured documents into the Corpus bucket and keeps the index current"

    Ingestion runs the Sync of each Source.

<a id="answering"></a>
??? note "Answering: takes a Question and returns an Answer or a Refusal"

    It finds Passages for the Question.


## Sources and the corpus

<a id="source"></a>
??? note "Source: a system that documents come from, GitLab or Confluence"

    Every Source runs the same import loop, the Scope run, through its own adapter.

<a id="allowlist"></a>
??? note "Allowlist: the GitLab projects and Confluence spaces configured for import"

    We set it in the deployment settings; the [configuration reference](deploy/configuration-reference.md) lists the keys.

<a id="corpus"></a>
??? note "Corpus: all the documents that the system indexes and can answer from"

    Everyone with access to Backstage can read these documents.

    HIBA answers from it.

<a id="corpus-bucket"></a>
??? note "Corpus bucket: the S3 bucket that holds the Corpus and the state files"

    It holds a Metadata file per document and the state files of the Sync State. We can rebuild the index from it.

<a id="metadata-file"></a>
??? note "Metadata file: a small file next to a document that holds its metadata"

    It sits in the Corpus bucket next to the document it describes.

## How a sync works

<a id="sync"></a>
??? note "Sync: one refresh of the Corpus: an Import, then an Ingestion job"

    The Ingestion job is the index run. A Sync touches only documents that are new, changed or removed. The 2 Sync machines run it, ImportSource for the Import and IndexSource for the Ingestion job.

<a id="run"></a>
??? note "Run: one start of one Sync machine"

    The Source lock names the one Run that can work on a Source.

<a id="sync-machine"></a>
??? note "Sync machine: one of the 2 workflows that run a Sync"

    ImportSource runs the Import of one Source, and IndexSource runs one Ingestion job for each Index request. Both are workflows in AWS Step Functions, the AWS service that runs a workflow step by step; each Run is one execution of such a workflow.

<a id="import"></a>
??? note "Import: the step that copies changed documents into the Corpus bucket"

    ImportSource runs it, and the importer Lambda, the function that copies documents, writes only the changed documents.

    When the import is usable, ImportSource sends an Index request after its last write.

<a id="scope-run"></a>
??? note "Scope run: the shared import loop for one project or space"

    Every Source runs the same loop through its own adapter, and the loop keeps a State file for each project or space.

<a id="importer-call"></a>
??? note "Importer call: one call of the importer Lambda for one project or space"

    The Owner mark names the Importer call that can write that project or space now.

<a id="index-request"></a>
??? note "Index request: the SQS message that a usable import sends last"

    It starts the Ingestion job of that Source.

<a id="ingestion-job"></a>
??? note "Ingestion job: the step where the Knowledge Base updates the index"

    IndexSource starts it.

<a id="source-lock"></a>
??? note "Source lock: a record that lets only one Run work on a Source at a time"

    The record is in `FreshnessTable`, a DynamoDB table that holds the system's state, and names the one Run that can work on the Source. The lock has a fixed expiry. The next scheduled Run takes over once the Run that holds the lock has ended and its work can be resumed without losing data.

<a id="skip"></a>
??? note "Skip: when a Run leaves one Source alone"

    The cause is that another Run has the Source lock, an Ingestion job of that Source is still active, or its state could not be read. A Skip is not a failure.

<a id="child-execution"></a>
??? note "Child execution: the execution that imports one project or space"

    ImportSource starts it for each GitLab project or Confluence space, through its Distributed Map state `ImportProjectsOrSpaces`. It calls the importer Lambda until it gets a final answer, and it always ends in a Succeed state, even when its answer is Unsafe, so the AWS console shows every child as succeeded.

<a id="unsafe"></a>
??? note "Unsafe: the answer of a Child execution after which an Importer call may still be writing"

    A Child execution returns it when it ends without a valid final answer, for example after an importer error or an answer outside the protocol. A cleanup that ends with a deferred scope, a failed Map Run and a cleanup error have the same meaning for the whole import. Because an Importer call may still be writing, ImportSource does not release the Source lock at once. It marks the lock as draining, waits for the Drain, and then releases the lock.

<a id="drain"></a>
??? note "Drain: the wait of 960 s that lets an Importer call that is still writing end"

    ImportSource waits (`WaitForDrain`) after it marks the Source lock as draining, and no new Importer call can start meanwhile. When the wait ends, no earlier call can still write, so ImportSource releases the lock.

<a id="rate-limit"></a>
??? note "Rate limit: the most calls per minute that the Imports of one Source make"

    The setting is `requestsPerMinute`, shared by the concurrent imports of the Source.

## What a sync records

<a id="sync-state"></a>
??? note "Sync State: the record of what one Source looked like at its last Import"

    The next Import asks only for what changed. It is kept as one State file per project or space, next to the documents in the Corpus bucket.

<a id="state-file"></a>
??? note "State file: the JSON file per project or space that holds paths, ids and hashes"

    It holds no document text. The [Sync reference](system/sync-reference.md#what-the-file-holds) lists what the file holds. The next Importer call resumes from it.

<a id="owner-mark"></a>
??? note "Owner mark: the field that names the Importer call that can write a project or space"

    It is the field `ownerMark` in the State file, with the time after which another call can take over. It is not the Source lock, which covers the whole Source.

<a id="version-identity"></a>
??? note "Version identity: the value that names one real version of one document"

    Also called the change token. For GitLab it is the blob id, and for Confluence it is the page version with the `deprecated` label flag and a short hash of the title.

    A new value means the document changed.

<a id="removal-marker"></a>
??? note "Removal marker: our name for deleting a document the Source no longer lists"

    No marker object exists: the Scope run deletes the document's object and Metadata file from the Corpus bucket.

    Old indexed passages can still appear in answers until a Knowledge Base ingestion job of that Source ends `COMPLETE`. For an urgent removal, use the [withdrawal procedure][runbook-withdrawn].

<a id="held-back-document"></a>
??? note "Held-back document: a document that an Import does not send to the index"

    The code field is `heldBack`. The causes are that its metadata is too large for the Knowledge Base, it is not UTF-8, its Metadata file is malformed, or it could not be read in 3 runs. A body has no size cap.

    The importer reads a document held back after 3 failed reads (`unread-3-runs`) again on every import. It reads a document held back for any other reason again only when its source version changes.

    A held-back document marks the Last complete sync of its Source Partial.

<a id="import-completeness"></a>
??? note "Import completeness: whether an Import read every document the Source listed"

    The Index request carries it as `importComplete`. An incomplete Import keeps what it could not read and must not move the Last complete sync.

<a id="last-complete-sync"></a>
??? note "Last complete sync: when a Source was last captured completely and indexed without failures"

    It is the time when the system last captured the Source completely and its Ingestion job ended with no failed documents, not the time of the last attempt. A Run that held back documents still records it, marked Partial. We work out the Index age from it.

<a id="freshnesstable"></a>
??? note "`FreshnessTable`: the DynamoDB table with the Source locks, the sync records, the daily counter and the Spend stop"

    It holds the Source locks (`lock#<source>`), the sync records with the Last complete sync of each Source (`source#<source>`), the question counter of each day (`count#<date>`) and the Spend stop (`spend-stop`). `ConversationTable` and `FeedbackTable` are the other 2 tables.

## Index age and warnings

<a id="index-age"></a>
??? note "Index age: the time since the oldest Last complete sync over all Sources"

    Every Answer and Refusal shows it.

<a id="page-edit-date"></a>
??? note "Page edit date: the day a source page was last edited"

    The Metadata file holds it as `modified_at`. The answer prompt shows it as "last updated" next to each passage. It is not the Index age and not the date a rule took effect.

<a id="stale"></a>
??? note "Stale: the Index age is unknown or over the warning limit"

    The warning limit is configurable, and the [configuration reference](deploy/configuration-reference.md#optional-context-keys) gives its default.

    The system still answers, with a warning.

<a id="partial"></a>
??? note "Partial: a Source has a held-back document or a project or space it could not read"

    The Last complete sync of that Source records it.

    The system still answers, with a warning.

## Search

<a id="knowledge-base"></a>
??? note "Knowledge Base: the Amazon Bedrock service that cuts documents into Chunks and stores them"

    It turns the Chunks into embeddings, lists of numbers that stand for the meaning of a text, and stores them in the index. It works in each Ingestion job.

<a id="index"></a>
??? note "Index: the searchable store of Chunks that the Knowledge Base fills"

    It is kept in S3 Vectors.

<a id="chunk"></a>
??? note "Chunk: a piece of one document, as the Knowledge Base stores it"

    A Chunk that a search returns is a Passage.

<a id="passage"></a>
??? note "Passage: a Chunk that a search returned for one Question"

    It holds the text and the details of its page, so the Answer can cite it.

<a id="hybrid-search"></a>
??? note "Hybrid search: one search that combines keyword and meaning search"

    It finds an Identifier in the page text.

<a id="rerank"></a>
??? note "Rerank: the step that orders the candidate Passages by how well they fit the Question"

    When the deploy sets a reranker model, retrieval fetches more candidates and Bedrock Rerank in eu-central-1 keeps the best ones for the model.

    A Rerank failure fails the Question as a retrieval error, because Rerank only orders what the search returned.

<a id="follow-up-rewrite"></a>
??? note "Follow-up rewrite: the model call that turns a follow-up into a standalone Question for the search"

    It runs only for a Question that has earlier answered turns, and only the search uses its result; the Guardrail and the answer prompt get the original Question.

    A failed rewrite searches with the original Question and never turns into an error.

<a id="evidence"></a>
??? note "Evidence: the Passages that back one Answer, with the Citations"

    The Citations point into the Passages. The Evidence holds no generated text.

<a id="identifier"></a>
??? note "Identifier: an exact string that names a thing, such as an error code or a repo name"

    Examples are a Jira-style key, an error code, a feature-flag name, a route, or a service or repo name. Hybrid search finds documents that contain it, and there is no separate lookup.

## Answers and refusals

<a id="question"></a>
??? note "Question: what a User asks the system"

    It holds the text and, for a follow-up, the session id of the Conversation.

<a id="draft"></a>
??? note "Draft: the generated text before the Answer policy checks it"

    It holds the Evidence and the steps. The Answer policy turns the Draft into an Answer.

<a id="answer"></a>
??? note "Answer: a generated reply that the Evidence supports"

    The Answer policy releases it.

<a id="citation"></a>
??? note "Citation: a link from a part of an Answer to the supporting Passage"

    It points to the Passage that supports that part.

<a id="guardrail"></a>
??? note "Guardrail: blocks a harmful Question and hides personal data in the Answer"

    It is the input-output Bedrock Guardrail on the model call. It is separate from Grounding, which runs afterwards in the Answer policy.

    A blocked Question gets a Refusal with a block message.

<a id="answer-policy"></a>
??? note "Answer policy: the one check that every Answer passes before release"

    It resolves the Citations, runs the Grounding check and the Non-answer check, and returns an Answer or a Refusal.

    Every answer path ends in it.

<a id="grounding"></a>
??? note "Grounding: the check that the Evidence supports an Answer"

    Grounding is the check in the Answer policy (using a separate Amazon Bedrock Guardrails contextual grounding check) that the Evidence supports an Answer.

    The check only lets the Answer through or refuses it, and it never changes it.

<a id="non-answer-check"></a>
??? note "Non-answer check: the check that the reply really answers the Question"

    Whether it runs is a setting (`nonAnswerCheck`); see the [configuration reference](deploy/configuration-reference.md).

    A reply such as "I couldn't find this" passes Grounding but fails this check, and becomes a Refusal.

<a id="refusal"></a>
??? note "Refusal: the reply given when the Evidence is not enough"

    The reply is "I couldn't find an answer to this in the docs".

    A reply that the Non-answer check finds is not an answer shows the model's reply instead, still counted as refused, and a guardrail block shows "I can't help with this request."

<a id="agentic-loop"></a>
??? note "Agentic loop: an answer path where a model decides by itself to search again"

    HIBA has none.

## Conversations, feedback and audit

<a id="conversation"></a>
??? note "Conversation: the Questions and Answers in one chat thread"

    The system keeps the latest questions and answers of each Conversation in a database table. The number of questions and answers we keep is a setting (`conversationWindowTurns`); see the [configuration reference](deploy/configuration-reference.md).

    A follow-up Question can build on earlier questions and answers. The system forgets a Conversation after a short time.

<a id="session-id"></a>
??? note "Session id: the id of one Conversation"

    A follow-up Question carries the Session id of its Conversation.

<a id="feedback"></a>
??? note "Feedback: a thumbs up or down that a User gives on one Answer"

    Feedback is a thumbs up or down, with an optional comment, that a User gives on one Answer. A thumbs down can also carry one optional category.

<a id="audit-record"></a>
??? note "Audit record: the record of one Question that the Owner can read"

    It records what was asked, what the system did, and why. It holds no answer text.

<a id="trace-id"></a>
??? note "Trace id: the id of one Audit record"

    The chat UI sends it with Feedback, so the Feedback links to the Question it is about.

## Backstage and the chat

<a id="backstage"></a>
??? note "Backstage: the company's documentation website"

    Employees open the HIBA chat inside it.

<a id="chat-ui"></a>
??? note "Chat UI: a screen where a User asks Questions and reads Answers"

    It is the Backstage chat widget, and it only shows what the system returns.

<a id="backstage-backend"></a>
??? note "Backstage backend: the server part of the Backstage plugin"

    It forwards each Question and the session ID on a follow-up.

## Cost limits

<a id="daily-question-cap"></a>
??? note "Daily question cap: the most Questions that the whole organisation can ask in one day"

    Each Question that the system tries to answer counts once, including a retry and a Question that ends in a Refusal.

<a id="cost-guard"></a>
??? note "Cost guard: counts each Question against the cap and checks the Spend stop"

    It reads and updates items in `FreshnessTable`.

    It runs before any model call.

<a id="budget-watcher"></a>
??? note "Budget watcher: sets the Spend stop when the monthly budget is used up"

    It is the Lambda that AWS Budgets notifies at 100 % of the monthly budget.

<a id="spend-stop"></a>
??? note "Spend stop: makes the system refuse every Question until a person clears it"

    The Budget watcher sets it, or a person sets it by hand. Only a person clears it.

## Release and evaluation

<a id="mvp"></a>
??? note "MVP: the first version of the system"

    It is open to every employee. More features come after it, and there is no later release stage that it must pass.

<a id="quick-check"></a>
??? note "Quick check: a short script that a person runs after a deploy"

    It asks a few real Questions to see that answers and refusals look right.

    It does not replace an Evaluation.

<a id="evaluation-set"></a>
??? note "Evaluation set: Questions from the real Corpus with known good Answers"

    An Evaluation runs it against the system.

<a id="evaluation"></a>
??? note "Evaluation: a run of the Evaluation set with each Answer scored"

    It measures quality.

<a id="pass-mark"></a>
??? note "Pass mark: the lowest score that one Evaluation category must reach"

    It applies to one category of the Evaluation set.

<a id="eval-judge"></a>
??? note "Eval judge: a model that scores an Answer during an Evaluation"

    An Evaluation uses its scores to measure quality.

[runbook-withdrawn]: operations.md#withdrawn-content
