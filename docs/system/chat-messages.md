# Chat messages and when they show

In order to help readers and the people who support the chat, we describe each message the HIBA chat in Backstage shows, its exact wording and what makes it show.

HIBA is our internal question-answering system over the GitLab and Confluence docs, and [Backstage](https://backstage.dunqa.io) is our documentation website.

The chat shows 3 kinds of message:

- A reply is an answer with its sources, a refusal that says why there is no answer, or a guardrail block.
- A warning under a reply is a line that says how old the indexed docs are and warns when they can be out of date or incomplete. The reply above it still shows.
- An error replaces the reply with a box that holds a bold title and a sentence. After an error, the question goes back into the box, so you can send it again.

## Replies

The chat gives an answer, a refusal or a guardrail block, and each one carries the feedback buttons.

<a id="answer-with-citations"></a>

??? note "Answer with citations"

    ![An answer with numbered citations](../assets/chat-messages/answer.png)

    The chat shows an answer when the search of the vector index finds passages, the model writes an answer that cites at least one of them, and the [Grounding](../glossary.md#answers-and-refusals) check confirms that the retrieved passages support the answer.

    The answer text carries numbered markers such as `[1]`, and a row of numbered source chips sits under it. A chip shows the source title and, when the source has a date, "updated" with that date. Below that, an action row holds "Copy answer", the feedback buttons and the age line, which says how old the indexed docs are (see [Warnings and the age line](#warnings-and-the-age-line)). Under the question box, the chat always says "Answers can be wrong: check the source." So open the cited sources to check an answer.

<a id="refusal-couldnt-find-an-answer"></a>

??? note "Refusal: "Couldn't find an answer""

    ![A refusal titled "Couldn't find an answer"](../assets/chat-messages/refusal.png)

    The chat refuses with `"I couldn't find an answer to this in the docs."` when one of these is true:

    1. The search found no passages, or the model wrote nothing or cited none of the passages it was given.
    2. The [Grounding](../glossary.md#answers-and-refusals) check found that the passages do not support the answer.
    3. The generated answer was longer than 5,000 characters, which exceeds the grounding check's input limit, so the system refuses rather than returning an unchecked answer.

    When the [Non-answer check](../glossary.md#answers-and-refusals) finds that the model's own reply says it could not find the answer, the chat shows the model's own sentence under the same title ("Couldn't find an answer") and hint ("Try other words, or name the project or space."), with no sources. If that reply equals the Guardrail block text, the chat shows `"I couldn't find an answer to this in the docs."` If a refusal arrives with no text at all, the chat shows `"This question could not be answered from the docs."`

    Ask again with other words, or name the GitLab project or Confluence space. If you know the page exists, check that it is in a project or space set up for import, and tell the Owner, the person who makes the decisions for HIBA, with "Report a problem".

<a id="guardrail-block-outside-what-i-can-answer"></a>

??? note "Guardrail block: "Outside what I can answer""

    The [Guardrail](../glossary.md#answers-and-refusals) blocks harmful questions or answers and masks personal data in answers. When the Guardrail blocks a question, the chat shows the title "Outside what I can answer" and the sentence "I can't help with this request." It has no hint and no sources.

    Ask a question about the internal docs instead. Other words for the same request get the same result.

A refusal and a guardrail block each show the feedback buttons and the age line, like an answer.

<a id="feedback"></a>

??? note "Feedback"

    ![The feedback row after a report was sent](../assets/chat-messages/report-sent.png)

    After the thumbs-up, or after "Send report" in the report form, the chat shows "Thanks, reported." If the feedback cannot be saved, the chat shows "Couldn't submit feedback. Please try again." Then send it again. The answer above does not change either way.

## Warnings and the age line

Under each reply a line says how old the indexed docs are, and up to 2 warnings can join it.

The HIBA API on AWS reads the index status before it answers each question. The index status is the last complete sync of each configured source: GitLab, Confluence, or both. A complete sync is an import whose indexing job finished. The chat turns that status into an age line and up to 2 warnings. The same line shows under an answer, under a refusal, and under an error that came after the status read, such as "Daily limit reached".

![An answer with the out-of-date warning](../assets/chat-messages/out-of-date-warning.png)

<a id="the-age-line"></a>

??? note "The age line"

    The age line reads "Docs last refreshed N ago", where N is the age of the oldest source, counted from when its last complete sync started reading that source. It reads "just now", then minutes, hours or days. The dot beside it is green without a warning and amber with one.

    The line reads "Docs not refreshed yet" when the age is unknown. This happens in 3 cases:

    1. At least 1 configured source has no complete sync yet. After a first deploy, this is true until every configured source finishes its first sync, even when the other source has finished.
    2. A source's sync record is unreadable or has an impossible time, for example a time in the future.
    3. The API could not read the index status. Answering goes on, and the audit record keeps the read failure.

    An unknown age always comes with the out-of-date warning below.

<a id="these-docs-may-be-out-of-date-recent-edits-could-be-missing"></a>

??? note ""These docs may be out of date. Recent edits could be missing.""

    This warning shows on every reply while the age is unknown, or while the oldest source's last complete sync started longer ago than the `indexWarnAfterHours` setting allows. To see where its default is set, read the [configuration reference](../deploy/configuration-reference.md#optional-context-keys). The warning never blocks an answer, and the reply still shows.

    After a first deploy, every reply shows this warning, answers and refusals alike, until every configured source finishes its first complete sync. The age is the oldest source's age, and a source with no complete sync has no age, so 1 finished source is not enough.

    The warning clears on the next question after every configured source has a complete sync that started within that age. A sync that fails leaves the old record in place, so the warning stays until a later sync completes.

    After a first deploy, the Deployer, who configures and deploys HIBA, runs the first sync of each source. Later, a freshness alarm reaches the Owner when a source has no recent complete sync, before readers see the warning, and the Owner acts on it. To see the steps for this alarm, read the [runbook](../RUNBOOK.md#a-source-has-no-recent-complete-sync).

<a id="some-docs-could-not-be-refreshed"></a>

??? note ""Some docs could not be refreshed.""

    This warning shows on every reply while the last complete sync of at least 1 source is partial. A sync is partial when it completed but left something out:

    - It held back (left out of the index) at least 1 document, because the text is not valid UTF-8, the metadata file is malformed or too large, or the document could not be read in 3 runs of the import. The count of 3 is fixed in code. Answers leave a held-back document out.
    - It could not list at least 1 GitLab project or Confluence space. Answers use that project's or space's older text.

    The reply still shows. The warning clears after a later complete sync of that source leaves nothing out. An unreadable project or space and an unread document recover without an edit, while invalid text or an oversized metadata file needs a fix at the source.

    For either cause, the Owner gets an alarm and acts on it. When a document is held back and the cause is in the page, its Content owner, who owns the source page, fixes the page. To see the steps for the held-back alarm, read the [runbook](../RUNBOOK.md#a-document-is-held-back).

Both warnings can show together.

## Errors

An error box replaces the reply: its title says what kind of problem it is, and the message under it gives the detail.

| Title shown | Message | When it shows | What the reader does |
|---|---|---|---|
| Daily limit reached | "HIBA has reached its daily question limit. It resets tomorrow." | The org-wide count for today, by UTC date, has reached the daily question cap. | Ask again after 00:00 UTC. |
| Paused: spending limit | "HIBA has reached its spending limit and is not answering right now." | The Spend stop, the DynamoDB item that makes us refuse every question, is on, because the monthly budget is used up or a person with DynamoDB write rights set it by hand, and it stays on until a person with those rights resets it. To see how the Spend stop is set and cleared, read [Cost](cost.md#daily-question-cap-spend-stop-and-monthly-budget). | Wait. The Owner announces when it is back. |
| HIBA is busy | "You already have a question in progress. Wait for its answer, then ask again." | You have 1 question in flight already, for example in another tab. | Wait for the other answer. |
| HIBA is busy | "You asked many questions in a short time. Wait a few seconds, then ask again." | You asked more questions in a short time than the per-user limit of the Backstage backend allows. The allowance holds up to 5 questions in quick succession and refills steadily at 10 questions a minute. To see the limit at each hop of a question, read the [limits on the question path](question-path-reference.md#limits-on-the-question-path). | Wait a few seconds. |
| HIBA is busy | "HIBA is busy. Try again in a few seconds." | There are already 18 questions in flight on that Backstage server, or the API had no free slot on the first try and on 1 retry. | Wait a few seconds. |
| HIBA is busy | "HIBA is busy. Try again in N seconds." (or "in a few seconds") | The request limit of API Gateway, the AWS service that receives the API's requests, or a gateway error or timeout, returned no message. | Wait and ask again. |
| Something went wrong | "Something went wrong on our side and the question was not answered. Please try again shortly." | A search, model, Grounding or audit call failed, or the code failed. A failed audit write also withholds a finished answer. | Try again shortly. If it repeats, report the time. |
| Something went wrong | Same as the row above | The cost check, the step that tests whether we have reached the daily question limit or stopped spending for the month, could not read the Spend stop or update the daily count. | Try again shortly. |
| Something went wrong | "The answer took too long and was stopped. Try again." | The answer did not finish within the API's deadline of about 21 seconds. | Try again. |
| Something went wrong | "Backstage could not reach HIBA. Try again in a few minutes." | The plugin could not reach the API, or the API answered with something that is not JSON. | Try again in a few minutes. |
| Something went wrong | "HIBA did not answer in time. Try again." | The plugin timeout, set by `rag.timeoutMs`, is lower than the 35 seconds the chat waits, and the API took longer. If the timeout is not lower, the browser deadline comes first. To see the default timeout, read the [limits on the question path](question-path-reference.md#limits-on-the-question-path). | Try again. |
| Something went wrong | The browser's own text, such as "Failed to fetch", or "Request failed with status N" | The browser lost the connection, or a response had a status the chat does not expect and no message, such as an HTTP 500. A newer API error kind that this chat version does not know also shows here, with the API's message. | Check your connection and try again. |
| Couldn't answer that | "That question could not be processed. Try rephrasing it." | The search or the model refused the request as invalid. | Ask with other words. |
| Couldn't answer that | "text exceeds 4000 characters" | The question is longer than 4000 characters. The chat box sets no limit. | Shorten the question. |
| Couldn't answer that | "content-type must be application/json", or "browser origin is not allowed" | The API rejected the request format or the page it came from. The plugin never causes these, so through Backstage they point to a changed setup. | Report it. |
| Access refused | "HIBA refused this request. If you use Backstage, sign in again." | Your Backstage sign-in ended or Backstage refused the request. It also shows when the API requires a shared secret and the plugin sent none or an old one. | Sign in to Backstage again. Report it if it stays. |
| Request stopped | "No response after 35 seconds, so the request was stopped. The service is busy. Try again." | No response arrived within 35 seconds. | Try again. |
| Request stopped | "Request cancelled." | You selected Stop while the question was running. | Ask again if you still need the answer. |

"New conversation" while a question runs also stops the request, but it clears the thread, so no error box shows.

An error that comes after the index status read also shows the age line and its warnings under the error box. Errors from the plugin, from the browser and from the API's request checks show none.

### The technical detail of each error

In order to find who fixes an error, we list for each error the layer that raised it, whether the question used a unit of the daily question cap, and who fixes the cause.

To see which HTTP status each error returns and how the API names the failure, read [what each failure returns](failure-modes.md#what-each-failure-returns).

The layer is one of 3:

- Browser: the chat code in your browser.
- Plugin: the HIBA backend plugin inside Backstage, which signs you in and forwards the question.
- API: the HIBA API on AWS.

| Title and message | Layer | Daily cap unit | Who fixes the cause |
|---|---|---|---|
| Daily limit reached | API | No | The Owner, if the cap is too low: the Deployer changes `dailyCap`. |
| Paused: spending limit | API | No | The Owner, after a cost review. |
| HIBA is busy: "already have a question in progress" | Plugin | No | Nobody: this limit is by design. |
| HIBA is busy: "many questions in a short time" | Plugin | No | Nobody: this limit is by design. |
| HIBA is busy: "Try again in a few seconds" | Plugin | No | The Owner, if it is frequent. |
| HIBA is busy: "Try again in N seconds" | Browser | No for the request limit of API Gateway. Yes for a gateway error or timeout, because the API ran. | The Owner, if it is frequent. |
| Something went wrong: "on our side" | API | Yes | The Owner; the Developer, the person who changes the HIBA code, for a code fault. |
| Something went wrong: the cost check failed | API | No when the Spend stop read failed. Unknown when the count update failed: it can have counted. | The Owner. |
| Something went wrong: "took too long" | API | Yes | The Owner, if it is frequent. |
| Something went wrong: "could not reach HIBA" | Plugin | No when the API was unreachable. Yes when the API ran. | The Deployer: the plugin's `rag.apiBaseUrl` or the network between Backstage and AWS. |
| Something went wrong: "did not answer in time" | Plugin | Yes: the API keeps running. | The Deployer: raise `rag.timeoutMs`. |
| Something went wrong: the browser's own text | Browser | Unknown | The Owner, if it repeats. |
| Couldn't answer that: "could not be processed" | API | Yes | The Developer, if normal questions get it. |
| Couldn't answer that: "text exceeds 4000 characters" | API | No | Nobody. |
| Couldn't answer that: content type or origin | API | No | The Developer or the Deployer. |
| Access refused | Plugin or Backstage, or API | No | The Deployer, when the plugin's `rag.sharedSecret` is missing or old. |
| Request stopped: "No response after 35 seconds" | Browser | Yes when the question reached the API: it keeps running. | The Owner, if it is frequent. |
| Request stopped: "Request cancelled." | Browser | Yes when the question reached the API: it keeps running. | Nobody. |

### How a question uses the daily cap

A daily cap unit is one of the questions that the daily question cap allows each day across the whole organisation, and to see how the cap counts them, read [Cost](cost.md#daily-question-cap-spend-stop-and-monthly-budget). The cost check runs after the index status read and before the search, and every question that passes it uses 1 unit, whatever happens after it. Therefore a cited answer, a refusal and a guardrail block each use 1 unit, and so does a fault after the cost check. A busy response, a daily cap stop or a Spend stop does not use a unit.

### Screenshots of errors

??? note "Daily limit reached"

    ![Error box: "Daily limit reached"](../assets/chat-messages/error-daily-limit.png)

??? note "Paused: spending limit"

    ![Error box: "Paused: spending limit"](../assets/chat-messages/error-spend-stop.png)

??? note "HIBA is busy"

    ![Error box: "HIBA is busy"](../assets/chat-messages/error-busy.png)

??? note "Something went wrong"

    ![Error box: "Something went wrong"](../assets/chat-messages/error-something-went-wrong.png)

??? note "Couldn't answer that"

    ![Error box: "Couldn't answer that"](../assets/chat-messages/error-couldnt-answer-that.png)

??? note "Access refused"

    ![Error box: "Access refused"](../assets/chat-messages/error-access-refused.png)

??? note "Request stopped"

    ![Error box: "Request stopped"](../assets/chat-messages/error-request-stopped.png)
