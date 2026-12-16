---
layout: default
---

<div class="sec i">6 · Indexing</div>

# Phase 2: indexing documents for search

<div class="w-map"><CoreMap focus="index" :step="0" /></div>

<style>.w-map { width: 800px; margin: 0 auto; }</style>

<!--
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
-->

---
layout: default
clicks: 9
---

<div class="sec i">6 · Indexing</div>

# We run the job; Bedrock does the indexing

<div style="width: 900px; margin: 18px auto 0"><IndexWalk :step="$clicks" /></div>

<!--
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
-->

---
layout: default
clicks: 4
---

<div class="sec i">6 · Indexing</div>

# Chunking

<div style="width: 900px; margin: 22px auto 0"><ChunkCompare :step="$clicks" /></div>

<!--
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
-->

---
layout: default
---

<div class="sec i">6 · Indexing</div>

# The chunking settings live in the data source

<p class="sub"><span class="mono">infra/constructs/s3-vectors-kb-construct.ts</span>, 1 data source per prefix</p>

```ts {2,8,10}
const dataSource = new CfnDataSource(this, `CorpusDataSource-${suffix}`, {
  name: `${props.knowledgeBaseName}-s3-${suffix}-sem`,
  knowledgeBaseId: kb.attrKnowledgeBaseId,
  dataDeletionPolicy: 'DELETE',
  // … dataSourceConfiguration: the corpus bucket and 1 prefix
  vectorIngestionConfiguration: {
    chunkingConfiguration: {
      chunkingStrategy: 'SEMANTIC',
      semanticChunkingConfiguration: {
        maxTokens: 512, bufferSize: 1, breakpointPercentileThreshold: 95,
      },
    },
```

<style>
.slidev-code { font-size: 18px !important; line-height: 1.5 !important; background: var(--card) !important; border: 2px solid var(--line); }
.slidev-code .line.dishonored { opacity: 0.6 !important; }
.slidev-code .line.highlighted { font-weight: 700; }
</style>

<!--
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
-->

---
layout: default
clicks: 4
---

<div class="sec i">6 · Indexing</div>

# Vector store considerations

<div class="vs" :class="{ done: $clicks >= 4 }">
  <div class="vc" :class="{ on: $clicks === 1 }">
    <div class="vh">Managed Knowledge Base<span>AWS's managed offering</span></div>
    <ul v-click="1">
      <li>Hybrid search and a managed reranker</li>
      <li>Connectors and scheduled sync</li>
      <li>About 4 USD per 1,000 agentic calls + 5 USD per GB-month</li>
      <li class="why">Bedrock runs the store: few options, little to change</li>
    </ul>
  </div>
  <div class="vc" :class="{ on: $clicks === 2, pick: $clicks >= 4 }">
    <div class="vh">Amazon S3 Vectors<span>an index in our own vector bucket</span></div>
    <ul v-click="2">
      <li>Pay per use: 0.06 USD per GB-month, 0.0025 USD per 1,000 queries</li>
      <li>No cluster to run; plain CloudFormation</li>
      <li>Keyword plus vector search in 1 <code>QueryVectors</code> call</li>
      <li>Index fixed at creation; 1 KB of our metadata per vector</li>
    </ul>
  </div>
  <div class="vc" :class="{ on: $clicks === 3 }">
    <div class="vh">Amazon OpenSearch Serverless<span>a search engine as the store</span></div>
    <ul v-click="3">
      <li>Vector, keyword and hybrid search through the Knowledge Base</li>
      <li>Priced per compute unit (OCU) hour, plus storage</li>
      <li>Capacity limits to set and watch</li>
    </ul>
  </div>
</div>

<p v-click="4" class="vchoice"><b>We chose S3 Vectors.</b> By cost and pricing model it fits best: we pay per question and per GB, not per hour of capacity. The managed Knowledge Base gives few options and little we can change.</p>

<style>
.vs { display: grid; grid-template-columns: repeat(3, 1fr); gap: 14px; margin-top: 18px; }
.vc { border: 2px solid var(--slate); border-radius: 12px; padding: 10px 14px; min-height: 250px; transition: border-color 250ms ease, background-color 250ms ease, opacity 350ms cubic-bezier(0.23, 1, 0.32, 1); }
.vc.on { border: 3px solid var(--blue); background: var(--tint-blue); }
.vs.done .vc { opacity: 0.55; }
.vs.done .vc.pick { opacity: 1; border: 3px solid var(--green); background: var(--tint-green); }
.vh { font-size: 19px; font-weight: 750; line-height: 1.2; }
.vh span { display: block; font-size: 16px; font-weight: 500; color: var(--muted); margin-top: 3px; }
.vc ul { margin: 8px 0 0 !important; padding-left: 20px !important; }
.vc li { font-size: 17px; line-height: 1.28; margin: 0 0 6px !important; }
.vc li.why { color: var(--amber); font-weight: 650; }
.vc code { font-size: 16px; background: none !important; padding: 0; }
.vchoice { font-size: 19px; line-height: 1.35; margin-top: 12px !important; padding: 8px 16px; border-left: 5px solid var(--green); }
</style>

<!--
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
-->

---
layout: default
---

<div class="sec i">6 · Indexing</div>

# What is stored with each vector

<div class="vm">
  <img class="vec-shot" src="/screenshots/s3-vectors-vector.png" alt="1 vector from Amazon S3 Vectors, read with GetVectors: its key, the first 6 of 1,024 embedding numbers, title, url, source and the start of its chunk of text" >
  <div>
    <div class="vml">
      <div class="vml-h">Stored with each vector</div>
      <div class="vml-r"><b>The embedding</b><span>1,024 numbers from Titan Text Embeddings V2. The search compares these.</span></div>
      <div class="vml-r"><b>The chunk of text</b><span>The original text the numbers came from. A match brings back words.</span></div>
      <div class="vml-r"><b>The metadata</b><span>The file's name and link, and a few details about the file: GitLab or Confluence, its date, and whether it is deprecated.</span></div>
    </div>
  </div>
</div>

<style>
.vm { display: grid; grid-template-columns: 560px 1fr; gap: 24px; margin-top: 8px; align-items: start; }
.vec-shot { width: 100%; border: 1px solid #8886; border-radius: 8px; background: #fff; }
.vml-h { font-size: 16px; font-weight: 750; text-transform: uppercase; letter-spacing: 0.04em; color: var(--blue); padding-bottom: 6px; border-bottom: 2px solid var(--line); }
.vml-r { padding: 8px 0; border-bottom: 1px solid var(--line); font-size: 18px; line-height: 1.3; }
.vml-r b { display: block; font-weight: 750; }
.vml-r span { display: block; }
</style>

<!--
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
-->
