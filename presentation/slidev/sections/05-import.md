---
layout: default
---

<div class="sec i">5 · Import</div>

# Phase 1: importing documents into S3

<div class="w-map"><CoreMap focus="import" :step="0" /></div>

<style>.w-map { width: 800px; margin: 0 auto; }</style>

<!--
That's phase 1, import.

It's the left of the map, inside the green dashed box.

And its job is quite narrow.

It copies the configured pages from GitLab and Confluence into an S3 bucket that we control.

But before I could build it, I had to decide 2 things.

What do we import?

And how do we notice when something changes?

Let's take those one at a time.

**Not spoken:**
- No trace on this slide; the map lights the import area only.
- AWS also says "ingestion" for the Bedrock job. In this talk that belongs to indexing; import is our own code.

**Reference (not spoken):**
- Sources: components/anim/CoreMap.vue (TRACE.import); infra/constructs/import-source-construct.ts (SelectSource, AcquireImport, ImportProjectsOrSpaces, CleanupRemovedContent, SendIndexRequest); infra/constructs/import-batch-steps.ts (ImportBatch); infra/constructs/sync-timing.ts (SYNC_SCHEDULE_HOURS_UTC = [3, 12]); ingestion/core/scope-run.ts (runScope).
-->

---
layout: default
---

<div class="sec i">5 · Import</div>

# Configuring the spaces and projects to import

<div style="width: 830px; margin: 14px auto 0"><TrustBoundary /></div>

<!--
So first, what do we import?

*(the diagram plays on its own, about 7 seconds; talk over it)*

Not every project or space is meant for everyone, right?

So the deployment configuration names the projects and spaces to import.

And they're meant to be ones that every employee can already read.

That's the wall you see go up in the middle.

Only the configured ones pass through it, into ImportSource and on to the corpus bucket.

The importer reads only that list, and that's enforced in the code.

And keep an eye on the PAY space, because the edited page we'll follow in a moment comes from there.

Everything else stays outside and is never imported.

But here's the part I'm least comfortable with.

The choice is per space, not per page.

So if a sensitive page is open inside a configured space, it gets imported.

And anyone with access to Backstage can get answers from it.

I'd really like your view on that at the end.

So that's what we import.

The second question is how we notice that something's changed.

**Not spoken:**
- Corpus rule (2026-12-03): the corpus is what is configured for import; no separate approval step; everyone with Backstage access can read what is indexed.
- The intention is that the service accounts have an ordinary employee's read rights. That is a configuration intention, not a verified control.
- Likely question, "Who can add a space?": whoever can change `deployment/production.json` and pass the reviewed CI diff. Production has never been deployed.
- Names on the diagram are illustrative.
- The animation plays on its own when the slide opens (about 7 seconds, no clicks); print and export show the final state.

**Reference (not spoken):**
- Register: SEC-04 (High, open): check the open-to-all pages in each configured project or space before the first company sync.
- Withdrawing a sensitive page depends on vector removal after deletion, which is designed, not demonstrated (DATA-02).
- Sources: ADR-0010; ingestion/aws/allowlist.ts (loadAllowlist); allowed-projects.json and allowed-spaces.json (bundled, infra/AGENTS.md); infra/deployment-config.ts; D-269; DEPLOYER.md section 2.
-->

---
layout: default
clicks: 3
---

<div class="sec i">5 · Import</div>

# How we import documents from Confluence and GitLab

<div style="width: 820px; margin: 12px auto 0"><SyncChoice :step="$clicks" /></div>

<!--
There were 2 options I considered here.

[click] The first option was webhooks.

The idea there is that GitLab or Confluence calls us every time something changes.

[click] But the problem with webhooks is what they need.

They need a public endpoint.

Confluence needs an app installed, and our token is read-only.

And Confluence has no feed that tells you a page has gone.

So we'd still need a full listing anyway.

[click] So, for simplicity, I went with a scheduled sync.

It runs twice a day, at 03:00 and 12:00 UTC.

Each run lists everything and compares it with the last run.

Changed pages get written, and pages that have gone missing get a removal marker.

The trade-off is freshness, because a change can wait up to 15 hours.

For internal docs, I think that's fine.

And if it isn't, the schedule is easy to change.

So let's follow one of those scheduled runs and see what it actually does.

**Not spoken:**
- Timing: `infra/constructs/sync-timing.ts`. Gaps between runs: 9 and 15 hours. A start is not a completed run.
- Change detection: GitLab compares commit SHAs; Confluence compares page versions. Unchanged content is never rewritten.
- Optional, if time: "There's also no managed connector that covers both. AWS has no GitLab connector, and new Confluence connectors aren't supported on a Knowledge Base like ours. So we own the import code." (`docs/system/alternatives-and-cost.md`.)

**Reference (not spoken):**
- Evidence type: constraint (connector coverage) and project decision (schedule).
- Likely question: "Why not on every change?" Public endpoint, Confluence app, no deletion events, little gain at 2 runs a day.
- Synth check (2026-12-03): 2 `AWS::Scheduler::Schedule` resources, `cron(0 3,12 * * ? *)` in UTC, inputs `{"source":"gitlab"}` and `{"source":"confluence"}`.
- Sources: D-211; infra/constructs/sync-timing.ts (SYNC_SCHEDULE_HOURS_UTC = [3, 12]); D-149 and docs/system/alternatives-and-cost.md (Confluence connector closed to new customer-managed Knowledge Bases since 2026-09-30); ingestion/core/gitlab-scope-adapter.ts (GitLabScopeAdapter); ingestion/core/confluence-scope-adapter.ts (ConfluenceScopeAdapter).
-->

---
layout: default
clicks: 3
---

<div class="sec i">5 · Import</div>

# How an edited page reaches the corpus bucket

<div style="width: 900px; margin: 18px auto 0"><ImportWalk :step="$clicks" /></div>

<!--
Let's say someone edits a payments page in the PAY space in Confluence.

At 03:00 or 12:00, the schedule starts one ImportSource run for that source.

The pink dashed box is that run.

[click] First, it takes the source's lock in DynamoDB.

If another run still holds it, this run just skips.

[click] Then each space gets its own child run.

The importer Lambda takes its token from Secrets Manager.

And it copies only the changed pages, each with its metadata file, into the corpus bucket.

So that's our payments page, now in S3.

[click] Finally, it removes the content of any space that has left the configuration.

And it puts one small indexing request on SQS, with no documents in it.

The lock stays held, because indexing takes it over next.

So that's a normal run.

**Not spoken:**
- States checked against `cdk synth` (2026-12-03): `infra/constructs/import-source-construct.ts`, `import-batch-steps.ts`. To keep the slide short, the diagram leaves out SelectSource, ImportSafe? (sends a child that returned unsafe to the failure path before cleanup), ImportResult? (checks the result is valid, then sends an index request unless a removed scope is still in the corpus or every project or space was unreadable), RequestSent, and the child's ImportComplete? and WaitForRetryAfter.
- A skipped run (lock held) is not a failure and sends no email.
- The metadata file holds the page URL, the title, when the page changed and whether it is deprecated. A page that has gone from Confluence gets a removal marker instead: our copy and its metadata file are deleted.
- If Confluence asks the importer to slow down, the child run waits as long as it is asked to (WaitForRetryAfter).
- Map concurrency: default 1, cap 40 per source. The importer saves its progress in the scope's state file after each batch of up to 25 documents, so a large space never needs 1 long Lambda call. The state file is 1 JSON file per project or space in the corpus bucket.
- Confluence pages are stored as rendered HTML (our own Markdown converter lost macros). GitLab: `.md` files only.
- The index request has 5 keys (`contracts/sync-protocol.contract.json`).
- If 1 space can't be listed, the import still counts as complete, with `partial` set. If a document can't be read, the import is incomplete: the request still goes out, but the last complete sync doesn't move. After 3 runs in a row the document is held back, and the import counts as complete again.

**Reference (not spoken):**
- Checked against `cdk synth` (both sources configured, 2026-12-03). ImportSource has 15 states: SelectSource, AcquireImport, Acquired?, Skipped, ImportProjectsOrSpaces, ImportSafe?, CleanupRemovedContent, ImportResult?, SendIndexRequest, RequestSent, MarkDraining, DrainBeforeRelease, Release, NotifyFailure, ImportFailed. The Map child (Distributed, STANDARD) has 5: ImportBatch, ImportComplete?, WaitForRetryAfter, ReturnImportResult, ReturnUnsafeWrites. The diagram leaves out SelectSource (a Pass state that picks the source settings), ImportResult? (Choice), RequestSent (Succeed), ImportComplete? (the loop test in the child) and WaitForRetryAfter (Wait).
- AcquireImport is a Lambda invoke (the acceptance Lambda does the conditional put on the lock record), not a direct DynamoDB call. The failure states are on the next slide.
- Owner 2026-12-03: 6 clicks were too many and the slide said too much; now 3 clicks, 1 spoken line per click.
- Space names on the diagram are illustrative.
- Rendered HTML replaced our own Markdown converter (D-126, replacing D-62). It rests on an observed failure, not a measured format comparison.
- Sources: infra/constructs/import-source-construct.ts; infra/constructs/import-batch-steps.ts; infra/constructs/sync-timing.ts (importTimeout 12 h, importerLambdaTimeout 15 min, MAX_IMPORT_CONCURRENCY = 40, default concurrency 1, requestsPerMinute 200 and 300); ingestion/aws/source-lock.ts (acquireImport); contracts/sync-protocol.contract.json (indexRequest, 5 keys); ingestion/core/scope-run.ts (runScope); ingestion/handlers/cleanup-removed-content.ts (handle); ingestion/core/cleanup-by-prefix.ts (cleanupByPrefix); contracts/document-metadata.contract.json; D-126; D-257; D-260; D-265; ADR-0022.
-->

---
layout: default
---

<div class="sec i">5 · Import</div>

# When an import fails

<div style="width: 900px; margin: 28px auto 0"><ImportEndings /></div>

<!--
But what happens if an import fails?

*(the diagram plays on its own, about 15 seconds, then holds; talk through the final picture)*

There are 2 ways it can end.

And what decides it is whether an importer call could still be running.

If a space or the cleanup failed, an importer call could still be running.

So the run first marks the lock in DynamoDB. From then on the importer saves no more progress, and the wait gives a batch that is still running time to finish.

Then it waits 16 minutes.

That's longer than any importer call can run, because the importer Lambda stops at 15 minutes.

After that, it deletes the lock, sends one email through the OpsAlerts topic, and ends as ImportFailed.

Now, if no importer call was running, for example when taking the lock, listing the spaces or sending the indexing request failed, there's nothing to wait for.

So it deletes the lock straight away and sends the same failure email.

Either way, nothing is left writing, the lock is gone, and someone gets an email.

And notice that all of this happens per source.

**Not spoken:**
- First candidate to skip if running late: say only "If an import fails, it makes sure nothing is still writing, deletes the lock and sends an email."
- The animation plays on its own when the slide opens (about 15 seconds, no clicks); print and export show the final state.
- 16 minutes is `drainWait` (960 s) against the 15-minute importer Lambda timeout (`sync-timing.ts`). Redrive is denied (`SyncNoRedrive`) because it would reset the timeout.
- "Mark the lock": MarkDraining sets `draining` on the lock record; the importer checks the lock before each state write and stops when it sees `draining` (`assertOwner` in `ingestion/core/source-lock-port.ts`, called from `write` in `ingestion/core/scope-run.ts`). A batch that is already writing its documents can finish those writes before the next check.
- The email goes to the address subscribed to the OpsAlerts SNS topic (context `opsAlertEmail`; display name `rag-ops-alerts`), subject "RAG sync: import failed".

**Reference (not spoken):**
- Checked against `cdk synth` (2026-12-03): Map catch, CleanupRemovedContent catch and the ImportSafe? branch for an unsafe child and the ImportResult? branch for a deferred cleanup (error name CleanupDeferred: a removed scope is still in the corpus) go to MarkDraining (dynamodb:updateItem) → DrainBeforeRelease (Wait 960 s) → Release (dynamodb:deleteItem) → NotifyFailure (sns:publish, subject "RAG sync: import failed") → ImportFailed. AcquireImport catch, SendIndexRequest catch (after 3 retries) and the ImportResult? default go to Release. MarkDraining and Release catches go to NotifyFailure.
- Sources: infra/constructs/import-source-construct.ts; infra/constructs/sync-timing.ts (drainWait 960 s); infra/ingestion-stack.ts (denyRedrive); D-265; D-74.
-->

---
layout: default
clicks: 4
---

<div class="sec i">5 · Import</div>

# Each source syncs independently

<div style="width: 900px; margin: 10px auto 0"><OwnershipHandoff :step="$clicks" /></div>

<!--
Each source has its own schedule.

Its own runs.

And its own lock.

The only things they share are the queue, the lock table and the Knowledge Base, and each source has its own row in that table.

Let me show you why that matters.

[click] At 03:00, both imports start, and each one takes its own lock.

[click] Now let's say Confluence fails.

It releases its lock and sends an email.

But GitLab isn't affected, so it carries on and hands its lock straight to indexing.

[click] Indexing then touches only the GitLab data source.

There's 1 Knowledge Base, with 2 data sources, 1 for GitLab and 1 for Confluence.

A data source is one source's part of the Knowledge Base.

[click] When it's done, GitLab records its last complete sync and releases the lock, and Confluence tries again at 12:00.

So why is the lock there at all?

It's there so that 2 overlapping runs can't let an older copy overwrite newer pages.

As for where this stands, it runs in our dev account against a stand-in for both sources.

The schedules are switched off.

And no sync from the real sources has run yet.

So that's import.

The pages are in the bucket, but nothing can search them yet.

**Not spoken:**
- Status, confirmed 2026-12-03: `.scratch/resumable-per-scope-export/live-acceptance.md` (deleted; in git history before commit HEAD) said dev runs commit `ca8b0d8` (deployed 2026-12-02) on the source mock, schedules disabled. The dev account agrees: both stacks `UPDATE_COMPLETE` (2026-12-02 and 2026-12-03), the ImportSource and IndexSource state machines exist, the source mock Lambda exists, and both ImportSource schedules are `DISABLED`. The decision-log heading for this work in `docs/decision-log.md` still says "not deployed"; that entry is out of date, not the sentence.
- The Confluence failure on the slide is illustrative.
- Lock recovery: if a run dies holding a lock, the next schedule takes it over only once the holder has ended and nothing can still write (`acquireImport` and `takeOver` in `ingestion/aws/source-lock.ts`).

**Reference (not spoken):**
- Synth (both sources configured, 2026-12-03): 2 `AWS::Scheduler::Schedule` (1 per source), 1 ImportSource and 1 IndexSource state machine (1 execution per source), 1 queue `IndexSourceRequests` with a Lambda consumer, 1 DynamoDB table, 2 `AWS::Bedrock::DataSource` on 1 Knowledge Base. IndexSource states: AcceptIndexRequest, StartIngestionJob, RecordIndexJob, WaitJob, GetJob, Finished?, FinaliseResult, Notify, Failed, Done.
- Takeover rules: the holder run has ended; for an indexing holder, no ingestion job is still active; for an import holder, its drain end (`drainUntil`) has passed if it was already draining, otherwise its expiry plus 960 s; the conditional put succeeds.
- Sources: ingestion/aws/source-lock.ts (acquireImport, takeOver, commit, release); infra/constructs/index-source-construct.ts (queue, DLQ, consumer batch size 1, AcceptIndexRequest); infra/constructs/sync-timing.ts (IMPORT_LOCK, INDEX_LOCK, drainWait, queueHandoff, maxReceiveCount 5); ingestion/handlers/finalise-index.ts (finalise, handleFinalise); ADR-0022; D-265.
-->
