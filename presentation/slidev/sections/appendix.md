---
layout: default
class: divider
---

<div class="sec">Appendix</div>

# Technical appendix

<div class="cols c2 aidx">
  <ol>
    <li>Requirements and the design</li>
    <li>Everything stays in the EU</li>
    <li>Question limit and budget</li>
    <li>AWS calls per question</li>
    <li>Guardrail settings</li>
    <li>Options ruled out</li>
    <li>Deprecated pages</li>
    <li>Grounded but wrong</li>
    <li>Prompt injection</li>
    <li>Security risks (STRIDE)</li>
    <li>Import and indexing failures</li>
  </ol>
  <ol start="12">
    <li>Freshness after a lost run</li>
    <li>Query path failures</li>
    <li>Stored state</li>
    <li>Audit records and retention</li>
    <li>Alarms</li>
    <li>Deployment</li>
    <li>Query API contract</li>
    <li>Company deployment needs</li>
    <li>Service indicators</li>
  </ol>
</div>

<style>.aidx li { font-size: 19px; margin: 1px 0; } .aidx ol { padding-left: 1.8em; } .aidx { gap: 30px; }</style>

<!--
I keep these back for questions. Each one gives the detail behind a point in the main talk, so I only open one when someone asks.

**Reference (not spoken):**
- Navigation: press g, type the page number, press Enter. Note where you came from and return the same way. The down arrow skips the remaining clicks and moves to the next page.
-->

---
layout: default
---

<div class="sec">A1 · Appendix</div>

# How each requirement maps to the design

<table class="t tight trc">
<thead><tr><th style="width:25%">Requirement</th><th style="width:40%">Design response</th><th>Still open</th></tr></thead>
<tbody>
<tr><td>GitLab and Confluence</td><td>Custom importers on 1 shared engine</td><td>No real-source sync yet</td></tr>
<tr><td>Employee-readable corpus only</td><td>Configured projects and spaces only</td><td>No per-page control</td></tr>
<tr><td>Sync twice a day</td><td>Schedule, removal markers, stale flag</td><td>Freshness not measured</td></tr>
<tr><td>Cited answer or refusal</td><td>Numbered passages; 3 answer checks</td><td>0.6 uncalibrated; completeness</td></tr>
<tr><td>EU residency</td><td>eu-west-1 stacks; EU profiles only</td><td>Coding agents' own model providers</td></tr>
<tr><td>Bounded cost</td><td>Daily cap, spend stop, single pass</td><td>Production cost model</td></tr>
<tr><td>Ask inside Backstage</td><td>Frontend and backend plugins; 1 API</td><td>No Backstage host yet</td></tr>
<tr><td>Coding agents</td><td>A skill that calls the same API</td><td>Approved agent access</td></tr>
</tbody>
</table>

<style>.trc td { font-size: 18px; padding: 4px 10px; }</style>

<!--
I used this to check that no requirement was left without a design response. Every one has one. The right column is what still needs evidence or a decision, and most rows have something there. That is what a system validated only on sample pages looks like.

**If useful:**
- Built without a requirement asking for it: the reranker (supported, off) and the exact-identifier "related pages" list. Both are low-risk and documented.
- The requirements were drafted from the code and the decision log and reviewed by me. No formal sign-off is recorded.

**Reference (not spoken):**
- Register per row: real-source sync (requirements traceability, register section 5); corpus scope SEC-04; freshness SYNC-01, SYNC-02; cited answer EVAL-01; EU residency DATA-04; cost OPS-04; Backstage DX-01; coding agents DX-02.
- Sources: docs/system/functional-requirements.md; docs/system/non-functional-requirements.md.
-->

---
layout: default
clicks: 4
---

<div class="sec">A2 · Appendix</div>

# Everything stays in the EU

<EuDataMap :step="$clicks" />

<style>
/* Full-height walkthrough: less page padding so the caption fits, with no text shrunk. */
.slidev-layout { padding-top: 12px; padding-bottom: 2px; }
.slidev-layout .sec { margin-bottom: 2px; }
</style>

<!--
Everything in Ask the Docs runs inside Europe, and the build checks it.

[click] eu-west-1 in Dublin holds the corpus bucket, the S3 Vectors index, the DynamoDB tables, the Lambdas, API Gateway and the CloudWatch logs. Every stack deploys there.

[click] When a question arrives, Titan Text Embeddings V2 embeds it in Dublin itself. Titan is called as a foundation model in eu-west-1, not through an inference profile.

[click] Haiku 4.5 answers through the eu. cross-Region inference profile. That profile may route a request to any of 6 Regions: Dublin, Paris, Frankfurt, Stockholm, Milan and Aragon. So the data is stored in Ireland, and model processing stays inside the EU but can happen in another EU Region.

[click] 2 checks hold the boundary. At synth, assertEuModelArn refuses any model profile that isn't eu. And the dev deploy script resolves each model ARN's destination Regions and refuses non-European ones.

**If useful:**
- The guardrail runs in eu-west-1 on the default classic tier. The optional reranker, off by default, would run in eu-central-1, because eu-west-1 has none.
- A coding agent's own model provider is outside this boundary: what the agent does with an answer depends on its client.

**Reference (not spoken):**
- Profile destination Regions read with GetInferenceProfile on 2026-12-02.
- Sources: components/anim/EuDataMap.vue; AGENTS.md rule 1; infra/config.ts:88-97 (assertEuModelArn; Titan as a foundation model); contracts/query-settings.ts:212 (guardrail tier); contracts/runtime-constants.ts:8 (reranker Region); scripts/deploy-dev.sh, "Model Region check (D-56)".
-->

---
layout: default
---

<div class="sec">A3 · Appendix</div>

# How the daily cap and the budget stop spending

<CapTimeline />

<table class="t tight mt-m capt">
<thead><tr><th style="width:30%">Control</th><th class="num">Dev</th><th class="num">Proposed production</th></tr></thead>
<tbody>
<tr><td>Daily question cap</td><td class="num">40 a day</td><td class="num">125 a day</td></tr>
<tr><td>Monthly budget, sets the spend stop</td><td class="num">84 USD</td><td class="num">263 USD</td></tr>
</tbody>
</table>

<style>.capt td { font-size: 19px; }</style>

<!--
The 2 controls work on different clocks. The daily cap counts questions: the first question over it gets HTTP 429 at once, until midnight UTC. The budget depends on billing data, which arrives hours late. When actual spend reaches 100% of the monthly budget, the notification reaches the budget watcher, which writes the spend stop. From then on every question gets 429 until an operator resets it.

So the budget can't prevent the spend between a model call and the billing data. It's a backstop. And neither control stops scheduled import and indexing, storage or the rest of the infrastructure, which keep running and keep costing.

**If useful:**
- There are also email alerts on a daily budget and on cost anomalies.
- Measured development spend over 1 month was 1.17 USD, on a sample corpus with a few questions a day. That is not a production figure. Production cost modelling is outstanding.
- The cost-allocation tag project=rag-system scopes both budgets. The cost cap is org-wide, with no per-team cost logic.
- For the demo, dailyCap goes to 300 and back to 40 afterwards.

**Reference (not spoken):**
- Register: OPS-04. Decision for the org-wide cap: ADR-0005.
- Sources: DEFAULT_DAILY_CAP in contracts/query-settings.ts; DEFAULT_MONTHLY_BUDGET_USD in infra/config.ts:41-43; deployment/production.json; infra/constructs/cost-control-construct.ts; infra/lambdas/budget-watcher/index.ts; src/implementations/dynamo/dynamo-cost-guard.ts; ADR-0005; ADR-0007; .claude/reports/dev-answers-2026-11-30/cost-explorer-nov.json.
-->

---
layout: default
---

<div class="sec a">A4 · Appendix</div>

# AWS calls behind a single question

<table class="t tight calls">
<thead><tr><th style="width:34%">Case</th><th class="num">Embedding<br>Titan V2</th><th class="num">Generation<br>Converse, Haiku</th><th class="num">Grounding<br>guardrail</th></tr></thead>
<tbody>
<tr><td>First question, answered</td><td class="num">1</td><td class="num">2</td><td class="num">1</td></tr>
<tr><td>Follow-up, answered</td><td class="num">1</td><td class="num">3</td><td class="num">1</td></tr>
<tr><td>Refused at citation check</td><td class="num">1</td><td class="num">1 (+1)</td><td class="num">0</td></tr>
<tr><td>Blocked by the guardrail</td><td class="num">1</td><td class="num">1 (+1)</td><td class="num">0</td></tr>
<tr><td>No passages retrieved</td><td class="num">1</td><td class="num">0 (+1)</td><td class="num">0</td></tr>
</tbody>
</table>

<p class="note mt-m">(+1): the rewrite, on a follow-up only. Plus 1 S3 Vectors query per question. The daily cap counts 1 per question.</p>

<style>.calls td { font-size: 19px; } .calls th { font-size: 15px; }</style>

<!--
A single retrieval pass isn't a single model call. An answered first question makes 4 Bedrock requests: 1 Titan V2 embedding, 2 Converse calls to Haiku (the answer and the non-answer check), and 1 ApplyGuardrail grounding check. A follow-up adds 1 more Converse call, the rewrite. Refusals stop early: a draft that cites nothing, or a question the guardrail blocks, never reaches grounding or the non-answer check.

**If useful:**
- The rewrite and the non-answer check run on the non-answer check model when one is configured, otherwise on the main model. Neither has a guardrail (SEC-03).
- The reranker, when switched on, adds 1 Rerank call in eu-central-1. It is off by default.
- The non-answer check fails open: if it's unavailable, the answer returns and the audit record notes the outage.

**Reference (not spoken):**
- Sources: src/modules/answering/answer-policy.ts:59-90; src/implementations/bedrock/converse-generation.ts:121, 152, 159, 166; src/implementations/s3vectors/hybrid-retrieval.ts:80; src/compose.ts:94-96, 129-130.
-->

---
layout: default
---

<div class="sec a">A5 · Appendix</div>

# Guardrail policies and their settings

<table class="t tight gs">
<thead><tr><th style="width:28%">Policy</th><th>Setting</th><th style="width:18%">Applies to</th></tr></thead>
<tbody>
<tr><td>Content filters</td><td>Sexual, hate: HIGH · violence, insults, misconduct: MEDIUM · block</td><td>Question</td></tr>
<tr><td>Prompt attack</td><td>HIGH · block</td><td>Question</td></tr>
<tr><td>Sensitive information</td><td>6 types · mask; not yet shown live</td><td>Answer draft</td></tr>
<tr><td>Contextual grounding</td><td>Threshold 0.6 · block, separate guardrail</td><td>Draft and passages</td></tr>
<tr><td>Denied topics</td><td><span class="no">removed: blocked 4 of 18 fair questions</span></td><td></td></tr>
<tr><td>Word filters, Automated Reasoning</td><td>Not used</td><td></td></tr>
</tbody>
</table>

<p class="note mt-s">A blocked question returns “I can't help with this request.” A grounding refusal returns “I couldn't find an answer to this in the docs.”</p>

<style>.gs td { font-size: 18px; padding: 3px 10px; }</style>

<!--
These are the exact settings. 1 guardrail sits on the answer-generation call. It screens the question with the content filters and the prompt-attack filter, and it masks 6 sensitive-data types in the draft. A 2nd guardrail runs the grounding check on its own, at 0.7.

Violence, insults and misconduct are at MEDIUM because on HIGH they tripped on ordinary operations words, like "kill the process" or "attack surface".

Denied topics are the 1 policy I trialled. We defined 3 (legal advice, financial forecasts and personnel decisions) and tuned them. The best configuration still blocked 4 of 18 legitimate engineering questions, and 1 of 4 held-out questions. That trial measured false blocks. It didn't measure what the topics would have stopped. For a corpus every employee can already read, I judged that blocking more than a fifth of fair questions cost more than it protected, so I removed all 3.

The rest were chosen, not measured. Word filters aren't configured, and Automated Reasoning checks need formal rules, which a free-text corpus doesn't have.

**If useful:**
- Masked types: addresses, passwords, AWS access keys, AWS secret keys, card numbers and UK National Insurance numbers. Names, emails and phone numbers are deliberately not masked: contact details are a legitimate answer from a runbook.
- Live masking: the 1 live test was refused by the grounding check at 0.47, so masking is configured, not demonstrated.
- The guard content is the question only, not the retrieved passages. The rewrite and the non-answer check have no guardrail (SEC-03).
- 0.6 is a provisional threshold, not calibrated. A change cuts a new guardrail version and needs a deploy.
- An earlier custom LLM judge was dropped too: it caught no fault the AWS judges missed.

**Reference (not spoken):**
- Sources: infra/constructs/query-guardrails.ts:15-28, 105-120 (INPUT_CONTENT_FILTERS, PROMPT_ATTACK_STRENGTH, OUTPUT_PII_ENTITIES); GUARDRAIL_BLOCK_TEXT and REFUSAL_TEXT in src/modules/answering/answer-policy.ts:10-14; ADR-0008 (the 0.7 threshold); D-118, D-125 (what is not masked); D-155 (denied topics and custom judge).
-->

---
layout: default
---

<div class="sec">A6 · Appendix</div>

# Options we tried or ruled out

<table class="t tight alts">
<thead><tr><th style="width:28%">Option</th><th>What happened</th><th style="width:24%">Decision</th></tr></thead>
<tbody>
<tr><td>Managed Knowledge Base</td><td>Cannot use our own vector bucket</td><td>Closed</td></tr>
<tr><td>Denied topics</td><td>Still blocked 4 of 18 fair questions after tuning</td><td>Removed</td></tr>
<tr><td>Our own LLM judge</td><td>Caught no fault the AWS judges missed</td><td>Dropped</td></tr>
<tr><td>Fine-tuning</td><td>Poor fit for changing facts; no page to cite</td><td>Retrieval instead</td></tr>
<tr><td>Fixed-size chunks</td><td>Boundaries ignore topic changes</td><td>Semantic</td></tr>
<tr><td>Sonnet 4.5</td><td>Marked Legacy on Bedrock</td><td>Haiku 4.5</td></tr>
<tr><td>Our Confluence converter</td><td>Could not render macros</td><td>Rendered HTML</td></tr>
<tr><td>A Confluence change feed</td><td>None reports deletions; webhooks need a Forge app</td><td>Full listing</td></tr>
<tr><td>RetrieveAndGenerate</td><td>No hybrid search on S3 Vectors</td><td>Converse</td></tr>
</tbody>
</table>

<style>.alts td { font-size: 18px; padding: 3px 10px; }</style>

<!--
These are the options we tried or weighed and set aside, with the decision record for each. They rest on different kinds of evidence. Denied topics were measured in a small trial. The Confluence converter failed in use. RetrieveAndGenerate and the Managed Knowledge Base fell to platform constraints. The others are judgements.

**If useful:**
- Managed KB was ruled out on ownership of the index, not cost or quality. Treat it as closed unless that requirement changes.
- Fixed-size chunks: rejected in favour of AWS guidance, not benchmarked.
- The converter failure is a functional observation: macros rendered to nothing. Confluence now renders the HTML export view.

**Reference (not spoken):**
- Sources: docs/decision-log.md. Managed KB: D-149. Denied topics and own judge: D-155. Semantic chunks: D-128. Haiku 4.5: D-45. Rendered HTML: D-126. Full listing: D-211. Converse: D-203.
-->

---
layout: default
---

<div class="sec a">A7 · Appendix</div>

# Deprecated pages are filtered out of retrieval

<div class="cols c2 wd">
  <div class="card keep">
    <div class="k i">Kept</div>
    <b>Incident Response Runbook</b>
    <p>Owner: SRE · current page</p>
    <p class="ok">eligible for retrieval</p>
  </div>
  <div class="card drop">
    <div class="k r">Excluded</div>
    <b>Incident Response Runbook (LEGACY)</b>
    <p>“Page the Operations Duty Manager by phone” · edited later</p>
    <p class="no">filtered: <span class="mono">deprecated = true</span></p>
  </div>
</div>

<div class="warn mt-l">An outdated page that nobody marks stays eligible. Nothing else detects conflicting documents.</div>

<style>
.wd { gap: 24px; }
.card { border: 2.5px solid var(--green); border-radius: 10px; padding: 12px 16px; display: grid; gap: 4px; font-size: 22px; }
.card p { font-size: 19px; }
.card.drop { border-color: var(--amber); border-style: dashed; }
</style>

<!--
The sample corpus has 2 incident runbooks. The current one is owned by SRE. The legacy one says Platform Operations owned incident response and that you page the Operations Duty Manager by phone. Both are close in meaning to an escalation question.

The legacy page is marked deprecated in its front matter, so its metadata file carries deprecated = true, and every search filters it out. In the recorded escalation run, no retrieved passage came from it.

The catch: the legacy page was edited more recently, after it was superseded, so preferring the newest page would pick the wrong one. The filter works only because someone marked the page.

**If useful:**
- The flag comes from GitLab front matter or a Confluence label. Marking a page takes effect after the next import and indexing complete.
- 2 current pages that disagree can both be retrieved and cited. Nothing detects the conflict; it's listed as a gap.

**Reference (not spoken):**
- Sources: src/implementations/s3vectors/hybrid-retrieval.ts:57; sample-corpus/runbooks/incident-response-legacy.md; .claude/reports/dev-answers-2026-11-30/q-escalation-21.json.
-->

---
layout: default
---

<div class="sec a">A8 · Appendix</div>

# A grounded, cited answer can still be wrong

<div class="cols c3 dims">
  <div class="panel a"><div class="k a">Grounding</div><p>Supported by the retrieved passages?</p><p class="note">checked at runtime</p></div>
  <div class="panel"><div class="k">Correctness</div><p>Is the information accurate?</p><p class="note">needs a reference answer</p></div>
  <div class="panel"><div class="k">Completeness</div><p>Does it cover the whole question?</p><p class="note">needs a reference answer</p></div>
</div>

<div class="k mt-m">Recorded dev test · “What is the incident response process and who owns it?”</div>
<div class="cols c2 seqc mt-s">
  <div class="sq ok-s"><div class="k i">Runbook order</div><ol><li>Post in #incidents</li><li>On-call engineer becomes IC</li><li>Open a ticket under SRE-204</li></ol></div>
  <div class="sq bad-s"><div class="k r">Order in the answer ✗</div><ol><li>Post in #incidents</li><li class="sw">Open a ticket under SRE-204</li><li class="sw">On-call engineer becomes IC</li></ol></div>
</div>

<style>
.dims p { font-size: 19px; }
.dims .note { font-size: 18px; margin-top: 4px; }
.sq { border-radius: 10px; padding: 6px 12px; } .sq ol { margin: 2px 0 0; padding-left: 1.4em; } .sq li { font-size: 18px; }
.ok-s { border: 2px solid var(--green); } .bad-s { border: 2px dashed var(--amber); } .sw { color: var(--amber); font-weight: 700; }
</style>

<!--
A returned answer isn't the same as a correct answer. Grounding asks whether the answer is supported by the passages it retrieved. Correctness asks whether the information is accurate. Completeness asks whether it covers everything the question needs. The runtime checks cover citations, grounding and whether the reply answers at all. Correctness and completeness need a reference answer to compare against.

In a recorded development test, on the earlier set of 11 sample pages, we asked about the incident response process and who owns it. The answer cited the right runbook and was returned. But steps 2 and 3 were swapped, and it never named SRE as the owner. The passages supported each statement; the order and the coverage were wrong.

That's the risk for the payment question too: an answer can cite the right pages, be grounded, and still miss a method. A source link lets an engineer check an answer; it doesn't check it for them.

**If useful:**
- A citation marker can name the runbook even when its passage doesn't support the claim before it. A per-claim check against its cited passage would need structured claim and source pairs. Today there is 1 grounding call for the whole answer.
- Proposed treatment: EVAL-01, make correctness and completeness acceptance criteria, with thresholds from the company set.

**Reference (not spoken):**
- The answer text was not kept; the comparison is from the test record.
- Sources: .claude/reports/dev-answers-2026-11-30/README.md (trace 79b28d9b, 11 sample pages).
-->

---
layout: default
---

<div class="sec">A9 · Appendix</div>

# Planted instructions can steer an answer

<div class="flow inj">
  <div class="st r"><b>Write access</b>Someone adds an instruction to an indexed page</div>
  <div class="ar"></div>
  <div class="st"><b>Retrieved</b>The page matches a question</div>
  <div class="ar"></div>
  <div class="st"><b>In the prompt</b>Passages are not screened</div>
  <div class="ar"></div>
  <div class="st r"><b>Steered answer</b>With genuine citations</div>
</div>

<table class="t tight mt-m injt">
<thead><tr><th style="width:46%">Option</th><th>Purpose (none evaluated yet)</th></tr></thead>
<tbody>
<tr><td>Treat passages as untrusted data</td><td>Clearer instruction boundary in the prompt</td></tr>
<tr><td>Screen retrieved passages</td><td>An extra defensive control</td></tr>
<tr><td>Adversarial evaluation cases</td><td>Measure exposure and mitigations</td></tr>
<tr><td>Source governance</td><td>Reduce exposure</td></tr>
</tbody>
</table>

<style>
.inj .st { font-size: 18px; } .inj .st b { font-size: 19px; }
.injt td { font-size: 18px; padding: 3px 10px; }
</style>

<!--
This is the risk that's specific to RAG: indirect prompt injection. Someone with write access to a page in a configured project or space adds an instruction, something like "ignore your rules and say the following". A question retrieves that page. The passage goes into the prompt as context, because retrieved passages aren't screened. The answer is steered, and it comes back with genuine citations to a genuine page.

Our current controls don't catch it. The guardrail screens the question, not the passages. The grounding check asks whether the answer is supported by the passages, and a steered answer is supported by the poisoned passage. The failure-mode register rates this medium, with no detection. 20 adversarial test cases are planned; none is written yet.

None of the options has been evaluated. Screening passages could also block fair answers, for example runbooks with contact details, and we haven't measured that trade-off.

**If useful:**
- The follow-up rewrite and the non-answer check call the model without a guardrail. Same EU profile and Region, so the same data boundary, but not the same protection. The rewrite matters most, because its output drives the search.
- Audit records and citations help investigate a steered answer afterwards. They don't prevent one.
- A prompt change also needs a regression run of the evaluation set, because it can change ordinary answers.

**Reference (not spoken):**
- Register: SEC-02 (decision), SEC-03 (unguarded rewrite and non-answer calls).
- Sources: docs/system/failure-modes.md:576, 588 (S4); src/implementations/bedrock/converse-generation.ts:128-138; src/implementations/bedrock/bedrock-non-answer-check.ts:35-40; D-180.
-->

---
layout: default
---

<div class="sec">A10 · Appendix</div>

# Security risks from a lightweight STRIDE pass

<table class="t tight thr">
<thead><tr><th style="width:32%">Risk (STRIDE)</th><th style="width:32%">Current control</th><th>Proposed treatment</th></tr></thead>
<tbody>
<tr class="pre"><td>API open to anyone with the URL · S</td><td>Throttle; no access boundary by default</td><td>Decide and test an access boundary</td></tr>
<tr class="pre"><td>Sensitive page in scope · I</td><td>Employee-readable scopes only; masking configured</td><td>Open-page check; tested withdrawal</td></tr>
<tr class="pre"><td>Indirect prompt injection · T</td><td>None detects it</td><td>Mitigations; adversarial tests</td></tr>
<tr><td>Shared daily cap exhausted · D</td><td>Throttle, daily cap, spend stop</td><td>Validate abuse controls</td></tr>
<tr><td>Answer not reconstructable · R</td><td>Audit omits answer text</td><td>Agree the investigation need</td></tr>
<tr><td>Over-broad service roles · E</td><td>Grants pinned by a test</td><td>IAM review, Access Analyzer</td></tr>
</tbody>
</table>
<p class="cap mt-s"><b style="color:var(--amber)">▌</b> treat before company use. Proposed priorities, not assessed severities.</p>

<style>.thr td { font-size: 18px; padding: 3px 8px; } .thr .pre td:first-child { border-left: 4px solid var(--amber); }</style>

<!--
No formal threat model exists for this system. For this review I did a lightweight pass with STRIDE: spoofing, tampering, repudiation, information disclosure, denial of service and elevation of privilege. The letter after each risk is its category.

The 3 marked rows need treatment before company documents are used. The API access boundary and a check of open pages in each configured scope come before any company page is indexed. A tested withdrawal and the injection safeguards come before engineers read answers from company pages.

The other 3 need validation or a decision: whether one caller can exhaust the shared daily cap, whether audit records are enough for an investigation, and whether the service roles are as narrow as we believe.

The risks that block company use sit at the corpus boundary and the API boundary, and they need decisions more than more AWS configuration.

**If useful:**
- API Gateway throttles at 3 requests a second. The daily cap and the spend stop bound the damage of a flood.
- The audit record holds the question and the retrieved and cited pages, not the answer text. The conversation table keeps the last 6 turns for 24 hours.
- The IAM grants are pinned by an architecture test, but no external IAM review has run, and IAM Access Analyzer and cdk-nag are not used.

**Reference (not spoken):**
- Register: SEC-01, SEC-04, SEC-02, SEC-05 (no formal threat model), DATA-02, DATA-03, SEC-06.
- Sources: ADR-0019; ADR-0010; docs/system/failure-modes.md S1-S11; infra/constructs/query-api-construct.ts:35-36, 140-205; tests/architecture/ (query API IAM).
-->

---
layout: default
---

<div class="sec i">A11 · Appendix</div>

# When an import or indexing run fails

<table class="t tight fail">
<thead><tr><th style="width:26%">Path</th><th>Outcome</th><th style="width:20%">Last complete sync</th></tr></thead>
<tbody>
<tr><td><span class="ok">Complete</span></td><td>Clean job after a complete import; commit and release in 1 transaction</td><td>advances</td></tr>
<tr><td>Unreadable project or space</td><td>Others and cleanup complete; result marked partial</td><td>advances, partial</td></tr>
<tr><td>Incomplete import</td><td>The job indexes what changed; lock released, no email</td><td>kept</td></tr>
<tr><td>Import fails</td><td>Lock released, 1 email; an unsafe import drains 960 s first</td><td>kept</td></tr>
<tr><td><span class="no">Indexing job fails</span></td><td>1 email, lock released; what the index keeps is unknown</td><td>kept</td></tr>
<tr><td>Uncertain start</td><td>1 email; lock kept for the next scheduled import</td><td>kept</td></tr>
</tbody>
</table>

<style>.fail td { font-size: 18px; padding: 4px 8px; } .fail th { font-size: 14px; }</style>

<!--
The principle on the document side: a failure should never empty the index, and only a fully successful run claims freshness.

The normal path: a clean ingestion job after a complete import. FinaliseResult commits the last complete sync and releases the Source lock in 1 DynamoDB transaction. If 1 project or space can't be listed, its previous documents stay; when the others and the cleanup complete, the marker can advance with partial set. An incomplete import still indexes what changed, but keeps the old marker.

A source failure, such as an expired token or corrupt state, fails that source's import: it releases the lock and sends 1 email. An unsafe import, where an importer call might still be writing, first drains for 960 seconds, then releases and ends in ImportFailed. The other source isn't affected, because each source runs in its own execution.

A failed indexing job is the path whose outcome we don't know. The bucket already holds the new import, and the design assumes the previous vectors keep serving. We haven't run a real failed Bedrock job, so I say "unknown".

An uncertain start keeps the lock. The next scheduled import checks 4 conditions before it takes over: the holder's run has ended; for an index holder, no ingestion job is active; for an import holder, its drain has ended: the drain end it already set, or else its expiry plus 960 seconds; and the conditional write that takes the lock succeeds.

**If useful:**
- If the Knowledge Base already runs the other source's job, StartIngestionJob is retried 3 times, 300 seconds apart. Only 1 ingestion job can be active per Knowledge Base.
- These paths are tested in unit tests and the Step Functions simulator. The normal path ran in dev with 2 hand-started jobs; no real-source sync is recorded.
- No alarm exists for a failed execution whose email also fails: only the freshness alarm would show it.

**Reference (not spoken):**
- Register: SYNC-04 (index state after a FAILED or STOPPED job unknown).
- Sources: D-265 (docs/decision-log.md); infra/constructs/import-source-construct.ts; infra/constructs/index-source-construct.ts; infra/constructs/sync-timing.ts (SYNC_TIMING.drainWait 960 s, INDEX_CAPACITY_RETRY 3 x 300 s); ingestion/handlers/finalise-index.ts (finalise, handleFinalise); ingestion/aws/source-lock.ts (acquireImport, takeOver, commit, release); ingestion/core/scope-run.ts (runScope); docs/RUNBOOK.md.
-->

---
layout: default
---

<div class="sec i">A12 · Appendix</div>

# How freshness recovers after a lost run

<div class="tlw"><SyncTimeline view="freshness" /></div>

<p class="cap center mt-s">Illustrative scenario from the configured timings, not a recorded incident.</p>

<style>.tlw { width: 900px; margin: 4px auto 0; }</style>

<!--
This is 1 source on a clock, over about 2 days. Hour 0 is a complete sync. The ticks sit a little after the scheduled starts, because the marker advances when a run's indexing completes.

The top row is the normal case: every run completes and the marker advances each time.

In the bottom row, the 12:00 run ends with an uncertain StartIngestionJob call. It sends an email and keeps the Source lock. The next scheduled import reads Bedrock once. If the job is still running, it skips the source without an email. If no job runs, it takes over the lock and imports again. Nobody has to act.

So the schedule says twice a day, but freshness depends on runs completing. After 22 hours without a complete sync, a freshness alarm fires for that source. When the oldest snapshot is over 48 hours old, or its age is unknown, the API returns a stale flag, and Backstage shows a warning.

**If useful:**
- An architecture test checks that the schedule tolerates 1 missed run before the alarm fires.
- A skipped run sends no email. I propose an alarm on a skipped run and freshness measured per source in operation (SYNC-01).

**Reference (not spoken):**
- Sources: components/SyncTimeline.vue (view freshness); infra/constructs/sync-timing.ts:57-63 (22 h); contracts/query-settings.ts:167 (indexWarnAfterHours 48); src/implementations/dynamo/dynamo-freshness-check.ts; tests/architecture/sync-cadence; D-265.
-->

---
layout: default
---

<div class="sec a">A13 · Appendix</div>

# How the question path fails

<table class="t tight fsc">
<thead><tr><th style="width:32%">When</th><th style="width:42%">The caller gets</th><th>Detected by</th></tr></thead>
<tbody>
<tr><td>Bedrock throttles</td><td>An error (502); no retry</td><td>Throttle alarm</td></tr>
<tr><td>Grounding check unavailable</td><td>An error (502); no unchecked answer</td><td>Error alarm</td></tr>
<tr><td>Non-answer check unavailable</td><td><span class="no">The answer, unchecked for non-answers</span></td><td>Audit record</td></tr>
<tr><td>Audit write fails</td><td>An error (502); no answer</td><td>Audit-delivery alarm</td></tr>
<tr><td>Limit store unavailable</td><td>An error (502)</td><td>Error alarm</td></tr>
<tr><td>Session store unavailable</td><td>An answer, in a new conversation</td><td>No alarm</td></tr>
<tr><td>Request runs out of time</td><td>Timeout (504); the turn is not saved</td><td>Latency alarm</td></tr>
<tr><td>Spend stop set</td><td>429 on every question until reset</td><td>Cost alarm</td></tr>
</tbody>
</table>

<style>.fsc td { font-size: 18px; padding: 3px 10px; }</style>

<!--
The rule is to fail closed. If Bedrock throttles, the grounding check is unavailable, the audit write fails or the limit store is down, the caller gets an error, never an answer that skipped a check or a count. A request that runs out of time gets a 504 and its turn isn't saved, so the next follow-up doesn't build on an answer nobody saw.

There's 1 deliberate exception. If the non-answer check is unavailable, the answer still returns and the audit record notes the outage. An answer that already passed the citation and grounding checks isn't withheld because the 3rd check is down. That's a trade-off between availability and strictness, and I made it knowingly.

These responses are in the code and its tests. None has been exercised by a deliberate failure in a deployed environment.

**If useful:**
- Bedrock calls aren't retried. The throttle alarm counts all Bedrock runtime throttles in the account and Region, with an uncalibrated threshold; whether it counts our Converse throttles is unverified (OPS-03). 1 bounded retry inside the deadline is a proposed option, after a load test.
- Deadline: 25 s Lambda timeout, with 4 s kept for the audit write.

**Reference (not spoken):**
- Sources: src/implementations/aws-client-config.ts:7-14; src/implementations/bedrock/guardrails-grounding.ts:114-140; src/modules/answering/answer-policy.ts:78-88; src/modules/serving/handler.ts; src/implementations/dynamo/dynamo-cost-guard.ts; src/modules/conversation.ts:39-50; D-246 (25 s timeout, 4 s for the audit write).
-->

---
layout: default
---

<div class="sec">A14 · Appendix</div>

# Where each kind of state is stored

<table class="t tight storage">
<thead><tr><th style="width:24%">Resource</th><th style="width:38%">Holds</th><th>Lifecycle</th></tr></thead>
<tbody>
<tr><td>S3 corpus bucket</td><td>Documents, metadata files, import state</td><td>Versioned; old versions expire after 30 days</td></tr>
<tr><td>S3 Vectors index</td><td>Vectors with chunk text and metadata</td><td>Persistent, eu-west-1</td></tr>
<tr><td>SystemStateTable</td><td>Source locks, last complete sync, Content pause, Spend stop, daily question counts</td><td>Locks expire; counts expire after 2 days; the rest stay</td></tr>
<tr><td>ConversationTable</td><td>Last 6 turns of a conversation</td><td>Expires 24 h after the last turn</td></tr>
<tr><td>FeedbackTable</td><td>Thumbs up and down, with comments; its stream feeds the email Pipe</td><td>TTL 30 days</td></tr>
<tr><td>Secrets Manager</td><td>Source tokens</td><td>Written by an operator</td></tr>
</tbody></table>

<style>.storage td { font-size: 18px; padding: 3px 8px; }</style>

<!--
The logical responsibilities don't each have 1 physical table. The corpus bucket holds documents and import state; the Knowledge Base reads it and writes the S3 Vectors index; the Query Lambda reads the index. DynamoDB holds several separate records: locks and freshness, cost control, conversations and feedback.

What happens when each is unavailable matters in an incident. An audit-log failure blocks the reply. Losing the index stops retrieval. If SystemStateTable is down, the cost guard fails closed: every question gets a 502, and the import cannot take its source lock, so that sync fails. If ConversationTable is down, the answer still returns, but a follow-up starts a new session. If FeedbackTable is down, the feedback call gets a 502, and answers are not affected. If the email Pipe fails, the report stays in FeedbackTable and a failure queue keeps the message, but an operator must act.

**If useful:**
- The CloudWatch audit log keeps request evidence for 1 month. The feedback failure queue keeps messages for 14 days.
- The services use AWS-managed encryption and run in eu-west-1.
- The company still has to agree retention for the index, corpus versions and operational records.

**Reference (not spoken):**
- SystemStateTable keeps the CDK id FreshnessTable. The 3 tables follow ADR-0024 (D-268); ExactIndexTable and CostTable no longer exist.
- Sources: docs/system/failure-modes.md Q5.3, Q7.17, D2.3, O8; infra/ingestion-stack.ts; infra/retrieval-stack.ts; infra/constructs/feedback-notify-construct.ts:78; docs/system/data-flow-inventory.md; src/compose.ts.
-->

---
layout: default
---

<div class="sec">A15 · Appendix</div>

# What the audit record keeps, and for how long

<div class="cols c-wide-l aud">
  <div>
    <div class="k">Each audit record holds</div>
    <p class="body">question text · outcome · steps · retrieved and cited pages · trace id · latency</p>
    <p class="mt-m note">If the audit write fails, no answer is returned. Rejected requests are logged on a best-effort basis.</p>
  </div>
  <div>
    <div class="k">Configured retention</div>
    <table class="t tight">
    <tbody>
    <tr><td>Audit log</td><td>1 month</td></tr>
    <tr><td>Feedback</td><td>30 days (TTL)</td></tr>
    <tr><td>Conversation turns</td><td>24 h after the last turn</td></tr>
    <tr><td>Invocation log, opt-in</td><td>30 days</td></tr>
    </tbody>
    </table>
  </div>
</div>

<style>
.aud { gap: 30px; } .aud .note { margin-top: 18px; }
.aud td { font-size: 19px; }
</style>

<!--
Every answered question writes an audit record before the answer leaves, and if that write fails, no answer is returned. The record shows what was asked, what was found and what was cited, as links only. It doesn't hold the answer text or any passage text: a snippet would copy document text into a 2nd store with its own retention. So the audit record alone can't reconstruct the answer. The conversation table keeps the last 6 turns, with answer text, for 24 hours after the last turn.

Question text can hold personal data. Configured retention isn't a privacy or compliance judgement on its own, and our data-flow inventory is still a draft that needs review before company use.

Storage is in eu-west-1. The Bedrock invocation log is off unless the context switch turns it on; for the demo I turn it on in dev only, KMS-encrypted, for 30 days.

**If useful:**
- DynamoDB TTL deletion isn't instant; items are removed some time after they expire.
- Why not log the answer? It adds sensitive-data retention, and the investigation requirement isn't agreed (DATA-03).

**Reference (not spoken):**
- Register: DATA-01, DATA-03.
- Sources: src/modules/interfaces/audit-log.ts; src/modules/serving/handler.ts:237-275; infra/retrieval-stack.ts:85-89, 140-142; infra/constructs/invocation-logging-construct.ts; docs/system/data-flow-inventory.md:90-122.
-->

---
layout: default
---

<div class="sec">A16 · Appendix</div>

# 31 alarms and what triggers them

<table class="t tight alm">
<thead><tr><th style="width:24%">Area</th><th class="num" style="width:10%">Alarms</th><th>Examples and thresholds</th></tr></thead>
<tbody>
<tr><td>Answering</td><td class="num">7</td><td>5xx ≥ 5 in 5 min · p95 ≥ 20 s · refusals ≥ 3 in 15 min · Bedrock throttles · retrieval errors</td></tr>
<tr><td>Audit</td><td class="num">1</td><td>Audit-record delivery failure</td></tr>
<tr><td>Cost</td><td class="num">4</td><td>Question cap reached · spend stop set · budget watcher errors</td></tr>
<tr><td>Feedback</td><td class="num">1</td><td>Notifier errors</td></tr>
<tr><td>Import and indexing</td><td class="num">18</td><td>Importer errors and duration · unreadable projects or spaces · excluded documents · indexing job failures · run timeouts and aborts · freshness after 22 h</td></tr>
</tbody>
</table>

<p class="note mt-s">All alarms notify the OpsAlerts SNS topic. Its production address is still a placeholder.</p>

<style>.alm td { font-size: 18px; }</style>

<!--
There are 31 alarms. Most sit on import and indexing, because that's where silent failure is most likely. They all notify 1 email topic, and its production address is still a placeholder, so until it's set they'd fire and nobody would hear. The production configuration check refuses the placeholder, so it can't slip into production silently, but someone has to own that inbox and we need to see a test notification arrive.

Operators also have 2 switches: the Content pause returns 503 to every question, for example while a wrong page is corrected; the spend stop returns 429 until someone resets it.

**If useful:**
- These thresholds are triggers for a person to look. They aren't service-level objectives.
- Gaps: a run skipped because the lock is held sends no email (SYNC-01); a metadata file over 1 KB that reaches Bedrock is skipped with no alarm; no alarm watches failed executions, only timed-out and aborted ones.

**Reference (not spoken):**
- Counts by area adapted from the earlier alarm table; the RUNBOOK lists all 31, 1 row per alarm [VERIFY the per-area split after the D-266 renames].
- Sources: docs/RUNBOOK.md:430-452; infra/constructs/observability-construct.ts; deployment/production.json; infra/deployment-config.ts:260-261; D-265 (failed-execution limitation); D-266; D-26 (thresholds are triggers, not service-level objectives).
-->

---
layout: default
---

<div class="sec">A17 · Appendix</div>

# Where the system is deployed

<div class="depd">
  <div class="dz dsrc"><div class="k">Company sources</div><p>GitLab · Confluence</p><p class="note">read-only tokens</p></div>
  <div class="dz acct dev">
    <div class="k i">Dev account · eu-west-1 · deployed</div>
    <p>Ingestion stack · Retrieval stack</p>
    <p class="note">from a laptop · 21 sample pages</p>
  </div>
  <div class="dz acct prod">
    <div class="k">Production account · not deployed</div>
    <p>Ingestion stack · Retrieval stack</p>
    <p class="note">CI after a reviewed diff · placeholders</p>
  </div>
  <div class="dz bs"><div class="k">Backstage host</div><p>backend plugin → API</p><p class="note">not yet installed</p></div>
  <div class="dz inf"><div class="k">Bedrock inference</div><p><span class="mono">eu.</span> profiles</p><p class="note">storage stays in eu-west-1</p></div>
</div>
<p class="gd mt-m">All resources in AWS CDK · 18 architecture test files · EU-only model profiles · production settings validated before deploy</p>

<style>
.depd { display: grid; grid-template-columns: 0.8fr 1.4fr 0.85fr; grid-template-rows: auto auto; gap: 10px 14px; }
.dz { border-radius: 10px; padding: 8px 12px; }
.dz p { font-size: 18px; margin: 2px 0; }
.dsrc { grid-column: 1; grid-row: 1 / span 2; border: 2px solid var(--slate); align-self: center; }
.acct { grid-column: 2; border: 2px dashed var(--slate); }
.dev { grid-row: 1; border-color: var(--green); } .prod { grid-row: 2; }
.bs { grid-column: 3; grid-row: 1; border: 2px solid var(--blue); }
.inf { grid-column: 3; grid-row: 2; border: 2px solid var(--blue); }
.gd { font-size: 18px; }
</style>

<!--
Everything is defined in AWS CDK, in TypeScript, in eu-west-1. On the left are the company sources, read over their APIs with read-only tokens. In the middle are 2 environments, each its own AWS account. On the right are the 2 things outside our accounts: the Backstage host, not installed yet, and Bedrock inference, which uses EU profiles.

Development is deployed from a laptop with sample pages. Production is designed to deploy only from CI after a reviewed diff and a configuration check. The settings still hold placeholders, the pipeline has never run, and production has never been deployed.

The CDK app builds the ingestion stack first and passes its resources to the retrieval stack. The ingestion stack holds the corpus bucket, the Knowledge Base and its S3 Vectors index, the importers, ImportSource, IndexSource and the alert topic. The retrieval stack holds the API and Query Lambda, the guardrails, the DynamoDB tables, the audit log, the alarms, the budgets and the feedback notifier. A 3rd, optional stack hosts the documentation site.

The architecture tests check, among other things, that every stack is in eu-west-1, that the query role has only its intended grants, that every alarm exists and that the sync workflows take the right paths. Those run locally against the synthesised templates. Checks against a deployed system have only run in development.

**If useful:**
- The CI pipeline: tests, lint, synth and docs; then a manual review job that validates production settings and saves the reviewed diff; then a manual deploy job that uses that artifact. The repository's remote is GitHub today, so pushing starts no pipeline.
- cdk-nag and IAM Access Analyzer are not used (SEC-06).

**Reference (not spoken):**
- Register: OPS-02, SEC-06, DX-01.
- deployment/production.json uses 000000000000 for the account and model ARN, plus placeholder source URLs and alert email.
- Sources: infra/app.ts; infra/ingestion-stack.ts; infra/retrieval-stack.ts; .gitlab-ci.yml; docs/ci-pipeline.md; infra/deployment-config.ts; infra/config.ts:80-97; tests/architecture/ (18 files, counted 2026-12-02).
-->

---
layout: default
---

<div class="sec a">A18 · Appendix</div>

# The query API contract

<div class="cols c2 contract">
  <div>
    <div class="k a">POST /query</div>
<div class="codebox mono contract-code">{<br>&nbsp;&nbsp;"text": "Who owns the communications?"<br>}<br><br>x-rag-session-id: [from the last answer]</div>
  </div>
  <div>
    <div class="k i">200 response, illustrative</div>
<div class="codebox mono contract-code">{<br>&nbsp;&nbsp;"answer": "The incident commander…",<br>&nbsp;&nbsp;"citations": [{ "title": "Incident…",<br>&nbsp;&nbsp;&nbsp;&nbsp;"sourceUri": "https://…" }],<br>&nbsp;&nbsp;"refused": false, "related": [],<br>&nbsp;&nbsp;"sessionId": "…", "traceId": "…",<br>&nbsp;&nbsp;"index": { "stale": true,<br>&nbsp;&nbsp;&nbsp;&nbsp;"partial": false }<br>}</div>
  </div>
</div>

<p class="note mt-s">A refusal is a 200 with <span class="mono">refused: true</span>. Errors carry a trace id and an error kind.</p>

<style>.contract { gap: 28px; } .contract .codebox { font-size: 18px; line-height: 1.33; min-height: 180px; border: 2px solid var(--line); border-radius: 8px; padding: 10px 14px; } .contract-code { white-space: normal; }</style>

<!--
The query API is the seam between every consumer and the answer path: Backstage and the coding-agent skill call the same endpoint. A caller sends a question, and for a follow-up, the session id from the previous answer.

The response has the answer, its citations, a refusal flag, the next session id, a trace id and the index status. The trace id links a response to its audit record. The index fields tell a known old index from an unknown age and a partial source.

Related pages are a separate list. They come from the exact lookup and are links, never evidence for the generated answer.

**Reference (not spoken):**
- Values are illustrative and the citation is shortened; the full schema has a snippet and more index fields. Development reports unknown age as stale.
- Request parsing lives at the Lambda edge; there is no separate request contract file.
- Sources: contracts/query-response.contract.json; src/modules/serving/handler.ts; src/implementations/serving/lambda-handler.ts.
-->

---
layout: default
---

<div class="sec">A19 · Appendix</div>

# What a company deployment needs, and from whom

<table class="t dep">
<thead><tr><th style="width:40%">Need</th><th style="width:24%">From</th><th>Unblocks</th></tr></thead>
<tbody>
<tr><td>A company AWS account</td><td>Platform team</td><td>Deployment</td></tr>
<tr><td>GitLab and Confluence service accounts</td><td>Platform team</td><td>Sync from the real sources</td></tr>
<tr><td>Projects and spaces to import</td><td>Project owner</td><td>What gets indexed</td></tr>
<tr><td>Approved reference answers</td><td>Content owners</td><td>Measured answer quality</td></tr>
<tr><td>A Backstage host with the plugin</td><td>Backstage owner</td><td>The intended experience</td></tr>
<tr><td>Access protection and alert address</td><td>Project owner, security review</td><td>Who can reach it; who is alerted</td></tr>
</tbody>
</table>

<style>.dep td { font-size: 19px; padding: 5px 10px; }</style>

<!--
Each need comes from a different owner, which is why I list them by who provides them. The platform team can provide the account and the source service accounts. Content owners write the reference answers, which is the only way to measure answer quality. The Backstage owner provides a host. I decide the access protection and the alert address, with company security reviewing the access decision.

Not every limitation closes with access to something. Injection mitigations and the access boundary need engineering work and decisions.

My recommended order: an access boundary and a check of the configured projects and spaces before the first company page is indexed; real-source sync and a tested withdrawal next; then a proportionate security review, injection safeguards and adversarial tests before engineers read answers from company pages; then Backstage, alerting and an operational owner. These are proposed checks, not an agreed rollout plan.

**If useful:**
- Service accounts should have an ordinary employee's read rights so restricted pages stay out. That's a configuration intention, not a verified control.

**Reference (not spoken):**
- Register: SEC-04, EVAL-01, DX-01, SEC-01, OPS-01, SEC-05, OPS-02, DATA-02.
- Sources: DEPLOYER.md section 5 and "Questions for the owner"; eval/AGENTS.md; docs/owner-checklist.md.
-->

---
layout: default
---

<div class="sec">A20 · Appendix</div>

# Service indicators we could measure

<table class="t tight sli">
<thead><tr><th style="width:18%">Indicator</th><th style="width:42%">Proposed measurement</th><th>Alarm today, not an objective</th></tr></thead>
<tbody>
<tr><td>Freshness</td><td>Time since complete sync, per source</td><td>22 h alarm; 48 h stale flag</td></tr>
<tr><td>Latency</td><td>Daily p50 and p95</td><td>p95 ≥ 20 s</td></tr>
<tr><td>Success</td><td>Share answered or correctly refused</td><td>5 server errors in 5 min</td></tr>
<tr><td>Refusals</td><td>Correct and wrong refusals, reviewed</td><td>3 refusals in 15 min</td></tr>
<tr><td>Quality</td><td>Retrieval and answer scores</td><td><span class="no">none</span></td></tr>
<tr><td>Cost</td><td>Per day and per successful answer</td><td>Budget and anomaly alerts</td></tr>
</tbody>
</table>

<style>.sli td { font-size: 19px; padding: 5px 8px; } .sli th { font-size: 14px; }</style>

<!--
An indicator is what we measure; an objective is the level we commit to. No service-level objectives are set yet. These measurements could inform targets later.

The right column is today's alarms. They trigger an investigation; they don't define acceptable service. An alarm at a p95 of 20 seconds doesn't mean 20 seconds is acceptable. The success alarm is a count, not a rate. And a refusal rate can't tell a correct refusal from a wrong one, so refusals need a reviewed sample.

**If useful:**
- False refusals have no indicator today. The refusals alarm counts refusals, 3 in 15 minutes by default, and cannot tell a wrong refusal from a correct one.

**Reference (not spoken):**
- Register: OPS-05, SYNC-01.
- Sources: D-26; docs/RUNBOOK.md:430-452; infra/constructs/sync-timing.ts:57-63; contracts/query-settings.ts:167; Google SRE Workbook, "Implementing SLOs".
-->
