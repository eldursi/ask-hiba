# Ingestion redesign: requirements

Status: input for the owner's choice of design. Written 2026-12-03 on branch `ingestion-typescript`.
Scope: the sync (ingestion) part only. The Python in `ingestion/` and the TypeScript port beside it are
references for what the sync must do. They are not a design to copy (owner, 2026-12-03).

Terms used here:
- **Corpus**: the S3 objects that the Knowledge Base (KB) indexes, under `gitlab/` and `confluence/`.
- **Metadata file**: the small JSON file `<object key>.metadata.json` next to each document.
- **Scope**: 1 GitLab project or 1 Confluence space.
- **Checkpoint**: the saved sync state of 1 scope.
- **Source lock**: the DynamoDB record `lock#<source>` that lets 1 run at a time own a source.
- **Last complete sync**: the DynamoDB item `source#<source>` that says when a source was last fully indexed.
- **Removal marker**: the deletion of a document the source no longer has.
- **Held back**: a document the sync refuses to write (too big, not UTF-8, metadata over budget).

## 1. Purpose and scope

### 1.1 What ingestion must achieve

Ingestion keeps the KB equal to what the source systems hold today, for the configured scopes only.
It must do this:
- twice a day, per source, without a person;
- at the lowest practical cost (an unchanged document is never embedded again);
- without ever serving a wrongly removed document, and without serving withdrawn content;
- while it tells the owner by alarm or email when the corpus stops moving.

The query side reads 2 things that ingestion writes: the `deprecated`, `url`, `title`, `modified_at`
metadata keys, and the Last complete sync (`src/implementations/dynamo/dynamo-freshness-check.ts`).

### 1.2 Inputs

| Input | Where it comes from | Notes |
|---|---|---|
| GitLab allowlist (about 960 project paths in production) | CDK context `gitlabProjects`, bundled file `allowed-projects.json` | ADR-0010, D-121. Reviewed with the deploy. |
| Confluence allowlist (about 127 space keys) | CDK context `confluenceSpaces`, bundled `allowed-spaces.json` | Same. |
| Source credentials | Secrets Manager: GitLab token; Confluence email and token | Manual rotation. |
| Source base URLs | CDK context, or the source mock in dev | `https` only. |
| Rate and concurrency | Context `sourceImport.<source>`: `requestsPerMinute`, `concurrency` | Defaults 200 and 300 a minute, concurrency 1, maximum 40. |
| Schedule | EventBridge Scheduler, 03:00 and 12:00 UTC per source | Off until context `syncSchedulesEnabled=true`. |
| Source content | GitLab REST v4 (`read_api`); Confluence Cloud REST v2 | Read-only. |
| Manual start | The owner starts a run by hand (RUNBOOK) | |

### 1.3 Outputs

| Output | Where | Reader |
|---|---|---|
| Document bodies | S3 `gitlab/<project>/<path>.md`, `confluence/<space>/<page id>.html` | KB data sources (1 per prefix) |
| Metadata files | S3, `<key>.metadata.json` | KB |
| Sync state | S3 `ingestion-state/<source>/...`, outside every indexed prefix | The sync itself |
| KB ingestion jobs | Bedrock, 1 per usable import | KB |
| Source lock, Last complete sync | DynamoDB SystemStateTable (CDK id `FreshnessTable`) | The sync; the query Lambda reads the Last complete sync |
| Freshness metric | CloudWatch `RagIngestion/Sync` `LastCompleteSyncUpdated`, dimension `Source` | Freshness alarm |
| Log events | `RAG_INGEST_HELD_BACK`, `RAG_INGEST_PROJECT_STALE`, `RAG_INGEST_SCOPE_DONE`, `RAG_SYNC_METRIC_FAILED` | Metric filters, alarms, RUNBOOK |
| Ops email | SNS topic `OpsAlerts`: `{source, error, execution}` | Owner |
| Alarms | About 18 ingestion alarms (section 2, RQ-91) | Owner, through `OpsAlerts` |

### 1.4 Out of scope

The query path, `eval/` scoring, the diagram and slide builders. Closed options stay closed: Managed KB and
Amazon Q Business (D-149), an agentic loop (D-142), a Jira source (D-47), a document-level ACL (rule 7),
attachments and images (D-210).

## 2. Requirements

Classes:
- `must`: a product or owner rule, or a correctness guarantee.
- `aws`: a limit or behaviour that AWS imposes.
- `incidental`: exists only because of how the Python or the current flow is built. The row says what it works around.
- `question`: unclear whether it is still needed. The row says why.

Source column: `T:` means a Python test file in `ingestion/tests/`. `TS:` means a TypeScript test in the same folder.
"AR" means `tests/architecture/`.

### 2.1 Trust boundary and sources

| Id | Requirement | Source | Class |
|---|---|---|---|
| RQ-1 | The sync reads only the configured projects and spaces. It never discovers other ones. | ADR-0010, D-269, AGENTS.md rule 7, T: test_allowlist | must |
| RQ-2 | A missing, empty or malformed allowlist stops the importer and the cleanup at start. There is no "all projects" fallback. | D-121, T: test_allowlist (missing, empty, malformed, blank entry cases) | must |
| RQ-3 | An allowlist of 960 paths (about 47 KB) must reach the code. Lambda environment variables hold 4 KB in total. | D-121 | aws |
| RQ-4 | A change of the allowlist is reviewed and tied to a revision, like code. | ADR-0010, D-121 (S3 and SSM options rejected: no review, 4 KB / 8 KB limits) | must |
| RQ-5 | GitLab: only `.md` files. | D-11, T: test_change_only_sync (non-md changes fetch nothing) | must |
| RQ-6 | Confluence: only `status=current` pages. Archived and trashed pages are not indexed. | D-211 | must |
| RQ-7 | GitLab: read the default branch at its HEAD commit. Citation URLs point at the default branch. | D-77, `gitlab/adapter.py` | must |
| RQ-8 | No Jira source, no attachments, no images, no document-level ACL. Everyone with Backstage access can read what is indexed. | AGENTS.md rule 7, D-47, D-210, D-269 | must |
| RQ-9 | All AWS calls stay in eu-west-1. No other Region. | AGENTS.md rule 1, `infra/region.ts`, AR: region | must |
| RQ-10 | Source credentials come from Secrets Manager, are read at start and are never logged. The GitLab secret is a raw token or `{"token"}`. The Confluence secret is `{"email","token"}`. | `ingestion/aws/secrets.ts`, TS: secrets | must |
| RQ-11 | Source calls use `https`, with no credentials, query or fragment in the base URL. No call follows a redirect with a token. | `common/http.py` `validated_https_base`, ADR-0025, TS: source-http | must |
| RQ-12 | The importer needs only read scopes: GitLab `read_api`; Confluence `read:space`, `read:page`. | `confluence_client.py` docstring, D-101 | must |

### 2.2 Change detection and write gates

| Id | Requirement | Source | Class |
|---|---|---|---|
| RQ-13 | An unchanged GitLab project costs exactly 2 source calls (project, branch HEAD) and downloads nothing. | D-77, T: test_change_only_sync (costs exactly 2 API calls) | must |
| RQ-14 | A changed HEAD lists the changed paths with GitLab compare (`straight=true`). A rename is judged on each path: the old path is removed, the new path is fetched. | D-77, T: test_change_only_sync (rename cases) | must |
| RQ-15 | The sync walks the whole tree instead of trusting compare when: no stored SHA, the default branch changed, compare fails or answers 404, `compare_timeout` is set, or compare lists more than 500 paths. 500 stays below GitLab's 1,000-file limit. | D-77, D-165, T: test_change_only_sync (cap, timeout, 404 cases) | must |
| RQ-16 | Confluence: list every current page without bodies. Fetch a page only when it is new, or its version, parent or title changed, or its `deprecated` label flipped. | D-77, D-101, T: test_change_only_sync, test_withdrawn_content | must |
| RQ-17 | A Confluence page that moves between configured spaces ends up under its new key only. | T: test_change_only_sync (page moved between configured spaces) | must |
| RQ-18 | Unchanged bytes are never rewritten. Body and metadata file are gated separately by SHA-256 (invariant I1). An unchanged document is never embedded again. | NFR-COST-06, AGENTS.md rule 7, T: test_plan_sync | must |
| RQ-19 | Rendering is deterministic: the same source content gives the same bytes. This covers line endings, trailing whitespace, BOM, sorted metadata keys. | T: test_common, test_content, test_plan_sync (cosmetic change is unchanged) | must |
| RQ-20 | A new version with the same body rewrites only the metadata file. | T: test_change_only_sync (new version with the same body) | must |
| RQ-21 | The sync remembers, per document, what it last wrote and which source version that was. Without it RQ-13 to RQ-18 cannot hold. | D-77, `engine.StateEntry` | must |
| RQ-22 | Stored state that does not parse, has another version, or holds a key outside the source prefix stops the run. The run never treats it as empty, because it would forget what to remove. | D-127, T: test_sync_state (fails closed) | must |
| RQ-23 | The state has 1 format for both sources. A format version number and the "delete once to rebuild" step exist for it. | D-194, T: test_sync_state | incidental (works around: state bytes outlive code versions; a greenfield switch makes the version number unneeded) |
| RQ-24 | The cursor of a scope (GitLab branch and SHA; Confluence space id and deprecated ids) moves only when no document of that scope is unread or pending. Otherwise it keeps its old value. | engine `finish_state`, T: test_plan_sync (cursor rules), test_checkpoint_golden | must |

### 2.3 Removals, withdrawals, held back, unreadable scopes

| Id | Requirement | Source | Class |
|---|---|---|---|
| RQ-25 | A document the source confirms as removed (GitLab compare `deleted` or rename, a path missing from a walked tree, a Confluence page id missing from every configured space) has its body and metadata file deleted. This holds even when the run is otherwise incomplete. | D-101, D-211, T: test_withdrawn_content (removal while another file is unread) | must |
| RQ-26 | A key marked removed is never written again by later work. | T: test_withdrawn_content | must |
| RQ-27 | A failed, partial or paused listing never removes documents. A listing is complete, or it raises. A key missing from a complete listing is removed. | engine docstring, ingestion/AGENTS.md, T: test_import_completeness, test_resumable_listing (paused listing marks nothing removed) | must |
| RQ-28 | A document that cannot be read after retries keeps its stored object. The import is incomplete. Nothing is removed because it could not be read. | D-61, T: test_error_policy, test_import_completeness | must |
| RQ-29 | The KB removes vectors only in a successful ingestion job. After any removal an ingestion job must run, even when no document changed. | D-101 path 4, RUNBOOK "Withdrawn content", AWS KB behaviour | aws |
| RQ-30 | Deprecated content is not cited. GitLab: front matter `deprecated: true|yes|1|deprecated` or `status: deprecated`. Confluence: label `deprecated`. Every document carries `deprecated` (BOOLEAN), so a `notEquals` filter does not drop live documents. | D-101, `contracts/document-metadata.contract.json` | must |
| RQ-31 | A Confluence label change keeps the page version. The sync must still see it. Cost: 1 call per space, 2 when a deprecated label is in use. | D-101 path 3, T: test_withdrawn_content | must |
| RQ-32 | When a newer version of a stored document is held back, the old object stays but its metadata file gets `deprecated: true`. When a readable version comes, the flag turns off. | D-101 path 2, T: test_withdrawn_content, test_plan_sync (withdrawn cases) | must |
| RQ-33 | Held back (no write, no retry until the change token changes): body over 1 MB; not UTF-8; metadata file malformed; metadata file over 921 bytes or 30 keys. The run stays complete and the import is `partial`. 1 `RAG_INGEST_HELD_BACK` line per document alarms ops. | D-61, D-248, T: test_error_policy, test_metadata_size_budget | must |
| RQ-34 | The 1 MB body cap has no stated AWS source. D-61 gives no reason. | D-61 | question (is it a Bedrock parser limit or our choice? [VERIFY] the KB per-file size limit) |
| RQ-35 | A held-back document is not fetched again while its change token (GitLab blob id, Confluence page version) is unchanged. This holds on a tree walk too. | T: test_error_policy (not fetched again after a force push) | must |
| RQ-36 | A held-back record is kept while the document is listed or its scope is unreadable. It is dropped when nobody lists the document. | T: test_plan_sync (3 held-back cases) | must |
| RQ-37 | A scope that cannot be listed after retries is unreadable: it keeps its documents, held-back records and cursor, and records the reason and its last good sync. One `RAG_INGEST_PROJECT_STALE` line alarms ops. The run still completes and the commit is `partial`. | D-74, D-245, T: test_project_isolation | must |
| RQ-38 | When every scope of a source is unreadable (for example a rejected token), the import fails, sends 1 email and sends no index request. | D-74, AR: sync-machines, T: test_project_isolation (every project failing) | must |
| RQ-39 | A scope that fails does not stop other scopes. A source that fails does not stop the other source. | D-98, D-265, AR: sync-machines (source independence) | must |
| RQ-40 | A scope removed from the allowlist loses its documents, metadata files, checkpoint and saved listing at the next import. Work is bounded per call and resumes. | RUNBOOK "Withdrawn content", T: test_cleanup_removed_content | must |
| RQ-41 | Cleanup deletes only inside the removed scope's own prefix. A checkpoint with a foreign key refuses the cleanup before any delete. A configured scope is never touched. | T: test_cleanup_removed_content (foreign key, configured scope) | must |
| RQ-42 | The next import must not send an index request while a configured scope may hold a torn write (RQ-55). | D-265 (unrepaired claims), AR: sync-machines (unrepaired claims) | must |

### 2.4 Documents, metadata and citations

| Id | Requirement | Source | Class |
|---|---|---|---|
| RQ-43 | Each document has 1 metadata file in the Bedrock S3 typed form `metadataAttributes: {key: {value: {type, <type>Value}}}`. Types: STRING, NUMBER, BOOLEAN, STRING_LIST. | Bedrock `MetadataAttributeValue`, `common/metadata.py` | aws |
| RQ-44 | A KB on S3 Vectors holds at most 1 KB and 35 keys of custom metadata per vector. Over it, the ingestion job fails. A metadata file over 1 KB is skipped silently. The sync keeps a margin: 921 bytes and 30 keys. | D-25 (amended), D-163, AGENTS.md "Cannot change in place" | aws |
| RQ-45 | Every document has `url`, `title`, `deprecated`. `modified_at` (epoch seconds) is present only when the source gives a date. It is never invented. | `document-metadata.contract.json`, D-101 | must |
| RQ-46 | `url` and `title` are non-filterable keys in the vector index. `deprecated` is filterable. The non-filterable list is a one-way door: a new non-filterable key replaces the index. | D-22, AGENTS.md "Cannot change in place", `s3-vectors-kb-construct.ts` | aws |
| RQ-47 | Other keys now written: `source`, GitLab `commit`, Confluence `space`, `page_id`, `version`. The query side reads none of them (the contract lists only 4 keys). | `gitlab/content.py` `build_metadata`, `confluence/content.py`, `document-metadata.contract.json` | question (each costs bytes of a 921-byte budget; who reads them? `version` and `commit` help debugging only) |
| RQ-48 | GitLab `identifiers`: a STRING_LIST of `kind#value` from front matter, 1 to 10 items, kinds `jira-key`, `feature-flag`, `route`, `service-repo`. Dropped from the end first when the file is over budget. They never hold a document back. | D-166, ADR-0024, T: test_metadata_identifiers, test_metadata_module (`fit`) | question (only evaluation drafting reads them; no query filter uses them; STRING_LIST ingestion is not live-proven [VERIFY]) |
| RQ-49 | Title: front matter `title`, else the first `# ` heading, else the file name. Confluence: the page title. | `gitlab_import/gitlab_client.py` `_title_for`, T: test_content | must |
| RQ-50 | Citation URL: GitLab blob URL at the default branch, with ref and path percent-encoded. Confluence: site base plus `webui` link. `repo` and `path` are not in the metadata file, because `url` holds them. | D-44, D-163, T: test_content, test_confluence_content | must |
| RQ-51 | GitLab body: front matter removed, text normalised. Confluence body: the rendered `export_view` HTML in a fixed document, with the title as `<title>` and as `<h1>`. No converter of ours. | D-126, T: test_content, test_confluence_content | must |
| RQ-52 | Object keys: `gitlab/<project>/<path>`, `confluence/<space>/<page id>.html`. The same path in 2 projects never collides. Sync state lives outside every indexed prefix. | D-175, T: test_plan_sync, test_sync_state | must |
| RQ-53 | 1 KB data source per indexed prefix (CloudFormation allows 1 inclusion prefix on a classic S3 data source). So each source indexes alone. | `s3-vectors-kb-construct.ts` lines 70 and 206 | aws |
| RQ-54 | A body and its metadata file are 2 objects. A reader must never index a body whose metadata file is missing or older. | T: test_interrupted_export, test_import_export (claim precedes body and metadata) | must |

### 2.5 Resumable work, rate limits, retries

| Id | Requirement | Source | Class |
|---|---|---|---|
| RQ-55 | A crash or timeout in the middle of a write can leave a torn pair. The next call to that scope repairs it before new work: delete body and metadata file, drop the entry, fetch again without the write gate. | T: test_checkpoint_claim, test_import_worker (repair cases), test_interrupted_export | incidental (works around: S3 has no multi-object write; a single object or an idempotent write order would remove the repair) |
| RQ-56 | 2 callers must never write the same scope at the same time. The writer proves it owns the scope before each write. | D-28, T: test_checkpoint_claim (live claim blocks), test_import_export (stale claim cannot write) | must |
| RQ-57 | The claim is an S3 object with an ETag condition, an `invocation` id, an `expiresAt` = Lambda time left + 60 s, and the in-flight key list. A claim past `expiresAt` proves a stopped writer. | `checkpoint_claim.py`, `checkpoint_store.py`, T: test_checkpoint_claim (expiry alone does not allow recovery) | incidental (works around: no API says "this Lambda invocation has ended") |
| RQ-58 | A first sync of about 960 projects and 127 spaces must finish over many calls and many executions. Saved work survives a crash, a timeout and a stopped run. | D-96, T: test_import_concurrency (unfinished project completes in a later execution), test_resumable_listing | must |
| RQ-59 | Lambda stops at 15 minutes. A call must stop at a safe point before that: 120 s margin, a save every 25 documents. A crash loses at most 1 step. | AWS Lambda limit, `import_worker.py` (`TIME_MARGIN_MS`, `CHECKPOINT_EVERY`), D-267 | aws |
| RQ-60 | A scope too big for 1 call lists in pages (GitLab 100 a page, Confluence 250). The listing is saved when a call pauses and resumes at its next page at the same commit. | T: test_resumable_listing | must |
| RQ-61 | The saved listing is an S3 object `ingestion-state/<source>/listings/<scope>.json`, written only when a call pauses, deleted when the scope ends. | `engine.listing_key`, T: test_resumable_listing, test_cleanup_removed_content | incidental (works around: a listing of one scope does not fit one call and is too large for state data) |
| RQ-62 | A paused compare resumes as a tree walk at the same commit. | T: test_resumable_listing (paused compare) | incidental (works around: a compare has no blob ids, so a stopped call cannot skip what it saved) |
| RQ-63 | Transient errors (5xx, 429, timeout, connection reset, broken response) are retried: at most 4 attempts, full-jitter backoff 1 s to 20 s, at most 180 s of waiting per call. Permanent 4xx errors are not retried. | D-61, T: test_retry | must |
| RQ-64 | `Retry-After` is honoured, in seconds or HTTP date, never shortened. A wait that fits the call is slept. A longer wait ends the call with `retry` and a number of seconds, and the workflow waits. | D-61, T: test_retry, T: test_resumable_listing (long Retry-After), live check (876 s, D-265) | must |
| RQ-65 | Waiting for a long `Retry-After` inside Step Functions, not in the Lambda. | `import-batch-steps.ts` `WaitForRetryAfter` | incidental (works around: Lambda cannot sleep past 15 minutes and sleeping costs money) |
| RQ-66 | Requests per minute per source stay at or under a configured rate (defaults GitLab 200, Confluence 300). Each of N concurrent workers paces itself at rate / N. There is no shared limiter. | `sync-timing.ts` `SOURCE_IMPORT_DEFAULTS`, `run-import.ts` `workerRetry`, T: test_retry (rate test still names 80 a minute) | must |
| RQ-67 | The source rate, concurrency (1 to 40, default 1) and the importer's reserved concurrency are settings. Reserved concurrency is a cost cap and makes a 2nd call fail fast. | `sync-timing.ts`, `infra/AGENTS.md`, D-267 | must |
| RQ-68 | Synth refuses a rate and concurrency whose 1 step of 25 documents takes over 60 s, because the Duration alarm threshold (840 s) leaves 60 s above the stop point. | D-267, TS: sync-timing | incidental (works around: the worker checks the clock only after a whole step, and the alarm threshold is fixed) |
| RQ-69 | The basis of the 200 and 300 a minute defaults is not stated in the repo. The company's real GitLab and Confluence quotas are not recorded. | `sync-timing.ts`; T: test_retry names 80 a minute | question (owner or deployer must supply the real quotas) |

### 2.6 Concurrency, source lock, schedule

| Id | Requirement | Source | Class |
|---|---|---|---|
| RQ-70 | 2 runs must never write the same source together. Otherwise an older snapshot can overwrite newer documents. The owner of a source is taken before the first write and held through indexing. | D-28 (F4), ADR-0022, T: test_scheduled_ownership | must |
| RQ-71 | A scheduled run that finds its source owned skips that source, sends no email and stops nothing. | D-265, AR: sync-machines (Skipped) | must |
| RQ-72 | A crashed run must not block the source for ever. A later run recovers it without a person, but only when it is safe: the holder execution has ended, and no importer call or indexing job of it can still write. | D-265, T: test_scheduled_ownership | must |
| RQ-73 | Ownership expiry is fixed from the run start: import 45,000 s (12 h + 30 min queue handoff), index 86,400 s. Nothing renews it. | D-265, `sync-timing.ts` `IMPORT_LOCK`, `INDEX_LOCK` | incidental (works around: no heartbeat by design, D-28 rejected it; the numbers copy the machine timeouts) |
| RQ-74 | Recovery inspects the old holder: Step Functions `DescribeExecution` (eventually consistent, so `ExecutionDoesNotExist` counts as ended only after expiry); for an index holder, the recorded job (`indexJobId`) or a list of active jobs. For an import holder: expiry + 960 s, or the end of its drain. | D-265, ADR-0022, T: test_scheduled_ownership (about 30 cases) | incidental (works around: DynamoDB gives no liveness of a Step Functions execution or a Lambda call) |
| RQ-75 | Before every write a worker checks that it is still the owner, not expired and not draining. | T: test_import_worker (running call writes nothing after draining) | must |
| RQ-76 | A failed Map Run does not stop running importer calls. The run marks the lock draining, waits 960 s (900 s Lambda timeout + 60 s), releases it, sends 1 email and ends `ImportFailed`. | D-265, AR: sync-machines | incidental (works around: Step Functions cannot cancel Lambda calls of a failed Map Run) |
| RQ-77 | Release and takeover are conditional on the owner. A release never removes another owner's record. | T: test_source_lock, T: test_finalise_index (release after recovery) | must |
| RQ-78 | Index acceptance moves the record from `import#<id>` to `index#<name>` only from that import (or by a retry of itself). It never takes a free or foreign record. A late request can fail, and the next schedule imports again. | D-256, D-265, T: test_accept_index_request | must |
| RQ-79 | The 2 sources run in independent executions with independent locks. | D-98, AR: sync-machines | must |
| RQ-80 | Each source starts at 03:00 and 12:00 UTC. A missed run never ages the index past 48 h. The schedules can be disabled. A schedule that cannot start the run goes to a DLQ with an alarm. | NFR-FRESH-01, D-39, D-137, AR: sync-cadence | must |
| RQ-81 | The owner can start a run by hand, and can stop all ingestion (disable schedules, stop runs, stop job). There is no single switch. | RUNBOOK "To stop ingestion" | must |
| RQ-82 | The Spend stop and the Content pause do not stop the sync. The sync has no cost cap. | RUNBOOK lines 120-131, `alternatives-and-cost.md` | question (AGENTS.md rule 6 says cost-reducing options win ties; is an ingestion cost cap wanted?) |
| RQ-83 | Redrive of the sync machines is denied (a redrive resets the timeout and breaks the ownership expiry). | `ingestion-stack.ts` `SyncNoRedrive` | incidental (works around: the fixed expiry in RQ-73) |

### 2.7 Indexing, freshness, queue

| Id | Requirement | Source | Class |
|---|---|---|---|
| RQ-84 | After each usable import, 1 KB ingestion job starts on that source's data source. The importer starts none. | ADR-0022, ingestion/AGENTS.md | must |
| RQ-85 | Bedrock allows 1 active job per KB and per data source, and 5 per account. `StartIngestionJob` is limited to 0.1 request a second. A busy KB answers `ConflictException`. | AWS blog "automatic sync", `docs/system/non-functional-requirements.md`, D-265 live check | aws |
| RQ-86 | A capacity refusal (Conflict, ServiceQuotaExceeded, Throttling) is retried 3 times, 300 s apart. No other start error is retried. | `INDEX_CAPACITY_RETRY` | must |
| RQ-87 | The job start is idempotent per run. An uncertain start (timeout, 5xx) is never repeated. The next schedule inspects Bedrock. A reused client token starts a new job after the first ended, so the token is not enough. | D-265, ADR-0022 live evidence | must |
| RQ-88 | The job id is recorded on the lock record right after the start, so the next schedule can read that one job. | D-265 `RecordIndexJob` | incidental (works around: recovery from an uncertain start without listing every job; see RQ-74) |
| RQ-89 | The run follows the job to a final status: poll every 60 s up to the 24 h timeout. A transient read error is retried by the next poll. | `index-source-construct.ts`, D-136 | incidental (works around: no Step Functions wait integration for a KB job [VERIFY]) |
| RQ-90 | A Last complete sync is recorded only when: the job is `COMPLETE`, `NumberOfDocumentsFailed` is 0, and the import was complete. | D-27, T: test_finalise_index | must |
| RQ-91 | The Last complete sync and the lock deletion happen in 1 transaction, on the owner condition. The sync only moves forward: an older `snapshotCapturedAt` is `superseded` and releases. A retry of a landed commit is recognised by its job id. | ADR-0022, T: test_finalise_index (commit retry, new owner blocks a delayed retry, older import superseded) | must |
| RQ-92 | The item `source#<source>` holds `snapshotCapturedAt`, `indexedAt`, `jobId`, `partial`. `snapshotCapturedAt` is the import start (not its end). `partial` is true when documents were held back or a scope was unreadable. The next clean commit clears it. | `contracts/source-record.contract.json`, D-74 | must |
| RQ-93 | An import with an unread document still sends its index request with `importComplete: false`. The job indexes what was written. The Last complete sync does not move. No email goes out. | D-27, ADR-0022, T: test_import_completeness | must |
| RQ-94 | Every final job outcome ends in a defined state of the lock: `indexed`, `superseded`, 4 `released` reasons (`startRejected`, `jobFailed`, `documentsFailed`, `importIncomplete`), 4 `retained` reasons (`uncertainStart`, `unreadableStatus`, `activeJob`, `inspectionFailed`). | T: test_finalise_index (15 cases) | must (the outcomes) |
| RQ-95 | The freshness heartbeat metric is published after a commit, best effort. A failure logs `RAG_SYNC_METRIC_FAILED` and changes nothing else. The alarm watches silence with `TreatMissingData.BREACHING`. The window (22 h) is derived from the schedule gaps (longest gap 15 h + 4 h run + 2 h margin). | D-40, D-137, AR: sync-cadence, `ops-alarm.ts` | must |
| RQ-96 | The index request has exactly 5 keys: `source`, `importId`, `snapshotCapturedAt` (whole-second UTC), `importComplete`, `partial` (booleans). It is checked at acceptance (the trust boundary) and at finalisation. | `contracts/sync-protocol.contract.json`, T: test_accept_index_request, T: test_contract | must |
| RQ-97 | A durable buffer sits between a finished import and its indexing: standard SQS queue, 14 days, DLQ after 5 receives, queue-age alarm at 1 h, DLQ alarm. A DLQ message is replayed by hand. | ADR-0022 (owner kept SQS, 2026-12-02), RUNBOOK "Replay an index request" | must (owner decision; the redesign may still weigh it, see DQ-1) |
| RQ-98 | 1 index run per request, named `<source>-<importId>` (80 characters at most; a hash replaces a long id). A duplicate message starts nothing. The same name with another request fails the message. | T: test_index_consumer (7 cases) | incidental (works around: SQS delivers at least once; Step Functions allows 1 open execution per name) |
| RQ-99 | A Standard execution keeps at most 25,000 history events. No loop may run without a bound that ends first (poll bound by the 24 h timeout; cleanup loop has no proven bound). | AWS quota, ADR-0022 section 9 | aws |
| RQ-100 | Step Functions state data is 256 KiB. The Map input (960 project paths) and the child results must fit. Synth refuses an input over 200,000 bytes. | `sync-timing.ts` `checkImportPayload` | aws |

### 2.8 Operations, security, cost, delivery

| Id | Requirement | Source | Class |
|---|---|---|---|
| RQ-101 | Every ingestion alarm has a RUNBOOK row and a pinned name. The set: per source `ErrorsAlarm`, `DurationAlarm` (840 s), `HeldBackAlarm`, `StaleProjectAlarm` (8); `TimedOut` and `Aborted` per machine (4); `ScheduleDlqAlarm`; `QueueAgeAlarm`; `DlqAlarm`; `SourceFreshnessAlarm` per source (2); `KbIngestionFailureAlarm`. | D-114, AR: alarm-names, AR: sync-alarms, RUNBOOK alarm table | must |
| RQ-102 | The log terms `RAG_INGEST_HELD_BACK` and `RAG_INGEST_PROJECT_STALE` stay literal, because metric filters match them. `RAG_INGEST_SCOPE_DONE` gives one line per call with `calls`, `http429`, `rateRemaining`. | `import-lambda.ts` `addLogEventAlarms`, D-96, AR: sync-alarms | must |
| RQ-103 | A failed run sends 1 email to `OpsAlerts` with exactly `source`, `error` (an error name), `execution` (ARN). No document text. Error names survive bundling. | D26, `sync-steps.ts`, ADR-0025 | must |
| RQ-104 | There is no failed-execution alarm. Only timeouts and aborts alarm, because the failure email is the signal. | `ops-alarm.ts` `executionAlarms`, D-265 | incidental (works around: avoid a 2nd page for the same failure; leaves a failure with a lost email silent) |
| RQ-105 | Operational logs expire (bounded retention). Logs name projects, spaces and paths. They hold no document text. | `log-retention.ts`, `data-flow-inventory.md` | must ([VERIFY] no log line carries document text) |
| RQ-106 | Least privilege: an importer reads only its own lock and Last complete sync, and writes only its own prefix and state folder. Only finalisation writes the Last complete sync. DynamoDB grants carry `LeadingKeys` conditions. | D-175, D-265, `import-lambda.ts` `grantSourceLock`, AR: stack-ownership | must |
| RQ-107 | The corpus bucket is versioned and old versions expire after 30 days, so an overwritten state object can be recovered. Production keeps the bucket and the control table (RETAIN, point-in-time recovery). | `ingestion-stack.ts` | must |
| RQ-108 | A new source needs an adapter and configuration only. The engine stays unchanged. No source imports another. | D-50, ingestion/AGENTS.md "Adding a source" | must |
| RQ-109 | Today a new source also touches 3 hard-coded places outside `SYNC_SOURCES`: the cleanup allowlist file name, the cleanup `cursor_fields`, the index Lambda asset exclusions. | ingestion/AGENTS.md "Adding a source" | incidental (works around: per-source Lambdas and a separate cleanup that must know cursor shapes) |
| RQ-110 | The 2 sample generators (`scripts/gen-seed-metadata.ts`, `scripts/gen-confluence-samples.ts`) run the real importer code with fakes and write the committed samples. A test fails when a sample differs from the generator output. | `ingestion/tests/seed-metadata.test.ts`, `confluence-samples.test.ts`, D-179 | question (dev seeding and eval samples; needed if the rendering code is callable without AWS and the samples could be plain fixtures) |
| RQ-111 | A dev source mock (fake GitLab and Confluence APIs with latency and `Retry-After` switches) lets dev run a full sync with no real source. The importers must accept a base URL for it. | `source-mock-construct.ts`, `infra/lambdas/source-mock`, D-265 (12 dev acceptance checks) | must |
| RQ-112 | The switch is greenfield. The corpus prefixes, `ingestion-state/`, `lock#` and `source#` items are emptied. The first run imports and embeds everything once. No migration code and no compatibility flag. | D-274, ADR-0025 | must |
| RQ-113 | Layering: no AWS SDK in the pure core; only handlers read `process.env`; errors cross interfaces as values or as named errors; Node.js 24, esbuild with the SDK bundled; no new dependency without the owner's approval. | AGENTS.md rules 2, 3, 4, 11, ADR-0025, AR: no-aws-in-core | must |
| RQ-114 | Correctness tests are author-owned and `*.architecture.test.ts` change only with an ADR. The test suite of a redesign must still encode RQ-18, RQ-25 to RQ-28, RQ-56, RQ-70 to RQ-72, RQ-90, RQ-91. | AGENTS.md rule 9 | must |
| RQ-115 | The Python-parity oracle generators (`ingestion/oracle/gen_*.py`, 1,258 lines) and their fixtures exist to prove the port equals Python. | `ingestion/oracle/`, TS: core-oracle, control-oracle, run-oracle | incidental (works around: a port needs parity proof; a redesign has no parity target) |

## 3. Current flow, briefly

Files: `infra/constructs/import-source-construct.ts`, `import-batch-steps.ts`, `index-source-construct.ts`,
`cleanup-source-construct.ts`, `source-import-construct.ts`, `import-lambda.ts`, `sync-steps.ts`, `sync-timing.ts`,
and `infra/ingestion-stack.ts`. Handlers: `ingestion/handlers/`. The Python twin is `ingestion/*`.

```mermaid
flowchart LR
  SCH["Scheduler 03:00, 12:00"] --> IMP["ImportSource (14 states)"]
  IMP --> MAP["Distributed Map: 1 child per scope (5 states)"]
  MAP --> W["Importer Lambda, bounded call"]
  IMP --> CL["Cleanup Lambda"]
  IMP --> Q["SQS index queue"]
  Q --> C["Consumer Lambda"]
  C --> IDX["IndexSource (10 states)"]
  IDX --> KB["Bedrock StartIngestionJob and poll"]
  IDX --> F["Finalise Lambda: commit and release"]
```

**ImportSource** (1 execution per source and schedule, 12 h timeout, 14 states).
1. `SelectSource` reads the source's importer ARN, allowlist and concurrency from the definition.
2. `AcquireImport` calls the acceptance Lambda (`acquireImport`). It takes the lock or answers false. `Acquired?` then goes on or ends in `Skipped`.
3. `ImportProjectsOrSpaces` is a Distributed Map, 1 Standard child per scope, `concurrency` at a time.
4. `CleanupRemovedContent` loops while the cleanup Lambda answers `more`. No round cap.
5. `ImportResult?` checks that every child answered, cleanup finished with `unrepaired = 0`, and no child was `unsafe`. It then goes to `SendIndexRequest` (SQS, 5 keys), then `RequestSent`. The lock stays held for IndexSource.
6. Failure paths: `MarkDraining` (native DynamoDB update), `DrainBeforeRelease` (wait 960 s), `Release` (native conditional delete), `NotifyFailure` (SNS), `ImportFailed`. Some paths release at once.

**Child** (5 states, `import-batch-steps.ts`). `ImportBatch` invokes the importer Lambda with `{source, projectOrSpace, owner}`.
`ImportComplete?` loops on `more`, waits on `retry` (`WaitForRetryAfter`), returns on `complete` or the 2 known `failed` errors.
Any other result or error returns `unsafe`. Only a refused call (reserved concurrency) is retried natively: 6 tries, 30 s to 300 s.

**Importer Lambda** (15 min, 512 MB, reserved concurrency = `concurrency`). One call does this, in order:
1. Check the owner: the lock names this owner, is not expired, is not draining.
2. Claim the scope's checkpoint (S3 conditional write). Repair a torn pair first when the previous claim expired with keys in flight.
3. List the scope against the stored cursor (2 calls if unchanged; compare; or a paged tree walk, with a saved listing).
4. Fetch refs, in steps of 25. Per step: plan (write gate, removal markers, seen rules, withdrawals), mark keys in flight, write body then metadata file, delete removed keys, save the checkpoint.
5. Stop at the time margin (`more`), on a long `Retry-After` (`retry`), or at the end (`complete` with `partial`, or `failed` with `ListingUnavailable` or `DocumentReadFailed`).

**IndexSource** (1 execution per index request, 24 h timeout, 10 states). The consumer Lambda reads the SQS message and starts it.
`AcceptIndexRequest` moves the lock from `import#` to `index#`. `StartIngestionJob` (native, 3 capacity retries 300 s apart) then
`RecordIndexJob` (native DynamoDB update of `indexJobId`), then `WaitJob` and `GetJob` every 60 s, `Finished?`, `FinaliseResult`.
Finalisation commits the Last complete sync and releases in 1 transaction, or releases, or keeps the lock. `Done`, or `Notify` and `Failed`.

**Lock lifecycle.** Free, then `import#<run>` (acquire; expiry start + 45,000 s), then `index#<run>` (take over; expiry start + 86,400 s;
`indexJobId` added), then deleted (commit or release). A draining import also holds `draining` and `drainUntil`.
A later schedule recovers an ended holder only after the checks of RQ-74.

**Checkpoint lifecycle.** `ingestion-state/<source>/scopes/<scope>.json` holds entries, held-back records, unreadable records, cursor, and a `claim`
while a call runs. Claim, then (before each write) in-flight keys, then (after the write) save with in-flight cleared, then at the end
the claim is dropped. A claim left behind by a dead call blocks the scope until its `expiresAt` passes, then repair runs.

## 4. Complexity hot spots

Sizes are lines of the Python runtime; the TypeScript port is about the same (4,271 lines in `core`, `sources`, `aws`, `handlers`).
The suite is 393 Python tests (about 5,400 lines in `test_*.py`) and about 7,600 lines of TypeScript tests.

| # | Hot spot | Where, size | Why it is complex | Requirements it serves |
|---|---|---|---|---|
| H1 | Ownership: fixed expiry, drain, inspections, handoff import to index | `common/lock.py` 299, `inspection.py` 58, `accept_index_request` 57, `finalise_index` 103; ImportSource `MarkDraining`, `DrainBeforeRelease`, `Release` and the JSONata of `VALID`, `PARTIAL`; `test_scheduled_ownership.py` has about 30 cases | A failed Map Run cannot stop in-flight Lambda calls. A lock record has no liveness. `DescribeExecution` is eventually consistent. So recovery needs a proof of "ended and safe", and a wait of 960 s. | RQ-70 to RQ-78, RQ-83 |
| H2 | Checkpoint claim, in-flight keys, repair | `checkpoint_claim.py` 136, `checkpoint_store.py` 55, `import_worker.py` 89 (`repairer`), cleanup claims in `cleanup_removed_content.py` 87 | A body and a metadata file are 2 PUTs. A Lambda can die between them, and nothing tells the next call that it died. So the claim lists in-flight keys and carries an expiry. | RQ-54 to RQ-57, RQ-42 |
| H3 | The engine plan: seen rules, cursor holding, held-back, withdraw, unreadable | `common/engine.py` 747 (`plan_checkpoint`, `finish_state`, `_Run.checkpoint`, `import_batch`) | 6 kinds of key (fetched, unread, pending, held-back, unreadable-scope, removed) decide 3 outputs (writes, deletes, next state), and a cursor may move only if none of its keys is held. A wrong rule silently removes documents or loses a change. | RQ-18, RQ-21, RQ-24 to RQ-28, RQ-32 to RQ-38 |
| H4 | Bounded, resumable batches and listings | `engine.import_batch`, `_list_resumable`, both `adapter.py` (listing continuation), `retry.py` 145 (`WaitRequired`), ImportBatch loop and `WaitForRetryAfter` | A Lambda has 15 min, a first sync has hours, and a source can ask for long waits. So a call stops at a margin, saves a listing and returns `more` or `retry`. A compare cannot resume, so it turns into a tree walk. | RQ-58 to RQ-62, RQ-64, RQ-65 |
| H5 | Timing numbers that must agree across CDK and handler | `sync-timing.ts` 172, `import-source-construct.ts` 277 | 120 s margin, step of 25, Duration alarm 840 s, task timeout 960 s, drain 960 s, lock 45,000 s and 86,400 s, schedule gaps 9 h and 15 h, freshness window 22 h, poll 60 s, queue handoff 30 min. Synth refuses combinations (D-267). Tests pin them. | RQ-59, RQ-67, RQ-68, RQ-73, RQ-80, RQ-95 |
| H6 | Index side: queue, consumer, 10 states, 10 outcomes | `index-source-construct.ts` 274, `index_consumer` 57, `finalise_index` 103 | An uncertain start must not be repeated, a lost answer must not lose or duplicate a job, and a commit must be atomic and monotonic. The queue adds name hashing and duplicate detection. | RQ-84 to RQ-98 |
| H7 | Lock logic in 2 languages and 2 places | `lock.py` and native states in `import-source-construct.ts`, `index-source-construct.ts`, tied by `contracts/source-record.contract.json` and 2 test suites | `Release`, `MarkDraining`, `RecordIndexJob` are written in ASL, with the same conditions as the Lambda code. | RQ-70, RQ-76, RQ-88 |
| H8 | Cleanup of removed scopes | `common/cleanup_removed_content.py` 87, handler 86 | It lists all checkpoints, runs under its own claims, repairs torn pairs, counts `unrepaired` for the parent, and has its own time margin (60 s) and batch (500). It knows cursor shapes per source. | RQ-40 to RQ-42, RQ-109 |
| H9 | Per-source wiring | `source-import-construct.ts` 99, `ingestion-stack.ts`, `cleanup-source-construct.ts` 58 | 1 importer, 1 cleanup, 1 allowlist file, 4 alarms, grants per source, and 3 more hard-coded places. | RQ-106, RQ-108, RQ-109 |
| H10 | Parity scaffolding of the port | `ingestion/oracle/` 1,258 lines, fakes in `tests/support/` | Exists to prove the port equals Python. | RQ-115 |

## 5. Design questions for the owner

Each question has 2 or 3 options. Native AWS features are named where one could replace custom code.
`[VERIFY]` marks a claim that is not checked against official AWS docs.
Checked in this session: S3 conditional `DeleteObject` with `If-Match`; `IngestKnowledgeBaseDocuments` (25 documents a call; inline
documents only for a custom data source; an S3 data source takes S3 locations); KB job limits (1 per KB, 1 per data source, 5 per account).

**DQ-1. How does an import hand over to indexing?**
- A. Keep 2 machines, SQS and a consumer Lambda (today, ADR-0022). Cost: queue, DLQ, 2 alarms, consumer, run-name rules, lock handoff, 30-minute allowance. Affects RQ-73, RQ-78, RQ-97, RQ-98.
- B. 1 machine per source that imports, then starts and follows the job itself. The lock needs no handoff, and the consumer, queue and duplicate rules go. ADR-0022 rejected a combined machine for 1 reason: a source waited for the other. 1 machine per source removes that reason. Trade-off: a long import and a 24 h job share 1 history (RQ-99) and 1 timeout.
- C. A native `StartExecution` task from the import machine (no queue). ADR-0022 rejected it for coupling and no durable buffer.
- Why not native: EventBridge Scheduler already starts the machine. An S3 event trigger needs a rule and cannot tell that an import ended ([VERIFY]).

**DQ-2. How do documents reach the KB?**
- A. S3 objects plus metadata files plus `StartIngestionJob` (today). Needs RQ-43, RQ-44, RQ-54, RQ-55, RQ-84 to RQ-94.
- B. A custom data source and `IngestKnowledgeBaseDocuments` with inline text and inline metadata, 25 documents a call, and `DeleteKnowledgeBaseDocuments` for removals. No S3 corpus, no metadata file, no torn pair, no ingestion job. Unknowns: [VERIFY] a custom data source works with a KB on S3 Vectors; [VERIFY] it is available as a native CloudFormation resource (rule 12); [VERIFY] the failure signals (our `KbIngestionFailureAlarm` reads job statistics); the index cap of 1 KB and 35 keys still applies; the S3 copy that ops use goes away. The freshness commit then needs another proof of "indexed" than a job status.
- C. S3 objects kept, but each batch is sent with `IngestKnowledgeBaseDocuments` pointing at the S3 locations. The write gate stays. Changes show at once, with no job. The AWS page warns that S3 data source changes by this API do not appear in the S3 location, so the next sync would still be needed to stay consistent.
- Managed KB is closed (D-149). This question stays inside a classic KB.

**DQ-3. How is "what changed" decided?**
- A. Own state per document (SHA-256 of body and metadata, source version) and per-scope cursor (today). Needs RQ-18 to RQ-24 and the state object. Cost: the largest part of the engine (H3).
- B. Cursors only (GitLab HEAD, Confluence version, label set). Rewrite the documents that the cursors name, with no per-document SHA. Removals come from the listing diff against the S3 object list. Risk: unchanged re-uploads change the S3 object `LastModified`, and the KB may then re-embed them. [VERIFY] how the S3 data source detects a changed object (ETag, LastModified) and a changed metadata file.
- C. S3 as the state: compare the source listing with `ListObjectsV2` (ETag, a custom header with the source version) and skip equal ones. No state object, no claim. A list of 960 projects of many files is large, so this costs listing calls and time.
- Why not native: the KB sync already skips documents it indexed ([VERIFY] its change test), but only after our write. It does not read GitLab or Confluence, so no native feature replaces the listing and the compare.

**DQ-4. How are concurrent writers and torn pairs handled?**
- A. S3 claim object with ETag condition, in-flight key list, expiry, repair by delete and refetch (today). Needs RQ-55 to RQ-57.
- B. Idempotent writes and 1 writer per scope by construction. Each scope is 1 Map item, a retry rewrites the same bytes (content pinned to a commit or page version), body is written before its metadata file, and the state is saved last. A second writer writes equal bytes. The repair and the claim go. Trade-off: it relies on the Map and the lock (DQ-5) to prevent 2 writers of different versions, and a torn pair is possible until the retry. The fix is to write the metadata file last, so the KB never sees a metadata file without its body, and never indexes a stale pair in the middle of a job because no job runs during an import (RQ-70).
- C. A DynamoDB item per scope with conditional writes instead of an S3 object. An item holds at most 400 KB ([VERIFY]), so a scope with thousands of files needs sharding. S3 conditional writes (`If-None-Match`, `If-Match`; conditional delete is documented) already give what A needs on the plain corpus bucket, so C buys little.

**DQ-5. How is a source owned?**
- A. DynamoDB record, fixed expiry, drain, inspections of Step Functions and Bedrock (today). Needs RQ-70 to RQ-78, RQ-83.
- B. Step Functions as the lock. 1 execution name per source and schedule slot (`ExecutionAlreadyExists` stops a duplicate), a reserved concurrency of 1 on the worker, and the 2-sources rule. A skipped run is a refused start. Weakness: a manual run and a scheduled run get different names, and a failed Map Run still leaves running Lambda calls (RQ-76).
- C. DynamoDB lease with a heartbeat that the running worker renews and a conditional takeover after a missed heartbeat. D-28 rejected a heartbeat: a missed beat during a long Bedrock poll hands the source to a second writer. This option is open again only if the import and the poll are separate owners.
- DynamoDB TTL cannot be the expiry: deletion is not on time ([VERIFY] AWS says items are usually deleted within days of expiry). It can only clean up.

**DQ-6. How does a big first sync fit 15-minute Lambdas?**
- A. Distributed Map child per scope, bounded Lambda calls with `more` and `retry`, saved listings and checkpoints (today). Needs RQ-58 to RQ-62, RQ-65, RQ-100.
- B. A long-running task (ECS Fargate task per scope or per source, started by Step Functions `.sync`) with no 15-minute limit. No saved listing, no `more` loop, no margin, no Retry-After wait state. New infra, a container image, and cost while it waits on a rate limit. Needs the owner's approval (rule 2).
- C. Lambda durable functions: [VERIFY] whether they exist in eu-west-1 and run Node.js 24. If they do, 1 long-lived function with checkpointed steps could replace the loop and the Retry-After state.
- Why not native: the Map already is the native fan-out. The 25,000-event history limit is not a problem at 1 child per scope.

**DQ-7. How is the source rate limit kept?**
- A. Each worker paces itself at rate / concurrency; the retry policy handles 429 and `Retry-After` (today). Needs RQ-63 to RQ-67. Simple, but the real quotas are unknown (RQ-69).
- B. A shared token bucket in DynamoDB, so concurrency can rise with no rate rise. More code, 1 write per request.
- C. Concurrency 1 per source and no pacing code except `Retry-After`. Cheapest. A 960-project first import then runs long: the 12 h timeout and the resume path matter more.
- Ask the owner or deployer for the real GitLab and Confluence quotas first.

**DQ-8. When may a source count as fresh?**
- A. Today: 1 unread document blocks the Last complete sync of the whole source, silently, until the freshness alarm at 22 h (RQ-93). The owner sees no email.
- B. Freshness per scope, so 1 bad project does not hold back 959. More items, and the query side must read many records.
- C. Treat an unread document as held back after N failed runs, so the source moves and `partial` says why. Needs RQ-28 and RQ-33 to change.
- Affects RQ-28, RQ-33, RQ-90, RQ-92, RQ-93, RQ-95, the query freshness check.

**DQ-9. How does the run learn that a KB job ended?**
- A. Poll `GetIngestionJob` every 60 s in Step Functions (today). Needs RQ-89, RQ-99.
- B. Wait for a task token that an EventBridge rule on the job state change completes ([VERIFY] Bedrock emits such an event for ingestion jobs). No poll, no history growth.
- C. No wait: the next run reads the last job and commits freshness then. The lock is freed at once. Freshness is later by up to 1 schedule gap. The commit logic moves to the start of the next run.

**DQ-10. How are removed scopes cleaned?**
- A. A cleanup Lambda that reads all checkpoints and deletes the entries of scopes outside the allowlist, under claims (today). Needs RQ-40 to RQ-42.
- B. Delete by prefix: list `gitlab/<scope>/` in S3 and batch-delete (1,000 keys a call, [VERIFY]), then delete the scope's state. No per-document state is needed. Scopes to clean = state folders (or `ListObjectsV2` with a delimiter) that are not in the allowlist.
- C. Make the importer itself delete a scope marked removed, in the same Map. Fewer Lambdas, but the importer then has a second mode.

**DQ-11. Which optional features stay?**
- Candidates: the 5 extra metadata keys (RQ-47), identifiers (RQ-48), the 1 MB body cap (RQ-34), the sample generators (RQ-110), the state version number (RQ-23).
- Options: keep all; keep only what a reader uses (RQ-45 keys and the held-back rules); drop identifiers and `fit`.
- Dropping identifiers removes `metadata.fit`, the identifier parser and 1 `STRING_LIST` risk. It costs the evaluation drafting feature.

**DQ-12. What replaces the oracle and the fakes?**
- A. A new set of tests written from this document and the Python test names, with small in-memory fakes. No Python parity.
- B. Keep running the Python oracle until the switch, then delete it with the Python (tickets 06 and 07).
- C. A live suite only on the dev stack plus the source mock. Cheapest, but slow and weak for edge rules (RQ-25 to RQ-28).
- Needs RQ-114. The redesign must keep a failing-test-first check for each `must` row.

## 6. Unresolved and to check

- RQ-34: the origin of the 1 MB body cap. [VERIFY] the KB per-file limit.
- RQ-69: the real source quotas and the basis of 200 and 300 a minute.
- RQ-105: no check that logs hold no document text.
- DQ-2: a custom data source on a KB on S3 Vectors, its CloudFormation type, failure signals. Not checked.
- DQ-3: how the S3 data source detects a changed object. Not checked.
- DQ-6 and DQ-9: durable functions and a Bedrock job-state event. Not checked.
- The spec says a checkpoint every 25 documents. The engine default is 200 (D-96); the worker passes 25. The 25 is what runs.
- The alarm count in RQ-101 (18) comes from my count of the construct files, not from the synthesised template.

## Sources read

- `AGENTS.md`, `ingestion/AGENTS.md`, `infra/AGENTS.md`
- `docs/decision-log.md`: "Current decisions" table; D-11, D-25, D-27, D-28, D-61, D-74, D-77, D-96, D-101, D-121, D-126, D-136, D-165, D-166, D-211, D-245, D-247, D-248, D-249, D-256, D-265 (header part), D-274
- `docs/adr/0022`, `0025`
- `docs/RUNBOOK.md` (alarm table, sync sections), `docs/system/failure-modes.md` (document path), `docs/system/non-functional-requirements.md` (freshness, sync at company size), `docs/system/alternatives-and-cost.md` (sync resilience), `docs/system/data-flow-inventory.md` (rows)
- The first TypeScript ingestion spec, `.scratch/ingestion-typescript/spec.md` (sections 1 to 4; deleted, in git history)
- `contracts/sync-protocol.contract.json`, `source-record.contract.json`, `document-metadata.contract.json`
- `ingestion/common/*.py` (engine, lock, inspection, checkpoint claim and store, import worker, retry, metadata, http, cleanup, index request), the 6 handlers, both source packages
- `infra/constructs/`: `sync-timing.ts`, `sync-steps.ts`, `import-source-construct.ts`, `import-batch-steps.ts`, `index-source-construct.ts`, `cleanup-source-construct.ts`, `source-import-construct.ts`, `import-lambda.ts`, `source-mock-construct.ts`, `ops-alarm.ts`; `infra/ingestion-stack.ts`
- Test names (not bodies) of 25 Python test files and `tests/architecture/sync-machines.architecture.test.ts`
- `ingestion/handlers/run-import.ts`, `http-sources.ts`, `ingestion/aws/secrets.ts`
- AWS docs (via search): Bedrock direct ingestion, the "automatic sync" blog (quotas), S3 conditional deletes

## 7. Checked by the lead, 2026-12-03 (AWS docs)

- **DQ-9 B is not available.** Bedrock sends EventBridge events only for model customization jobs, batch
  inference jobs and Data Automation jobs, on a best-effort basis. There is no event for a knowledge base
  ingestion job (EventBridge events reference, "Amazon Bedrock events"; Bedrock user guide, "Monitor Amazon
  Bedrock job state changes using Amazon EventBridge"). A run that must know the job result polls.
- **DQ-6 C is available.** Lambda durable functions are generally available in Europe (Ireland), eu-west-1
  (What's New, December 2025), for Node.js 22 and 24, with CloudFormation and CDK support. They add `step`,
  `wait` (1 s to 1 year, no compute charge while waiting), `waitForCallback` and `map` to a Lambda handler,
  through the SDK `@aws/durable-execution-sdk-js` (a new dependency: owner approval, rule 11). Each
  invocation still ends at 15 minutes; a step must fit in 1 invocation.
- **KB sync is incremental** (Bedrock user guide, "Sync your data with your Amazon Bedrock knowledge base"):
  a document with no change is skipped; a changed body or metadata file is re-ingested; a deleted object is
  removed from the vector store. The page does not say how a change is detected (ETag or LastModified):
  still [VERIFY]. Until known, keep a write gate so an unchanged document is not rewritten.
- **DQ-2 B:** `IngestKnowledgeBaseDocuments` takes `dataSourceType` `CUSTOM` or `S3` and inline text with
  inline metadata (API reference). Whether a custom data source works with a KB on S3 Vectors is still
  [VERIFY]; the S3 Vectors pages describe only the S3 data source.
