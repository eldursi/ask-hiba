<script setup lang="ts">
// Walkthrough: from the question to the prompt, 1 picture per click; each click replaces the last.
// Sources: the question is eval/evaluation_set.json case f2; the chunk excerpts are from
// sample-corpus/runbooks/deployment-and-rollback.md and sample-corpus/architecture/system-overview.md;
// 12 results: DEFAULT_NUMBER_OF_RESULTS (src/implementations/s3vectors/hybrid-retrieval.ts) and
// deployment/production.json; the prompt and the message: SYSTEM_PROMPT, passagesPrompt() and userContent()
// in src/implementations/bedrock/converse-generation.ts; temperature 0.2 and 800 tokens:
// contracts/query-settings.ts.
// Scenes: 0 the question · 1 the search · 2 the returned chunks · 3 the system prompt · 4 the user message ·
// 5 the model call, an answer out · 6 the model choice · 7 the whole Converse request (both prompts together).
// The deck splits them over 5 slides with `part`: search (scenes 0-2, clicks 2), system (3), user (4),
// call (7), model (5-6, clicks 1). The slide passes its own click count.
// Scene 7 is the ConverseCommand in converse-generation.ts (answer call), simplified: inferenceConfig() and the
// guardrail condition are shown with their values (contracts/query-settings.ts).
import { computed } from 'vue';
import AnimStage from './AnimStage.vue';
import ANode from './ANode.vue';
import AEdge from './AEdge.vue';
import AToken from './AToken.vue';

type Part = 'search' | 'system' | 'user' | 'call' | 'model';
const props = withDefaults(defineProps<{ step?: number; part?: Part }>(), { step: 0, part: 'search' });
const FIRST: Record<Part, number> = { search: 0, system: 3, user: 4, call: 7, model: 5 };
const s = computed(() => FIRST[props.part] + props.step);
// 1 scene at a time: the scene for this click is full strength, every other one is gone.
const on = (k: number) => (s.value === k ? 1 : 0);

const QUESTION = 'What is the rollback time expectation for a deployment?';
const chunks = [
  {
    n: 1,
    title: 'Deployment and Rollback Runbook',
    text: 'Rollbacks are expected to complete within 10 minutes. If a rollback itself fails, page the on-call…',
  },
  {
    n: 2,
    title: 'Deployment and Rollback Runbook',
    text: 'To roll back, re-run the deployer pointing at the previous released image tag…',
  },
  {
    n: 3,
    title: 'System Architecture Overview',
    text: 'Deploys flow through platform/deployer; rollbacks re-deploy the last-good tag.',
  },
];

const captions = [
  'Anyone in the company asks a question',
  'The question becomes 1,024 numbers; S3 Vectors finds the closest chunks',
  'Up to 12 chunks come back, numbered [1] to [12]',
  'The system prompt: fixed rules, and no placeholders',
  'The user prompt: the chunks and the question, sent with the system prompt',
  'The model writes an answer that cites the chunks it used',
  '',
  '1 Converse call sends the system prompt and the user prompt together',
];
</script>

<template>
  <div class="pb-wrap">
    <AnimStage :step="s" :w="900" :h="360" :caption="captions">
      <!-- 0 the question -->
      <g class="anim-fade" :opacity="on(0)">
        <text x="450" y="118" text-anchor="middle" font-weight="650" style="font-size: 18px; fill: var(--muted)">From Backstage or the agent skill</text>
        <ANode :x="450" :y="180" :w="720" :h="86" label="" kind="q" :hi="0" />
        <text x="450" y="189" text-anchor="middle" font-weight="700" style="font-size: 25px">{{ QUESTION }}</text>
      </g>

      <!-- 1 the search -->
      <g class="anim-fade" :opacity="on(1)">
        <ANode :x="450" :y="56" :w="660" :h="60" :label="QUESTION" kind="q" :at="1" :size="20" />
        <AEdge d="M240,88 L240,158" kind="q" :at="1" :flow="1" />
        <ANode :x="240" :y="210" :w="190" :h="96" label="" kind="q" :at="1" :hi="1">
          <text x="240" y="196" text-anchor="middle" font-weight="700" style="font-size: 17px">Titan Text</text>
          <text x="240" y="218" text-anchor="middle" font-weight="700" style="font-size: 17px">Embeddings V2</text>
          <text x="240" y="242" text-anchor="middle" style="font-size: 15px; fill: var(--muted)">1,024 numbers</text>
        </ANode>
        <AEdge d="M337,210 L417,210" kind="q" :at="1" :flow="1" />
        <ANode :x="520" :y="210" :w="196" :h="96" label="Amazon S3 Vectors" sub="meaning + keywords" kind="p" :at="1" :hi="1" :size="17" />
        <AEdge d="M620,210 L700,210" kind="p" :at="1" :flow="1" />
        <ANode :x="780" :y="210" :w="150" :h="70" label="12 nearest" sub="chunks" kind="p" :at="1" :size="18" />
        <AToken d="M240,88 L240,150" :at="1" :until="2" label="question" kind="q" :ms="900" :size="15" vanish />
        <AToken d="M240,285 L520,285" :at="1" :until="2" label="1,024 numbers" kind="q" :ms="1000" :delay="1000" :size="15" vanish />
        <AToken d="M520,285 L780,285 L780,256" :at="1" :until="2" label="chunks" kind="p" :ms="1000" :delay="2100" :size="15" vanish :hold="300" />
        <text x="450" y="336" text-anchor="middle" style="font-size: 16px; fill: var(--muted)">Searching the vector store covered how keyword and meaning matches combine</text>
      </g>

      <!-- 2 the chunks, numbered -->
      <g class="anim-fade" :opacity="on(2)">
        <text x="40" y="52" font-weight="750" style="font-size: 20px; fill: var(--green)">Returned chunks</text>
        <g v-for="(c, i) in chunks" :key="c.n" class="anim-node" :class="{ 'is-hidden': s !== 2 }"
          :style="{ transitionDelay: s === 2 ? `${i * 90}ms` : '0ms' }">
          <rect x="40" :y="66 + i * 72" width="820" height="62" rx="10" fill="var(--card)" stroke="var(--green)" stroke-width="2" />
          <rect x="54" :y="77 + i * 72" width="46" height="40" rx="8" fill="var(--tint-green)" stroke="var(--green)" stroke-width="2" />
          <text x="77" :y="104 + i * 72" text-anchor="middle" font-weight="800" style="font-size: 19px; fill: var(--green)">[{{ c.n }}]</text>
          <text x="116" :y="91 + i * 72" font-weight="700" style="font-size: 16px">{{ c.title }}</text>
          <text x="116" :y="116 + i * 72" style="font-size: 15px; fill: var(--muted)">{{ c.text }}</text>
        </g>
        <g class="anim-node" :class="{ 'is-hidden': s !== 2 }" :style="{ transitionDelay: s === 2 ? '270ms' : '0ms' }">
          <rect x="40" y="284" width="820" height="48" rx="10" fill="var(--card)" stroke="var(--green)" stroke-width="2" stroke-dasharray="7 5" />
          <text x="450" y="315" text-anchor="middle" font-weight="700" style="font-size: 18px; fill: var(--green)">[4] … [12]</text>
        </g>
      </g>

      <!-- 5 into the model, an answer out -->
      <g class="anim-fade" :opacity="on(5)">
        <ANode :x="120" :y="110" :w="200" :h="70" label="System prompt" sub="the fixed rules" kind="x" :at="5" :size="17" />
        <ANode :x="120" :y="230" :w="200" :h="86" label="User prompt" sub="chunks + question" kind="q" :at="5" :size="17" />
        <AEdge d="M222,110 L300,160" kind="x" :at="5" :flow="5" />
        <AEdge d="M222,230 L300,190" kind="q" :at="5" :flow="5" />
        <ANode :x="410" :y="175" :w="210" :h="96" label="" kind="q" :at="5" :hi="5">
          <text x="410" y="162" text-anchor="middle" font-weight="700" style="font-size: 18px">The model</text>
          <text x="410" y="186" text-anchor="middle" style="font-size: 15px; fill: var(--muted)">Amazon Bedrock</text>
          <text x="410" y="206" text-anchor="middle" style="font-size: 15px; fill: var(--muted)">Converse API</text>
        </ANode>
        <g class="anim-label" :opacity="on(5)">
          <text x="320" y="266" font-weight="700" style="font-size: 17px">temperature 0.2</text>
          <text x="320" y="292" font-weight="700" style="font-size: 17px">up to 800 output tokens</text>
        </g>
        <AEdge d="M517,175 L585,175" kind="q" :at="5" :flow="5" />
        <g class="anim-node" :class="{ 'is-hidden': s !== 5 }" :style="{ transitionDelay: s === 5 ? '450ms' : '0ms' }">
          <rect x="590" y="100" width="290" height="150" rx="10" fill="var(--tint-blue)" stroke="var(--blue)" stroke-width="2.5" />
          <text x="735" y="128" text-anchor="middle" font-weight="750" style="font-size: 17px">Answer with citations</text>
          <text x="606" y="160" style="font-size: 16px">Rollbacks are expected to</text>
          <text x="606" y="184" style="font-size: 16px">complete within 10 minutes.
            <tspan font-weight="800" style="fill: var(--blue)">[1]</tspan></text>
          <text x="606" y="208" style="font-size: 16px">They re-deploy the last-good</text>
          <text x="606" y="232" style="font-size: 16px">image tag. <tspan font-weight="800" style="fill: var(--blue)">[2][3]</tspan></text>
        </g>
      </g>

      <!-- 6 the model choice -->
      <g class="anim-fade" :opacity="on(6)">
        <ANode :x="450" :y="140" :w="320" :h="80" label="Claude Haiku 4.5" kind="q" :at="6" :hi="6" :size="26" />
        <text x="450" y="250" text-anchor="middle" font-weight="700" style="font-size: 26px">Cheaper per question than the larger Claude models</text>
      </g>
    </AnimStage>

    <!-- 3 and 4: editor-style pictures of the real text. HTML, so the code keeps its line breaks. -->
    <div class="pb-scene" :class="{ on: s === 3 }">
      <div class="pb-editor">
        <div class="pb-bar"><span class="dot r" /><span class="dot a" /><span class="dot g" />
          <span class="pb-file">src/implementations/bedrock/converse-generation.ts</span></div>
<div class="pb-code pb-wrapcode">
          <div class="row"><span class="ln">63</span><span><span class="kw">const</span> SYSTEM_PROMPT =</span></div>
          <div class="row"><span class="ln">64</span><span class="ind st">'You answer questions about internal engineering documentation. Use only the <mark>numbered passages</mark> '<span class="op"> +</span></span></div>
          <div class="row"><span class="ln">65</span><span class="ind st">'you are given. After each statement, cite the passage it comes from with its number in square '<span class="op"> +</span></span></div>
          <div class="row"><span class="ln">66</span><span class="ind st">'brackets, one number per bracket, for example [1] or [2][3]. Do not cite a number that is not '<span class="op"> +</span></span></div>
          <div class="row"><span class="ln">67</span><span class="ind st">'in the list. If the passages do not answer the question, say so and cite nothing.'<span class="op">;</span></span></div>
        </div>
      </div>
      <p class="pb-note">The code says <b>passages</b> for the numbered chunks.</p>
    </div>

    <div class="pb-scene" :class="{ on: s === 4 }">
      <div class="pb-editor">
        <div class="pb-bar"><span class="dot r" /><span class="dot a" /><span class="dot g" />
          <span class="pb-file">the user prompt: passagesPrompt() and userContent(), same file</span></div>
        <div class="pb-msg">
<pre class="pb-code pb-block"><span class="pb-tag">content block 1: text</span>
Passages:

[1] <span class="ins">‹chunk 1 title›</span>
<span class="ins">‹chunk 1 text›</span>

<span class="ins">‹[2] to [12], the same way›</span>

Question: </pre>
<pre class="pb-code pb-block pb-guard"><span class="pb-tag">content block 2: guardContent</span>
<span class="ins">‹the question›</span>

<span class="pb-small">The guardrail screens
only this block.</span></pre>
        </div>
      </div>
      <p class="pb-note"><span class="ins">‹ ›</span> inserted by the code. Every other character is sent as shown.</p>
    </div>

    <div class="pb-scene" :class="{ on: s === 7 }">
      <div class="pb-editor">
        <div class="pb-bar"><span class="dot r" /><span class="dot a" /><span class="dot g" />
          <span class="pb-file">src/implementations/bedrock/converse-generation.ts, simplified</span></div>
        <div class="pb-call">
<pre class="pb-code pb-block"><span class="kw">new</span> ConverseCommand({
  modelId: <span class="ins">‹model from configuration›</span>,
  <span class="pb-hl sys">system: [{ text: SYSTEM_PROMPT }],</span>
  messages: [
    <span class="pb-small">...earlier turns, if any,</span>
    <span class="pb-hl usr">{ role: 'user', content: userContent(…) },</span>
  ],
  inferenceConfig: { temperature: 0.2, maxTokens: 800 },
  guardrailConfig: { <span class="ins">‹our guardrail›</span> },
})</pre>
          <div class="pb-side">
            <div class="pb-chip sys">The system prompt<br><span>the fixed rules</span></div>
            <div class="pb-chip usr">The user prompt<br><span>the chunks and the question</span></div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.pb-wrap { position: relative; }
.pb-scene { position: absolute; left: 0; right: 0; top: 14px; opacity: 0; pointer-events: none;
  transform: scale(0.97); transition: opacity 350ms cubic-bezier(0.23, 1, 0.32, 1), transform 350ms cubic-bezier(0.23, 1, 0.32, 1); }
.pb-scene.on { opacity: 1; transform: none; }
.pb-editor { border: 2px solid var(--line); border-radius: 10px; background: var(--card); overflow: hidden; }
.pb-bar { display: flex; align-items: center; gap: 7px; padding: 7px 12px; border-bottom: 2px solid var(--line); background: var(--tint-blue); }
.dot { width: 12px; height: 12px; border-radius: 50%; display: inline-block; }
.dot.r { background: #e5534b; } .dot.a { background: #e0a030; } .dot.g { background: #3fb950; }
.pb-file { margin-left: 10px; font-family: Menlo, "SF Mono", Consolas, monospace; font-size: 15px; font-weight: 650; color: var(--text); }
.pb-code { margin: 0; padding: 12px 14px; font-family: Menlo, "SF Mono", Consolas, monospace; font-size: 14.5px; line-height: 1.75;
  color: var(--text); background: var(--card); white-space: pre; }
.ln { display: inline-block; flex: 0 0 2.4em; width: 2.4em; color: var(--muted); user-select: none; }
.pb-wrapcode { white-space: normal; font-size: 16px; line-height: 1.55; padding: 10px 14px 12px; }
.pb-wrapcode .row { display: flex; align-items: baseline; margin-bottom: 4px; }
.pb-wrapcode .ind { padding-left: 1.2em; white-space: pre-wrap; }
.op { color: var(--text); }
.kw { color: var(--blue); font-weight: 700; }
.st { color: var(--green); }
mark { background: var(--tint-amber); color: var(--amber); font-weight: 700; border-radius: 3px; padding: 0 2px; outline: 2px solid var(--amber); }
.pb-msg { display: flex; }
.pb-block { flex: 1; font-size: 16px; line-height: 1.45; }
.pb-guard { flex: 0 0 300px; border-left: 2px dashed var(--line); }
.pb-tag { display: inline-block; font-family: inherit; font-size: 14px; font-weight: 700; color: var(--blue); margin-bottom: 4px; }
.pb-small { font-size: 14px; color: var(--muted); }
.ins { color: var(--amber); background: var(--tint-amber); border: 1.5px dashed var(--amber); border-radius: 4px; padding: 0 4px; font-weight: 700; }
.pb-call { display: flex; align-items: center; }
.pb-call .pb-block { font-size: 17px; line-height: 1.6; }
.pb-hl { border-radius: 4px; padding: 1px 4px; font-weight: 700; }
.pb-hl.sys { background: transparent; outline: 2px solid var(--slate); }
.pb-hl.usr { background: var(--tint-blue); outline: 2px solid var(--blue); }
.pb-side { flex: 0 0 250px; display: flex; flex-direction: column; gap: 18px; padding: 14px; }
.pb-chip { border-radius: 10px; padding: 10px 12px; font-size: 17px; font-weight: 750; text-align: center; background: var(--card); }
.pb-chip span { font-size: 15px; font-weight: 600; color: var(--muted); }
.pb-chip.sys { border: 2.5px solid var(--slate); }
.pb-chip.usr { border: 2.5px solid var(--blue); }
.pb-note { margin: 12px 0 0; font-size: 18px; text-align: center; color: var(--text); }
</style>
