# Domain model

In order to go from a [glossary](glossary.md) term to the code that builds it, this page shows how the terms fit together in the code, which rules (invariants) tests check, and which code builds each glossary term. The query Lambda, the AWS Lambda function that answers each question, runs one fixed path for every question, and our domain is that path: the evidence it gathers and the policy that decides whether an answer goes out.

## The chain from question to answer

A Question becomes a Draft, and the Answer policy, the code that decides whether a Draft becomes an Answer, turns the Draft into an Answer:

```
Question → Draft (text + Evidence + steps) → Answer (+ ResponseCitations)
```

For each question the answer path reads how old the index is, runs the cost guard, generates a Draft, the generated text with its Evidence and steps, through the `AnswerGeneration` interface, and then runs the Answer policy. The Knowledge Base is the Bedrock service that owns chunking and indexing. Answering searches the S3 Vectors index directly, which ranks the passages, and an optional Rerank model reorders them.

Our code calls the answer generation through an interface, a TypeScript type that names the operation and hides which AWS service does it. The production implementation and its test fake both return a Draft, and only the wiring file chooses the implementation. No implementation loops over searches, so the system has no agentic loop, where the model decides by itself to search again before it answers, a choice we made on cost and control. The only second search is a fallback: when the text field of the index is not ready, retrieval runs the same query with vectors only.

| Implementation | When it runs | What it does |
|---|---|---|
| `ConverseGeneration` | Always, the 1 production implementation | Hybrid retrieval on the S3 Vectors index, an optional Rerank, then `Converse` with the input-output guardrail. It rewrites a follow-up for retrieval. |
| `FakeAnswerGeneration` | Tests only | Returns a canned Draft, so the answer path and module tests need no Bedrock. |

| What | Where |
|---|---|
| Answer path | `src/modules/answer-path/answer-path.ts` |
| Interface | `src/modules/interfaces/answer-generation.ts` ([ADR-0012](adr/0012-a-port-is-a-real-seam-only-with-2-production-adapters.md)) |
| Wiring file | `src/compose.ts` (AGENTS.md rule 3) |
| Test of the implementations | `answer-generation-fake-contract.test.ts` |
| 1 production implementation, no agentic loop | [D-203](decision-log.md#d-203), AGENTS.md rule 5 |

## Concepts on the chain

Each concept on the chain is a type or a value that the code passes from step to step.

| Concept | What it holds | Built by |
|---|---|---|
| Question | The text and, for a follow-up, the session id. The Backstage backend plugin, the server-side part of the chat that runs inside Backstage, also sends a hash of the signed-in user, which the API trusts only when the API runs in protection mode `secret-header`, the mode that accepts only requests with the shared secret header. | The chat client and the backend plugin |
| Passage | 1 retrieved piece of text, with its source URI, title, date, S3 key and, where the API gives one, a score | `toPassage`, from an S3 Vectors result |
| Evidence | The passages that support an answer, and the Citations that point into them. It holds no generated text. | `ConverseGeneration` |
| Draft | The generated text, its Evidence and its steps. An empty text means "nothing to cite" and leads to a Refusal. | Each implementation of `AnswerGeneration` |
| Step | 1 diagnostic step, such as `guardrail-intervened/input` or `no-evidence`. It goes to the audit log, never into the response. | Code type `Step`, field `steps` |
| Citation | An internal pointer from a span of the answer to 1 Passage in the Evidence. It never reaches the caller. | `parseCitationMarkers` in `ConverseGeneration` |
| ResponseCitation | The citation the User sees: a title and a URL. The wire also carries a snippet and a date. The chat shows the link and, when the source has one, the date. | The Answer policy |
| Answer | The response the Answer policy releases: text, ResponseCitations and a `refused` flag | The Answer policy |
| Identifier | An exact string that names a thing. Hybrid search finds it in the page text, and there is no separate lookup. GitLab front matter can declare identifiers as metadata for evaluation drafting. | The GitLab importer ([ADR-0024](adr/0024-the-application-keeps-its-data-in-3-dynamodb-tables.md)) |

## The rules that tests check

These 6 rules must always hold, and tests check each one.

| Invariant | Rule | Evidence |
|---|---|---|
| C1, citation integrity | Every ResponseCitation points to a passage that is really in the Evidence, and an answer whose citations resolve to nothing is refused. | Requirement ANS-5 in [Requirements](system/requirements.md#answering) |
| G1, grounding | An Answer passes the contextual grounding check or is refused. The check only blocks and never edits the Answer. It runs once, after generation, with all 3 inputs: source, query and answer. The in-call guardrail checks the input and personal data only, and it is not a grounding check. The threshold is provisional. | `AnswerPolicy.finalise`, through `ApplyGuardrail`; AGENTS.md rule 5; [ADR-0008](adr/0008-every-answer-passes-1-grounding-check-and-a-refusal-is-a-normal-reply.md) |
| R1, refusal | When the Evidence is not enough, the system says "I couldn't find an answer to this in the docs." instead of guessing, and writes the reason to the audit log as a Step. A non-answer shows the model's own reply and counts as refused. | `AnswerPolicy.finalise` |
| F1, freshness | A deleted document stops being cited only after a successful indexing job; until then, old vectors can still appear in answers. For urgent removal, use the [withdrawal procedure](operations.md#withdrawn-content), and use the Spend stop when every answer must stop at once. A stale or unreadable index still answers, the response reports the index age and completeness, and the audit record keeps a failed status read. | [ADR-0027](adr/0027-a-stale-or-unreadable-index-still-answers-and-says-so.md) |
| I1, incremental ingestion | The importers write an S3 object only when a SHA check shows that its content changed, so we never start a re-embed of an unchanged document. How fast the Knowledge Base stops returning a deleted document is AWS behaviour, and we do not guarantee it. | `ingestion/core/scope-run.ts`; deletion speed is left out by decision in [Requirements](system/requirements.md#left-out-by-decision) |
| B1, budget | The org-wide daily question cap cannot be exceeded. It is an atomic counter, not a cost estimate per call. | Context `dailyCap`; [ADR-0007](adr/0007-3-independent-layers-control-the-cost-of-the-whole-project.md) |

## Where each glossary term is built

In order to find the code behind a glossary term, look up the term in the table below, which lists the code, resource or setting that builds it. To see how these parts work together, such as how a sync locks a source so that only one sync of it runs at a time, how it keeps the state of each project or space in one file, and how a follow-up question continues a conversation, read the [architecture reference](system/architecture.md).

| Term | Built by |
|---|---|
| Developer, Deployer | AGENTS.md "Two roles"; the Deployer starts at the [deployer guide](deployer-guide.md) |
| Owner | Works from `docs/RUNBOOK.md`; alarms go to context `opsAlertEmail` |
| Sync machine, Run | Step Functions constructs `ImportSource` and `IndexSource` (`infra/constructs/import-machine.ts`, `index-machine.ts`, [D-266](decision-log.md#d-266)) |
| Index request | `indexRequest` in `contracts/sync-protocol.contract.json` ([ADR-0022](adr/0022-each-source-import-ends-with-a-queued-index-request.md)) |
| Index age, Stale, Partial | The `/query` response field `index: { updatedAt, stale, partial }`; `DynamoFreshnessCheck`; context `indexWarnAfterHours` (default 48, [D-75](decision-log.md#d-75)); partial [D-74](decision-log.md#d-74) |
| Ingestion, Answering | `RagIngestionStack` and `RagRetrievalStack` ([ADR-0016](adr/0016-the-system-is-2-stacks-around-a-knowledge-base-on-our-own-s3-vector-bucket.md)) |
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
| Importer call | The `ImportBatch` state, which runs inside the separate execution that the Map state `ImportProjectsOrSpaces` starts for each project or space |
| Knowledge Base | `S3VectorsKbConstruct` (`infra/constructs/s3-vectors-kb-construct.ts`), native CloudFormation (AGENTS.md rule 12), semantic chunking ([ADR-0021](adr/0021-both-knowledge-base-data-sources-use-semantic-chunking.md)) |
| Hybrid search | `hybridRetriever` (`src/implementations/s3vectors/hybrid-retrieval.ts`); audit field `hybridFallback` |
| SystemStateTable | CDK id `FreshnessTable`, env `SYSTEM_STATE_TABLE_NAME`; keys `lock#<source>`, `source#<source>`, `spend-stop`, `count#<date>` ([ADR-0024](adr/0024-the-application-keeps-its-data-in-3-dynamodb-tables.md)) |
| Conversation | `Conversation` (`src/modules/conversation/conversation.ts`), `DynamoConversationStore`, `ConversationTable`; setting `conversationWindowTurns` ([D-273](decision-log.md#d-273)) |
| Session id | `sessionId` in the response, header `x-rag-session-id`; signing in `src/modules/serving/session-binding.ts` ([D-122](decision-log.md#d-122)); audit field `sessionHash`; expiry [D-268](decision-log.md#d-268) |
| Guardrail | `InputOutputGuardrail`, sent in the `Converse` call by `ConverseGeneration` ([D-118](decision-log.md#d-118), [D-125](decision-log.md#d-125)) |
| Audit record | Log group `/rag/audit-retrieval`; `toAuditRecord`; types `Step` and `RetrievedSource`; fields `steps`, `retrievedSources`, `indexReadError` |
| Trace id | `traceId` in the `/query` response and in `POST /feedback` |
| Feedback | `POST /feedback` (`src/modules/serving/feedback-handler.ts`); the Pipe `FeedbackNotify` ([D-270](decision-log.md#d-270)) |
| Backstage backend | `frontend/packages/backstage-plugin-rag-backend` ([Chat widget](system/chat-widget.md)) |
| Chat UI | The answer view-model, `frontend/packages/backstage-plugin-rag/src/chat/answer-view-model.ts` |
| Spend stop | The item `pk=spend-stop` in SystemStateTable; error kind `cost/spend-stop` |
| Budget watcher | `infra/lambdas/budget-watcher/` |
| Daily question cap | The item `pk=count#<date>`, in `src/implementations/dynamo/dynamo-cost-guard.ts` ([ADR-0007](adr/0007-3-independent-layers-control-the-cost-of-the-whole-project.md)) |
| Non-answer check | `BedrockNonAnswerCheck`; env `NON_ANSWER_CHECK=off` turns it off; model from context `nonAnswerCheckModelArn`, else `modelArn` ([ADR-0008](adr/0008-every-answer-passes-1-grounding-check-and-a-refusal-is-a-normal-reply.md)) |
| Evaluation | `eval/`; sample set `eval/evaluation_set.json` and `eval/pass_marks.json`; company set in `eval/company/` ([D-226](decision-log.md#d-226)); scorer `eval/score-cli.ts`; [CI pipeline](ci-pipeline.md) |
