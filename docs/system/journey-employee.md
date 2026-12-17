# Ask a question

An employee uses the "HIBA" chat in Backstage to ask about indexed documents.

## Ask and read the answer

This section walks through 1 question in the chat, from typing it to reading the sources.

[![A chat answer with citations](../assets/slides/ui-answer.png)](../assets/slides/ui-answer.png)

1. Enter a question in the box at the bottom of the panel. Select the send button or press Enter.
2. The question moves into the thread and the chat shows 3 moving dots while it waits. The send button becomes "Stop": select it to cancel the request. After a Stop or an error, the question comes back into the box, so you can send it again.
3. Read the answer. Select a number in the text, or a source chip under the answer, to open the source page.
4. Check the index age at the right of the row under the answer. A warning can say that recent changes or some sources are missing.
5. Ask a follow-up in the same conversation, or select the "New conversation" icon in the panel header to start again.
6. Select the copy button under an answer to copy its text.

Behind the chat, the system searches the indexed pages and checks its draft answer against the sources it found. If those sources cannot support an answer, it returns a refusal instead.

A follow-up question uses the latest turns of the conversation. Conversation data becomes eligible for deletion a fixed time after the last turn. Deletion runs asynchronously, so the data can remain longer. The [personal data and retention](data-flow-inventory.md) page has the detail.

## Give feedback

This section says how to tell the owner whether an answer helped. Use the thumbs-up or thumbs-down button below an answer or refusal.

Thumbs-down opens a short report. Select 1 category and add a comment, both optional, then select "Send report". Feedback does not change the answer, and if the submission fails, the chat shows an error.

## When the chat cannot answer

This section shows the checks that can stop an answer. The chat can refuse, show an error in place of the answer, or add a warning under it when the docs can be out of date. [Chat messages and when they show](chat-messages.md) lists every message, what makes it show and what to do, and it explains which questions count against the daily question cap.

<div role="region" aria-label="Each check can refuse the question; otherwise the answer returns with citations. Scroll horizontally to read the diagram." tabindex="0" style="overflow-x: auto;">
  <a href="../assets/slides/refusal.png"><img src="../assets/slides/refusal.png" alt="Each check can refuse the question; otherwise the answer returns with citations" style="width: 1200px; max-width: none;"></a>
</div>

Scroll horizontally or open the image to read the diagram.

[View the steps](../assets/slides/refusal.gif)

<div role="region" aria-label="The 4 guardrail policies on the question and the answer, and 2 refusals in the plugin. Scroll horizontally to read the diagram." tabindex="0" style="overflow-x: auto;">
  <a href="../assets/slides/guardrails.png"><img src="../assets/slides/guardrails.png" alt="The 4 guardrail policies on the question and the answer, and 2 refusals in the plugin" style="width: 1200px; max-width: none;"></a>
</div>

Scroll horizontally or open the image to read the diagram.

[View the steps](../assets/slides/guardrails.gif)

## What HIBA cannot answer

This section says which content HIBA never sees, so you know when a refusal is expected. HIBA answers only from the GitLab projects and Confluence spaces that are configured for import, and every employee must already be able to read them. Within those, it reads text only:

- From GitLab it reads Markdown files (`.md`) only.
- From Confluence it reads the page text.
- It has no Jira source, so it cannot answer from Jira issues.
- It does not import attachments, such as PDF, Word or Excel files attached to a page.
- It does not read images. Of an image in a page, only its alt text reaches the index.

If a page you expect is missing, ask the owner whether its project or space is configured for import.

## Related pages

- [Docs home](../index.md): the reading path for each role.
- [Chat messages and when they show](chat-messages.md): every reply, warning and error the chat shows.
- [Publish, change or remove a page](journey-content-owner.md): when source changes reach the index.
- [Code tour](code-tour.md): 1 question followed through the code.
- [Architecture reference](architecture.md): request processing, limits, and source code.
- [Failure modes](failure-modes.md): failure conditions and the controls that detect them.
