<script setup lang="ts">
// What's next (3 of 3): proving each change helps, as 1 loop.
// Steps: 0 a change (a prompt, a model or a search setting) · 1 the test set from our own pages, questions with
// known answers (eval/draft-evaluation-set.ts, D-226) · 2 Amazon Bedrock AgentCore Evaluations scores each answer
// (built-in judges, today run by hand: pnpm run eval:score --judge agentcore, D-154, D-155) · 3 compare the scores before
// and after · 4 keep the change or drop it, then the next change. Today the scores block nothing (D-213).
// No official AgentCore icon is in the repo: AgentCore Evaluations uses the Amazon Bedrock icon, with its full name.
import { useAutoStep } from './useAutoStep';
import AnimStage from './AnimStage.vue';
import AEdge from './AEdge.vue';
import AToken from './AToken.vue';
import NGlyph, { type Glyph } from './NGlyph.vue';

// It plays on its own when the slide is shown, 1 step every 7 s (about 28 s in all); print and export show the last step.
const s = useAutoStep(4, 7000);
const LAST = 4;

const T = 92,
  B = 290; // card row centres
const L1 = 20,
  L2 = 340,
  R1 = 628,
  R2 = 948; // card columns
const H2 = 50;
const MX = 484,
  MY = 190; // the change, in the middle

type C = {
  id: string;
  at: number;
  x1: number;
  x2: number;
  y: number;
  glyph?: Glyph;
  icon?: string;
  name: string[];
  sub: string;
};
const cards: C[] = [
  {
    id: 'set',
    at: 1,
    x1: L1,
    x2: L2,
    y: T,
    glyph: 'checklist',
    name: ['Test set from our pages'],
    sub: 'questions with known answers',
  },
  {
    id: 'eval',
    at: 2,
    x1: R1,
    x2: R2,
    y: T,
    icon: 'AmazonBedrock',
    name: ['Amazon Bedrock AgentCore', 'Evaluations'],
    sub: 'scores each answer',
  },
  {
    id: 'compare',
    at: 3,
    x1: R1,
    x2: R2,
    y: B,
    glyph: 'bars',
    name: ['Compare scores'],
    sub: 'before and after the change',
  },
  {
    id: 'decide',
    at: 4,
    x1: L1,
    x2: L2,
    y: B,
    glyph: 'decide',
    name: ['Keep it or drop it'],
    sub: 'keep it if answers improve',
  },
];
const shown = (c: C) => s.value >= c.at;
const lit = (c: C) => s.value === c.at;
// Text block: name lines, then the sub-line, centred on the card's middle.
const lineY = (c: C, i: number) => c.y - (c.name.length * 20) / 2 + 4 + i * 20;

// The loop, in order. Dashed = control (a change starts a run, a decision starts the next change).
const hops = [
  { at: 1, d: `M${MX - 106},${MY - 14} C300,${MY - 14} 250,170 250,${T + H2 + 4}`, dashed: true, tok: 'change' },
  { at: 2, d: `M${L2 + 2},${T} L${R1 - 4},${T}`, dashed: false, tok: 'questions' },
  { at: 3, d: `M788,${T + H2 + 2} L788,${B - H2 - 4}`, dashed: false, tok: 'scores' },
  { at: 4, d: `M${R1 - 2},${B} L${L2 + 4},${B}`, dashed: false, tok: 'before / after' },
  { at: 4, d: `M250,${B - H2 - 2} C250,212 300,${MY + 16} ${MX - 110},${MY + 16}`, dashed: true, tok: 'next change' },
];

const captions = [
  'Each change: a prompt, a model or a search setting',
  'A test set from our own pages: questions with known answers',
  'AgentCore Evaluations scores each answer against the known answer',
  'Compare the scores before and after the change',
  'Keep the change only if the answers get better',
];
</script>

<template>
  <AnimStage :step="s" :w="968" :h="346" :caption="captions">
    <!-- the change -->
    <g>
      <rect :x="MX - 104" :y="MY - 40" width="208" height="80" rx="12" :fill="s === 0 ? 'var(--tint-blue)' : 'var(--card)'"
        stroke="var(--slate)" :stroke-width="s === 0 ? 3.5 : 2" class="anim-fade" />
      <text :x="MX" :y="MY - 12" text-anchor="middle" font-weight="800" style="font-size: 19px">A change</text>
      <text :x="MX" :y="MY + 10" text-anchor="middle" font-weight="600" style="font-size: 15px; fill: var(--muted)">a prompt, a model</text>
      <text :x="MX" :y="MY + 28" text-anchor="middle" font-weight="600" style="font-size: 15px; fill: var(--muted)">or a search setting</text>
    </g>

    <AEdge v-for="(h, k) in hops" :key="'e' + k" :d="h.d" :kind="h.dashed ? 'x' : 'q'" :dashed="h.dashed" :at="h.at" :hi="h.at" :flow="[h.at]" />
    <AToken v-for="(h, k) in hops" :key="'t' + k" :d="h.d" :at="h.at" :until="h.at + 1" :label="h.tok" :kind="h.dashed ? 'x' : 'q'"
      :size="14" :ms="1100" :delay="k === 4 ? 1300 : 0" vanish :hold="300" />

    <g v-for="c in cards" :key="c.id" class="anim-node" :class="{ 'is-hidden': !shown(c) }" :opacity="shown(c) ? 1 : 0">
      <rect :x="c.x1" :y="c.y - H2" :width="c.x2 - c.x1" :height="2 * H2" rx="10" :fill="lit(c) ? 'var(--tint-blue)' : 'var(--card)'"
        stroke="var(--blue)" :stroke-width="lit(c) ? 3.5 : 2" stroke-dasharray="8 5" class="anim-fade" />
      <NGlyph v-if="c.glyph" :x="c.x1 + 36" :y="c.y" :type="c.glyph" kind="q" :size="44" :lit="lit(c)" />
      <image v-else :href="`/aws-icons/${c.icon}.svg`" :x="c.x1 + 12" :y="c.y - 24" width="48" height="48" />
      <text v-for="(t, i) in c.name" :key="i" :x="c.x1 + 72" :y="lineY(c, i)" font-weight="700" style="font-size: 17px">{{ t }}</text>
      <text :x="c.x1 + 72" :y="lineY(c, c.name.length) + 2" font-weight="600" style="font-size: 15px; fill: var(--muted)">{{ c.sub }}</text>
    </g>
  </AnimStage>
</template>
