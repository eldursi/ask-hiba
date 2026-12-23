# Code

To follow one question through the code, read the [code tour](code-tour.md), and to go from a glossary term to the code that builds it, read [Where each glossary term is built](#where-each-glossary-term-is-built). The [repo explorer](repo-explorer.html) shows the code in 2 more views: [Files](repo-explorer.html#repo) explains every file, and the [Code path map](repo-explorer.html#code-path-map) draws the question, sync and operations paths through the code.

We cite each file by its path and a symbol (a function, class or constant name), not a line number, because a symbol stays correct after a refactor and grep finds it, and each section ends with the exact names in the repository. Where the prose and the code disagree, the code is right. To understand more about the terms we use, such as the Owner, the Non-answer check and the Eval judge, see the [glossary](../glossary.md). The system is drawn on the [AWS architecture](architecture.md), [Importing and indexing](importing-and-indexing.md) and [Answering](answering.md) pages, and the [repo explorer](repo-explorer.html) describes every file.

## Languages and dependency constraints

TypeScript lets the compiler check shared contracts, infrastructure and application code together. CDK and Backstage use the same language, and the architecture tests check module boundaries in the same test run as the Lambda code.

The manifests and lock files record the packages and resolved versions. We hold these backend development dependencies to a major version for a specific reason:

| Package | Why we hold it |
|---|---|
| `typescript` | Version 6, for compatibility with the project toolchain; version 7 is not yet evaluated |
| `jsonata` | Version 1: version 2 makes `evaluate` async, which needs a rewrite of the test simulator that runs the sync step functions locally |
| `@types/node` | Version 24, to match the Node 24 Lambda runtime (`types: ["node"]` in `tsconfig.json`) |

`htmlparser2` is the only runtime dependency that is not an AWS SDK package. It parses the Confluence HTML in the script that drafts candidate evaluation questions.

The frontend uses Material UI v4 to match its Backstage host. `react-markdown` renders answers and `express` runs the backend router; both have exact pins. The frontend tests use `jsdom` version 25. The [dependency risks](status-and-risks.md#dependency-risks) record the remaining constraints, and [Developer getting started](../developer-getting-started.md#toolchain) explains the toolchain.

## The shape of the code

The code follows 4 rules of structure, and the tests or the lint check each one.

### Interfaces and implementations

The application code that holds the rules knows nothing about AWS. Instead, it calls AWS through interfaces, which are TypeScript types that name an operation and hide which service does it, and all AWS SDK use stays in the implementations, the code behind each interface. The code has 9 interface files, and every one of them uses only the domain types and the `Result` type. A lint rule and an architecture test together enforce the rule.

An interface to an outside service has 1 production implementation and 1 fake for the tests: `AnswerGeneration`, for example, has `ConverseGeneration` and a fake. We call an interface swappable only when it has 2 production implementations, because a fake does not show that a second service fits, and no interface meets that rule.

A second generation path is one new class and a switch in the wiring file, and `modules/` and `core/` do not change. A replacement of any other interface is one new file plus one line in the wiring file. Operations that can fail return `Result`, and the index age read returns its status and an optional read failure instead. The retriever inside `AnswerGeneration` is a function, not an interface.

| Interface | Method | Production implementation |
|---|---|---|
| `AnswerGeneration` | `generate(question, history)` → `Draft` (answer text, Evidence and retrieved sources for `AnswerPolicy.finalise`) | `ConverseGeneration` |
| `CostGuard` | `authorizeAnswer()` → `Result<void, CostGuardError>`: checks the Spend stop and counts 1 question against the Daily question cap | `DynamoCostGuard` |
| `FreshnessCheck` | `readIndex()` → the index age and an optional `readError` | `DynamoFreshnessCheck` |
| `Grounding` | `check(question, answerText, evidenceText)` | `GuardrailsGrounding` |
| `NonAnswerCheck` | the yes/no check on a grounded answer | `BedrockNonAnswerCheck` |
| `AuditLog` | `recordQuery(event)`: source IP, time, Question text, outcome, status, error kind | `CloudWatchAuditLog` |
| `Feedback` | stores 1 verdict per answer | `DynamoFeedback` |
| `ConversationStore` | `recent(sessionId)`, `save(sessionId, turns)` | `DynamoConversationStore` |

| What | Exact name |
|---|---|
| The 9 interface files | `src/modules/interfaces/`: `answer-generation.ts`, `retriever.ts`, `cost-guard.ts`, `freshness-check.ts`, `grounding.ts`, `non-answer-check.ts`, `audit-log.ts`, `conversation-store.ts`, `feedback.ts` |
| Domain types and `Result` | `src/core/entities/entities.ts`, `src/core/result/result.ts` |
| AWS SDK use | `src/implementations/**` |
| The 2 checks | Biome `noRestrictedImports`, `tests/architecture/no-aws-in-core.architecture.test.ts` (AGENTS.md rule 3) |
| Fakes | `src/implementations/fake/`; `FakeAnswerGeneration` |
| Wiring and retriever | `src/compose.ts`; generation in `src/implementations/bedrock/`; `Retriever`, `hybridRetriever` |
| Swappable rule | [ADR-0012](../adr/0012-a-port-is-a-real-seam-only-with-2-production-adapters.md) |

### The wiring file

Only one file, the wiring file, names the concrete implementations. It wires the query Lambda and returns the answer path, the audit log and the feedback object, plus the trusted browser origins and, in mode `secret-header`, the shared secret. The same file declares the shape of that object, and it reads the environment through one settings reader, so a missing required variable fails at cold start and names the variable. The tests build their own answer path on fakes, without the Non-answer check, so the main query path runs with no AWS.

The feedback email has no code in `src/`. Instead, an EventBridge Pipe reads the feedback table's stream and sends the email.

| What | Exact name |
|---|---|
| Wiring file | `src/compose.ts`: `createProductionApp(env)` returns `{ answerPath, auditLog, feedback, trustedOrigins }`, plus `sharedSecret` in mode `secret-header`, and declares `ProductionApp` |
| Settings reader | `readQuerySettings` (`contracts/query-settings.ts`) |
| Fake wiring for tests | `createFakeAnswerPath` in `tests/support/fake-answer-path.ts` |
| Feedback Pipe | `FeedbackNotify` |

### How errors are returned

Every interface that can fail returns a `Promise` of a `Result`, and the errors are discriminated unions, so nothing throws across a module boundary. The index age read is the one exception: it returns the index status and an optional read failure, because a failed read still answers. The serving layer maps every error kind, the `kind` value that names each error, to an HTTP status and a message in one table, and the compiler checks that the table lists every kind. As a result, a new error kind is a compile error and not an unexplained 500.

| What | Exact name |
|---|---|
| Error unions | `src/core/errors/errors.ts` (AGENTS.md rule 4) |
| Index age read | `readIndex(): Promise<IndexRead>` in `src/modules/interfaces/freshness-check.ts` |
| HTTP mapping | `ERROR_PRESENTATION` in `src/modules/serving/query-handler.ts`, checked by `satisfies Record<AppError['kind'], ...>` |
| Audit detail for each kind | `auditDetailForError`, which ends in `assertNever` (`src/core/assert.ts`) |

<a id="2-application-stacks-with-a-one-way-dependency"></a>

### The ingestion and retrieval stacks

The system deploys as 2 application stacks: the ingestion stack owns the corpus, and the retrieval stack owns the answers. The retrieval stack imports 5 values from the ingestion stack and nothing else:

1. SystemStateTable, which holds the source records, the source locks, the Spend stop and the counters;
2. the configured-source list;
3. the shared ops topic, the SNS topic that emails the address in `opsAlertEmail`;
4. the vector index ARN, for hybrid search;
5. the embedding model ARN, for hybrid search.

The retrieval stack never reads the Corpus bucket or the importer internals, and ingestion never depends on retrieval.

| What | Exact name |
|---|---|
| The 2 stacks | `infra/ingestion-stack.ts` (`RagIngestionStack`), `infra/retrieval-stack.ts` (`RagRetrievalStack`); the 5 values: `RetrievalStackProps` |
| Docs stack | `infra/docs-stack.ts` (`RagDocsStack`), `--context docsStack=true` |
| Region assertion | `infra/app.ts`, `infra/region.ts` `assertEuWest1`, `infra/config.ts` |

## What each folder owns

Each top-level folder owns one part of the system, and the source, ingestion, infrastructure, frontend, evaluation and test folders each have their own `AGENTS.md`. The table names the folders, and the [repo explorer](repo-explorer.html) describes each file in them.

| Folder | What it owns |
|---|---|
| `src/core/` | The domain words and rules with no AWS: `Result`, the entities, the error union, `assertNever`, the passage header line (`passage-header.ts`) and the helper that puts steps in front of a Draft's steps (`prepend-draft-steps.ts`) |
| `src/modules/` | The application: the answer path, the Answer policy, the conversation, the request handlers and the interfaces |
| `src/implementations/` | The AWS code, 1 folder per service (`bedrock`, `s3vectors`, `dynamo`, `cloudwatch`, `serving`, `secrets`), plus `fake` and `test-support` |
| `src/compose.ts` | The wiring file |
| `ingestion/` | The importers: `core/` (sync rules, no AWS), `sources/` (HTTP clients), `aws/` (S3, DynamoDB, Step Functions), `handlers/` (Lambda entry points) |
| `infra/` | The CDK app, the stacks, `constructs/`, and `lambdas/`, which holds the Budget watcher, the opt-in eval runner and the dev source mock |
| `frontend/` | The 2 Backstage plugins, in their own pnpm workspace ([Chat widget](chat-widget.md)) |
| `eval/` | The Evaluation: the evaluation set, the pass marks, the live runner, the offline scorer and the opt-in Eval judge |
| `contracts/` | Values and file formats that 2 or more folders share: JSON files and pure TypeScript modules |
| `tests/` | Tests that span folders: CDK synth tests, architecture tests, script and doc tests. Unit tests sit next to the code they test |
| `scripts/` | The toolchain check, the dev deploy and pre-deploy checks, the identity and cost-tag checks that the dev and production deploys share (`deploy-checks.ts`), the production deploy, the quick check, the CloudFormation linter (`lint-cfn.mjs`), the dev wizard and the repo explorer builder (`scripts/repo-explorer/`); `infra/AGENTS.md` lists the deploy and check scripts |
| `deployment/` | The reviewed production configuration, `production.json`, with no secrets |
| `skills/` | The agent skill `ask-hiba`: it sends 1 question to `POST /query` and returns the cited answer |
| `bruno/` | The Bruno collection that calls the deployed API by hand ([Query the API directly](../call-the-api-by-hand.md)) |
| `sample-corpus/`, `sample-confluence/` | Invented sample pages for dev and the evaluation cases: a dev deploy copies `sample-corpus/` into the Corpus bucket, and `sample-confluence/` is loaded by hand |
| `docs/` | This documentation site; its home is the [docs home](../index.md) |

In dev, a source mock can stand in for GitLab and Confluence: it is one HTTP API and one Lambda with fixed data, plus 2 fake secrets that the importers read in place of the real tokens. It exists only with its context flag and only in dev, and synth refuses it together with enabled sync schedules.

## How the code depends on itself

We keep the core (`core/`) in the middle, the interfaces (the types in `src/modules/interfaces`) around it and the implementations (the code in `src/implementations`) outside, and every arrow reads as "depends on". No production file in `modules/` imports from `implementations/`, only `implementations/` touch AWS, and one wiring file, `compose.ts`, names the implementations. To see the rules behind these dependencies, read [The shape of the code](#the-shape-of-the-code) above.

### Who depends on whom: the API entry, the wiring file and the application

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
graph TD
    subgraph edge["API entry - src/implementations/serving"]
        ENTRY["entry.ts - Lambda handler"]
        LH["lambda-handler.ts - shared secret, origin, content type, JSON decode, auditRejected"]
    end

    subgraph compose["Wiring file"]
        CMP["compose.ts - createProductionApp"]
        ENVC["contracts/query-settings.ts - every setting, readQuerySettings"]
    end

    subgraph modules["Application - src/modules, no AWS"]
        SRV["serving/query-handler.ts - checks the body, toResponse, toAuditRecord"]
        FBH["serving/feedback-handler.ts - /feedback, checks the body"]
        SB["serving/session-binding.ts - binds a session id to x-rag-user"]
        RTR["answer-path/answer-path.ts - answer path, QueryOutcome"]
        POL["answering/answer-policy.ts - finalise"]
        CNV["conversation/conversation.ts - open, record after the Answer policy"]
    end

    ENTRY --> CMP
    ENTRY --> LH
    LH --> SRV
    LH --> FBH
    SRV --> SB
    CMP --> ENVC
    CMP --> RTR
    CMP --> POL
    SRV --> RTR
    RTR --> POL
    CMP --> CNV
    RTR --> CNV
```

### The application calls the interfaces, and everything depends on `core/`

The application calls 8 of the query Lambda's 9 interfaces directly. The 9th, `Retriever`, is called by `ConverseGeneration`, not by the application. The answer path opens the Conversation before generation and records the question and its answer after the Answer policy.

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
graph LR
    subgraph edge["API entry - src/implementations/serving"]
        LH["lambda-handler.ts - shared secret, origin, content type, JSON decode, auditRejected"]
    end

    subgraph modules["Application - src/modules, no AWS"]
        SRV["serving/query-handler.ts - checks the body, toResponse, toAuditRecord"]
        FBH["serving/feedback-handler.ts - /feedback, checks the body"]
        RTR["answer-path/answer-path.ts - answer path, QueryOutcome"]
        POL["answering/answer-policy.ts - finalise"]
        CNV["conversation/conversation.ts - open, record after the Answer policy"]
    end

    subgraph interfaces["Interfaces - src/modules/interfaces, no AWS"]
        PR["AnswerGeneration - generate returns Draft"]
        PFG["FreshnessCheck"]
        PC["CostGuard"]
        PG["Grounding"]
        PA["NonAnswerCheck"]
        PAU["AuditLog"]
        PF["Feedback"]
        PCS2["ConversationStore"]
    end

    CORE["core/ - Result, entities, errors"]

    LH --> PAU
    FBH --> PF
    SRV --> PAU
    RTR --> PFG
    RTR --> PC
    RTR --> PR
    RTR --> CNV
    CNV --> PCS2
    POL --> PG
    POL --> PA

    modules --> CORE
    interfaces --> CORE
```

### Implementations implement the interfaces

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 300, "nodeSpacing": 25, "rankSpacing": 30, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
graph LR
    subgraph interfaces["Interfaces - src/modules/interfaces, no AWS"]
        PR["AnswerGeneration - generate returns Draft"]
        PFG["FreshnessCheck"]
        PC["CostGuard"]
        PG["Grounding"]
        PA["NonAnswerCheck"]
        PAU["AuditLog"]
        PF["Feedback"]
        PCS["ConversationStore"]
    end

    subgraph implementations["Implementations - src/implementations, AWS confined here"]
        A0["bedrock/converse-generation.ts - the answer path - retriever, optional Rerank, Converse with the guardrail"]
        AH["s3vectors/hybrid-retrieval.ts - hybridRetriever, embedding and QueryVectors, toPassage, implements Retriever"]
        ACS["dynamo/dynamo-conversation-store.ts - GetItem and PutItem"]
        AFG["dynamo/dynamo-freshness-check.ts"]
        A4["dynamo/dynamo-cost-guard.ts"]
        A5["bedrock/guardrails-grounding.ts - ApplyGuardrail"]
        A6["bedrock/bedrock-non-answer-check.ts"]
        A8["cloudwatch/cloudwatch-audit-log.ts"]
        A9["dynamo/dynamo-feedback.ts"]
        AF["fake/ - test doubles"]
    end

    CORE["core/ - Result, entities, errors"]

    A0 -.implements.-> PR
    A0 -->|"retriever, hybrid"| AH
    ACS -.implements.-> PCS
    AFG -.implements.-> PFG
    A4 -.implements.-> PC
    A5 -.implements.-> PG
    A6 -.implements.-> PA
    A8 -.implements.-> PAU
    A9 -.implements.-> PF
    AF -.implement.-> interfaces

    implementations --> CORE
```

### The query Lambda's wiring file names the implementations

In tests, a separate file, `tests/support/fake-answer-path.ts`, builds the answer path from 5 fake implementations, including the Conversation store, so no AWS call is made.

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 300, "nodeSpacing": 25, "rankSpacing": 30, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
graph LR
    CMP["compose.ts - createProductionApp"]
    CFK["tests/support/fake-answer-path.ts - tests only"]

    subgraph fakes["Fakes - src/implementations/fake, no AWS"]
        F1["fake-answer-generation.ts"]
        F2["fake-cost-guard.ts"]
        F3["fake-grounding.ts"]
        F4["fake-freshness-check.ts"]
        F5["fake-conversation-store.ts"]
    end

    subgraph implementations["Implementations - src/implementations, AWS confined here"]
        A0["bedrock/converse-generation.ts - the answer path - retriever, optional Rerank, Converse with the guardrail"]
        AFG["dynamo/dynamo-freshness-check.ts"]
        A4["dynamo/dynamo-cost-guard.ts"]
        A5["bedrock/guardrails-grounding.ts - ApplyGuardrail"]
        A6["bedrock/bedrock-non-answer-check.ts"]
        A8["cloudwatch/cloudwatch-audit-log.ts"]
        A9["dynamo/dynamo-feedback.ts"]
        AH["s3vectors/hybrid-retrieval.ts - hybridRetriever"]
        ACS["dynamo/dynamo-conversation-store.ts - ConversationTable"]
        ASEC["secrets/extension-secret.ts - secret-header mode only"]
    end

    CMP --> A0
    CMP --> AH
    CMP --> ACS
    CMP --> AFG
    CMP --> A4
    CMP --> A5
    CMP --> A6
    CMP --> A8
    CMP --> A9
    CMP --> ASEC
    CFK --> F1
    CFK --> F2
    CFK --> F3
    CFK --> F4
    CFK --> F5
```

## The rules that tests check

These 6 rules must always hold, and a test checks each one.

| Invariant | Rule | Evidence |
|---|---|---|
| C1, citation integrity | Every ResponseCitation points to a passage that is really in the Evidence, and an answer whose citations resolve to nothing is refused. | Requirement ANS-5 in [Requirements](requirements.md#answering) |
| G1, grounding | An Answer passes the Grounding check or is refused. The check only blocks and never edits the Answer. It runs once, after generation, with all 3 inputs: source, query and answer. The in-call guardrail checks the input and personal data only, and it is not a grounding check. The threshold is provisional. | `AnswerPolicy.finalise`, through `ApplyGuardrail`; AGENTS.md rule 5; [ADR-0008](../adr/0008-every-answer-passes-1-grounding-check-and-a-refusal-is-a-normal-reply.md) |
| R1, refusal | When the Evidence is not enough, the system says "I couldn't find an answer to this in the docs." instead of guessing, and writes the reason to the audit log as a Step. A non-answer shows the model's reply and counts as refused. | `AnswerPolicy.finalise` |
| F1, freshness | A deleted document stops being cited only after a successful Ingestion job; until then, old vectors can still appear in answers. For urgent removal, use the [withdrawal procedure](../operations.md#withdrawn-content), and use the Spend stop when every answer must stop at once. A stale or unreadable index still answers, the response reports the index age and completeness, and the audit record keeps a failed status read. | [ADR-0027](../adr/0027-a-stale-or-unreadable-index-still-answers-and-says-so.md) |
| I1, incremental ingestion | The importers write an S3 object only when a SHA check shows that its content changed, so we never start a re-embed of an unchanged document. How fast the Knowledge Base stops returning a deleted document is AWS behaviour, and we do not guarantee it. | `ingestion/core/scope-run.ts`; deletion speed is left out by decision in [Requirements](requirements.md#left-out-by-decision) |
| B1, budget | The org-wide daily question cap cannot be exceeded. It is an atomic counter, not a cost estimate per call. | Context `dailyCap`; [ADR-0007](../adr/0007-3-independent-layers-control-the-cost-of-the-whole-project.md) |

## Where each glossary term is built

In order to find the code behind a glossary term, look up the term in the table below. It lists the code, resource or setting that builds the term. To see how a sync locks a source, keeps the state of each project or space in one file and continues a conversation, read the [AWS architecture](architecture.md) page.

| Term | Built by |
|---|---|
| Passage | `toPassage`, from an S3 Vectors result |
| Evidence | `ConverseGeneration` |
| Draft | Each implementation of `AnswerGeneration` |
| Step | Code type `Step`, field `steps`; the Steps go to the audit log, never into the response |
| Citation | `parseCitationMarkers` in `ConverseGeneration` |
| ResponseCitation, Answer | The Answer policy (`AnswerPolicy.finalise`) |
| Identifier | The GitLab importer, which can read identifiers from front matter ([ADR-0024](../adr/0024-the-application-keeps-its-data-in-3-dynamodb-tables.md)) |
| Index age, Stale, Partial | The `/query` response field `index: { updatedAt, stale, partial }`; `DynamoFreshnessCheck`; context `indexWarnAfterHours` ([configuration reference](../deploy/configuration-reference.md#optional-context-keys)) |
| Metadata file | `<file>.metadata.json`; `ingestion/core/metadata.ts` |
| Page edit date | `modified_at` in the metadata file (`ingestion/core/metadata.ts`); shown to the model as "last updated" by `passageHeader` (`src/core/passage-header.ts`) |
| Allowlist | Context `gitlabProjects` and `confluenceSpaces`, packaged as `allowed-projects.json` and `allowed-spaces.json`; `loadAllowlist` (`ingestion/aws/allowlist.ts`) |
| Sync State | 1 state file per project or space: `ingestion/core/state.ts`, `ingestion/core/scope-file.ts`, `ingestion/aws/state-store.ts`; field `ownerMark` |
| Removal marker | The deletion in `ingestion/core/scope-run.ts` of a document's object and metadata file; no marker object exists |
| Import completeness | `importComplete` in the index request |
| Last complete sync | The `source#<source>` item, written by `FinaliseResult` (`ingestion/handlers/finalise-index.ts`) |
| Source lock | The `lock#<source>` item; `ingestion/aws/source-lock.ts`, `DynamoSourceLock`, field `lockOwner`, error `LockLost` |
| Held-back document | `heldBack` in the state file; reasons `unread-3-runs`, `not-utf8`, `metadata-malformed`, `metadata-over-budget`; alarms `GitLabImportHeldBackAlarm` and `ConfluenceImportHeldBackAlarm` |
| Rate limit | `requestsPerMinute` in context `sourceImport.<source>` (`infra/constructs/sync-timing.ts`) |
| Skip | The state `Skipped` of ImportSource |
| Importer call | The `CallImporter` state, which runs inside the separate execution that the Map state `ImportProjectsOrSpaces` starts for each project or space |
| Hybrid search | `hybridRetriever` (`src/implementations/s3vectors/hybrid-retrieval.ts`); audit field `hybridFallback` |
| Conversation | `Conversation` (`src/modules/conversation/conversation.ts`), `DynamoConversationStore`, `ConversationTable`; setting `conversationWindowTurns` |
| Session id | `sessionId` in the response, header `x-rag-session-id`; signing in `src/modules/serving/session-binding.ts`; audit field `sessionHash` |
| Guardrail | `InputOutputGuardrail`, sent in the `Converse` call by `ConverseGeneration` |
| Audit record | Log group `/rag/audit-retrieval`; `toAuditRecord`; types `Step` and `RetrievedSource`; fields `steps`, `retrievedSources`, `indexReadError` |
| Trace id | `traceId` in the `/query` response and in `POST /feedback` |
| Feedback | `POST /feedback` (`src/modules/serving/feedback-handler.ts`); the Pipe `FeedbackNotify` |
| Backstage backend | `frontend/packages/backstage-plugin-rag-backend` ([Chat widget](chat-widget.md)) |
| Chat UI | The answer view-model, `frontend/packages/backstage-plugin-rag/src/chat/answer-view-model.ts` |
| Budget watcher | `infra/lambdas/budget-watcher/` |
| Evaluation | `eval/`; sample set `eval/evaluation_set.json` and `eval/pass_marks.json`; company set in `eval/company/`; scorer `eval/score-cli.ts`; [CI pipeline](../ci-pipeline.md) |

## Extension points

The system can change without a redesign at the interfaces (a new implementation attaches through the wiring file, as [Interfaces and implementations](#interfaces-and-implementations) shows), the query Lambda settings and the sync constructs. To find the test that pins each change, read the fuller table in [When you change something](../when-you-change-something.md#where-to-change-the-code).

### Query Lambda settings

The query Lambda reads every setting through one reader, which lists each variable with its context key, parser and default, and the stack writes them to the Lambda environment from the same list. There are 28 variables: 15 have their own context key, 5 follow from other context, and 8 are fixed by the stack. Missing configuration fails at cold start and the code does not fall back to a guessed value, which is why the model ARN has no default. Every context parser rejects an invalid value and accepts only the documented conversions, such as a number or a boolean given as a string, and an architecture test checks that the Lambda reads no variable that the infrastructure cannot set.

At cold start, 15 variables are required. Synth runs without `MODEL_ARN`, but a cold start fails. The other 13 are optional: an empty `FRESHNESS_REQUIRED_SOURCES` means no source, `API_PROTECTION` is `none` by default, and `API_PROTECTION_SECRET_ARN` is required in mode `secret-header`.

The `groundingThreshold` and `guardrailTier` context keys have no variable of their own: they change a guardrail, and the stack passes the new guardrail version. The embedding model setting also replaces the Knowledge Base, because the embedding model cannot change in place.

| What | Exact name |
|---|---|
| Settings list | `contracts/query-settings.ts`; `readQuerySettings`, `toQueryLambdaEnv` |
| Context parsers | `parseQueryContext` in `contracts/query-settings.ts`, called by `infra/retrieval-stack.ts`; the shared value parsers (`parseCsv`, `parseBoolean`, `parseOnOff`, `parseOptionalPositiveInteger`, `parseEmbeddingModelArn`, `parseRefusalAlarmSetting`) in `infra/config.ts`; source import validation in `infra/source-import-settings.ts` |
| Env test | `tests/architecture/env-contract.architecture.test.ts` |
| Deploy values | [Configuration reference](../deploy/configuration-reference.md) |

### Sync and sources

Each sync machine takes one entry per source: the index machine takes the source name and its data source id, and the import machine takes the source's import and cleanup Lambdas, its projects or spaces and its settings. A source's fixed facts are one entry in a registry, and a list of indexed prefixes drives data source creation, the Knowledge Base role grants and the seed path.

In ingestion, the core code depends only on interfaces, and no source imports another. Therefore a new source is one scope adapter with the 2 operations `list` and `read`, plus a Lambda entry file that calls the import runner, and the new source joins the sync by sending the same index request as the other sources. A third source still needs more than one array entry, and the "Adding a source" checklist in the ingestion `AGENTS.md` lists every step.
