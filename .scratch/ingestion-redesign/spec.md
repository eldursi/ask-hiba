# Ingestion redesign: design and plan

Status: ready-for-agent after ticket 01 (the spike) decides between design Z+ and the fallback X. Written 2026-12-03. Revised 2026-12-03 after the Codex review and the owner answers.
Tickets: `issues/01` to `issues/20`, in build order.
Inputs: `requirements.md` (RQ-1 to RQ-115), `state-design-options.md` (options X, Y, Z), `research-change-state.md`.
This plan supersedes sections 6, 7 and 8 of the first TypeScript ingestion spec (deleted, in git history) and its open tickets 06, 07 and 08.
Its analysis (sections 1 to 5, risks R1 to R13) stays as history.

Terms used here (the full list is in `requirements.md`):
- **Scope**: 1 GitLab project or 1 Confluence space.
- **Metadata file**: the small JSON file `<object key>.metadata.json` next to each document body.
- **State file**: the 1 JSON object per scope in S3 that holds everything the sync remembers about that scope (section 2.2).
- **Version identity** (`v`): a string that names 1 real version of 1 document. A record never uses an empty or unknown value (DR-13).
- **Complete inventory**: a listing that names every in-scope document (a tree walk, a full Confluence listing). A **delta** names only changed paths (a GitLab compare).
- **Held back**: a document the sync refuses to write.
- **Lease**: the owner mark inside a state file: which Lambda call writes the scope now, and until when.
- **In-flight keys**: the object keys the current batch is about to write or delete.

## Handoff (2026-12-04)

- Work happens on branch `ingestion-typescript`, in the worktree `/Users/hibaeldursi/Code/rag-system-ingestion-ts`.
  Do not build in the main checkout.
- State now (2026-12-04): tickets 01 to 19 and 21 to 23 are done, committed on `ingestion-typescript` and pushed to `main`. Dev runs the TypeScript ingestion with the source mock
  (D-285); its schedules are DISABLED, as before the switch. Ticket 19 also fixed the ops alarm emails (the OpsAlerts topic
  policy now lets CloudWatch publish). Accepted gaps (D-285): the acceptance retry under DynamoDB throttling is proven by unit
  tests only; Init Duration is 2 to 3.3x Python, judged on total cold time; a cleanup overlapping a writing importer was not run live.
- Ticket 23 is done (`c29879bb`, `af88be91`, [D-286](../../docs/decision-log.md#d-286)): fixes from the ponytail review.
  Tickets 19 and 23 are pushed: `origin/main` = `af88be91`. The ticket 23 fixes are not yet deployed to dev.
- Remaining: only ticket 20, `ready-for-human` (the deployer switches the company account via `DEPLOYER.md`), and the open
  owner questions. The owner decided the open questions on 2026-12-04 ([D-287](../../docs/decision-log.md#d-287)): no `Retry-After` cap.
- How to work (owner, 2026-12-03, revised for efficiency):
  - Builders: Opus high for the core rule tickets (08, 13); Sonnet high for adapters (10, 11, 12); Sonnet medium for
    mechanical ones (14, 16, 17, 18); Haiku for scripts. Builders run no git command. Brief them short: point at the ticket.
  - Each ticket starts with 1 failing test per `must` requirement it touches (section 3). Show that it fails for the right reason.
  - Checks are scoped. The builder runs its tests plus `pnpm run check`. The lead reads the diff and runs tsc plus the
    affected tests, not the full checkpoint again. The Python suites run only when Python or eval changes. `zensical` runs
    only when docs change. The full 4-step checkpoint runs once per batch, before the batch's last commit.
  - Batch small dependent tickets in 1 builder and 1 worktree (for example 10 and 11; 17 and 18).
  - No dev deploy before ticket 19. Live suites only where a ticket needs a fact from AWS.
- Keep the build green. New code lands in new files beside the old (`state.ts`, `plan.ts`, `scope-run.ts`, `gitlab-scope-adapter.ts`, `confluence-scope-adapter.ts`, `scope-worker.ts`, `cleanup-by-prefix.ts`, `corpus-store.ts`, `state-store.ts`).
  Tickets 03 to 16 are additive: they remove no method, field or file that an old caller still uses. When a ticket switches the last caller of an old piece (ticket 12 switches the handlers), it lists the old piece in Comments. Ticket 17 deletes every old piece and its old tests.
- Live suites use the dev table `RagIngestionStack-FreshnessTableC5DCCC22-1U9J1OHUYN96I` (`RAG_LIVE_TABLE`) and the dev bucket
  `ragingestionstack-corpusbucket36de2aaa-b7oa3bgr3jpb` (`RAG_LIVE_BUCKET`). They are opt-in. Write live-test objects only under
  the prefix `live-test/`, which no KB data source indexes.
- Ticket 01 touches the dev KB. Do it with the dev account only, and pause the dev sync schedules first.

## 1. Decisions

Owner decisions of 2026-12-03 are fixed.

| Id | Decision |
|---|---|
| RD-1 | Redesign from scratch, not a translation. The Python is only the requirements reference. The TypeScript on the branch is a draft: reuse parts where they fit. |
| RD-2 | Keep today's flow. ImportSource machine: Distributed Map, 1 child per scope, bounded Lambda calls that return `more`, `retry`, `wait` or `complete`. SQS handoff and consumer. IndexSource machine: acceptance, start KB job, poll every 60 s, finalisation. DynamoDB source lock with drain and inspections. Bedrock sends no event for KB ingestion jobs, so polling stays. |
| RD-3 | Keep S3 corpus objects, `.metadata.json` files and KB ingestion jobs (S3 data source on S3 Vectors). |
| RD-4 | State design Z+: 1 JSON state file per scope. It holds the change cursor, each document's source version, body hash and metadata hash, held-back records, failure counts, the saved listing for resume, and the in-flight keys of the current batch. State writes are conditional and carry an invocation owner with an expiry past the call's maximum lifetime. No staging, no delete-and-refetch repair. Write order makes a half-written pair safe to index: new version deprecated, metadata file first; otherwise body first; removal, body first. Recovery after a crash marks the in-flight keys "refetch next time" and does not block indexing. Corpus writes are conditional: `If-None-Match` for a new object, `If-Match` with the stored ETag for a changed one. The bucket is SSE-S3, so a single-PUT ETag is the MD5 of the bytes (pinned by a test). Ticket 01 decides between Z+ and the fallback X (section 2.12). |
| RD-5 | A document that fails to read in 3 runs in a row is held back. It counts once per document per import run. A success resets the count. A failed listing neither counts nor resets. The source then counts as synced and is marked partial, with the existing held-back alarm and email. |
| RD-6 | Rate limits: per-worker pacing (rate / concurrency) plus 429 and `Retry-After`. |
| RD-7 | Removed projects or spaces are deleted by S3 prefix (list and batch delete), then their state file. |
| RD-8 | Keep the extra metadata keys and the identifiers. Drop the 1 MB body cap and the 2 sample generators. |
| RD-9 | New tests, written from the requirements: 1 failing test first per `must` requirement a ticket touches. Small in-memory fakes that throw real AWS SDK v3 error classes. Opt-in live suites on the dev table and bucket. The Python decision oracle and its fixtures are deleted. |
| RD-10 | Earlier (D2): greenfield switch. The corpus and the sync state are recreated. No migration code, no compatibility flag. |
| RD-11 | Earlier (D3): 5 approved SDK clients (`client-s3`, `client-sfn`, `client-bedrock-agent`, `client-cloudwatch`, `client-secrets-manager`) plus the 2 DynamoDB clients. Any other dependency needs the owner's approval. |
| RD-12 | Earlier (D4): 1 deploy for all 6 Lambdas. |
| RD-13 | Earlier (D5): coverage at least 90 % lines and branches with `pnpm run test:coverage:ingestion`. Hand mutation checks on the critical rules. |
| RD-14 | (2026-12-03) A document held back after 3 failed reads is retried once on every scheduled import. A success releases it. A failure keeps it held back, with no new alarm. This amends RQ-35 (section 3). |
| RD-15 | (2026-12-03) Drop the Confluence parent id from the change token, after ticket 03 confirms in code that no output field depends on it. This changes RQ-16 (section 3). |
| RD-16 | (2026-12-03) Keep ticket 15: dev-only scenarios in the source mock. |

Lead decisions of 2026-12-03 (answers to the open points of the first draft):

| Id | Decision |
|---|---|
| LD-1 | Log `stateBytes` on every call. No hard limit on the state file size until it is measured. |
| LD-2 | No body cap (RD-8 stands). |
| LD-3 | A new ADR-0026 records the state design, separate from ADR-0025. |
| LD-4 | Rename `CheckpointOwned` to `ScopeOwned`. Update the alarm text and the RUNBOOK in the same ticket (18). |
| LD-5 | "Reset 1 scope" is a manual RUNBOOK procedure: pause, drain, delete the scope's prefix and its state file, resume. No script. |
| LD-6 | Keep the D-267 step-time synth rule until it is measured. |

### Design rules the plan adds (the lead can overrule)

The owner's decisions leave these points open. The plan fills them. Each rule needs a test.

| Id | Rule |
|---|---|
| DR-1 | State file keys are relative to the scope prefix (`README.md`, `98001.html`). A state file can never name a key outside its scope. This drops the "foreign key" checks of RQ-22 and RQ-41. |
| DR-2 | A call takes the lease lazily: before its first state write. An unchanged scope costs 1 state read and 0 writes. Every normal exit clears the lease in its last state write. |
| DR-3 | A corpus write has 3 cases. Known stored ETag: `PUT If-Match`. No stored entry and not in-flight: `PUT If-None-Match: *`. In-flight or refetch key: `HEAD` first, then conditional. On a 412, `HEAD` the object. If its ETag equals the MD5 of the bytes we meant to write, adopt it (no write). Otherwise throw `CorpusWriteRefused`. |
| DR-4 | The change token is built by the adapter. GitLab: the blob id. Confluence: `<version>:<0 or 1 for the deprecated label>:<first 8 hex of SHA-256 of the title>`. The parent id is not in it (RD-15; ticket 03 confirms first, and if it finds an output that depends on the parent id, the builder stops and asks). A label flip changes the token, so the state file needs no stored label ids. |
| DR-5 | The time check comes before each source request (listing page or document read). A batch that has fetched its documents always finishes its writes. The synth rule of D-267 stays unchanged (LD-6). |
| DR-6 | A document held back for `not-utf8`, `metadata-malformed` or `metadata-over-budget` is not read again while the listed version identity equals the record's. A document held back for `unread-3-runs` is read once on every import (RD-14, rule 9 of 2.6). |
| DR-7 | No format version number in the state file (RQ-23 drops). A strict parser fails closed on any other shape. |
| DR-8 | The failure count and the held-back retry use the import owner string (`import#<run id>`, already in the call event) as the run id. |
| DR-9 | The allowlist parser rejects a path that is a `/`-prefix of another path (`a/b` and `a/b/c`). Cleanup refuses a removed scope that overlaps a configured one (`CleanupUnsafe`). |
| DR-10 | A state write that lists the in-flight keys comes before the first corpus write of those keys. So a state file always exists before any corpus object of its scope. |
| DR-11 | 1 new log term, `RAG_INGEST_RECOVERED`, for a call that marks in-flight keys as refetch. It has no alarm. |
| DR-12 | Cleanup takes the lease of a removed scope (a conditional state write) before it deletes anything. Its lease invocation is `cleanup:<import owner>`, so a later cleanup call of the same import owner recognises it and resumes. A scope whose state file holds a live lease of anyone else is deferred, not cleaned. The state file is deleted last, with `If-Match`. A late importer call then fails with `ScopeOwned`. ImportSource runs cleanup only when no child answered `unsafe`, loops while cleanup answers `more`, and does not reach indexing while any scope is deferred (2.9). |
| DR-13 | Every `docs`, `heldBack` and `failures` record has a real version identity. A GitLab path that a compare names has no blob id before the read. If its read fails, the record gets `commit:<head sha>`, the commit that named it. A `commit:` value never equals a listed blob id. A compare ref is always read: a compare names a path only because it changed, so no held-back record can skip it. |
| DR-14 | A listing is a complete inventory or a delta. Only an inventory can drop a record because nobody listed the key. After a delta, a record goes only on an explicit removal (compare `deleted_file`, rename old path) or on a successful read. |

## 2. Design

### 2.1 Modules: reuse, reshape or replace

The code on the branch has 4,271 lines in `ingestion/core`, `sources`, `aws` and `handlers`. Verdict per module. "New file" means the old file stays until ticket 17.

| Module | Verdict | Note |
|---|---|---|
| `core/formats.ts` | reuse | `stableJson`, `contentSha`, `utcIso`. |
| `core/metadata.ts` | reuse | Budget (921 bytes, 30 keys), typed attributes, `fit`, `markDeprecated`. |
| `core/gitlab-content.ts`, `core/confluence-content.ts` | reuse | Rendering, keys, front matter, identifiers stay. The old `STATE_PREFIX` and `SourceShape` fields go in ticket 17. |
| `core/gitlab-source.ts`, `core/confluence-source.ts` | reuse, additive | Ticket 03 adds a blob id on the read result and the label-phase methods. The old `listTree`, `listSpace`, `deprecatedIds` go in ticket 17. |
| `core/retry.ts` | reuse | 4 attempts, jitter, 180 s budget, `Retry-After`, `WaitRequired`, pacing. |
| `core/config.ts` | reuse, +1 check | Add the prefix-overlap check (DR-9). |
| `core/index-request.ts`, `core/source-record.ts`, `core/source-lock-port.ts` | reuse | Control path is unchanged. |
| `core/engine-state.ts` (420 lines) | replace | New files `core/state.ts` (schema, parse, serialise) and `core/plan.ts` (pure rules). Keep `ListingUnavailable` and `PermanentDocumentError`. |
| `core/engine-run.ts` (372), `core/checkpoint-claim.ts` (194) | replace | New file `core/scope-run.ts` (the per-call algorithm over ports). The lease lives in the state file. Keep the logger and log term constants. |
| `core/import-worker.ts` (139) | replace | New file `core/scope-worker.ts`: owner check, result mapping. It holds the time constants (1 home); the old file re-exports them until ticket 17. |
| `core/gitlab-adapter.ts`, `core/confluence-adapter.ts` | replace | New files `gitlab-scope-adapter.ts`, `confluence-scope-adapter.ts`. The listing logic (head, compare, tree walk, paging, label read) moves over. |
| `core/cleanup-removed-content.ts` (119) | replace | New file `core/cleanup-by-prefix.ts`. |
| `sources/http.ts`, `sources/gitlab-client.ts`, `sources/confluence-client.ts` | reuse, small reshape | Tickets 10 and 11 drop the 1 MB cap in their client. |
| `aws/source-lock.ts`, `inspection.ts`, `freshness-metric.ts`, `secrets.ts`, `allowlist.ts`, `clients.ts`, `send-client.ts`, `transient.ts` | reuse | Control path and helpers. |
| `aws/s3-object-store.ts`, `aws/checkpoint-store.ts` | replace | New files `aws/corpus-store.ts` (conditional put, conditional delete, head, get, list, batch delete) and `aws/state-store.ts` (get with ETag, conditional put, conditional delete, list by prefix). |
| `handlers/accept-index-request.ts`, `finalise-index.ts`, `index-consumer.ts`, `config.ts`, `required-env.ts`, `http-sources.ts` | reuse | |
| `handlers/gitlab-import.ts`, `confluence-import.ts`, `run-import.ts`, `cleanup-removed-content.ts` | reshape | Wiring only (tickets 12 and 13). |
| `scripts/gen-seed-metadata.ts`, `gen-confluence-samples.ts`, `sample-import.ts` | delete | RD-8, ticket 17. |
| `ingestion/oracle/`, `ingestion/fixtures/oracle/`, `core-oracle`, `control-oracle`, `run-oracle` tests | delete | RD-9, ticket 17. |
| Old behaviour tests for replaced modules | delete and rewrite | From section 3, not from the old tests. Ticket 17 deletes them. |
| Old tests for reused modules (retry, metadata, content, source lock, index request, consumer, secrets, clients) | keep | They stay green. |
| `infra/constructs/import-lambda.ts` and the 6 `NodejsFunction`s | keep | `CONTROL_RETRY` already retries `TransientAwsError`. |

`sample-corpus/` and `sample-confluence/`: the `.md` pages, `pages.json`, bodies and the committed `.metadata.json` files
stay as plain fixtures. Dev seeding (`infra/ingestion-stack.ts`), the evaluation set test and `quick-check` read them. Before the
generators go, ticket 17 runs both once with `--check` against the new rendering. If a file differs, regenerate and review the
diff once. After that, hand edits own the files. `metadata-size-budget.test.ts` keeps checking that every committed
metadata file fits the budget.

### 2.2 The state file

Key: `ingestion-state/<source>/<URL-encoded scope>.json` in the corpus bucket. It lies outside every indexed prefix.
Written with `stableJson`, so its bytes change only when its content changes. About 300 bytes per document.

Fields:

| Field | Meaning |
|---|---|
| `source`, `scope` | Which scope this file belongs to. A mismatch with the file name fails the call (`StateCorruptError`). |
| `lease` | `null`, or `{invocation, expiresAt}`. `invocation` is the Lambda request id (or the cleanup's). `expiresAt` is the call's start plus `getRemainingTimeInMillis()` plus 60 s, whole seconds, `Z`. |
| `cursor` | The point the stored documents are in sync with. GitLab: `{branch, sha}`. Confluence: `{spaceId}`. `null` before the first complete listing. It moves only when no document of the scope is unread or pending (RQ-24). |
| `docs` | Map from relative key to `{v, body: {sha, etag}, meta: {sha, etag}}`. `v` is the version identity last written. `sha` is SHA-256 of the bytes. `etag` is what S3 returned for the last PUT. |
| `heldBack` | Map from relative key to `{v, reason, at, run}`. `reason` is `not-utf8`, `metadata-malformed`, `metadata-over-budget` or `unread-3-runs`. `run` is the import owner string of the last attempt (RD-14). |
| `failures` | Map from relative key to `{v, count, run}`. `run` is the import owner string of the last counted failure. |
| `unreadable` | `null`, or `{reason, since, lastGoodSync}` (RQ-37). |
| `refetch` | Relative keys whose stored bytes are unknown after a crash. The next call fetches them again without the write gate. |
| `inFlight` | Relative keys of the batch that is writing now. Empty between batches. |
| `listing` | `null`, or the saved listing of a paused call, in 1 of 2 stages (below). |

Saved listing:
- `{stage: "listing", kind, target, phase, next, found, ...}`: the listing paused. `kind` is `inventory` or `delta`. `target` is the cursor to reach.
  GitLab tree walk: `next` is the page token, `found` is `[path, blob id]` entries. Confluence has 3 phases, each with its own cursor:
  `phase: "pages"` (`next` is the page-list URL; `found` holds `[page id, version, title, ...]` entries), `phase: "label"` (find the ids of every label named `deprecated`, any prefix; `next` is the label-list cursor; `labelIds` holds the ids found so far),
  `phase: "labelPages"` (`labelIds` are the labels still to list, the first one now; `next` is the cursor of its pages-with-label list; `labelled` holds the page ids so far, the union over the labels). `labelIds` is stored, so a call that resumes after the labels were found, before the first labelled-page request, has what `labelPagesPage(labelId, ...)` needs. A space with no `deprecated` label has no `labelPages` phase. (Ticket 22, D3: every `deprecated` label counts, as Python did.)
- `{stage: "fetching", kind, target, pending}`: the listing is complete and planned. `pending` holds the refs still to fetch
  (key, version identity if known, and what the source needs to read it: GitLab `path`; Confluence `pageId` and the listed `title`, the fallback when a page read has no title, ticket 22 D7). Removals are already done.

Example (GitLab):

```json
{
  "source": "gitlab",
  "scope": "meridian/handbook",
  "lease": {"invocation": "8f1c2a9e-3b7d-4c21-9a0e-5d6f7a8b9c0d", "expiresAt": "2026-12-03T03:21:12Z"},
  "cursor": {"branch": "main", "sha": "9f2c1d0e5b7a4c3d8e6f1a2b3c4d5e6f70819a2b"},
  "docs": {
    "README.md": {
      "v": "3b18e512dba79e4c8300dd08aeb37f8e6a7b1b2c",
      "body": {"sha": "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08", "etag": "d41d8cd98f00b204e9800998ecf8427e"},
      "meta": {"sha": "60303ae22b998861bce3b28f33eec1be758a213c86c93c076dbe9f558c11c752", "etag": "5eb63bbbe01eeed093cb22bb8f5acdc3"}
    }
  },
  "heldBack": {
    "notes/latin1.md": {"v": "ab12cd34ef56ab12cd34ef56ab12cd34ef56ab12", "reason": "not-utf8", "at": "2026-12-03T03:04:11Z", "run": "import#2026-12-03T03:00:00Z-ab12"},
    "docs/flaky.md": {"v": "commit:9f2c1d0e5b7a4c3d8e6f1a2b3c4d5e6f70819a2b", "reason": "unread-3-runs", "at": "2026-12-03T03:04:12Z", "run": "import#2026-12-03T03:00:00Z-ab12"}
  },
  "failures": {"docs/other.md": {"v": "commit:9f2c1d0e5b7a4c3d8e6f1a2b3c4d5e6f70819a2b", "count": 2, "run": "import#2026-12-03T12:00:00Z-cd34"}},
  "unreadable": null,
  "refetch": [],
  "inFlight": ["docs/new.md"],
  "listing": {"stage": "fetching", "kind": "delta", "target": {"branch": "main", "sha": "c0ffee00c0ffee00c0ffee00c0ffee00c0ffee00"},
              "pending": [{"key": "docs/new.md", "path": "docs/new.md", "v": null}]}
}
```

The state file is the only per-document memory. The old per-scope checkpoint, claim object and saved-listing object do not exist.

### 2.3 Per-call algorithm (both sources)

The importer Lambda gets `{source, projectOrSpace, owner}`. 1 call does this:

1. Check the event: source matches `SOURCE_NAME`, `owner` starts with `import#`, the scope is in the allowlist.
2. Check the source lock (`assertOwner`): the lock names this owner, has not expired, is not draining. Else `LockLost`.
3. Read the state file with its ETag. Missing: empty state. A live lease of another invocation: `ScopeOwned`.
4. Decide if anything is left to do without a write:
   - GitLab: no saved listing, no `inFlight`, no `refetch`, no `unread-3-runs` record due for its retry (its `run` differs from this run), and the head (2 calls) equals `cursor`: return `complete`. 0 writes.
   - Confluence: list the space (step 6, with no lease). If the plan holds no ref, no removal, no due retry, and the state has no `inFlight`, `refetch` or saved listing: return `complete`. 0 writes.
5. Take the lease before the first state write. This write also moves any `inFlight` keys into `refetch` and logs `RAG_INGEST_RECOVERED`.
   The write is conditional on the ETag from step 3. A refusal is `ScopeOwned`.
   Confluence reuses the listing it already holds. It does not list again, because the conditional write proves the state did not change.
6. List (2.4, 2.5). Check the time before each source request. On a pause, save the listing, clear the lease, return `more`.
   On `WaitRequired`, save the listing, clear the lease, return `retry`. On a failed listing, record `unreadable`, clear the lease, return `failed` with `ListingUnavailable`.
7. Plan with the pure rules of `core/plan.ts` (2.6): removals, refs to fetch, held-back skips and due retries.
8. Apply removals in batches of 25 documents (2.7). Removals happen even when the rest of the scope stays incomplete (RQ-25).
9. Fetch and write the pending refs in batches of 25 (2.7). Check the time before each document read.
10. At the end: no unread document: move the cursor to `target`, drop the listing, clear the lease, return `complete` (partial when `heldBack` is not empty).
    Unread documents: keep the cursor, drop the listing, clear the lease, return `failed` with `DocumentReadFailed`, unless the 3-failure rule held them all back.
    A held-back retry that fails does not make the import incomplete.

Read result (1 shape, defined in `core/scope-adapter.ts`, ticket 06): `read(ref)` returns `{kind: "read", doc, v}`, `{kind: "unread", v, reason}` (the read failed after retries) or `{kind: "permanent", v, reason}` (not UTF-8; the engine holds the document back). `v` is always a real version identity (DR-13): GitLab uses the blob id, or `commit:<head sha>` when the blob id is unknown; Confluence uses the page token. The engine never makes up an identity.

Results (unchanged contract, `contracts/sync-protocol.contract.json`): `more`; `retry` with `retryAfterSeconds`; `complete` with `partial`;
`failed` with `ListingUnavailable` or `DocumentReadFailed`.

Every normal exit writes the state file at most once more (to clear the lease). A call that dies leaves its lease until `expiresAt`.
No later call of the same scope can start before that: the machine does not retry a call that may have written.

### 2.4 GitLab listing and change detection

Per project (the new `gitlab-scope-adapter.ts` keeps the logic of `gitlab-adapter.ts`):
- 2 calls: project (default branch) and the branch HEAD. Equal to `cursor`: an empty delta and `target = cursor`.
- Changed HEAD, same branch: `compare(cursor.sha, head)` with `straight=true`. The result is a **delta**. Each diff is judged on its paths (RQ-14):
  - `deleted_file`: the key is a removal.
  - rename: the old path is a removal if it was in scope. The new path is a ref if in scope.
  - new or modified in-scope path: a ref.
  Non-`.md` paths fetch nothing (RQ-5). A compare ref has no blob id before the read. It is always read (DR-13).
- Tree walk instead of compare when: no cursor, the branch changed, the compare failed or answered 404, `compare_timeout` is set, it lists more than 500 paths (RQ-15), a key is in `refetch`, or a key is in `failures` (only a tree shows a file that reverted to its stored blob; ticket 22, item 13).
  The walk is a **complete inventory**. It lists the tree at the fixed HEAD commit, in pages of 100. Each entry has a path and a blob id (the version identity).
  Refs are the entries whose blob id differs from `docs[key].v`, or that have no entry, or that sit in `refetch`, or whose `heldBack` record names another blob (a file that reverted to its stored blob is read again, so its `deprecated` flag clears; ticket 22, G2).
  Removals are the stored keys that are missing from the finished tree.
- A deterministic hold (`not-utf8`, `metadata-*`) whose `v` equals the listed blob id is not read again (RQ-35). A tree entry whose blob id differs is read.
- An `unread-3-runs` record is read once per import (RD-14): the planner adds a ref built from the head (branch, path, commit) with no blob id.
- A paused compare resumes as a compare: the refs are saved in the `fetching` stage with `kind: "delta"` (RQ-62 drops).
- The read returns the blob id. The adapter stores it in `docs`. If the read fails, the record's `v` is `commit:<head sha>` (DR-13).
- Citation URLs point at the default branch (RQ-7). The write gate and the metadata rules stay as in `gitlab-content.ts`.

### 2.5 Confluence listing and change detection

Per space (the new `confluence-scope-adapter.ts`). A Confluence listing is always a **complete inventory**.
- Resolve the space id once (kept in `cursor.spaceId`).
- Phase `pages`: list every current page without bodies (`limit=250`, follow the `Link` header). Pause between pages when the time is up.
- Phase `label`: find the ids of every label named `deprecated` in the space (any prefix, D3). Phase `labelPages`: list the pages with each label, page by page; a page with any of them is flagged.
  Each phase has its own cursor in the saved listing (2.2). The source port has 1 method per phase, each with a cursor, so the time check and a long `Retry-After` can stop between any 2 requests (RQ-31).
  With no `deprecated` label in the space, the last 2 phases cost 1 call.
- A failure of any request after retries ends the call with `ListingUnavailable`. Never a partial set.
- Token (DR-4): `<version>:<0|1>:<8 hex of SHA-256 of the title>`. A page is a ref when it has no entry, or its token differs from `docs[key].v`, or it sits in `refetch`.
  So a version bump, a title change and a label flip lead to 1 read. An unchanged body fails the body gate, so only the metadata file is written (RQ-20).
- A stored key that this space's finished listing did not report is a removal (deleted, trashed, archived, restricted, moved to another space). A page that moves between configured spaces gets a new key under the new space (RQ-17).
- An `unread-3-runs` record whose page is still listed is a ref once per import (RD-14).
- Only `status=current` pages are listed (RQ-6). Bodies come from `body-format=export_view` (RQ-51).

### 2.6 Rules of the planner (pure, in `core/plan.ts`)

Inputs: stored state, a finished listing (kind `inventory` or `delta`, entries with versions), the run id. Outputs: removals, refs, state edits.

1. A key is removed only when a finished listing proves it is gone (a compare `deleted_file` or old rename path; a stored key missing from a finished inventory). A paused or failed listing removes nothing (RQ-27).
2. A removed key leaves `docs`, `heldBack`, `failures` and `refetch`. A key is never both a removal and a ref in 1 plan (RQ-26).
3. A ref is skipped when it is a tree or space entry, a deterministic `heldBack` record exists, and the record's `v` equals the listed version identity. A compare ref is never skipped (DR-13). An unknown or `commit:` value never equals a listed identity.
4. A `heldBack` or `failures` record is dropped when an **inventory** does not report the key (RQ-36). After a **delta** it is dropped only on an explicit removal or a successful read (DR-14). Records stay when the scope is unreadable.
   A `failures` record is also dropped when an inventory reports its key but not as a ref: the source shows the stored version, so the failed change is gone (a revert). Without this, a stale record would end every later import with `DocumentReadFailed` (ticket 22, item 13).
5. Write gate: the body is written when it has no entry, `docs[key].body.sha` differs, or the key is in `refetch`. The metadata file is gated the same way, separately (RQ-18).
6. Held back, with no write: body not UTF-8; metadata file malformed; metadata file over 921 bytes or 30 keys (RQ-33). There is no size cap on the body (RD-8).
7. Withdrawal: a stored document whose new version is held back keeps its object. Its stored metadata file gets `deprecated: true` (a metadata-only write). When a readable version comes, the flag turns off (RQ-32). This includes a hold after 3 failed reads (`unread-3-runs`, FR-ING-12, ticket 22).
8. Unread document: the read failed after retries. If `failures[key].run` differs from the current run, add 1 to `count`. Otherwise leave it. At `count >= 3` the document moves to `heldBack` with reason `unread-3-runs` and its `failures` record goes. A success deletes the `failures` record. A failed listing changes no count (RD-5). The record's `v` is the real identity (DR-13).
9. Held-back retry (RD-14): every `unread-3-runs` record whose `run` differs from the current run becomes a ref once per import. A success moves the document to `docs` and releases it. A failure keeps the record, sets its `run` to the current run, writes no alarm line and does not make the import incomplete.
    Combined cases: a key that a compare names and that is also due for retry is 1 ref, read once (the compare ref wins, so it is read with `v: null`). If that read fails, the record stays `unread-3-runs`, its `run` is updated and no alarm line is written. A key that a delta names as removed is a removal even when it is due for retry: no ref, and the `heldBack`, `failures` and `docs` records go (rule 2).
10. Cursor rule: the cursor moves to `target` only when no ref of the scope is left unread. Held-back documents do not block it.
11. `partial` is true when `heldBack` is not empty.

### 2.7 Batches, write order, in-flight keys, recovery

A batch is up to 25 documents. For a batch of refs:
1. Read each document (time check before each read). Classify it: unread, held back, write.
2. Plan the object operations of each document. The order inside 1 document is:
   - removal: delete the body, then the metadata file;
   - new version deprecated (the rendered metadata has `deprecated: true`): metadata file first, then the body;
   - anything else: body first, then the metadata file.
   An object whose gate says "unchanged" is skipped.
3. Check the source lock again (`assertOwner`). Write the state file with the batch's keys in `inFlight` (DR-10).
4. Do the operations. Each is conditional (DR-3). Collect the new ETags from the PUT answers.
5. Write the state file: update `docs`, `heldBack`, `failures`, pop the refs, empty `inFlight`.
6. A batch with no object operation writes the state file once (or not at all if nothing changed).

A lost answer to a state write (the write landed, the call saw an error) leaves the file with a new ETag. The call stops with `ScopeOwned`. The next call reads the file as it is: if `inFlight` is set, recovery runs. Nothing is written twice by mistake, because every write is conditional.

Cost per changed batch: 2 state writes plus the object writes. Cost per call: 1 state read, 1 final state write.

Recovery. A call that finds `inFlight` keys (a crash, a timeout) does this in its lease write: it adds those keys to `refetch`, empties `inFlight`, and logs `RAG_INGEST_RECOVERED`. It does not block indexing and it does not delete anything.
The next fetch of a `refetch` key skips the write gate. For each of its 2 objects: `HEAD` it; if the ETag equals the MD5 of the new bytes, adopt it and write nothing; otherwise write with `If-Match` on the `HEAD` ETag (or `If-None-Match` when it is absent). Then drop the key from `refetch`.
A crash after both corpus writes and before the final state write is the same case: the 2 `HEAD` answers equal the new MD5, so the retry adopts both and writes nothing.
A `refetch` key that the source no longer lists is a removal: `HEAD` both objects, delete the body first, then the metadata file.
During the removals the state keeps the stored entries of the keys not yet removed and saves no fetching stage, so a stopped call lists again and removes the rest. A `refetch` key whose new read is held back with nothing stored has its leftover objects deleted (`HEAD`, body first) and leaves `refetch`; a withdrawn `refetch` key stays in `refetch` until its next write.

Why a half-written pair is safe to index (to be proven by ticket 01):
- Body first, then metadata: a crash leaves a new body with the old metadata file (stale title or date, same `deprecated` as before), or a new live document with no metadata file.
- New version deprecated, metadata first: a crash leaves the old body with a metadata file that says `deprecated: true`. Retrieval hides it.
- Removal, body first: a crash leaves a metadata file with no body.
- No KB job runs while an import holds the source lock, so a pair can be indexed in this state only after a crash and before the next call repairs it.

### 2.8 Ownership and conditional writes

- The source lock (DynamoDB, `lock#<source>`) is unchanged: it stops 2 runs on 1 source. The importer checks it before each batch (RQ-75).
- The state file's ETag chain fences a scope. Every state write is `If-Match` on the ETag of the previous write (`If-None-Match: *` for the first). A concurrent writer makes one of the 2 writes fail with 412. That is `ScopeOwned`.
- The lease says who writes now and when that stops being possible. A call that finds a lease past its `expiresAt` takes over. `expiresAt` is the call's start plus its remaining time plus 60 s, so a Lambda cannot outlive it.
  An old invocation that writes after a takeover fails: its `If-Match` ETag is stale (state) or the object changed (corpus).
- Corpus writes are conditional (DR-3). A late writer cannot overwrite newer bytes. A refusal that cannot be adopted throws `CorpusWriteRefused`, and the child returns `unsafe`.
- The corpus bucket is SSE-S3 and versioned. A single PUT gives an ETag that equals the MD5 of the bytes. The state file is 1 PUT. A test pins both facts: a synth test pins the bucket encryption, a live test pins the MD5.
  If a body ever goes by multipart upload, the adopt rule (DR-3) stops working and must change.

### 2.9 Removed scopes: cleanup by prefix

The cleanup Lambda (called after the Map, under the import lock) does this per call:
1. Load the allowlist. An empty or malformed list stops the call (RQ-2).
2. List `ingestion-state/<source>/`. Decode each scope name. The scopes that are not in the allowlist are the removed scopes.
3. Refuse (`CleanupUnsafe`) if a removed scope overlaps a configured one: either is a `/`-prefix of the other (DR-9).
4. For each removed scope, read its state file. A live lease of anyone but this import owner defers the scope: skip it and count it in `deferred`. A lease `cleanup:<this import owner>` (left by an earlier call of this cleanup) or no lease: take or renew the lease with a conditional state write. Its `expiresAt` is this call's start plus its remaining time plus 60 s.
5. List `<source>/<scope>/`, delete in batches of 1,000 keys with `DeleteObjects`, check the time between batches. On a time stop the lease stays (recognised as resumable) and the call returns `more`.
6. When the prefix is empty, delete the state file with `If-Match`. A 412 defers the scope. Then take the next scope.
7. Return `{status: "done" | "more", deferred}`. `more` means a scope that is not deferred still has unfinished work (a deferred scope never makes the answer `more`, so the loop ends). `deferred` counts scopes skipped because someone else holds a live lease. The `unrepaired` count goes: there are no torn claims.

The state file is deleted last, so a crash leaves the scope visible to the next cleanup. A late importer call for a scope under the cleanup's lease fails with `ScopeOwned` and writes nothing.
What ImportSource does with the result (ticket 14):
- After the Map: any child `unsafe`: failure path (mark draining, drain, release, notify). Cleanup does not run.
- `status: "more"`: call cleanup again at once (the loop that exists today). The next call resumes under its own lease.
- `status: "done"` with `deferred = 0`: go on to the index request.
- `status: "done"` with `deferred > 0`: the run does **not** reach indexing. It takes the failure path, with error name `CleanupDeferred` (mark draining, drain, release, notify, `ImportFailed`). Removed content may still sit in the corpus, so neither an index request nor a Last complete sync happens. The next scheduled import cleans the scope after the foreign lease expires.
A cleanup that is still unfinished never gets this far: the loop ends only on `done`.

### 2.10 The index path

Stays unchanged: SQS queue and consumer, `AcceptIndexRequest`, `StartIngestionJob` with capacity retries, `RecordIndexJob`, the 60 s poll, `FinaliseResult`, the Last complete sync commit, the freshness metric, the 5-key request (RQ-84 to RQ-100).
What changes:
- ImportSource checks `unsafe` before cleanup runs, loops cleanup until `done`, and fails the run with `CleanupDeferred` when `deferred > 0` (2.9). The `ImportResult?` check no longer reads `cleanup.unrepaired`. The `UnrepairedClaims` error goes (ticket 14).
- `importComplete` is false only when a document is unread and below 3 runs, or when an unexpected error ended a call. A document held back after 3 runs leaves the import complete and `partial` true (RD-5).
- The next import never blocks its index request because of a possible torn pair (RQ-42 drops, see section 3).

### 2.11 Errors, logs and metric terms

Error names reach Step Functions, alarms and the ops email. Each class sets an explicit `name`. `keepNames: true` keeps them in the bundle.

| Name | Where | Meaning | Child result |
|---|---|---|---|
| `ListingUnavailable` | worker `failed` status | The scope cannot be listed after retries | `failed` (counts as unreadable) |
| `DocumentReadFailed` | worker `failed` status | A document is unread and below 3 runs | `failed` (import incomplete) |
| `LockLost` | importer, cleanup | The source lock changed hands, expired or drains | `unsafe` |
| `ScopeOwned` | importer, cleanup | A live lease of another call, or a refused state write (replaces `CheckpointOwned`, LD-4) | `unsafe` |
| `CorpusWriteRefused` | importer | A conditional corpus write or delete was refused and cannot be adopted | `unsafe` |
| `StateCorruptError` | importer, cleanup | A state file does not parse, has an unknown shape or names another scope | `unsafe` |
| `ImportRequestInvalid` | importer | Bad event or a scope not in the allowlist | `unsafe` |
| `CleanupUnsafe` | cleanup | A removed scope overlaps a configured one | fails the run |
| `CleanupDeferred` | ImportSource (after cleanup) | A removed scope was skipped because someone else holds a live lease | fails the run, no index request |
| `RequestRejected`, `TransientAwsError`, `SourceLocked`, `CommitSuperseded`, `InspectionFailed`, `LockRecordInvalid`, `InvalidEvent` | control path | Unchanged | unchanged |

`UnrepairedClaims` and `CheckpointOwned` are removed. `CleanupDeferred` is the name in the failure email (a JSONata-assigned error, like `InvalidImportResult`). `RAG_INGEST_*` terms:
- `RAG_INGEST_HELD_BACK`: 1 line when a document becomes held back (any reason). A held-back retry that fails writes no line (RD-14). Keeps its literal term for the metric filter.
- `RAG_INGEST_PROJECT_STALE`: 1 line for an unreadable scope. Literal term kept.
- `RAG_INGEST_SCOPE_DONE`: 1 line per call with `source`, `scope`, `status`, `written`, `removed`, `unread`, `heldBack`, `calls`, `http429`, `rateRemaining` and `stateBytes` (LD-1).
- `RAG_INGEST_RECOVERED`: new, no alarm (DR-11).
- `RAG_SYNC_METRIC_FAILED`: unchanged.
No log line and no error message carries document text (RQ-105). Paths, ids and counts only. Ticket 12 pins this with a test.

### 2.12 Fallback X (if ticket 01 says "switch to X")

Option X keeps the same state file, with these differences:
- Before a batch writes to the corpus, its new bytes are staged under `ingestion-state/<source>/staging/<scope>/<operation id>/`, outside every indexed prefix.
- The state file has `pending: {operation, keys, intendedHashes, staged}` in place of `inFlight` and `refetch`.
- After the corpus writes, 1 state write records the new versions and clears `pending`.
- Recovery finishes a pending batch from the staged bytes. It compares actual object ETags first. It reads no source and deletes nothing.
- Cost: 1 extra staged write per changed object, and a staging lifecycle rule.
Tickets 02, 04, 05, 06 and 08 then change as follows. 04 adds staging put and get. 05 swaps `inFlight` and `refetch` for `pending`. 06 drops the refetch rules. 08 replaces recovery by "finish the pending batch". Ticket 07 (ownership) does not change. The lead rewrites those 5 tickets from this section.

## 3. Requirements map

Requirements the design changes or drops. All other RQ ids keep their rule and their owner (control path RQ-70 to RQ-100, alarms RQ-101 to RQ-107, sources RQ-1 to RQ-12).

| RQ | New rule |
|---|---|
| RQ-13 | Unchanged project: 2 source calls and 1 state read. 0 object requests and 0 writes (unless an `unread-3-runs` record is due for its retry, RD-14). |
| RQ-16 | Confluence trigger is the change token: version, title hash, label flag. The parent id is dropped (RD-15), after ticket 03 confirms in code that no output field depends on it. |
| RQ-18 | The SHA-256 gate stays, per object. Writes are conditional (DR-3). |
| RQ-21 | Per-document memory is `docs` in the state file. |
| RQ-22 | Fail closed on a bad state file stays. No foreign-key check (relative keys). No version number. |
| RQ-23 | Drops. No format version. |
| RQ-24 | Stays. Held-back documents do not block the cursor. |
| RQ-28 | An unread document keeps its stored object. The import is incomplete in runs 1 and 2. In run 3 it is held back and the import is complete and `partial`. Its stored old version then gets `deprecated: true` (rule 7), so it stops being cited (FR-ING-12; ticket 22, as Python withdrew any held-back version). |
| RQ-33 | Held back: not UTF-8, metadata malformed, metadata over budget, unread 3 runs. No body cap. |
| RQ-34 | Answered: the cap is dropped. Ticket 01 reads the KB per-file limit. |
| RQ-35 | Amended by RD-14. A deterministic hold (not UTF-8, metadata) is not read again until the version identity changes. An `unread-3-runs` hold is read once on every scheduled import. A compare ref is always read. |
| RQ-36 | Records are dropped when an inventory does not list them. After a delta, only on removal or success (DR-14). |
| RQ-41 | Replaced by the prefix-overlap guard (DR-9) and the lease rule (DR-12). |
| RQ-42 | Drops. Recovery does not block indexing. Write order keeps a torn pair safe. |
| RQ-54 | Replaced by the write order of 2.7. |
| RQ-55 | Replaced: recovery marks `refetch`. No delete, no repair pass. |
| RQ-57 | The claim is the `lease` and `inFlight` fields of the state file. |
| RQ-61, RQ-62 | The saved listing lives in the state file. A paused compare resumes as a compare. |
| RQ-109 | The cleanup no longer knows cursor shapes. 2 hard-coded places remain (allowlist file name, index Lambda asset exclusions). |
| RQ-110 | Drops (generators). The sample files stay as fixtures. |
| RQ-115 | Drops (oracle). |

Each ticket covers these RQ ids (each `must` row gets a failing test first). RQ-105 and RQ-108 have named owners: tickets 12 and 08.

| Ticket | RQ ids |
|---|---|
| 01 | RQ-34, RQ-43, RQ-44, RQ-54 (basis for RD-4) |
| 02 | none (records) |
| 03 | RQ-16 (parent check), RQ-49, RQ-50, RQ-51 (read results), RQ-63, RQ-64 |
| 04 | RQ-9, RQ-18, RQ-52, RQ-56, RQ-107 (S3 ETag, conditional put and delete) |
| 05 | RQ-21, RQ-22, RQ-52 |
| 06 | RQ-18, RQ-19, RQ-24, RQ-25, RQ-26, RQ-27, RQ-28, RQ-32, RQ-33, RQ-35, RQ-36, RQ-45, RQ-48 |
| 07 | RQ-56, RQ-57, RQ-70 (importer side), RQ-75 |
| 08 | RQ-18, RQ-54, RQ-55, RQ-58, RQ-59, RQ-60, RQ-61, RQ-64, RQ-108 |
| 09 | RQ-54, RQ-55, RQ-56 (live proof) |
| 10 | RQ-5, RQ-7, RQ-13, RQ-14, RQ-15, RQ-25, RQ-35, RQ-36, RQ-60, RQ-62 |
| 11 | RQ-6, RQ-16, RQ-17, RQ-20, RQ-25, RQ-31, RQ-51, RQ-60 |
| 12 | RQ-1, RQ-2, RQ-3, RQ-10, RQ-11, RQ-12, RQ-37, RQ-38, RQ-39, RQ-66, RQ-67, RQ-102, RQ-105, RQ-113 |
| 13 | RQ-2, RQ-40, RQ-41, RQ-109 |
| 14 | RQ-42 (drop), RQ-68, RQ-83, RQ-99, RQ-100, RQ-101, RQ-106, RQ-107, RQ-109 |
| 15 | RQ-111 |
| 16 | RQ-114 and the map of every retained `must` RQ |
| 17 | RQ-110, RQ-112, RQ-115 |
| 18 | RQ-101, RQ-103, RQ-104 (docs and RUNBOOK) |
| 19 | RQ-69, RQ-111, RQ-112 |
| 20 | RQ-112 |

## 4. What can go wrong

| # | Risk | Sev | Mitigation |
|---|---|---|---|
| K1 | The KB serves withdrawn content from a half-written pair, or a pair fails the ingestion job. | H | Ticket 01 tests each state the write order can leave. Fallback X if any case fails (2.12). |
| K2 | The KB re-embeds a document when identical bytes are rewritten. | M | Only the recovery path can rewrite identical bytes. The adopt rule (DR-3) skips such a write. Ticket 01 measures the cost. |
| K3 | A big scope makes a large state file. 10,000 documents are about 4 MB, and each changed batch writes it twice. 100,000 documents would be about 40 MB. | M | `stateBytes` is logged on every call (LD-1). No hard limit until it is measured. Ticket 09 tests a 10,000-document state at the memory of a 512 MB Lambda. |
| K4 | Conditional writes on a versioned bucket behave in an unexpected way: `If-None-Match` after a delete marker, `If-Match` on a non-current ETag, 409. | H | Ticket 04's live suite pins each case. The switch steps (section 7) depend on the delete-marker case. |
| K5 | The ETag stops being the MD5 of the bytes (SSE-KMS, multipart). Adoption fails and a refetch rewrites bytes. | M | Synth test pins SSE-S3. Live test pins MD5. With no body cap, a very large body could need multipart (K8). |
| K6 | The 3-failure rule hides a real source outage: documents get held back during a long outage. | M | The count only grows in runs where the scope listed fine. A listing failure never counts. The held-back alarm and email fire for each. A held-back document is read again on every import (RD-14), so it releases itself when the source recovers. |
| K7 | A lease left by a crash blocks its scope until `expiresAt`. | L | The machine does not retry a call that may have written. The next schedule is hours later. `ScopeOwned` is named in the RUNBOOK. |
| K8 | With no body cap (LD-2), a very large file fails the KB job or exhausts Lambda memory. A failed document blocks the Last complete sync (RQ-90). | M | Ticket 01 reads the Bedrock per-file quota and records it. A single PUT takes up to 5 GB. If a real file hits this, the deployer reports it and the lead decides. |
| K9 | A late writer or clock skew writes a scope twice. | L | State ETag chain, lease and conditional corpus writes. Skew over 60 s needs a Lambda that outlives its timeout. |
| K10 | A lost or hand-deleted state file leaves corpus objects with no entry. The new writes then meet existing objects. | M | Equal bytes are adopted. Different bytes throw `CorpusWriteRefused`. The RUNBOOK gets "reset 1 scope" (LD-5). |
| K11 | A GitLab project path that is a prefix of another project path makes the prefix sweep delete a configured scope. | H | DR-9: the allowlist parser and the cleanup both refuse overlaps. |
| K12 | Hidden rules from the old tests are lost, because the tests are rewritten from the requirements. | H | Section 3 gives each ticket its `must` rows. Ticket 16 maps every retained `must` RQ and every old test name to a new test or a written reason. Hand mutation checks on the critical rules. |
| K13 | The dev source mock is static, so the change scenarios cannot run. | M | Ticket 15 extends the mock before ticket 19. |
| K14 | Cold start and memory of the 3 control Lambdas at 128 MB with a Node.js bundle. | M | Ticket 19 records `Init Duration` and `Max Memory Used` first. |
| K15 | A late importer call writes a scope after cleanup deleted its state. | H | DR-12: cleanup takes the lease first and defers a live lease. ImportSource runs cleanup only when no child is `unsafe`. Ticket 13 tests allowlist removal while a call is live. |
| K16 | A compare names a fixed document, but a held-back or failure record with an empty or old identity hides it, or a delta erases the records of unchanged documents. | H | DR-13 and DR-14. Tickets 06 and 10 test: failure, hold back, fix by a new commit through compare, released; and a delta that keeps the records of unlisted documents. |

## 5. Plan

Each ticket ends green on the checkpoint of `AGENTS.md`. The lead commits after each.

| # | Ticket | Blocked by | Parallel with |
|---|---|---|---|
| 01 | Dev check: how the KB treats torn pairs (decides Z+ or X) | none | 03, 04 |
| 02 | Record the design: ADR-0026 and decisions | 01 | 03, 04 |
| 03 | Sources: additive client changes, label phases, parent-id check | none | 01, 02, 04 |
| 04 | AWS adapters: corpus store, state store, live suite | none | 01, 02, 03 |
| 05 | Core: state file schema and parser | 02 | 03, 04, 15 |
| 06 | Core: planner rules and the listing port | 05 | 15 |
| 07 | Scope run A: ownership and state writes | 04, 06 | 15 |
| 08 | Scope run B: batches, write order, recovery | 07 | 15 |
| 09 | Scope run C: live suite on the dev bucket | 08 | 10, 11, 13, 15 |
| 10 | GitLab adapter | 03, 06, 08 | 09, 11, 13 |
| 11 | Confluence adapter | 03, 06, 08 | 09, 10, 13 |
| 12 | Worker and handlers | 08, 10, 11 | 13, 15 |
| 13 | Cleanup by prefix | 02, 04, 07 | 08 to 12 |
| 14 | Infra changes | 12, 13 | 15, 16 |
| 15 | Dev source mock scenarios | 03 | 05 to 14 |
| 16 | Quality gate: coverage, mutation checks, rule map | 09, 12, 13 | 14, 15 |
| 17 | Remove the Python and the old port leftovers | 14, 16 | none |
| 18 | Docs, ADR amendments, RUNBOOK, system docs | 17 | none |
| 19 | Dev switch and validation | 15, 18 | none |
| 20 | Company account switch (ready-for-human) | 19 | none |

Build waves: (1) 01, 03, 04 together. (2) 02, then 05, 06, 07, 08 in sequence, with 13 (after 07) and 15 beside them. (3) 09, 10, 11 together. (4) 12. (5) 14, 16. (6) 17, 18, 19, 20 in order.
If ticket 01 says "switch to X", stop after wave 1 and rewrite tickets 02, 04, 05, 06 and 08 (section 2.12).

## 6. How to test and validate

1. **Unit tests (every commit).** Written from section 3. Small in-memory fakes in `ingestion/tests/support/`: S3 (ETag = MD5 of the bytes, conditional put and delete, versioning is not modelled), DynamoDB, source APIs. Fakes throw the real SDK v3 classes where the SDK has one (`NoSuchKey`, `ConditionalCheckFailedException`, `TransactionCanceledException`, `ThrottlingException`). For S3 412 and 409 the SDK (`@aws-sdk/client-s3` 3.1183.0) exports no class for `PreconditionFailed` or `ConditionalRequestConflict`: fakes throw `S3ServiceException` with that `name` and `$metadata.httpStatusCode` 412 or 409, which is what the SDK itself throws for an unmodelled error. A test checks the fake against the SDK's `S3ServiceException`.
2. **Contract tests (every commit).** The writers produce the example items of `contracts/source-record.contract.json`, the 5-key request of `sync-protocol.contract.json` and the keys of `document-metadata.contract.json`. The state file schema has its own contract example, pinned by a test (ticket 05).
3. **Synth (every commit).** Read the `cdk diff`. Expected: the `ImportResult?` JSONata, the new unsafe-before-cleanup choice and the cleanup result shape (ticket 14), nothing in IAM or env. Any other change needs a reason.
4. **Hand mutation checks.** For each critical rule, break the code, see a test fail, restore. List in ticket 16: the removal rule (RQ-25, RQ-27), the inventory-or-delta rule, the cursor rule (RQ-24), the write order, the `If-Match` and `If-None-Match` choice, the adopt rule, the recovery gate, the 3-failure count (once per run, reset, failed listing), the lease expiry, the cleanup lease and overlap guard, the write gate.
5. **Coverage.** `pnpm run test:coverage:ingestion`: at least 90 % lines and branches on `core`, `sources`, `aws` and `handlers`.
6. **Live suites (opt-in, dev table and bucket).**
   - Ticket 04: S3 behaviour (ETag = MD5, `If-None-Match` after a delete marker, `If-Match` 412, 404 and 409, conditional delete).
   - Ticket 09: the scope run against the real bucket. Crash between body and metadata file (a store wrapper throws after the body write). A conditional corpus write refused (an object changes between the state read and the write). A 10,000-document state file.
   - Ticket 13: cleanup of a 2,500-object prefix in 3 batches.
   - Existing: source lock live suite (`lock.live.test.ts`).
7. **Dev end to end** (ticket 19, source mock with the scenarios of ticket 15):
   - first import of both sources; the second run writes 0 bodies and 0 metadata files;
   - a changed, a deleted, a renamed (GitLab), a deprecated, a not-UTF-8 and a label-flipped (Confluence) document;
   - a document that fails to read in 3 runs in a row is held back; the source commits as partial; the held-back alarm fires; a success in run 2 resets the count; the next import reads the held-back document once, a success releases it, a failure keeps it with no new alarm;
   - a failed listing between failures neither counts nor resets;
   - a held-back document fixed by a new commit is released through a compare;
   - high `sourceMockLatencyMs`: `more` and a saved listing;
   - `sourceMockRetryAfterSeconds` above the call budget: `retry` and a Step Functions wait (also inside the Confluence label phases);
   - an importer killed mid-batch (short Lambda timeout once): `RAG_INGEST_RECOVERED` on the next call, no `UnrepairedClaims`, the run indexes;
   - a conditional corpus write refused and a crash between body and metadata file (live suite, in-process) and the KB result from ticket 01;
   - 2 overlapping ImportSource runs: exactly 1 acquires; a duplicate and a conflicting SQS message; a throttled DynamoDB call in acceptance is retried;
   - the freshness metric moves; `HeldBack` and `StaleProject` alarms fire on purpose;
   - a removed project: its objects and its state file go;
   - a question through the query API cites a GitLab and a Confluence document after the import;
   - 1 run against a public gitlab.com project: first import, second run with 0 writes, citations in 1 answer. Remove the project from the dev allowlist after.
8. **Python baseline comparison.** The dev account still runs the Python Lambdas. The baseline table (14 days of `REPORT` lines, 2026-12-03) sits in ticket 19. The comparison rule is in that ticket: statistics, sampling, workload classes, cold and warm judged apart.
9. **Company account** (ticket 20): the first run completes and the Last complete sync moves. The second scheduled run writes 0 bodies and 0 metadata files. No alarm in the first 24 hours. Real Confluence is first seen here: the client's "[VERIFY at first live run]" items (listing fields, label read, `Link` header) get their live answer.

## 7. Switch procedure

Same as the old plan, with 1 added check.
1. Pause the sync (`scripts/content-pause.ts`). Wait until no run is open and no `lock#` item exists.
2. Deploy (dev: `./scripts/deploy-dev.sh`; company: the reviewed commit through `DEPLOYER.md`).
3. Empty `gitlab/`, `confluence/` and `ingestion-state/` in the corpus bucket. Delete the `lock#` and `source#` items.
   The bucket is versioned: a delete leaves a delete marker, and ticket 04 pins that `If-None-Match` succeeds after one.
   If that test fails, delete every version instead. Without the old state, the new code cannot know what to remove, so the corpus is recreated, not kept.
4. Start 1 sync by hand. Watch both sources to the end. Then watch the KB ingestion jobs: `numberOfDocumentsFailed` must be 0 and old vectors must go (`numberOfDocumentsDeleted`).
5. Resume the schedule.

## 8. Docs and ADRs to update (ticket 18 does the work; ticket 02 the records)

- New ADR-0026 "Ingestion state: 1 file per scope" (RD-4 to RD-8, RD-14, RD-15, DR-1 to DR-14, LD-1 to LD-6, the result of ticket 01). It supersedes the checkpoint claim, repair and RQ-42 parts of D-263 and D-265, and the state version number of D-194. ADR-0025 gets a 1-line pointer only (LD-3).
- Amend ADR-0022: no `unrepaired` check, and cleanup runs only after a clean Map.
- `docs/decision-log.md`: new D-ids from D-275. The lead assigns them. Entries: state design (RD-4), 3-failure hold-back and its retry (RD-5, RD-14, amends D-61 and D-27), body cap dropped (RD-8, amends D-61), removal by prefix and lease (RD-7, DR-12), generators dropped (RD-8, amends D-179), parent id dropped from the Confluence token (RD-15), spike result, switch results. Update the "Current decisions" table row "Ingestion language".
- `docs/RUNBOOK.md`: error rows (remove `UnrepairedClaims`; rename `CheckpointOwned` to `ScopeOwned`, with the alarm text; rewrite `StateCorruptError` and `CleanupUnsafe`; add `CorpusWriteRefused`), "Delete 1 corrupt checkpoint" becomes "Reset 1 scope" (LD-5: pause, drain, delete prefix and state file, resume), "Withdrawn content", held-back rows (3 runs, retried each import, no 1 MB cap), the `RAG_INGEST_RECOVERED` term.
- `AGENTS.md` (area list, commands), `ingestion/AGENTS.md` (rewrite: it still describes the Python), `infra/AGENTS.md`, `tests/AGENTS.md` (the live suites, no oracle).
- `docs/system/architecture.md`, `system-map.md`, `failure-modes.md` (document path, torn pair), `data-flow-inventory.md` (state file contents: paths, ids, hashes), `non-functional-requirements.md`, `alternatives-and-cost.md`, `docs/ci-pipeline.md`, `GLOSSARY.md` (state file, version identity; respect the Avoid lists), `DEPLOYER.md` (switch steps).
- `zensical build --strict` exits 0.

## 9. Open points for the lead

None. Confirmed by the lead on 2026-12-03: DR-3, DR-12 (with the resumable `cleanup:<import owner>` lease),
DR-13, DR-14; the `CleanupDeferred` failure path (a deferred removed scope fails the run and sends no index
request; the next scheduled run tries again); the spike premise P1 is settled by ticket 01; RD-14 has no cap.
