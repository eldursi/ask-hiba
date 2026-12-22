<script setup lang="ts">
// Walkthrough: what an embedding model does, after the owner's reference picture (a table of words against
// meaning features, then the same words as 2D points). The table is a SIMPLIFIED EXAMPLE: real
// dimensions are not named features (the speaker notes say so). The top strip's numbers are illustrative;
// the 1,024 is real (contracts/runtime-constants.ts EMBEDDING_DIMENSIONS).
// Steps: 0 text in, 1,024 numbers out · 1 the simplified table fills in · 2 the rows become 2D points ·
// 3 directions carry meaning (young, female).
import { computed } from 'vue';
import AnimStage from './AnimStage.vue';
import ANode from './ANode.vue';
import AEdge from './AEdge.vue';
import ACount from './ACount.vue';

const props = withDefaults(defineProps<{ step?: number }>(), { step: 0 });
const s = computed(() => props.step);

const features = ['animal', 'cat-like', 'young', 'female'];
type Group = 'animal' | 'person';
// v: the 4 feature scores; (x, y): the illustrative 2D position on the right.
const words: { w: string; g: Group; v: number[]; x: number; y: number }[] = [
  { w: 'cat', g: 'animal', v: [0.9, 0.9, 0.1, 0.0], x: 634, y: 228 },
  { w: 'kitten', g: 'animal', v: [0.9, 0.9, 0.9, 0.0], x: 678, y: 164 },
  { w: 'dog', g: 'animal', v: [0.9, -0.8, 0.1, 0.0], x: 648, y: 354 },
  { w: 'puppy', g: 'animal', v: [0.9, -0.8, 0.9, 0.0], x: 692, y: 290 },
  { w: 'man', g: 'person', v: [-0.9, 0.0, 0.1, -0.8], x: 760, y: 344 },
  { w: 'woman', g: 'person', v: [-0.9, 0.0, 0.1, 0.8], x: 874, y: 344 },
  { w: 'boy', g: 'person', v: [-0.9, 0.0, 0.9, -0.8], x: 804, y: 280 },
  { w: 'girl', g: 'person', v: [-0.9, 0.0, 0.9, 0.8], x: 918, y: 280 },
];
const by = Object.fromEntries(words.map((w) => [w.w, w]));

// Table geometry: word column, then 4 feature columns.
// Plot origin, bottom left of the vector-space panel.
const OX = 580,
  OY = 392;
const TX = 24,
  WC = 112,
  FC = 92,
  TY = 146,
  RH = 32;
const rowY = (i: number) => TY + i * RH;
const colX = (j: number) => TX + WC + j * FC;
const num = (v: number) => (v < 0 ? '−' : '') + Math.abs(v).toFixed(1);

const colour = (g: Group) => (g === 'animal' ? 'var(--green)' : 'var(--blue)');
// Each word sits in its table row until step 2, then moves to its 2D point (CSS transition on transform).
const place = (w: (typeof words)[number], i: number) =>
  s.value >= 2 ? `translate(${w.x}px, ${w.y}px)` : `translate(${TX + 14}px, ${rowY(i) + RH / 2}px)`;

// Step 3: pairs that differ by 1 feature lie along the same direction.
const pairs = [
  { a: 'cat', b: 'kitten', t: 'young' },
  { a: 'dog', b: 'puppy', t: 'young' },
  { a: 'man', b: 'woman', t: 'female' },
  { a: 'boy', b: 'girl', t: 'female' },
];
// From the origin to just short of a word's point.
const vec = (w: string) => {
  const q = by[w],
    dx = q.x - OX,
    dy = q.y - OY,
    k = 1 - 11 / Math.hypot(dx, dy);
  return `M${OX},${OY} L${OX + dx * k},${OY + dy * k}`;
};
const seg = (a: string, b: string) => {
  const p = by[a],
    q = by[b],
    dx = q.x - p.x,
    dy = q.y - p.y,
    l = Math.hypot(dx, dy),
    k = 12 / l;
  return `M${p.x + dx * k},${p.y + dy * k} L${q.x - dx * k},${q.y - dy * k}`;
};

const captions = [
  'Any text in, a vector out: a fixed list of 1,024 numbers',
  'A simplified example: 4 numbers instead of 1,024, each one scores a feature',
  'Each row is a vector, a point in space: similar numbers land close together',
  'Directions carry meaning too: man to woman runs parallel to boy to girl',
];
</script>

<template>
  <AnimStage :step="s" :w="960" :h="420" :caption="captions">
    <!-- top strip: text in, embedding model, numbers out -->
    <g class="anim-fade" :opacity="s >= 1 ? 0.4 : 1">
      <rect x="10" y="14" width="300" height="52" rx="10" fill="var(--card)" stroke="var(--blue)" stroke-width="2" />
      <text x="160" y="46" text-anchor="middle" style="font-size: 16px">"What payment types do we offer?"</text>
      <AEdge d="M310,40 L370,40" kind="x" :flow="0" />
      <ANode :x="460" :y="40" :w="180" :h="56" label="Embedding model" sub="text → vector" kind="x" :hi="0" :size="17" />
      <AEdge d="M550,40 L606,40" kind="x" :flow="0" />
      <rect x="608" y="14" width="342" height="52" rx="10" fill="var(--card)" stroke="var(--slate)" stroke-width="2" />
      <text x="624" y="38" style="font-size: 16px; font-variant-numeric: tabular-nums" font-weight="600">[0.031, −0.118, 0.072, … ]</text>
      <text x="624" y="58" style="font-size: 14px; fill: var(--muted)"><ACount :value="1024" :at="0" /> numbers, 1 vector per text</text>
    </g>

    <!-- the simplified table -->
    <g class="anim-fade" :opacity="s >= 1 ? (s >= 2 ? 0.5 : 1) : 0">
      <text v-for="(f, j) in features" :key="f" :x="colX(j) + FC / 2" :y="TY - 12" text-anchor="middle" font-weight="750"
        style="font-size: 16px">{{ f }}</text>
      <text :x="TX + 14" :y="TY - 12" font-weight="750" style="font-size: 16px; fill: var(--muted)">word</text>
      <g v-for="(w, i) in words" :key="w.w">
        <rect v-for="(v, j) in w.v" :key="j" :x="colX(j)" :y="rowY(i)" :width="FC" :height="RH" fill="none" stroke="var(--line)" stroke-width="1.5" />
        <text v-for="(v, j) in w.v" :key="'n' + j" :x="colX(j) + FC / 2" :y="rowY(i) + 22" text-anchor="middle" class="anim-fade"
          :opacity="s >= 1 ? 1 : 0" :font-weight="Math.abs(v) >= 0.8 ? 750 : 400"
          :style="{ fontSize: '16px', fontVariantNumeric: 'tabular-nums', transitionDelay: s === 1 ? `${(i * 4 + j) * 22}ms` : '0ms' }">{{ num(v) }}</text>
      </g>
    </g>

    <!-- the row labels stay in the table on every click; a copy of each word moves to the plot -->
    <g class="anim-fade" :opacity="s >= 1 ? (s >= 2 ? 0.75 : 1) : 0">
      <g v-for="(w, i) in words" :key="'r' + w.w" :transform="`translate(${TX + 14} ${rowY(i) + RH / 2})`">
        <circle v-if="w.g === 'animal'" cx="0" cy="0" r="7" :fill="colour(w.g)" />
        <rect v-else x="-6.5" y="-6.5" width="13" height="13" :fill="colour(w.g)" />
        <text x="14" y="6" font-weight="700" style="font-size: 16px">{{ w.w }}</text>
      </g>
    </g>

    <!-- the 2D picture -->
    <g class="anim-fade" :opacity="s >= 2 ? 1 : 0">
      <rect x="556" y="100" width="394" height="318" rx="12" fill="none" stroke="var(--slate)" stroke-width="2" />
      <text x="572" y="124" font-weight="750" style="font-size: 16px">Vector space, shown in 2 dimensions</text>
      <!-- axes from an origin: each word is a vector from 0 to its point -->
      <path :d="`M${OX},${OY} L938,${OY}`" fill="none" stroke="var(--text)" stroke-width="1.8" marker-end="url(#anim-arrow)" />
      <path :d="`M${OX},${OY} L${OX},138`" fill="none" stroke="var(--text)" stroke-width="1.8" marker-end="url(#anim-arrow)" />
      <text :x="OX - 6" :y="OY + 18" text-anchor="end" style="font-size: 14px; fill: var(--muted)">0</text>
      <text x="936" :y="OY + 20" text-anchor="end" style="font-size: 14px; fill: var(--muted)">dimension 1</text>
      <text :x="OX + 10" y="150" style="font-size: 14px; fill: var(--muted)">dimension 2</text>
    </g>
    <!-- 2 vectors drawn in full: a point is the tip of an arrow from the origin -->
    <g class="anim-fade" :opacity="s >= 2 ? 1 : 0">
      <path v-for="v in ['dog', 'man']" :key="v" :d="vec(v)" fill="none" :stroke="colour(by[v].g)" stroke-width="1.8"
        stroke-dasharray="3 4" marker-end="url(#anim-arrow)" />
    </g>

    <!-- step 3: parallel directions -->
    <g v-for="(p, i) in pairs" :key="p.a" class="anim-fade" :opacity="s >= 3 ? 1 : 0"
      :style="{ transitionDelay: s === 3 ? `${i * 90}ms` : '0ms' }">
      <path :d="seg(p.a, p.b)" fill="none" stroke="var(--amber)" stroke-width="2.5" stroke-dasharray="6 4" marker-end="url(#anim-arrow)" />
    </g>
    <g class="anim-label" :opacity="s >= 3 ? 1 : 0">
      <text x="648" y="204" text-anchor="end" font-weight="700" style="font-size: 15px; fill: var(--amber); paint-order: stroke; stroke: var(--page); stroke-width: 4px">+ young</text>
      <text x="662" y="330" text-anchor="end" font-weight="700" style="font-size: 15px; fill: var(--amber); paint-order: stroke; stroke: var(--page); stroke-width: 4px">+ young</text>
      <text x="861" y="270" text-anchor="middle" font-weight="700" style="font-size: 15px; fill: var(--amber); paint-order: stroke; stroke: var(--page); stroke-width: 4px">+ female</text>
      <text x="817" y="334" text-anchor="middle" font-weight="700" style="font-size: 15px; fill: var(--amber); paint-order: stroke; stroke: var(--page); stroke-width: 4px">+ female</text>
    </g>

    <!-- the moving copy of each word: starts on its table row, then becomes a point -->
    <g v-for="(w, i) in words" :key="w.w" class="ew-word" :opacity="s >= 2 ? 1 : 0"
      :style="{ transform: place(w, i), transitionDelay: s === 2 ? `${i * 60}ms` : '0ms' }">
      <circle v-if="w.g === 'animal'" cx="0" cy="0" r="7" :fill="colour(w.g)" />
      <rect v-else x="-6.5" y="-6.5" width="13" height="13" :fill="colour(w.g)" />
      <text :x="s >= 2 && w.g === 'person' ? 0 : 14" :y="s >= 2 && w.g === 'person' ? 26 : 6"
        :text-anchor="s >= 2 && w.g === 'person' ? 'middle' : 'start'" font-weight="700"
        style="font-size: 16px; paint-order: stroke; stroke: var(--page); stroke-width: 4px">{{ w.w }}</text>
    </g>
  </AnimStage>
</template>

<style>
/* On-screen movement: ease-in-out (animate skill); opacity enters with ease-out. */
.ew-word { transition: transform 750ms var(--ease-in-out), opacity 350ms var(--ease-out); }
.print-slide-container .ew-word { transition: none; }
@media (prefers-reduced-motion: reduce) { .ew-word { transition: opacity 350ms var(--ease-out); } }
</style>
