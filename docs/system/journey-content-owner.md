# Publish, change or remove a page

HIBA reads the GitLab Markdown files and Confluence pages configured for import. A page you publish, change or remove reaches answers through a scheduled [Sync](../glossary.md#sync). As a [Content owner](../glossary.md#content-owner) you write and maintain source pages. The [Owner](../glossary.md#owner) chooses and configures which employee-readable projects and spaces to import (following [Configure sources and tokens](../sources-and-tokens.md)) and receives sync alerts. HIBA does not notify you when a page finishes indexing.

## How a change reaches answers

Once the Owner approves and adds an employee-readable project or space, you edit pages as usual:

1. Save a Markdown file in GitLab or a page in Confluence.
2. The next scheduled sync copies only changed pages. No webhook starts a sync on save. GitLab and Confluence import independently, so a failure in one source does not stop the other.
3. After a source finishes importing, HIBA runs an [Ingestion job](../glossary.md#ingestion-job) to update the search index. Both sources share 1 Knowledge Base, and Bedrock refuses a second job while 1 runs, so the index step retries for up to about 3 hours; once the job succeeds, answers use your change. [Importing and indexing](importing-and-indexing.md) tells the same story in full, with each Lambda and state machine.

??? example "Watch a change go from a saved page to the answers"

    Scroll horizontally or open the image to read the diagram.

    <div role="region" aria-label="IndexSource indexes content and records the last complete sync. Scroll horizontally to read the diagram." tabindex="0" style="overflow-x: auto;">
      <a href="../assets/slides/sync-path-2.png"><img src="../assets/slides/sync-path-2.png" alt="IndexSource indexes content and records the last complete sync" style="width: 1200px; max-width: none;"></a>
    </div>

    [View the steps](../assets/slides/sync-path-2.gif)

    The [repo explorer](repo-explorer.html#sync) shows a sync step by step.

    ```mermaid
    flowchart LR
      A["Content owner saves a page"] --> B["Scheduled sync copies changed content"]
      B --> C["Knowledge Base indexes the content"]
      C --> D["Employees can ask about the page"]
      B -.->|"run skipped or failed"| N["The next scheduled sync"]
      N --> B
    ```

Syncs start twice a day, at 03:00 and 12:00 UTC. A page saved just after a sync waits up to 15 hours for the next one, plus up to 4 hours for a healthy run (about 19 hours as an estimate, not a deadline). A skipped run, a failure, a first import or a longer Ingestion job makes the wait longer.

## Changed, deleted and deprecated pages

Each edit takes effect after the next completed Ingestion job:

- When a page changes, HIBA replaces its stored copy and answers use the new text after indexing. In GitLab, a Markdown page can set `title`, `identifiers` and deprecation markers in front matter to feed its metadata; the page edit date comes from the file's last commit date, not front matter. In Confluence, page attachments are not imported, and images are not read.
- When you delete or rename a page, HIBA removes the old copy. Passages from the deleted page stay searchable until the next Ingestion job completes.
- When you mark a page deprecated (in its YAML front matter in GitLab or with the deprecation label in Confluence, using the markers in [Configure sources and tokens](../sources-and-tokens.md)), answers exclude it by default once indexed.

## When a sync cannot update a page

When a source has a problem, HIBA keeps the previous indexed copy of anything it cannot update and advances the [Last complete sync](../glossary.md#last-complete-sync) only when both import and indexing finish with no failed documents:

- If a single page fails to read, the old copy stays and the last complete sync does not advance.
- If a page is held back (for example invalid UTF-8, malformed or oversized metadata, or 3 consecutive read failures), answers exclude it, the chat warns that some docs could not be refreshed, and the Owner receives an alarm. [Failures and held-back documents](sync-lock-state-and-limits.md#failures-and-held-back-documents) gives the exact rules and recovery.
- The other source is unaffected in each case.

[Chat messages and when they show](chat-messages.md#warnings-and-the-age-line) gives the wording of every chat warning. [Failure modes](failure-modes.md) and the [Alarms runbook](../RUNBOOK.md#a-source-has-no-recent-complete-sync) cover sync failures and alarms.

## Remove a page from the answers at once

Deleting the source page alone does not remove its indexed passages before the next scheduled sync. Delete the page in GitLab or Confluence and tell the Owner immediately. [Withdrawn content](../operations.md#withdrawn-content) gives the removal procedure and the check that the text is gone.
