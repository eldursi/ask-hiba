# Journey 1: An employee asks a question

An employee uses the "Ask the docs" chat in Backstage to ask about indexed documents.

## Ask and read the answer

[![A chat answer with citations](../assets/slides/ui-answer.png)](../assets/slides/ui-answer.png)

1. Enter a question in the box at the bottom of the panel. Select the send button or press Enter.
2. The question moves into the thread and the chat shows 3 moving dots while it waits. The send button becomes "Stop": select it to cancel the request. After a Stop or an error, the question comes back into the box, so you can send it again.
3. Read the answer. Select a number in the text, or a source chip under the answer, to open the source page.
4. Check the index age at the right of the row under the answer. A warning can say that recent changes or some sources are missing.
5. Ask a follow-up in the same conversation, or select the "New conversation" icon in the panel header to start again.
6. Select the copy button under an answer to copy its text.

Behind the chat, the system searches the indexed pages and checks its draft answer against the sources it found. If those sources cannot support an answer, it returns a refusal instead.

A follow-up question uses the last 6 turns of the conversation. Conversation data becomes eligible for deletion 24 hours after the last turn. Deletion runs asynchronously, so the data can remain longer. The [personal data and retention](data-flow-inventory.md) page has the detail.

## Give feedback

Use the thumbs-up or thumbs-down button below an answer or refusal.

Thumbs-down opens a short report. Select 1 category and add a comment, both optional, then select "Send report". Feedback does not change the answer, and if the submission fails, the chat shows an error.

## When the chat cannot answer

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

| What the employee sees | What it means | What to do |
|---|---|---|
| "Couldn't find an answer" | No supported answer. | Check the source pages or ask another question. |
| "Outside what I can answer" | A guardrail blocked the request. | Ask a different question. |
| "Ask the docs is busy" | A request limit or service capacity stopped the question. | Wait a few seconds and try again. |
| "Daily limit reached" | The daily question cap is used up. | Try again after the cap resets at 00:00 UTC. |
| "Paused: spending limit" | The Spend stop is on. | Wait for the Owner to clear it. |
| "Access refused" | The API or a proxy refused the request. | Sign in again if you use Backstage. Contact the service owner if it continues. |
| "Request stopped" | You selected Stop, or no response arrived within 35 seconds. | Try again if needed. |
| "Something went wrong" | The request failed, for example because of a network or backend fault. | Try again shortly. Contact the service owner if it continues. |

[Failure modes](failure-modes.md) lists each cause and the status code behind each message.

Besides a refusal, the chat can show a freshness warning, which does not block an answer. "These docs may be out of date" means the answer can miss recent edits. "Some docs could not be refreshed" means some documents are missing from answers or out of date, and it has 2 causes:

- The sync could not index the newest version of a document, for example because its metadata is larger than the importer allows.
  Answers leave that document out.
- The sync could not read a whole GitLab project or Confluence space. Answers use its older text.

The warning clears after a later sync resolves the cause. A project or space that was temporarily unreadable, and a document that could not be read, recover without an edit. A cause such as oversized metadata needs a fix at the source. Tell the service owner if the warning stays. Both warnings can appear together.

## How a question uses the daily cap

The daily cap limits how many questions the system answers each day. A cited answer, a refusal and a guardrail block each use 1 unit, and so does a fault after the cost check. A busy response, a daily cap stop or a Spend stop does not use a unit.

## Related pages

- [User journeys](journeys.md): how the 3 journeys connect.
- [Content-owner journey](journey-content-owner.md): when source changes reach the index.
- [Code tour](code-tour.md): 1 question followed through the code.
- [Architecture reference](architecture.md): request processing, limits, and source code.
- [Failure modes](failure-modes.md): failure conditions and the controls that detect them.
