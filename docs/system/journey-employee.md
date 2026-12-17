# Ask a question

HIBA (Home of Intelligent Business Answers) answers your questions from the GitLab Markdown and Confluence pages imported into the system. You ask in the chat inside Backstage, and each reply is an answer with cited sources or a Refusal.

## Ask and read the answer

[![A chat answer with citations](../assets/slides/ui-answer.png)](../assets/slides/ui-answer.png)

1. Enter a question in the box at the bottom of the panel. Select the send button or press Enter.
2. The question moves into the thread and the chat shows 3 moving dots while it waits. The send button becomes "Stop": select it to cancel the request. After a Stop or an error, the question comes back into the box, so you can send it again.
3. Read the answer. Select a number in the text, or a source chip under the answer, to open the source page.
4. Check the index age at the right of the row under the answer, which shows how long ago we last updated the pages the chat searches. A warning can say that recent changes or some sources are missing.
5. Ask a follow-up in the same conversation, or select the "New conversation" icon in the panel header to start again.
6. Select the copy button under an answer to copy its text.

To answer, the query Lambda, the AWS Lambda function that handles each question, searches the index for the pages that match your question, the model writes an answer from them, and the [Answer policy](../glossary.md) checks that answer against those pages before the chat shows it. If the pages cannot support the answer, it returns a Refusal.

In order to answer a follow-up question, we keep the latest messages of each conversation in the DynamoDB ConversationTable, and DynamoDB deletes a conversation a set time after its last message. Deletion runs in the background, so the data can remain a little longer. To see how long we keep conversation data, read [personal data and retention](data-flow-inventory.md).

## Give feedback

In order to tell us whether an answer helped, use the thumbs-up or thumbs-down button below an answer or a Refusal.

Thumbs-down opens a short report. Select 1 category and add a comment, both optional, then select "Send report". Each thumbs-down report sends one email to the alarm inbox, so the report reaches the people who read it. Feedback does not change the answer. If the submission fails, the chat shows an error, so you can send it again.

## When the chat cannot answer

In order to stop an answer that the pages cannot support, the system applies several checks, and the chat can then refuse, show an error in place of the answer, or add a warning under it when the pages can be out of date. To see what each message means and what to do, and which questions use up the Daily question cap (the most questions the whole organisation can ask in one day, see the [glossary](../glossary.md)), read [Chat messages and when they show](chat-messages.md).

Some checks run on your question before the model sees it, and some run on the answer before the chat shows it. The diagrams in the box show them, and both are wide, so scroll horizontally or open each image.

??? example "Checks and guardrails that can refuse a question"
    <div role="region" aria-label="Each check can refuse the question; otherwise the answer returns with citations. Scroll horizontally to read the diagram." tabindex="0" style="overflow-x: auto;">
      <a href="../assets/slides/refusal.png"><img src="../assets/slides/refusal.png" alt="Each check can refuse the question; otherwise the answer returns with citations" style="width: 1200px; max-width: none;"></a>
    </div>

    [View the steps](../assets/slides/refusal.gif)

    <div role="region" aria-label="The 4 guardrail policies on the question and the answer, and 2 refusals in the plugin. Scroll horizontally to read the diagram." tabindex="0" style="overflow-x: auto;">
      <a href="../assets/slides/guardrails.png"><img src="../assets/slides/guardrails.png" alt="The 4 guardrail policies on the question and the answer, and 2 refusals in the plugin" style="width: 1200px; max-width: none;"></a>
    </div>

    [View the steps](../assets/slides/guardrails.gif)

## What HIBA cannot answer

In order to keep the corpus to content every employee can read, we import only the GitLab projects and Confluence spaces configured for import, and only their text. HIBA cannot answer from anything else, so it returns a Refusal when you ask about it. Within those projects and spaces:

- From GitLab it reads Markdown files (`.md`) only.
- From Confluence it reads the page text.
- It has no Jira source, so it cannot answer from Jira issues.
- It does not import attachments, such as PDF, Word or Excel files attached to a page.
- It does not read images. Of an image in a page, only its alt text, the short description written for the image, reaches the index.

If a page you expect is missing, ask the person who looks after HIBA in your company whether its project or space is configured for import.
