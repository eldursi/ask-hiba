# Chat widget

In order to let employees ask HIBA questions from any page of Backstage, the documentation website, we built the chat as 2 Backstage plugins, a frontend plugin that draws the chat in the browser and a backend plugin that calls the HIBA API from the Backstage server. To see the wording of every reply, warning and error, and what makes each one show, read [Chat messages and when they show](chat-messages.md).

## The frontend and backend plugins

Backstage loads a plugin in 2 halves, one in the browser and one in its Node.js backend, and we follow that convention with 2 packages. The backend half is needed because the browser must not hold the API URL or, in `secret-header` mode (the API protection mode in which the API accepts only requests that carry a shared secret), the shared secret, and because the questions are limited per user on the server.

- The frontend plugin is the chat itself. It holds the HTTP client, the view-model (the code that turns an API reply into the text the reader sees) and the React components. The view-model tests need no browser.
- The backend plugin runs inside the Backstage backend. The browser calls it, and it calls the HIBA API.

We do not use UI kits such as shadcn inside Backstage. Backstage renders plugins in its Material UI theme, and shadcn (Tailwind and Radix) would conflict with the host's styling and build.

In order to get the plugins into a Backstage host, we keep all the chat code in the frontend plugin. Because the chat code lives in the frontend plugin and needs no extra package, we have nothing further to copy into the plugin's tarball (the .tgz file that npm installs). While the API still changes, the source stays in this repository, and the pack check, a script we run, packs both plugins as tarballs and installs each one alone into a Backstage host. Copying them into the Backstage repository is a documented install step. When the API is stable, we move them there once, or publish them to the company npm registry.

| What | Where |
|---|---|
| Frontend plugin | `frontend/packages/backstage-plugin-rag` (`@internal/plugin-rag`); chat code in `src/chat/` |
| Backend plugin | `frontend/packages/backstage-plugin-rag-backend` (`@internal/plugin-rag-backend`); all of it in `src/router.ts` |
| Pack check | `pnpm run pack:check` (`frontend/scripts/verify-plugin-portability.mjs`) |
| Install guide, including the copy step | `frontend/packages/backstage-plugin-rag/README.md`, section 2b |

## Why the backend plugin exists

The backend plugin does the work that the browser cannot do or must not do. Most of it applies in the default API protection mode `none`, and the secret handling applies only in mode `secret-header`.

In both modes, the plugin does 5 things:

1. It calls the API from server to server. In production we list no browser origin as allowed, so the API accepts no call made straight from a browser page. The frontend plugin talks only to its own Backstage backend, and the API URL never reaches the code the browser loads.
2. It checks the Backstage sign-in. Only a signed-in user gets through. The plugin builds new headers, so nothing the browser sent reaches the API, including its `Origin`, `Cookie` and `Authorization` headers.
3. It limits questions on `/query`. Each user has a limit on questions in flight and on questions a minute, and all users together have a limit on questions in flight that is below the reserved slots, the number of copies of the query Lambda (the function that answers questions) that we let run at once. Therefore one user with several tabs cannot take all of them, and some slots stay free for other callers. The [architecture reference](architecture.md#limits-on-the-question-path) gives the values. Over a limit, the plugin answers 429 with `Retry-After: 5`. The counts live in memory, per backend process.
4. It retries once when API Gateway, the AWS service in front of the API, reports a throttle. When all reserved slots are busy, API Gateway answers 500 with its own body, and the query Lambda never ran, so nothing counted the question against the daily question limit. The plugin waits 1 to 2 seconds and tries again. A second throttle answer becomes 503 with `Retry-After: 5`.
5. It aborts the API call when the browser tab closes. API Gateway does not stop a Lambda that already runs, so the question keeps counting in the limit on questions in flight across all users for 30 seconds (`LAMBDA_MAY_RUN_MS`, in the table below). The plugin also stops waiting at its deadline.

When the API requires a shared secret (mode `secret-header`), the plugin does 2 more things. It adds the secret, which must stay on the Backstage server, because a secret inside the code the browser loads is public. The plugin also sends a hashed user id, and the API trusts it and binds each conversation to that user. In mode `none` the plugin still sends the hashed user id, but the API binds nothing to it. In that mode the API has no authentication, and anyone with its URL can call it; [Architecture](architecture.md#api-protection-modes) explains both modes.

| What | Where |
|---|---|
| Sign-in check | `httpAuth.credentials(req, { allow: ['user'] })` in `router.ts` |
| Limits (the values are in the [architecture reference](architecture.md#limits-on-the-question-path)) | `MAX_IN_FLIGHT_PER_USER`, `BUCKET_BURST`, `BUCKET_REFILL_PER_MS`, `MAX_IN_FLIGHT_TOTAL`, `RETRY_AFTER_SECONDS`, `createQueryLimiter` |
| Slot kept after a closed tab or timeout | `LAMBDA_MAY_RUN_MS` (30 s) |
| Throttle retry | `GATEWAY_THROTTLE_BODY`, `THROTTLE_RETRY_MIN_MS`, `THROTTLE_RETRY_JITTER_MS` |
| Deadline | `rag.timeoutMs`, default `DEFAULT_TIMEOUT_MS` |
| Headers sent | `x-rag-user` (SHA-256 of the user entity ref), `x-rag-session-id` on `/query` only, `x-rag-shared-secret` when `rag.sharedSecret` is set |
| Production origins | `allowedOrigins: []` in `deployment/production.json` |

## Layout

The chat appears in one place, a global widget on every Backstage page, and there is no full chat page. The widget is a floating button that opens a panel from the right.

- The host mounts the widget in its app file, right after the Backstage component that shows signal notifications (`<SignalsDisplay />`).
- A Material UI v4 floating action button (a "Fab") sits at the bottom right, 24 px from both edges.
- The button opens a right-anchored, modal drawer. Its header holds the title "HIBA", a "New conversation" button once a turn exists, and a close button.
- The panel body is a chat thread. The thread scrolls, and the question box stays at the bottom.
- The drawer stays mounted when it closes, so the answer stays, and so does a request that still runs.
- No global keyboard shortcut opens the panel.

On a screen 600 px or wider, the panel is 420 px wide and the page stays visible behind a dimmed backdrop. Below 600 px (the Material UI `sm` breakpoint), the panel fills the screen.

??? example "Widget layout"

    ```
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

The layers stack by the Material UI v4 theme z-index values. The button sits above the page, the open drawer covers the button, and Backstage alerts and snackbars show above the open panel. A snackbar at the bottom right can cover the button for a few seconds. This is an accepted risk because the cover lasts only a few seconds.

| Layer | z-index (Material UI v4 default) |
|---|---|
| Floating button | `zIndex.speedDial` (1050) |
| Drawer and backdrop | `zIndex.modal` (1300) |
| `AlertDisplay` and snackbars | `zIndex.snackbar` (1400) |

| What | Where |
|---|---|
| Widget | `RagChatWidget`, rendering `<RagChat>` |
| Host mount | `packages/app/src/App.tsx` in the Backstage host |
| Chat thread layout | [D-271](../decision-log.md#d-271) |
| No full page | [D-242](../decision-log.md#d-242) |

## Light and dark theme

The chat takes its colours from the Backstage theme, so it matches both light and dark mode. A theme bridge reads the Material UI v4 theme and sets the chat's own CSS custom properties (named style values) on the chat, and its wrapper carries the theme type.

| `--rag-chat-*` property | Material UI v4 theme value |
|---|---|
| `bg` | `palette.background.paper` |
| `fg` | `palette.text.primary` |
| `muted` | `palette.text.secondary` |
| `border` | `palette.divider` |
| `surface` | `palette.background.default` |
| `accent` | `palette.primary.main` |
| `accent-fg` | `palette.primary.contrastText` |
| `refusal-bg`, `refusal-border`, `refusal-fg` | from `palette.warning.main`: bg `lighten(main, 0.9)` (dark theme: `darken(main, 0.9)`), border `main`, fg `darken(main, 0.6)` (dark theme: `lighten(main, 0.6)`), the Material UI v4 Alert formula |
| `error-bg`, `error-border`, `error-fg` | the same formula from `palette.error.main` |
| `focus-ring` | `palette.primary.main` |
| `radius` | `shape.borderRadius` in px |
| `font` | `typography.fontFamily` |

Contrast is how well text stands out from its background. In both themes, the chat must meet 2 rules:

1. Every text colour must meet WCAG AA, a 4.5:1 contrast, on the colour behind it. The table below lists the pairs.
2. The focus ring and control borders must meet 3:1 against the surface (WCAG 1.4.11).

| Text colour | Background |
|---|---|
| `fg` | `bg` and `surface` |
| `muted` | `bg` |
| `accent` (citation links) | `bg` |
| `accent-fg` | `accent` |
| `refusal-fg` | `refusal-bg` |
| `error-fg` | `error-bg` |

A test checks only the refusal and error text at 4.5:1, in the Material UI v4 default light and dark themes. The other pairs and the 3:1 rule have no test.

| What | Where |
|---|---|
| Theme bridge | `ThemedRagChat` (`useTheme()`, `style` prop on `RagChat`, `data-theme` from `theme.palette.type`) |
| Contrast test | `test/ThemedRagChat.test.tsx` |

## How the chat behaves

The chat shows a thread of turns, then the pending question while a request runs. The view-model owns all wording, and the components only draw what it gives them.

### Before a question

An empty thread shows a heading, "Ask a question about the internal docs", and a line on what the docs cover, with no example questions. The question box has the hidden label "Ask a question" and the placeholder "Ask about the internal docs", which becomes "Ask a follow-up" after the first turn. It starts 1 row high and grows with the text up to 9rem. The "Ask" button stays disabled while the box is empty or holds only spaces. Under the box, a hint says "Answers can be wrong: check the source."

### While a question runs

When the reader sends a question, the box clears and the question shows as a bubble with a "Thinking…" indicator. While the request runs, the box is read-only, not disabled, so focus stays in it, "Stop" replaces "Ask", and the thread scrolls to the bottom. When the answer arrives, the top of the new turn scrolls to the top of the thread. If the request fails, the question goes back in the box.

### An answer

From top to bottom, an answer has these parts:

- The answer body renders as Markdown with no box around it.
- Each `[n]` marker becomes a small numbered link to source n. The linking runs on parsed text only, never inside code or inside an existing link, and only for a source with an http(s) URL.
- Below the body, an ordered list labelled "Citations" shows a small chip for each source, with its number and its title, which links to the page in a new tab. When the source has a date, the chip also shows "updated" and the date in the reader's locale.
- An action row then holds "Copy answer", which changes to "Copied" or "Copy failed", the 2 feedback buttons and the index age line, which shows how old the indexed docs are. When the reply carries an index warning, the age line shows an amber dot.

The answer view has no related links, because the API response has no `related` field.

Each question stays above its answer, so the thread shows the whole conversation. "New conversation" stops a request in flight, forgets the turns and the session, and moves focus to the box.

### A Refusal, a warning or an error

A Refusal, the reply HIBA gives when it has no grounded answer, shows in a box with the refusal colours and a left border, and it has no citations. It still shows the feedback buttons and the age line. Each index warning is a notice in the refusal colours under the age line, and the answer above it still shows. An error replaces the reply with a single shared error box in the error colours, with a bold title chosen by the kind of error. [Chat messages](chat-messages.md) lists every title, sentence and cause.

### Feedback

The reader can rate an answer with 2 buttons. "This answer was helpful" sends a thumbs-up at once. "Report a problem with this answer" opens a form, which scrolls into view and holds these parts:

- an optional category, as 4 toggle chips: "Not factually correct", "Outdated", "Missing source" and "Other". A second click clears a chip.
- an optional comment box;
- the buttons "Send report" and "Cancel".

On success the chat shows "Thanks, reported." and moves focus to it once, and Cancel returns focus to the report button. On failure, focus stays on "Send report" for a retry. While a report sends, the buttons are marked disabled for assistive technology but keep focus.
When a reader sends a thumbs-down, the feedback path emails the ops topic, the SNS topic that emails the alert address.

| What | Where |
|---|---|
| View-model | `src/chat/answer-view-model.ts`: `toAnswerView`, `toErrorView`, `toIndexView`, `errorTone`, the wording constants `EMPTY_STATE`, `COMPOSER`, `FEEDBACK`, `COPY_BUTTON`, `WIDGET` |
| Marker links | remark plugin `citationLinker` in `answer-view-model.ts` |
| Loading state | `useRagConversation().loading`, built on `useRagQuery` (`src/chat/hooks.ts`) |
| Turns | `useRagConversation().conversation.turns` |
| Box growth | CSS `field-sizing: content`, with a `scrollHeight` fallback |
| No related links | [ADR-0024](../adr/0024-the-application-keeps-its-data-in-3-dynamodb-tables.md) |
| Feedback email | [D-270](../decision-log.md#d-270) |

## Keyboard and screen reader

The panel can be used with the keyboard alone, and a screen reader hears each result once. Focus lands in the question box when the panel opens, and it stays inside the panel while the panel is open.

The tab order in the open panel is:

1. "New conversation", once a turn exists, then the close button.
2. The thread, in reading order: marker links, citation chips, the copy button, the feedback buttons or the report form.
3. The question box.
4. "Ask", skipped while disabled, or "Stop" while a request runs.

Enter, Cmd+Enter and Ctrl+Enter send the question, and Shift+Enter adds a line. Enter during IME composition does not send. Esc closes the panel and returns focus to the floating button, and a request in flight continues.

The thread itself does not announce changes. Instead, the pending bubble announces "Thinking…", and a hidden status line outside the thread then announces "Answer ready" or "No answer found". An error box reads itself. A marker link is named "Source n", and the chip number is read aloud, so "[1]" in the text maps to chip 1.

| Element | Role and label |
|---|---|
| Floating button | `aria-label="HIBA"`, `aria-expanded`, `aria-controls` set to the panel id |
| Close button | `aria-label="Close HIBA"` |
| Panel | `role="dialog"`, `aria-modal="true"`, `aria-labelledby` set to the title id |
| Thread | no `aria-live` |
| Pending bubble, hidden status line, index warnings, copy result, feedback confirmation | `role="status"` |
| Error box, feedback failure | `role="alert"` |
| Refusal box | no role |
| Feedback buttons while sending | `aria-disabled` |
| Send key check | `isSubmitKey` |

## Continuing a conversation

A reader can ask a follow-up, such as "and for production?", in the same thread. The memory lives on the server, and the chat keeps only what it needs to show the thread.

The first answer returns a session id, and the chat sends it back with the next question. The API stores the last turns of each session, and rewrites a follow-up into a standalone question for retrieval. Turn text is personal data, and [Personal data and retention](data-flow-inventory.md) says how long it stays.

In the browser, the chat keeps the turns and the session id in memory only. A page reload starts a new conversation, and nothing goes into browser storage, because questions can hold personal data. The backend plugin forwards the session id on `/query` only and never logs it.

In mode `secret-header`, the API binds a session to the signed-in user, so another user's session id starts a new conversation. In mode `none`, the API cannot tell users apart, so whoever holds a session id can continue that conversation. The chat needs no change between the modes, because it sends back what it got.

Every turn counts as a question against the daily question limit, and every answer still passes the Answer policy, the single check before release, which includes the grounding check.

| What | Where |
|---|---|
| Session header | `x-rag-session-id` |
| Conversation model and hook | `src/chat/conversation.ts`, `useRagConversation` in `src/chat/hooks.ts` |
| Server store | `ConversationTable`, setting `conversationWindowTurns` |

## Outstanding checks and limits

In order to show what we have not yet checked, we list the checks and limits that remain outstanding for the chat:

1. Backstage themes other than the Material UI v4 defaults are not checked for contrast in a host.
2. When we reach the daily question limit or the Spend stop (the item that refuses every question after the monthly budget is used up), the chat shows the red error box, although these are not faults.
3. The client stops waiting at its own deadline and the backend plugin at `rag.timeoutMs`. Both default to the same value, so the reader usually sees "Request stopped" and not the plugin's timeout sentence.
4. A browser network failure shows the raw cause, for example "Failed to fetch".
5. "Thanks, reported." also shows after a thumbs-up, which reports nothing.
6. The z-order, `SignalsDisplay`, and a bottom navigation bar below 600 px are not checked in a host. The 24 px inset can put the button on such a bar.
7. The chat is checked in Chromium only (light, dark, 420 and 360 px). Firefox, WebKit and a screen reader are not checked.
