# Glossary

HIBA (Home of Intelligent Business Answers) answers employees' questions from the GitLab and Confluence pages configured for import: it finds the relevant passages first and then writes an answer from them (retrieval-augmented generation, RAG).

## The product and the people

<a id="hiba"></a>
??? note "HIBA: the name of the system, as Users see it"

    Employees open the HIBA chat inside Backstage, and each reply is an answer or a refusal. Code identifiers and AWS resource names use `ask-hiba` and `AskHiba*`, not HIBA.

<a id="user"></a>
??? note "User: an employee who asks questions"

    Software that asks on behalf of a User is a Caller.

<a id="caller"></a>
??? note "Caller: software that sends questions to the system for a User"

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

    Ingestion runs the sync of each source.

<a id="answering"></a>
??? note "Answering: takes a question and returns an answer or a refusal"

    It finds passages for the question.

## Sources and the corpus

<a id="source"></a>
??? note "Source: a system that documents come from, GitLab or Confluence"

    Every source runs the same import loop, the scope run, through its own adapter.

<a id="allowlist"></a>
??? note "Allowlist: the GitLab projects and Confluence spaces configured for import"

    We set it in the deployment settings; the [configuration reference](deploy/configuration-reference.md) lists the keys.

<a id="corpus"></a>
??? note "Corpus: all the documents that the system indexes and can answer from"

    Everyone with access to Backstage can read these documents.

<a id="corpus-bucket"></a>
??? note "Corpus bucket: the S3 bucket that holds the corpus and the state files"

    It holds a metadata file per document and the state files of the sync state. We can rebuild the index from it.

<a id="metadata-file"></a>
??? note "Metadata file: a small file next to a document that holds its metadata"

    It sits in the Corpus bucket next to the document it describes.

## How a sync works

<a id="sync"></a>
??? note "Sync: one refresh of the corpus: an import, then an ingestion job"

    The ingestion job is the index run. A sync touches only documents that are new, changed or removed. The 2 sync machines run it, ImportSource for the import and IndexSource for the ingestion job.

<a id="run"></a>
??? note "Run: one start of one sync machine"

    The Source lock names the one run that can work on a source.

<a id="sync-machine"></a>
??? note "Sync machine: one of the 2 workflows that run a sync"

    ImportSource runs the import of one source, and IndexSource runs one ingestion job for each index request. Both are workflows in AWS Step Functions, the AWS service that runs a workflow step by step; each run is one execution of such a workflow.

<a id="import"></a>
??? note "Import: the step that copies changed documents into the Corpus bucket"

    ImportSource runs it, and the importer Lambda, the function that copies documents, writes only the changed documents.

    When the import is usable, ImportSource sends an index request after its last write.

<a id="scope-run"></a>
??? note "Scope run: the shared import loop for one project or space"

    Every source runs the same loop through its own adapter, and the loop keeps a state file for each project or space.

<a id="importer-call"></a>
??? note "Importer call: one call of the importer Lambda for one project or space"

    The Owner mark names the importer call that can write that project or space now.

<a id="index-request"></a>
??? note "Index request: the SQS message that a usable import sends last"

    It starts the ingestion job of that source.

<a id="ingestion-job"></a>
??? note "Ingestion job: the step where the Knowledge Base updates the index"

    IndexSource starts it.

<a id="source-lock"></a>
??? note "Source lock: a record that lets only one run work on a source at a time"

    The record is in `FreshnessTable`, a DynamoDB table that holds the system's state, and names the one run that can work on the source. The lock has a fixed expiry. The next scheduled run takes over once the run that holds the lock has ended and its work can be resumed without losing data.

<a id="skip"></a>
??? note "Skip: when a run leaves one source alone"

    The cause is that another run has the Source lock, an ingestion job of that source is still active, or its state could not be read. A skip is not a failure.

<a id="child-execution"></a>
??? note "Child execution: the execution that imports one project or space"

    ImportSource starts it for each GitLab project or Confluence space, through its Distributed Map state `ImportProjectsOrSpaces`. It calls the importer Lambda until it gets a final answer, and it always ends in a Succeed state, even when its answer is Unsafe, so the AWS console shows every child as succeeded.

<a id="unsafe"></a>
??? note "Unsafe: the answer of a child execution after which an importer call may still be writing"

    A child execution returns it when it ends without a valid final answer, for example after an importer error or an answer outside the protocol. A cleanup that ends with a deferred scope, a failed Map Run and a cleanup error have the same meaning for the whole import. Because an importer call may still be writing, ImportSource does not release the Source lock at once. It marks the lock as draining, waits for the drain, and then releases the lock.

<a id="drain"></a>
??? note "Drain: the wait of 960 s that lets an importer call that is still writing end"

    ImportSource waits (`WaitForDrain`) after it marks the Source lock as draining, and no new importer call can start meanwhile. When the wait ends, no earlier call can still write, so ImportSource releases the lock.

<a id="rate-limit"></a>
??? note "Rate limit: the most calls per minute that the imports of one source make"

    The setting is `requestsPerMinute`, shared by the concurrent imports of the source.

## What a sync records

<a id="sync-state"></a>
??? note "Sync State: the record of what one source looked like at its last import"

    The next import asks only for what changed. It is kept as one state file per project or space, next to the documents in the Corpus bucket.

<a id="state-file"></a>
??? note "State file: the JSON file per project or space that holds paths, ids and hashes"

    It holds no document text. The [sync lock, state file and limits](system/sync-lock-state-and-limits.md#what-the-file-holds) lists what the file holds. The next importer call resumes from it.

<a id="owner-mark"></a>
??? note "Owner mark: the field that names the importer call that can write a project or space"

    It is the field `ownerMark` in the state file, with the time after which another call can take over. It is not the Source lock, which covers the whole source.

<a id="version-identity"></a>
??? note "Version identity: the value that names one real version of one document"

    Also called the change token. For GitLab it is the blob id, and for Confluence it is the page version with the `deprecated` label flag and a short hash of the title.

    A new value means the document changed.

<a id="removal-marker"></a>
??? note "Removal marker: our name for deleting a document the source no longer lists"

    No marker object exists: the scope run deletes the document's object and metadata file from the Corpus bucket.

    Old indexed passages can still appear in answers until a Knowledge Base ingestion job of that source ends `COMPLETE`. For an urgent removal, use the [withdrawal procedure][runbook-withdrawn].

<a id="held-back-document"></a>
??? note "Held-back document: a document that an import does not send to the index"

    The code field is `heldBack`. The causes are that its metadata is too large for the Knowledge Base, it is not UTF-8, its metadata file is malformed, or it could not be read in 3 runs. A body has no size cap.

    The importer reads a document held back after 3 failed reads (`unread-3-runs`) again on every import. It reads a document held back for any other reason again only when its source version changes.

    A held-back document marks the last complete sync of its source partial.

<a id="import-completeness"></a>
??? note "Import completeness: whether an import read every document the source listed"

    The index request carries it as `importComplete`. An incomplete import keeps what it could not read and must not move the last complete sync.

<a id="last-complete-sync"></a>
??? note "Last complete sync: when a source was last captured completely and indexed without failures"

    It is the time when the system last captured the source completely and its ingestion job ended with no failed documents, not the time of the last attempt. A run that held back documents still records it, marked partial. We work out the index age from it.

<a id="freshnesstable"></a>
??? note "`FreshnessTable`: the DynamoDB table with the source locks, the sync records, the daily counter and the Spend stop"

    It holds the source locks (`lock#<source>`), the sync records with the last complete sync of each source (`source#<source>`), the question counter of each day (`count#<date>`) and the Spend stop (`spend-stop`). `ConversationTable` and `FeedbackTable` are the other 2 tables.

## Index age and warnings

<a id="index-age"></a>
??? note "Index age: the time since the oldest last complete sync over all sources"

    Every answer and refusal shows it.

<a id="page-edit-date"></a>
??? note "Page edit date: the day a source page was last edited"

    The metadata file holds it as `modified_at`. The answer prompt shows it as "last updated" next to each passage. It is not the index age and not the date a rule took effect.

<a id="stale"></a>
??? note "Stale: the index age is unknown or over the warning limit"

    The warning limit is configurable, and the [configuration reference](deploy/configuration-reference.md#optional-context-keys) gives its default.

    The system still answers, with a warning.

<a id="partial"></a>
??? note "Partial: a source has a held-back document or a project or space it could not read"

    The last complete sync of that source records it.

    The system still answers, with a warning.

## Search

<a id="knowledge-base"></a>
??? note "Knowledge Base: the Amazon Bedrock service that cuts documents into chunks and stores them"

    It turns the chunks into embeddings, lists of numbers that stand for the meaning of a text, and stores them in the index. It works in each ingestion job.

<a id="index"></a>
??? note "Index: the searchable store of chunks that the Knowledge Base fills"

    It is kept in S3 Vectors.

<a id="chunk"></a>
??? note "Chunk: a piece of one document, as the Knowledge Base stores it"

    A chunk that a search returns is a passage.

<a id="passage"></a>
??? note "Passage: a chunk that a search returned for one question"

    It holds the text and the details of its page, so the answer can cite it.

<a id="hybrid-search"></a>
??? note "Hybrid search: one search that combines keyword and meaning search"

    It finds an identifier in the page text.

<a id="rerank"></a>
??? note "Rerank: the step that orders the candidate passages by how well they fit the question"

    When the deploy sets a reranker model, retrieval fetches more candidates and Bedrock Rerank in eu-central-1 keeps the best ones for the model.

    A Rerank failure fails the question as a retrieval error, because Rerank only orders what the search returned.

<a id="follow-up-rewrite"></a>
??? note "Follow-up rewrite: the model call that turns a follow-up into a standalone question for the search"

    It runs only for a question that has earlier answered turns, and only the search uses its result; the Guardrail and the answer prompt get the original question.

    A failed rewrite searches with the original question and never turns into an error.

<a id="evidence"></a>
??? note "Evidence: the passages that back one answer, with the citations"

    The citations point into the passages. The evidence holds no generated text.

<a id="identifier"></a>
??? note "Identifier: an exact string that names a thing, such as an error code or a repo name"

    Examples are a Jira-style key, an error code, a feature-flag name, a route, or a service or repo name. Hybrid search finds documents that contain it, and there is no separate lookup.

## Answers and refusals

<a id="question"></a>
??? note "Question: what a User asks the system"

    It holds the text and, for a follow-up, the session id of the conversation.

<a id="draft"></a>
??? note "Draft: the generated text before the Answer policy checks it"

    It holds the evidence and the steps. The Answer policy turns the draft into an answer.

<a id="answer"></a>
??? note "Answer: a generated reply that the evidence supports"

    The Answer policy releases it.

<a id="citation"></a>
??? note "Citation: a link from a part of an answer to the supporting passage"

    It points to the passage that supports that part.

<a id="guardrail"></a>
??? note "Guardrail: blocks a harmful question and hides personal data in the answer"

    It is the input-output Bedrock Guardrail on the model call. It is separate from Grounding, which runs afterwards in the Answer policy.

    A blocked question gets a refusal with a block message.

<a id="answer-policy"></a>
??? note "Answer policy: the one check that every answer passes before release"

    It resolves the citations, runs the Grounding check and the Non-answer check, and returns an answer or a refusal.

<a id="grounding"></a>
??? note "Grounding: the check that the evidence supports an answer"

    Grounding is the check in the Answer policy (using a separate Amazon Bedrock Guardrails contextual Grounding check) that the evidence supports an answer.

    The check only lets the answer through or refuses it, and it never changes it.

<a id="non-answer-check"></a>
??? note "Non-answer check: the check that the reply really answers the question"

    Whether it runs is a setting (`nonAnswerCheck`); see the [configuration reference](deploy/configuration-reference.md).

    A reply such as "I couldn't find this" passes Grounding but fails this check, and becomes a refusal.

<a id="refusal"></a>
??? note "Refusal: the reply given when the evidence is not enough"

    The reply is "I couldn't find an answer to this in the docs".

    A reply that the Non-answer check finds is not an answer shows the model's reply instead, still counted as refused, and a Guardrail block shows "I can't help with this request."

<a id="agentic-loop"></a>
??? note "Agentic loop: an answer path where a model decides by itself to search again"

    The answer path of HIBA is a fixed sequence with no loop.

## Conversations, feedback and audit

<a id="conversation"></a>
??? note "Conversation: the questions and answers in one chat thread"

    The system keeps the latest questions and answers of each conversation in a database table. The number of questions and answers we keep is a setting (`conversationWindowTurns`); see the [configuration reference](deploy/configuration-reference.md).

    A follow-up question can build on earlier questions and answers. The system forgets a conversation after a short time.

<a id="session-id"></a>
??? note "Session id: the id of one conversation"

    A follow-up question carries the session id of its conversation.

<a id="feedback"></a>
??? note "Feedback: a thumbs up or down that a User gives on one answer"

    Feedback is a thumbs up or down, with an optional comment, that a User gives on one answer. A thumbs down can also carry one optional category.

<a id="audit-record"></a>
??? note "Audit record: the record of one question that the Owner can read"

    It records what was asked, what the system did, and why. It holds no answer text.

<a id="trace-id"></a>
??? note "Trace id: the id of one audit record"

    The chat UI sends it with feedback, so the feedback links to the question it is about.

## Backstage and the chat

<a id="backstage"></a>
??? note "Backstage: the company's documentation website"

    Employees open the HIBA chat inside it.

<a id="chat-ui"></a>
??? note "Chat UI: a screen where a User asks questions and reads answers"

    It is the Backstage chat widget, and it only shows what the system returns.

<a id="backstage-backend"></a>
??? note "Backstage backend: the server part of the Backstage plugin"

    It forwards each question and the session id on a follow-up.

## Cost limits

<a id="daily-question-cap"></a>
??? note "Daily question cap: the most questions that the whole organisation can ask in one day"

    Each question that the system tries to answer counts once, including a retry and a question that ends in a refusal.

<a id="cost-guard"></a>
??? note "Cost guard: counts each question against the cap and checks the Spend stop"

    It reads and updates items in `FreshnessTable`.

    It runs before any model call.

<a id="budget-watcher"></a>
??? note "Budget watcher: sets the Spend stop when the monthly budget is used up"

    It is the Lambda that AWS Budgets notifies at 100 % of the monthly budget.

<a id="spend-stop"></a>
??? note "Spend stop: makes the system refuse every question until a person clears it"

    The Budget watcher sets it, or a person sets it by hand. Only a person clears it.

## Release and evaluation

<a id="mvp"></a>
??? note "MVP: the first version of the system"

    It is open to every employee. More features come after it, and there is no later release stage that it must pass.

<a id="quick-check"></a>
??? note "Quick check: a short script that a person runs after a deploy"

    It asks a few real questions to see that answers and refusals look right.

    It does not replace an Evaluation.

<a id="evaluation-set"></a>
??? note "Evaluation set: questions from the real corpus with known good answers"

    An Evaluation runs it against the system.

<a id="evaluation"></a>
??? note "Evaluation: a run of the Evaluation set with each answer scored"

    It measures quality.

<a id="pass-mark"></a>
??? note "Pass mark: the lowest score that one Evaluation category must reach"

    It applies to one category of the Evaluation set.

<a id="eval-judge"></a>
??? note "Eval judge: a model that scores an answer during an Evaluation"

    An Evaluation uses its scores to measure quality.

[runbook-withdrawn]: operations.md#withdrawn-content
