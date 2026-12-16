---
layout: default
---

<div class="sec a">7 · Answering</div>

# Phase 3: answering a question

<div class="w-map"><CoreMap focus="query" :step="0" /></div>

<style>.w-map { width: 800px; margin: 0 auto; }</style>

<!--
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
-->

---
layout: default
---

<div class="sec a">7 · Answering</div>

# How to query the Knowledge Base

<div class="cols c2 mt-m hq">
  <div class="panel a">
    <div class="k a">1 · Backstage</div>
    <h3>Ask in the Backstage plugin</h3>
    <p>Next to the docs you already read. Each answer links to the pages it came from.</p>
  </div>
  <div class="panel a">
    <div class="k a">2 · An agent skill</div>
    <h3>Ask from your coding agent</h3>
    <p>Works with Cursor, Kiro and other coding agents. Same API, same answers.</p>
  </div>
</div>

<div class="hq-try">
  <div class="hq-label">Try it now: add the skill to your coding agent <span class="badge r">placeholder</span></div>
  <pre class="codebox hq-cmd">pnpm dlx dunelm/agent-skills add ask-hiba</pre>
</div>

<style>
.hq .panel p { font-size: 21px; }
.hq-try { margin-top: 34px; }
.hq-label { font-size: 20px; font-weight: 700; margin-bottom: 10px; display: flex; align-items: center; gap: 12px; }
.hq-cmd { font-family: Menlo, "SF Mono", Consolas, monospace; font-size: 26px; padding: 18px 22px; border-color: var(--blue); }
</style>

<!--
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
-->

---
layout: default
---

<div class="sec a">7 · Answering</div>

# Querying the Knowledge Base through Backstage

<div class="flow a mt-m bs-strip">
  <div class="st"><b>Frontend plugin</b>chat, citations, feedback</div><div class="ar"></div>
  <div class="st"><b>Backend plugin</b>on the Backstage server</div><div class="ar"></div>
  <div class="st"><b>API Gateway</b><span class="mono">POST /query</span></div>
</div>

<ul class="bs-list mt-m">
  <li>Each citation opens the original GitLab or Confluence page.</li>
  <li>The API keeps the conversation messages in a DynamoDB table, ConversationTable, for 24 hours.</li>
  <li>The browser holds only the session id, in memory, so a page reload starts a new conversation.</li>
</ul>

<style>.bs-strip .st { font-size: 19px; } .bs-list { font-size: 22px; margin-top: 30px !important; } .bs-list li { margin: 0.5em 0; }</style>

<!--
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
-->

---
layout: default
---

<div class="sec a">7 · Answering</div>

<div class="live-mid">Backstage live demo</div>

<style>
.live-mid { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center;
  font-size: 56px; font-weight: 800; color: var(--text); }
</style>

<!--
This is our development account, and it has a small set of invented sample pages.

There's no payment-methods page among them, so I'm not going to ask the payment question.

If I did, I'd expect a refusal, and that would be the right result.

*(show Backstage)*

*(run query: "What is the on-call escalation process?")*

I'll ask, what is the on-call escalation process?

*(point to: the citations)*

Here's the answer, and underneath it you've got the pages it came from.

If I open one, it takes me straight to the source page.

*(run query, if time: "Who owns the communications?")*

And now a follow-up.

Who owns the communications?

Notice I didn't repeat the context.

Like I said a moment ago, the server rewrote it into a full question from the conversation.

And the page actually says "comms", so that's been matched on meaning.

*(share screen: back to the slides)*

So that's Backstage.

Now let's look at the second way in, the agent skill.

**Not spoken:**
- `[OWNER, on the day]` a Backstage host with the plugin is available. Without it, ask the same questions from Bruno (`bruno/README.md`, requests 1 and 2; the follow-up sends `x-rag-session-id` and must run second) and say "This is the same endpoint the plugin calls."
- Do not read the answer out before it appears. Expected, from the recordings (answers vary between runs): escalation, about 3 s, 3 citations drawn from both sources; follow-up, about 3 s, 1 citation, the Incident Response Runbook (the incident commander owns communications).
- If the answer cites pages from both GitLab and Confluence, say so: "That's pulled from 2 different sources."
- If the citations differ from the recording, describe what is on screen; do not insist on the recording.
- Skip the refusal question here: "The guardrails we enabled" shows a refusal screenshot.
- Switch rule: if a step fails twice, or you wait more than 30 seconds, switch to the recording and say so: "The live system isn't playing along, so here's the recording from rehearsal."
- Page count, confirmed: 21 = 11 GitLab pages in `sample-corpus/` plus 10 Confluence pages in `sample-confluence/`, both indexed in dev on 2026-11-30 (`.claude/reports/dev-answers-2026-11-30/README.md`, lines 3 to 6 and 17). Spoken only as "a small set".
- "I'd expect a refusal" is a prediction, not a recorded result; `checkout-api.md` is a payments page with no list of methods. Do not ask it live.
- Before: dev deployed, sample pages indexed, daily cap raised (300; dev runs `DAILY_CAP` 40 on 2026-12-03), no Spend stop item. After: restore `dailyCap` 40; turn invocation logging off if it was on.
- Recorded traces: ee667d28 (escalation, 3.2 s), 9ff10618 (follow-up, 2.6 s). `.claude/reports/dev-answers-2026-11-30/README.md`.

**Reference (not spoken):**
- Calling the API by hand: bruno/README.md (request 1 is a question).

**Run sheet (not spoken):**
- Setting: live in Backstage, against the development account. The pages behind it are the invented sample corpus, so every name and number in the answers is made up. That is also why the payment question can't be asked live: the sample pages hold no payment documentation, so it would rightly be refused.
- Questions, in order:
  1. Ask "What is the on-call escalation process?". Watch the citations. The answer draws on several pages from both sources: the Payments on-call rota and the payment vendor contacts from Confluence, and the Incident Response Runbook from GitLab. Open a citation to show the title and the link back to the source page.
  2. Ask the follow-up, "Who owns the communications?". The plugin sends the sessionId from the first answer, so the server rewrites the question into a standalone question before it searches. The page says "comms", the question says "communications". Expect 1 citation, the Incident Response Runbook: the incident commander owns communications, the engineers own the fix.
  3. Click thumbs-down on one of the answers. That is the feedback path from section 8.
- Fallback, outside the slides: the screen recording and 6 screenshots of the same steps, captured at rehearsal.
- Before the talk: pass the security checks; raise dailyCap to 300; confirm no spend stop item; enable invocation logging in dev only; rehearse twice. After: restore dailyCap 40; disable invocation logging (the log group is deleted); confirm no spend stop item; compare settings with the recorded values.
- Sources: .claude/reports/dev-answers-2026-11-30/README.md, q-escalation-21.json, q-comms-21.json, q-lisbon.json, audit-lisbon.json; presentation/slidev/README.md, "The live demo".
-->

---
layout: default
---

<div class="sec a">7 · Answering</div>

# Querying the Knowledge Base using an agent skill

<div><img class="skill-shot" src="/screenshots/skill-md.png" alt="The first 16 lines of skills/ask-hiba/SKILL.md in a dark editor: the front matter with name ask-hiba and its description, the introduction, the base URL from ASK_THE_DOCS_URL, the line saying the skill works only when apiProtection is none, and step 1, Ask"></div>

<style>
.skill-shot { display: block; width: 840px; margin: 4px auto 0; border-radius: 8px; border: 2px solid var(--line); }
</style>

<!--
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
-->

---
layout: default
---

<div class="sec a">7 · Answering</div>

<div class="live-mid">Agent skill live demo</div>

<style>
.live-mid { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center;
  font-size: 56px; font-weight: 800; color: var(--text); }
</style>

<!--
Here's the same thing from a coding agent.

*(share screen: the editor with the coding agent)*

*(run query: the same escalation question, in plain words, without naming the skill)*

I'm not telling it to use the skill.

It picks it up from the description on its own.

*(point to: the cited pages, and any "Not from the docs" section)*

And there's the answer with its cited pages.

Anything the agent added itself is under "Not from the docs".

*(share screen: back to the slides)*

So that's the 2 ways in.

Both of them call the same API, so from here on it's the same path.

**Not spoken:**
- `[OWNER, on the day]` the skill is installed in the demo editor and `ASK_THE_DOCS_URL` points at the development API.
- If the agent adds no "Not from the docs" section, say: "This time it added nothing of its own."
- Same switch rule and recording fallback as the Backstage live demo.

**Reference (not spoken):**
- Each question spends 1 of the daily cap.

**Run sheet (not spoken):**
- After the Backstage questions, switch to a terminal and ask the same question through the skill, to show that a coding agent uses the same POST /query.
-->

---
layout: default
---

<div class="sec a">7 · Answering</div>

# Staleness and cost management

<div class="w-zoom"><CoreMap focus="query" zoom compact :step="0" /></div>

<div class="cols c3 sc mt-s">
  <div v-click class="panel a"><div class="k a">Staleness</div><h3>Index age</h3><p>Over 48 hours since the last complete sync, or unreadable: the answer still goes out, flagged as possibly out of date.</p></div>
  <div v-click class="panel r"><div class="k r">Cost</div><h3>Spend stop</h3><p>Set when the month's AWS spend reaches the budget. Every question gets 429 until someone clears it.</p></div>
  <div v-click class="panel r"><div class="k r">Cost</div><h3>Daily question cap</h3><p>A number of questions per day, set in configuration. Over the cap, every question gets 429 until the next day.</p></div>
</div>

<p v-click class="note sc-end">These checks read DynamoDB before any model call, so a stopped question costs almost nothing.</p>

<style>
.w-zoom { width: 820px; margin: 0 auto; }
.w-zoom :deep(.anim-caption) { display: none; }
.sc .panel p { font-size: 18px; line-height: 1.3; }
.sc .panel h3 { font-size: 21px; }
.sc-end { text-align: center; margin-top: 14px !important; }
</style>

<!--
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
-->

---
layout: default
clicks: 1
---

<div class="sec a">7 · Answering</div>

# Asking a question, end to end

<div class="w-e2e"><CoreMap focus="query" zoom :step="$clicks" /></div>

<style>.w-e2e { width: 900px; margin: 40px auto 0; } .w-e2e :deep(.core-map) { max-width: none; }</style>

<!--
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
-->

---
layout: default
clicks: 5
---

<div class="sec a">7 · Answering</div>

# Searching the vector store

<p class="sub">1 query searches by meaning and by keywords at the same time.</p>

<div class="w-rank"><RankMerge :step="$clicks" /></div>

<style>.w-rank { width: 720px; margin: 0 auto; }</style>

<!--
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
-->

---
layout: default
clicks: 2
---

<div class="sec a">7 · Answering</div>

# Finding the chunks for the prompt

<div class="w-walk"><PromptBuild part="search" :step="$clicks" /></div>

<style>.w-walk { width: 900px; margin: 0 auto; }</style>

<!--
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
-->

---
layout: default
---

<div class="sec a">7 · Answering</div>

# Building the system prompt

<div class="w-walk"><PromptBuild part="system" :step="$clicks" /></div>

<style>.w-walk { width: 900px; margin: 0 auto; }</style>

<!--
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
-->

---
layout: default
---

<div class="sec a">7 · Answering</div>

# Building the user prompt

<div class="w-walk"><PromptBuild part="user" :step="$clicks" /></div>

<style>.w-walk { width: 900px; margin: 0 auto; }</style>

<!--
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
-->

---
layout: default
---

<div class="sec a">7 · Answering</div>

# Sending both prompts to the model

<div class="w-walk"><PromptBuild part="call" :step="$clicks" /></div>

<style>.w-walk { width: 900px; margin: 0 auto; }</style>

<!--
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
-->

---
layout: default
clicks: 1
---

<div class="sec a">7 · Answering</div>

# Choosing the model

<div class="w-walk"><PromptBuild part="model" :step="$clicks" /></div>

<style>.w-walk { width: 900px; margin: 0 auto; }</style>

<!--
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
-->

---
layout: default
clicks: 1
---

<div class="sec a">7 · Answering</div>

# The guardrails we enabled

<p class="gr-def">A guardrail is a set of policies that Bedrock checks the question and the answer against.</p>

<div class="gr">
  <div class="gr-list">
    <div class="gr-head"><span class="gr-icon"><img src="/aws-icons/AmazonBedrockGuardrails.svg" alt="" /></span> Amazon Bedrock Guardrails</div>
    <div class="gr-group">On the question, in the Converse call</div>
    <div class="gr-row"><div><b>Prompt attack</b><em>HIGH · block</em></div><span>Blocks a question that tries to override our instructions.</span></div>
    <div class="gr-row"><div><b>Harmful content</b><em>HIGH or MEDIUM · block</em></div><span>Blocks hate, sexual, violent, insulting or criminal content.</span></div>
    <div class="gr-group">On the answer</div>
    <div class="gr-row"><div><b>Sensitive information</b><em>6 types · mask</em></div><span>Masks passwords, AWS keys, card numbers, addresses and UK National Insurance numbers.</span></div>
    <div class="gr-row"><div><b>Contextual grounding</b><em>0.6 · block</em></div><span>Blocks an answer that the cited chunks do not support.</span></div>
  </div>
  <figure v-click="1" class="gr-shot">
    <img src="/screenshots/plugin-refusal.png" alt="The Backstage plugin's chat: a blocked question, then a refused one" />
    <figcaption>The Backstage plugin's chat, rendered locally with the real refusal texts</figcaption>
  </figure>
</div>

<style>
.gr-def { font-size: 20px; margin-top: 8px; }
.gr { display: grid; grid-template-columns: 1fr 330px; gap: 24px; margin-top: 10px; align-items: start; }
.gr-head { display: flex; align-items: center; gap: 10px; font-size: 21px; font-weight: 750; color: var(--blue); }
.gr-icon { background: #ffffff; border-radius: 6px; padding: 2px; display: flex; }
.gr-head img { width: 32px; height: 32px; }
.gr-group { font-size: 16px; font-weight: 700; color: var(--muted); margin: 6px 0 2px; }
.gr-row { display: grid; grid-template-columns: 210px 1fr; column-gap: 12px; padding: 5px 0; border-top: 2px solid var(--line); font-size: 18px; line-height: 1.3; }
.gr-row b { display: block; }
.gr-row em { display: block; font-style: normal; font-weight: 700; font-size: 16px; color: var(--blue); }
.gr-shot { margin: 0; }
.gr-shot img { width: 310px; border: 2px solid var(--line); border-radius: 8px; display: block; }
.gr-shot figcaption { font-size: 15px; color: var(--muted); margin-top: 6px; }
</style>

<!--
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
-->
---
layout: default
---

<div class="sec a">7 · Answering</div>

# When a question is refused

<div class="w-walk"><ValidationFlow /></div>

<style>.w-walk { width: 820px; margin: 0 auto; }</style>

<!--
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
-->

