<script setup lang="ts">
// Walkthrough: the Bedrock Knowledge Base chunking options, then the same invented payment page split 3 ways.
// Step 0: the 4 chunking strategies (AWS docs: kb-chunking.html, API ChunkingConfiguration).
// Step 1: fixed size, 1 slow animation in 3 phases (about 7 s): the cuts, then a fact across a cut is
// split in 2, then overlap repeats the edge so the fact is whole in 1 chunk. Step 2: semantic. Step 3:
// hierarchical, which AWS does not recommend with an S3 vector bucket (kb-chunking.html, checked 2026-12-03).
// Step 4: what HIBA uses (infra/constructs/s3-vectors-kb-construct.ts: SEMANTIC, maxTokens 512,
// bufferSize 1, breakpoint 95).
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import AnimStage from './AnimStage.vue';
import ANode from './ANode.vue';

const props = withDefaults(defineProps<{ step?: number }>(), { step: 0 });
const s = computed(() => props.step);

// The fixed-size phase: 1 cuts, 2 the split fact, 3 overlap. Arriving at step 1 from step 0 plays the
// phases on timers; any later step, or going back to step 1, shows phase 3 at once.
const PHASE_AT = [0, 3000, 6500]; // ms after arriving at step 1
const phase = ref(0);
let timers: ReturnType<typeof setTimeout>[] = [];
const clear = () => {
  timers.forEach(clearTimeout);
  timers = [];
};
watch(
  s,
  (now, before) => {
    clear();
    if (now !== 1) {
      phase.value = now > 1 ? 3 : 0;
      return;
    }
    if (before !== undefined && before > 1) {
      phase.value = 3;
      return;
    }
    phase.value = 0;
    PHASE_AT.forEach((ms, i) =>
      timers.push(
        setTimeout(() => {
          phase.value = i + 1;
        }, ms),
      ),
    );
  },
  { immediate: true },
);
onBeforeUnmount(clear);

const lines: { t: string; h?: boolean }[] = [
  { t: 'Payment methods', h: true },
  { t: 'We take Visa, Mastercard and' },
  { t: 'Amex. PayPal works too.' },
  { t: 'Klarna splits a bill into 3.' },
  { t: 'Klarna needs a UK address.' },
  { t: 'Gift cards apply at checkout.' },
  { t: 'They cannot buy gift cards.' },
  { t: 'Refunds', h: true },
  { t: 'Refunds go back to the card' },
  { t: 'within 5 working days.' },
];
const COL = [20, 335, 650]; // left edge of each column
const CW = 290; // column width
const PAGE_Y = 104; // top of the page
const Y0 = PAGE_Y + 30; // baseline of the first line
const LH = 25; // line height
const top = (i: number) => Y0 + i * LH - 19; // top of line i
const bot = (i: number) => Y0 + i * LH + 9; // bottom of line i

// The 4 Bedrock chunking strategies. `col`: the column that shows it on the page below.
const options = [
  { t: 'Fixed size', sub: 'overlap %', kind: 'r' as const, hi: 1 },
  { t: 'Hierarchical', sub: 'overlap tokens', kind: 'x' as const, hi: 3 },
  { t: 'Semantic', sub: 'no overlap setting', kind: 'p' as const, hi: [2, 4] },
  { t: 'None', sub: '1 file is 1 chunk', kind: 'x' as const },
];
const OW = 225;
const ox = (i: number) => OW / 2 + i * (OW + 20);

// Fixed size: a cut every 3 lines, whatever the text says. Chunks without overlap, then each later
// chunk starts 1 line earlier (overlap). The refund sentence (lines 8 and 9) crosses the last cut.
const fixedCuts = [3, 6, 9]; // cut above line index
const chunks = [
  [0, 2],
  [3, 5],
  [6, 8],
  [9, 9],
];
const bx = (c: number) => COL[0] + 256 + (c % 2) * 14; // x of the bracket of chunk c
const fact = [8, 9];
const overlapLines = [2, 5, 8];
// Semantic: chunks end where the topic changes.
const semantic = [
  [0, 2],
  [3, 4],
  [5, 6],
  [7, 9],
];
// Hierarchical: parent sections, child chunks inside.
const parents = [
  [0, 6],
  [7, 9],
];
const children = [
  [1, 2],
  [3, 4],
  [5, 6],
  [8, 9],
];

const heads = [
  { t: 'Fixed size', at: 1, end: 1, c: 'var(--amber)' },
  { t: 'Semantic', at: 2, end: 2, c: 'var(--green)' },
  { t: 'Hierarchical', at: 3, end: 3, c: 'var(--slate)' },
];
const notes = ['cuts every N tokens', 'cuts where the meaning changes', 'AWS: not recommended with S3 Vectors'];

// Focus + context: a column is full strength while it is explained, then fades back to 0.35.
// The final step compares all 3 at full strength.
const colOp = (c: number) => (s.value < heads[c].at ? 0 : s.value < 4 && s.value > heads[c].end ? 0.35 : 1);
// Siblings appear 60 ms apart.
const delay = (on: boolean, ms: number) => ({ transitionDelay: on ? `${ms}ms` : '0ms' });

const fixedCaptions = [
  'Fixed size cuts every N tokens, wherever that lands',
  'A fact across a cut is split in 2: neither half answers "How long do refunds take?"',
  'Overlap repeats the end of each chunk in the next, so the fact is whole in 1 chunk',
];
const captions = computed(() => [
  'A Bedrock Knowledge Base offers 4 chunking strategies',
  fixedCaptions[Math.max(phase.value, 1) - 1],
  'Semantic cuts where the meaning changes, so a chunk tends to hold 1 topic',
  'Hierarchical searches small child chunks and returns their parent section',
  'HIBA uses semantic chunking, configured in the Knowledge Base',
]);
</script>

<template>
  <AnimStage :step="s" :w="960" :h="408" :caption="captions">
    <!-- the 4 Bedrock chunking strategies -->
    <ANode v-for="(o, i) in options" :key="o.t" :x="ox(i)" :y="24" :w="OW" :h="48" :label="o.t" :sub="o.sub"
      :kind="o.kind" :hi="o.hi" :size="17" />
    <text x="480" y="72" text-anchor="middle" style="font-size: 15px; fill: var(--muted)">
      Other approaches, not Bedrock options: recursive, document structure, sentence window, LLM-based, agentic</text>

    <g v-for="(x, c) in COL" :key="c">
      <!-- column header -->
      <text :x="x + CW / 2" y="96" text-anchor="middle" font-weight="750" class="anim-fade"
        :opacity="s >= heads[c].at ? 1 : 0.35" :style="{ fontSize: '18px', fill: s >= heads[c].at ? heads[c].c : 'var(--muted)' }">
        {{ heads[c].t }}{{ c === 1 && s >= 4 ? ' · what we use' : '' }}</text>
      <!-- the page -->
      <rect :x="x" :y="PAGE_Y" :width="CW" height="272" rx="10" fill="var(--card)" stroke="var(--line)" stroke-width="2" />

      <!-- fixed size: the fact cut in 2 (amber), then overlap bands (green) -->
      <g v-if="c === 0" class="anim-fade" :opacity="colOp(0)">
        <rect v-for="(k, i) in fact" :key="'f' + k" :x="x + 10" :y="top(k)" width="236" :height="LH - 1" rx="5"
          fill="var(--tint-amber)" stroke="var(--amber)" stroke-width="2"
          class="anim-node slow" :class="{ 'is-hidden': phase < 2 }" :opacity="phase === 2 ? 1 : 0" :style="delay(phase === 2, i * 300)" />
        <rect v-for="(k, i) in overlapLines" :key="'b' + k" :x="x + 10" :y="top(k)" width="236" :height="LH - 1" rx="5"
          fill="var(--tint-green)" stroke="var(--green)" stroke-width="2"
          class="anim-node slow" :class="{ 'is-hidden': phase < 3 }" :opacity="phase >= 3 ? 1 : 0" :style="delay(phase === 3 && s === 1, 300 + i * 400)" />
        <rect :x="x + 10" :y="top(9)" width="236" :height="LH - 1" rx="5" fill="var(--tint-green)" stroke="var(--green)" stroke-width="2"
          class="anim-node slow" :class="{ 'is-hidden': phase < 3 }" :opacity="phase >= 3 ? 1 : 0" :style="delay(phase === 3 && s === 1, 1100)" />

        <!-- cut lines -->
        <line v-for="(k, i) in fixedCuts" :key="k" :x1="x + 2" :x2="x + CW - 2" :y1="top(k) - 1" :y2="top(k) - 1"
          stroke="var(--amber)" stroke-width="3" stroke-dasharray="8 5" class="anim-fade slow" :opacity="phase >= 1 ? 1 : 0" :style="delay(phase === 1, i * 500)" />

        <!-- 1 bracket per chunk; with overlap each later chunk reaches 1 line up -->
        <g v-for="([a, b], i) in chunks" :key="'k' + i">
          <path :d="`M ${bx(i) - 6} ${top(a) + 3} H ${bx(i)} V ${bot(b) - 3} H ${bx(i) - 6}`" fill="none"
            stroke="var(--amber)" stroke-width="3" class="anim-fade slow" :opacity="phase >= 1 ? 1 : 0" :style="delay(phase === 1, 1500 + i * 200)" />
          <path v-if="i > 0" :d="`M ${bx(i)} ${top(a) + 3} V ${top(a - 1) + 3} H ${bx(i) - 6}`" fill="none"
            stroke="var(--green)" stroke-width="3" pathLength="1" stroke-dasharray="1" :stroke-dashoffset="phase >= 3 ? 0 : 1"
            class="anim-draw slow" :opacity="phase >= 3 ? 1 : 0" :style="delay(phase === 3 && s === 1, 300 + (i - 1) * 400)" />
        </g>
      </g>

      <!-- semantic: 1 box per topic -->
      <g v-if="c === 1" class="anim-fade" :opacity="colOp(1)">
        <rect v-for="([a, b], i) in semantic" :key="i" :x="x + 6" :y="top(a) - 2" :width="CW - 12" :height="bot(b) - top(a) + 2" rx="7"
          fill="var(--tint-green)" stroke="var(--green)" stroke-width="2.5"
          class="anim-node" :class="{ 'is-hidden': s < 2 }" :opacity="s >= 2 ? 1 : 0" :style="delay(s === 2, i * 60)" />
      </g>

      <!-- hierarchical: parent sections (dashed) and children (solid) -->
      <g v-if="c === 2" class="anim-fade" :opacity="colOp(2)">
        <rect v-for="([a, b], i) in parents" :key="'p' + i" :x="x + 4" :y="top(a) - 3" :width="CW - 8" :height="bot(b) - top(a) + 6" rx="8"
          fill="none" stroke="var(--slate)" stroke-width="2.5" stroke-dasharray="8 5"
          class="anim-fade" :opacity="s >= 3 ? 1 : 0" :style="delay(s === 3, i * 60)" />
        <rect v-for="([a, b], i) in children" :key="'c' + i" :x="x + 14" :y="top(a)" :width="CW - 28" :height="bot(b) - top(a)" rx="6"
          fill="var(--tint-blue)" stroke="var(--slate)" stroke-width="2"
          class="anim-node" :class="{ 'is-hidden': s < 3 }" :opacity="s >= 3 ? 1 : 0" :style="delay(s === 3, 200 + i * 60)" />
      </g>

      <!-- text lines -->
      <text v-for="(l, i) in lines" :key="i" :x="x + 22" :y="Y0 + i * LH" :font-weight="l.h ? 750 : 400"
        class="anim-fade" :opacity="colOp(c) === 0.35 ? 0.5 : 1" :style="{ fontSize: '15px' }">{{ l.t }}</text>

      <!-- what this method does -->
      <text :x="x + CW / 2" y="398" text-anchor="middle" font-weight="600" class="anim-label" :opacity="colOp(c)"
        :style="{ fontSize: '15px', fill: c === 2 ? 'var(--amber)' : 'var(--muted)' }">{{ notes[c] }}</text>
    </g>

    <!-- what we use -->
    <rect :x="COL[1] - 10" y="78" :width="CW + 20" height="330" rx="14" fill="none" stroke="var(--green)" stroke-width="4"
      pathLength="1" stroke-dasharray="1" :stroke-dashoffset="s >= 4 ? 0 : 1" class="anim-draw" :opacity="s >= 4 ? 1 : 0" />
  </AnimStage>
</template>

<style scoped>
/* The fixed-size animation plays slowly enough to read: each part takes 900 ms. */
.slow { transition-duration: 900ms !important; }
</style>
