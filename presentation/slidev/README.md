# The deck (Slidev)

Slidev is a slide tool: you write the slides in Markdown (`slides.md`), and it shows them in a
browser. This folder is its own pnpm project with its own lock file. It does not touch the CDK
project at the repository root. You need Node 22.12 or newer and pnpm 12 (pinned in `package.json`).

## Run it

```bash
cd presentation/slidev
pnpm install
pnpm run dev      # opens the deck in the browser, at http://localhost:3030
pnpm run build    # static copy of the deck in dist/ (git-ignored)
```

Present from `pnpm run dev`. Press `p` for the presenter view: a second window with the notes and
the next slide. Put that window on the laptop and the deck on the projector. The deck follows the
system theme; use the light theme on stage (`d` switches).

The diagrams and walkthroughs are Vue components in `components/anim/`. Most use click-through builds: press the
right arrow or Space to reveal each step. The deck embeds no GIFs. The 1 GIF in `docs/assets/animations/`,
`feedback-email.gif`, is an unused historical version.

Keep a built `dist/` on the laptop as the backup. It uses hash URLs (`/#/7`), so any static web
server can host it: run `python3 -m http.server 8848` inside `dist/` and open `http://127.0.0.1:8848/`.
| Key | What it does |
|---|---|
| `→` or `Space` | Next step (the next part of a diagram), then the next slide |
| `←` or `Shift`+`Space` | Previous step |
| `↓` / `↑` | Next / previous slide, skipping the steps |
| `p` | Presenter view in a new window |
| `f` | Fullscreen on and off |
| `d` | Light or dark theme |
| `o` | Overview of all slides; `Esc` closes it |
| `g` | Go to a slide by number |

`p` and `f` come from `setup/shortcuts.ts`; the other keys are Slidev defaults.

## The slides

A technical design review with no time limit: what the application is, how it is
built, why, and where it goes next. `slides.md` holds the cover and imports 1
file per section from `sections/`, in the order below. The full speaker notes, in order, are in `speaker-notes.md`. The
review findings behind the deck are in `.claude/reports/architecture-review-2026-12-01.md` (not committed).

| Section label | File | First and last slide title |
|---|---|---|
| Cover | `slides.md` | Ask the Docs |
| 1 · Problem | `sections/01-problem.md` | The docs exist; finding them is the problem |
| 2 · Using AI | `sections/02-why-rag.md` | How can I use AI to help with this problem? ... How can we make internal information available to an LLM? |
| 3 · How RAG works | `sections/03-how-rag-works.md` | What exactly is retrieval-augmented generation? ... What happens when you ask a question |
| 4 · Core architecture | `sections/04-core-architecture.md` | Applying RAG at Dunelm |
| 5 · Import | `sections/05-import.md` | Phase 1: importing documents into S3 ... Each source syncs independently |
| 6 · Indexing | `sections/06-indexing.md` | Phase 2: indexing documents for search ... What is stored with each vector |
| 7 · Answering | `sections/07-answering.md` | Phase 3: answering a question ... When a question is refused |
| 8 · Feedback and observability | `sections/08-feedback-observability.md` | Phase 4: gathering feedback ... Where to look when an answer goes wrong |
| 9 · The full architecture | `sections/09-evaluation.md` | Ask the Docs system: the full architecture |
| 10 · Live demo | `sections/10-demo.md` | Game placeholder (hidden, `hide: true`) |
| 10 · Next steps | `sections/11-next-steps.md` | What's next: MCP through AgentCore Gateway ... Any questions? |

`sections/appendix.md` (Technical appendix) is on disk, but `slides.md` does not import it, so it is not in the deck.

The running example is the question "What payment types do we offer on the website?", in the first sections. It is
never shown as a system output: the sample pages hold no payment documentation.


## The live demo

The demo slide has no title. It shows "Backstage live demo" and follows "Querying the Knowledge Base
through Backstage" in section 7. Its speaker note is the run sheet. The demo asks 3 questions live in
Backstage, against dev: "What is the on-call escalation process?", the follow-up "Who owns the
communications?", and the Lisbon guest Wi-Fi question. Then it clicks thumbs-down on 1 answer. Without a
Backstage host, ask the same 3 questions from Bruno. The fallback is the screen recording and screenshots,
outside the slides. Before the talk:

1. Check that dev is deployed (`docs/deploy-dev-from-a-laptop.md`) and holds all 21 sample pages:
   11 GitLab (`sample-corpus/`) and 10 Confluence (`sample-confluence/README.md`, "Load into dev").
   Check the current index and freshness. Follow `docs/RUNBOOK.md` if recovery is needed.
2. Check that the daily question limit is not spent (40 a day in dev) and that the spend stop is off.
3. Get the API endpoint:
   `aws cloudformation describe-stacks --region eu-west-1 --stack-name RagRetrievalStack --query "Stacks[0].Outputs[?starts_with(OutputKey,'QueryApiEndpoint')].OutputValue | [0]" --output text`.
4. Open the Bruno collection (`bruno/README.md`), set its base URL to that endpoint, and set a large
   font for the response view. Set the request bodies locally (do not commit): `Query - grounded question`
   to the escalation question, `Query - identifier` to "Who owns the communications?" (it sends the captured
   `sessionId`, so it is the follow-up) and `Query - out of corpus` to the Lisbon question. Check the
   current `index` status; do not assume it is stale.
5. Ask the 3 questions once. The escalation answer varies between runs; the escalation path itself
   must match the recording. If the core answer differs, update the recording and the run sheet.

The recorded answers, traces and checks are in `.claude/reports/dev-answers-2026-11-30/` (not
committed). `public/ui-answer.png` is not shown in the deck; `scripts/docs-images.mjs` copies it into the docs.

## Edit the slides and the notes

- Each section file holds its slides, separated by a line with `---`. A slide with settings starts
  with a block between 2 `---` lines (for example `clicks: 4`). Inside a slide, never start a line
  with `---` (write `&#45;&#45;&#45;`), and use `<pre>` for code, because Vue collapses whitespace.
- Every talk slide has 3 levels: a section label (`<div class="sec i">5 · Import</div>`; `i` =
  import and indexing, green; `a` = answering, blue; no class = slate), a technical topic heading, and a subtitle that states the
  point (`<p class="sub">`).
- The speaker note is the HTML comment at the end of the slide, in 3 parts: the spoken explanation
  (with any `[click]` markers and short presenter cues in italics), then `**If useful:**` (detail to expand
  on when asked), then `**Reference (not spoken):**` (configuration, evidence, likely questions and 1
  "Sources:" line). Keep the spoken parts one continuous explanation. Never start a note line with `# `
  or `---`. After a change, run `python3 scripts/speaker-notes.py` to regenerate `speaker-notes.md`.
  Likely questions by audience are in `qa-reference.md`.
- Language: natural British English. Spell out small numbers in explanatory prose; keep digits for
  settings, results, measurements, thresholds and costs. No calendar dates on slides or in spoken
  notes; evidence paths and trace ids keep theirs.
- Colours (`style.css`): green = indexing, blue = answering, amber = risk or gap, slate = shared
  parts. A tick, cross, ⚠ or text label always goes with the colour. No grey backgrounds. Check
  light and dark.
- Type: heading 40 px, subtitle 26 px, body 24 px, tables and secondary text 18-22 px, on the 980 px
  canvas (about 1 pt per px on a 13.33-inch slide). Split a slide rather than shrink its text.
- The diagrams are in `components/anim/`. `CoreMap.vue` is the AWS architecture map, drawn once and
  focused per section (`focus="all" | "import" | "index" | "query" | "ops" | "whole"`; `zoom` shows the
  question path or the feedback path alone). `AnimStage.vue` holds the click step for a walkthrough, and
  `ANode`, `AEdge`, `AToken`, `ATrace`, `ACount` and `AStateNode` are its parts (`step.ts` has the shared
  step and colour helpers). The other components draw 1 slide each, for example `ImportWalk.vue`,
  `IndexWalk.vue` and `FeedbackWalk.vue`. Shared SVG arrowheads and hatching are in
  `global-bottom.vue`.
- The docs use the images listed in `scripts/docs-images.mjs`. When a listed slide changes, run
  `pnpm run docs-images` and commit the images in `docs/assets/slides/`. The script starts its own Slidev
  server, opens the deck in headless Chromium and reads each slide's number and title from the running
  deck (`window.__slidev__.nav.slides`). It finds each listed slide by its exact title; the title must
  match exactly 1 slide. It captures 1 frame per click step, from 0 to `lastClick`, and crops it to the
  listed element. It writes the last frame as a PNG and all frames as a GIF; a slide with 1 frame gets a
  PNG only. It also copies `public/ui-answer.png`. Stop `pnpm run dev` first, or set another port: the
  script uses `DOCS_IMAGES_PORT` (default 3030). `DOCS_IMAGES_OUTPUT_DIR` changes the output folder.
  Install Chromium with `pnpm exec playwright install chromium` if needed.
- The script needs Pillow and stops at the start without it. It runs `python3`, or the Python in
  `DOCS_IMAGES_PYTHON`. To use a temporary environment:

  ```bash
  python3 -m venv /tmp/rag-docs-images-venv
  /tmp/rag-docs-images-venv/bin/pip install Pillow
  DOCS_IMAGES_PYTHON=/tmp/rag-docs-images-venv/bin/python3 pnpm run docs-images
  ```

  The images appear in the system map, architecture, diagrams, employee and content-owner journeys,
  coding-tool guide, alternatives and cost, Runbook, and data-flow inventory.
