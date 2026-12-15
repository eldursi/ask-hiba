# Ask the docs in Backstage: UX design

This page describes the built behaviour. Section 5 lists what is not built or not checked in a host.

## 1. Purpose and scope

This document says how the RAG chat looks and behaves inside the company Backstage app. RAG means retrieval-augmented generation: the system finds passages in company documents, then writes an answer from them.

The chat appears in 1 place, the global widget `RagChatWidget`. It is a floating button and a slide-in panel on every page, and the panel shows `<RagChat>` from the plugin's `src/chat/` folder. There is no full page (D-242).

The view-model (`toAnswerView` and `toErrorView` in `src/chat/answer-view.ts`) turns an API reply into the text the reader sees. It owns all wording. The components only draw what it gives them. This design adds no field that the view-model does not already offer.

## 2. Layout

### 2.1 Floating button and panel

- The host mounts `RagChatWidget` in `packages/app/src/App.tsx`, right after `<SignalsDisplay />`.
- A MUI v4 `Fab` sits fixed at the bottom right, 24 px from both edges.
- The Fab opens a right-anchored MUI `Drawer` (variant `temporary`, so it is modal).
- The panel header holds the title "Ask the docs", a "New conversation" `IconButton` (shown once a turn exists) and a close `IconButton`.
- The panel body holds `<RagChat>` as a chat thread (D-271): the thread scrolls, and the question box is pinned at the bottom.
- The Drawer uses `keepMounted`. If the reader closes the panel, the answer stays, and so does any request that is still running.
- No global keyboard shortcut opens the panel.

On a desktop screen (600 px and wider), the panel is 420 px wide on the right. The page stays visible behind the backdrop (the dimmed layer).

```
+---------------------------------------------+---------------------+
| Backstage sidebar | page content (dimmed)   | Ask the docs  [+][x]|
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

On a 390 px screen (below the MUI `sm` breakpoint, 600 px), the panel is `100vw`, so it fills the screen.

```
+----------------------------+
| Ask the docs         [+][x]|
|----------------------------|
| thread: questions, answers |
| (thread scrolls)           |
|----------------------------|
| [question box       ][Ask] |
+---------- 390 px ----------+
```

### 2.2 Z-order

The z-index decides which layer sits on top. The plugin uses the MUI v4 theme values, and the table shows the MUI v4 defaults.

| Layer | z-index | Result |
|---|---|---|
| Fab | `zIndex.speedDial` (1050) | Above page content and app bar shadow, below the Drawer |
| Drawer and backdrop | `zIndex.modal` (1300) | Covers the Fab while open |
| `AlertDisplay` and notification snackbars | `zIndex.snackbar` (1400) | Show above the open panel |

`AlertDisplay` sits at the top, so it does not cover the Fab. A snackbar (a short pop-up message) at the bottom right can cover the Fab for a few seconds, and the design accepts this.

### 2.3 Light and dark theme

A theme bridge is a small piece of code that copies the Backstage colors into the chat. It reads MUI v4 `useTheme()` and sets the `--rag-chat-*` CSS custom properties (named style values) through the `style` prop on `RagChat`. Its wrapper carries `data-theme` from `theme.palette.type`.

| `--rag-chat-*` token | MUI v4 theme value |
|---|---|
| `bg` | `palette.background.paper` |
| `fg` | `palette.text.primary` |
| `muted` | `palette.text.secondary` |
| `border` | `palette.divider` |
| `surface` | `palette.background.default` |
| `accent` | `palette.primary.main` |
| `accent-fg` | `palette.primary.contrastText` |
| `refusal-bg`, `refusal-border`, `refusal-fg` | from `palette.warning.main`: bg = `lighten(main, 0.9)` (dark theme: `darken(main, 0.9)`), border = `main`, fg = `darken(main, 0.6)` (dark theme: `lighten(main, 0.6)`), the MUI v4 Alert formula |
| `error-bg`, `error-border`, `error-fg` | the same formula from `palette.error.main` |
| `focus-ring` | `palette.primary.main` |
| `radius` | `shape.borderRadius` in px |
| `font` | `typography.fontFamily` |

Contrast is how well text stands out from its background. In both themes, the chat must meet these rules:

1. Text must meet WCAG AA (an accessibility standard), 4.5:1, on the surface behind it. Check `fg` on `bg` and `surface`,
   `muted` on `bg`, `accent` (citation links) on `bg`, `accent-fg` on `accent`,
   `refusal-fg` on `refusal-bg`, and `error-fg` on `error-bg`.
2. The focus ring and control borders must meet 3:1 against the surface (WCAG 1.4.11).
3. `test/ThemedRagChat.test.tsx` checks the refusal and error text at 4.5:1 in the MUI v4 default light and dark themes.

## 3. States

`RagChat` shows a thread of turns, then the pending question while a request runs. Each subsection names the field that decides what shows. All wording comes from `answer-view.ts` (`EMPTY_STATE`, `COMPOSER`, `FEEDBACK`, `COPY_BUTTON`, `WIDGET`).

### 3.1 Idle

- An empty thread shows `EMPTY_STATE`: "Ask a question about the internal docs" and 1 line on what the docs cover. No example questions (D-271).
- The question box has the hidden label "Ask a question" and the placeholder "Ask about the internal docs" ("Ask a follow-up" after the first turn). It starts 1 row high and grows with the text up to 9rem (CSS `field-sizing: content`, with a `scrollHeight` fallback where the browser lacks it).
- The icon button "Ask" is disabled while the box is empty or holds only spaces. Under the box: "Answers can be wrong: check the source."
- Driven by: `RagChat` local state. No view-model field.

### 3.2 Asking

- The box clears on send, and the question shows as a bubble with a "Thinking…" indicator. A failed request puts the question back in the box.
- The box becomes `readOnly`, not disabled, so focus stays in it.
- "Stop" replaces "Ask". Stop keeps focus in the box.
- The thread scrolls to the bottom while a request runs. When the answer arrives, the top of the new turn scrolls to the top of the thread.
- Driven by: `useRagConversation().loading` (it builds on `useRagQuery`).

### 3.3 Answer with citations

Driven by: `toAnswerView(answer)` with `kind: 'answer'`.

1. Body: `view.body` as Markdown, with no box around it. A `[n]` marker becomes a small numbered link to source n.
   The remark plugin `citationLinker` (`answer-view.ts`) links markers in parsed text only, never in code or in
   existing links, and only for a source with an http(s) URL.
2. Citations: an ordered list labelled "Citations" of small chips. Each chip shows the number `CitationView.index`
   and the `label` (a link in a new tab when `href` is set), nothing else.
3. Action row: "Copy answer" (it changes to "Copied" or "Copy failed", also for a screen reader), the feedback
   buttons (section 3.12) and the index age, for example "Docs last refreshed 3 hours ago". A stale or partial
   index gives the age an amber dot.

Each question stays above its answer, so the thread shows the whole conversation. "New conversation" in the panel header stops any request in flight, forgets the turns and the session, and focuses the box.

Driven by: `useRagConversation().conversation.turns`.

### 3.4 Related links

The answer view has no related links. The API response has no `related` field (ADR-0024).

### 3.5 Refusal

- Driven by: `toAnswerView(answer)` with `kind: 'refusal'`.
- Title: "Couldn't find an answer". When the answer equals `GUARDRAIL_BLOCK_TEXT` ("I can't help with this request."), the title is "Outside what I can answer" (`answer-view.ts`).
- Body: the API's sentence, or "This question could not be answered from the docs."
- A "not found" refusal adds the hint "Try other words, or name the project or space." A guardrail block does not.
- The box uses the `refusal-*` tokens and a left border. It shows no citations.
- It shows the feedback control and the index age when present.

### 3.6 Stale or partial index

- Driven by: `IndexView.warnings`, on an answer, a Refusal or an error.
- `stale`: "These docs may be out of date. Recent edits could be missing."
- `partial`: "Some docs could not be refreshed."
- `updatedAt` null: the age line reads "Docs not refreshed yet".
- Each warning is a `refusal-*` notice under the age line. The answer still shows.

Sections 3.7 to 3.11 share 1 error box. It has `role="alert"`, the `error-*` tokens and a bold title.

### 3.7 Daily cap reached, or service paused

- Daily cap: `toErrorView(error)`, tone `budget` (`cost/over-cap`, HTTP 429). Title: "Daily limit reached".
- Spend stop: tone `paused` (`cost/spend-stop`, HTTP 429). Title: "Paused: spending limit". It stays on until an Owner resets it.
- Message: the API's sentence, shown as sent.

### 3.8 Service busy

- Busy: kind `request/rate-limited` has tone `paused` too, but the title "Ask the docs is busy". It comes from
  a limit of the backend plugin (429 with `Retry-After: 5`), a second gateway 500 (503), the API
  Gateway stage throttle (429), or any 429, 502, 503 or 504 whose JSON body has no `error` field. Message: the
  sentence sent, or "Ask the docs is busy. Try again in N seconds." from `Retry-After` (else "a few seconds").
  These 429s are not the daily cap.
- `ErrorView.index` adds the index line and warnings when the error body has `index`.

### 3.9 Backend error

- Driven by: `toErrorView(error)`, tone `broken`. Title: "Something went wrong".
- Message: the API's sentence. The backend plugin adds 2 of its own:
  - API unreachable or non-JSON (502): "Backstage could not reach Ask the docs. Try again in a few minutes."
  - No answer within `rag.timeoutMs` (504): "Ask the docs did not answer in time. Try again."
- Tone `rejected` (`request/malformed`, `request/unsupported-media-type`, `request/disallowed-origin`, `retrieval/invalid-query`): title "Couldn't answer that". `request/forbidden` is tone `blocked` (section 3.11).

### 3.10 Client timeout and Stop

- Driven by: `toErrorView(error)`, tone `stopped`. Title: "Request stopped".
- Timeout: "No response after 35 seconds, so the request was stopped. The service may be busy — please try again."
- Stop: "Request cancelled."

### 3.11 Access refused (401 and 403)

- Driven by: `toErrorView(error)`, kind `not_allowed`, tone `blocked`.
- A 401 or 403 with no `{error: string}` body maps here. Backstage's own 401 body fits this case.
- The API's own 403 `request/forbidden` (mode `secret-header`, ADR-0020) also has tone `blocked` (`errorTone` in `src/chat/types.ts`).
- Title: "Access refused".
- Message: "Ask the docs refused this request. If you use Backstage, sign in again." (`ragErrorMessage`, D-223).

### 3.12 Feedback

- 2 icon buttons: "This answer was helpful" sends `up` at once; "Report a problem with this answer" opens a form.
- The form: "Category (optional)" with 4 toggle chips ("Not factually correct", "Outdated", "Missing source", "Other"; a 2nd click clears), a comment box ("What went wrong? (optional)"), "Send report" (`down`) and "Cancel". The form scrolls into view when it opens.
- On success it shows "Thanks — reported" and moves focus to it once. Cancel returns focus to the report button.
- On failure it shows "Couldn't submit feedback. Please try again." (`role="alert"`), and focus stays on "Send report" for a retry. While sending, the buttons are `aria-disabled`, so focus is not lost.
- The wire payload does not change. A thumbs-down emails the ops topic through the Pipe (D-270).

## 4. Keyboard and screen reader

Tab order in the open panel:

1. "New conversation" (once a turn exists), then the close button.
2. The thread, in reading order: marker links, citation chips, copy, feedback buttons or the report form.
3. Question box (focus lands here when the panel opens).
4. "Ask" (skipped while disabled), or "Stop" while a request runs.

Keys:

- Enter, Cmd+Enter and Ctrl+Enter submit. Shift+Enter adds a line. Enter during IME composition does not submit (`isSubmitKey`).
- Esc closes the panel. Focus returns to the Fab. A request in flight continues.
- Focus stays inside the panel while it is open (MUI `Drawer` focus trap).

Roles and labels:

- Fab: `aria-label="Ask the docs"`, `aria-expanded`, `aria-controls` set to the panel id.
- Close button: `aria-label="Close Ask the docs"`.
- Panel: `role="dialog"`, `aria-modal="true"`, `aria-labelledby` set to the title id.
- Result region: no `aria-live`. The pending bubble announces "Thinking…" (`role="status"`). A visually hidden status line outside the thread then announces "Answer ready" or "No answer found"; an error box reads itself (`role="alert"`).
- Error box and feedback failure: `role="alert"`. Index warnings, the copy result and the feedback confirmation: `role="status"`. The refusal box has no role: the status line already says "No answer found".
- A marker link is named "Source n", and the chip number is read aloud, so "[1]" in the text maps to chip 1.


## 5. Not built or not checked

1. Backstage themes other than the MUI v4 defaults are not checked for contrast in a host.
2. Cap and pause are not faults, but they use the red `error-*` box.
3. Timeout race: the client stops waiting at `RAG_QUERY_TIMEOUT_MS` and the backend plugin at `rag.timeoutMs`.
   Both default to 35 s, so the reader usually sees "Request stopped" and not the 504 sentence.
4. A browser network failure (`network_error`) shows the raw cause, for example "Failed to fetch".
5. "Thanks — reported" also shows after a thumbs-up, which reports nothing.
6. The z-order, `SignalsDisplay`, and a bottom navigation bar below 600 px are not checked in a host:
   a 24 px inset can put the Fab on such a bar.
7. Checked in Chromium only (light, dark, 420 and 360 px). Firefox, WebKit and a screen reader are not checked.
