# Publish, change or remove a page

In order to keep answers in line with the pages you write, HIBA reads the GitLab Markdown files and Confluence pages configured for import. A page you publish, change or remove reaches answers through a scheduled [Sync](../glossary.md#how-a-sync-works).

As a [Content owner](../glossary.md#the-product-and-the-people) you write and maintain source pages. The [Owner](../glossary.md#the-product-and-the-people) chooses and configures which employee-readable projects and spaces to import (following [Sources and tokens](../sources-and-tokens.md)) and receives sync alerts. HIBA does not notify you when a page finishes indexing.

## How a change reaches answers

Once the Owner approves and adds an employee-readable project or space, you edit pages as usual:

1. Save a Markdown file in GitLab or a page in Confluence.
2. The next scheduled sync copies only changed pages. No webhook starts a sync on save. GitLab and Confluence import independently, so a failure in one source does not stop the other.
3. After a source finishes importing, HIBA runs an [Ingestion job](../glossary.md#how-a-sync-works) to update the search index. The 2 sources index one after the other; once the job succeeds, answers use your change.

??? example "Watch a change go from a saved page to the answers"

    Scroll horizontally or open the image to read the diagram.

    <div role="region" aria-label="IndexSource indexes content and records the last complete sync. Scroll horizontally to read the diagram." tabindex="0" style="overflow-x: auto;">
      <a href="../assets/slides/sync-path-2.png"><img src="../assets/slides/sync-path-2.png" alt="IndexSource indexes content and records the last complete sync" style="width: 1200px; max-width: none;"></a>
    </div>

    [View the steps](../assets/slides/sync-path-2.gif)

    ```mermaid
    flowchart LR
      A["Content owner saves a page"] --> B["Scheduled sync copies changed content"]
      B --> C["Knowledge Base indexes the content"]
      C --> D["Employees can ask about the page"]
    ```

Because there is no webhook, the wait depends on the clock. Syncs start twice a day, at 03:00 and 12:00 UTC. A page saved just after a sync waits up to 15 hours for the next one, plus up to 4 hours for a healthy run (about 19 hours as an estimate, not a deadline). A skipped run, a failure, a first import or a longer Ingestion job makes the wait longer.

The first import of all company projects takes longer still, and its duration has not been measured yet. To see how the sync works under the hood, read [Importing and indexing](importing-and-indexing.md#how-the-sync-keeps-the-index-up-to-date).

## Changed, deleted and deprecated pages

In order to keep answers accurate as documentation evolves, each edit takes effect after the next completed Ingestion job:

- When a page changes, HIBA replaces its stored copy and answers use the new text after indexing. In GitLab, a Markdown page can set `title`, `identifiers` and deprecation markers in front matter to feed its metadata; the page edit date comes from the file's last commit date, not front matter. In Confluence, page attachments are not imported, and images contribute only their alt text.
- When you delete or rename a page, HIBA removes the old copy. Passages from the deleted page stay searchable until the next Ingestion job completes.
- When you mark a page deprecated (in its YAML front matter in GitLab or with the deprecation label in Confluence, using the markers in the table at the end), answers exclude it by default once indexed.

## When a sync cannot update a page

In order to keep answers available during source problems, HIBA keeps the previous indexed copy of anything it cannot update and advances the [Last complete sync](../glossary.md#index-age-and-warnings) only when both import and indexing finish with no failed documents:

- If a single page fails to read, the old copy stays and the last complete sync does not advance.
- If a page is held back (for example invalid UTF-8, malformed or oversized metadata, or 3 consecutive read failures), answers exclude it, the chat warns that some docs could not be refreshed, and the Owner receives an alarm. To see exact rules and recovery, read [Failures and held-back documents](sync-reference.md#failures-and-held-back-documents).
- If a project or space cannot be listed, its old content stays searchable, the chat shows the partial-index warning, and the Owner receives an alarm (or a failure email if every project or space fails).
- If the Ingestion job fails, the last complete sync does not advance and the Owner receives a failure alert.
- If another sync of the same source is still running, the new run does not start and the source waits for the next scheduled sync.
- The other source is unaffected in each case.

When a source goes too long without a complete sync, an alarm alerts the Owner first. Later, once the index is older than the configured warning age (whose default is set in the [configuration reference](../deploy/configuration-reference.md)), the chat warns employees that recent edits could be missing. An old or partial index does not stop answers.

To see the exact wording of every chat warning, read [Chat messages and when they show](chat-messages.md#warnings-and-the-age-line). To see how sync failures behave and how alarms are handled, read [Failure modes](failure-modes.md) and the [Alarms runbook](../RUNBOOK.md#a-source-has-no-recent-complete-sync).

## Remove a page from the answers at once

In order to remove a sensitive or wrong page before the next scheduled sync, follow these steps (deleting the source page alone does not remove indexed passages immediately):

1. Delete the page in GitLab or Confluence.
2. Tell the Owner immediately. Who takes this call permanently, and which AWS role does the urgent removal, are pending Owner decisions (rows 5.1 and 5.6 of [Owner decisions and actions](status-and-risks.md#operations)).
3. An authorised person with AWS write rights (not the read-only Owner AWS role) removes the stored copy and runs a manual sync following [Withdrawn content](../operations.md#withdrawn-content).
4. Confirm the removal by asking a question about the removed text in a **New conversation** in Backstage: expect a Refusal or an answer without the removed text. Existing conversations can retain cited passages until they expire.

| What | Exact name |
|---|---|
| GitLab deprecation marker | front matter `deprecated: true`, `deprecated: yes`, `deprecated: 1`, or `status: deprecated` |
| GitLab optional front-matter fields | `title`, `identifiers` (the page edit date comes from the file's last commit date) |
| Confluence deprecation marker | the `deprecated` label |
| Age after which the chat warns | context `indexWarnAfterHours`, default in the [configuration reference](../deploy/configuration-reference.md) |
