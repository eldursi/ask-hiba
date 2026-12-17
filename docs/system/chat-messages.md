# Chat messages and when they show

This page lists every message the HIBA chat in Backstage can show, what makes it show, and what to do about it. It is for employees who use the chat, the owner and the people who support it.

The chat shows 3 kinds of message:

- A **reply**: an answer with its sources, or a refusal that says why there is no answer.
- A **warning under a reply**: a line about how old the indexed docs are, with a warning when they can be out of date or incomplete. The reply above it still shows.
- An **error instead of a reply**: a box with a bold title and 1 sentence. After an error, the question goes back into the box, so you can send it again.

## Replies

### Answer with citations

![An answer with numbered citations](../assets/chat-messages/answer.png)

- **What shows**: the answer text with numbered markers such as `[1]`, a row of numbered source chips under it, and an action row with "Copy answer", the feedback buttons and the age line.
- **When it shows**: the search found passages, the model wrote an answer that cites at least 1 of them, and the grounding check confirmed that the sources support the answer.
- **What to do**: open the cited sources to check the answer. Under the question box, the chat says "Answers can be wrong: check the source."

### Refusal: "Couldn't find an answer"

![A refusal titled "Couldn't find an answer"](../assets/chat-messages/refusal.png)

- **What shows**: the title "Couldn't find an answer", the sentence "I couldn't find an answer to this in the docs.", and the hint "Try other words, or name the project or space." It has no sources.
- **When it shows**: 1 of these is true:
    1. The search found no passages.
    2. The model wrote nothing, or cited none of the passages it was given.
    3. The grounding check found that the sources do not support the answer.
    4. The model's reply says it could not find the answer. The chat then shows the model's own sentence in place of the fixed one, still under the same title and hint.
- **What to do**: ask again with other words, or name the GitLab project or Confluence space. If you know the page exists, check that it is in a project or space set up for import, and tell the owner with "Report a problem".

### Guardrail block: "Outside what I can answer"

- **What shows**: the title "Outside what I can answer" and the sentence "I can't help with this request." It has no hint and no sources.
- **When it shows**: the content guardrail on the question blocked it. A guardrail is a filter that checks the question before the model answers it.
- **What to do**: ask a question about the internal docs. Other words for the same request get the same result.

A refusal and a guardrail block each show the feedback buttons and the age line, like an answer.

### Feedback

![The feedback row after a report was sent](../assets/chat-messages/report-sent.png)

- After the thumbs-up, or after "Send report" in the report form, the chat shows "Thanks, reported."
- If the feedback cannot be saved, the chat shows "Couldn't submit feedback. Please try again." Send it again. The answer above does not change either way.

## Warnings and the age line

The API reads the index status before it answers each question. The index status is the last complete sync of each configured source: GitLab, Confluence, or both. A complete sync is an import whose indexing job finished. The chat turns that status into an age line and up to 2 warnings. The same line shows under an answer, under a refusal, and under an error that came after the status read, such as "Daily limit reached".

![An answer with the out-of-date warning](../assets/chat-messages/out-of-date-warning.png)

### The age line

- **"Docs last refreshed N ago"**: N is the age of the oldest source, counted from when its last complete sync started reading that source. It reads "just now", then minutes, hours or days. The dot beside it is green without a warning and amber with one.
- **"Docs not refreshed yet"**: the age is unknown. This happens in 3 cases:
    1. At least 1 configured source has no complete sync yet. After a first deploy, this is true until every configured source finishes its first sync, even when the other source has finished.
    2. A source's sync record is unreadable or has an impossible time, for example a time in the future.
    3. The API could not read the index status. Answering goes on, and the audit record keeps the read failure.

An unknown age always comes with the out-of-date warning below.

### "These docs may be out of date. Recent edits could be missing."

- **When it shows**: on every reply while 1 of these is true:
    - The age is unknown (see "Docs not refreshed yet" above).
    - The oldest source's last complete sync started more than 48 hours ago. 48 hours is the default of the `indexWarnAfterHours` deployment setting.
- **After a first deploy**: until every configured source finishes its first complete sync, every reply shows this warning, answers and refusals alike. The age is the oldest source's age, and a source with no complete sync has no age, so 1 finished source is not enough.
- **Does the reply still show**: yes. The warning never blocks an answer.
- **When it clears**: on the next question after every configured source has a complete sync that started within the last 48 hours. Syncs run at 03:00 and 12:00 UTC; a sync that fails leaves the old record in place, so the warning stays until a later sync completes.
- **Who acts**: the owner. After a first deploy, the deployer runs the first sync of each source. Later, a freshness alarm reaches the owner after about 22 hours without a complete sync, before readers see this warning. The [Runbook](../RUNBOOK.md#index-age-and-sync-results) has the steps.

### "Some docs could not be refreshed."

- **When it shows**: on every reply while the last complete sync of at least 1 source is partial. A sync is partial when it completed but left something out:
    - It held back at least 1 document: the text is not valid UTF-8, the metadata file is malformed or too large, or the document could not be read in 3 runs. Answers leave a held-back document out.
    - It could not list at least 1 GitLab project or Confluence space. Answers use that project's or space's older text.
- **Does the reply still show**: yes.
- **When it clears**: after a later complete sync of that source leaves nothing out. An unreadable project or space and an unread document recover without an edit; invalid text or an oversized metadata file needs a fix at the source.
- **Who acts**: the owner, who gets an alarm. A content owner fixes the page when the cause is in the page.

Both warnings can show together.

## Errors

An error box replaces the reply. Its title says what kind of problem it is, and the message under it gives the detail. "Layer" says where the error comes from:

- **Browser**: the chat code in your browser.
- **Plugin**: the HIBA backend plugin inside Backstage, which signs you in and forwards the question.
- **API**: the HIBA API on AWS.

"Daily cap unit" says whether the question counts against the org-wide daily question cap. Every question that passes the cost check uses 1 unit, whatever happens after it. The cost check runs after the index status read and before the search.

| Title shown | Message | When it shows | Daily cap unit | What the reader does | Who fixes the cause |
|---|---|---|---|---|---|
| Daily limit reached | "HIBA has reached its daily question limit. It resets tomorrow." | API, `cost/over-cap`, HTTP 429. The org-wide count for today, by UTC date, has reached the `dailyCap` setting (default 40). | No | Ask again after 00:00 UTC. | The owner, if the cap is too low: the deployer changes `dailyCap`. |
| Paused: spending limit | "HIBA has reached its spending limit and is not answering right now." | API, `cost/spend-stop`, HTTP 429. The Spend stop is on: the budget watcher sets it at 100 % of the monthly budget, or the owner sets it by hand. It stays on until the owner resets it. | No | Wait; the owner announces when it is back. | The owner, after a cost review. |
| HIBA is busy | "You already have a question in progress. Wait for its answer, then ask again." | Plugin, `request/rate-limited`, HTTP 429. You have 1 question in flight already, for example in another tab. | No | Wait for the other answer. | Nobody: this limit is by design. |
| HIBA is busy | "You asked many questions in a short time. Wait a few seconds, then ask again." | Plugin, `request/rate-limited`, HTTP 429. You asked more than 5 questions in a burst; the allowance refills at 10 a minute. | No | Wait a few seconds. | Nobody: this limit is by design. |
| HIBA is busy | "HIBA is busy. Try again in a few seconds." | Plugin, `request/rate-limited`. HTTP 429 when 18 questions are in flight on that Backstage server. HTTP 503 when the API had no free slot on the first try and on 1 retry. | No | Wait a few seconds. | The owner, if it is frequent. |
| HIBA is busy | "HIBA is busy. Try again in N seconds." (or "in a few seconds") | Browser, from an HTTP 429, 502, 503 or 504 that carries no message: the API Gateway request limit (429), or a gateway error or timeout (502, 504). | 429: no. 502 or 504: yes, because the API ran. | Wait and ask again. | The owner, if it is frequent. |
| Something went wrong | "Something went wrong on our side and the question was not answered. Please try again shortly." | API, HTTP 502: `retrieval/backend-unavailable`, `retrieval/permanent`, `generation/backend-unavailable`, `generation/permanent`, `grounding/backend-unavailable`, `audit/backend-unavailable`, `serving/unexpected`. A search, model, grounding or audit call failed, or the code failed. A failed audit write also withholds a finished answer. | Yes | Try again shortly. If it repeats, report the time. | The owner; the developer for a code fault. |
| Something went wrong | Same as the row above | API, `cost/backend-unavailable`, HTTP 502. The cost check could not read the Spend stop or update the daily count. | No when the Spend stop read failed. Unknown when the count update failed: it can have counted. | Try again shortly. | The owner. |
| Something went wrong | "The answer took too long and was stopped. Try again." | API, `answering/timeout`, HTTP 504. The answer did not finish within the API's deadline of about 21 seconds. | Yes | Try again. | The owner, if it is frequent. |
| Something went wrong | "Backstage could not reach HIBA. Try again in a few minutes." | Plugin, `serving/unexpected`, HTTP 502. The plugin could not reach the API, or the API answered with something that is not JSON. | No when the API was unreachable. Yes when the API ran. | Try again in a few minutes. | The deployer: the plugin's `rag.apiBaseUrl` or the network between Backstage and AWS. |
| Something went wrong | "HIBA did not answer in time. Try again." | Plugin, `answering/timeout`, HTTP 504. Only when the Backstage host sets `rag.timeoutMs` below 35 seconds; otherwise the browser deadline comes first. | Yes: the API keeps running. | Try again. | The deployer: raise `rag.timeoutMs`. |
| Something went wrong | The browser's own text, such as "Failed to fetch", or "Request failed with status N" | Browser, `network_error` or `unknown_error`: the browser lost the connection, or a response had a status the chat does not expect and no message, such as an HTTP 500. A newer API error kind that this chat version does not know also shows here, with the API's message. | Unknown | Check your connection and try again. | The owner, if it repeats. |
| Couldn't answer that | "That question could not be processed. Try rephrasing it." | API, `retrieval/invalid-input` or `generation/invalid-input`, HTTP 502. The search or the model refused the request as invalid. | Yes | Ask with other words. | The developer, if normal questions get it. |
| Couldn't answer that | "text exceeds 4000 characters" | API, `request/malformed`, HTTP 400. The question is longer than 4000 characters. The chat box sets no limit. | No | Shorten the question. | Nobody. |
| Couldn't answer that | "content-type must be application/json", or "browser origin is not allowed" | API, `request/unsupported-media-type` (HTTP 415) or `request/disallowed-origin` (HTTP 403). The plugin never causes these, so through Backstage they point to a changed setup. | No | Report it. | The developer or the deployer. |
| Access refused | "HIBA refused this request. If you use Backstage, sign in again." | Plugin or Backstage, `not_allowed`, HTTP 401 or 403 with no message: your Backstage sign-in ended or Backstage refused the request. Also the API's own `request/forbidden` (HTTP 403) when it requires a shared secret and the plugin sent none or an old one. | No | Sign in to Backstage again. Report it if it stays. | The deployer, when the plugin's `rag.sharedSecret` is missing or old. |
| Request stopped | "No response after 35 seconds, so the request was stopped. The service is busy. Try again." | Browser, `timeout`. No response within 35 seconds. | Yes when the question reached the API: it keeps running. | Try again. | The owner, if it is frequent. |
| Request stopped | "Request cancelled." | Browser, `cancelled`. You selected Stop while the question was running. | Yes when the question reached the API: it keeps running. | Ask again if you still need the answer. | Nobody. |

"New conversation" while a question runs also stops the request, but it clears the thread, so no error box shows.

An error that comes after the index status read also shows the age line and its warnings under the error box. Errors from the plugin, from the browser and from the API's request checks show none.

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
