# Chat widget

In order to let employees ask HIBA questions from any page of Backstage, the documentation website, we built the chat as 2 Backstage plugins, a frontend plugin that renders the chat in the browser and a backend plugin that calls the HIBA API from the Backstage server. To see the wording of every reply, warning and error, and what makes each one show, read [Chat messages and when they show](chat-messages.md). To see the steps an employee takes in the chat, read [Ask a question](journey-employee.md).

## The frontend and backend plugins

Backstage loads a plugin in 2 halves, one in the browser and one in its Node.js backend, and we follow that convention with 2 packages. The backend half is needed because the browser must not hold the API URL or, in `secret-header` mode (the API protection mode in which the API accepts only requests that carry a shared secret), the shared secret, and because the questions are limited per user on the server.

- The frontend plugin is the chat itself. It holds the HTTP client, the view-model (the code that turns an API reply into the text the reader sees) and the React components. The view-model tests need no browser.
- The backend plugin runs inside the Backstage backend. The browser calls it, and it calls the HIBA API.

Backstage renders plugins in its Material UI v4 theme, so the chat is built from Material UI v4 components and styled with `makeStyles`.

The chat code lives in the frontend plugin and needs no extra package, so no further package has to be copied into the plugin's tarball (the .tgz file that npm installs). While the API still changes, the source stays in this repository. Copying the plugins into the Backstage repository is a documented install step. When the API is stable, we move the plugins there once, or publish them to the company npm registry.

| What | Where |
|---|---|
| Frontend plugin | `frontend/packages/backstage-plugin-rag` (`@internal/plugin-rag`); components in `src/components/`, code that renders nothing in `src/chat/` |
| Backend plugin | `frontend/packages/backstage-plugin-rag-backend` (`@internal/plugin-rag-backend`); the routes in `src/router.ts`, the limits in `src/limiter.ts` |

## Why the backend plugin exists

The backend plugin does the work that the browser cannot do or must not do. Most of it applies in the default API protection mode `none`, and 2 things apply only in mode `secret-header`: the shared secret and the binding of each conversation to the user.

In both modes, the plugin does 5 things:

1. It calls the API from server to server. In production we list no browser origin as allowed in `allowedOrigins`, so the API accepts no cross-origin call from a browser, and API Gateway, the AWS service in front of the API, has no CORS route. The frontend plugin talks only to its own Backstage backend, and the API URL never reaches the code the browser loads.
2. It checks the Backstage sign-in. Only a signed-in user gets through. The plugin builds new headers, so nothing the browser sent reaches the API, including its `Origin`, `Cookie` and `Authorization` headers.
3. It limits questions on `/query`. Each user has a limit on questions in flight and on questions a minute, and all users together have a limit on questions in flight that is below the reserved slots, the number of copies of the query Lambda (the function that answers questions) that we let run at once. Therefore one user with several tabs cannot take all of them, and some slots stay free for other callers. The [Question path reference](question-path-reference.md#limits-on-the-question-path) gives the values. Over a limit, the plugin answers 429 with `Retry-After: 5`. The counts live in memory, per backend process.
4. It retries once when API Gateway reports a throttle. When all reserved slots are busy, API Gateway answers 500 with its own body, and the query Lambda never ran, so nothing counted the question against the Daily question cap. The plugin waits 1 to 2 seconds and tries again. A second throttle answer becomes 503 with `Retry-After: 5`.
5. It aborts the API call when the browser tab closes. API Gateway does not stop a Lambda that already runs, so the question keeps counting in the plugin's limit on questions in flight across all users for 30 seconds. The plugin also stops waiting at its deadline.

When the API requires a shared secret (mode `secret-header`), the plugin does 2 more things. It adds the secret, which must stay on the Backstage server, because a secret inside the code the browser loads is public. The plugin also sends a hashed user id, and the API trusts it and binds each conversation to that user. [Answering](answering.md#api-protection-modes) explains both modes.

| What | Where |
|---|---|
| Sign-in check | `httpAuth.credentials(req, { allow: ['user'] })` in `router.ts` |
| Deadline | `rag.timeoutMs`, default `DEFAULT_TIMEOUT_MS` |
| Headers sent | `x-rag-user` (SHA-256 of the user entity ref), `x-rag-session-id` on `/query` only, `x-rag-shared-secret` when `rag.sharedSecret` is set |
| Production origins | `allowedOrigins: []` in `deployment/production.json` |

## Layout

The chat appears as a global widget on every Backstage page: a floating button that opens a right-anchored modal drawer.

- The drawer header holds the title "HIBA", a "New conversation" button once the conversation has a turn, and a close button; the conversation body scrolls while the question box stays at the bottom.
- The drawer stays mounted when closed so the conversation and any running request stay intact. No global keyboard shortcut opens the panel.

On a screen 600 px or wider, the panel is 420 px wide over a dimmed backdrop; below 600 px (`sm`), it fills the screen. Backstage alerts and snackbars stack above the drawer (a bottom-right snackbar can briefly cover the button; this is an accepted risk).

??? example "Widget layout"

    ```text
    +---------------------------------------------+---------------------+
    | Backstage sidebar | page content (dimmed)   | HIBA  [+][x]|
    |                   |                         |---------------------|
    |                   |                         |  [question 1 bubble]|
    |                   |                         | answer text [1] [2] |
    |                   |                         | (1) chip  (2) chip  |
    |                   |                         | copy  up  down  age |
    |                   |                         |  [question 2 bubble]|
    |                   |                         | (thread scrolls)    |
    |                   |                         |---------------------|
    |                   |                         | [question box][Ask] |
    |                   |                         | hint line           |
    +---------------------------------------------+------- 420 px ------+
    ```

## Light and dark theme

In order to follow light and dark mode with no extra setup, the chat takes its colours, spacing and fonts from the Backstage Material UI v4 theme through `makeStyles`. The warning and error boxes (`Notice`) take their colours from the theme's warning and error palettes with the formula of the Material UI v4 Alert, which differs between light and dark mode. The test `test/Notice.test.tsx` checks the text of both boxes at 4.5:1 (the WCAG AA text contrast) in the default light and dark themes. The other colour pairs, and the 3:1 contrast of focus rings and borders (WCAG 1.4.11), have no test.

## How the chat behaves

The chat shows a thread of questions, each with its answer, then the pending question while a request runs. The view-model owns all wording, and the components only render what it gives them.

### Before a question

An empty thread shows a heading, "Ask a question about the internal docs", and a line on what the docs cover, with no example questions. The question box has the hidden label "Ask a question" and the placeholder "Ask about the internal docs", which becomes "Ask a follow-up" after the first question. It starts 1 row high and grows with the text up to 6 rows. The "Ask" button stays disabled while the box is empty or holds only spaces. Under the box, a hint says "Answers can be wrong: check the source."

### While a question runs

When the reader sends a question, the box clears and the question shows as a bubble, with a small spinner and the text "Thinking…" under it. While the request runs, the box is read-only, not disabled, so focus stays in it, "Stop" replaces "Ask", and the thread scrolls to the bottom. When the answer arrives, the top of the new question scrolls to the top of the thread. If the request fails, the question goes back in the box.

### An answer

From top to bottom, an answer has these parts:

- The answer body renders as Markdown with no box around it.
- Each `[n]` marker becomes a small numbered link to source n. The linking runs on parsed text only, never inside code or inside an existing link, and only for a source with an http(s) URL. Only these links get the marker style; a link the answer text writes itself is drawn as a normal link, and a link that is not http(s) is drawn as plain text.
- Below the body, an ordered list labelled "Citations" shows a chip for each source, with its number in a circle and its title, which links to the page in a new tab. When the source has a date, the chip shows "updated" and the date in the reader's locale after the title.
- An action row then holds "Copy answer", which changes to "Copied" or "Copy failed", the 2 feedback buttons and the index age line, which shows how old the indexed docs are. When the index is stale or partial, the age line shows an amber dot.

Each question stays above its answer, so the panel shows the whole conversation. "New conversation" stops a request in flight, clears the conversation and moves focus to the box.

### A Refusal, a warning or an error

A Refusal, the reply HIBA gives when it has no grounded answer, shows in a box in the warning (amber) colours with a left border, and it has no citations. It still shows the feedback buttons and the age line. Each index warning (a stale or partial index) is a box in the same colours under the answer, and the answer above it still shows. An error replaces the reply with a single box with a bold title chosen by the kind of error. The box is amber for the daily question cap, the Spend stop, a busy service, Stop and the client deadline, and red for every other error. [Chat messages](chat-messages.md) lists every title, sentence and cause.

### Feedback

The reader can rate an answer with 2 buttons. "This answer was helpful" sends a thumbs-up at once. "Report a problem with this answer" opens a form, which scrolls into view and holds these parts:

- an optional category, as 4 toggle chips: "Not factually correct", "Outdated", "Missing source" and "Other". A second click clears a chip.
- an optional comment box with a visible label;
- the buttons "Send report" and "Cancel".

Clicking the report button again closes the form and keeps its draft for reopening. On success the chat shows "Thanks, reported." A failed send allows edits again, and focus stays on "Send report" for a retry. On success, focus moves once to the confirmation. Cancel returns focus to the report button.

When a reader sends a thumbs-down, the `FeedbackNotify` Pipe (an Amazon EventBridge Pipe that reads the DynamoDB stream of the feedback table) emails the ops topic.

## Keyboard and screen reader

The panel can be used with the keyboard alone, and a screen reader hears each result once. Focus lands in the question box when the panel opens, and it stays inside the panel while the panel is open.

The tab order in the open panel is:

1. "New conversation", once a question exists, then the close button.
2. The thread, in reading order: marker links, citation chips, the copy button, the feedback buttons or the report form.
3. The question box.
4. "Ask", skipped while disabled, or "Stop" while a request runs.

Enter, Cmd+Enter and Ctrl+Enter send the question, and Shift+Enter adds a line. Enter during IME composition does not send. Esc closes the panel and returns focus to the floating button, and a request in flight continues.

The conversation list itself does not announce changes; instead the pending bubble announces "Thinking…" and a hidden status line announces "Answer ready" or "No answer found". An error box announces itself, and each marker link maps `"Source n"` to citation chip `n`.

## Continuing a conversation

A reader can ask a follow-up (such as "and for production?") in the same conversation. The browser keeps only the visible turns and `sessionId` in memory (nothing goes into browser storage; reloading starts a new conversation). To see retention rules, read [Personal data and retention](data-flow-inventory.md).

| What | Where |
|---|---|
| Session header | `x-rag-session-id` |
| Conversation model and hook | `src/chat/conversation.ts`, `useRagConversation` in `src/chat/hooks.ts` |
| Server store | `ConversationTable`, setting `conversationWindowTurns` |

## Outstanding checks and limits

The chat has these outstanding checks and limits:

1. Backstage themes other than the Material UI v4 defaults are not checked for contrast in a host.
2. The client stops waiting at its own deadline and the backend plugin at `rag.timeoutMs`. Both default to the same value, so the reader usually sees "Request stopped" and not the plugin's timeout sentence.
3. "Thanks, reported." also shows after a thumbs-up, which reports nothing.
4. The z-order, `SignalsDisplay`, and a bottom navigation bar below 600 px are not checked in a host. The 24 px inset can put the button on such a bar.
5. The chat is checked in Chromium only (light, dark, 420 and 360 px). Firefox, WebKit and a screen reader are not checked.
