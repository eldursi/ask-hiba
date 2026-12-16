# The HIBA design review

A technical design review of HIBA (Home of Intelligent Business Answers) for software, principal and platform
engineers and architects, with no time limit. It starts with the problem, explains retrieval-augmented
generation, and then follows the system on 1 architecture map in 4 phases: importing, indexing, answering and
gathering feedback. It ends with the full architecture and what comes next.

| File | What it is |
|---|---|
| [`slidev/`](slidev/README.md) | The deck. Its README says how to run it, lists the slides and holds the demo checklist. |
| [`slidev/speaker-notes.md`](slidev/speaker-notes.md) | Every speaker note in order, generated from the slides. |
| [`slidev/qa-reference.md`](slidev/qa-reference.md) | Likely questions by audience, with evidence and status. |
| [`slidev/owner-feedback.md`](slidev/owner-feedback.md) | Every piece of owner feedback on the deck. Read it before you change a slide. |

Present from the Slidev HTML: `pnpm run dev` in `slidev/`, then `p` for the presenter view. Keep a built
copy (`pnpm run build`, folder `slidev/dist/`) on the laptop as a backup.

Each speaker note has 3 parts: what you say (with short presenter cues), "Not spoken" (detail to
expand on when asked) and "Reference (not spoken)" (configuration, evidence, likely questions and 1 "Sources:" line).
