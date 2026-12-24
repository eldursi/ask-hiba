# Ask a question

You ask in the chat inside Backstage, and each reply is an answer with cited sources or a [Refusal](../glossary.md#refusal), a reply that says the documentation does not support an answer.

## Ask and read the answer

<a href="../assets/chat-messages/answer-crop.png"><img src="../assets/chat-messages/answer-crop.png" alt="A chat answer with a numbered marker, a source chip, the copy and feedback buttons and the index age (top and bottom of the panel, with the empty middle cut out)" style="width: 420px; max-width: 100%;"></a>

1. Enter a question in the box at the bottom of the panel. Select the send button or press Enter.
2. The question moves into the conversation and the chat shows a spinner and the text "Thinking…" while it waits. The send button becomes "Stop": select it to cancel the request. After a Stop or an error, the question comes back into the box, so you can send it again.
3. Read the answer. Select a number in the text, or a source chip under the answer, to open the source page.
4. Check the index age at the right of the row under the answer, which is the time since the oldest [Last complete sync](../glossary.md#last-complete-sync) of any source. A warning can say that recent changes or some sources are missing.
5. Ask a follow-up in the same conversation, or select the "New conversation" icon in the panel header to start again.
6. Select the copy button under an answer to copy its text.

To watch what happens after you send a question, open the [Ask a question flow in the repo explorer](repo-explorer.html#question). [Answering](answering.md) explains how HIBA searches the indexed pages, writes an answer and checks that the pages support it.

A follow-up question uses the latest questions and answers of your conversation. Conversations expire automatically a fixed time after their last turn; the deletion runs in the background, so a conversation can remain for some time after that. [Personal data and retention](data-flow-inventory.md) says how long HIBA keeps conversation and feedback data.

## Give feedback

Use the thumbs-up or thumbs-down button below an answer or a Refusal to say whether it helped.

Thumbs-down opens a short report. Select 1 category and add a comment, both optional, then select "Send report". Feedback does not change the answer. If the submission fails, the chat shows an error.

## When the chat cannot answer

[Chat messages and when they show](chat-messages.md) says what each message means (including the [Daily question cap](../glossary.md#daily-question-cap)), what to do and which questions count against the cap. [Cost](cost.md#daily-question-cap-spend-stop-and-monthly-budget) explains how the cap, the Spend stop and the monthly budget limit use, and [Chat widget](chat-widget.md) describes how the chat behaves.

??? example "Checks and guardrails that can refuse a question"
    <div role="region" aria-label="Each check can refuse the question; otherwise the answer returns with citations. Scroll horizontally to read the diagram." tabindex="0" style="overflow-x: auto;">
      <a href="../assets/slides/refusal.png"><img src="../assets/slides/refusal.png" alt="Each check can refuse the question; otherwise the answer returns with citations" style="width: 1200px; max-width: none;"></a>
    </div>

    [View the steps](../assets/slides/refusal.gif)

    The guardrails block a question that holds a prompt attack or harmful content, mask passwords, AWS keys, card numbers, addresses and UK National Insurance numbers in the answer, and refuse an answer that the pages do not support (contextual grounding, threshold 0.6 in the production file). [Amazon Bedrock Guardrails](aws-resources.md#amazon-bedrock-guardrails) lists the filters and their strengths.

    When a policy blocks a question, the chat shows this:

    ![A blocked question: "Outside what I can answer"](../assets/chat-messages/blocked-crop.png)

    [Chat messages and when they show](chat-messages.md#guardrail-block-outside-what-i-can-answer) lists the guardrail messages.

## What HIBA cannot answer

HIBA answers only from the GitLab projects and Confluence spaces configured for import, and every employee must already be able to read them. Within those it reads text only:

- From GitLab it reads Markdown files (`.md`) only.
- From Confluence it reads the page text.
- It has no Jira source, so it cannot answer from Jira issues.
- It does not import attachments, such as PDF, Word or Excel files attached to a page.
- It does not read images.

If a page you expect is missing, ask the [Owner](../glossary.md#owner) whether its project or space is configured for import. [Publish, change or remove a page](journey-content-owner.md) says how a page reaches answers.
