<script setup lang="ts">
// Walkthrough: when a question is refused, in the order the code runs.
// Row 1, 1 Converse call with the input-output guardrail attached (converse-generation.ts
//   `answer`, guardrailConfig; infra/constructs/query-guardrails.ts InputOutputGuardrail):
//   the question is guard content, screened for prompt attacks and harmful content (BLOCK); the model
//   (Haiku 4.5, configured) writes the answer; 6 PII types are masked in the answer (ANONYMIZE).
// Row 2, the Query Lambda after the call:
//   citation check: parseCitationMarkers in converse-generation.ts (each [n] must name a numbered
//     chunk) and AnswerPolicy.finalise (answer-policy.ts: no citation that resolves means refuse);
//   grounding: AnswerPolicy.finalise calls GuardrailsGrounding (ApplyGuardrail on the grounding
//     guardrail, threshold 0.6 in production.json, code default 0.7, contracts/query-settings.ts groundingThreshold) with the cited chunks;
//   non-answer check: bedrock-non-answer-check.ts, 1 more model call; a non-answer shows the model's own reply, counted as refused.
// Refusal texts: GUARDRAIL_BLOCK_TEXT and REFUSAL_TEXT (src/modules/answering/answer-policy.ts).
// Steps: 0 overview, the 3 Guardrails points lit · 1 question screen · 2 the model's answer ·
// 3 PII masking · 4 citation check · 5 grounding · 6 non-answer · 7 answer · 8 every refusal.
// It plays on its own when the slide is shown (useAutoStep), 1 step every 6 s; print and export show step 8.
import { useAutoStep } from './useAutoStep';
import AnimStage from './AnimStage.vue';
import ANode from './ANode.vue';
import AEdge from './AEdge.vue';
import { isHi, type Hi } from './step';

const s = useAutoStep(8, 6000);

const Y1 = 104; // Converse row
const Y2 = 276; // Query Lambda row
const G = { w: 190, h: 92 }; // a Guardrails node
const BLOCKED = "I can't help with this request.";
const REFUSAL = "I couldn't find an answer to this in the docs.";
const OWN_REPLY = "The model's own reply";

// The 3 places Amazon Bedrock Guardrails acts. Lit on arrival and on its own step.
const guards = [
  { x: 276, y: Y1, label: 'Screens the question', sub: 'attacks, harmful content', hi: [0, 1] },
  { x: 734, y: Y1, label: 'Masks sensitive data', sub: 'in the answer', hi: [0, 3] },
  { x: 604, y: Y2, label: 'Grounding check', sub: 'score 0.6 or more', hi: [0, 5] },
];
const lit = (hi: Hi) => isHi(s.value, hi);

const captions = [
  'Amazon Bedrock Guardrails acts at 3 points; our code adds 2 checks',
  'Guardrails screens the question first: a blocked one gets no answer',
  "The model's answer, before the checks: each fact cites a chunk, as [1]",
  'Guardrails masks 6 kinds of sensitive data in the answer',
  'Our code checks that each [n] points to a chunk we retrieved',
  'Grounding: scored 0 to 1 against the cited chunks; below 0.6 it blocks',
  'Non-answer check: 1 more model call asks if it really answers',
  'All checks pass: the answer goes out with citations',
  "Every failed check refuses; only a non-answer shows the model's own reply",
];
</script>

<template>
  <AnimStage :step="s" :w="900" :h="420" :caption="captions">
    <!-- the Converse call: 1 request to Bedrock with the input-output guardrail attached -->
    <rect x="170" y="28" width="672" height="130" rx="12" fill="none" stroke="var(--blue)" stroke-width="2" stroke-dasharray="7 5" />
    <text x="184" y="48" font-weight="700" style="font-size: 14px; fill: var(--muted)">1 Converse call to Amazon Bedrock</text>

    <!-- row 1 -->
    <ANode :x="62" :y="Y1" :w="104" :h="60" label="Question" kind="q" :hi="1" />
    <ANode :x="499" :y="Y1" :w="200" :h="76" label="The model's answer" sub="before the checks" kind="q" :hi="2" />

    <!-- row 2: right to left, back to the asker -->
    <ANode :x="800" :y="Y2" :w="156" :h="80" label="Citation check" sub="our code" kind="x" :hi="[4, 8]" />
    <ANode :x="400" :y="Y2" :w="160" :h="80" label="Non-answer" sub="our code" kind="x" :hi="[6, 8]" />
    <ANode :x="120" :y="Y2" :w="156" :h="80" label="Answer" sub="with citations" kind="q" :at="7" :hi="7" />

    <!-- Amazon Bedrock Guardrails: official icon, highlighted -->
    <g v-for="(g, i) in guards" :key="'g' + i">
      <rect :x="g.x - G.w / 2" :y="g.y - G.h / 2" :width="G.w" :height="G.h" rx="10" class="anim-fade"
        :fill="lit(g.hi) || (s === 8 && i === 2) ? 'var(--tint-blue)' : 'var(--card)'" stroke="var(--blue)"
        :stroke-width="lit(g.hi) || (s === 8 && i === 2) ? 4 : 2" />
      <rect :x="g.x - 19" :y="g.y - G.h / 2 + 5" width="38" height="38" rx="5" fill="#ffffff" />
      <image href="/aws-icons/AmazonBedrockGuardrails.svg" :x="g.x - 17" :y="g.y - G.h / 2 + 7" width="34" height="34" />
      <text :x="g.x" :y="g.y + 14" text-anchor="middle" font-weight="700" style="font-size: 15.5px">{{ g.label }}</text>
      <text :x="g.x" :y="g.y + 33" text-anchor="middle" style="font-size: 13px; fill: var(--muted)">{{ g.sub }}</text>
    </g>
    <!-- legend -->
    <rect x="22" y="360" width="32" height="32" rx="5" fill="#ffffff" />
    <image href="/aws-icons/AmazonBedrockGuardrails.svg" x="24" y="362" width="28" height="28" />
    <text x="60" y="381" font-weight="700" style="font-size: 15px; fill: var(--blue)">= Amazon Bedrock Guardrails</text>

    <!-- data flow, in execution order -->
    <AEdge d="M114,104 L178,104" kind="q" :flow="1" />
    <AEdge d="M371,104 L396,104" kind="q" :flow="2" />
    <AEdge d="M599,104 L636,104" kind="q" :flow="3" />
    <AEdge d="M734,150 L734,192 L800,192 L800,233" kind="q" :flow="4" />
    <AEdge d="M722,276 L702,276" kind="q" :flow="5" />
    <AEdge d="M509,276 L482,276" kind="q" :flow="6" />
    <AEdge d="M320,276 L201,276" kind="q" :at="7" :flow="7" :hi="7" />

    <!-- refusal of a blocked question -->
    <AEdge d="M276,150 L276,176" kind="r" :at="1" :hi="[1, 8]" />
    <g class="anim-node" :class="{ 'is-hidden': s < 1 }" :opacity="s >= 1 ? 1 : 0">
      <rect x="126" y="180" width="300" height="38" rx="9" :fill="lit([1, 8]) ? 'var(--tint-amber)' : 'var(--card)'" stroke="var(--amber)"
        :stroke-width="lit([1, 8]) ? 3 : 2" class="anim-fade" />
      <text x="276" y="205" text-anchor="middle" font-weight="650" style="font-size: 15px">"{{ BLOCKED }}"</text>
    </g>

    <!-- refusal of an answer that fails a check -->
    <AEdge d="M800,316 L800,356" kind="r" :at="4" :hi="[4, 8]" label="bad or no [n]" :lx="794" :ly="340" anchor="end" :size="14" />
    <AEdge d="M604,322 L604,356" kind="r" :at="5" :hi="[5, 8]" label="below 0.6" :lx="598" :ly="342" anchor="end" :size="14" />
    <AEdge d="M400,316 L400,356" kind="r" :at="6" :hi="[6, 8]" label="not an answer" :lx="394" :ly="340" anchor="end" :size="14" />
    <g class="anim-node" :class="{ 'is-hidden': s < 4 }" :opacity="s >= 4 ? 1 : 0">
      <rect x="486" y="360" width="392" height="40" rx="9" :fill="lit([4, 5, 8]) ? 'var(--tint-amber)' : 'var(--card)'" stroke="var(--amber)"
        :stroke-width="lit([4, 5, 8]) ? 3 : 2" class="anim-fade" />
      <text x="682" y="386" text-anchor="middle" font-weight="650" style="font-size: 15px">"{{ REFUSAL }}"</text>
    </g>
    <g class="anim-node" :class="{ 'is-hidden': s < 6 }" :opacity="s >= 6 ? 1 : 0">
      <rect x="292" y="360" width="184" height="40" rx="9" :fill="lit([6, 8]) ? 'var(--tint-amber)' : 'var(--card)'" stroke="var(--amber)"
        :stroke-width="lit([6, 8]) ? 3 : 2" class="anim-fade" />
      <text x="384" y="386" text-anchor="middle" font-weight="650" style="font-size: 15px">{{ OWN_REPLY }}</text>
    </g>
  </AnimStage>
</template>
