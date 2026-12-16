# Talk script: HIBA (owner, 2026-12-02)

The owner's own outline for the talk, in their words, then broken down into the talk's sections. The slides and
their speaker notes follow this order. Where the deck adds something the outline missed (SQS, chunking, hybrid
search), the breakdown says so. The owner's words below keep the old wording of the dictation.

## The outline, in the owner's words

> So a problem that this is something that I've mentioned previously in the AI coding guild and some personal
> conversations, some one-on-one conversations I've had with some engineers. But something that I, a problem that
> I've always had about with our internal documentation is that they're difficult is that they are difficult to,
> it's difficult to find information. We have a whole lot of information. Every single service has its own, you
> know, documentation stack or documentation files. We have documentation that's spread across Confluence, it's
> spread across GitLab. We can access the GitLab ones through backstage, which is good, but, you know, it's spread
> across and it's really difficult to find it. So that's something that I've already struggled with. And so what I
> started thinking about is how can I use AI to help with this problem? And so that kind of led me to, how can I use
> AI to help with this problem? Now, generally, when you want to add, when you want to use AI and give AI access to
> personal information or internal information, you can do it in a few ways. One way is to copy and paste the
> information into the LLM's context, right? So you can just kind of take a document or documents and you can paste
> into the LLM context and the LLM will know about it and it will use those documents to be able to respond and ask
> you questions. So that's one way, right? Another way, but actually the first way, that's not scalable, right? We're
> talking about many, many files. We're talking about files that are spreading, you know, spanning across different
> repos. There's a lot of files. So it's not really efficient if we just copy all those documentations and
> documentation files and just put them all and the LLM decides what's relevant and what's not. It's not the most
> efficient. The other way is let's say agentic retrieval, right? We set the LLM loose to go and search and, you
> know, it might get some information, it might not. How is it going to search? Is it going to look for a specific
> keyword? How is it going to find the information? Right. So this one, you know, maybe it will solve some issues.
> But ultimately I landed on RAG, which is retrieval augmented generation. So retrieval augmented generation, RAG
> stands for retrieval augmented generation. And what it means is, and then I want to define it. And it involves a
> few stages or a few steps you would take the data and then you would compute embeddings. So use an embedding
> model, a specific embedding model that's been trained and give a bit of an intro into what an embedding model is.
> And then once you have those embeddings, the vectors really, multi-dimensional vectors that capture the semantic
> meaning of your, of your text. Then what you would do is you would be able to query and use those embeddings to do
> a similarity search. So then you'd ask a question. And what would happen is your question would get embedded as
> well. And using the same embedding model, now this is important, using the same embedding model, your question
> would get embedded. Then a similarity search runs against those embeddings. And then the blocks and chunks of text
> that are most similar to your question will come back. And they would get fed into the LLM's context along with
> your question, right? So that's the way it works. Elaborate a little bit there, but essentially I want that flow.
> So that is the way that RAG works. And so when I wanted to look at RAG when it comes to the [internal] systems, I
> started looking at Confluence and GitLab. And so the first stage of setting up the RAG system for our internal
> documentation is exporting or importing the documents from GitLab, from Confluence and putting them somewhere in
> AWS, right? And so the way that I did that, and then explain the process of how I did that. Talk about, there's a
> couple of options that I considered. One option was using the [webhook] consumer. Other option is to essentially
> run a sync every night and say, or multiple times a day, and say exactly what that sync does and how it works. And
> then when we're done explaining what the sync is and how it works with GitLab and Confluence. And so now we have,
> once we have those documentation, those documents there in an S3 bucket, the next thing that we need to do is we
> need to take those documents and we need to ingest them and we need to generate the embeddings for them. And this
> is where the other sort of ingestion step function comes up, right? So explain that a little bit. Explain it's
> part of that we created a knowledge base and there's some considerations around managed knowledge base and
> unmanaged. And ultimately we went with unmanaged because even though the managed one removes some of the
> complexity and abstracts everything away, it doesn't give you a lot of control. And so there's a lot of things
> that you can't change. For example, you can't change the vector store that you want to use. And it kind of picks
> automatically the vector store for you. And it might not be the most cost efficient and so on, right? So once we
> have ingested everything, once the ingestion step function is done, the next step is we need to, we need to use
> it, right? We want to use it. We want to be able to query those documents. And this is where I started thinking
> about how we want to do that. So the main two places that I landed on is one thing that will be good is we can
> have it through Backstage because we already have all our documents through Backstage. And so what we can do now
> is just on the same page that has, on the same website or web page that has the Backstage documents, we were able
> to query and there'll link us to the Backstage documents as well. And then the other way that we can do that is
> from our agents, right? Now MCP isn't yet approved. There's still some work happening there. So the route that I
> went down is looking at an agent skill. So using an agent skill, what we can do is we can get the agent to search
> or query that knowledge base for some more information. So to be able to create the system or create the
> infrastructure or to enable this querying of the knowledge base, what I did was I created a Backstage plugin
> that's incorporated into Backstage so you can see it over here. And you can see it goes through the API Gateway.
> So there's an API Gateway with a query endpoint that can be accessed. And using this query endpoint, it goes
> through to a Lambda which which queries the knowledge base, right? Or is it Bedrock runtime? I don't know,
> something like that. So as part of that we set up an API Gateway and we also query Lambda and a query Lambda. And
> the query Lambda essentially has some policies in there to cap, to create like a question cap. It uses the Bedrock
> runtime. And we also have some guardrails that we've created. Talk a little bit about the guardrails and what
> type of guardrails. And so now that you can query and ask questions, what I wanted also is a sense of continuity
> rather than every question being isolated. We wanted a sense of continuity. So I set up sessions where then you
> can ask follow-up questions and you're able to interact and have like a question answer, question answer pairing
> that goes on. I think I missed a couple of things, especially around like the export stuff because I didn't talk
> about the SQS, didn't talk about SQS. Also I didn't talk about chunking and the chunking strategy and I didn't
> talk about hybrid search. So make sure that that's incorporated also in the different areas. So now that that's
> available, the query endpoint is available and it's accessed through Backstage. You can also provide feedback. So
> using the UI component, you're able to provide some feedback depending on if there's something that's not
> relevant or something that is relevant or there's a problem with the response. So you're able to provide some
> feedback. At the moment, this will come to my email. But in the future, this can go to whatever team that own
> this whole system. Now, this was, this is not fully productionized yet. But this is the system. It works. I have
> the agent skill for you here so you can all use it right now if you would like. At the moment there are certain
> points that need improvement, especially when it comes to security, creating a subdomain, like the API access, the
> sync schedules might need to be updated as well. And then also we have, there are some considerations around
> evaluation. So what I did and explained the evaluation kind of concept. But due to some permissions, I wasn't able
> to deploy and I won't be able to demonstrate it. But the idea is with evaluation, we're able to identify different
> things, right? So elaborate on that. And then also mention what the embedding model is and then mention what the
> LLM is and why we chose it because, well, mainly it's cheaper. But with a reasoning model you get more
> capabilities. Also, do we do some re-ranking? If we do re-ranking, mention it as well.

Words in [brackets] are corrections of the dictation: "Denalm systems" read as our internal systems, "Webex
consumer" as a webhook consumer.

## The outline, broken into the talk

| # | Section | What the owner says | Slides |
|---|---|---|---|
| 1 | The problem | Docs are hard to find: every service has its own docs, spread across Confluence and GitLab; the GitLab ones are reachable through Backstage, but it is still scattered. Raised before in the AI Coding Guild and in 1-to-1s. | Problem map |
| 2 | How can AI help? | The turning point: "how can I use AI to help with this problem?" | How can I use AI to help with this problem? |
| 3 | Ways to give an LLM our information | 1. Paste the documents into the context: works for a few files, not for many files across many repos, and the model must decide what is relevant. 2. Agentic retrieval: let the model search; how will it search, which keywords, will it find it? 3. RAG, where I landed. | How can we make internal information available to an LLM? |
| 4 | What RAG is | Define it (sources: Lewis et al. 2020; AWS; Gao et al. 2023). Stages: take the data, an embedding model turns text into vectors that capture meaning; a question is embedded with the same model (important); similarity search; the most similar passages go into the model's context with the question. | What exactly is retrieval-augmented generation? · How RAG works, stage by stage · An embedding model turns text into numbers · The question needs the same embedding model · What happens when you ask a question |
| 5 | Import | Get the documents from GitLab and Confluence into AWS. Options: a webhook consumer, or a scheduled sync several times a day. What the sync does. **Added:** SQS carries the indexing request (outline missed it). | Applying RAG at Dunelm · Phase 1 · Configuring the spaces and projects to import · How we import documents from Confluence and GitLab · How an edited page reaches the corpus bucket · When an import fails · Each source syncs independently |
| 6 | Indexing | The second Step Functions workflow generates the embeddings through a Knowledge Base. Managed vs our own: managed hides complexity but gives little control: you cannot choose the vector store, it picks one, and it may not be the cheapest. **Added:** chunking strategy (outline missed it). | Phase 2 · We run the job; Bedrock does the indexing · Chunking · The chunking settings live in the data source · Vector store considerations · What is stored with each vector |
| 7 | Using it: 2 entry points | Backstage, where the docs already live, with links back to the docs; and coding agents, through an agent skill because MCP is not approved yet. | Phase 3 · How to query the Knowledge Base · Querying the Knowledge Base through Backstage · Backstage live demo · Querying the Knowledge Base using an agent skill · Agent skill live demo |
| 8 | Answering | Backstage plugin → API Gateway `/query` → Query Lambda: a question cap, Bedrock runtime, guardrails (which kinds). Sessions for follow-up questions. **Added:** hybrid search (outline missed it). Model choice: the LLM is Claude Haiku 4.5, mainly because it is cheaper; a reasoning model would bring more capability. Reranking is not used. | Staleness and cost management · Asking a question, end to end · Searching the vector store · the 4 prompt slides · Choosing the model · The guardrails we enabled · When a question is refused |
| 9 | Feedback | Thumbs up or down in the UI; today it reaches my email, later the owning team. | Phase 4: gathering feedback · Giving feedback through Backstage · Where to look when an answer goes wrong |
| 10 | Evaluation | The concept and what it can find. It could not be deployed because of permissions, so it is not demonstrated. | HIBA: the full architecture (notes) · Evaluation |
| 11 | Status and demo | Not fully production-ready, but it works; the agent skill is available to use now. | HIBA: the full architecture · What's next: MCP through AgentCore Gateway |
| 12 | What needs improving | Security, a subdomain and API access, the sync schedules, evaluation. | What's next: more sources to answer from · Evaluation · Any questions? |
