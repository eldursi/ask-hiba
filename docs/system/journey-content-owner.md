# Publish, change or remove a page

In order to keep the answers in line with the pages you write, the system reads the GitLab Markdown files and Confluence pages configured for import. A page you publish, change or remove reaches the answers through a sync, which is a scheduled import of changed pages followed by indexing.

As a Content owner you write the source page. The Owner, who receives the sync alerts, chooses what we import, and the Deployer, who configures and deploys the change, sets it up. The system does not notify you when a page is indexed.

## How a change reaches answers

Before a page can reach the answers, the Owner chooses which project or space we import, and it must be readable by every employee. The Deployer configures and deploys it. From then on you save pages as usual, and a scheduled sync reads the source and copies the changed pages of each project or space. The change reaches answers when the indexing job of the Bedrock Knowledge Base, which builds the vector index that questions search, succeeds. A change follows these steps:

1. You save a Markdown file in GitLab or a page in Confluence.
2. The next scheduled sync reads the changed content. No webhook starts a sync when a page is saved. GitLab and Confluence sync as 2 separate runs, so one source never waits for the other.
3. When a source has finished importing, the ImportSource step function, which imports one source, puts an index request on an SQS queue, a message queue that holds requests until they are handled, and the IndexSource step function, which indexes one source, then starts the Knowledge Base indexing job that indexes the content.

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

Because the sync has no webhook, the wait between a save and an answer depends on the clock. The schedule starts a sync twice a day, at 03:00 and 12:00 UTC. A page saved just after a sync waits up to 15 hours for the next one. We assume a healthy run then takes up to 4 hours, which gives about 19 hours in a healthy system. This is an estimate, not a deadline. A skipped run, a failure, a first import or a longer indexing job makes the wait longer.

The first import of all company projects takes longer still. We have not measured its duration, and indexing adds more time.

To see the schedule, read the [ingestion path](importing-and-indexing.md#how-the-sync-keeps-the-index-up-to-date) on the Importing and indexing page.

## Changed, deleted and deprecated pages

In order to keep the answers in line with the pages, the sync handles each change to a page like this:

- When the content of a page changes, the sync writes a new copy, and answers use the new content after indexing.
- When you delete or rename a page, the importer, the part of the sync that reads the source and writes the pages to S3, deletes the old copy and its metadata file, the small file beside the page that holds its labels such as deprecated, from the Corpus bucket, the S3 bucket that holds the imported pages. The vectors of the deleted page remain until a Knowledge Base job completes.
- When you mark a page deprecated, in its front matter in GitLab or with a label in Confluence, a question's search leaves out deprecated pages by default, once the indexing job has read the updated metadata file. Front matter is the settings block at the top of a Markdown file.
- When you add identifiers to the front matter of a GitLab page, the metadata file keeps them, so that we can use them when we draft evaluation questions. Answers do not use them, because hybrid search, which matches words as well as meaning, already finds an identifier in the page text.

## When a sync cannot update a page

In order to keep answers usable when a sync fails, the sync keeps the old copy of what it cannot update. We record the time of the last complete sync in a DynamoDB table, which is an AWS database table. We record it when an import and its indexing job both finish without failed documents. The cases are these:

- If a page cannot be read in a run, the old copy stays. The import is incomplete, and the last complete sync does not advance.
- The importer holds a page back when it has invalid UTF-8, front matter that makes a malformed metadata file, metadata larger than the size limit for a metadata file, or a read that failed in 3 runs. The old copy stays, but its metadata is marked deprecated, so answers leave it out. The chat warns that the index is partial, and the Owner receives an alarm. To see when the importer reads the page again, read [Failures and held-back documents](sync-reference.md#failures-and-held-back-documents).
- If a project or space cannot be listed, its old content remains and answers can still use it. The chat warns that the index is partial, and the Owner receives an alarm. If every project or space is unreadable, the import fails and the Owner receives an email.
- If the indexing job fails, the last complete sync does not advance, and the Owner receives a failure alert.
- If another sync of the same source is still running, this run does not start, and the source waits for the next scheduled sync. The other source is not affected.

When a source has no recent complete sync, a freshness alarm alerts the Owner first.

Later, once the index is older than a configurable age, the chat warns readers that the docs can be out of date. The Deployer sets that age in the deployment configuration. The [configuration reference](../deploy/configuration-reference.md) lists the default. An old or partial index does not stop answers.

To see the exact rule for each warning, including the first sync after a deploy, read [Chat messages and when they show](chat-messages.md#warnings-and-the-age-line). To see each way a sync can fail, read [failure modes](failure-modes.md), and for what to check or do first when the freshness alarm fires, read the [Runbook](../RUNBOOK.md#a-source-has-no-recent-complete-sync).

## Remove a page from the answers at once

In order to remove a page from the answers at once, delete it at the source and tell the operations contact immediately, because deleting the source page alone does not remove its indexed passages at once. The permanent operations contact and the AWS write role for urgent removal are pending an Owner decision (rows 5.1 and 5.6 of [Owner decisions and actions](status-and-risks.md#operations)).

If the removal cannot wait, a person with S3 and Step Functions write rights (not the read-only Owner AWS role) deletes the stored copy from the Corpus bucket, starts a sync of that source by hand, confirms that the ingestion job ended `COMPLETE`, and checks with a question in a new conversation that the answer does not use the removed text. Existing conversations can keep cited passages until they expire. To see each step with its commands, read the [urgent removal procedure](../operations.md#withdrawn-content).

## Where it lives

| What | Exact name |
|--|--|
| GitLab deprecation marker | front matter `deprecated: true` or `status: deprecated` |
| Confluence deprecation marker | the `deprecated` label |
| Identifier example | front matter `identifiers: service-repo:payments-api` |
| Age after which the chat warns | context `indexWarnAfterHours`, default in the [configuration reference](../deploy/configuration-reference.md) |
| Why answers ignore identifiers | [ADR-0024](../adr/0024-the-application-keeps-its-data-in-3-dynamodb-tables.md) |
