---
layout: default
---

<div class="sec">9 · The full architecture</div>

# HIBA: the full architecture

<div class="w-map"><CoreMap focus="whole" /></div>

<style>
/* The map keeps its full 800 px; a little less top padding gives the 1-line caption clear space below. */
.slidev-layout { padding-top: 22px; }
.w-map { width: 800px; margin: 0 auto; }
</style>

<!--
So here's the whole system, with every phase lit.

Through the middle, the docs are imported and indexed.

Along the top, questions come in, and Amazon Bedrock generates the answers from what was indexed.

And in the orange band, feedback and alarms come back to one inbox.

So how do we actually know whether it's working?

A good demo isn't enough.

*(pause)*

The demos were a few questions I chose, on pages I wrote, and the answers vary between runs.

What I've built is an evaluation set.

It's 28 questions on the invented sample pages, and each one has the page the answer should cite.

It measures retrieval and scores the answers with automated judges, but it doesn't block anything.

I haven't been able to deploy the evaluation part yet, because of permissions, so I can't show it to you today.

So proving that each change actually helps is still ahead of us.

And that's part of what comes next.

**Not spoken:**
- The 2 evaluation slides were removed (owner R7-1). This is the only place evaluation is explained; there is no visual for it.
- 28 cases: `eval/evaluation_set.json`, `cases` has 28 entries (recounted 2026-12-03); recount if the file changes. Judges: AgentCore Evaluations built-in judges; refusals graded by the `refused` flag. The Evaluation measures quality and blocks nothing.
- "Because of permissions" is the owner's statement (talk-script.md) `[OWNER]`; no repo record says which permission blocks it.
- The hybrid comparison (section 7, "Searching the vector store") used 25 of these cases through the live API in dev; mention only if asked "so what have you measured?"

**Reference (not spoken):**
- CoreMap focus "whole": every phase at full strength, nothing highlighted, no trace.
- Section 9 holds only this recap (owner R7-1 removed the 2 evaluation slides, 2026-12-03). It closes the build story of sections 4 to 8, so it keeps its own section label instead of opening "Next steps".
- Sources: components/anim/CoreMap.vue; sections 5 to 8 of this talk.
-->
