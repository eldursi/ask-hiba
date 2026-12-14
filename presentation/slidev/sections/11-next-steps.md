---
layout: default
---

<div class="sec">10 · Next steps</div>

# What's next: MCP through AgentCore Gateway

<div style="width: 900px; margin: 22px auto 0"><NextAskFrom /></div>

<!--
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

In the middle is the Ask the Docs API.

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
- Agent skill: skills/ask-dunelm-docs/SKILL.md:11-13 (base URL is the development API, a shared daily allowance, works only with API protection `none`); contracts/query-settings.ts (`DEFAULT_DAILY_CAP = 40`, dev). The dev API has no authentication, so sharing the skill shares the URL.
- The audience has access to the skill (owner, 2026-12-03). Confirm the dev corpus still holds only the 21 sample pages on the day.
- "Same checks": every route calls `POST /query`, so each answer passes the grounding check (`AnswerPolicy.finalise`), the guardrail and the audit write.
- Diagram: components/anim/NextAskFrom.vue (steps 0 to 4, plays on its own, 1 step every 15 s). No AgentCore icon is in the repo: the gateway uses the Amazon Bedrock icon with the full service name. The ways in use neutral line glyphs (components/anim/NGlyph.vue), never brand logos.
-->

---
layout: default
---

<div class="sec">10 · Next steps</div>

# What's next: more sources to answer from

<div style="width: 900px; margin: 22px auto 0"><NextKnowledgeIn /></div>

<!--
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
- Multimodal and attachments: D-210 (images and video out for now; text attachments and draw.io files are future work, ticket 81, `needs-info`; the engine needs a binary path, `readable_text` takes UTF-8 up to 1 MB). Lucid diagrams: owner example; how they would be exported is not researched [VERIFY].
- More sources: D-50 (1 shared engine; a source is an adapter). GitLab attachments: which file types join `.md` is an open question in ticket 81 [VERIFY].
- Diagram: components/anim/NextKnowledgeIn.vue (steps 0 to 5), same resources as the core map (import-source-construct.ts, index-source-construct.ts).
-->

---
layout: default
---

<div class="sec">10 · Next steps</div>

# Evaluation

<div style="width: 900px; margin: 22px auto 0"><NextProveChange /></div>

<!--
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
- Test sets: made with `eval/draft-evaluation-set.ts`, each case approved. Today the scores measure and block nothing; keeping a change only when scores improve would be a team practice, not a gate, unless the owner says otherwise.
- AgentCore Evaluations is adopted as the judge and runs offline: `pnpm run eval:score --judge agentcore`. Not deployed because of permissions (section 9 notes, `[OWNER]`). Calibration of the judges is open work for a person.
- If asked where things stand: implemented and tested locally; ImportSource and IndexSource in dev on a source mock; 21 sample pages indexed by hand-started jobs; no real-source sync; production never deployed.

**Reference (not spoken):**
- AgentCore Evaluations: https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/evaluations.html (automated assessment with LLM-as-a-judge, built-in and custom evaluators; works with agents hosted outside AgentCore, https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/how-it-works-evaluations.html). Ground truth: https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/ground-truth-evaluations.html (`expected_response` scored by `Builtin.Correctness`). On-demand evaluation for CI quality gates, batch evaluation for before-and-after runs: https://aws.amazon.com/blogs/machine-learning/automated-agent-evaluation-with-amazon-bedrock-agentcore-and-github-actions/. eu-west-1 is a supported source Region (cross-Region inference within Europe): https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/cross-region-inference.html. All read 2026-12-03.
- Open risk (D-149): `Evaluate` takes OpenTelemetry spans; our pipeline is not an agent, so `agentcoreSpans` (`eval/agentcore-judges.ts`) builds them from the question, the cited chunks and the answer.
- Test sets: D-213 (measures, gates nothing), D-226 (company set drafted by `eval/draft-evaluation-set.ts`, each case approved).
- Register: SEC-01, SEC-02, SEC-04, EVAL-01, OPS-01, OPS-02, OPS-04, DX-01, SYNC-01, SYNC-04, DATA-02.
- Sources: docs/decision-log.md D-265 (deployed to dev 2026-12-02), D-206 (hand-started jobs BOTD9LSZ0L and GLYWCG5RXQ); .claude/reports/retrieval-ab-2026-11-26.md; docs/system/system-map.md; docs/system/failure-modes.md; .claude/reports/architecture-review-2026-12-01.md.
- Diagram: components/anim/NextProveChange.vue (steps 0 to 4). No official AgentCore icon is in the repo, so the node uses the Amazon Bedrock icon with the full service name.
-->

---
layout: default
---

<QuestionsEnd />

<!--
Thank you.

Any questions?

*(pause)*

**Not spoken:**
- This slide shows only "Any questions?": 3 chat bubbles with typing dots pop up, then merge into 1 big "Any questions?" bubble (about 4 s, plays on its own). Leave it up until the end.
- If the room is quiet, 3 points where I want a challenge (from the removed slide "Back to the payment question", owner 2026-12-03): How should we judge whether an answer is correct and complete? Is choosing whole projects and spaces enough, or do we need control per page? Which injection safeguards and tests do we need before company pages are indexed? (anyone who can edit an indexed page could plant an instruction).
- No clicks.

**Reference (not spoken):**
- Owner, 2026-12-03: the last slide shows only "Any questions?" in the middle.
- Owner, 2026-12-03: make it more exciting; chose the chat-bubble option. Component: components/anim/QuestionsEnd.vue (useAutoStep).
-->
