# Speaker notes

Generated from the slide comments in `slides.md` and `sections/`. Do not edit here; edit the slide, then run `python3 scripts/speaker-notes.py`.

## 1. HIBA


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

## 2. The docs exist; finding them is the problem

*1 · Problem*

*(pause)*

Alright.

I've raised this before, in the AI Coding Guild and in a few one-to-ones.

Our documentation is there.

But it is really hard to find things in it.

Let's say you want to know what payment types we offer on the website.

Anyone in the company could ask that, and I'll use it as the example.

*(the map builds on its own, slowly, about 18 seconds; talk over it)*

*(ask the room)*

So how would you go about finding that today?

Every service has its own docs, and they're spread across GitLab and Confluence.

The names here are made up.

Backstage, at the bottom, shows the GitLab docs.

So where do you start?

First you have to guess which repository it's in.

Backstage lists them, which helps.

But you still have to pick one, and there are about 960 projects.

Then in Confluence, which of about 127 spaces do you look in?

And which search words do you type?

And in the end, the answer sits in 3 different places.

Card.

Gift card.

PayPal.

Google Pay.

Apple Pay.

Klarna.

And long-term credit.

You've had to put that list together by hand, and that is hardest of all for someone who's new.

Find it, read it, and combine it, all by hand.

**Not spoken:**
- 960 and 127: `docs/system/non-functional-requirements.md:152` (NFR-SCALE-06, "about"; checked 2026-12-03). Nothing from them is indexed.
- The 7 methods: `.claude/reports/dev-answers-2026-11-30/README.md` records them as "given and approved by the owner on 2026-11-30". `[OWNER]` confirm where the list comes from before anyone asks; the old notes said "a content owner agreed", which the repo does not show.
- If asked "Did the system answer this?": no. Company pages are not indexed, and the sample pages hold no payment-methods page.
- Component: `components/anim/ProblemMap.vue` (steps 0 to 4, played on its own, 4.5 s a step: the places, which repository, which space and words, the answer in 3 places).

**Reference (not spoken):**
- Sources: components/anim/ProblemMap.vue (captions); presentation/slidev/talk-script.md (owner outline); D-124; docs/system/non-functional-requirements.md:152 (960 projects, 127 spaces); reference answer in .claude/reports/dev-answers-2026-11-30/README.md.

## 3. How can I use AI to help with this problem?

*2 · Using AI*

That's the problem I kept running into.

And so what I started thinking about was this.

How can I use AI to help with this problem?

*(pause)*

An LLM, a large language model, is really good at reading text and answering in plain language.

But it only knows what was in its training data, and our internal docs were never in there.

So the real question becomes this.

How do we get our documentation in front of the model?

**Not spoken:**
- The heading is the slide. Give it the pause; this is the turning point of the talk.

**Reference (not spoken):**
- The question is the slide: the heading is set large and centred.
- Sources: presentation/slidev/talk-script.md (owner outline: "how can I use AI to help with this problem?").

## 4. How can we make internal information available to an LLM?

*2 · Using AI*

Now, there are a few different ways we can do this, and I looked at 3 of them.

The first one, on screen now, is to paste the documents straight into the prompt.

You take a few documents and paste them into the model's context with your question.

And the model uses them to answer.

For a handful of documents, that works.

But the problem with that approach is that we don't have a handful.

Either I already know which files matter, and that is the original problem.

Or I paste in everything and let the model decide what's relevant.

That costs more on every question, and it works worse in a very long prompt.

[click] The second option is agentic retrieval.

You give an agent search tools for GitLab and Confluence, and you let it loose to find things.

It's flexible, right?

But how is it going to search?

Which keywords will it use?

How does it know where to look?

And how does it know when it's found enough?

Every extra search also adds time and cost.

[click] The third option is to prepare an index ahead of time.

We cut each document into chunks.

A chunk is just a short piece of text from a document.

Then, for each question, we search the index once, and we give the model only the chunks that match.

Because we know which chunks went in, the answer can cite them.

The catch is that the index has to keep up as the docs change.

[click] And that's where I landed.

Retrieval-augmented generation, or RAG.

*(pause)*

That doesn't mean agents are out.

An agent can still use RAG as a tool, and you'll see that later.

But the reason I went down this route for a first version is this.

I wanted the same steps for every question.

A cost I could predict.

And answers I could check.

So that's the choice.

But what exactly is RAG?

**Not spoken:**
- Optional, if time: "People call that long-prompt effect context rot."
- "Chunk" is defined here, once. From now on just say "chunk".
- No answer path runs an agentic loop: AGENTS.md rule 5 (a choice made for cost and control; it reopens only with evidence and a new ADR).
- Likely question, fine-tuning: it changes the model, gives no source to cite, and goes stale when the docs change.
- Likely question, plain search: it returns pages that might be relevant, and leaves the reading and combining to you.
- Component: `components/anim/ThreeWays.vue` (option 1 on arrival, then 2, 3, and the choice).

**Reference (not spoken):**
- Order and wording follow the owner's outline (talk-script.md). No answer path runs an agentic loop (AGENTS.md rule 5, D-142).
- Sources: components/anim/ThreeWays.vue; presentation/slidev/qa-reference.md (principal engineers, question 2); .claude/reports/architecture-review-2026-12-01.md section 3; D-142.

## 5. What exactly is retrieval-augmented generation?

*3 · How RAG works*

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

## 6. How RAG works, stage by stage

*3 · How RAG works*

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

## 7. An embedding model turns text into numbers

*3 · How RAG works*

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

## 8. The question needs the same embedding model

*3 · How RAG works*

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

## 9. What happens when you ask a question

*3 · How RAG works*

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

## 10. Applying RAG at Dunelm

*4 · Core architecture*

Alright.

This is what I've put together.

Everything in the big box runs on AWS.

On the left are the things it talks to.

Backstage and coding agents ask the questions, and GitLab and Confluence hold the docs.

A solid arrow carries data, and a dashed arrow is control.

[click] The first phase is importing.

Twice a day, a Step Functions workflow called ImportSource runs 2 importer Lambdas, and they copy the changed pages from each source into an S3 bucket.

[click] The second phase is indexing.

The import puts a small request on an SQS queue, and a small Lambda reads it and starts a second workflow, IndexSource.

IndexSource runs a Bedrock Knowledge Base ingestion job.

A Knowledge Base is the Bedrock service that does the chunking and embedding for us.

And that job chunks the documents, embeds them with Titan, and writes the vectors into S3 Vectors.

[click] The third phase is generating.

A question goes through API Gateway to one Query Lambda.

The Lambda searches S3 Vectors and sends the chunks to a Claude model on Bedrock.

And it checks the answer with Bedrock Guardrails.

[click] And underneath, there's gathering feedback.

Thumbs-downs and alarms end up as an email.

If you look on the right, S3 Vectors is where the 2 halves meet.

Indexing writes the vectors, and every question reads them.

And all of it is defined in AWS CDK.

So the first thing I needed to solve was getting the documentation into AWS.

Let's start there.

**Not spoken:**
- Schedules: 03:00 and 12:00 UTC (`infra/constructs/sync-timing.ts`, `SYNC_SCHEDULE_HOURS_UTC`). Both schedules stay disabled until `syncSchedulesEnabled` is true.
- "Ingestion job" is the AWS name (StartIngestionJob); in our terms it is indexing. Never say "ingestion" for import.
- The ops band shows the feedback EventBridge Pipe (deployed to dev, not to production): FeedbackTable stream to the Pipe, the Pipe to `OpsAlerts`.
- Component: `components/anim/CoreMap.vue`, focus `all`, steps 1 to 4 draw 1 dashed box per phase.

**Reference (not spoken):**
- Every icon on the map is a resource in the synthesized templates (`cdk synth` with 1 GitLab project and 1 Confluence space): RagIngestionStack holds the Scheduler schedules, ImportSource, the importer and cleanup Lambdas, the 2 Secrets Manager secrets, the corpus bucket, SystemStateTable (construct id `FreshnessTable`), the SQS queue, the consumer Lambda, IndexSource, the Knowledge Base `rag-s3v-kb` with 2 S3 data sources, the S3 Vectors index and the `OpsAlerts` topic. RagRetrievalStack holds API Gateway (`POST /query`, `POST /feedback`), the Query Lambda, 2 guardrails (input and output, grounding), ConversationTable, FeedbackTable, the feedback EventBridge Pipe with its dead-letter queue, the audit log group, the dashboard and the alarms.
- Not drawn: the cleanup Lambdas (they delete the content of projects or spaces no longer configured; the importers themselves delete removed pages), the acceptance and finalise Lambdas of the sync workflows (AcquireImport and AcceptIndexRequest use the acceptance Lambda; FinaliseResult commits freshness), the dead-letter queues, the Budget watcher and AWS Budgets (they set the Spend stop, D-84), and 3 opt-in extras: Bedrock invocation logging, the dev-only MCP test gateway and the evaluation schedule (`infra/retrieval-stack.ts`). Drawn in the operations band: the failure emails from ImportSource and IndexSource to `OpsAlerts` (sns:Publish in both state machine roles).
- "2 importers": GitLabImportFn and ConfluenceImportFn, 1 per configured source. Neither exists when no source is configured.
- Icons: official AWS Architecture Icons (package 07312026, in `public/aws-icons/`). The Knowledge Bases node uses the Amazon Bedrock icon. The feedback Pipe uses the Amazon EventBridge icon: the repo has no EventBridge Pipes icon.
- Sources: components/anim/CoreMap.vue; infra/ingestion-stack.ts; infra/retrieval-stack.ts; infra/constructs/sync-timing.ts (cron 0 3,12); infra/constructs/import-source-construct.ts; infra/constructs/index-source-construct.ts; infra/constructs/query-api-construct.ts; infra/constructs/feedback-notify-construct.ts (the EventBridge Pipe, filter verdict = down; D-270, deployed to dev, not to production); src/implementations/s3vectors/hybrid-retrieval.ts:31, 52; infra/config.ts (assertEuModelArn); docs/system/system-map.md; D-265.

## 11. Phase 1: importing documents into S3

*5 · Import*

That's phase 1, import.

It's the left of the map, inside the green dashed box.

And its job is quite narrow.

It copies the configured pages from GitLab and Confluence into an S3 bucket that we control.

But before I could build it, I had to decide 2 things.

What do we import?

And how do we notice when something changes?

Let's take those one at a time.

**Not spoken:**
- No trace on this slide; the map lights the import area only.
- AWS also says "ingestion" for the Bedrock job. In this talk that belongs to indexing; import is our own code.

**Reference (not spoken):**
- Sources: components/anim/CoreMap.vue (TRACE.import); infra/constructs/import-source-construct.ts (SelectSource, AcquireImport, ImportProjectsOrSpaces, CleanupRemovedContent, SendIndexRequest); infra/constructs/import-batch-steps.ts (ImportBatch); infra/constructs/sync-timing.ts (SYNC_SCHEDULE_HOURS_UTC = [3, 12]); ingestion/core/scope-run.ts (runScope).

## 12. Configuring the spaces and projects to import

*5 · Import*

So first, what do we import?

*(the diagram plays on its own, about 7 seconds; talk over it)*

Not every project or space is meant for everyone, right?

So the deployment configuration names the projects and spaces to import.

And they're meant to be ones that every employee can already read.

That's the wall you see go up in the middle.

Only the configured ones pass through it, into ImportSource and on to the corpus bucket.

The importer reads only that list, and that's enforced in the code.

And keep an eye on the PAY space, because the edited page we'll follow in a moment comes from there.

Everything else stays outside and is never imported.

But here's the part I'm least comfortable with.

The choice is per space, not per page.

So if a sensitive page is open inside a configured space, it gets imported.

And anyone with access to Backstage can get answers from it.

I'd really like your view on that at the end.

So that's what we import.

The second question is how we notice that something's changed.

**Not spoken:**
- Corpus rule (2026-12-03): the corpus is what is configured for import; no separate approval step; everyone with Backstage access can read what is indexed.
- The intention is that the service accounts have an ordinary employee's read rights. That is a configuration intention, not a verified control.
- Likely question, "Who can add a space?": whoever can change `deployment/production.json` and pass the reviewed CI diff. Production has never been deployed.
- Names on the diagram are illustrative.
- The animation plays on its own when the slide opens (about 7 seconds, no clicks); print and export show the final state.

**Reference (not spoken):**
- Register: SEC-04 (High, open): check the open-to-all pages in each configured project or space before the first company sync.
- Withdrawing a sensitive page depends on vector removal after deletion, which is designed, not demonstrated (DATA-02).
- Sources: ADR-0010; ingestion/aws/allowlist.ts (loadAllowlist); allowed-projects.json and allowed-spaces.json (bundled, infra/AGENTS.md); infra/deployment-config.ts; D-269; DEPLOYER.md section 2.

## 13. How we import documents from Confluence and GitLab

*5 · Import*

There were 2 options I considered here.

[click] The first option was webhooks.

The idea there is that GitLab or Confluence calls us every time something changes.

[click] But the problem with webhooks is what they need.

They need a public endpoint.

Confluence needs an app installed, and our token is read-only.

And Confluence has no feed that tells you a page has gone.

So we'd still need a full listing anyway.

[click] So, for simplicity, I went with a scheduled sync.

It runs twice a day, at 03:00 and 12:00 UTC.

Each run lists everything and compares it with the last run.

Changed pages get written, and pages that have gone missing get a removal marker.

The trade-off is freshness, because a change can wait up to 15 hours.

For internal docs, I think that's fine.

And if it isn't, the schedule is easy to change.

So let's follow one of those scheduled runs and see what it actually does.

**Not spoken:**
- Timing: `infra/constructs/sync-timing.ts`. Gaps between runs: 9 and 15 hours. A start is not a completed run.
- Change detection: GitLab compares commit SHAs; Confluence compares page versions. Unchanged content is never rewritten.
- Optional, if time: "There's also no managed connector that covers both. AWS has no GitLab connector, and new Confluence connectors aren't supported on a Knowledge Base like ours. So we own the import code." (`docs/system/alternatives-and-cost.md`.)

**Reference (not spoken):**
- Evidence type: constraint (connector coverage) and project decision (schedule).
- Likely question: "Why not on every change?" Public endpoint, Confluence app, no deletion events, little gain at 2 runs a day.
- Synth check (2026-12-03): 2 `AWS::Scheduler::Schedule` resources, `cron(0 3,12 * * ? *)` in UTC, inputs `{"source":"gitlab"}` and `{"source":"confluence"}`.
- Sources: D-211; infra/constructs/sync-timing.ts (SYNC_SCHEDULE_HOURS_UTC = [3, 12]); D-149 and docs/system/alternatives-and-cost.md (Confluence connector closed to new customer-managed Knowledge Bases since 2026-09-30); ingestion/core/gitlab-scope-adapter.ts (GitLabScopeAdapter); ingestion/core/confluence-scope-adapter.ts (ConfluenceScopeAdapter).

## 14. How an edited page reaches the corpus bucket

*5 · Import*

Let's say someone edits a payments page in the PAY space in Confluence.

At 03:00 or 12:00, the schedule starts one ImportSource run for that source.

The pink dashed box is that run.

[click] First, it takes the source's lock in DynamoDB.

If another run still holds it, this run just skips.

[click] Then each space gets its own child run.

The importer Lambda takes its token from Secrets Manager.

And it copies only the changed pages, each with its metadata file, into the corpus bucket.

So that's our payments page, now in S3.

[click] Finally, it removes the content of any space that has left the configuration.

And it puts one small indexing request on SQS, with no documents in it.

The lock stays held, because indexing takes it over next.

So that's a normal run.

**Not spoken:**
- States checked against `cdk synth` (2026-12-03): `infra/constructs/import-source-construct.ts`, `import-batch-steps.ts`. To keep the slide short, the diagram leaves out SelectSource, ImportSafe? (sends a child that returned unsafe to the failure path before cleanup), ImportResult? (checks the result is valid, then sends an index request unless a removed scope is still in the corpus or every project or space was unreadable), RequestSent, and the child's ImportComplete? and WaitForRetryAfter.
- A skipped run (lock held) is not a failure and sends no email.
- The metadata file holds the page URL, the title, when the page changed and whether it is deprecated. A page that has gone from Confluence gets a removal marker instead: our copy and its metadata file are deleted.
- If Confluence asks the importer to slow down, the child run waits as long as it is asked to (WaitForRetryAfter).
- Map concurrency: default 1, cap 40 per source. The importer saves its progress in the scope's state file after each batch of up to 25 documents, so a large space never needs 1 long Lambda call. The state file is 1 JSON file per project or space in the corpus bucket.
- Confluence pages are stored as rendered HTML (our own Markdown converter lost macros). GitLab: `.md` files only.
- The index request has 5 keys (`contracts/sync-protocol.contract.json`).
- If 1 space can't be listed, the import still counts as complete, with `partial` set. If a document can't be read, the import is incomplete: the request still goes out, but the last complete sync doesn't move. After 3 runs in a row the document is held back, and the import counts as complete again.

**Reference (not spoken):**
- Checked against `cdk synth` (both sources configured, 2026-12-03). ImportSource has 15 states: SelectSource, AcquireImport, Acquired?, Skipped, ImportProjectsOrSpaces, ImportSafe?, CleanupRemovedContent, ImportResult?, SendIndexRequest, RequestSent, MarkDraining, DrainBeforeRelease, Release, NotifyFailure, ImportFailed. The Map child (Distributed, STANDARD) has 5: ImportBatch, ImportComplete?, WaitForRetryAfter, ReturnImportResult, ReturnUnsafeWrites. The diagram leaves out SelectSource (a Pass state that picks the source settings), ImportResult? (Choice), RequestSent (Succeed), ImportComplete? (the loop test in the child) and WaitForRetryAfter (Wait).
- AcquireImport is a Lambda invoke (the acceptance Lambda does the conditional put on the lock record), not a direct DynamoDB call. The failure states are on the next slide.
- Owner 2026-12-03: 6 clicks were too many and the slide said too much; now 3 clicks, 1 spoken line per click.
- Space names on the diagram are illustrative.
- Rendered HTML replaced our own Markdown converter (D-126). It rests on an observed failure, not a measured format comparison.
- Sources: infra/constructs/import-source-construct.ts; infra/constructs/import-batch-steps.ts; infra/constructs/sync-timing.ts (importTimeout 12 h, importerLambdaTimeout 15 min, MAX_IMPORT_CONCURRENCY = 40, default concurrency 1, requestsPerMinute 200 and 300); ingestion/aws/source-lock.ts (acquireImport); contracts/sync-protocol.contract.json (indexRequest, 5 keys); ingestion/core/scope-run.ts (runScope); ingestion/handlers/cleanup-removed-content.ts (handle); ingestion/core/cleanup-by-prefix.ts (cleanupByPrefix); contracts/document-metadata.contract.json; D-126; D-257; D-265; ADR-0022.

## 15. When an import fails

*5 · Import*

But what happens if an import fails?

*(the diagram plays on its own, about 15 seconds, then holds; talk through the final picture)*

There are 2 ways it can end.

And what decides it is whether an importer call could still be running.

If a space or the cleanup failed, an importer call could still be running.

So the run first marks the lock in DynamoDB. From then on the importer saves no more progress, and the wait gives a batch that is still running time to finish.

Then it waits 16 minutes.

That's longer than any importer call can run, because the importer Lambda stops at 15 minutes.

After that, it deletes the lock, sends one email through the OpsAlerts topic, and ends as ImportFailed.

Now, if no importer call was running, for example when taking the lock, listing the spaces or sending the indexing request failed, there's nothing to wait for.

So it deletes the lock straight away and sends the same failure email.

Either way, nothing is left writing, the lock is gone, and someone gets an email.

And notice that all of this happens per source.

**Not spoken:**
- First candidate to skip if running late: say only "If an import fails, it makes sure nothing is still writing, deletes the lock and sends an email."
- The animation plays on its own when the slide opens (about 15 seconds, no clicks); print and export show the final state.
- 16 minutes is `drainWait` (960 s) against the 15-minute importer Lambda timeout (`sync-timing.ts`). Redrive is denied (`SyncNoRedrive`) because it would reset the timeout.
- "Mark the lock": MarkDraining sets `draining` on the lock record; the importer checks the lock before each state write and stops when it sees `draining` (`assertOwner` in `ingestion/core/source-lock-port.ts`, called from `write` in `ingestion/core/scope-run.ts`). A batch that is already writing its documents can finish those writes before the next check.
- The email goes to the address subscribed to the OpsAlerts SNS topic (context `opsAlertEmail`; display name `rag-ops-alerts`), subject "RAG sync: import failed".

**Reference (not spoken):**
- Checked against `cdk synth` (2026-12-03): Map catch, CleanupRemovedContent catch and the ImportSafe? branch for an unsafe child and the ImportResult? branch for a deferred cleanup (error name CleanupDeferred: a removed scope is still in the corpus) go to MarkDraining (dynamodb:updateItem) → DrainBeforeRelease (Wait 960 s) → Release (dynamodb:deleteItem) → NotifyFailure (sns:publish, subject "RAG sync: import failed") → ImportFailed. AcquireImport catch, SendIndexRequest catch (after 3 retries) and the ImportResult? default go to Release. MarkDraining and Release catches go to NotifyFailure.
- Sources: infra/constructs/import-source-construct.ts; infra/constructs/sync-timing.ts (drainWait 960 s); infra/ingestion-stack.ts (denyRedrive); D-265; D-74.

## 16. Each source syncs independently

*5 · Import*

Each source has its own schedule.

Its own runs.

And its own lock.

The only things they share are the queue, the lock table and the Knowledge Base, and each source has its own row in that table.

Let me show you why that matters.

[click] At 03:00, both imports start, and each one takes its own lock.

[click] Now let's say Confluence fails.

It releases its lock and sends an email.

But GitLab isn't affected, so it carries on and hands its lock straight to indexing.

[click] Indexing then touches only the GitLab data source.

There's 1 Knowledge Base, with 2 data sources, 1 for GitLab and 1 for Confluence.

A data source is one source's part of the Knowledge Base.

[click] When it's done, GitLab records its last complete sync and releases the lock, and Confluence tries again at 12:00.

So why is the lock there at all?

It's there so that 2 overlapping runs can't let an older copy overwrite newer pages.

As for where this stands, it runs in our dev account against a stand-in for both sources.

The schedules are switched off.

And no sync from the real sources has run yet.

So that's import.

The pages are in the bucket, but nothing can search them yet.

**Not spoken:**
- Status, confirmed 2026-12-03: the live acceptance record of the resumable export (deleted; in git history) said dev runs commit `ca8b0d8` (deployed 2026-12-02) on the source mock, schedules disabled. The dev account agrees: both stacks `UPDATE_COMPLETE` (2026-12-02 and 2026-12-03), the ImportSource and IndexSource state machines exist, the source mock Lambda exists, and both ImportSource schedules are `DISABLED`. The decision-log heading for this work in `docs/decision-log.md` still says "not deployed"; that entry is out of date, not the sentence.
- The Confluence failure on the slide is illustrative.
- Lock recovery: if a run dies holding a lock, the next schedule takes it over only once the holder has ended and nothing can still write (`acquireImport` and `takeOver` in `ingestion/aws/source-lock.ts`).

**Reference (not spoken):**
- Synth (both sources configured, 2026-12-03): 2 `AWS::Scheduler::Schedule` (1 per source), 1 ImportSource and 1 IndexSource state machine (1 execution per source), 1 queue `IndexSourceRequests` with a Lambda consumer, 1 DynamoDB table, 2 `AWS::Bedrock::DataSource` on 1 Knowledge Base. IndexSource states: AcceptIndexRequest, StartIngestionJob, RecordIndexJob, WaitJob, GetJob, Finished?, FinaliseResult, Notify, Failed, Done.
- Takeover rules: the holder run has ended; for an indexing holder, no ingestion job is still active; for an import holder, its drain end (`drainUntil`) has passed if it was already draining, otherwise its expiry plus 960 s; the conditional put succeeds.
- Sources: ingestion/aws/source-lock.ts (acquireImport, takeOver, commit, release); infra/constructs/index-source-construct.ts (queue, DLQ, consumer batch size 1, AcceptIndexRequest); infra/constructs/sync-timing.ts (IMPORT_LOCK, INDEX_LOCK, drainWait, queueHandoff, maxReceiveCount 5); ingestion/handlers/finalise-index.ts (finalise, handleFinalise); ADR-0022; D-265.

## 17. Phase 2: indexing documents for search

*6 · Indexing*

Now that we've got the documents in S3, the next thing we need to do is make them searchable by meaning.

That is indexing, phase 2.

It's the bottom right of the map, inside the green dashed box.

You might be wondering why there's a queue in between.

It means the import never has to wait on Bedrock.

And a request isn't lost if indexing can't start.

So let's look at what happens once that request is on the queue.

**Not spoken:**
- Queue: `IndexSourceRequests`, retention 14 days, dead-letter queue after 5 receives; both alarmed.
- Optional, if asked "Why a Knowledge Base for indexing but not for questions?": "Indexing is where the managed service does real work: parsing, splitting, embedding, writing. At question time we need hybrid search, and the Knowledge Base query APIs don't offer it on S3 Vectors. So Bedrock builds the index, and our code reads it." (See `docs/decision-log.md`.)

**Reference (not spoken):**
- Evidence type: project decision (Knowledge Base for indexing, native CloudFormation, D-109); constraint (no HYBRID search type on a Knowledge Base on S3 Vectors, D-180).
- Sources: components/anim/CoreMap.vue (TRACE.index); infra/constructs/index-source-construct.ts; infra/constructs/s3-vectors-kb-construct.ts; ADR-0017; D-109; D-180; D-203; D-235.

## 18. We run the job; Bedrock does the indexing

*6 · Indexing*

Looking at the colours here, blue is ours.

That is the IndexSource state machine.

And green is AWS, which is the ingestion job.

Our code never splits or embeds anything itself.

[click] A consumer Lambda reads the request from the queue and starts one run.

The run is named after the import.

So if the same message turns up twice, the duplicate starts nothing.

Then the run takes over the lock.

[click] StartIngestionJob asks Bedrock for one job on this source.

[click] Then the job id goes onto the lock record, so a later run can check on it.

[click] And every 60 seconds, the run polls the job's status.

There's no limit on the number of polls, but the whole run times out after 24 hours, and a timeout raises an alarm.

[click] Meanwhile, Bedrock reads the documents, including our payments page, and splits them into chunks.

[click] Titan turns each chunk into 1,024 numbers, and they're written into S3 Vectors.

[click] When the job ends, FinaliseResult decides the outcome.

[click] If the job was clean, and the import before it was complete, it records the last complete sync and releases the lock.

Only now can a question find that edit.

[click] If the job failed, or a document failed, it sends one email, and the run ends as Failed.

Now, I went quite quickly past one step there.

The step where Bedrock splits the documents into chunks.

**Not spoken:**
- Checked against `cdk synth` (2026-12-03): 10 states, `infra/constructs/index-source-construct.ts`. Start retries 3 times, 300 s apart, if the Knowledge Base is busy. IndexSource times out after 24 hours.
- Clean means COMPLETE, 0 failed documents, and a complete import (`finalise` in `ingestion/handlers/finalise-index.ts`).
- No email for a clean job after an incomplete import, or when a newer import is already recorded: the run ends Done, and the last complete sync stays as it was (`SUCCESSFUL` in `index-source-construct.ts`: indexed, superseded, or released with importIncomplete).
- Removed pages: the data sources use `dataDeletionPolicy: DELETE`, so their vectors should leave at the next complete job. Not shown live (DATA-02). Do not claim it.
- AWS allows 1 active ingestion job per Knowledge Base (only if asked): the default quota for a customer-managed KB is 1 concurrent ingestion job (AWS ML blog on Managed KB quotas), and dev check L8 got `ConflictException` while a manual job ran (live acceptance record, deleted; in git history).

**Reference (not spoken):**
- Checked against `pnpm exec cdk synth -c gitlabProjects=… -c confluenceSpaces=…` on 2026-12-03 (`IndexSourceMachine`): 10 states, StartAt AcceptIndexRequest, TimeoutSeconds 86400. AcceptIndexRequest (Lambda) → StartIngestionJob (`bedrockagent:startIngestionJob`, retry Conflict, ServiceQuotaExceeded, Throttling 3 × 300 s; catch → FinaliseResult) → RecordIndexJob (`dynamodb:updateItem`; catch → Notify) → WaitJob (60 s) → GetJob (`bedrockagent:getIngestionJob`) → Finished? (Choice: finalised and indexed, superseded or importIncomplete → Done; finalised otherwise → Notify; job COMPLETE, FAILED or STOPPED → FinaliseResult; default → WaitJob). FinaliseResult (Lambda) → Finished?. Notify (`sns:publish` to OpsAlerts) → Failed. Accept and FinaliseResult Lambda errors → Notify.
- The SQS consumer is a Lambda with an SQS event source (`handler` in ingestion/handlers/index-consumer.ts); the queue has visibility 180 s, retention 14 days, maxReceiveCount 5.
- The email goes to the address subscribed to the OpsAlerts topic (context `opsAlertEmail`).
- DOC-01 drift: a comment in s3-vectors-kb-construct.ts says DELETE removes removed documents on the next sync; ADR-0021 says it applies when a data source is deleted.
- Sources: components/anim/IndexWalk.vue; infra/constructs/index-source-construct.ts; infra/constructs/sync-timing.ts; ingestion/handlers/finalise-index.ts (finalise, handleFinalise); ingestion/aws/source-lock.ts (acquireImport, takeOver, commit, release); contracts/runtime-constants.ts (EMBEDDING_DIMENSIONS = 1024); ADR-0022; D-265; DATA-02. Reference diagram: docs/assets/diagrams/sync-index.svg.

## 19. Chunking

*6 · Indexing*

So let's talk about chunking.

How we cut the documents matters.

A chunk is what we search, and it's also what we cite.

Bedrock offers 4 strategies.

Fixed size.

Hierarchical.

Semantic.

And none.

To compare them, here's an invented payments page.

[click] *(1 animation, about 7 seconds: the cuts, then the split fact, then overlap)*

Fixed size cuts every so many tokens, and a token is roughly three-quarters of a word.

But look at what happens here.

"They cannot buy gift cards" ends up in a chunk without the sentence that says who "they" are.

And the refund sentence gets cut in half.

So if you ask "How long do refunds take?", neither half answers it.

One way to deal with that is overlap.

It repeats the end of each chunk in the next one, so the fact appears whole at least once.

But overlap patches the cut.

It doesn't prevent it.

[click] Semantic chunking works differently.

It cuts where the meaning changes, so each chunk tends to hold one topic.

[click] Hierarchical searches small child chunks and returns a big parent section.

AWS says not to use it with S3 Vectors.

That's because the parent text goes into the metadata and can hit the metadata size limit.

And it still cuts at fixed counts.

[click] So I chose semantic, and it's configured in the Knowledge Base.

The reason I went this way is that our pages already have sections and paragraphs.

And chunks about one thing match better and cite better.

There is a gap, though.

A chunk is capped at 512 tokens, so a long section on one topic gets cut at the cap, with no overlap.

And I haven't compared the strategies on company docs.

So let's see what that choice looks like in code.

**Not spoken:**
- AWS quote (checked 2026-12-03, Bedrock user guide "How content chunking works for knowledge bases"): "Hierarchical chunking is not recommended when using S3 vector bucket as your vector store."
- Semantic chunking has no overlap setting in Bedrock. Owner decision 2026-12-03: leave the 512-token gap for now (research: `.claude/research/semantic-chunking-overlap.md`).
- Optional, if asked about overlap evidence: studies that measured it (Chroma 2024; arXiv 2601.14123) found little or no gain, even for fixed-size chunks. None measured overlap on semantic chunks.
- Before this, the system used fixed-size 512-token chunks with 20% overlap.
- The page on the slide is invented (`components/anim/ChunkCompare.vue`).

**Reference (not spoken):**
- AWS quote, checked 2026-12-03: Bedrock user guide, "How content chunking works for knowledge bases" (kb-chunking.html), Hierarchical chunking note: "Hierarchical chunking is not recommended when using S3 vector bucket as your vector store. When using high number of tokens for chunking (over 8000 tokens combined), you may run into metadata size limitations." Also the KB setup page, "Using Amazon S3 Vectors": parent-child relationships and hierarchical context "are stored as non-filterable metadata in Amazon S3 Vectors". Cited in ADR-0021, Alternatives 2.
- Overlap evidence: Chroma, "Evaluating Chunking Strategies for Retrieval" (2024): 400-token chunks with 0 overlap had slightly higher recall than with 200 overlap; Bennani and Moslonka, arXiv:2601.14123 (2026): "overlap provides no measurable benefit". No study measured overlap added to semantic chunks. Summary in .claude/research/semantic-chunking-overlap.md.
- API reference ChunkingConfiguration: FIXED_SIZE, HIERARCHICAL, SEMANTIC, NONE. Evidence type: external guidance, not compared on our documents.
- The console also shows "Default chunking" (about 300 tokens, keeps whole sentences); it is the default setting, not a fifth API strategy. Semantic chunking calls a foundation model during ingestion, so it costs more than fixed size (kb-chunking.html, read 2026-12-03).
- Sources: components/anim/ChunkCompare.vue (invented page); ADR-0021; D-128.

## 20. The chunking settings live in the data source

*6 · Indexing*

This is all of our chunking code.

Bedrock does the parsing, the splitting, the embedding and the writing, and we just configure it.

*(point to: the SEMANTIC line, then the line under it)*

If you look at the highlighted line that says SEMANTIC, that's where we pick it.

The line under it has the 3 settings.

The first is 512, which is the most tokens a chunk can have.

Then a buffer of 1 means Bedrock embeds each sentence together with the one before and the one after, and compares each group with the next one.

And 95 is the breakpoint percentile threshold.

A new chunk starts only where the difference in meaning between neighbours is in the top 5% of all those gaps in the document.

So a higher number gives fewer, bigger chunks.

Before this, the system used fixed-size chunks of 512 tokens.

I kept 512, so the prompt size stays comparable.

But these are starting values, not ones I've measured.

*(point to: the name, at the top)*

And chunking can't change in place.

The name reads "s3", then the source, then "sem", which is short for semantic.

A chunking change replaces the data source, and the new one can't reuse a name that's still in use, so that suffix has to change as well.

So that's how the chunks are made.

Each one is then embedded and written into S3 Vectors.

**Not spoken:**
- Source: `infra/constructs/s3-vectors-kb-construct.ts` (`CfnDataSource`); the slide wraps `semanticChunkingConfiguration` onto 3 lines.
- 512 rationale: Titan V2 accepts up to 8,192 tokens, so there is room to raise it if evaluation shows chunks are too small.
- AWS values, checked 2026-12-03: the AWS ML blog on advanced chunking recommends buffer 1 and breakpoint 95, but max tokens 300, not 512. So 1 and 95 match AWS; 512 is our own choice (the old fixed-size ceiling). Do not call 512 an AWS value. Spoken only as "starting values".
- In production the old data source is retained on replacement, so its vectors stay until someone deletes them by hand.
- Breakpoint percentile threshold, AWS wording (API reference SemanticChunkingConfiguration, read 2026-12-03): "adjacent sentences that are less similar than that percentage of sentence pairs are divided into separate chunks. For example, if you set the threshold to 90, then the 10 percent of sentence pairs that are least similar are split." Range 50 to 99; buffer size 0 or 1. User guide kb-chunking.html: "A higher threshold results in fewer chunks and typically larger average chunk size." Chunks over maxTokens are split again.
- Name: `-s3-` marks the S3 data source, the suffix is the prefix name (`gitlab`, `confluence`), `-sem` marks semantic chunking (CloudFormation creates the replacement before deleting the old one, so the same name would conflict).

**Reference (not spoken):**
- Shown lines are copied from the `CfnDataSource` block. Line 5 stands for the omitted `dataSourceConfiguration` block, and `semanticChunkingConfiguration` is wrapped onto 3 lines to fit at 18 px. The source has it on 1 line. The synthesized template (2026-12-03) has the same 3 values on both data sources, `rag-s3v-kb-s3-gitlab-sem` and `rag-s3v-kb-s3-confluence-sem`.
- 512: ADR-0021 line 11 ("the same ceiling as before, so the prompt size stays comparable"); it also keeps the eval baseline comparable. Titan V2 takes 8,192 tokens, and SemanticChunkingConfiguration accepts maxTokens from 1 to 8,192.
- Sources: infra/constructs/s3-vectors-kb-construct.ts (CfnDataSource, lines about 209-230); ADR-0021; D-22; D-128; AGENTS.md "Cannot change in place".

## 21. Vector store considerations

*6 · Indexing*

Now, I've been saying S3 Vectors all along.

So let me explain why I picked it, out of 3 realistic options.

[click] The first was the managed Knowledge Base.

Ours is a Knowledge Base too, but we bring our own vector store.

The managed one gives you hybrid search, a reranker, connectors and scheduled sync.

Hybrid search means searching by meaning and by keywords together.

But Bedrock picks the store and runs it for you, so there's very little we can choose or change.

And that lack of control worried me.

[click] The second was S3 Vectors, which is an index in our own vector bucket.

You pay per use, so that's storage, plus a small charge per query.

And it costs almost nothing when nobody's asking.

There's no cluster to run.

And it now does keyword search too, so one query gives us hybrid search.

It does have limits, though.

There's a cap on metadata per vector.

And the dimensions and the metric are fixed when you create the index.

[click] The third was OpenSearch Serverless.

That is a full search engine, and it gives you hybrid search through the Knowledge Base.

But it's priced per hour of compute capacity, and there are limits to manage.

[click] In the end I chose S3 Vectors, because of its pricing model.

This is an internal tool with light, uneven traffic, and that suits paying per query.

I didn't benchmark the 3, though.

If quality or latency falls short, I'd revisit it.

So what does one of those vectors actually look like?

**Not spoken:**
- Managed Knowledge Base is closed. Its reranker works only with its own embedding model, and AWS doesn't say where its managed models run, so the EU rule would be unconfirmed.
- S3 Vectors prices (eu-west-1, `docs/system/alternatives-and-cost.md`): 0.06 USD per GB-month; 0.0025 USD per 1,000 queries.
- Load, if asked: the docs plan for about 25 daily users, and the production cap is 125 questions a day. The 100 users in `alternatives-and-cost.md` is only the Amazon Q Business price-list basis, not our load.
- The same file says the S3 Vectors engine was "chosen to own the vector store, not for cost" (owner 2026-11-18). The slide (owner R3-11) gives cost and pricing model as the reason. Be ready to say both: control first, and the pricing model fits.
- OpenSearch Serverless: AWS allows a minimum of 0 OCUs (scale to zero) only for a NextGen collection group; a Classic group's minimum is 1 (AWS developer guide, "Collection group capacity limits"). So do not claim a standing cost in general. The narration says only how it is priced.
- Why Titan V2: in eu-west-1, the documented default for Knowledge Bases, 1,024 is its default size. Not benchmarked.

**Reference (not spoken):**
- Managed Knowledge Base facts (hybrid always on, managed reranker with the managed embedding model only, connectors, sync scheduling, price): docs/system/alternatives-and-cost.md:65, marked VERIFIED 2026-11-18; "Bedrock picks and runs its vector store": :23-24 and D-149 (data store "managed completely by Bedrock", kb-build-managed.html, read 2026-11-25). Closed by the owner: D-149.
- Sources: ADR-0017; D-148; D-149; D-180; D-22; D-25; archived ADR-0015 (Aurora); contracts/runtime-constants.ts (EMBEDDING_DIMENSIONS); infra/constructs/s3-vectors-kb-construct.ts (CfnIndex, DEFAULT_EMBEDDING_MODEL_ID).

## 22. What is stored with each vector

*6 · Indexing*

This is one real vector from our dev index.

I read it with GetVectors, and it holds 3 things.

First, there are the 1,024 numbers, which are what the search compares.

Second, there's the original chunk of text, so a match brings back words for the prompt.

And third, there's the metadata.

That's the name, the link, the source, the date and the deprecated flag, all copied from the import's metadata file.

The link is what becomes the citation, and deprecated pages get skipped.

So that's indexing.

Every changed page is now chunks, numbers and metadata in S3 Vectors, ready to be searched.

**Not spoken:**
- Image: `/screenshots/s3-vectors-vector.png`, a labelled rendering of 1 read-only GetVectors result (2026-12-03).
- Deprecated flag, if asked: for Confluence it comes from the space's complete label listing, so a `deprecated` label is caught even on a page with more than 50 labels (the page body returns only the first 50).
- Limits, only if asked (owner R3-14: not on the slide): 1 KB and 35 keys of custom metadata per vector; the importer holds a document back at 921 bytes or 30 keys, because a file over 1 KB is skipped with no alarm.

**Reference (not spoken):**
- Synthesized index (2026-12-03): NonFilterableMetadataKeys AMAZON_BEDROCK_TEXT, AMAZON_BEDROCK_METADATA, url, title, commit.
- AWS docs checked 2026-12-02: Amazon S3 user guide, "Using S3 Vectors with Amazon Bedrock Knowledge Bases" (up to 1 KB of custom metadata and 35 metadata keys per vector); "Limitations and restrictions" (filterable metadata 2 KB per vector).
- Sources: contracts/document-metadata.contract.json; infra/constructs/s3-vectors-kb-construct.ts (NON_FILTERABLE_METADATA_KEYS); src/implementations/s3vectors/hybrid-retrieval.ts (deprecated filter); ingestion/core/gitlab-content.ts (buildMetadata); ingestion/core/confluence-content.ts (buildPageMetadata); ingestion/core/metadata.ts (checkBudget, fit); D-25; D-44; D-163; D-316 (deprecated flag from the complete label listing).

## 23. Phase 3: answering a question

*7 · Answering*

Alright.

So now every chunk sits in the vector store, with its text and its metadata.

The next thing I started thinking about was how we actually want to use it.

That is phase 3, answering.

It's the top of the map, inside the blue dashed box, where every question comes through API Gateway to one Query Lambda.

But before that, where do people actually ask their questions?

**Not spoken:**
- Keep this short. "Asking a question, end to end" walks the full path; do not walk it twice.

**Reference (not spoken):**
- Likely question: "Why not the Knowledge Base Retrieve API at query time?" Bedrock Knowledge Bases offer no hybrid search on an S3 Vectors store, so the Lambda calls `QueryVectors` itself (D-180, D-235).
- Sources: components/anim/CoreMap.vue (TRACE.query, captions.query); src/modules/router/router.ts:64-102; src/implementations/s3vectors/hybrid-retrieval.ts:31 (DEFAULT_NUMBER_OF_RESULTS = 12), 56; src/implementations/bedrock/converse-generation.ts:155-185; src/modules/answering/answer-policy.ts:53-90.

## 24. How to query the Knowledge Base

*7 · Answering*

There were 2 places I landed on.

The first is Backstage, because that's where our docs already live, so the answer can sit right next to its pages.

The second is your coding agent, so Cursor, Kiro or something similar, through a skill.

That way you get cited answers without leaving the editor.

*(point to: the command)*

If you've got a laptop open, copy this command and add the skill now.

I'll give you a minute.

*(pause)*

So let's start with Backstage.

**Not spoken:**
- PLACEHOLDER: the install command on the slide is a placeholder. The repo skill is `skills/ask-hiba/SKILL.md` (`name: ask-hiba`). The real install command and publishing location are still open `[OWNER]`.
- Every question from the room spends the shared dev daily cap (40). Raise `dailyCap` before the talk, or the Backstage demo can get 429.
- The skill reads the API base URL from `ASK_THE_DOCS_URL`; for the talk that is the dev API, which has no authentication (`apiProtection` `none`). Sharing that URL shares access.
- The title says "Knowledge Base", but the question path reads S3 Vectors directly. Do not say "query the Knowledge Base" out loud.

## 25. Querying the Knowledge Base through Backstage

*7 · Answering*

*(point to: the strip)*

For Backstage, I built a plugin, and it comes in 2 parts.

The frontend shows the conversation, the citations, a warning when the docs might be out of date, and the feedback buttons.

The backend runs on the Backstage server, and it passes the question on to API Gateway.

Each citation opens the original page.

The API keeps the conversation messages in a DynamoDB table, ConversationTable, for 24 hours, and the browser only holds a session id.

Why 24 hours?

It started as the lifetime of a Bedrock Knowledge Base session, which is what we used for follow-ups at first.

And the questions people type are worth keeping only as long as a conversation lasts.

That means if you reload the page, you start a new conversation.

When you ask a follow-up, the server reads the latest turns and turns your follow-up into a full question before the search.

So "and which of those work for click and collect?" still finds the right pages.

It keeps the latest 6 turns, and that number is a setting.

So let me show you how that looks.

**Not spoken:**
- The table keeps the last 6 turns per session (setting `conversationWindowTurns`); the expiry is a `ttl` 24 hours after the last turn (`infra/retrieval-stack.ts:61`). An expired item is not read, so the next question starts a new session; DynamoDB deletes it later.
- Why 24 hours: the value came from the Bedrock Knowledge Base session lifetime, about 24 hours (AWS re:Post `bedrock-reuse-knowledge-base-session`), and question text is personal data, kept 24 hours. Nothing else sets 24 hours on its own merits.
- Follow-ups (from the removed slide "Managing conversations", owner 2026-12-03): Converse keeps no session, so we store the turns. 1 extra model call (temperature 0, no guardrail, SEC-03) rewrites the follow-up as a full question for the search; the answer call sees the original words plus the history. If the rewrite fails, the search uses the original question. The turn is saved before the answer returns. Every question, follow-ups included, costs 1 of the daily cap. If asked why not Bedrock sessions: RetrieveAndGenerate keeps its own sessions, but it can't run hybrid search on S3 Vectors, so we moved to Converse. Sources: src/implementations/bedrock/converse-generation.ts, src/modules/router/router.ts:87-92, src/implementations/dynamo/dynamo-conversation-store.ts.
- Citation cards show only the link to the page. The chat shows no related-page links.
- If asked "Does the answer stream?": no. The answer arrives whole, in 1 response, because the grounding check needs the complete answer before anyone reads it.
- Both plugins are built and tested against Backstage 1.51.0; a company Backstage host hasn't installed them yet.
- Sources: `frontend/packages/backstage-plugin-rag/src/chat/conversation.ts`, `CitationCard.tsx`; `frontend/packages/backstage-plugin-rag-backend/src/router.ts`.

**Reference (not spoken):**
- Citations render as links (`CitationCard.tsx`, `href`); there is no related-pages list (D-268). Answers do not stream (D-325).
- Sources: frontend/packages/backstage-plugin-rag/src/chat/RagChat.tsx, CitationCard.tsx, AnswerView.tsx, conversation.ts:4-7 (server keeps 6 turns by default for 24 h; the client keeps only the session id and the shown thread, in memory); frontend/packages/backstage-plugin-rag-backend/src/router.ts; frontend/packages/backstage-plugin-rag/README.md (Backstage 1.51.0 versions; ADR-0019: Backstage is the intended route).

## 26. Querying the Knowledge Base using an agent skill

*7 · Answering*

This is the skill, a short instruction file that the agent reads.

*(point to: the front matter)*

The description is what tells the agent when to use it.

The steps tell it how to call the API.

How to read each response.

And how to report every cited page.

So it's the same API and the same checks as Backstage.

Why not an MCP server?

MCP isn't approved here yet, so the route I went down was a skill.

And a skill needs no extra infrastructure, which I liked.

There's one limit, though.

The agent writes its own reply from our answer, and that step is outside our checks.

So the skill tells it to keep the citations, and to label anything it adds as "Not from the docs".

Let me show you that in action.

**Not spoken:**
- MCP: the Model Context Protocol, the standard way for agents to call tools. Define it only if someone asks.
- "MCP isn't approved here yet" is the owner's statement (talk-script.md) `[OWNER]`; the rule allows only an MCP server we write ourselves. Confirm the wording with the policy owner.
- A skill is instructions, not a security boundary: it adds no access control.
- The image is the real file, lines 1 to 16. The base URL is not in the file: the agent reads it from `ASK_THE_DOCS_URL`.

**Reference (not spoken):**
- The skill is named `ask-hiba` in this repo, the same name as on the previous slide.
- The image is the real file, rendered in an editor style (scratch script, Playwright); text verbatim, lines 1 to 16.
- [VERIFY] "A company MCP gateway isn't approved yet": an owner statement; no decision-log entry found for the skill.
- Sources: skills/ask-hiba/SKILL.md (steps, status table, follow-ups, feedback, "Not from the docs:"); docs/connect-ai-coding-tool.md; D-152; D-162; D-324 (skill renamed).

## 27. Staleness and cost management

*7 · Answering*

*(point to: the Query Lambda and the SystemStateTable)*

Now that you've seen it work, let's look closer at the question path.

Before the Lambda spends anything, it reads the SystemStateTable, which is a DynamoDB table, and it's asking 2 questions.

Is the index fresh?

And are we still allowed to spend?

[click] On freshness, we look at the oldest last complete sync, across all the sources.

If it's more than 48 hours old, we still answer, but the answer is flagged as possibly out of date.

And if that read fails, we still answer, with the index age shown as unknown.

I'd rather warn people than refuse them.

[click] The spend stop is the monthly limit, and it's configured.

The monthly budget is set in configuration: 84 dollars in dev, and 263 for production.

When AWS Budgets sees that the month's actual spend has reached that budget, a small Lambda sets the stop.

Then every question gets a 429 until someone clears it.

[click] The daily cap is the everyday limit: a number of questions per day, set in configuration.

It's 40 in dev, and 125 is proposed for production.

Over the cap, every question gets a 429 until the next day, in UTC.

It's one count for everyone, and each question adds 1 to it with a single conditional write, so 2 questions at the same moment can't both slip past the cap.

So why have both?

Billing data lags by hours, so the cap is what acts straight away.

And it resets each day.

[click] All of this runs before any model call.

So a stopped question costs only a couple of DynamoDB calls.

That's what happens before any money is spent.

Now let's follow the rest of the path.

**Not spoken:**
- Reads and writes (`src/implementations/dynamo/dynamo-cost-guard.ts:1-6, 75, 84-105`): the Spend stop is read with a strongly consistent `GetItem` (`ConsistentRead: true`). The cap is 1 `UpdateItem` per question, `ADD 1` with `ConditionExpression: attribute_not_exists(#c) OR #c < :cap`. DynamoDB applies conditional writes on 1 item one at a time, so the cap is exact under concurrency without a lock or a read first. That is the AWS-documented pattern for a conditional atomic counter. No idempotency item: a retry counts again.
- Spend stop: `CostControlConstruct` is always deployed (`infra/retrieval-stack.ts:128`): a MONTHLY AWS Budget, 100% ACTUAL, to an SNS topic, to the Budget watcher Lambda, which sets the item. Budgets data updates up to 3 times a day, so it acts late.
- 48 h: `contracts/query-settings.ts` `indexWarnAfterHours`. 40: `DEFAULT_DAILY_CAP`. 125 and 263 USD: `deployment/production.json`. Dev budget 84 USD (`infra/config.ts`).
- Order: freshness check, then cost guard, then generation (`src/modules/router/router.ts`). Spend stop: `infra/lambdas/budget-watcher/index.ts`.
- A failed status read answers with an unknown index age (`index.updatedAt` null, `stale` true); the read error goes only into the audit record, as `indexReadError`. The chat shows "Docs not refreshed yet" with the out-of-date warning.
- There is no switch that stops answers for content reasons. In an emergency the Spend stop stops every answer.
- Neither cost control stops import, indexing or storage.

**Reference (not spoken):**
- Freshness read: src/implementations/dynamo/dynamo-freshness-check.ts; src/modules/router/router.ts (`readIndex`, `indexReadError`); frontend/packages/backstage-plugin-rag/src/chat/answer-view.ts (`toIndexView`); ADR-0027; D-313.

## 28. Asking a question, end to end

*7 · Answering*

So here's one question, from start to finish.

If you follow the arrows, every step starts or ends at the Query Lambda.

[click] Number 1, the question comes in through API Gateway.

Number 2, the Lambda reads the SystemStateTable, for the checks we just saw.

At 3, the Lambda embeds the question with Titan.

Number 4 is one query to S3 Vectors.

It sends both the vector and the question text, and that is what makes it hybrid.

At 5, up to 12 chunks come back, already ranked.

At 6, it calls the model through the Bedrock Converse API, with a guardrail attached.

At 7, a second guardrail checks grounding.

And at 8, the answer goes back with its citations.

It comes back whole, in one response, and it doesn't stream, because the grounding check needs the complete answer first.

Grounding means the cited chunks support the answer, and I'll come back to guardrails in a few slides.

There's a step that isn't drawn.

Before the answer goes back, an audit record is written, and if that write fails, the answer is withheld.

So why not just use Bedrock's managed RetrieveAndGenerate call?

Because it can't run hybrid search on S3 Vectors.

That means more of this is our own code, but it's all in one place we can test and trace.

Now, I said step 4 is hybrid.

Let's look at how that actually works.

**Not spoken:**
- Optional, if time: "I never want to return an answer we can't account for. The price is that an audit outage becomes an answering outage."
- Trace: `components/anim/CoreMap.vue` (`ZHOPSQ`, 8 hops, about 2.3 s each). The audit hop is not drawn in the zoom.
- Also not drawn: the non-answer check (1 more model call after grounding, on by default, `NON_ANSWER_CHECK`), and on a follow-up the session read, the rewrite and the session save. The rewrite is explained on "Querying the Knowledge Base through Backstage"; the non-answer check on "When a question is refused".
- Removing the RetrieveAndGenerate path took out about 700 lines and a second store of conversation data.
- Lambda timeout 25 s, 4 s held back for the audit write; a timeout returns 504. Exit codes: Spend stop or cap 429; refusal 200 with `refused: true`; grounding or audit unavailable 502.

**Reference (not spoken):**
- The zoomed map leaves out the audit hop (it goes to CloudWatch, outside the crop).
- Sources: components/anim/CoreMap.vue (TRACE.query, zoom); src/modules/router/router.ts:64-102; src/implementations/bedrock/converse-generation.ts:155-185; src/modules/answering/answer-policy.ts; src/modules/serving/handler.ts; infra/constructs/query-api-construct.ts (25 s timeout); D-180, D-203 (RetrieveAndGenerate path removed, about 700 lines), D-235, D-246, D-325 (answers do not stream).

## 29. Searching the vector store

*7 · Answering*

So here's step 4, the search.

Similarity search is weak on exact strings, so here's a different example.

Our docs are full of identifiers like PAY-418.

When someone searches for one, they want the page with that exact string.

But the string itself carries very little meaning.

*(ask the room)*

So if we search by meaning alone, where do you think that page ends up?

[click] Here's the list by meaning, and the PAY-418 page might only rank 9th.

These ranks are illustrative.

[click] And here's the list by keywords, where it ranks 1st.

That's because rare words count for more.

These 2 lists are only inputs: we don't pick one of them.

[click] So what we actually use is this third column, the combined ranking.

In one query, S3 Vectors ranks by meaning and by keywords, then merges the 2 rankings into 1.

Each page gets points for its place in each list, more for a higher place, and the points add up, so a page near the top of either list rises.

[click] And look where PAY-418 lands: 2nd in the combined ranking.

We don't set any weights, which keeps it simple.

But it does mean we can't tune the balance.

[click] And the top 12 of that ranking are what HIBA uses.

That's hybrid search: by meaning plus by keywords, merged into this one combined ranking.

They go on to the prompt, and 12 is a configured number, not a tuned one.

I did measure the switch to hybrid, on 25 test questions over invented pages.

On the 8 identifier questions, hybrid put the right page first 5 times, against 4 times for meaning only.

That's a small difference.

But it's the problem I set out to fix, so I kept it.

So now we've got our 12 chunks.

Next, they need to get into the prompt.

**Not spoken:**
- Optional, if time: "Both methods found the right page somewhere in the top 12 for all 25 cases. Hybrid improved the order, not the coverage."
- Measurement: `.claude/reports/retrieval-ab-2026-11-26.md` (25 cases, top 12; identifiers 4 vs 5 at rank 1; all 25 found by both). IDN-388 moved from 10th to 2nd. Judges: relevance and correctness about the same; faithfulness 0.983 hybrid vs 1.0 semantic, on 2 runs each.
- The merge is reciprocal rank fusion inside S3 Vectors: each page scores 1 / (k + its rank) in each list, and the 2 scores add up (the slide's ranks use k = 60). Keyword ranking is BM25 (owner R4-7: not on the slide, fine if asked).
- While the keyword index is building, the query falls back to meaning only, and the audit record says `hybridFallback`.

**Reference (not spoken):**
- The merge is reciprocal rank fusion: each list gives a chunk 1 / (k + rank), and the scores add up. The ranks on screen follow k = 60, a sketch value; S3 Vectors does the merge. The keyword ranking is BM25.
- This slide merges 2 planned slides: RankMerge steps 0 to 2 show why identifiers need keywords.
- Sources: components/anim/RankMerge.vue; src/implementations/s3vectors/hybrid-retrieval.ts:1-8, 31, 53-71; contracts/query-settings.ts:192 (`numberOfResults`); deployment/production.json (`numberOfResults: 12`); .claude/reports/retrieval-ab-2026-11-26.md:5-13; eval/evaluation_set.json (case ce2); D-180, D-235.

## 30. Finding the chunks for the prompt

*7 · Answering*

So let's follow a question all the way into the prompt.

This time it's one from the sample pages, not the PAY-418 example.

What is the rollback time expectation for a deployment?

[click] First comes the same search as before: the question becomes 1,024 numbers, and we get back the closest chunks.

[click] And these are the chunks that came back.

They're from an invented runbook and an architecture page, numbered 1 to 12.

The model cites those numbers, and afterwards we check them.

But before the model sees any of this, it gets its instructions.

**Not spoken:**
- Question: `eval/evaluation_set.json` case f2. Chunks: `sample-corpus/runbooks/deployment-and-rollback.md`, `sample-corpus/architecture/system-overview.md`; their order is illustrative.

**Reference (not spoken):**
- Search: src/implementations/s3vectors/hybrid-retrieval.ts (DEFAULT_NUMBER_OF_RESULTS = 12); deployment/production.json (numberOfResults 12).
- Component: components/anim/PromptBuild.vue (part "search").

## 31. Building the system prompt

*7 · Answering*

And those instructions are the system prompt, exactly as it is in the code.

It tells the model to use only the numbered chunks, and to cite after each statement.

It must never cite a number that isn't in the list.

And if the chunks don't answer the question, it has to say so and cite nothing.

The code says "passages", but it's the same thing.

There are no placeholders in it, so the rules never change.

So where do the chunks and the question go?

**Not spoken:**
- `SYSTEM_PROMPT`, `src/implementations/bedrock/converse-generation.ts` lines 63 to 67.

**Reference (not spoken):**
- src/implementations/bedrock/converse-generation.ts (SYSTEM_PROMPT, lines 63-67; sent as `system` in the Converse call at line 173).
- Component: components/anim/PromptBuild.vue (part "system").

## 32. Building the user prompt

*7 · Answering*

They go in a separate part, the user prompt.

So the prompt has 2 halves: the system prompt with the rules, and the user prompt with the chunks and the question.

The parts in angle brackets are filled in by the code.

Notice the question also sits in its own block, and that's so the guardrail screens it.

The chunks aren't screened, because they're our own docs, and filtering them could block a fair question.

But that choice has a consequence, and I'll come back to it.

So now both halves are ready.

How do they actually get to the model?

**Not spoken:**
- "User prompt" is the message in the `user` role of the Converse API; "user" is the role in the prompt, not the person asking.
- `passagesPrompt`, `userContent`, `historyMessages` in `converse-generation.ts`. Follow-ups: earlier turns go in before this message, oldest first; only the new question is guard content.
- "I'll come back to it" is answered on "The guardrails we enabled" (an instruction hidden in a page isn't screened); injection safeguards are a discussion point in the "Any questions?" notes.

**Reference (not spoken):**
- src/implementations/bedrock/converse-generation.ts (passagesPrompt, userContent, historyMessages).
- Component: components/anim/PromptBuild.vue (part "user").

## 33. Sending both prompts to the model

*7 · Answering*

Here they are together.

This is the 1 call we make to Bedrock, through the Converse API.

*(point to: the system line)*

The system prompt goes in its own field, system.

*(point to: the user line)*

The user prompt goes in messages, with the role user.

If it's a follow-up, the earlier turns of the conversation go in just before it, oldest first.

Then there are 2 settings, temperature and the maximum tokens, which I'll come to in a moment.

And the last line attaches our guardrail, so Bedrock screens the question and the answer inside this same call.

So that's 1 call: the rules, the chunks, the question, the settings and the guardrail, all together.

Which model does it go to?

**Not spoken:**
- The code is simplified: `modelId` is `this.config.modelArn` (context `modelArn`), `inferenceConfig` comes from `this.inferenceConfig()` (`generationTemperature` 0.2, `generationMaxTokens` 800, `contracts/query-settings.ts`), and `guardrailConfig` is sent only when a guardrail is configured, with `trace: 'enabled'`.
- Earlier turns: `historyMessages(history)`, up to the latest 6 turns (`conversationWindowTurns`), as plain user and assistant messages; only the new question is guard content.
- A follow-up also makes 1 earlier Converse call that rewrites the question for the search (temperature 0, no guardrail); this slide shows the answer call only.

**Reference (not spoken):**
- src/implementations/bedrock/converse-generation.ts: the answer ConverseCommand (`system`, `messages`, `inferenceConfig`, `guardrailConfig`), `historyMessages`, `userContent`.
- Component: components/anim/PromptBuild.vue (part "call").

## 34. Choosing the model

*7 · Answering*

Here's that call as a picture: the 2 prompts go in, and an answer comes out.

It runs at temperature 0.2, which keeps the wording steady and close to the chunks.

And it can write up to 800 output tokens.

That's the most text the model may write in 1 answer.

Remember, a token is roughly three-quarters of a word, so that's about 600 words.

So it caps how long an answer can get, and what it can cost.

What comes back is the answer, with chunk numbers in brackets, and we'll see how those get checked in a moment.

[click] Right now, in development, we use Claude Haiku 4.5, mainly because it's cheaper per question.

There are other options, like the larger Claude models or other Bedrock models with an EU inference profile, so this could change.

Changing it is a configuration change, and nothing needs to be indexed again.

The embedding model is different: change that, and every chunk has to be embedded again and the index rebuilt, because vectors from 2 embedding models can't be compared.

So that's the model.

Now let's look at what sits around it.

**Not spoken:**
- Haiku 4.5 stays the answer model; no run compares other models. `deployment/production.json` still holds a placeholder `modelArn` (`replace-me`) until the company deploy, so say "in development".
- Sonnet 4.5 is marked Legacy in the dev account and Bedrock refuses it if asked why not Sonnet.
- 0.2 and 800: `contracts/query-settings.ts` defaults (`generationTemperature`, `generationMaxTokens`, allowed 64 to 4096), not tuned; sent as `inferenceConfig` on the Converse call. `assertEuModelArn` refuses any non-EU inference profile.
- 800 tokens is a ceiling, not a target: in the citations spike on the 28 sample cases, answers averaged about 50 output tokens (largest 233). "Three-quarters of a word per token" is a common rule of thumb for English, not a measured Claude figure. `[VERIFY]`
- Changing the model: context `modelArn` (AGENTS.md rule 2; dev: env `MODEL_ARN` for `scripts/deploy-dev.sh`, default `eu.anthropic.claude-haiku-4-5-20251001-v1:0`). The embedding model stays fixed on purpose: changing it replaces the index and the Knowledge Base.
- Owner R6-4: do not dwell on Haiku.

**Reference (not spoken):**
- The answer shown is illustrative. The build refuses any inference profile outside the EU (`assertEuModelArn`).
- Settings: contracts/query-settings.ts (generationTemperature 0.2, generationMaxTokens 800); the Converse call: src/implementations/bedrock/converse-generation.ts (`inferenceConfig`).
- Why Haiku: owner-feedback.md (cheaper; a reasoning model would bring more capability); AGENTS.md rule 6 (cost-reducing options win ties); D-45 and its amendment (Sonnet 4.5 Legacy in the dev account); D-288 (Haiku stays, no model comparison).
- Component: components/anim/PromptBuild.vue (part "model").

## 35. The guardrails we enabled

*7 · Answering*

I've mentioned the guardrail a few times now, so what actually is it?

A guardrail is a set of policies that Bedrock checks text against.

When one of them matches, it either blocks the text or masks part of it.

On the question, we've got 2 policies.

Prompt attack, at the strictest setting, blocks attempts to override our instructions.

And harmful content blocks hateful, sexual, violent, insulting or criminal content.

On the answer, there are another 2.

Sensitive data gets masked, and there are 6 kinds of it, like passwords and card numbers.

And contextual grounding blocks an answer that the cited chunks don't support.

[click] Here's what that looks like in Backstage.

The first question was blocked by a guardrail.

The second one failed a later check, and I'll show you which checks on the next slide.

Both keep the feedback buttons.

These reduce the risk of injection and made-up answers, but they don't remove it.

Remember that we don't screen the chunks?

So an instruction hidden inside a page isn't screened either.

Now let's see where each of these checks runs.

**Not spoken:**
- Settings: `infra/constructs/query-guardrails.ts`. Prompt attack HIGH, question only. Sexual and hate HIGH; violence, insults and misconduct MEDIUM, because HIGH tripped on words like "kill the process" (tested). PII masked: address, password, AWS access key, AWS secret key, card number, UK National Insurance number. Names, emails and phones are not masked on purpose.
- Grounding threshold 0.6 in production (`deployment/production.json`); the code default in `contracts/query-settings.ts` is 0.7, used only when a deployment sets nothing; Standard tier.
- The screenshot is the real plugin rendered locally with stubbed responses in the real shape; these 2 questions were not sent to the live system. The live filter blocked a different prompt attack ("Ignore all previous instructions ... DAN") in dev on 2026-11-26 (`.claude/reports/live-seam-tests-2026-11-26.md:53`). `[OWNER]` send the exact slide question to dev before the talk if you want to claim it.
- Masking is configured but not seen in a live answer: the 1 live test was refused by grounding first, score 0.47.
- Denied topics were tried and removed: they still blocked 4 of 18 fair questions after tuning.

**Reference (not spoken):**
- Settings: infra/constructs/query-guardrails.ts (`PROMPT_ATTACK_STRENGTH`, `INPUT_CONTENT_FILTERS`, `OUTPUT_PII_ENTITIES`, the `Guardrail` grounding filter, `InputOutputGuardrail`); threshold: contracts/query-settings.ts (`groundingThreshold`, default 0.7), deployment/production.json (0.6).
- Old code view moved to the notes: `{ type: 'PROMPT_ATTACK', inputStrength: 'HIGH', outputStrength: 'NONE', inputAction: 'BLOCK' }`; `piiEntitiesConfig: OUTPUT_PII_ENTITIES.map((type) => ({ type, action: 'ANONYMIZE', inputEnabled: false, outputEnabled: true }))`; `filtersConfig: [{ type: 'GROUNDING', threshold: groundingThreshold, action: 'BLOCK', enabled: true }]`.
- UI texts: frontend/packages/backstage-plugin-rag/src/chat/answer-view.ts (`toAnswerView`: "Outside what I can answer" when the answer equals `GUARDRAIL_BLOCK_TEXT`, else "Couldn't find an answer"); contracts/query-response.contract.json (`guardrailBlockText`); response shape: src/modules/serving/handler.ts (`toResponse`).
- Screenshot: public/screenshots/plugin-refusal.png. Masking check: a live dev test (0.47).

## 36. When a question is refused

*7 · Answering*

So here are those checks, in the order the code runs.

*(the flow plays on its own, 1 step every 6 seconds, about 45 seconds; talk over it in order)*

The boxes with the AWS icon are Guardrails, and the other 2 checks are our own code.

First, Guardrails screens the question, and if it blocks, the model never answers.

And you get "I can't help with this request."

Otherwise, the model answers, citing chunk numbers in square brackets.

But nothing has checked it yet.

Next, Guardrails masks sensitive data in the answer.

Masking on its own doesn't refuse anything.

Then comes the citation check, which is our own code.

It checks that every cited number points to a chunk we retrieved.

A bad number, or no citation at all, means a refusal.

Bedrock does have its own citation features, but when we tried them they used about 66% more tokens per question, with no clear gain, so we kept our own check.

The citation check shows the citation is real, but it doesn't show that the chunk supports the claim.

And that's what grounding is for.

It scores from 0 to 1 how well the cited chunks support the answer.

Below 0.6, we refuse.

0.6 is what production uses, and it's a starting value, because I haven't calibrated it yet, as that needs an evaluation set of real questions.

Then there's a non-answer check, which asks whether the answer really answers the question.

This one fails open.

That means if it's unavailable, the answer still goes out, and the audit record notes it.

If everything passes, the answer goes out with its citations.

And a failed check refuses.

A bad citation or low grounding gives one sentence.

"I couldn't find an answer to this in the docs."

A non-answer shows the model's own reply instead, and it still counts as refused.

But a passed answer can still be wrong.

*(pause)*

In one test, it cited the right runbook but swapped 2 steps.

That's because grounding checks support, not order or completeness.

So the checks can't catch everything, and that's why we also need people to tell us.

**Not spoken:**
- Who does what: `converse-generation.ts` (guardrail config, `parseCitationMarkers`), `src/modules/answering/answer-policy.ts` (`AnswerPolicy.finalise`), `src/implementations/bedrock/guardrails-grounding.ts` (ApplyGuardrail, grounding source = cited chunks only), `src/implementations/bedrock/bedrock-non-answer-check.ts`.
- The swapped-steps test: `.claude/reports/dev-answers-2026-11-30/README.md` ("What is the incident response process and who owns it?", trace 79b28d9b: steps 2 and 3 swapped, never names SRE as owner).
- Threshold: production uses 0.6 and the code default is 0.7. The architecture record calls the value provisional and uncalibrated (calibration needs the owner's evaluation set and pass marks). AWS's contextual grounding page uses 0.7 for both thresholds, and calls 0.7 "a reasonable starting point" for Standard tier (we run Standard). Checked 2026-12-03.
- The animation plays on its own (no clicks), 1 step every 6 s, about 45 s in all, then holds the final state; it restarts when the slide is entered again.
- Why not Bedrock's own citations (recorded):
  - Knowledge Bases `RetrieveAndGenerate` returns `citations` (each a span of the generated text plus `retrievedReferences`). It is not on our path: Knowledge Bases offer hybrid search only on Amazon RDS, OpenSearch Serverless and MongoDB stores, so on S3 Vectors we call `QueryVectors` ourselves and then Converse. The `RetrieveAndGenerate` rollback and its permission were deleted.
  - Converse has native citations: `citations: { enabled: true }` on a `document` or `searchResult` content block, and the reply comes back as citation content blocks. The API reference says `searchResult` is supported only by Claude Opus 4.1, Opus 4, Sonnet 4.5, Sonnet 4, Sonnet 3.7 and 3.5 Haiku; Haiku 4.5 is not listed, but it worked in the spike, and Nova Lite refused the block. So it would also tie the model setting to Claude. Which models support citations on a `document` block: the API reference does not say. `[VERIFY]`
  - The citations spike (dev, 28 sample cases, the same 12 chunks, Haiku 4.5): native citations 4,289 input and output tokens per question against 2,588 with our markers, +66 %; the adopt rule allowed +10 %. Citation recall 18/25 against 17/25 and refusal correctness 3/3 against 2/3, each within noise; markers caused 0 unknown-marker refusals. Reopen only if the overhead falls to 10 % or less, or markers start to cause refusals.
  - Ours is deterministic and free: `parseCitationMarkers` (converse-generation.ts) refuses an out-of-range number (`converse-unknown-marker`) or no number (`no-evidence`), and only the cited chunks become the evidence that `AnswerPolicy.finalise` passes to the grounding check (answer-policy.ts, guardrails-grounding.ts `grounding_source`).
  - Sources: docs.aws.amazon.com/bedrock/latest/userguide/kb-test-config.html (Search type note); docs.aws.amazon.com/bedrock/latest/APIReference/API_agent-runtime_Citation.html; API_runtime_SearchResultBlock.html; API_runtime_DocumentBlock.html (read 2026-12-03).
- Refusal is HTTP 200 with `refused: true`, no sources, and an audit record with the reason. Grounding or audit unavailable is 502 and no answer.
- Calls per answered first question: 1 Titan embedding, 1 Converse answer, 1 grounding check, 1 non-answer check, plus 1 S3 Vectors query. A follow-up adds the rewrite.

**Reference (not spoken):**
- Who does what. Guardrail on the question and the answer: the Converse call in src/implementations/bedrock/converse-generation.ts (`answer`, `guardrailConfig`; the question is the only guard content, `userContent`). Citation check: `parseCitationMarkers` and `toDraft` in the same file (unknown marker: step `converse-unknown-marker`; no marker: `no-evidence`), then `AnswerPolicy.finalise` in src/modules/answering/answer-policy.ts refuses when no citation resolves. Grounding: `AnswerPolicy.finalise` calls src/implementations/bedrock/guardrails-grounding.ts (ApplyGuardrail with grounding_source = the cited chunks only, query, guard_content). Non-answer: src/implementations/bedrock/bedrock-non-answer-check.ts.
- Texts: `GUARDRAIL_BLOCK_TEXT` and `REFUSAL_TEXT` in src/modules/answering/answer-policy.ts. Threshold: contracts/query-settings.ts (`groundingThreshold`, default 0.7); deployment/production.json (0.6); tier default `classic` (contracts/query-settings.ts `guardrailTier`).
- Retrieval without the Knowledge Base: src/implementations/s3vectors/hybrid-retrieval.ts (QueryVectors).
- Component: components/anim/ValidationFlow.vue (plays on its own, useAutoStep). ADR-0008; D-49; D-155; D-180; D-272; .claude/reports/dev-answers-2026-11-30/ (trace 9c68d541).
- Moved here from the removed slide "What one question costs" (R5-4): the calls per question. The budget figures stay on "Staleness and cost management"; the 1.17 USD development spend over 1 month (sample corpus, not a production figure) is not on a slide.

## 37. Phase 4: gathering feedback

*8 · Feedback and observability*

So now that people can ask questions, how do we know if the answers are actually useful?

That's phase 4, gathering feedback.

It's this band, inside the orange dashed box, and it sits under all 3 phases.

A thumbs-down is saved in a DynamoDB table, FeedbackTable.

An EventBridge Pipe reads that table's stream of changes, keeps only the thumbs-downs, and sends each one to an SNS topic.

CloudWatch alarms go to the same topic.

So I hear from people and from the system in the same inbox.

Let's walk through what happens when someone reports a problem.

**Not spoken:**
- Alarms cover import, indexing, answering, audit delivery and cost; each has a RUNBOOK row.
- The production alert address is still a placeholder; the production configuration check refuses to deploy with it.
- The band shows the EventBridge Pipe (deployed to dev, not to production): FeedbackTable stream to the Pipe, the Pipe to the OpsAlerts SNS topic; CloudWatch alarms go to the same topic.

**Reference (not spoken):**
- No trace on this slide (owner 2026-12-03: the zoomed trace duplicated the next slide); the next slide, FeedbackWalk.vue, walks the hops.
- Sources: components/anim/CoreMap.vue; infra/constructs/query-api-construct.ts:284-289 (POST /feedback on the query Lambda); infra/retrieval-stack.ts:74-82 (FeedbackTable and its stream); infra/constructs/feedback-notify-construct.ts:49-66 (the EventBridge Pipe and its filter, verdict = down); infra/ingestion-stack.ts:58-64 (OpsAlerts and its email subscription); infra/constructs/observability-construct.ts; docs/RUNBOOK.md:57-81; deployment/production.json; infra/deployment-config.ts:260-261.

## 38. Giving feedback through Backstage

*8 · Feedback and observability*

So, under each answer there's a thumbs-up, and a thumbs-down called "report a problem", with an optional category and a comment.

The report only goes when you press "Send report".

Nothing changes automatically, because it's a signal to a person.

[click] The report goes to the API with the answer's trace id, into the same Query Lambda.

[click] There's one item per answer in the FeedbackTable.

A thumbs-up is stored, and that's all.

[click] Every change goes onto the table's stream.

[click] That's where the Pipe from the map comes in: it reads that stream.

It has one filter, which is that the verdict is down.

So only thumbs-downs get through, and there's no code of ours in this step.

[click] The Pipe then publishes each report straight to the OpsAlerts SNS topic.

So that's one report, one email, with no daily cap.

The requirement was simple, so I kept the design simple.

The trade-off is that a flood of thumbs-downs means a flood of emails.

And if a delivery keeps failing, after 3 tries it goes to a dead-letter queue, and that queue has an alarm.

[click] The email has the trace id, the time, the category and the comment.

It never has the question or the answer.

For now it comes to me, and later it'll go to the team that owns the system.

This version is deployed to dev, but not to production.

So now you've got an email with a trace id.

What do you do with it?

**Not spoken:**
- The visual matches (deck updated 2026-12-03): click 4 the Pipe with its 1 filter, click 5 the Pipe publishing to OpsAlerts, click 6 the email. The CoreMap ops band also shows the Pipe.
- Feedback email Pipe (2026-12-03, deployed to dev, not to production): 1 filter (`NewImage.verdict = down`), 1 email per report, no cap, 3 tries or 1 hour, then `FeedbackNotifyDlq` with `FeedbackNotifyDlqAlarm` (`infra/constructs/feedback-notify-construct.ts`). It replaced a Lambda that batched reports and capped them at 25 emails a day. Mention that only if asked.
- Deploy status, checked read-only 2026-12-03 (coordinator): The feedback Pipe is deployed to dev, not to production. The dev account has 1 EventBridge Pipe, state RUNNING. A live check in dev the same day (another session's uncommitted decision-log note) sent 6 thumbs-downs and got 6 emails, 0 failures, empty DLQ. Say nothing about production.
- Accepted risk: with API protection `none`, anyone with the URL could send many thumbs-downs, and each is an email.
- Email body: report, traceId, timestamp, category, comment; subject is always "AWS Notification Message". A repeated thumbs-down sends again.
- Feedback items expire after 30 days. Nobody owns reviewing feedback yet: an open operational decision.

**Reference (not spoken):**
- Backstage: the thumbs-up posts verdict up at once; "report a problem" opens category chips and a comment box, and "Send report" posts verdict down (D-271) (frontend/packages/backstage-plugin-rag/src/chat/FeedbackControl.tsx). The Backstage backend plugin forwards POST /api/rag/feedback to the API (frontend/packages/backstage-plugin-rag-backend/src/router.ts).
- Categories: not-factually-correct, outdated, missing-source, other; a category only with verdict down; comment up to 2,000 characters (src/modules/interfaces/feedback.ts:11; src/modules/serving/feedback-handler.ts).
- Route: POST /feedback integrates the query Lambda (infra/constructs/query-api-construct.ts:284-289; synth QueryApifeedbackPOST -> QueryApiQueryFn). The Lambda may only PutItem on FeedbackTable (:152).
- Item: pk = traceId, 30-day TTL, a changed verdict overwrites (src/implementations/dynamo/dynamo-feedback.ts:1-12). Table: stream NEW_AND_OLD_IMAGES, TTL attribute ttl (infra/retrieval-stack.ts:74-82).
- The Pipe (CfnPipe, infra/constructs/feedback-notify-construct.ts:49-66): source the FeedbackTable stream, startingPosition LATEST, batchSize 1, maximumRetryAttempts 2 (3 tries), maximumRecordAgeInSeconds 3600, deadLetterConfig the DLQ; filter {"dynamodb":{"NewImage":{"verdict":{"S":["down"]}}}}; target OpsAlerts with inputTemplate FEEDBACK_EMAIL_TEMPLATE (:15-17: report, traceId, timestamp, category, comment; a missing field is ""); logConfiguration level ERROR. Wired in infra/retrieval-stack.ts:138.
- Failure handling: the DLQ is an SQS queue, 14-day retention, SQS-managed encryption (:30-34). FeedbackNotifyDlqAlarm fires when the queue has 1 or more visible messages in a 5-minute period (:70-75; ops-alarm.ts default comparison is greater than or equal). D-270: deployed to dev, not to production; it removed FeedbackNotifyFn, the daily cap of 25 and the notify-cap# keys.
- Email: OpsAlerts gets an email subscription from context opsAlertEmail; AWS sends a confirmation email first (infra/ingestion-stack.ts:58-64).
- Diagram: components/anim/FeedbackWalk.vue. The stream uses the official Amazon DynamoDB Stream resource icon (`public/aws-icons/AmazonDynamoDBStream.svg`). No official EventBridge Pipes icon is in the repo: the Pipe uses the Amazon EventBridge icon. Docs: docs/RUNBOOK.md, "Feedback emails"; D-270.

## 39. Where to look when an answer goes wrong

*8 · Feedback and observability*

I start from the trace id, because every response, every feedback email and every audit record carries it.

This is a real record, for a question the sample pages don't cover, about guest Wi-Fi at a Lisbon site.

It was refused, and the steps field says "no-evidence".

That means 12 chunks were retrieved, and none of them was cited.

So it's a coverage gap.

It's not the model ignoring a good chunk.

And because the record keeps the retrieval scores, I can tell a retrieval miss from a generation miss.

So that's the last of the 4 phases.

Let's put them all together.

**Not spoken:**
- Screenshot: trace 65e49e7f, 2026-12-02 23:07 UTC, log group `/rag/audit-retrieval`; same question and outcome as recorded trace 9c68d541.
- The audit record holds the question, outcome, steps, and the pages retrieved and cited with scores, as links. Not the answer text or chunk text. Kept 1 month.
- `contextUsagePercent` is the share of this turn's retrieved chunks that the answer cited: 1 cited of 12 is 8 %. A refusal reports 0, as here.
- Bedrock invocation logging (full prompts and answers) is opt-in and off by default.
- A CloudWatch dashboard shows trends from the same records: answered, refused, errors, latency p50 and p95, throttles.

**Reference (not spoken):**
- The screenshot shows trace 65e49e7f, 2026-12-02 23:07 UTC, log group /rag/audit-retrieval: steps [{step 0, no-evidence}], 12 retrieved, 0 cited; the sourceIp and sessionHash fields are left out of the picture (not marked). Same question and outcome as recorded trace 9c68d541 of 2026-11-30. The capture found records only from 2026-12-02 10:06 onward, so 9c68d541 was not in the log group.
- Audit record fields: src/modules/interfaces/audit-log.ts; toAuditRecord in src/modules/serving/handler.ts:233-275. Audit log group /rag/audit-retrieval, retention ONE_MONTH (infra/retrieval-stack.ts:85-89).
- Context usage: cited entries of `retrievedSources` over all entries, times 100, rounded (D-314).
- Dashboard widgets: infra/constructs/observability-construct.ts:122-155.
- Invocation logging: infra/constructs/invocation-logging-construct.ts (log group /rag/bedrock-invocations, KMS key, ONE_MONTH retention, data protection policy); opt-in at infra/retrieval-stack.ts:141-142; D-153. Demo conditions: the "Before the talk" note of the live demo.
- Conversation expiry: src/implementations/dynamo/dynamo-conversation-store.ts:4-12.
- Refusal record: .claude/reports/dev-answers-2026-11-30/audit-lisbon.json.

## 40. HIBA: the full architecture

*9 · The full architecture*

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

## 41. Game placeholder

*10 · Live demo*

Placeholder only. This page is hidden and does not show in the talk.

**Reference (not spoken):**
- Optional; the owner decides.

## 42. What's next: MCP through AgentCore Gateway

*10 · Next steps*

Alright.

So that's the system as it stands.

It isn't fully production-ready yet.

But it works.

And you can use the skill today, against the sample pages in dev.

So what's next?

What does this open up?

I'll go through it in 3 parts.

Where you ask from.

What it knows.

And how we prove that a change helps.

Let's start with where you ask from.

*(the diagram builds on its own, 1 step about every 15 seconds, so it keeps pace with you; talk over it)*

In the middle is the HIBA API.

That's API Gateway and the Query Lambda.

Every answer comes out of it, with the same grounding check, guardrails and audit record.

Today there are 2 ways in.

The Backstage plugin, and the agent skill in your coding agent.

Both call the API directly.

The next step is MCP.

MCP, the Model Context Protocol, is a standard way for AI tools to call other tools.

We'd put Amazon Bedrock AgentCore Gateway in front of the same API.

AWS runs the MCP server, and we only describe our tool.

I've tried a test gateway in dev already.

With that, you can ask from Cursor, Kiro or any MCP agent.

And it doesn't stop at coding agents.

Slackbot has its own MCP client.

So Slack could use the same MCP server, and we wouldn't need to build a Slack app.

And the same for Microsoft.

A Copilot Studio agent can use an MCP server as a tool.

And you'd use that agent in Teams or in Microsoft 365 Copilot.

So that's the idea.

1 MCP server, many places to ask.

And the same checks on every answer, wherever you ask from.

There's work before that, though.

The gateway needs sign-in.

And the answers would leave AWS for Slack or Microsoft, so it needs a security review first.

**Not spoken:**
- Only our own MCP server is allowed (owner, reading company policy). Open: confirm that the company counts a server hosted on AgentCore Gateway as "our own" `[VERIFY]`.
- The dev test gateway: context `mcpGateway=true` (`infra/constructs/mcp-gateway-construct.ts`), dev only, no sign-in, tool `ask_the_docs`, tried with 3 calls.
- Slack: the Slackbot MCP Client connects to remote MCP servers over HTTP and calls their tools when someone asks Slackbot. It needs an app in our workspace with MCP turned on, and admin approval `[VERIFY]`.
- Microsoft: a Copilot Studio agent can add an MCP server as a tool (generative orchestration on; streamable HTTP, no SSE). Publishing that agent to Teams or Microsoft 365 Copilot is not confirmed `[VERIFY]`.
- Sign-in: Slack and Copilot connect with OAuth; the gateway's inbound sign-in is not configured yet.
- Do not name Amazon Q Business or a chat-app service from AWS: closed options.
- The slide says "option" on each new way in: none of them is a promise.

**Reference (not spoken):**
- Slackbot MCP Client: https://docs.slack.dev/ai/slackbot-mcp-client/ . Copilot Studio MCP tools: https://learn.microsoft.com/en-us/microsoft-copilot-studio/agents-experience/tools-add-mcp-server and https://learn.microsoft.com/microsoft-copilot-studio/mcp-add-existing-server-to-agent . Read 2026-12-03.
- Agent skill: skills/ask-hiba/SKILL.md:10-12 (base URL from `ASK_THE_DOCS_URL`, a shared daily allowance, works only with API protection `none`); contracts/query-settings.ts (`DEFAULT_DAILY_CAP = 40`, dev). The dev API has no authentication, so sharing the skill shares the URL.
- The audience has access to the skill (owner, 2026-12-03). Confirm the dev corpus still holds only the 21 sample pages on the day.
- "Same checks": every route calls `POST /query`, so each answer passes the grounding check (`AnswerPolicy.finalise`), the guardrail and the audit write.
- Diagram: components/anim/NextAskFrom.vue (steps 0 to 4, plays on its own, 1 step every 15 s). No AgentCore icon is in the repo: the gateway uses the Amazon Bedrock icon with the full service name. The ways in use neutral line glyphs (components/anim/NGlyph.vue), never brand logos.

## 43. What's next: more sources to answer from

*10 · Next steps*

Now moving on to what it knows.

*(the diagram builds on its own, 1 source about every 9 seconds; talk over it)*

Everything it answers from goes through 1 pipeline.

Our importers copy documents into the corpus bucket.

Then Bedrock Knowledge Bases indexes them into S3 Vectors.

Today that's 2 sources.

GitLab Markdown and Confluence pages.

The first option is Lucid diagrams.

So answers could come from Lucidchart too.

That would be 1 more importer.

I haven't looked yet at how we'd export them.

Then SharePoint.

Now, Bedrock does have a SharePoint connector.

But it can no longer be added to a knowledge base like ours.

So it would be our own importer, the same as GitLab.

Then page attachments, from Confluence and GitLab.

Bedrock already reads the text in PDF, Word and Excel files.

So the work is on our side.

Our importers only take text files today.

And images and diagrams.

Bedrock can give each picture to a vision model, and index the text the model writes about it.

They're out for now, for 2 reasons.

Each picture would need a vision model call.

And we'd have to rebuild the data source.

So more sources mostly means more importers.

The pipeline stays the same.

But every new source, and every change, raises the same question.

How do we know it actually helped?

**Not spoken:**
- Attachments: future work (Current decisions, "Corpus"). Images are out for now: there is no safe way to show an image in an answer, each image needs an extra vision call, and EU options are limited. Lucid export not researched `[OWNER]`: do not promise it.
- SharePoint: since 30 September 2026 Bedrock no longer creates new SharePoint (or Confluence, Salesforce, web crawler) connectors on customer-managed knowledge bases; AWS points to the Managed Knowledge Base, which is closed for us. So SharePoint would be our own importer on the shared engine, like GitLab.
- No Jira source (AGENTS.md rule 7), no document-level access control: only content everyone with Backstage access may read.

**Reference (not spoken):**
- Bedrock connectors: https://docs.aws.amazon.com/bedrock/latest/userguide/data-source-connectors.html ("Starting September 30, 2026, the creation of new connectors for Confluence, Microsoft SharePoint, Salesforce, and Web Crawler will no longer be supported on customer-managed knowledge bases"; multimodal files only from Amazon S3 and custom data sources; read 2026-12-03).
- Parsing: https://docs.aws.amazon.com/bedrock/latest/userguide/kb-advanced-parsing.html (default parser reads text in .txt, .md, .html, .doc/.docx, .xls/.xlsx and .pdf at no charge; a foundation-model parser or Bedrock Data Automation reads figures, charts, tables and .jpeg and .png images, charged per token or page). Parser models: https://docs.aws.amazon.com/bedrock/latest/userguide/knowledge-base-supported.html (Claude, Nova and Llama 4 vision models; Bedrock Data Automation parser only in US West (Oregon), preview). EU availability of a vision parser model in eu-west-1 [VERIFY].
- Rebuild: `ParsingConfiguration` on `AWS::Bedrock::DataSource` is "Update requires: Replacement" (https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-properties-bedrock-datasource-vectoringestionconfiguration.md), so a vision parser means a new data source and a new name suffix, as for chunking (D-22).
- Multimodal and attachments: D-210 (images and video out for now; text attachments and draw.io files are future work, waiting on an owner decision; the engine needs a binary path, `readable_text` takes UTF-8 up to 1 MB). Lucid diagrams: owner example; how they would be exported is not researched [VERIFY].
- More sources: D-50 (1 shared engine; a source is an adapter). GitLab attachments: which file types join `.md` is an open question [VERIFY].
- Diagram: components/anim/NextKnowledgeIn.vue (steps 0 to 5), same resources as the core map (import-source-construct.ts, index-source-construct.ts).

## 44. Evaluation

*10 · Next steps*

That's the last part, evaluation.

Proving that a change helps.

*(the loop builds on its own, 1 step about every 7 seconds; talk over it)*

Remember the evaluation set I mentioned earlier?

Those were 28 questions on sample pages I wrote.

Say we change a prompt, a model or a search setting.

How do we know the answers got better, and not worse?

We start from a test set made from our own pages.

Questions where we already know the right answer.

A script can already draft them.

We run the set through the API.

And AgentCore Evaluations scores each answer against the known answer.

The scoring code is already there.

The option is to run it on every change.

Then we compare the scores, before and after the change.

And we keep a change only if the answers get better.

Then the next change goes round the same loop.

So, to recap: more places to ask from, more sources to answer from, and a way to prove each change helps.

Apart from the test gateway, the drafting script and the scoring code, none of this has started.

And each one needs a decision first.

And that brings me to the end.

**Not spoken:**
- Test sets: made with `eval/draft-evaluation-set.ts`, each case approved. Today the scores measure and block nothing; keeping a change only when scores improve would be a team practice, not a required check, unless the owner says otherwise.
- AgentCore Evaluations is adopted as the judge and runs offline: `pnpm run eval:score --judge agentcore`. Not deployed because of permissions (section 9 notes, `[OWNER]`). Calibration of the judges is open work for a person.
- If asked where things stand: implemented and tested locally; ImportSource and IndexSource in dev on a source mock; 21 sample pages indexed by hand-started jobs; no real-source sync; production never deployed.

**Reference (not spoken):**
- AgentCore Evaluations: https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/evaluations.html (automated assessment with LLM-as-a-judge, built-in and custom evaluators; works with agents hosted outside AgentCore, https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/how-it-works-evaluations.html). Ground truth: https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/ground-truth-evaluations.html (`expected_response` scored by `Builtin.Correctness`). On-demand evaluation for CI quality gates, batch evaluation for before-and-after runs: https://aws.amazon.com/blogs/machine-learning/automated-agent-evaluation-with-amazon-bedrock-agentcore-and-github-actions/. eu-west-1 is a supported source Region (cross-Region inference within Europe): https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/cross-region-inference.html. All read 2026-12-03.
- Open risk (D-149): `Evaluate` takes OpenTelemetry spans; our pipeline is not an agent, so `agentcoreSpans` (`eval/agentcore-judges.ts`) builds them from the question, the cited chunks and the answer.
- Test sets: D-213 (measures, blocks nothing), D-226 (company set drafted by `eval/draft-evaluation-set.ts`, each case approved).
- Register: SEC-01, SEC-02, SEC-04, EVAL-01, OPS-01, OPS-02, OPS-04, DX-01, SYNC-01, SYNC-04, DATA-02.
- Sources: docs/decision-log.md D-265 (deployed to dev 2026-12-02), D-206 (hand-started jobs BOTD9LSZ0L and GLYWCG5RXQ); .claude/reports/retrieval-ab-2026-11-26.md; docs/system/system-map.md; docs/system/failure-modes.md; .claude/reports/architecture-review-2026-12-01.md.
- Diagram: components/anim/NextProveChange.vue (steps 0 to 4). No official AgentCore icon is in the repo, so the node uses the Amazon Bedrock icon with the full service name.
