# Design 57 v3: GitLab discovery by group - discovery adds, never removes on its own

> **Superseded in place (owner decision, 2026-11-26). Rewrite before any build of ticket 57.** This design
> still relies on things that changed:
>
> - It uses the time budget (D-96). D-133 superseded D-96: there is no `remaining_ms` and no `BUDGET_RESERVE_MS`.
> - The ids D-110 and D3.10 are already taken by other entries.
> - The pacer is 80 requests a minute (`contracts/sync-protocol.contract.json`).
> - The state key moved to `ingestion-state/gitlab/` (D-175).
>
> The text below is the 2026-11-18 draft, kept as it was.

Status: draft v3 for owner review (2026-11-18). Not built.
GitLab API facts come from `docs/archive/research/gitlab-discovery-api-2026-11-18.md` (deleted, in git history) ("the research").
`[VERIFY]` marks a fact that no primary source or live run confirms. Section 6 lists them.

The chief of staff's direction for v3 (owner-facing recommendation, 2026-11-18):
**discovery adds, never removes on its own.**

Terms:

- **Candidate**: a project that a configured group lists this run. Forks and archived projects are not candidates.
- **Marker file**: `catalog-info.yaml` at the repository root on the default branch.
- **Blob id**: GitLab's hash of a file's content. A new blob id means the file changed.
- **Tombstone**: the engine deletes a document's object, its metadata file and its exact rows (D-101).
  A metadata file is the small JSON file stored next to each document that holds its metadata.
- **Stale**: the run could not prove anything about a project. The project keeps all its documents.
  The run reports it in `stale_scopes`, so `StaleProjectAlarm` fires and answers carry `index.partial: true` (D-74).
- **Admission check**: a check at deploy time that refuses a configuration. It is not a check during a run.

---

## 1. Response to every round-2 finding

### 1.1 New findings

| ID | Finding (short) | Answer | What v3 does, and the evidence |
|---|---|---|---|
| B5 | Absence from a group listing is not proof of a withdrawal. | Accepted | A missing project is stale, never withdrawn. The 2-run rule is gone. Only 3 signals withdraw a discovered project (section 2.5): a readable marker file without `"true"`, `GET /projects/:id` with `archived: true`, or the id in the reviewed setting `gitlabExcludedProjects`. Evidence: a 404 means "a resource couldn't be accessed" and "Resources a user can't access return 404 rather than 403" (research §2). So no listing result and no 404 can tell "deleted" from "access lost". |
| H8 | The reviewed release (`gitlabAcceptDrop`) can approve the wrong removal. | Accepted | `gitlabAcceptDrop` and the drop guard are gone. The human release is now a list of numeric project ids, `gitlabExcludedProjects`, in the reviewed deployment config. It names the exact set, so it cannot release an unrelated loss. It has no expiry because it removes only the ids it names. Alternative rejected: a digest of the expected set. An operator cannot compute it before the run, and a list of ids is the same set in readable form. |
| H9 | The `remaining_ms` and `adapter_record` changes to the shared interface have no full contract. | Accepted in part | Accepted: section 2.8 defines both fields, every implementer and caller, and the state-version bump. Rejected: "no retry may run after the reserve". A request that starts before the reserve can retry. Its worst case is bounded: 4 attempts of 30 s (`ATTEMPTS`, `TIMEOUT_SECONDS`) plus at most 180 s of waits a run (`RUN_BUDGET_SECONDS`) = 300 s. The discovery reserve is 600 s, so at least 300 s remain, more than the engine's 90 s scope reserve (`BUDGET_RESERVE_MS`). A stop hook inside `common.retry` would change a third shared module for no safety gain. The test asserts that no new discovery request starts after the reserve. |
| H10 | The 500-project ceiling can make a source stale forever. | Accepted | The cap is now an admission rule. `deploy:validate` (and `deploy:production`) refuses a config whose groups list more than the cap (section 2.6, exact check). At run time the cap does not stop anything. A group that grew past the cap after deploy is still read in full. The run reports the stale scope `discovery` with the reason `over admitted cap`, so the alarm asks for a decision. |
| M6 | The time estimate omits retry time and project-sync time. | Accepted | Section 5.2 is the capacity proof. It counts the 180 s retry budget, the 30 s timeout, the 90 s scope reserve and the D-77 sync calls of every indexed project. |
| M7 | Vendored PyYAML needs a supply-chain decision. | Accepted | Section 2.7: the pin, the source archive and its hash, the build-time hash check, the licence, Python compatibility, the owner, the review cadence and the parser limits. It is still a dependency exception to ADR-0014 that the owner must approve. The alternative (the Backstage catalog API) is rejected with the research in 2.7. |
| M8 | The annotation rule does not say what happens with several YAML documents or duplicate keys. | Accepted | The rule is now exact (section 2.3). Duplicate keys in any mapping make the file unreadable ("unknown"). Across documents: all values of the key must be `"true"`. A mix of `"true"` and another value is a conflict ("unknown"). v2 rejected duplicate-key detection. That was wrong: PyYAML keeps the last value of a duplicate key without error `[VERIFY]`, so the result depended on the parser, not on the author. |
| M8 (CoS) | The chief of staff asked for a second meaning: one project found twice. | Accepted | A project is keyed by numeric id and indexed once (section 2.4, step 3). Explicit projects win over discovered ones. |

### 1.2 Round-1 findings that round 2 left open

| ID | Gap that round 2 named | What v3 does |
|---|---|---|
| B1, M4 | The amendment claimed "forks are excluded", but a fork whose origin the token cannot see has no `forked_from_project`. | The claim is removed from "what the system enforces". The system excludes forks whose origin it can see. A fork of an invisible origin is an ordinary project of the group, under the group owner's attestation (section 3). |
| B1 | Renewal period open. | 12 months, and on any change of group scope (Codex Q4 answer, accepted). |
| B2 | Closed for marker reads, not for listing loss. | Closed by B5 above. |
| B3, H2 | Discovery runs outside the D-96 guard; the interface migration is missing. | Discovery gets `remaining_ms` and its own reserve. The interface is in 2.8. |
| B4 | The release is not bound to a set. | Closed by H8 above. |
| H5 | Identity depends on Q1 and on `[VERIFY]` facts. | Rollout is blocked until the plan is known (Q1). The facts are in section 6. |
| H6 | No pacer, though the proposed Free limit is 100 calls a minute. | On the Free plan the cap is 250 and a pacer at 90 calls a minute is required before the first deploy (section 5.3). |
| L2 | The generic engine record and PyYAML add complexity. | The drop guard, the accept setting, the `missing` flag and the 2-run rule are gone. The engine record stays, because the inventory must survive a failed listing (2.8). |

### 1.3 Codex answers to the 9 open questions

| Q | Codex answer | v3 | Reason |
|---|---|---|---|
| Q1 Plan | Block rollout until the plan is known. | Accepted | The token type, Code Owner approval and the rate limit all depend on it. |
| Q2 Prefix | Keep `rag.internal/rag-index`. | Accepted | The owner fixed it. It is valid by the Backstage key syntax (research §6). |
| Q3 YAML | Do not vendor until a dependency exception and M7 controls exist. | Accepted | Section 2.7 gives the M7 controls. The exception is owner decision Q3 in section 7. |
| Q4 Renewal | 12 months and on any group-scope change. | Accepted | It matches the yearly token rotation (research §3: tokens expire at most 365 days out). |
| Q5 Drop limit | Keep max(3, 20%). | Moot | v3 has no drop guard. Discovery cannot remove a project on its own, so there is no mass drop to limit. |
| Q6 Pacer | Add pacing before any Free-plan deployment. | Accepted | At 100 calls a minute a 500-project run needs about 15 minutes (5.3). That does not fit the 15-minute Lambda. |
| Q7 Expiry warning | Calendar reminder now. | Accepted | An expired token already fails loudly (failure mode D3.1). |
| Q8 Archived | Yes, but it needs an approved removal signal, not listing absence. | Accepted | v3 reads `archived: true` on `GET /projects/:id` (2.5). The listing no longer filters archived projects out, so an archived project stays visible. |
| Q9 Branch check | No; make branch protection an audited attestation item. | Accepted | One protection lookup cannot prove Code Owner rules. The renewal (Q4) checks it. |

---

## 2. The v3 design

### 2.1 What changes, in 1 paragraph

The deploy config can list GitLab groups by numeric id (`gitlabGroups`). Each scheduled run (03:00 and
12:00 UTC) lists the projects in those groups. It reads each project's marker file. A project whose
file holds `rag.internal/rag-index: "true"` is added to the corpus. Discovery never removes a project
because it could not see it. A project leaves the corpus only on a positive signal that the run could
read, or by a human decision in the reviewed config. Every other case keeps the documents and raises
`StaleProjectAlarm`.

### 2.2 Configuration

| Key | Type | Meaning |
|---|---|---|
| `gitlabGroups` | positive integers, optional | Groups to discover from. Ids, not paths: a rename changes nothing (H7). |
| `gitlabExcludedProjects` | positive integers, optional | Project ids that are never indexed by discovery. An indexed one is withdrawn on the next run. The human withdrawal tool. |
| `gitlabProjects` | paths, unchanged | Explicit projects. They need no annotation. |

At least 1 of `gitlabGroups` and `gitlabProjects` must be non-empty when GitLab is on. CDK emits the
env vars `GITLAB_GROUPS`, `GITLAB_EXCLUDED_PROJECTS` and `GITLAB_DISCOVERY_CAP` (from the TypeScript
constant, so the cap has 1 source). No env var is meant for hand edits.

### 2.3 The annotation rule

The run reads the marker file with `ref=HEAD`, so GitLab uses the default branch (research §2).

1. The file is at most 64 KiB (`X-Gitlab-Size`), is UTF-8, and parses with a `SafeLoader` subclass
   that raises on a duplicate key in any mapping.
2. The run collects the value of `metadata.annotations["rag.internal/rag-index"]` from every
   document in the file that is a mapping and holds that key.

| What the run finds | Verdict |
|---|---|
| At least 1 value, and every value is the string `"true"` | `in` |
| No value, or no value is `"true"` (for example `"false"`, an unquoted `true`, `"yes"`) | `out` |
| `"true"` and another value in the same file | `unknown` (conflict) |
| 404, 401, 403, 429 or 5xx after retries, timeout, over 64 KiB, bad UTF-8, bad YAML, duplicate key | `unknown` |

An unquoted `true` is a YAML boolean, not the string, so it does not opt in (research §6: annotation
values "are limited to being strings").

### 2.4 One run, step by step

1. Load the sync state (manifest v5, 2.8). Corrupt state stops the run, as today.
2. List each group: `GET /groups/<id>/projects?include_subgroups=true&with_shared=false&order_by=id&sort=asc&per_page=100`.
   Follow `Link rel="next"` (research §1). The listing ends only when a `Link` header has no `next`,
   or a page has fewer than 100 items and no `Link` header. A full page without `Link`, a repeated URL,
   or a next URL on another host is a failed listing. There is no `archived` filter (Q8).
3. Build the candidates. Drop forks that show `forked_from_project`. Drop archived projects. Drop
   ids in `gitlabExcludedProjects`. Drop projects whose `path_with_namespace` is in `gitlabProjects`.
   Deduplicate by `id`, so a project under a parent and a subgroup is read once.
4. For each candidate, while at least 600 s of Lambda time are left (`DISCOVERY_RESERVE_MS = 600_000`):
   `HEAD /projects/<id>/repository/files/catalog-info.yaml?ref=HEAD`. Same blob id as stored: the
   stored verdict stands. New blob id: `GET` the file and apply 2.3.
5. Decide each project with the table in 2.5.
6. Run today's per-project sync (D-77, D-96) over the indexed set. Explicit projects go first. Each
   `head()` already reads `GET /projects/:id`; it now also returns `id` and `archived`. A discovered
   project whose id an explicit project already returned this run is skipped. It is indexed once,
   under the explicit path. Discovered projects are called by numeric id.

The indexed set = `gitlabProjects` + discovered projects whose stored or new verdict is `in`.

### 2.5 Add, keep or withdraw

The first matching row wins. "Withdraw" means the adapter stops reporting the project's keys, so the
engine Tombstones them in the first checkpoint (the D-101 "confirmed deletion" path). No new delete code.

| Case | Result | Why it is safe |
|---|---|---|
| Id is in `gitlabExcludedProjects` | **Withdraw** (if indexed). Remove from the record. | A reviewed human decision on that exact id (H8). |
| Not indexed; candidate; verdict `in` | **Add.** Full tree walk on first sync. | The opt-in rule. |
| Not indexed; any other verdict | Not added. Store `out` with its blob id only when the verdict is `out`. | Nothing to lose. |
| Indexed; candidate; verdict `in` | Keep and sync. | |
| Indexed; candidate; verdict `out` | **Withdraw.** | The repo said so in a file the run could read. |
| Indexed; `head()` reads `archived: true` | **Withdraw.** | `GET /projects/:id` answered 200 and said so `[VERIFY]` the field. |
| Indexed; candidate; verdict `unknown` | **Stale.** No sync this run. | A 404 can mean "no access" (research §2). |
| Indexed; not in a complete listing | **Stale**, reason `not in group listing`. No call to the project. | Absence proves nothing (B5). Calls use only ids from this run's listing (H5). |
| Indexed; its group's listing failed, or the deadline came first | **Stale**, reason `group listing failed` or `discovery deadline`. | Nothing was observed. |
| Indexed; `head()` raises `ProjectUnreadable` | **Stale**, as today (D-74). | |

**Deletion in GitLab.** The research names no response that proves a deletion. `GET /projects/:id`
returns 404 both for a deleted project and for one the token cannot read (research §2). So v3 treats a
deleted project as stale. The human procedure removes it. A candidate signal for later is the
`marked_for_deletion_on` field on `GET /projects/:id` `[VERIFY]`. The research does not cover it, so
v3 does not use it.

**Human withdrawal procedure** (new runbook step under "Withdrawn content"):

1. If the content must stop answering now, set the urgent pause (`docs/RUNBOOK.md` "Urgent withdrawal pause").
2. Add the project id to `gitlabExcludedProjects`. Merge and deploy from GitLab CI.
3. Run a sync. Check that the keys under `gitlab/<path>/` were Tombstoned and that the KB ingestion job ended `COMPLETE` (D-101 path 4).
4. Clear the pause.

Repo-owner opt-out (runbook): set the value to `"false"` or remove the line. Do not delete the file.
A deleted file gives a 404, and the project stays stale until step 2 above.

Stale scopes this run reports: 1 per stale project (its keys go to `seen_keys`), `group:<id>` per
failed listing, and `discovery` for the deadline or the over-cap case. `SourceUnavailable` is raised
when every project scope is stale and every group listing failed (for example an expired token).

### 2.6 The project cap: an admission rule

`GITLAB_DISCOVERY_CAP = 500` (Premium or Ultimate), `250` on Free (5.3). It lives in
`infra/deployment-config.ts`.

New function `assertGroupsWithinCap(config, token)` in `scripts/deploy-production.ts`. It runs in
`validate`, `review` and `deploy` when `gitlabGroups` is non-empty. `deploy` does not run `validate`,
so running it in all 3 makes it impossible to skip. The exact check:

1. Read the token from the CI variable `GITLAB_DISCOVERY_TOKEN` (masked, protected, `read_api`, the
   same identity as the exporter). If it is missing, refuse. The config itself must not hold a token
   (`assertNoSecretKeys`).
2. For each group id, walk `GET <gitlabBaseUrl>/api/v4/groups/<id>/projects?include_subgroups=true&with_shared=false&order_by=id&sort=asc&per_page=100`
   with the same `Link` rules as the run (2.4 step 2). Any non-200 answer or bad link: refuse with
   `group <id> listing failed: <status>`.
3. Count the distinct `id` values where `forked_from_project` is absent, `archived` is not `true`,
   and the id is not in `gitlabExcludedProjects`. These are exactly the run's candidates.
4. Refuse when the count is above the cap, with
   `gitlabGroups list <n> candidate projects; the admitted cap is <cap>. Configure subgroup ids instead, or raise the cap after a measured run (D-110).`
   Stop walking as soon as the count passes the cap.

At run time the cap is not a stop. Over the cap, the run still reads every candidate until the
deadline, and it reports the stale scope `discovery` (reason `over admitted cap: <n> > <cap>`).

### 2.7 YAML parsing: PyYAML, pinned and hash-checked

- **Pin.** `PyYAML==6.0.3`, MIT licence, pure-Python modules only (no C extension). The local install
  measured in v2 is 6.0.3, about 248 KB in 17 modules.
- **Fetch with a hash.** `ingestion/requirements-lambda.txt` holds
  `PyYAML==6.0.3 --hash=sha256:<sdist digest>`. The digest is copied from
  `https://pypi.org/pypi/PyYAML/6.0.3/json` (`urls[].digests.sha256` of the `.tar.gz`) when the
  ticket is built `[VERIFY]`; this design does not invent it. The script `scripts/vendor-pyyaml.sh`
  runs `python -m pip download --no-deps --no-binary=:all: --require-hashes -r ingestion/requirements-lambda.txt -d <tmp>`.
  pip refuses an archive whose hash differs. The script copies only `lib/yaml/*.py` `[VERIFY]` the
  sdist layout, and the licence, to `ingestion/vendor/yaml/`. It writes `ingestion/vendor/yaml.sha256`
  (1 line per file: sha256 and path).
- **Check in every Lambda build.** `infra/constructs/python-export-lambda.ts` hashes every file under
  `ingestion/vendor/yaml/` and compares it with `yaml.sha256` before `Code.fromAsset`. A mismatch
  throws at synth, so `deploy:review` and `deploy:production` fail. A unit test runs the same check in CI.
- **Use.** Only `yaml.load_all(text, Loader=UniqueKeySafeLoader)`, where `UniqueKeySafeLoader`
  subclasses `SafeLoader`. The code reads only `metadata.annotations`; it never walks the whole
  object, so an alias does not get expanded. The 64 KiB cap bounds the input.
- **Review cadence.** The repo owner reviews the pin every 6 months (January and July) and within
  7 days of a PyYAML advisory in the GitHub Advisory Database. An upgrade is a merge request that
  changes the pin, the digest and `yaml.sha256` together.
- **Alternative rejected: the Backstage catalog API.** The research confirms the catalog can filter by
  annotation (`GET /entities/by-query` with `metadata.annotations.<key>=<value>`, research §6). It
  needs a catalog token, network reach from the Lambda to Backstage, and a map from each entity to its
  GitLab project (`backstage.io/source-location`). That adds a second trust boundary and a second
  source of truth. The filter syntax for this key is also `[VERIFY]` (research §6).
- **Alternative rejected: a hand-written scanner.** Codex round 1 (M2) ruled it out.

### 2.8 Shared interfaces and state migration (H9)

**Engine (`ingestion/common/engine.py`).**

| Item | Today | v3 |
|---|---|---|
| `SourceAdapter.list_changes` | `(self, state: SyncState) -> Changes` | `(self, state: SyncState, *, remaining_ms: Callable[[], int] \| None = None) -> Changes` |
| `Changes` | no record | `adapter_record: Mapping[str, object] \| None = None`. `None` means "keep the prior record". |
| `SyncState` | no record | `adapter_record: Mapping[str, object] \| None = None` |
| `run_sync` | `adapter.list_changes(prior)` | `adapter.list_changes(prior, remaining_ms=remaining_ms)`. When `changes.adapter_record` is not `None`, the state saved by the first checkpoint carries it. The engine never reads the record. |
| Module docstring | adapter contract item 1 | Add the keyword and the record rule. |

Every implementer and caller:

| Place | Change |
|---|---|
| `ingestion/gitlab_export/adapter.py` | Uses both. |
| `ingestion/confluence_export/adapter.py` | Accepts `remaining_ms` and ignores it. Returns no record. Its state version stays 2. |
| `ingestion/tests/test_engine.py` fake adapter | Accepts `remaining_ms`. |
| `ingestion/tests/fakes.py` line 129 | Calls `list_changes(SyncState())`. No change: the keyword is optional. |
| `ingestion/common/engine.py` `fail_closed_when_every_scope_is_stale` | Counts project scopes only; `group:` and `discovery` are reported, not counted. |

**GitLab manifest: version 4 → 5** (`MANIFEST_VERSION = 5`, `SUPPORTED_MANIFEST_VERSIONS = (2, 3, 4, 5)`).
It adds 1 key, `discovery`, absent when empty:

```json
"discovery": {
  "4101": {"path": "platform/runbooks", "in": true,  "blob": "9f2c…"},
  "4102": {"path": "platform/tools",    "in": false, "blob": "77ab…"}
}
```

- `blob` is `""` when the file was absent or the project is archived.
- Load rule: versions 2, 3 and 4 load with an empty `discovery`. Version 5 fails closed on a bad entry
  (key not all digits, `path` not a string, `in` not a boolean, `blob` not a string).
- Why bump the version: old code that read a v5 state would see indexed keys outside
  `ALLOWED_PROJECTS` and Tombstone them. Old code refuses version 5, so a rollback stops the GitLab
  sync with `ExportErrorsAlarm` and deletes nothing. Recovery is a roll forward.
- First run after the upgrade: v4 has no discovered projects, so the first run can only add.
- I1 holds: the record changes only when a path, a verdict or a blob id changes. An `out` entry is
  removed when a complete listing no longer shows its id; it holds no documents.
- Object keys stay `gitlab/<path>/<file>`. A rename (same id, new path) re-keys: the old keys are
  Tombstoned and the new path is walked in the same run.

### 2.9 Every other contract that changes

As in v2 section 2.11 (H4 closed), with these differences: no `gitlabAcceptDrop`; add
`gitlabExcludedProjects` to `parseDeploymentConfig`, `contextArguments`, the CDK context and the env;
add `assertGroupsWithinCap` to `scripts/deploy-production.ts`; add the vendor hash check to
`python-export-lambda.ts`; `ProjectHead` gains `id` and `archived`; `gitlab_client.py` docstring
"No discover all projects" becomes "only configured groups and projects".

### 2.10 Decisions and their alternatives

| Decision | Alternatives | Evidence | Why this one |
|---|---|---|---|
| Missing from the listing = stale | Withdraw after 2 runs (v2); withdraw after N runs | Research §2: 404 means no access as well as gone. D-101 path 1 already keeps unlistable scopes. | Only an option that never deletes on missing evidence meets D-74. |
| `gitlabExcludedProjects` as the human tool | `gitlabAcceptDrop` (v2); hand-delete S3 objects | Codex H8. Hand deletion leaves the record `in`, so the project stays stale and alarms every run. | It names the exact ids and clears the record. |
| Withdraw on `archived: true` from `GET /projects/:id` | Listing filter `archived=false` (v1, v2) | `head()` already calls `GET /projects/:id` (`gitlab_client.py` `head`): 0 extra calls. | A positive answer about that id, not an absence. |
| Cap at deploy time | Runtime stop (v2); resumable discovery | Codex H10. 500 HEADs take about 150 s (5.2). | A refused deploy names the fix. A runtime stop silently narrows the corpus. |
| Duplicate keys = unknown | Last value wins (PyYAML default) | Codex M8. | The verdict must not depend on the parser. |

---

## 3. ADR-0010 amendment text

Proposed text, to append to `docs/adr/0010-index-only-employee-readable-corpus.md`:

> ## Amendment - 2026-11-xx - GitLab discovery by group (D-110)
>
> The decision stands. For GitLab, the attestation can now name groups as well as projects.
>
> **The attestation.** For each group id in `gitlabGroups`, a group Owner records that every project
> in the group and its subgroups may be read by every employee. The record names the group id, its
> path on that date, the date and the owner, in `docs/system/data-flow-inventory.md`. The owner
> renews it every 12 months and whenever the group's membership, visibility or subgroups change.
> The renewal also confirms that the default branch of each project is protected.
>
> **What the system enforces.**
> - It reads only projects that a configured group lists in this run, plus `gitlabProjects`.
> - It skips projects shared into a group, archived projects, and forks whose origin it can see.
> - It adds a project only when the marker file on the default branch holds `rag.internal/rag-index: "true"`
>   and no conflicting value.
> - It removes a discovered project only on 1 of 3 signals: the marker file is readable and does not
>   opt in; `GET /projects/:id` says `archived: true`; or the id is in the reviewed setting
>   `gitlabExcludedProjects`.
> - It never removes a project because it is missing from a listing, returns 404, or cannot be read.
>   Such a project keeps its documents and raises `StaleProjectAlarm`.
> - It refuses a deploy whose groups list more projects than the admitted cap.
>
> **What stays policy (the group owner's duty).**
> - Only people who may approve corpus content hold the Maintainer role. Only Maintainers may merge
>   to the default branch.
> - On Premium or Ultimate, a `CODEOWNERS` rule for `catalog-info.yaml` names the group owner, and
>   the protected branch requires Code Owner approval `[VERIFY]` (https://docs.gitlab.com/user/project/codeowners/).
>   On Free, the Maintainer rule is the whole control.
> - A fork of a project that the exporter's token cannot see looks like an ordinary project. The
>   attestation covers it like any other project in the group.
> - A GitLab deletion is not detected. The owner who deletes an indexed project also adds its id to
>   `gitlabExcludedProjects`, or accepts the stale alarm until someone does.
>
> **Residual risk.** The system cannot prove who added the annotation. Anyone who can merge to the
> default branch of a project in the group can opt it in. This exposes nothing the attestation
> excludes, because the owner attests every project in the group. The annotation decides what is
> useful to index. The attestation decides what is safe to index.
>
> **Explicit projects** (`gitlabProjects`) keep the per-project attestation of the original text.

---

## 4. Failure modes and tests

### 4.1 New rows for `docs/system/failure-modes.md`, section D3 (D3.9 is taken)

| # | Failure | Blast radius | Detection | Probe | Gap |
|---|---|---|---|---|---|
| D3.10 | A group listing fails (401, 403, 404, 5xx, a bad `Link`). | New opt-ins and opt-outs of that group wait. Indexed projects of that group keep their documents but do not update. | Stale scope `group:<id>`, `StaleProjectAlarm`, `index.partial`. | Configure a group id that does not exist next to a real one. | none |
| D3.11 | An indexed project leaves the listing (deleted, moved out, access lost, visibility changed). | Its old content keeps answering. | Stale, reason `not in group listing`. | Remove the token from 1 subgroup. | Removal is a human step (`gitlabExcludedProjects`). |
| D3.12 | The marker read on an indexed project fails (404 or another error). | As D3.11 for that project. | Stale. | Delete `catalog-info.yaml` in a test project. | Same as D3.11. |
| D3.13 | A repo sets `"false"`, or a project is archived. | The project leaves the corpus on the next run. | 1 log line per withdrawal (id, path, signal). | Set `"false"`; archive a second project. | none |
| D3.14 | The group grows past the cap after deploy, or the discovery deadline is reached. | Every candidate is still read until the deadline. After it, new opt-ins wait. | Stale scope `discovery`. | Unit test only. | The next deploy refuses until the config changes. |
| D3.15 | A contributor adds the annotation. | The project enters at the next run. | 1 log line per opt-in. | As a Developer, push the annotation to the default branch; expect a refusal. | Policy (section 3). |
| D3.16 | A rollback to code before manifest v5. | The GitLab sync stops. Nothing is Tombstoned. | `ExportErrorsAlarm`, `NotifyFailure`. | Unit test: today's loader refuses v5. | Roll forward. |
| D3.17 | A vendored PyYAML file changes without its hash. | No deploy. | Synth error. | Unit test. | none |

### 4.2 Tests v3 needs (unit tests with fakes, plus synth and script tests)

Listing (`ingestion/tests/test_group_discovery.py`):

1. 2 pages linked by `Link rel="next"` give every project once.
2. A last page of exactly 100 items with a `Link` header and no `next` ends the listing.
3. A full page without `Link`, a repeated URL, and a foreign host each fail the listing.
4. A project under a parent and a subgroup, both configured, gets 1 marker read.
5. A visible fork, an archived project, an excluded id and an explicit path are not candidates.

Marker rule:

6. `"true"` → `in`. Unquoted `true`, `"True"`, `"yes"`, `"false"`, no key → `out`.
7. 2 documents, both `"true"` → `in`. `"true"` and `"false"` → `unknown`.
8. A duplicate key in any mapping → `unknown`. Bad YAML, bad UTF-8, a non-mapping → handled as in 2.3.
9. Over 64 KiB by `X-Gitlab-Size` → no `GET`, `unknown`. Same blob id → no `GET`.

Add, keep, withdraw (`ingestion/tests/test_group_withdrawal.py`):

10. One test per row of the table in 2.5.
11. An indexed project missing from 5 complete listings in a row is still stale and keeps every key.
12. An indexed project whose marker gives 404, 403, 429 and 5xx (after retries) is stale.
13. `archived: true` from `head()` Tombstones the project's keys and exact rows.
14. An id in `gitlabExcludedProjects` is Tombstoned and removed from the record; it is not added again while listed there.
15. An explicit project that is also discovered with verdict `out` stays indexed, under its explicit path, once.
16. An explicit path that redirects to a discovered id: indexed once (the head-id check).
17. A rename (same id, new path): old keys Tombstoned, new path walked, no stale.
18. Every project scope stale and every listing failed → `SourceUnavailable`.

Time budget:

19. With `remaining_ms` below 600 s, no new discovery request starts; candidates not reached keep their stored verdict; the stale scope `discovery` names the deadline.
20. Over the cap at run time: every candidate is read and `discovery` is stale with `over admitted cap`.

Shared interface and state:

21. The Confluence adapter and the engine fake accept `remaining_ms`; `run_sync` passes it.
22. The engine saves `adapter_record` in the first checkpoint and keeps the prior record on `None`.
23. v2, v3 and v4 manifests load with an empty `discovery`; v5 round-trips byte for byte; a bad entry fails closed.
24. A run with no discovery change writes no state (I1).

Infra and deploy (`tests/`):

25. A groups-only config parses, passes the deploy gate, emits the context arguments, and synthesizes the `gitlab` branch with `GITLAB_GROUPS` and `GITLAB_DISCOVERY_CAP` set.
26. `assertGroupsWithinCap` with a fake HTTP server: 500 passes; 501 refuses with the message; a 403 refuses; a missing `GITLAB_DISCOVERY_TOKEN` refuses; forks, archived and excluded ids are not counted. It runs in `validate`, `review` and `deploy`.
27. The vendor hash check: a changed byte in `ingestion/vendor/yaml/` fails synth.

---

## 5. Cost and capacity at 500 projects, 2 runs a day

### 5.1 Assumptions

- 0.3 s a GitLab call `[VERIFY]` with `REPORT Duration` after the first live run.
- 512 MB Lambda (`EXPORT_MEMORY_MB`), 0.0000166667 USD a GB-second in eu-west-1 `[VERIFY]`.
- 60 runs a month (03:00 and 12:00 UTC).
- N = 500 candidates, P = 5 listing pages, M = 5 marker files changed a run (1%), I = indexed projects.
- An indexed project that did not change costs 2 calls (D-77).

### 5.2 Calls, time and money a run

Calls a run = P + N + M (discovery) + 2I (sync).

| Case | Calls | Time a run | Lambda cost a month |
|---|---|---|---|
| Discovery only (500 candidates) | 510 | about 153 s | about 0.08 USD |
| 500 candidates, 50 indexed | 610 | about 183 s | about 0.09 USD |
| 500 candidates, all 500 indexed | 1,510 | about 453 s (7.6 min) | about 0.23 USD |
| First run after enabling (every marker read once) | 1,005 for discovery | about 302 s for discovery | 1 run; D-96 spreads the tree walks |
| Upper bound: every run uses the full 15 minutes | - | 900 s | about 0.45 USD |

Example: 453 s × 0.5 GB × 60 runs = 13,590 GB-seconds × 0.0000166667 = 0.23 USD.
Lambda request charges, S3 reads of the manifest and log lines are below 0.01 USD a month.
The monthly AWS budget is 50 USD (D-84), so discovery uses less than 1% of it.
Embedding a repo's Markdown costs the same as adding it to `gitlabProjects` today; v3 changes who
can add a repo, not the cost of one.

**Capacity proof (M6)**, worst case at the cap with I = 500 on Premium or Ultimate:

1. Nominal calls take 453 s.
2. Retry waits add at most 180 s a run (`RUN_BUDGET_SECONDS`). Total 633 s.
3. The engine starts no scope with less than 90 s left (`BUDGET_RESERVE_MS`). 900 − 90 = 810 s. 633 s fits.
4. No discovery request starts with less than 600 s left. A request in flight takes at most 4 × 30 s + 180 s = 300 s. So sync starts with at least 300 s left, above the 90 s reserve.
5. Slower than this (many 30 s timeouts): D-96 stops at a scope and the next run resumes. `BudgetStopAlarm` fires.

### 5.3 Rate limits

- Today: 2,000 calls a minute per user (research §4). v3 peaks near 200 a minute, limited by latency.
- Repository files: 500 a minute per IP and file path (research §2). The first run reads about 1,000 marker calls in about 5 minutes, about 200 a minute `[VERIFY]` whether the key includes the project.
- Proposed plan limits (not in effect yet): Free 100 a minute, Premium 1,250, Ultimate 2,000. At 100 a minute, 1,510 calls need about 15 minutes, which does not fit. So on Free: the cap is 250 and a pacer at 90 calls a minute is built before the first deploy. Check: 5 + 250 + 5 + 2 × 250 = 760 calls ÷ 90 = about 8.5 minutes, inside 810 s.

---

## 6. Build after handover: what needs a real GitLab group to prove

Unit tests with fakes prove the logic. These facts need a live GitLab group, a real token and a deployed exporter:

1. **The plan (Q1).** Premium/Ultimate or Free. It sets the token type, Code Owner approval, the cap (500 or 250) and the pacer.
2. **Token reach.** A group access token (Premium/Ultimate) or a service account (Free) with role Reporter and `read_api` can list the group and read files `[VERIFY]` (research §3).
3. **Listing fields.** The full listing returns `id`, `path_with_namespace`, `archived` and `forked_from_project`, and accepts `order_by=id&sort=asc` `[VERIFY]`.
4. **Pagination.** The last page of a group with exactly 100 or 200 projects carries a `Link` header without `next` `[VERIFY]` (research §1).
5. **Marker reads.** `HEAD …/files/catalog-info.yaml?ref=HEAD` returns `X-Gitlab-Blob-Id` and `X-Gitlab-Size`; a missing file gives 404 `[VERIFY]` (research §2).
6. **Archived.** `GET /projects/:id` on an archived project returns 200 and `archived: true` `[VERIFY]`.
7. **Deletion.** A deleted project and a project the token lost both return 404 on `GET /projects/:id`. Check whether delayed deletion shows `marked_for_deletion_on` `[VERIFY]`. This decides whether a later version can add a deletion signal.
8. **Lost access.** Remove the token from a subgroup with opted-in projects. Expect stale, no Tombstone, `StaleProjectAlarm`.
9. **Fork gap.** A fork of a project the token cannot see: does the listing omit `forked_from_project`? `[VERIFY]` (M4).
10. **Latency and rate.** `REPORT Duration` and calls a minute for a group near the cap. This replaces the 0.3 s assumption and the cost in 5.2.
11. **Repository-files limit key.** Whether the 500-a-minute limit counts the same file name across projects as 1 path `[VERIFY]`.
12. **Admission check in CI.** `deploy:validate` with `GITLAB_DISCOVERY_TOKEN` refuses a config over the cap and passes one under it.
13. **PyYAML on the Lambda.** The sdist layout (`lib/yaml`), the digest, and an import of the vendored package on the Python 3.14 runtime `[VERIFY]`.
14. **End to end.** Opt in a test repo → indexed. Set `"false"` → Tombstoned and the KB job ends `COMPLETE`. Archive a second → withdrawn. Delete the marker of a third → stale. Add its id to `gitlabExcludedProjects` → withdrawn.

---

## 7. Owner decisions left

| # | Decision | Recommendation |
|---|---|---|
| Q1 | Which GitLab.com plan? | Find out first. Rollout waits for it. |
| Q3 | Approve PyYAML as an exception to ADR-0014 (stdlib-only exporter)? | Yes, with the controls in 2.7. |
| Q10 | Is a stale alarm for a group that grew past the cap the right signal, given it sets `index.partial` on answers? | Yes. It is loud, and it asks for a config decision. |

## Decision record (if accepted)

D-110 in `docs/decision-log.md` (D-106 to D-109 are taken). ADR-0010 amendment (section 3). ADR-0014
note for PyYAML. Ticket 57. Deploy guide: token, `GITLAB_DISCOVERY_TOKEN`, preflight. Data-flow
inventory: the group attestation record. Failure modes D3.10 to D3.17. Runbook: opt-out, the human
withdrawal procedure, yearly token rotation, PyYAML review.
