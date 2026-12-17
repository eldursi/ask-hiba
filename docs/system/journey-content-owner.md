# Publish, change or remove a page

The system reads the GitLab Markdown files and Confluence pages configured for import. The Content owner writes the source page.
The Owner receives sync alerts. The system does not notify the Content owner when a page is indexed.

## How a change reaches answers

A page reaches answers in 2 stages. First, the Owner chooses which project or space we import, and the Deployer configures and deploys it. Then the Content owner saves pages as usual, and a scheduled sync copies the changed content that its source snapshot holds. The change reaches answers when the Knowledge Base indexing job succeeds.


<div role="region" aria-label="IndexSource indexes content and records the last complete sync. Scroll horizontally to read the diagram." tabindex="0" style="overflow-x: auto;">
  <a href="../assets/slides/sync-path-2.png"><img src="../assets/slides/sync-path-2.png" alt="IndexSource indexes content and records the last complete sync" style="width: 1200px; max-width: none;"></a>
</div>

Scroll horizontally or open the image to read the diagram.

[View the steps](../assets/slides/sync-path-2.gif)

```mermaid
flowchart LR
  A["Content owner saves a page"] --> B["Scheduled sync copies changed content"]
  B --> C["Knowledge Base indexes the content"]
  C --> D["Employees can ask about the page"]
```

1. The Owner chooses the project or space. Every employee must already be able to read it.
2. The Deployer adds the project or space to the source list and deploys the change.
3. The Content owner saves a Markdown file in GitLab or a page in Confluence.
4. The next scheduled sync reads changed content. There is no webhook. GitLab and Confluence sync as 2 separate runs, so 1 source never waits for the other.
5. When a source has imported, it sends 1 index request. A Knowledge Base ingestion job then indexes the content.

Bedrock runs 1 ingestion job at a time for each Knowledge Base, so the 2 sources, which share 1 Knowledge Base, index one after the other. The limit is fixed. A successful job makes the change available to answers.

Because the sync has no webhook, the wait between a save and an answer depends on the schedule. The sync starts at 03:00 and 12:00 UTC, so the longest gap between 2 starts is 15 hours. We assume a healthy run takes up to 4 hours. Together these give a 19-hour healthy-run estimate. This is not a deadline: a skipped run, a failure, a first import or a longer indexing job can extend the wait. The first import of about 960 projects takes longer still. We have not measured its duration, and indexing adds more time.

The [ingestion path](architecture.md#the-ingestion-path-end-to-end) shows the schedule.

## Changed, deleted and deprecated pages

- Changed: the sync writes a new copy when the content changes. Answers use the new content after indexing.
- Deleted or renamed: the importer marks the old page removed. Its vectors remain until a Knowledge Base job completes.
- Deprecated: an author marks a page deprecated in its front matter (GitLab) or with a label (Confluence). The default retrieval setting excludes a deprecated page after its updated metadata is indexed.
- Identifiers: GitLab authors can add identifiers to the front matter. The metadata file keeps them for evaluation drafting. Answers do not use them, because hybrid search already finds an identifier in the page text.

## When a sync cannot update a page

A sync can fail for one page, for one project or space, or for the whole indexing job. The cases differ in what stays in the index and in how the Owner is told.

- A page cannot be read temporarily: the old copy stays. The import is incomplete and the last complete sync does not advance.
- A page is held back: the page has invalid UTF-8, metadata over the cap, or a read that failed in 3 runs.
  - The old copy stays, but its metadata is marked deprecated, so answers leave it out.
  - The importer reads the page again on every import when it was held back after 3 unread runs, and it retries a page held back for invalid text or metadata only after its source version changes.
  - The index reports a partial update, and the Owner receives an alarm.
- A project or space cannot be listed: its old content remains, and answers can still use it. The index reports a partial update and the Owner receives an alarm. If every project or space is unreadable, the import fails and the Owner receives an email.
- The indexing job fails: the last complete sync does not advance. The Owner receives a failure alert.
- Another run owns the source: that source is skipped and waits for a later sync. The other source is not affected.

Staleness has 2 signals. After about 22 hours without a new complete sync, a freshness alarm alerts the Owner. After 48 hours, the default setting warns readers that the docs can be out of date. An old or partial index does not stop answers. [Chat messages and when they show](chat-messages.md#warnings-and-the-age-line) gives the exact rule for each warning, including the first sync after a deploy. See [failure modes](failure-modes.md) and the [Runbook](../RUNBOOK.md#index-age-and-sync-results).

## Content that must disappear now

Deleting a source page alone does not remove its indexed vectors at once, so urgent removal needs the Owner and a deliberate procedure. Tell the Owner immediately. [Owner checklist](../owner-checklist.md) row 5.1 records who that is and how to reach them.

1. Delete the page at the source. For a project or space, the Deployer removes it from the source list and deploys only when another project or space of the same source remains. If it is the final one, report the unsupported removal to the Developer before changing configuration.
2. If the removal cannot wait, the Owner deletes the S3 objects and their metadata files.
3. The Owner starts a sync by hand for that source.
4. The Owner confirms that the Knowledge Base ingestion job ended `COMPLETE` and checks the stored objects.
5. The Owner asks a question about the withdrawn text in a new conversation and confirms that the answer does not use it. Existing conversations can keep cited passages until they expire.

The [urgent removal procedure](../RUNBOOK.md#withdrawn-content) gives the commands. If every answer must stop during the incident, the Owner sets the Spend stop and clears it before the verification question. It does not retract delivered answers or cancel a request already in progress.

## Where it lives

| What | Exact name |
|--|--|
| GitLab deprecation marker | front matter `deprecated: true` or `status: deprecated` |
| Confluence deprecation marker | the `deprecated` label |
| Identifier example | front matter `identifiers: service-repo:payments-api` |
| Why answers ignore identifiers | ADR-0024 |

## Related pages

- [Ask a question](journey-employee.md): what an employee sees when a change reaches the index.
- [Sources and tokens](../sources-and-tokens.md): source setup.
- [System architecture](architecture.md#the-ingestion-path-end-to-end): the sync path and code entry points.
- [Runbook: withdrawn content](../RUNBOOK.md#withdrawn-content): the complete removal procedure.

All pages: [docs home](../index.md).
