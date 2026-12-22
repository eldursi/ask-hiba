# Chat messages and when they show

In order to help readers and the Owner understand the chat inside [Backstage](https://backstage.dunqa.io), we list every message HIBA shows, its exact wording and what causes it.

The chat shows 3 kinds of message:

- A reply is an answer with cited sources, a [Refusal](../glossary.md#answers-and-refusals) that says why there is no answer, or a [Guardrail](../glossary.md#answers-and-refusals) block.
- A warning under a reply says how old the indexed docs are and warns when they can be out of date or incomplete. The reply above it still shows.
- An error replaces the reply with a box that holds a bold title and a sentence. After an error, your question returns to the input box so you can send it again.

A Refusal, a warning and the errors that are not faults draw in the amber warning colours: the Daily limit reached, Paused: spending limit, HIBA is busy and Request stopped errors. Every other error draws in red.

## Replies

Each reply (an answer, a Refusal or a Guardrail block) carries the feedback buttons and the age line underneath.

<a id="answer-with-citations"></a>

### Answer with citations

![An answer with numbered citations](../assets/chat-messages/answer.png)

The chat shows an answer when search finds passages, the model writes an answer citing at least one of them, and the [Grounding](../glossary.md#answers-and-refusals) check confirms the passages support it.

The answer carries numbered markers such as `[1]` and matching source chips underneath, each showing the source title and "updated" with the page date when available. Below the chips sit "Copy answer", the feedback buttons and the age line ([Warnings and the age line](#warnings-and-the-age-line)). Under the question box, the chat always shows "Answers can be wrong: check the source."

<a id="refusal-couldnt-find-an-answer"></a>

### Refusal: "Couldn't find an answer"

![A refusal titled "Couldn't find an answer"](../assets/chat-messages/refusal.png)

The chat refuses with `"I couldn't find an answer to this in the docs."` when one of these is true:

1. Search found no passages, or the model wrote nothing or cited none of the passages it was given.
2. The [Grounding](../glossary.md#answers-and-refusals) check found that the passages do not support the answer.
3. The generated answer was longer than 5,000 characters, which exceeds the grounding check's input limit, so the system refuses rather than returning an unchecked answer.

When the [Non-answer check](../glossary.md#answers-and-refusals) finds that the model's own reply says it could not find the answer, the chat shows the model's own sentence under the same title ("Couldn't find an answer") and hint ("Try other words, or name the project or space."), with no sources. If that reply equals the Guardrail block text, the chat shows `"I couldn't find an answer to this in the docs."` If a refusal arrives with no text at all, the chat shows `"This question could not be answered from the docs."`

Ask again with other words, or name the GitLab project or Confluence space. If you know the page exists, check that its project or space is configured for import and tell the Owner with "Report a problem".

<a id="guardrail-block-outside-what-i-can-answer"></a>

### Guardrail block: "Outside what I can answer"

The [Guardrail](../glossary.md#answers-and-refusals) blocks harmful questions or answers and masks personal data in answers. When the Guardrail blocks a question, the chat shows the title "Outside what I can answer" and the sentence "I can't help with this request." It has no hint and no sources.

Ask a question about the internal docs instead. Other words for the same request get the same result.

<a id="feedback"></a>

### Feedback

![The feedback row after a report was sent](../assets/chat-messages/report-sent.png)

After thumbs-up, or after "Send report" in the thumbs-down form, the chat shows "Thanks, reported." If feedback cannot be saved, it shows "Couldn't submit feedback. Please try again." The answer above does not change either way.

## Warnings and the age line

Under each reply a line says how old the indexed docs are, and up to 2 warnings can join it. The API reads the oldest [Last complete sync](../glossary.md#index-age-and-warnings) across configured sources before answering; the same line shows under answers, refusals and any error raised after that read (such as "Daily limit reached").

![An answer with the out-of-date warning](../assets/chat-messages/out-of-date-warning.png)

<a id="the-age-line"></a>

### The age line

The age line reads "Docs last refreshed N ago", where N is the time since the oldest configured source's last complete sync started ("just now", then minutes, hours or days). The dot beside it is green without a warning and amber with one.

The line reads "Docs not refreshed yet" (always paired with the out-of-date warning below) in 3 cases:

1. At least 1 configured source has no complete sync yet (normal after a first deploy until every configured source completes its first sync).
2. A source's sync record is unreadable or has an impossible timestamp (for example in the future).
3. The API could not read the index status (answering continues and the audit record logs the read failure).

<a id="these-docs-may-be-out-of-date-recent-edits-could-be-missing"></a>

### "These docs may be out of date. Recent edits could be missing."

This warning shows on every reply while the index age is unknown or older than `indexWarnAfterHours` ([Configuration reference](../deploy/configuration-reference.md#optional-context-keys)). It never blocks answers.

The warning clears on the next question once every configured source completes a sync that started within that age. A failed sync keeps the previous record, so the warning remains until a later sync completes. Before readers see this warning, a freshness alarm alerts the Owner ([Alarms](../RUNBOOK.md#a-source-has-no-recent-complete-sync)).

<a id="some-docs-could-not-be-refreshed"></a>

### "Some docs could not be refreshed."

This warning shows on every reply while at least 1 source's last complete sync is partial (it completed, but held back at least 1 document or could not list at least 1 GitLab project or Confluence space). Answers exclude held-back documents and keep older content for unreadable projects or spaces ([Failures and held-back documents](sync-reference.md#failures-and-held-back-documents)).

The warning clears once a later complete sync of that source leaves nothing out. The Owner receives an alarm for either cause ([Alarms](../RUNBOOK.md#a-document-is-held-back)), and when a page itself caused a hold-back, its Content owner fixes the page. Both warnings can show together.

## Errors

An error box replaces the reply: its title names the problem and the message under it gives the detail.

| Title shown | Message | When it shows | What the reader does |
|---|---|---|---|
| Daily limit reached | "HIBA has reached its daily question limit. It resets tomorrow." | The org-wide count for today (UTC) has reached the [Daily question cap](../glossary.md#cost-limits). | Ask again after 00:00 UTC. |
| Paused: spending limit | "HIBA has reached its spending limit and is not answering right now." | The Spend stop is on because the monthly budget was reached or an authorised person set it by hand ([Cost](cost.md#daily-question-cap-spend-stop-and-monthly-budget)). | Wait. The Owner announces when it is back. |
| HIBA is busy | "You already have a question in progress. Wait for its answer, then ask again." | You already have 1 question in flight, for example in another tab. | Wait for the other answer. |
| HIBA is busy | "You asked many questions in a short time. Wait a few seconds, then ask again." | You exceeded the per-user rate limit in Backstage (burst 5, refill 10 a minute; [Limits on the question path](question-path-reference.md#limits-on-the-question-path)). | Wait a few seconds. |
| HIBA is busy | "HIBA is busy. Try again in a few seconds." | Backstage already has 18 questions in flight, or the API had no free slot on the first try and 1 retry. | Wait a few seconds. |
| HIBA is busy | "HIBA is busy. Try again in N seconds." (or "in a few seconds") | The API Gateway request limit, or a gateway error or timeout, returned no message. | Wait and ask again. |
| Something went wrong | "Something went wrong on our side and the question was not answered. Please try again shortly." | A search, model, Grounding or audit call failed, or code failed. A failed audit write also withholds a finished answer. | Try again shortly. If it repeats, report the time. |
| Something went wrong | Same as the row above | The cost check could not read the Spend stop or update the daily count. | Try again shortly. |
| Something went wrong | "The answer took too long and was stopped. Try again." | The answer did not finish within the API deadline (about 21 seconds, [Limits on the question path](question-path-reference.md#limits-on-the-question-path)). | Try again. |
| Something went wrong | "Backstage could not reach HIBA. Try again in a few minutes." | The plugin could not reach the API, or the API returned non-JSON. | Try again in a few minutes. |
| Something went wrong | "HIBA did not answer in time. Try again." | The plugin timeout (`rag.timeoutMs`) is lower than the browser's 35-second wait and the API took longer. | Try again. |
| Something went wrong | "Couldn't connect to HIBA. Check your connection and try again." | The browser lost the connection, or could not read the reply. | Check your connection and try again. |
| Something went wrong | "Request failed with status N" | The browser received an unexpected status with no message (such as HTTP 500). | Try again shortly. |
| Couldn't answer that | "That question could not be processed. Try rephrasing it." | Search or the model rejected the request as invalid. | Ask with other words. |
| Couldn't answer that | "text exceeds 4000 characters" | The question is longer than 4,000 characters. The chat box sets no limit, so you learn this only after you send. | Shorten the question. |
| Couldn't answer that | "content-type must be application/json", or "browser origin is not allowed" | The API rejected the request format or origin (points to a changed setup when seen in Backstage). | Report it. |
| Access refused | "HIBA refused this request. If you use Backstage, sign in again." | Your Backstage sign-in ended, or the API requires a shared secret that Backstage did not send or has an old value for. | Sign in to Backstage again. Report it if it stays. |
| Request stopped | "No response after 35 seconds, so the request was stopped. The service is busy. Try again." | No response arrived within 35 seconds. | Try again. |
| Request stopped | "Request cancelled." | You selected Stop while the question was running. | Ask again if you still need the answer. |

Selecting "New conversation" while a question runs also cancels the request and clears the conversation, so no error box shows. Errors raised after the index status read still show the age line and warnings underneath; errors from the browser, plugin or API request checks show none.

??? note "The technical detail of each error and daily cap units"

    In order to find who fixes an error, the table below maps each error to the layer that raised it (Browser, Backstage Plugin or AWS API), whether it used 1 unit of the Daily question cap ([Cost](cost.md#daily-question-cap-spend-stop-and-monthly-budget)), and who fixes the cause. To see HTTP statuses and error codes, read [What each failure returns](failure-modes.md#what-each-failure-returns).

    | Title and message | Layer | Daily cap unit | Who fixes the cause |
    |---|---|---|---|
    | Daily limit reached | API | No | The Owner (changes `dailyCap` if the cap is too low). |
    | Paused: spending limit | API | No | The Owner, after a cost review. |
    | HIBA is busy: "already have a question in progress" | Plugin | No | Nobody: this limit is by design. |
    | HIBA is busy: "many questions in a short time" | Plugin | No | Nobody: this limit is by design. |
    | HIBA is busy: "Try again in a few seconds" | Plugin | No | The Owner, if it is frequent. |
    | HIBA is busy: "Try again in N seconds" | Browser | No for API Gateway throttling; yes for a gateway error or timeout after the API ran. | The Owner, if it is frequent. |
    | Something went wrong: "on our side" | API | Yes | The Owner; the Developer for a code fault. |
    | Something went wrong: the cost check failed | API | No if the Spend stop read failed; unknown if the counter update failed. | The Owner. |
    | Something went wrong: "took too long" | API | Yes | The Owner, if it is frequent. |
    | Something went wrong: "could not reach HIBA" | Plugin | No when unreachable; yes if the API ran. | The Owner or Backstage owner (`rag.apiBaseUrl` or network). |
    | Something went wrong: "did not answer in time" | Plugin | Yes: the API keeps running. | The Owner or Backstage owner (raise `rag.timeoutMs`). |
    | Something went wrong: the browser's own text | Browser | Unknown | The Owner, if it repeats. |
    | Couldn't answer that: "could not be processed" | API | Yes | The Developer, if normal questions get it. |
    | Couldn't answer that: "text exceeds 4000 characters" | API | No | Nobody. |
    | Couldn't answer that: content type or origin | API | No | The Developer or the Owner. |
    | Access refused | Plugin or Backstage, or API | No | The Owner or Backstage owner (`rag.sharedSecret`). |
    | Request stopped: "No response after 35 seconds" | Browser | Yes when the question reached the API. | The Owner, if it is frequent. |
    | Request stopped: "Request cancelled." | Browser | Yes when the question reached the API. | Nobody. |

    Every question that passes the cost guard (after the index status read) uses 1 unit of the Daily question cap, whether it ends in an answer, a Refusal, a Guardrail block or a later fault. A busy response, daily cap stop or Spend stop uses no unit.

### Screenshots of errors

??? example "Daily limit reached"

    ![Error box: "Daily limit reached"](../assets/chat-messages/error-daily-limit.png)

??? example "Paused: spending limit"

    ![Error box: "Paused: spending limit"](../assets/chat-messages/error-spend-stop.png)

??? example "HIBA is busy"

    ![Error box: "HIBA is busy"](../assets/chat-messages/error-busy.png)

??? example "Something went wrong"

    ![Error box: "Something went wrong"](../assets/chat-messages/error-something-went-wrong.png)

??? example "Couldn't answer that"

    ![Error box: "Couldn't answer that"](../assets/chat-messages/error-couldnt-answer-that.png)

??? example "Access refused"

    ![Error box: "Access refused"](../assets/chat-messages/error-access-refused.png)

??? example "Request stopped"

    ![Error box: "Request stopped"](../assets/chat-messages/error-request-stopped.png)
