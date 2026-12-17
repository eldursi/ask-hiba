# Glossary

On this page we define each term we use for HIBA, how it is built and how we use it. HIBA (Home of Intelligent Business Answers) answers employees' Questions from the GitLab and Confluence pages configured for import: it finds the relevant passages first and then writes an Answer from them, a method called retrieval-augmented generation (RAG). To find the code behind the main terms, see the [domain model][domain-model], and to understand the reason for each choice, read the [decision log][decision-log].

## The product and the people

In order to say who does what, we name the system and each role around it. One person can hold several of these roles.

??? note "HIBA"

    HIBA is the name of the system, as Users see it. A page can say "the system" for short.

    It is built from 2 parts, Ingestion and Answering.

    Employees open the HIBA chat inside Backstage, and each reply is either an Answer with Citations or a Refusal.

??? note "User"

    A User is an employee who asks Questions, through a chat UI or another Caller.

    When a User asks in the chat inside Backstage, the Backstage backend sends a hash of the signed-in user with the Question. The API trusts that hash only when it runs with the shared secret header.

    We use the word for a person. Software that asks for a User is a Caller.

??? note "Caller"

    A Caller is software that sends Questions to the system for a User.

    The Callers are the Backstage backend, the Evaluation, the Quick check and the `ask-hiba` agent skill.

    We use the word for software only. A person who asks is a User.

??? note "Owner"

    The Owner is the person who makes the decisions for this project: scope, cost limits, accepted risks and terms.

    The alarm emails reach the Owner at the address set in `opsAlertEmail`.

    The Owner reads a production deploy diff and gives the written yes, reads the alarm emails, and acts on the runbook, for example to clear the Spend stop.

??? note "Content owner"

    A Content owner is the person responsible for the pages of one GitLab project or Confluence space.

    Their pages enter the Corpus when their project or space is on the Allowlist.

    A Content owner publishes, changes and removes pages in the Source. To see when a change shows in answers, read [Publish, change or remove a page](system/journey-content-owner.md).

??? note "Developer"

    The Developer is the role that changes this repository: code, tests and docs.

    The repository's agent rules describe the role.

    The Developer implements each ticket, tests it and commits it.

??? note "Deployer"

    The Deployer is the role that configures and deploys the system in the company account. It includes the AWS admin steps that an agent cannot do, such as filling secrets or attaching policies.

    The Deployer starts at the [deployer guide](deployer-guide.md) and changes only the settings it lists.

    Normally the Developer also deploys, and one person can hold both roles.

??? note "Backstage owner"

    The Backstage owner is the person who runs Backstage, the company's documentation website.

    The HIBA plugins for Backstage are the chat widget and the Backstage backend.

    The Backstage owner installs the HIBA plugins in Backstage.

## Ingestion and answering

In order to answer from the configured pages, we split the system into 2 parts: one copies and indexes the documents, and the other answers each Question from that index.

??? note "Ingestion"

    Ingestion is the part of the system that copies the documents of the configured projects and spaces into the Corpus bucket and keeps the index up to date.

    It is one CloudFormation stack, the ingestion stack.

    Ingestion runs the Sync of each Source.

??? note "Answering"

    Answering is the part of the system that takes a Question, finds Passages, and returns an Answer or a Refusal.

    It is one CloudFormation stack, the answering stack.

    Answering runs the same path for every Question, from the API to the query Lambda and back.

## Sources and the corpus

In order to control what HIBA can answer from, we name where the documents come from, which of them we import and where we keep them.

??? note "Source"

    A Source is a system that documents come from: GitLab or Confluence.

    Every Source runs the same import loop, the Scope run, through its own adapter.

    Each Source syncs on its own.

??? note "Source Eligibility"

    Source Eligibility is the rule that a GitLab project or Confluence space can enter the Corpus only if every employee can already read it.

    The rule applies to the projects and spaces on the Allowlist.

    Everyone with access to Backstage can read what is indexed.

??? note "Allowlist"

    The Allowlist is the list of GitLab projects and Confluence spaces configured for import.

    It is set in the deployment settings, as one list of GitLab projects and one list of Confluence spaces, and packaged with the ingestion code.

    The cleanup Lambda removes the documents of projects and spaces that are no longer on the Allowlist.

??? note "Corpus"

    The Corpus is all the documents that the system indexes and can answer from. Everyone with access to Backstage can read them.

    The Corpus is kept in the Corpus bucket.

    HIBA answers from the Corpus.

??? note "Corpus bucket"

    The Corpus bucket is the S3 bucket that holds the Corpus, a Metadata file per document, and the state files of the Sync State.

    The Import writes the changed documents and their Metadata files into it, and the Knowledge Base reads it in each Ingestion job.

    We can rebuild the index from it.

??? note "Metadata file"

    A Metadata file is a small file next to one document in the Corpus bucket that holds that document's metadata.

    The importer writes it with the document.

    The Knowledge Base stores its values with each Chunk, and the Page edit date comes from it.

## How a sync works

In order to keep the index in line with the pages, a Sync imports the changed documents of each Source and then indexes them, and these terms name its steps.

??? note "Sync"

    A Sync is one refresh of the Corpus: an Import, then an Ingestion job, the index run. A Sync touches only documents that are new, changed or removed.

    The 2 Sync machines run it, ImportSource for the Import and IndexSource for the Ingestion job.

    A schedule starts a Sync of each Source at fixed times each day.

??? note "Run"

    A Run is one start of one Sync machine: an import workflow run for one Source, or an index workflow run.

    Each Run is an execution of an AWS Step Functions state machine.

    The Source lock names the one Run that can work on a Source.

??? note "Sync machine"

    A Sync machine is one of the 2 workflows that run a Sync. The import workflow, ImportSource, runs the Import of one Source, and the index workflow, IndexSource, runs one Ingestion job for each Index request.

    Both are AWS Step Functions state machines.

    The AWS console and the alarm names use the words ImportSource and IndexSource.

??? note "Import"

    An Import is the step that copies changed documents from a Source into the Corpus bucket.

    ImportSource runs it, and the importer Lambda writes only the changed documents.

    When every project or space is imported, ImportSource sends an Index request.

??? note "Scope run"

    A Scope run is the shared import loop for one GitLab project or one Confluence space.

    Every Source runs the same loop through its own adapter, and the loop keeps a State file for each project or space.

    In the code, a project or space is called a scope.

??? note "Importer call"

    An Importer call is one call of the importer Lambda for one GitLab project or Confluence space.

    ImportSource imports each project or space in a separate run, and that run calls the importer Lambda until the project or space is done.

    The next Importer call resumes from the State file, and the Owner mark names the Importer call that can write that project or space now.

??? note "Index request"

    An Index request is the SQS message that a usable import sends last, after all its writes.

    ImportSource sends it to an SQS queue, and a consumer Lambda reads it and starts IndexSource.

    It starts the Ingestion job of that Source.

??? note "Ingestion job"

    An Ingestion job is the step where the Knowledge Base reads the Corpus bucket and updates the index.

    IndexSource starts it. The Knowledge Base splits the documents into Chunks, turns them into vectors and stores them in S3 Vectors.

    When the job ends with no failed documents after a complete Import, IndexSource records the Last complete sync.

??? note "Source lock"

    A Source lock is a record in the system state table that names the one Run that can work on one Source, so that no other Run works on that Source at the same time.

    The lock has a fixed expiry.

    The next schedule takes over only after the holder Run ended and the recovery is safe.

??? note "Skip"

    A Skip is when a Run leaves one Source alone, because another Run has its Source lock, or because an indexing job of that Source is still active or its state could not be read.

    In ImportSource, a Skip is the Skipped state.

    A Skip is not a failure.

??? note "Rate limit"

    The Rate limit is the most calls per minute that the Imports of one Source make together, shared by its concurrent imports.

    Each Importer call gets an equal share of the Rate limit of its Source.

    The Rate limit is configurable for each Source, and the [configuration reference](deploy/configuration-reference.md#import-rate-and-concurrency) gives its default.

## What a sync records

In order to ask each Source only for what changed and to know how complete the index is, a Sync records what it saw and what it held back.

??? note "Sync State"

    The Sync State is the record of what one Source looked like at its last Import, so the next Import asks only for what changed.

    It is kept as one State file per project or space.

    The Corpus bucket keeps the State files next to the documents.

??? note "State file"

    A State file is the one JSON file per project or space in the Corpus bucket. It holds paths, ids and hashes, never document text.

    It holds the cursor, the Version identity, SHA-256 and ETag of each stored object, the held-back and failure records, a paused listing, the Owner mark and the keys of the batch that is writing now.

    The next Importer call resumes from it.

??? note "Owner mark"

    The Owner mark is the field in a State file that names the Importer call that can write that project or space now, and the time after which another call can take over.

    It is kept in the State file of each project or space.

    It is not the Source lock, which covers the whole Source.

??? note "Version identity"

    The Version identity is the value that names one real version of one document, also called the change token.

    For GitLab it is the blob id, and for Confluence it is the page version with the `deprecated` label flag and a short hash of the title.

    A new value means the document changed.

??? note "Removal marker"

    A Removal marker is our name for the deletion of a document's S3 object and Metadata file by the Scope run, when the Source no longer lists the document. No marker object exists.

    The Scope run deletes the object and its Metadata file from the Corpus bucket.

    Old indexed passages can still appear in answers until a Knowledge Base ingestion job of that Source ends `COMPLETE`. For an urgent removal, use the [withdrawal procedure][runbook-withdrawn].

??? note "Held-back document"

    A Held-back document is a document that an Import does not send to the index. The causes are that its metadata is too large for the Knowledge Base, it is not UTF-8, its Metadata file is malformed, or it failed to read in 3 runs. A body has no size cap.

    The importer records it in the State file with its reason. It reads a document held back after 3 failed reads again on every import, and it reads a document held back for any other reason again only when its source version changes.

    A held-back document makes the Last complete sync of its Source Partial, and each Source has an alarm for held-back documents.

??? note "Import completeness"

    Import completeness is whether an Import read every document that the Source listed.

    The Index request carries it.

    An incomplete Import keeps what it could not read and must not move the Last complete sync.

??? note "Last complete sync"

    The Last complete sync is the time when the system last captured one Source completely and its Ingestion job ended with no failed documents. It is not the time of the last attempt.

    IndexSource writes it as one item per Source in the system state table. A Run that held back documents still records it, marked Partial.

    We work out the Index age from it, and each Source has a freshness alarm that fires when the Source has no recent Last complete sync.

## Index age and warnings

In order to tell readers how up to date the answers are, every reply carries the Index age and, when it applies, a warning.

??? note "Index age"

    The Index age is the time since the oldest Last complete sync over all Sources.

    The query Lambda reads the Last complete sync of each Source before it answers.

    Every Answer and Refusal shows it.

??? note "Page edit date"

    The Page edit date is the day a source page was last edited.

    The importer writes it into the Metadata file of the page.

    The answer prompt shows it as "last updated" next to each passage. It is not the Index age and not the date a rule took effect.

??? note "Stale"

    Stale means the Index age is unknown or over the warning limit.

    The warning limit is configurable, and the [configuration reference](deploy/configuration-reference.md#optional-context-keys) gives its default.

    The system still answers, with a warning.

??? note "Partial"

    Partial means a Source has a held-back document, or a project or space it could not read.

    The Last complete sync of that Source records it.

    The system still answers, with a warning.

## Search

In order to find the passages that answer a Question, the Knowledge Base builds a searchable index, and Answering searches it.

??? note "Knowledge Base"

    The Knowledge Base is the Amazon Bedrock service that cuts documents into Chunks, turns them into embeddings and stores them in the index. An embedding is a list of numbers that stands for the meaning of a text.

    We declare it as a native CloudFormation resource, and it cuts the documents by meaning, with semantic chunking.

    It works at ingestion, in each Ingestion job.

??? note "Index"

    The Index is the searchable store of Chunks that the Knowledge Base fills.

    It is kept in S3 Vectors.

    Answering searches it directly for each Question.

??? note "Chunk"

    A Chunk is a piece of one document, as the Knowledge Base stores it in the index.

    The Knowledge Base cuts each document into Chunks in each Ingestion job.

    A Chunk that a search returns is a Passage.

??? note "Passage"

    A Passage is a Chunk that a search returned for one Question.

    It holds the text, with its source URI, title, date and S3 key and, where the search gives one, a score.

    The model writes the Answer from the Passages.

??? note "Hybrid search"

    Hybrid search is one search that combines a keyword search and a meaning search and merges the 2 rankings.

    Answering calls S3 Vectors directly for it.

    It finds an Identifier in the page text.

??? note "Evidence"

    The Evidence is the Passages that back one Answer, with the Citations that point into them. It holds no generated text.

    The answer generation builds it with the Draft.

    The Answer policy checks the Answer against it.

??? note "Identifier"

    An Identifier is an exact string that names a thing, for example a Jira-style key, an error code, a feature-flag name, a route, or a service or repo name.

    GitLab front matter can declare identifiers as metadata for evaluation drafting.

    Hybrid search finds documents that contain it, and there is no separate lookup.

## Answers and refusals

In order to release only answers that the pages support, the model writes a Draft, and the Answer policy turns it into an Answer or a Refusal.

??? note "Question"

    A Question is what a User asks the system: the text and, for a follow-up, the session id of the Conversation.

    The chat sends it through the Backstage backend to the query API.

    Each Question uses one unit of the Daily question cap when it passes the cost check.

??? note "Draft"

    A Draft is the generated text, its Evidence and its steps, before the Answer policy checks it.

    The answer generation returns it, and so does its test fake.

    The Answer policy turns the Draft into an Answer. An empty text means that there is nothing to cite, and it leads to a Refusal.

??? note "Answer"

    An Answer is a generated reply that the Evidence supports.

    The Answer policy releases it, with its text, its Citations as the User sees them, and a flag that says whether it was refused.

    The chat shows the Answer with a link to each cited page.

??? note "Citation"

    A Citation is a link from a part of an Answer to the Passage that supports it.

    The answer generation reads the citation markers in the model's reply, and the Answer policy turns each Citation into the title and URL that the User sees.

    The Answer policy refuses an Answer whose Citations resolve to nothing.

??? note "Guardrail"

    The Guardrail is the check that blocks a harmful Question or Answer and hides personal data in an Answer.

    The answer generation sends it with the model call.

    A blocked Question gets a Refusal with a block message.

??? note "Answer policy"

    The Answer policy is the one check that every Answer passes before it is released.

    It resolves the Citations, runs the Grounding check and the Non-answer check, and returns an Answer or a Refusal.

    Every answer path ends in it.

??? note "Grounding"

    Grounding is the check that the Evidence supports an Answer.

    The Answer policy runs it once, after generation, with the source, the query and the answer.

    The check only lets the Answer through or refuses it, and it never changes it.

??? note "Non-answer check"

    The Non-answer check is the check after Grounding that the reply really answers the Question.

    A Bedrock model runs it inside the Answer policy, and it can be turned off.

    A reply such as "I couldn't find this" passes Grounding but fails this check, and becomes a Refusal.

??? note "Refusal"

    A Refusal is the reply "I couldn't find an answer to this in the docs", given when the Evidence is not enough.

    The Answer policy produces it. A reply that the Non-answer check finds is not an answer shows the model's own reply instead, still counted as refused, and a guardrail block shows "I can't help with this request."

    A Refusal writes its reason to the audit log, and it uses one unit of the Daily question cap.

??? note "Agentic loop"

    An agentic loop is an answer path where a model decides by itself to search again, one or more times, before it answers.

    No answer generation loops over searches.

    HIBA has none.

## Conversations, feedback and audit

In order to let a User ask follow-ups, rate answers and let us look back at what happened, the system keeps conversations, feedback and an audit record.

??? note "Conversation"

    A Conversation is the Questions and Answers in one chat thread.

    The system keeps the latest turns of each Conversation in a DynamoDB table, and the number of turns it keeps is configurable.

    A follow-up Question can build on earlier turns. The system forgets a Conversation after a short time.

??? note "Session id"

    A Session id is the id of one Conversation.

    The API returns it in its response and signs it.

    A follow-up Question carries the Session id of its Conversation.

??? note "Feedback"

    Feedback is a thumbs up or down, with an optional comment, that a User gives on one Answer. A thumbs down can also carry one optional category.

    The chat sends it to the feedback API with the Trace id of the Answer.

    When a User marks an Answer with a thumbs-down, the report is emailed to the ops topic.

??? note "Audit record"

    An Audit record is the record of one Question that the Owner can read: what was asked, what the system did, and why. It holds no answer text.

    The query Lambda writes it to the audit log group, with the diagnostic steps and the retrieved sources.

    We read it to find out why the system answered or refused.

??? note "Trace id"

    A Trace id is the id of one Audit record.

    The API returns it in its response to each Question.

    The chat UI sends it with Feedback, so the Feedback links to the Question it is about.

## Backstage and the chat

In order to give employees one place to ask, the chat runs inside Backstage as a plugin.

??? note "Backstage"

    Backstage is the company's documentation website.

    The HIBA chat widget and the Backstage backend are plugins inside it.

    Employees open the HIBA chat inside it.

??? note "Chat UI"

    A Chat UI is a screen where a User asks Questions and reads Answers: the Backstage chat widget.

    The chat widget turns each reply into the answer view.

    It only shows what the system returns.

??? note "Backstage backend"

    The Backstage backend is the server part of the Backstage plugin.

    It runs inside Backstage and calls the query API.

    It forwards each Question and adds the shared secret when configured.

## Cost limits

In order to keep the cost of HIBA within the budget, we limit the questions each day and stop spending when the monthly budget is used up.

??? note "Daily question cap"

    The Daily question cap is the most Questions that the whole organisation can ask in one day.

    It is an atomic counter for each day in the system state table. Its value is a required deployment setting, listed in the [configuration reference](deploy/configuration-reference.md#required-context-keys).

    Each Question that the system tries to answer counts once, also a retry, and also when it ends in a Refusal.

??? note "Cost guard"

    The Cost guard is the code that counts each Question against the Daily question cap and checks the Spend stop.

    It reads and updates items in the system state table.

    It runs before any model call.

??? note "Budget watcher"

    The Budget watcher is the automatic check that sets the Spend stop when the monthly budget is used up.

    When the actual spend reaches 100 % of the monthly budget, AWS Budgets sends a notification that starts the Budget watcher Lambda.

    It sets the Spend stop, and from then on every Question is refused until a person clears it.

??? note "Spend stop"

    A Spend stop is a stop that makes the system refuse every Question because spend is too high.

    It is one item in the system state table. The Budget watcher sets it, or a person sets it by hand.

    Only a person clears it.

## Release and evaluation

In order to know that answers are good enough to release, we check the system after a deploy and score it against known Questions.

??? note "MVP"

    The MVP is the first version of the system.

    It is open to every employee.

    More features come after it. There is no later release stage that it must pass.

??? note "Quick check"

    A Quick check is a short script that a person runs after a deploy.

    It asks a few real Questions to see that answers and refusals look right.

    It does not replace an Evaluation.

??? note "Evaluation set"

    An Evaluation set is a set of Questions from the real Corpus with known good Answers.

    The repository holds a sample set, and the Deployer creates the company set in the company copy.

    An Evaluation runs it against the system.

??? note "Evaluation"

    An Evaluation is a run of the Evaluation set against the system, with each Answer scored.

    A scorer script runs it, and an Eval judge scores each Answer.

    It measures quality.

??? note "Pass mark"

    A Pass mark is the lowest score that one category of the Evaluation set must reach.

    The pass marks are kept in a file next to the Evaluation set.

    An Evaluation compares each category's score with its Pass mark.

??? note "Eval judge"

    An Eval judge is a model that scores an Answer during an Evaluation.

    The scorer calls it for each Answer.

    An Evaluation uses its scores to measure quality.

[runbook-withdrawn]: operations.md#withdrawn-content
[domain-model]: domain-model.md
[decision-log]: decision-log.md
