# Chat messages and when they show

A Refusal, a warning and the errors that are not faults show in the amber warning colours: the Daily limit reached, Paused: spending limit, HIBA is busy and Request stopped errors. Every other error shows in red.

## Replies

Each reply (an answer, a Refusal or a Guardrail block) carries the feedback buttons and the age line underneath.

<a id="answer-with-citations"></a>

### Answer with citations

<a href="../assets/chat-messages/answer-crop.png"><img src="../assets/chat-messages/answer-crop.png" alt="An answer with numbered citations" style="width: 420px; max-width: 100%;"></a>

The chat shows an answer when search finds passages, the model writes an answer citing at least one of them, the [Grounding](../glossary.md#answers-and-refusals) check confirms the passages support it, and the [Non-answer check](../glossary.md#answers-and-refusals) does not find that the reply says it could not find the answer. The [Ask a question flow in the repo explorer](repo-explorer.html#question) shows these checks in order.

The answer carries numbered markers such as `[1]` and matching source chips underneath, each showing the source title and "updated" with the page date when available. Below the chips sit "Copy answer" (only in a browser that allows clipboard access, which excludes plain http), the feedback buttons and the age line ([Warnings and the age line](#warnings-and-the-age-line)). The copy button changes to "Copied" on success or "Copy failed" on failure. Under the question box, the chat always shows "Enter to send · Answers can be wrong: check the source."

<a id="refusal-couldnt-find-an-answer"></a>

### Refusal: "Couldn't find an answer"

![A refusal titled "Couldn't find an answer"](../assets/chat-messages/refusal.png)

The chat refuses with `"I couldn't find an answer to this in the docs."` when one of these is true:

1. Search found no passages, or the model wrote nothing or cited none of the passages it was given.
2. The [Grounding](../glossary.md#answers-and-refusals) check found that the passages do not support the answer.
3. The generated answer was longer than 5,000 characters, which exceeds the grounding check's input limit, so the system refuses rather than returning an unchecked answer.

When the [Non-answer check](../glossary.md#answers-and-refusals) finds that the model's reply says it could not find the answer, the chat shows that reply under the same title ("Couldn't find an answer") and hint ("Try different phrasing, or use the words the page uses."), with no sources. If that reply equals the Guardrail block text, the chat shows `"I couldn't find an answer to this in the docs."` If a refusal arrives with no text at all, the chat shows `"This question could not be answered from the docs."`

Ask again with different phrasing, or use the words the page itself uses, such as the name of the service, system or team. If you know the page exists, check that its project or space is configured for import and tell the Owner through "Report a problem".

<a id="guardrail-block-outside-what-i-can-answer"></a>

### Guardrail block: "Outside what I can answer"

The [Guardrail](../glossary.md#answers-and-refusals) blocks a harmful question and masks personal data in the answer. When the Guardrail blocks a question, the chat shows the title "Outside what I can answer" and the sentence "I can't help with this request." It has no hint and no sources.

![A blocked question: "Outside what I can answer"](../assets/chat-messages/blocked-crop.png)

Ask a question about the internal docs instead. Rephrasing the same request does not help: the Guardrail blocks it again.

<a id="feedback"></a>

### Feedback

![The feedback row after a report was sent](../assets/chat-messages/report-sent.png)

After thumbs-up, or after "Send report" in the thumbs-down form, the chat shows "Thanks, reported." If feedback cannot be saved, it shows "Couldn't submit feedback. Please try again." The answer above does not change either way.

## Warnings and the age line

Under each reply a line says how old the indexed docs are, and up to 2 warnings can join it. The same line shows under answers, refusals and any error raised after the index age read, except the timeout error, which carries no age line (such as "Daily limit reached"; [How the answer reports the index age](question-path-reference.md#how-the-answer-reports-the-index-age)).

<a href="../assets/chat-messages/out-of-date-warning-crop.png"><img src="../assets/chat-messages/out-of-date-warning-crop.png" alt="An answer with the out-of-date warning" style="width: 420px; max-width: 100%;"></a>

<a id="the-age-line"></a>

### The age line

The age line reads "Docs last refreshed N ago", where N is the time since the oldest configured source's last complete sync was captured ("just now", then minutes, hours or days). The dot beside it is green without a warning and amber with one.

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

An error box replaces the reply: its title names the problem and the message under it gives the detail. After an error, your question returns to the input box so you can send it again.

| Title shown | Message | When it shows | What the reader does | Layer | Daily cap unit | Who fixes the cause |
|---|---|---|---|---|---|---|
| Daily limit reached | "HIBA has reached its daily question limit. It resets tomorrow." | The org-wide count for today (UTC) has reached the [Daily question cap](../glossary.md#cost-limits). | Ask again after 00:00 UTC. | API | No | The Owner (changes `dailyCap` if the cap is too low). |
| Paused: spending limit | "HIBA has reached its spending limit and is not answering right now." | The Spend stop is on because the monthly budget was reached or an authorised person set it by hand ([Cost](cost.md#daily-question-cap-spend-stop-and-monthly-budget)). | Wait. The Owner announces when it is back. | API | No | The Owner, after a cost review. |
| HIBA is busy | "HIBA is busy. Try again in a few seconds." | Backstage already has 18 questions in flight, or the API had no free slot on the first try and still none on the 1 retry. | Wait a few seconds. | Plugin | No | The Owner, if it is frequent. |
| HIBA is busy | "HIBA is busy. Try again in N seconds." (or "in a few seconds") | The API Gateway request limit (its 429 carries this sentence), or a gateway error or timeout that returned no message. | Wait and ask again. | Browser | No for API Gateway throttling; yes for a gateway error or timeout after the API ran. | The Owner, if it is frequent. |
| Something went wrong | "Something went wrong on our side and the question was not answered. Please try again shortly." | A search, model, Grounding or audit call failed, or code failed. A failed audit write also withholds a finished answer. | Try again shortly. If it repeats, report the time. | API | Yes | The Owner; the Developer for a code fault. |
| Something went wrong | Same as the row above | The cost check could not read the Spend stop or update the daily count. | Try again shortly. | API | No if the Spend stop read failed; unknown if the counter update failed. | The Owner. |
| Something went wrong | "The answer took too long and was stopped. Try again." | The answer did not finish within the API deadline (about 21 seconds, [Limits on the question path](question-path-reference.md#limits-on-the-question-path)). This error shows no age line and no warnings. | Try again. | API | Yes | The Owner, if it is frequent. |
| Something went wrong | "Backstage could not reach HIBA. Try again in a few minutes." | The plugin could not reach the API, or the API returned non-JSON. | Try again in a few minutes. | Plugin | No when unreachable; yes if the API ran. | The Owner or Backstage owner (`askHiba.apiBaseUrl` or network). |
| Something went wrong | "HIBA did not answer in time. Try again." | The plugin timeout (`askHiba.timeoutMs`) is lower than the browser's 35-second wait and the API took longer. | Try again. | Plugin | Yes: the API keeps running. | The Owner or Backstage owner (raise `askHiba.timeoutMs`). |
| Something went wrong | "Couldn't connect to HIBA. Check your connection and try again." | The browser lost the connection, or could not read the reply. | Check your connection and try again. | Browser | Unknown | The Owner, if it repeats. |
| Something went wrong | "Request failed with status N" | The browser received an unexpected status with no message (such as HTTP 500). | Try again shortly. | Browser | Unknown | The Owner, if it repeats. |
| Couldn't answer that | "That question could not be processed. Try rephrasing it." | Search or the model rejected the request as invalid. | Ask again with different phrasing. | API | Yes | The Developer, if normal questions get it. |
| Couldn't answer that | "text exceeds 4000 characters", "missing required field: text", "invalid JSON body" or "body must be a JSON object" | The question is longer than 4,000 characters, or the body is not a valid request. The chat box cannot send empty text, so the other 3 are rare. The chat box sets no limit, so you learn this only after you send. | Shorten the question. | API | No | Nobody. |
| Couldn't answer that | "content-type must be application/json", or "browser origin is not allowed" | The API rejected the request format or origin (points to a changed setup when seen in Backstage). | Report it. | API | No | The Developer or the Owner. |
| Access refused | "HIBA refused this request. If you use Backstage, sign in again." | Your Backstage sign-in ended or the host refused the request. | Sign in to Backstage again. Report it if it stays. | Backstage | No | The Backstage owner. |
| Request stopped | "No response after 35 seconds, so the request was stopped. The service is busy. Try again." | No response arrived within 35 seconds. | Try again. | Browser | Yes when the question reached the API. | The Owner, if it is frequent. |
| Request stopped | "Request cancelled." | You selected Stop while the question was running. | Ask again if you still need the answer. | Browser | Yes when the question reached the API. | Nobody. |

Selecting "New conversation" while a question runs also cancels the request and clears the conversation, so no error box shows. Errors raised after the index status read still show the age line and warnings underneath, except the timeout error; errors from the browser, plugin or API request checks show none.

Every question that passes the cost guard (after the index status read) uses 1 unit of the Daily question cap, whether it ends in an answer, a Refusal, a Guardrail block or a later fault. A busy response from the Backstage or API Gateway limit, a daily cap stop and a Spend stop use no unit. A gateway error or timeout after the API ran counts when the question had passed the cost guard.

### Screenshots of errors

??? example "Daily limit reached"

    <a href="../assets/chat-messages/error-daily-limit-crop.png"><img src="../assets/chat-messages/error-daily-limit-crop.png" alt="Error box: &quot;Daily limit reached&quot;" style="width: 420px; max-width: 100%;"></a>

??? example "Paused: spending limit"

    <a href="../assets/chat-messages/error-spend-stop-crop.png"><img src="../assets/chat-messages/error-spend-stop-crop.png" alt="Error box: &quot;Paused: spending limit&quot;" style="width: 420px; max-width: 100%;"></a>

??? example "HIBA is busy"

    <a href="../assets/chat-messages/error-busy-crop.png"><img src="../assets/chat-messages/error-busy-crop.png" alt="Error box: &quot;HIBA is busy&quot;" style="width: 420px; max-width: 100%;"></a>

??? example "Something went wrong"

    <a href="../assets/chat-messages/error-something-went-wrong-crop.png"><img src="../assets/chat-messages/error-something-went-wrong-crop.png" alt="Error box: &quot;Something went wrong&quot;" style="width: 420px; max-width: 100%;"></a>

??? example "Couldn't answer that"

    <a href="../assets/chat-messages/error-couldnt-answer-that-crop.png"><img src="../assets/chat-messages/error-couldnt-answer-that-crop.png" alt="Error box: &quot;Couldn't answer that&quot;" style="width: 420px; max-width: 100%;"></a>

??? example "Access refused"

    <a href="../assets/chat-messages/error-access-refused-crop.png"><img src="../assets/chat-messages/error-access-refused-crop.png" alt="Error box: &quot;Access refused&quot;" style="width: 420px; max-width: 100%;"></a>

??? example "Request stopped"

    <a href="../assets/chat-messages/error-request-stopped-crop.png"><img src="../assets/chat-messages/error-request-stopped-crop.png" alt="Error box: &quot;Request stopped&quot;" style="width: 420px; max-width: 100%;"></a>
