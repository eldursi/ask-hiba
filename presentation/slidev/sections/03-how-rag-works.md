---
layout: default
clicks: 4
---

<div class="sec">3 · How RAG works</div>

# What exactly is retrieval-augmented generation?

<RagDefinition :step="$clicks" />

<!--
Well, the name tells you the steps, if you take it one word at a time.

[click] Retrieval means finding the chunks that match the question, in a source that sits outside the model.

For us, that is our docs.

[click] Augmented means we add those chunks to the prompt, together with the question.

[click] And generation is the model writing the answer from the chunks it was given.

[click] So put simply, RAG lets a model answer from your own documents.

It finds first, and then it writes.

That gives us the 3 things along the bottom.

The model can use knowledge it was never trained on.

That knowledge stays current without retraining.

And the answers can name their sources.

Now, when people describe the pipeline rather than the acronym, they add a stage that happens before any question.

Indexing.

So let's walk through all 4 stages: indexing ahead of time, then retrieval, augmentation and generation for every question.

**Not spoken:**
- The term: Lewis et al. 2020, arXiv 2005.11401. Stages: Gao et al. 2023, arXiv 2312.10997 (indexing, retrieval, generation). AWS "What is RAG?" names the augment step.
- Step 4 has no caption on purpose (owner, 2026-12-03).

**Reference (not spoken):**
- AWS, "What is RAG?" (aws.amazon.com/what-is/retrieval-augmented-generation): "the process of optimizing the output of a large language model, so it references an authoritative knowledge base outside of its training data sources before generating a response"; augment: "adding the relevant retrieved data in context"; "all without the need to retrain the model"; "source attribution".
- Lewis et al. 2020, arXiv 2005.11401: RAG combines "pre-trained parametric and non-parametric memory for language generation".
- Gao et al. 2023, arXiv 2312.10997: naive RAG is "indexing, retrieval, and generation"; augmentation is part of building the prompt.
- Sources: components/anim/RagDefinition.vue.
-->

---
layout: default
clicks: 6
---

<div class="sec">3 · How RAG works</div>

# How RAG works, stage by stage

<RagFlow :step="$clicks" />

<style>
/* Full-height walkthrough: less page padding so the caption fits, with no text shrunk. */
.slidev-layout { padding-top: 14px; padding-bottom: 2px; }
/* The section label sits on the heading row, at the right, so it takes no height. */
.slidev-layout .sec { position: absolute; right: 40px; top: 28px; margin: 0; }
</style>

<!--
Here's the whole flow on one diagram.

The top row is indexing, and it happens ahead of time.

The bottom row runs for every question.

[click] In indexing, we split the documents into chunks.

Each chunk goes through what's called an embedding model.

That is a model that turns text into a vector.

And a vector is a long list of numbers that captures meaning.

That list of numbers is what we call an embedding.

Those vectors go into a vector store, together with the chunk's text and a link back to its page.

[click] When a question comes in, it goes through the embedding model too.

Now, this is important.

It has to be the same model.

I'll come back to why in a minute.

[click] Then, in retrieval, a similarity search finds the chunk vectors closest to the question's.

The blue point is the question, and its nearest chunks light up.

[click] What happens at this point is the augmented step.

Top K on the screen just means the closest few chunks.

Those chunks go into the prompt as text, along with the question and our instructions.

The model never sees the vectors.

It only sees the words.

[click] And in generation, the LLM writes the response from that prompt, with its sources.

Nothing gets retrained on our documents.

[click] So that is the flow.

Indexing fills the vector store ahead of time, and every question reads from it.

Now, I went quickly over 2 things there.

What an embedding really is.

And why the question needs the same model.

Let's take those one at a time.

**Not spoken:**
- "Vector store" is the deck's word (owner). Do not say "vector database".
- In HIBA, a Bedrock Knowledge Base does the chunking and embedding (Titan Text Embeddings V2, 1,024 dimensions). That comes in section 6; do not name AWS here.
- Component: `components/anim/RagFlow.vue` (steps 0 to 6).

**Reference (not spoken):**
- Layout after the owner's reference picture (stages grouped Retrieval, Augmented, Generation). Gao et al. (2023), "Retrieval-Augmented Generation for Large Language Models: A Survey": naive RAG is indexing, retrieval, generation; AWS "What is RAG?" names "Augment the LLM prompt" as its own step.
- Sources: components/anim/RagFlow.vue (captions); infra/constructs/s3-vectors-kb-construct.ts (Titan V2, 1024); src/implementations/s3vectors/hybrid-retrieval.ts; src/modules/answering/answer-policy.ts.
-->

---
layout: default
clicks: 3
---

<div class="sec">3 · How RAG works</div>

# An embedding model turns text into numbers

<EmbeddingTable :step="$clicks" />

<!--
So first, what is an embedding actually for?

We want to find text by what it means, not by the exact words it uses.

A computer can't compare meaning directly.

But it can compare numbers.

That's why we turn text into vectors.

Our model always returns 1,024 numbers, whether it's a short question or a long chunk.

Each number is one dimension, so our embeddings have 1,024 dimensions.

[click] That's hard to picture, so here's a simplified version with just 4 numbers.

Each column scores one feature.

Animal.

Cat-like.

Young.

And female.

Kitten and cat only differ on "young".

[click] If we treat each row as a point in space, words with similar numbers land close together.

The animals are on one side, and the people are on the other.

And kitten sits right next to cat.

[click] And the directions mean something too.

Man to woman runs parallel to boy to girl.

And cat to kitten runs parallel to dog to puppy.

A real model doesn't have columns like these.

Nobody decides what each dimension means; the model learns that during training.

It has read a huge amount of text, and words and sentences that get used in similar ways end up with similar numbers.

So the numbers carry what the model learned about meaning.

And it embeds a whole chunk, not single words, so the context counts.

"Apple" next to "pie" lands near fruit, and "Apple" next to "iPhone launch" lands near technology.

But the idea holds.

Similar meaning gives similar numbers, and similar numbers sit close together.

That brings me to the second thing.

**Not spoken:**
- Model: Amazon Titan Text Embeddings V2, 1,024 dimensions (`infra/constructs/s3-vectors-kb-construct.ts`, `contracts/runtime-constants.ts` `EMBEDDING_DIMENSIONS`).
- The table values and the 2D positions are invented for teaching. The numbers in the top strip are illustrative; the count of 1,024 is real.
- If asked: V2 also offers 256 and 512 dimensions (AWS News Blog, Titan Text Embeddings V2: 256, 512 or 1,024; 512 keeps about 99 % of the accuracy, 256 about 97 %).

**Reference (not spoken):**
- Layout after the owner's reference picture (reference/owner-images/embedding-table-features-to-2d.png). The table values and the 2D positions are invented for the example. The plot is drawn as a vector space with axes from an origin (owner feedback 2026-12-03); the axes are unnamed on purpose.
- Sources: infra/constructs/s3-vectors-kb-construct.ts:30 (`amazon.titan-embed-text-v2:0`), :93 (`distanceMetric: 'cosine'`); contracts/runtime-constants.ts:19 (`EMBEDDING_DIMENSIONS = 1024`); components/anim/EmbeddingTable.vue.
-->

---
layout: default
clicks: 2
---

<div class="sec">3 · How RAG works</div>

# The question needs the same embedding model

<EmbeddingSameModel :step="$clicks" />

<!--
So why does it have to be the same model?

Each model has its own vector space.

Model A places every chunk in its space.

The payment chunks end up together, and deployments and on-call end up together.

[click] If we send the question through model A, it lands right next to the payment chunks.

That is exactly what we want.

[click] But what would happen if we used model B?

Its numbers mean something different.

So in model A's space, the question lands somewhere meaningless.

That is why the embedding model is fixed for the whole index.

If you change it, you have to embed every chunk again.

And "close" has a precise meaning here.

The search uses cosine similarity: the angle between the question's vector and a chunk's vector, across all 1,024 numbers.

It measures direction, not length, so pointing the same way scores 1.

Then it keeps the 12 closest chunks.

That's the top K from earlier: for us, K is 12.

That's a count, not a threshold, so a weak match can still get in, and that's one reason the answer gets checked later.

We'll come back to that check in the answering part.

So now we have all the pieces.

**Not spoken:**
- The answering path embeds each question with the Knowledge Base's own model ARN (`infra/ingestion-stack.ts`, `infra/retrieval-stack.ts`) and the same 1,024 dimensions (`src/implementations/s3vectors/hybrid-retrieval.ts`).
- Model B's landing spot is illustrative: it is meaningless, not predictably wrong.
- From the removed slides "Related meaning sits close together" and "Context decides meaning" (owner 2026-12-03): real Titan V2 data showed the payment chunks grouping and the question landing among them; the card chunk ("pay at checkout with Visa") never says "payment" yet scored close, so it matches on meaning. Cosine scores: PayPal 0.57, Visa/Mastercard/Amex 0.44, Apple Pay and Google Pay 0.38, gift cards 0.23, Klarna 0.18. 12: `DEFAULT_NUMBER_OF_RESULTS` (`src/implementations/s3vectors/hybrid-retrieval.ts`), `numberOfResults` 12 in `deployment/production.json`; `distanceMetric: 'cosine'` on the index.

**Reference (not spoken):**
- Idea from the owner's reference picture reference/owner-images/embedding-documents-to-vector-space-nearest.png (a query and its nearest chunks).
- Sources: infra/constructs/s3-vectors-kb-construct.ts:30-31 (model ID, `EMBEDDING_DIMENSION`), :93 (cosine); contracts/runtime-constants.ts:19; src/implementations/s3vectors/hybrid-retrieval.ts:86 (question embedded with `EMBEDDING_DIMENSIONS`); infra/ingestion-stack.ts:101 and infra/retrieval-stack.ts:108 (the KB embedding model ARN passed to answering); components/anim/EmbeddingSameModel.vue.
-->

---
layout: default
clicks: 5
---

<div class="sec">3 · How RAG works</div>

# What happens when you ask a question

<QuestionTimeFlow :step="$clicks" />

<!--
We've seen this flow once already.

But now you know what an embedding is, and why the question needs the same model.

So let's put it all back together for one question.

What payment types do we offer?

[click] First, the question is embedded with the same model as the documents.

[click] Then a similarity search finds the closest chunks in the vector store.

[click] Those chunks go into the prompt, along with our instructions. And the question goes in too, as plain text, not as numbers.

[click] Then the LLM writes the answer from that prompt.

[click] And it comes back with its sources, so you can check it.

That is the theory.

But how do I actually build this for our own docs, on AWS?

**Not spoken:**
- Likely question, "Does it search again if the chunks are weak?": no, 1 search per question; the application runs the steps, not the model.
- Component: `components/anim/QuestionTimeFlow.vue` (steps 0 to 5).

**Reference (not spoken):**
- Layout after the owner's reference pictures (reference/owner-images/question-time-laptop-llm-loop.png, rag-indexing-and-query-flow.png, query-embeddings-vector-store-llm.png); generic LLM box, no vendor logos (owner feedback 2026-12-03). It replaces the slide "Why we retrieve once per question"; that decision stays in the answering section (D-142).
- Sources: components/anim/QuestionTimeFlow.vue; contracts/runtime-constants.ts:19 (`EMBEDDING_DIMENSIONS = 1024`); src/implementations/s3vectors/hybrid-retrieval.ts:31 (up to 12 chunks).
-->
