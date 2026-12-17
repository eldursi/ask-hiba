# Publish, change or remove a page

In order to keep the answers in line with the pages you write, HIBA reads the GitLab Markdown files and Confluence pages configured for import. A page you publish, change or remove reaches the answers through a sync, which is a scheduled import of changed pages followed by indexing.

As a Content owner you write the source page. The Owner, who receives the sync alerts, chooses what we import. The system does not notify you when a page is indexed.

## How a change reaches answers

Before a page can reach the answers, the Owner chooses which project or space we import, and the Deployer configures and deploys it. From then on you save pages as usual, and a scheduled sync reads the source and copies the changed content that its source snapshot holds. The change reaches answers when the indexing job of the Bedrock Knowledge Base, which builds the vector index that questions search, succeeds. A change follows these steps:

1. The Owner chooses the project or space. Every employee must already be able to read it.
2. The Deployer adds the project or space to the source list and deploys the change.
3. You save a Markdown file in GitLab or a page in Confluence.
4. The next scheduled sync reads the changed content, because there is no webhook that starts a sync when a page is saved. GitLab and Confluence sync as 2 separate runs, so one source never waits for the other.
5. When every project or space of a source is imported, the ImportSource step function sends an index request to a queue, and a Knowledge Base indexing job then indexes the content.

The 2 sources share one Knowledge Base, and Bedrock runs one indexing job at a time for each Knowledge Base, a fixed limit, so the 2 sources index one after the other. A successful job makes the change available to answers.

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

Because the sync has no webhook, the wait between a save and an answer depends on the clock. The schedule starts a sync twice a day, at 03:00 and 12:00 UTC, and the code fixes these times. A page saved just after a sync waits up to 15 hours for the next one. We assume a healthy run then takes up to 4 hours, which gives about 19 hours in a healthy system. This is an estimate, not a deadline. A skipped run, a failure, a first import or a longer indexing job makes the wait longer.

The first import of all company projects takes longer still. We have not measured its duration, and indexing adds more time.

To see the schedule, read the [ingestion path](sync-design.md#the-ingestion-path-end-to-end) in the sync design.

## Changed, deleted and deprecated pages

In order to keep the answers in line with the pages, the sync handles each change to a page like this:

- When the content of a page changes, the sync writes a new copy, and answers use the new content after indexing.
- When you delete or rename a page, the importer, the part of the sync that reads the source and writes the pages to S3, deletes the old copy and its metadata file, the small file beside the page that holds its labels such as deprecated, from the Corpus bucket, the S3 bucket that holds the imported pages. The vectors of the deleted page remain until a Knowledge Base job completes.
- When you mark a page deprecated, in its front matter in GitLab or with a label in Confluence, a question's search leaves out deprecated pages by default, once the indexing job has read the updated metadata file. Front matter is the settings block at the top of a Markdown file.
- When you add identifiers to the front matter of a GitLab page, we keep them to help write evaluation questions. Answers do not use them, because hybrid search, which matches words as well as meaning, already finds an identifier in the page text.

## When a sync cannot update a page

A sync can fail for one page, for one project or space, or for the whole indexing job, and the cases differ in what stays in the index and in how the Owner is told.

- If a page cannot be read for a while, the old copy stays. The import is incomplete, and the last complete sync does not advance. The last complete sync is the time we record in the DynamoDB system state table when an import and its indexing job both finish without failed documents.
- The importer holds a page back when it has invalid UTF-8, front matter that makes a malformed metadata file, metadata larger than the size limit for a metadata file, or a read that failed in 3 runs. The old copy stays, but its metadata is marked deprecated, so answers leave it out. The answer carries a flag that the index is partial, and the Owner receives an alarm. To see when the importer reads the page again, read [Failures and held-back documents](sync-design.md#failures-and-held-back-documents).
- If a project or space cannot be listed, its old content remains and answers can still use it. The answer carries a flag that the index is partial, and the Owner receives an alarm. If every project or space is unreadable, the import fails and the Owner receives an email.
- If the indexing job fails, the last complete sync does not advance, and the Owner receives a failure alert.
- If another sync of the same source still holds the lock, this run stops and the next scheduled sync tries again. The other source is not affected.

When a source has no recent complete sync, a freshness alarm alerts the Owner first.

Later, once the index is older than the age set in `indexWarnAfterHours` (default in the [configuration reference](../deploy/configuration-reference.md)), the chat warns readers that the docs can be out of date. An old or partial index does not stop answers.

To see the exact rule for each warning, including the first sync after a deploy, read [Chat messages and when they show](chat-messages.md#warnings-and-the-age-line). To see each way a sync can fail, read [failure modes](failure-modes.md), and for what to check or do first when the freshness alarm fires, read the [Runbook](../RUNBOOK.md#a-source-has-no-recent-complete-sync).

## Remove a page from the answers at once

In order to remove a page from the answers at once, delete it at the source and tell the Owner immediately, because deleting the source page does not remove its indexed passages. You will find who that is and how to reach them in the [owner checklist](../owner-checklist.md#operations).

If the removal cannot wait, the Owner deletes the stored copy in S3. Someone then starts a sync of that source by hand. The repository names no role that starts a sync by hand, so we have not assigned this step. The Owner confirms that the indexing job ended `COMPLETE`, and checks with a question in a new conversation that the answer no longer uses the text. Existing conversations can keep cited passages until they expire. To see each step with its commands, read the [urgent removal procedure](../operations.md#withdrawn-content).

## Where it lives

| What | Exact name |
|--|--|
| GitLab deprecation marker | front matter `deprecated: true` or `status: deprecated` |
| Confluence deprecation marker | the `deprecated` label |
| Identifier example | front matter `identifiers: service-repo:payments-api` |
| Age after which the chat warns | context `indexWarnAfterHours`, default in the [configuration reference](../deploy/configuration-reference.md) |
| Why answers ignore identifiers | [ADR-0024](../adr/0024-the-application-keeps-its-data-in-3-dynamodb-tables.md) |
