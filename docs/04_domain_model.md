# RAG System - Domain Model

> The glossary, with the full definition of every term, is `GLOSSARY.md`. This page adds who builds
> each concept and the rules (invariants) the tests check.

## What the system does today

A User asks a Question. The system finds passages in the indexed GitLab and Confluence pages, writes an answer from them, and checks the answer before it returns it.

The system is 2 stacks. A stack is one group of AWS resources that is deployed together. The ingestion stack holds the source copies in S3, the importers, the 2 sync machines (ImportSource and IndexSource) and the Knowledge Base. The Knowledge Base is the Bedrock service that cuts documents into chunks, turns them into embeddings and searches them, and its vector store is S3 Vectors. The retrieval stack holds the query Lambda, the guardrails, the cost guard and the audit log.

The query Lambda then runs 1 fixed pipeline:

```
freshness check → cost guard → generate (AnswerGeneration) → Answer policy
```

| Where it lives | Name |
|---|---|
| Ingestion stack | `RagIngestionStack` |
| Retrieval stack | `RagRetrievalStack` |
| Stack split, index | ADR-0016, ADR-0017 |
| Pipeline | `src/modules/router/router.ts` |

## The answer interface: `AnswerGeneration`

Our code calls the answer engine through an interface, which is the type through which our code calls an outside service. The interface hides the engine. The engine and its test fake return the same thing: a **Draft**.

| Implementation | When it runs | What it does |
|---|---|---|
| `ConverseGeneration` | Always (the 1 production implementation, D-203) | Hybrid retrieval on the S3 Vectors index (`QueryVectors`), an optional Rerank, then `Converse` with the input-output guardrail. It rewrites a follow-up for retrieval. `Conversation` (`src/modules/conversation/`) saves the turn after the Answer policy. |
| `FakeAnswerGeneration` | Tests only | Returns a canned Draft, so Router and module tests need no Bedrock. |

Only 1 wiring file in `src/` chooses the implementation. No implementation loops over searches, so the system has no agentic loop. The only second search is a fallback: when the text field of the index is not ready, retrieval runs the same query vector-only. This is an owner decision on cost and control.

| Where it lives | Name |
|---|---|
| Interface | `src/modules/interfaces/answer-generation.ts` (ADR-0012) |
| Wiring file | `src/compose.ts` (AGENTS.md rule 3) |
| Shape check across implementations | `answer-generation-fake-contract.test.ts` |
| No agentic loop | AGENTS.md rule 5 |

## The chain from question to answer

A Question becomes a Draft, and the Answer policy turns the Draft into an Answer:

```
Question → Draft (text + Evidence + steps) → Answer (+ ResponseCitations)
```

The Knowledge Base owns chunking and indexing. Answering searches the S3 Vectors index directly, which ranks the passages, and an optional Rerank reorders them. Our domain is about routing, evidence handling and the answer policy.

## Concepts

Each definition is short, and `GLOSSARY.md` holds the words to avoid.

| Concept | Definition | Built by |
|---|---|---|
| **Question** | What a User asks: text and optional filters. The Backstage backend also sends a hash of the signed-in user. In the shared-secret mode the API trusts that hash and binds a conversation to it. In the default mode the API is public, so it has no trusted user identity. Names: header `x-rag-user`; modes `secret-header` and `none`; the accepted risk is ADR-0019. | ours |
| **Identifier** | An exact string that names a thing. Hybrid search finds it in the page text; there is no separate lookup (ADR-0024). GitLab front matter can declare identifiers as metadata, for evaluation drafting. | ours |
| **Passage** | One retrieved piece of text, with its source URI, title, date, S3 key and, where the API gives one, a score. | S3 Vectors result, wrapped by us |
| **Evidence** | The passages that support an answer, and the Citations that point into them. It holds no generated text. | S3 Vectors result, wrapped by us |
| **Draft** | What an implementation hands the Answer policy: the generated text, its Evidence and its steps. An empty text means "nothing to cite" and leads to a Refusal. | ours (built by each implementation) |
| **Step** | 1 diagnostic step in a Draft or Answer (code type `Step`, field `steps`), for example `guardrail-intervened/input` or `no-evidence`. It goes to the audit log, never into the response. | ours |
| **Sufficiency** | The judgement that the Evidence is enough. No production engine computes it: an answer with no cited passage is refused, and the non-answer check checks the rest (ADR-0008). | ours (Answer policy) |
| **Answer** | The response the Answer policy releases: text, ResponseCitations, and a `refused` flag. | ours (Answer policy) |
| **Citation** | A small internal pointer from the answer to a Passage in the Evidence. | S3 Vectors shape, exposed by us |
| **ResponseCitation** | The citation the User sees: a title and a URL (the wire also carries a snippet and a date; the chat shows only the link). The User can check C1 with it. | ours (Answer policy) |
| **Daily question cap** | The org-wide count of Questions per UTC day. Each guarded generation attempt counts once, retries included (ADR-0005/0007). | ours (cost guard) |
| **Removal marker** | The scope run deletes the S3 object and the metadata file of a document the source no longer lists. No marker object exists. Old indexed passages can still appear in answers until a Knowledge Base ingestion job of that source ends `COMPLETE`. | ours (ingestion engine) |
| **Last complete sync** | The record that 1 source was captured and indexed fully. Every answer reports the oldest one as `index.updatedAt`. | ours (ingestion engine) |

## Invariants (the rules tests check)

An invariant is a rule that tests check.

- **C1 - Citation integrity:** every ResponseCitation points to a passage that is really in the Evidence.
  An answer whose citations resolve to nothing is refused.
- **G1 - Grounding:** an Answer passes the guardrail contextual-grounding check or is refused.
  The check only blocks and never edits the Answer.
  It runs once, after generation, with all 3 inputs: source, query and answer.
  The in-call guardrail on `ConverseGeneration` checks input and PII only. It is not a grounding check.
  The threshold is provisional.
- **R1 - Refusal:** when the Evidence is not enough, the system says "I couldn't find an answer to this in the docs." instead of guessing. A non-answer shows the model's own reply, counted as refused.
  It writes the reason to the audit log as a Step.
- **F1 - Freshness:** a removal marker takes effect after a successful indexing job. Until then, old vectors can still appear in answers.
  For urgent removal, use the [withdrawal procedure](RUNBOOK.md#withdrawn-content). Use the Spend stop when every answer must stop immediately.
  A stale or unreadable index still answers. The response reports the index age and completeness, and the audit record keeps a failed status read.
- **I1 - Incremental ingestion:** the importers write an S3 object only when its content really changed, which a SHA check decides.
  So we never start a re-embed of an unchanged document.
  How fast the Knowledge Base stops returning a deleted document is AWS behaviour, not ours to guarantee.
- **B1 - Budget:** the org-wide daily question cap cannot be exceeded.
  It is an atomic counter, not a cost estimate per call.

| Invariant | Where it lives |
|---|---|
| C1 | FR-ANS-05 |
| G1 | `AnswerPolicy.finalise`, through `ApplyGuardrail`; AGENTS.md rule 5; ADR-0008 |
| I1 | NFR-FRESH-07 (deletion speed) |
| B1 | Context `dailyCap`; values in `DEPLOYER.md`, "The file, filled"; ADR-0005, ADR-0007 |

## How the glossary terms are built

The glossary (`GLOSSARY.md`) says only what each word means. This table holds the implementation facts.

| Term | Implementation |
|---|---|
| **Developer, Deployer** | AGENTS.md "Two roles". The Deployer starts at `DEPLOYER.md` and may change only the settings it lists. |
| **Owner** | Works from `docs/RUNBOOK.md`; alarms go to `opsAlertEmail`. Allowed on the GitLab `production` environment; reads the `deployment:review` diff (`DEPLOYER.md` section 4). |
| **Run** | 1 Step Functions execution of ImportSource (1 Source) or IndexSource (`infra/constructs/import-source-construct.ts`, `index-source-construct.ts`). |
| **Index age, Stale, Partial** | The `/query` response field `index: { updatedAt, stale, partial }`. The details are below. | |
| **Ingestion** | `RagIngestionStack` (ADR-0016): the importers, the 2 Sync machines, the Corpus bucket and the Knowledge Base. |
| **Answering** | `RagRetrievalStack` (ADR-0016): the query Lambda, the guardrails, the cost guard and the audit log. |
| **Metadata file** | `<file>.metadata.json`, the AWS term. The Knowledge Base on S3 Vectors caps it at 1 KB and 35 keys (AGENTS.md, "Cannot change in place"). |
| **Allowlist** | CDK context `gitlabProjects` and `confluenceSpaces`. They are packaged as `allowed-projects.json` and `allowed-spaces.json` in the importer's deployment package, not as environment variables, so a change needs a redeploy. A missing, empty or malformed file stops the importer at start. |
| **Sync State** | 1 state file per project or space, with an owner mark that makes resume after a crash safe. The details are below. | |
| **Removal marker** | The scope run (`ingestion/core/scope-run.ts`) deletes the object and its metadata file for documents that the Source does not list. No marker object exists; the term names the deletion. |
| **Import completeness** | A file that was listed but could not be fetched is kept, with no removal marker, and makes the import incomplete (`importComplete: false` in the index request). |
| **Last complete sync** | Written only when the Ingestion job ended in success with no document failures, and the import was complete. The details are below. |
| **Source lock** | 1 DynamoDB item per Source, `lock#<source>`, with the owner `import#<run>` or `index#<run>` (ADR-0022). The details are below. | |
| **Held-back document** | The importer holds back a document (`heldBack` in the code) whose metadata file is over 921 bytes or 30 keys or is malformed, that is not UTF-8, or that failed to read in 3 runs (AGENTS.md). A body has no size cap. The importer reads a document held back after 3 failed reads (`unread-3-runs`) again on every import; any other held-back document only when its source version changes. Alarm `GitLabImportHeldBackAlarm`. |
| **Rate limit** | The `requestsPerMinute` setting per source, in `sourceImport.<source>` (`infra/constructs/sync-timing.ts`). |
| **Skip** | The run ends in the state `Skipped`, writes nothing for that Source and sends no email. A source that another run owns, or an active source indexing job, causes a Skip. |
| **Importer call** | ImportSource runs 1 Standard child execution per project or space (the Map state `ImportProjectsOrSpaces`). The details are below. | |
| **Knowledge Base** | Amazon Bedrock Knowledge Base on S3 Vectors (ADR-0017), declared as native CloudFormation (AGENTS.md rule 12), with semantic chunking (ADR-0021). The details are below. | |
| **Hybrid search** | 1 S3 Vectors `QueryVectors` call: BM25 keyword search on the field `AMAZON_BEDROCK_TEXT` plus vector search, merged with reciprocal rank fusion. While that field is still building, the search runs on vectors only and the audit record says `hybridFallback`. |
| **SystemStateTable** | The shared DynamoDB table for operational records (CDK id `FreshnessTable`, env `SYSTEM_STATE_TABLE_NAME`). Keys: `lock#<source>`, `source#<source>`, `spend-stop`, `count#<date>` (ADR-0024). |
| **Conversation** | `ConversationTable` keeps the last 6 turns (setting `conversationWindowTurns`, D-273), a refused turn with an empty answer; only answered turns reach the model. A session expires 24 h after its last turn (retention: [data-flow inventory](system/data-flow-inventory.md)). A follow-up is rewritten into a standalone Question for retrieval. |
| **Session id** | The API returns it as `sessionId`; the chat UI sends it back in the header `x-rag-session-id`. The details are below. | |
| **Guardrail** | The input-output Bedrock guardrail, sent in the `Converse` call by `ConverseGeneration` (D-118, D-125). The details are below. | |
| **Audit record** | 1 JSON line per request in the log group `/rag/audit-retrieval` (retention: [data-flow inventory](system/data-flow-inventory.md)). It holds the `steps` list (code type `Step`), `retrievedSources`, the retrieved keys with scores and a `cited` flag (code type `RetrievedSource`), and `indexReadError` when the status read fails. |
| **Trace id** | `traceId` in the `/query` response and in `POST /feedback`. |
| **Feedback** | `POST /feedback` (`src/modules/serving/feedback-handler.ts`). A thumbs-down sends 1 email through the EventBridge Pipe `FeedbackNotify` (D-270). |
| **Backstage backend** | `frontend/packages/backstage-plugin-rag-backend`. In mode `secret-header` it sends the header `x-rag-shared-secret` (ADR-0020). |
| **Chat UI** | The Backstage chat widget builds its screen from the answer view-model (`frontend/packages/backstage-plugin-rag/src/chat/answer-view.ts`). |
| **Test MCP gateway** | An Amazon Bedrock AgentCore Gateway in front of `POST /query` in dev. It offers the MCP tool `ask_the_docs`, has no sign-in, and stays until the company gateway exists (D-207). How to connect: `docs/connect-ai-coding-tool.md`. |
| **Spend stop** | The item `pk=spend-stop` in SystemStateTable. While set, every Question gets HTTP 429 `cost/spend-stop` ("Paused: spending limit"). It stops answering, not the Sync. Set and clear by hand: `docs/RUNBOOK.md`. |
| **Budget watcher** | The Lambda in `infra/lambdas/budget-watcher/` reads the AWS Budgets notification and sets the Spend stop at 100 % of the monthly budget. |
| **Daily question cap** | 1 atomic counter per UTC day, `pk=count#<date>` in SystemStateTable, in `src/implementations/dynamo/dynamo-cost-guard.ts` (ADR-0005, ADR-0007). See invariant B1. |
| **Non-answer check** | `BedrockNonAnswerCheck` asks a model for 1 word, ANSWERED or not, after Grounding passes (ADR-0008). Env `NON_ANSWER_CHECK=off` turns it off; its model is context `nonAnswerCheckModelArn`, else `modelArn`. If the check itself fails, the answer goes through. |
| **Evaluation** | `eval/`. 3 parts: an Evaluation set, scoring with an optional Eval judge, and a Pass mark per category. It calls only `/query`. The details are below. | |

### Details of the long terms

The table rows above stay short. Each term below has its full facts in a list.

**Index age, Stale, Partial**

- `updatedAt` is the oldest Last complete sync capture time, or `null` if any Source has no readable record. A failed status read also reports `null`, with `stale: true` and `partial: false`.
- `stale` is true when `updatedAt` is `null` or older than context `indexWarnAfterHours` (default 48) (D-75).
- `partial` is true when a Source has a held-back document or a project or space it could not read (D-74).

**Sync State**

- Each state file holds: the cursor (GitLab: default branch and HEAD SHA; Confluence: space id), per document the version identity and the SHA-256 and ETag of the body and of the metadata file, the held-back and failure records, an `unreadable` record, the paused listing of a call that stopped, the owner mark (`invocation` and `expiresAt`), the `inFlight` keys of the batch that is writing, and the `refetch` keys of a dead call.
- Path: `ingestion/aws/state-store.ts` writes `ingestion-state/<source>/<URL-encoded project or space>.json`. The file has no format version number: a strict parser (`ingestion/core/state.ts`) refuses any other shape with `StateCorruptError`.
- The file holds paths, ids and hashes, never document text. Keys inside it are relative to the project or space.
- Each importer reads and writes only its own source's prefix.

**Last complete sync**

- Answering reads it before every Question. Every Answer and Refusal reports the oldest one as `index.updatedAt`.
- It never pauses answering. The response says `stale` when it is missing or older than `indexWarnAfterHours` (default 48), and `partial` when a Source could not update some content (D-75).
- A failed status read also answers, with an unknown index age and a stale warning. The audit record keeps the raw read failure as `indexReadError`. The Spend stop and the daily cap still stop answering.

**Source lock**

- The `lockOwner` field names the machine and run. `AcquireImport` (acceptance Lambda, `acquireImport`) takes the lock at each schedule or skips. IndexSource moves it to `index#<run>`.
- Expiry is fixed and nothing renews it: import 45,000 s from its start (12 h + 30 min queue handoff), index 86,400 s from the IndexSource start.
- The next schedule recovers a lock whose holder ended. An index holder qualifies once its recorded job (`indexJobId`, written by `RecordIndexJob`) has ended. With no recorded job, 1 complete Bedrock inspection must find no active job. An import holder qualifies after its expiry plus the 960 s drain.
- `FinaliseResult` releases the lock conditionally, or commits the Last complete sync and deletes the lock in 1 transaction.
- Code: `ingestion/aws/source-lock.ts`, `DynamoSourceLock`, `lockOwner`, `LockLost`.

**Importer call**

- The `ImportBatch` state calls the importer Lambda in calls. Each call returns `more`, `retry`, `complete` or `failed`.
- No call cap exists. The 12 h parent timeout normally ends a child first, and AWS's 25,000-event history limit is the backstop (D-265).

**Knowledge Base**

- It has no hybrid search or reranker of its own on S3 Vectors, so Answering calls the index directly.
- An option, off by default, reranks with Bedrock Rerank in eu-central-1, because eu-west-1 has no Rerank.

**Session id**

- In mode `secret-header` it is a signed session id (the id plus an HMAC) that only the same signed-in user can use. In mode `none` it is the raw id (D-122).
- The audit record keeps only its SHA-256 (`sessionHash`). "New conversation" in the chat UI drops it.
- A session with an expired (`ttl <= now`), missing or invalid `ttl` has no history. The next turn starts a new session id with a fresh 24 h `ttl` (D-268).

**Guardrail**

- It filters the question with 5 content filters (3 at MEDIUM, 2 at HIGH) and a prompt-attack filter. On the answer it only masks PII (not NAME, EMAIL, PHONE, USERNAME); no content filter runs on the answer (D-304).
- An input block becomes an empty Draft with `Evidence.guardrailBlocked`, refused with `GUARDRAIL_BLOCK_TEXT`.
- An output block carries no citation marker, so it becomes an empty Draft with the steps `guardrail-intervened/output` and `no-evidence`, refused with the ordinary refusal text. A masked answer keeps `guardrail-intervened/output` in its audit record and goes on to grounding.
- Grounding runs on a second Bedrock guardrail through `ApplyGuardrail`; it is not part of this term.

**Evaluation**

- The sample set holds 28 starter cases over the sample corpus (`eval/evaluation_set.json`, `eval/pass_marks.json`).
- The Deployer saves the company set in `eval/company/evaluation_set.json` and `eval/company/pass_marks.json`. That folder exists only in the company copy of this repository. The runner and the scorer (`eval/score.ts`) use the files when they exist (D-226).
- CI runs no live Evaluation. The `eval-gate` CI job always checks that the scorer fails on a below-pass-mark fixture. When `EVAL_OBSERVATIONS` supplies real scores, a score below a pass mark fails the job, and that blocks the deployment review. See `docs/ci-pipeline.md`.

## What stays ours, and why

We keep these parts ourselves.

- **The Answer policy** - the 1 place that decides whether an answer leaves the system.
- **Daily question cap, Removal marker, Last complete sync** - the cost and freshness guarantees.
