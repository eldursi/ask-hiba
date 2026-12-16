# Owner feedback on the deck: the standing list

Everything the owner has asked for on the HIBA deck, in one place, so nothing needs to be said twice.
Read this file, `talk-script.md` (the owner's spoken outline) and `.claude/plans/deck-style-guide-2026-12-02.md`
(the style guide) before you change any slide. Add new feedback here as it arrives; mark an item done only after a
light and dark render shows it.

Reference images that the owner sent are in `reference/owner-images/`. They are third-party pictures: use them
for ideas only and never put them in a slide.

## 1. Standing rules

1. Follow the style guide: sentence-case titles that state the concept, question or decision; numerals for counts
   and settings; no AI phrasing; no em dashes; speaker notes that sound like the owner talking.
2. Vocabulary: "import" and "indexing" (ImportSource, IndexSource). Say **vector store**, not "vector database".
3. Say nothing about the user anywhere in the deck: no per-user limits, no user hash, no identity, no shared
   secret. The asker is "anyone in the company", not "an engineer".
4. Do not mention PCA on a slide. The owner explains dimensionality reduction while speaking.
5. Animations must be logical: sequential events play as numbered or animated arrows, in execution order.
6. Diagrams: no grey backgrounds, never shrink text, check light and dark.
7. The talk follows the owner's own order (section 2). Do not present the solution before the problem.
8. Put the detail (numbers, settings, sources) in the speaker notes, not on the slide.

## 2. The talk's narrative, in order

From the owner, 2026-12-02. Each step gets its own visual moment: a slide or an incremental reveal.

| # | Step | What it says |
|---|---|---|
| 1 | The problem | We have lots of documentation, but finding information is difficult. |
| 2 | The question | How can I use AI to help with this problem? A standalone moment: it introduces the thought process. |
| 3 | Exploring the possibilities | How can we make internal information available to an LLM? |
| 4 | Option 1 | Provide documents directly in the context window (does not scale). |
| 5 | Option 2 | Give an agent tools to search the documentation (how would it search?). |
| 6 | Option 3 | Retrieve relevant information from a prepared index. |
| 7 | My chosen approach | Retrieval-augmented generation (RAG). |
| 8 | What exactly is RAG? | Define the term before explaining its mechanics. |
| 9 | How does it work? | Indexing, retrieval, augmentation and generation, visually. |
| 10 | Applying it at Dunelm | The real architecture, then the implementation. |

After step 10, the order is the one in `talk-script.md`: import, indexing, querying (Backstage and the agent skill),
the Query Lambda, sessions, hybrid search, feedback, status, improvements, evaluation, models, reranking.

## 3. Feedback by slide

### Problem map (section 1)
- [x] Remove "SuperBackstage": it makes no sense.
- [x] The asker is anyone, not an engineer.
- [x] More padding in the "GitLab repositories" and "Confluence spaces" boxes.
- [x] Remove the "Then TechDocs: is this page still current?" step. Say instead that the GitLab docs are reachable
  through Backstage, but are still spread out.
- [x] Notes open with the owner's story: raised in the AI Coding Guild and in 1-to-1s; every service has its own docs.

### "How can I use AI to help with this problem?" (section 2)
- [x] A standalone slide, before any option is shown.

### The 3 options (section 2)
- [x] Order: paste into context, then an agent with search tools, then retrieve from an index. RAG is named only at the end.
- [x] Remove the empty step 0 (3 dashed frames with a "?"): the owner does not want it
  (`reference/owner-images/dont-want-empty-option-question-mark.png`). Show option 1 on arrival.

### RAG definition (section 3)
- [x] Define RAG from sources (Lewis et al. 2020; AWS "What is RAG?"; Gao et al. 2023) before the mechanics.

### How RAG works (section 3)
- [x] A flow like the owner's pictures, with animated arrows: stages grouped as Retrieval, Augmented, Generation
  (`rag-vertical-retrieval-augmented-generation.png`, `rag-numbered-7-steps-a.png`, `rag-numbered-7-steps-b.png`).
- [x] Rename "Vector database" to "Vector store" on every slide and in the notes.

### Embedding model (section 3, new or reworked slides)
- [x] Explain what an embedding model does: it turns text into a high-dimensional vector, a list of numbers.
  Each number captures an element of meaning. Text with similar meaning lands close together.
- [x] Ideas from `embedding-table-features-to-2d.png` (a table of words against meaning features, then the same
  words as points in 2D, with similar words close), `embedding-model-vectors-distance.png`,
  `embedding-transform-to-vector-space.png` and `embedding-documents-to-vector-space-nearest.png`
  (a query and its nearest chunks).
- [x] Say why the same embedding model must embed both the documents and the question: each model has its own
  vector space, so vectors from 2 models cannot be compared.
- [x] Speaker notes give the numbers: Titan Text Embeddings V2, 1,024 dimensions (V2 also offers 256 and 512),
  cosine similarity.

### Chunking (section 3 and section 6)
- [x] Explain chunking and the different types, using the AWS options as the frame: fixed-size, hierarchical,
  semantic, none, plus a custom Lambda. Ideas from `chunking-what-is-it.png`, `chunking-5-strategies.png`,
  `chunking-strategies-simple-advanced.png`, `chunking-7-strategies-to-vector-db.png`, `chunking-9-strategies.png`.
- [x] Explain overlap and why some is needed: a fact that sits across a chunk boundary would otherwise be cut in 2,
  and neither half matches the question well.
- [x] When the chunking strategies are explained, say we chose semantic and why (speaker notes of "Splitting
  documents into meaningful passages", 2026-12-03): pages have natural topic boundaries; passages about 1 thing
  match and cite better; fixed-size needs overlap to patch its cuts; hierarchical is not recommended on S3 Vectors.
  Settings: 512 tokens, buffer 1, breakpoint 95 (ADR-0021, D-128).
- [x] Overlap: semantic chunking has no overlap setting (Bedrock). The notes name the gap: a cut forced by the
  512-token limit has no overlap. The fix, if needed, is an overlap Lambda. Owner asked "We should right??";
  open check: count passages that hit 512 tokens in dev.
  Owner decision 2026-12-03: leave it for now (no count, no ticket). Owner asked for research on whether semantic
  chunking needs overlap at all: `.claude/research/semantic-chunking-overlap.md`.

### Vector store and metadata (section 6)
- [x] Add a screenshot of the S3 Vectors index in the AWS console, showing 1 vector with its embedding numbers
  and its metadata. Placeholder until the owner supplies it.
- [x] Explain the metadata; the owner says it is important: what each vector stores besides the numbers (the chunk
  text, the source page link, the source and the metadata keys), and the limits (1 KB and 35 keys per vector, D-25, D-44).

### Core architecture (section 4)
- [x] Present it in the order the data moves: import into the S3 bucket, then indexing, then the Knowledge Base
  is queried. Then feedback and operations.

### Answering (section 7)
- [x] 2 entry points side by side: Backstage (the docs are already there) and the agent skill (MCP is not approved yet).
- [x] Model choice in the notes: Haiku mainly because it is cheaper; a reasoning model would bring more capability.
- [x] Check that the notes cover guardrails (which kinds), sessions for follow-ups, hybrid search and reranking (off).

### Import and indexing (sections 5 and 6)
- [x] Notes cover the options considered (a webhook consumer, or a scheduled sync several times a day), what
  the sync does, and SQS.
- [x] Notes cover managed versus our own Knowledge Base: managed hides the complexity but gives little control;
  you cannot choose the vector store, and it may not be the cheapest.

### Close (sections 10 and 11)
- [x] Not fully production-ready, but it works; the agent skill is ready for the audience to use now.
- [x] Improvements: security, a subdomain and API access, the sync schedules, evaluation (not deployable now
  because of permissions, so not demonstrated).

## 4. Screenshots the owner will supply

| Slide | Screenshot |
|---|---|
| Problem or demo | A cited answer |
| Backstage | The answer with its sources and the feedback buttons |
| Coding agents | A terminal run of the agent skill |
| Vector store | An S3 Vectors vector with its embedding and metadata |
| Feedback and operations | An audit record and the dashboard |

### 2026-12-03
- [x] RAG definition slide: no quotation. Give a simple definition in British English (owner screenshot of the AWS quote).
- [x] RAG definition slide: drop the bottom caption; it repeats the definition.
- [x] Slide 6 (RAG flow): show the search in the vector store (similarity search), only as a simple reference before the detailed slides.
- [x] Embedding table caption "A teaching version: each number scores 1 element of meaning" is unclear: say plainly it is a simplified example (4 numbers instead of 1,024).

### 2026-12-03 (second round)
- [x] Slide 7 plot ("The same words as points"): not clear it is a vector space. Make it clear (`vector-space-not-clear.png`).
- [x] Slide 8 title: say "the question needs to use the same embedding model".
- [x] Slides 9 and 10: 1 is enough; owner thinks slide 9 ("Related meaning sits close together"). Keep 9, fold the essentials of 10 into it.
- [x] Slide 12 ("Why we retrieve once per question") comes out of nowhere; remove it. Replace it with an animated question-time flow at the level of slide 6, in the style of `question-time-laptop-llm-loop.png`, `rag-indexing-and-query-flow.png`, `query-embeddings-vector-store-llm.png`: the question, the search, then the request and the text going into the LLM.
- [x] Slide 13 (core architecture) starts greyed out. Start with the whole system at full strength ("so this is what I've put together"), then a dashed box per phase: importing the docs, indexing the docs, generating from the docs.
- [x] Core architecture must use the AWS diagram style with official icons (style of `aws-style-reference-sync.png` and `docs/assets/slides/architecture-full.png`, which are incomplete and partly wrong). Call each resource by its official AWS name.
- [x] "The allowlist decides what is imported" reads strangely: say "Configuring the spaces and projects to import".
- [x] Remove "approved by Content owner" everywhere (deck and repo, owner 2026-12-03). The rule: everyone with access to Backstage can read it.

### 2026-12-03 (third round): numbered, every point the owner raised
Screens the owner marked are in `reference/owner-images/round3-<n>.png`.
- [x] R3-1 Slide "Why a schedule, not webhooks": retitle "How we import documents from Confluence and GitLab". Say webhooks were considered, but for simplicity I went with a scheduled sync twice a day.
- [x] R3-2 Slide "How an edited page reaches the corpus bucket" (`round3-35.png`): check it is still accurate after the latest sync changes (D-265, ImportSource and IndexSource).
- [x] R3-3 Same slide: copy the style of the AWS sync diagram (`aws-style-reference-sync.png`): official icons and names.
- [x] R3-4 Import: mention AWS Secrets Manager (missing).
- [x] R3-5 Import: mention AWS Step Functions (missing).
- [x] R3-6 "Each source has one owner at a time" makes no sense: say "Each source syncs independently" or similar.
- [x] R3-7 "Phase 2: indexing documents for search" (`round3-41.png`), and Phase 1 too: AWS style with icons; animated arrows.
- [x] R3-8 "Who does what during indexing" (`round3-40.png`): unclear point; improve; AWS style; keep the animated arrows; SNS is missing.
- [x] R3-9 Chunking slide (`round3-39.png`): title "Chunking"; remove "Custom Lambda"; say why we did not use hierarchical.
- [x] R3-10 Chunking code slide: while showing the code, explain how Bedrock makes it easy; say why max tokens is 512.
- [x] R3-11 "Where the vectors live, and why" (`round3-42.png`): title "Vector store considerations". Nothing selected on arrival; click through Managed Knowledge Base (AWS's offering, its features, why not), then S3 Vectors (features), then OpenSearch Serverless (features); then the choice: by cost and pricing model S3 Vectors fits best; the managed Knowledge Base gives few options and little to change.
- [x] R3-12 Metadata slide (`round3-43.png`): use a real screenshot of our S3 Vectors index in AWS.
- [x] R3-13 Metadata slide: say "chunk of text", not "passage".
- [x] R3-14 Metadata slide: drop the metadata limits line; say only that the embedding is stored with the original chunk of text and the metadata (file name and some details about the file). Less detail.
- [x] R3-15 "The index settings are fixed at creation" (`round3-44.png`): what is the point (dimensions? similarity type?); should it be here at all? Assess.
- [x] R3-16 Slide 25: the animation goes too quickly.
- [x] R3-17 Backstage came in too quickly. New slide "How to query the Knowledge Base" with 2 parts: 1 via Backstage, 2 via an agent skill (Cursor, Kiro and others). Leave space and a placeholder CLI command to add the ask-dunelm-docs skill, to copy and try for a minute.
- [x] R3-18 Then Backstage: "we created a Backstage plugin"; a slide with only "Backstage live demo" in the middle (live demo of the plugin and the API query endpoint). No Backstage screenshot.
- [x] R3-19 Agent skill slide (ask-dunelm-docs): include a screenshot of the SKILL.md.
- [x] R3-20 Slide 28: zoom into the query part of the diagram.
- [x] R3-21 Slide 28: why would content be paused, does it still exist? What is the difference between Spend stop and the daily cap? Neither was introduced before. Title "Staleness and cost management".
- [x] R3-22 Remove the line "Only after all 4: lookup, retrieval and model calls, the paid work" (`round3-45.png`).
- [x] R3-23 Open question: use "chunk" instead of "passage" in the whole deck? (owner disliked "passage" on the metadata slide)

## 2026-12-03 (fourth round)

- [x] R4-1 Slide 16: is AcquireImport still there? (Chief: yes, `infra/constructs/import-source-construct.ts`.) Slide 16 needs AWS icons on the states too.
- [x] R4-2 "The payment question, end to end" → "Asking a question, end to end"; not the payment question specifically. Too cramped (owner image 48 shows the Backstage slide; read as this slide): zoom to the query section and slow the animation.
- [x] R4-3 Where do we talk about guardrails? (Chief: "When the system answers and when it refuses" and "Guardrail settings in code", section 7.)
- [x] R4-4 Slide 27 (Backstage plugin) → "Querying the knowledge base through Backstage"; remove "not a copy"; "the conversation lives in the browser" is wrong (server keeps 3 turns in ConversationTable for 24 h; browser holds only the session id in memory); remove the Backstage 1.51.0 bullet.
- [x] R4-5 Slide 30 (agent skill) → "Querying the knowledge base using an agent skill"; then an empty slide for the agent skill live demo.
- [x] R4-6 Follow-up slide → "Managing conversations". "Rewrites?" is unclear. Bedrock can manage multi-turn conversations: are we not using that? Why up to 3 only, should be up to the daily cap.
- [x] R4-7 "Combining keyword and semantic search" → "Searching the vector store"; remove "BM25" and "(vector)"; "fused list" means nothing: say it plainly.
- [x] R4-8 Slide 35 (building the prompt) needs massive improvement: question → search → match by meaning → retrieve chunks → into the LLM context with the system prompt. Show the real system prompt (screenshot-like) with where the question and the chunks go. Dynamic: show an image, remove it, show the next, on the same slide.

## 2026-12-03 (fifth round)

- [x] R5-1 "When the system answers and when it refuses" → "When a question is refused" (or similar). "Draft" makes no sense: say the generated answer. "ConverseGeneration checks the markers" makes no sense (is it the Knowledge Base?). "Answer with [1] [2]" → answer with citations. Explain the 0.7 threshold.
- [x] R5-2 Where are the guardrails on that slide? Use AWS icons, highlight and call them out, then define them on the next slide.
- [x] R5-3 "Guardrail settings in code" is not useful: say which guardrails we enabled (definitions), then show how the UI looks when one is triggered.
- [x] R5-4 Remove "What one question costs": cost varies.
- [x] R5-5 Phase 4 → "Gathering feedback".
- [x] R5-6 "What happens to a thumbs-down" → "Giving feedback through Backstage" (slide renders with no arrows: fix).
- [x] R5-7 Remove "Dashboards show trends, logs show causes".
- [x] R5-8 Slide 44 repeats another slide. (Chief: section 8 lines 152-247 are a stale copy of "What happens to a thumbs-down" and "Where to look when an answer goes wrong": delete.)
- [x] R5-9 Yes: "passage" → "chunk" or "text chunk" everywhere in the deck (closes R3-23).
- [x] R5-10 "We run the job; Bedrock does the indexing": title and bottom caption are cramped (section label hidden, title touches the frame, caption at the slide edge). Needs more space. Rule for every diagram slide: section label, title, diagram and caption each keep clear space.

## 2026-12-03 (sixth round)

- [x] R6-1 Prompt slide, search picture: the question box says "rollback time?": write the full question "What is the rollback time expectation for a deployment?". Title: just "Building the prompt".
- [x] R6-2 Chunks picture: make clear these are the chunks: "Returned chunks".
- [x] R6-3 System prompt picture: title "Building the system prompt". User message picture: change its title too (chief proposal: "Building the user message").
- [x] R6-4 Do not concentrate too much on Haiku (e.g. "Haiku's answer" → "the model's answer").
- [x] R6-5 Haiku picture: title "Choosing the model"; remove "and it runs in the EU" and "When options tie, the cheaper one wins".
- [x] R6-6 Define what a guardrail is before "When a question is refused"; put "The guardrails we enabled" before "When a question is refused". Cramped text on the refusal slide ("prompt attack, harmful content" and box titles overflow their boxes).
- [x] R6-7 Slides 39 (Phase 4 map, zoomed trace) and 40 (Giving feedback through Backstage) were near duplicates. Chief: Phase 4 now shows the full map with the feedback area highlighted, no trace, like the other phase openers; slide 40 keeps the walkthrough.

## 2026-12-03 (seventh round)

- [x] R7-1 Remove "How each evaluation case is checked" and "What did the development evaluation show?".
- [x] R7-2 "The whole system, from page to answer" → e.g. "Ask the Docs system: the full architecture". (Chief: its caption wraps to 2 lines and touches the bottom; section label "9 · Evaluation" no longer fits.)
- [x] R7-3 Remove "Live demo: 3 questions on the sample pages".
- [x] R7-4 "Where we are: built, shown, not yet validated": wrong content. Make it forward-looking, "What's next?": the potential this opens up, e.g. MCP, AgentCore Evaluations with evaluation sets, multimodal RAG (Lucid diagrams, attachments, diagrams), etc.
- [x] R7-5 Remove the appendix slides. (Chief: unlinked `sections/appendix.md` from slides.md; the file was never committed, so it stays on disk, unlinked, as the only copy. Notes that point to "the appendix" are fixed in the final sweep.)

- [x] R7-6 Move the deleted demo run sheet into the "Backstage live demo" notes.
- [x] R7-7 After the slide updates: rewrite the spoken script so it narrates and tells a story. Owner supplies the style. (Chief, 2026-12-03: drafted, reviewed and style-passed in `.claude/plans/presenter-script-2026-12-03.md`. Style source: `.claude/plans/style-refs/script.md` only (owner, 2026-12-03). Open: the script is not yet copied into the slide notes.)

## 2026-12-03 (eighth round, presenter script)

- [x] R8-1 The spoken script explains the slides, click by click. Treasure hunt excluded.
- [x] R8-2 Review the script's style against the guidance. (Chief: too compressed after the length cut; a style pass fixed colons, fragments and the missing owner phrases.)
- [x] R8-3 Keep everything: no cuts for length (~57 to 61 minutes).
- [x] R8-4 (Chief, from the script draft) The feedback slide and CoreMap showed the old notifier Lambda and its 25-a-day cap; both now show the EventBridge Pipe (D-270).

## 2026-12-03 (ninth round)

The reranker was never switched on in any environment, so it leaves the talk.

- [x] R9-1 Delete "4 workstreams that can run in parallel". (Chief: deleted, with `components/anim/Workstreams.vue`; the closing slide notes no longer point to the security workstream.)
- [x] R9-2 Delete "Reranking is optional and switched off". (Chief: deleted, with `components/anim/RerankBA.vue`.)
- [x] R9-3 Remove reranking from what the audience sees and hears. (Chief: "What's next?" now has "Testing each change" in place of "Reranking, if it helps", so the 3 cards hold 2, 2 and 3 items at the same text size; notes and presenter script updated. "Hybrid search and a managed reranker" in section 6 stays: it describes the Managed Knowledge Base, the rejected alternative.)
- [x] R9-4 Add a final slide that invites questions. (Chief: "Questions?" after "Back to the payment question", with the 3 discussion points.)
- [x] R9-5 No PCA in the talk; define "embedding" and "dimension" in a sentence or two. (Slide "Related meaning sits close together": caption and notes no longer mention variation or PCA.)
- [x] R9-6 "Each case approved by a person" sounds like AI writing → "Questions with known answers".
- [x] R9-7 The last slide shows only "Any questions?" in the middle.
- [x] R9-8 Drop "Cursor and Kiro first": our own MCP server already lets you ask from anywhere ("Cursor, Kiro or any MCP agent").
- [x] R9-9 The spoken script must line up with the slides when presenting: it is now in the speaker notes, with 1 `[click]` marker per click (114 after the "What's next?" redesign, all 47 slides match); presenter view highlights the current click's sentences.
- [x] R9-10 "What's next?": no categories; 6 equal boxes in a 2 by 3 grid, no clicks.
- [x] R9-11 Lisbon refusal question removed from the demo run sheet (owner, 2026-12-03).
- [x] R9-12 Skill renamed ask-dunelm-docs, reviewed against the code (429 throttle, 503 pause, 403, guardrail refusal), description per skill best practices; slide screenshot regenerated.

## 2026-12-03 (tenth round)

- [x] R10-1 Slide 14 "Configuring the spaces and projects to import": the animation runs on its own (no clicks).
- [x] R10-2 Slide 16 "How an edited page reaches the corpus bucket": too many clicks to remember; it says too much. Fewer steps, less text.
- [x] R10-3 Slide 17 "When an import fails": space between the title and the diagram; say 16 minutes, not 960 seconds; the animation starts on its own; plain labels in place of "nothing can write", "nothing can still write", "release at once", "then the same email"; "ops alert topic email", not "ops alerts topic email to the owner".
- [x] R10-4 Slide 19 "Phase 2": a dashed box around the indexing part of the map.
- [x] R10-5 Slide 20: is there a timeout while we wait for the indexing job? Answer and put it in the notes.
- [x] R10-6 Slide 21 "Chunking": fixed-size plays as 1 slower animation; caption "configured in the Knowledge Base", not "set once".
- [x] R10-7 Explain the breakpoint percentile threshold in the notes.
- [x] R10-8 What is "sem" (as in the data source name)? Explain it.
- [x] R10-9 Slide 25 "Phase 3": a dashed box around the answering part of the map.
- [x] R10-10 Slide 27: "The API keeps the conversation messages in a DynamoDB table, ConversationTable, for 24 hours"; notes say why 24 hours.
- [x] R10-11 Slide 31: the Spend stop is configured (monthly budget 84 USD dev, 263 USD production); the notes say so. Daily cap card phrased like the Spend stop: "A number of questions per day, set in configuration. Over the cap, every question gets 429 until the next day." Notes: Spend stop read is strongly consistent; the cap is 1 conditional atomic counter write, exact without a lock.
- [x] R10-12 Slide 32: the arrow from the Query Lambda to SystemStateTable does not show well when presenting.
- [x] R10-13 Slide 33 "Managing conversations": owner asks whether to remove it (may confuse more than help).
- [x] R10-14 Slide 34: say what the combined ranking is; it is hybrid search and it is what we use; "By keywords" must not look chosen.
- [x] R10-15 Slide 38 "Choosing the model": notes explain "up to 800 output tokens"; remove "Guardrail attached: screens the question, masks secrets in the answer" and "markers name chunk numbers, the code checks them later"; notes say there are other model options and the LLM can change by configuration, unlike the embedding model.
- [x] R10-16 Slide 40 "When a question is refused": the animation plays on its own; notes justify not using Bedrock's own citations.
- [x] R10-17 Slide 41 "Phase 4: gathering feedback": map already shows the Pipe (D-270); spoken notes now name the FeedbackTable, its stream, the Pipe and the SNS topic.
- [x] R10-18 Slide "Giving feedback through Backstage": the moving labels (request, 1 item, change, 1 message) hid behind the icons; each now stops before its icon. The first chip reads "report". Animation stays manual (owner: "it makes sense").
- [x] R10-19 "Ask the Docs system: the full architecture": caption now "Docs are imported and indexed; Bedrock generates answers"; spoken notes match.
- [x] R10-20 Slide 33 "Managing conversations" removed (owner: "Yes remove"); slide 27 notes now explain follow-ups (latest 6 turns, a setting, D-273); SessionLanes.vue deleted.
- [x] R10-21 "Back to the payment question" removed; "What's next?" goes straight to "Any questions?". Its 3 challenge points moved to the "Any questions?" notes (not spoken).
- [x] R10-22 "What's next?" more exciting: split into 3 slides (where people ask from: MCP, Slack, Teams/Copilot; more knowledge in: Lucid, SharePoint, attachments, images; proving each change helps: test sets, AgentCore Evaluations), icons and animated diagrams. No brand logos or article screenshots (third-party images rule) unless the owner supplies them.
- [x] R10-23 Slide 2 "The docs exist; finding them is the problem" plays on its own, slowly (4.5 s a step, about 18 s); notes without [click]; "which space? which words?" no longer touches the Confluence box.
- [x] R10-24 Removed "Related meaning sits close together" and "Context decides meaning" (owner: they repeat slide 8). Their key points moved into notes: slide "An embedding model turns text into numbers" now says how the numbers carry what the model learned in training and how context changes a chunk's meaning; "The question needs the same embedding model" now explains cosine similarity and the top 12. VectorSpace.vue, WordSense.vue, their data files and scripts/vector-space-embeddings.py deleted.
- [x] R10-25 "Applying RAG at Dunelm": map moved 14 px down; first caption "The whole system, in 1 AWS account in eu-west-1" replaced by "4 phases: importing, indexing, generating and gathering feedback"; notes say only "Everything in the big box runs on AWS" (owner: no region needed, never "Ireland").
- [x] R10-26 Rehearsal: the speaker notes flow from slide to slide (each slide hands over to the next, no cold starts), in the owner's style (style sources: the owner's SkillerWhale scripts "Agentic Workflows/v2-script-reduced.md" and "Coding with LLMs/script.md"; short lines, spoken openers, signposting, questions to the room, 1-line recaps).
- [x] R10-27 Prompt slides: "Building the prompt" renamed "Finding the chunks for the prompt"; "Building the user message" renamed "Building the user prompt" (box "User prompt"); new slide "Sending both prompts to the model" shows the 1 Converse call with the system prompt and the user prompt together (simplified code from converse-generation.ts); notes updated and chained.
- [x] R10-28 "What's next: more sources to answer from" plays on its own (1 source every 9 s); notes have no clicks.
- [x] R10-29 "What's next: proving each change helps" retitled "Evaluation" and plays on its own (1 step every 7 s).
- [x] R10-30 "Any questions?" made more exciting: owner chose chat bubbles (3 typing bubbles merge into 1 big "Any questions?" bubble; components/anim/QuestionsEnd.vue).
- [x] R10-31 "What's next: MCP through AgentCore Gateway": Slack (Slackbot MCP client) and Copilot (Copilot Studio agent) come through 1 MCP server on AgentCore Gateway; plays on its own (1 step every 15 s). Owner: never reference decision ids (D-...) in the notes, and never say "that was already decided".
- [x] R10-32 The page fills the screen: the area around the 16:9 slide uses the slide background (no black bars on a 16:10 screen); content stays centred (style.css).
- [x] R10-33 "What happens when you ask a question": the handwritten-style notes looked chunky; they now use the deck font (QuestionTimeFlow.vue).
- [x] R10-34 "Where to look when an answer goes wrong": the audit record picture no longer shows the "sourceIp, sessionHash (omitted)" line; fields left out are simply not shown.
- [x] R10-35 Visual fixes after the rehearsal: import-choice spacing, import-failure labels inside the frame, sync slide spacing, indexing SNS label "OpsAlerts topic email", chunking spacing, chips stop before icons, phase-box labels inside their boxes, Bedrock label "Haiku 4.5 (dev)".
- [ ] R10-36 Speaker notes not too much and chunked: spoken part about 180 words at most per slide, 1 short sentence per line (15 words or fewer); detail that is cut moves to "Not spoken", no fact is lost; joins and [click] alignment kept.

## 2026-12-16 (alignment pass)

- [x] A1 The deck follows the system and docs as they are now: the product is HIBA (cover, full architecture title, diagrams, notes); the agent skill is `ask-hiba` (install placeholder, SKILL.md screenshot regenerated); the Content pause is gone and a failed status read answers with an unknown index age (staleness card, map labels, notes); answers do not stream (end-to-end notes, Q&A); context usage and the Confluence deprecated flag are in the notes; the Q&A reference names slides by title. Rehearsed in light and dark.
