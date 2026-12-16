---
theme: seriph
title: HIBA
info: |
  Technical design review: retrieval-augmented generation over internal engineering documentation
  (GitLab and Confluence), on AWS Bedrock with an S3 Vectors index in eu-west-1. It follows the system
  in 4 phases on 1 architecture map: import, indexing, answering, and gathering feedback. It then
  shows the full architecture and what comes next.
colorSchema: auto
aspectRatio: 16/9
canvasWidth: 980
transition: fade
routerMode: hash
background: ''
fonts:
  provider: none
  sans: Inter
  serif: Inter
  mono: Menlo
layout: cover
class: cover
---

# HIBA

<p class="cover-sub">Home of Intelligent Business Answers</p>

<p class="cover-sub">An AWS architecture for retrieval-augmented answers from internal engineering documentation</p>

<p class="cover-by">Hiba Eldursi</p>

<!--
Hi everyone.

This is HIBA, short for Home of Intelligent Business Answers.

It answers questions from our GitLab and Confluence documentation, and it shows you the pages each answer came from.

I'll take you through it in the order I worked through it myself.

The problem.

The idea I landed on.

And then the architecture on AWS, one phase at a time.

And what comes next.

I've left time at the end for your challenges.

So let's start with the problem.

**Not spoken:**
- Presenter view: `p`. Light theme on stage: `d`. Go to a slide: `g`, then the number.
- Before the talk: raise the dev `dailyCap` (40 a day) for the room and the demos, and restore it after (run sheets in the notes of the 2 live demo slides, "Backstage live demo" and "Agent skill live demo").

**Reference (not spoken):**
- The payment question is the running example in the first sections (problem, RAG, embeddings).
-->

---
src: ./sections/01-problem.md
---

---
src: ./sections/02-why-rag.md
---

---
src: ./sections/03-how-rag-works.md
---

---
src: ./sections/04-core-architecture.md
---

---
src: ./sections/05-import.md
---

---
src: ./sections/06-indexing.md
---

---
src: ./sections/07-answering.md
---

---
src: ./sections/08-feedback-observability.md
---

---
src: ./sections/09-evaluation.md
---

---
src: ./sections/10-demo.md
---

---
src: ./sections/11-next-steps.md
---

