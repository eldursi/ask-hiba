# Chat messages and when they show

This page lists every message the HIBA chat in Backstage can show, what makes it show, and what to do about it. It is for employees who use the chat, the owner and the people who support it, and it is the only page that holds the wording of these messages.

The chat shows 3 kinds of message:

- A reply is an answer with its sources, or a refusal that says why there is no answer.
- A warning under a reply is a line about how old the indexed docs are, with a warning when they can be out of date or incomplete. The reply above it still shows.
- An error replaces the reply with a box that holds a bold title and 1 sentence. After an error, the question goes back into the box, so you can send it again.

## Replies

This section describes the 3 replies the chat can give, and the feedback line under them.

### Answer with citations

![An answer with numbered citations](../assets/chat-messages/answer.png)

The chat shows an answer when the search found passages, the model wrote an answer that cites at least 1 of them, and the grounding check confirmed that the sources support the answer.

The answer text carries numbered markers such as `[1]`, and a row of numbered source chips sits under it. Below that, an action row holds "Copy answer", the feedback buttons and the age line. Open the cited sources to check the answer: under the question box, the chat says "Answers can be wrong: check the source."

### Refusal: "Couldn't find an answer"

![A refusal titled "Couldn't find an answer"](../assets/chat-messages/refusal.png)

The chat refuses when 1 of these is true:

1. The search found no passages.
2. The model wrote nothing, or cited none of the passages it was given.
3. The grounding check found that the sources do not support the answer.
4. The model's reply says it could not find the answer.

The refusal shows the title "Couldn't find an answer", the sentence "I couldn't find an answer to this in the docs.", and the hint "Try other words, or name the project or space." It has no sources. In the fourth case, the chat shows the model's own sentence in place of the fixed one, still under the same title and hint. If a refusal arrives with no text at all, the chat shows "This question could not be answered from the docs."

Ask again with other words, or name the GitLab project or Confluence space. If you know the page exists, check that it is in a project or space set up for import, and tell the owner with "Report a problem".

### Guardrail block: "Outside what I can answer"

A guardrail is a filter that checks the question before the model answers it. When the content guardrail on the question blocks it, the chat shows the title "Outside what I can answer" and the sentence "I can't help with this request." It has no hint and no sources.

Ask a question about the internal docs instead. Other words for the same request get the same result.

A refusal and a guardrail block each show the feedback buttons and the age line, like an answer.

### Feedback

![The feedback row after a report was sent](../assets/chat-messages/report-sent.png)

After the thumbs-up, or after "Send report" in the report form, the chat shows "Thanks, reported." If the feedback cannot be saved, the chat shows "Couldn't submit feedback. Please try again." Then send it again. The answer above does not change either way.

## Warnings and the age line

This section explains the line under each reply that says how old the docs are, and the 2 warnings that can join it.

The API reads the index status before it answers each question. The index status is the last complete sync of each configured source: GitLab, Confluence, or both. A complete sync is an import whose indexing job finished. The chat turns that status into an age line and up to 2 warnings. The same line shows under an answer, under a refusal, and under an error that came after the status read, such as "Daily limit reached".

![An answer with the out-of-date warning](../assets/chat-messages/out-of-date-warning.png)

### The age line

The age line reads "Docs last refreshed N ago", where N is the age of the oldest source, counted from when its last complete sync started reading that source. It reads "just now", then minutes, hours or days. The dot beside it is green without a warning and amber with one.

The line reads "Docs not refreshed yet" when the age is unknown. This happens in 3 cases:

1. At least 1 configured source has no complete sync yet. After a first deploy, this is true until every configured source finishes its first sync, even when the other source has finished.
2. A source's sync record is unreadable or has an impossible time, for example a time in the future.
3. The API could not read the index status. Answering goes on, and the audit record keeps the read failure.

An unknown age always comes with the out-of-date warning below.

### "These docs may be out of date. Recent edits could be missing."

This warning shows on every reply while the age is unknown, or while the oldest source's last complete sync started more than 48 hours ago. 48 hours is the default of the `indexWarnAfterHours` deployment setting. The warning never blocks an answer, and the reply still shows.

After a first deploy, every reply shows this warning, answers and refusals alike, until every configured source finishes its first complete sync. The age is the oldest source's age, and a source with no complete sync has no age, so 1 finished source is not enough.

The warning clears on the next question after every configured source has a complete sync that started within the last 48 hours. Syncs run at 03:00 and 12:00 UTC. A sync that fails leaves the old record in place, so the warning stays until a later sync completes.

The owner acts on it. After a first deploy, the deployer runs the first sync of each source. Later, a freshness alarm reaches the owner after about 22 hours without a complete sync, before readers see this warning. The [runbook](../RUNBOOK.md#a-source-has-no-recent-complete-sync) has the steps.

### "Some docs could not be refreshed."

This warning shows on every reply while the last complete sync of at least 1 source is partial. A sync is partial when it completed but left something out:

- It held back at least 1 document, because the text is not valid UTF-8, the metadata file is malformed or too large, or the document could not be read in 3 runs. Answers leave a held-back document out.
- It could not list at least 1 GitLab project or Confluence space. Answers use that project's or space's older text.

The reply still shows. The warning clears after a later complete sync of that source leaves nothing out. An unreadable project or space and an unread document recover without an edit, while invalid text or an oversized metadata file needs a fix at the source.

The owner gets an alarm and acts on it. A content owner fixes the page when the cause is in the page.

Both warnings can show together.

## Errors

This section lists every error box, first in the words a reader sees and then with the technical detail that support people need.

An error box replaces the reply. Its title says what kind of problem it is, and the message under it gives the detail.

| Title shown | Message | When it shows | What the reader does |
|---|---|---|---|
| Daily limit reached | "HIBA has reached its daily question limit. It resets tomorrow." | The org-wide count for today, by UTC date, has reached the daily question cap. | Ask again after 00:00 UTC. |
| Paused: spending limit | "HIBA has reached its spending limit and is not answering right now." | The Spend stop is on: the budget watcher sets it at 100 % of the monthly budget, or the owner sets it by hand. It stays on until the owner resets it. | Wait. The owner announces when it is back. |
| HIBA is busy | "You already have a question in progress. Wait for its answer, then ask again." | You have 1 question in flight already, for example in another tab. | Wait for the other answer. |
| HIBA is busy | "You asked many questions in a short time. Wait a few seconds, then ask again." | You asked more than 5 questions in a burst. The allowance refills at 10 a minute. | Wait a few seconds. |
| HIBA is busy | "HIBA is busy. Try again in a few seconds." | 18 questions are in flight on that Backstage server, or the API had no free slot on the first try and on 1 retry. | Wait a few seconds. |
| HIBA is busy | "HIBA is busy. Try again in N seconds." (or "in a few seconds") | The API Gateway request limit, or a gateway error or timeout, returned no message. | Wait and ask again. |
| Something went wrong | "Something went wrong on our side and the question was not answered. Please try again shortly." | A search, model, grounding or audit call failed, or the code failed. A failed audit write also withholds a finished answer. | Try again shortly. If it repeats, report the time. |
| Something went wrong | Same as the row above | The cost check could not read the Spend stop or update the daily count. | Try again shortly. |
| Something went wrong | "The answer took too long and was stopped. Try again." | The answer did not finish within the API's deadline of about 21 seconds. | Try again. |
| Something went wrong | "Backstage could not reach HIBA. Try again in a few minutes." | The plugin could not reach the API, or the API answered with something that is not JSON. | Try again in a few minutes. |
| Something went wrong | "HIBA did not answer in time. Try again." | The Backstage host sets the plugin timeout below 35 seconds, and the API took longer. Otherwise the browser deadline comes first. | Try again. |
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

This table is for the people who support the chat. It names the layer that raised each error, its error kind and HTTP status, whether the question used a unit of the daily question cap, and who fixes the cause. The layer is 1 of 3:

- Browser: the chat code in your browser.
- Plugin: the HIBA backend plugin inside Backstage, which signs you in and forwards the question.
- API: the HIBA API on AWS.

| Title and message | Layer | Error kind and HTTP status | Daily cap unit | Who fixes the cause |
|---|---|---|---|---|
| Daily limit reached | API | `cost/over-cap`, 429. The cap is the `dailyCap` setting (default 40). | No | The owner, if the cap is too low: the deployer changes `dailyCap`. |
| Paused: spending limit | API | `cost/spend-stop`, 429 | No | The owner, after a cost review. |
| HIBA is busy: "already have a question in progress" | Plugin | `request/rate-limited`, 429 | No | Nobody: this limit is by design. |
| HIBA is busy: "many questions in a short time" | Plugin | `request/rate-limited`, 429 | No | Nobody: this limit is by design. |
| HIBA is busy: "Try again in a few seconds" | Plugin | `request/rate-limited`: 429 when 18 questions are in flight, 503 when the API had no free slot | No | The owner, if it is frequent. |
| HIBA is busy: "Try again in N seconds" | Browser | An HTTP 429, 502, 503 or 504 that carries no message: 429 from the API Gateway request limit, 502 or 504 from a gateway error or timeout | 429: no. 502 or 504: yes, because the API ran. | The owner, if it is frequent. |
| Something went wrong: "on our side" | API | 502: `retrieval/backend-unavailable`, `retrieval/permanent`, `generation/backend-unavailable`, `generation/permanent`, `grounding/backend-unavailable`, `audit/backend-unavailable`, `serving/unexpected` | Yes | The owner; the developer for a code fault. |
| Something went wrong: the cost check failed | API | `cost/backend-unavailable`, 502 | No when the Spend stop read failed. Unknown when the count update failed: it can have counted. | The owner. |
| Something went wrong: "took too long" | API | `answering/timeout`, 504 | Yes | The owner, if it is frequent. |
| Something went wrong: "could not reach HIBA" | Plugin | `serving/unexpected`, 502 | No when the API was unreachable. Yes when the API ran. | The deployer: the plugin's `rag.apiBaseUrl` or the network between Backstage and AWS. |
| Something went wrong: "did not answer in time" | Plugin | `answering/timeout`, 504, only when `rag.timeoutMs` is below 35 seconds | Yes: the API keeps running. | The deployer: raise `rag.timeoutMs`. |
| Something went wrong: the browser's own text | Browser | `network_error` or `unknown_error` | Unknown | The owner, if it repeats. |
| Couldn't answer that: "could not be processed" | API | `retrieval/invalid-input` or `generation/invalid-input`, 502 | Yes | The developer, if normal questions get it. |
| Couldn't answer that: "text exceeds 4000 characters" | API | `request/malformed`, 400 | No | Nobody. |
| Couldn't answer that: content type or origin | API | `request/unsupported-media-type` (415) or `request/disallowed-origin` (403) | No | The developer or the deployer. |
| Access refused | Plugin or Backstage, or API | `not_allowed`: 401 or 403 with no message. Also the API's own `request/forbidden` (403) | No | The deployer, when the plugin's `rag.sharedSecret` is missing or old. |
| Request stopped: "No response after 35 seconds" | Browser | `timeout` | Yes when the question reached the API: it keeps running. | The owner, if it is frequent. |
| Request stopped: "Request cancelled." | Browser | `cancelled` | Yes when the question reached the API: it keeps running. | Nobody. |

### How a question uses the daily cap

The daily question cap limits how many questions the system accepts each day, across the whole organisation. The cost check runs after the index status read and before the search, and every question that passes it uses 1 unit, whatever happens after it. Therefore a cited answer, a refusal and a guardrail block each use 1 unit, and so does a fault after the cost check. A busy response, a daily cap stop or a Spend stop does not use a unit.

### Screenshots of errors

![Error box: "Daily limit reached"](../assets/chat-messages/error-daily-limit.png)

![Error box: "Paused: spending limit"](../assets/chat-messages/error-spend-stop.png)

![Error box: "HIBA is busy"](../assets/chat-messages/error-busy.png)

![Error box: "Something went wrong"](../assets/chat-messages/error-something-went-wrong.png)

![Error box: "Couldn't answer that"](../assets/chat-messages/error-couldnt-answer-that.png)

![Error box: "Access refused"](../assets/chat-messages/error-access-refused.png)

![Error box: "Request stopped"](../assets/chat-messages/error-request-stopped.png)

## Related pages

- [Ask a question](journey-employee.md): how to use the chat.
- [Publish, change or remove a page](journey-content-owner.md): when a change in a source reaches answers.
- [Failure modes](failure-modes.md): every failure behind these messages and the alarm that detects it.
- [Runbook](../RUNBOOK.md): the owner's first action for each alarm.
