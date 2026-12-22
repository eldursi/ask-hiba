<script setup lang="ts">
// Walkthrough: hybrid search (src/implementations/s3vectors/hybrid-retrieval.ts). 1 QueryVectors call
// carries the query vector and the query text; S3 Vectors ranks by meaning and by keywords (BM25)
// and fuses the 2 rankings with reciprocal rank fusion (RRF). Illustrative titles and ranks; the
// combined order below follows RRF with k = 60 (a sketch value, not read from S3 Vectors).
// The 2 input lists share 1 style; the combined column (hybrid search, what we use) gets the strong highlight.
// Steps: 0 the question · 1 list by meaning · 2 list by keywords · 3 rows slide into the combined
// ranking · 4 PAY-418 lands 2nd · 5 the top 12 go forward: "what HIBA uses".
import { computed } from 'vue';
import AnimStage from './AnimStage.vue';
import ACount from './ACount.vue';

const props = withDefaults(defineProps<{ step?: number }>(), { step: 0 });
const s = computed(() => props.step);

const COL = [15, 315, 615];
const W = 270;
const rowY = (i: number) => 106 + i * 34;
const CODE = 'PAY-418 card declined';

const semantic = [
  { r: '1', t: 'Card payment errors overview' },
  { r: '2', t: 'Declined cards FAQ' },
  { r: '3', t: 'Payment provider timeouts' },
  { r: '4', t: 'Checkout error handling' },
  { r: '5', t: '3-D Secure failures' },
  { r: '…', t: '' },
  { r: '9', t: CODE },
];
const keyword = [
  { r: '1', t: CODE },
  { r: '2', t: 'Error code index' },
  { r: '3', t: 'Declined cards FAQ' },
  { r: '4', t: 'Release notes, October' },
  { r: '5', t: 'Refund error codes' },
];
// Fused order (RRF, k = 60): FAQ 1/62+1/63, PAY-418 1/69+1/61, index 1/72+1/62, overview 1/61, timeouts 1/63.
// `from`: the list column and row each one slides in from.
const fused = [
  { t: 'Declined cards FAQ', from: [1, 2] },
  { t: CODE, from: [1, 0] },
  { t: 'Error code index', from: [1, 1] },
  { t: 'Card payment errors overview', from: [0, 0] },
  { t: 'Payment provider timeouts', from: [0, 2] },
];
const pos = (f: { from: number[] }, i: number) =>
  s.value >= 3 ? { x: COL[2], y: rowY(i) } : { x: COL[f.from[0]], y: rowY(f.from[1]) };

const isCode = (t: string) => t === CODE;
// chart-animation: siblings enter 50 ms apart; fused rows glide 70 ms apart.
const enter = (i: number, at: number) => ({ transitionDelay: s.value === at ? `${i * 50}ms` : '0ms' });
// The source lists are context while the fused list forms (steps 3 and 4); the last step shows all.
const listOpacity = (li: number) => (s.value < li + 1 ? 0 : s.value === 3 || s.value === 4 ? 0.35 : 1);

const captions = [
  'An exact code like PAY-418 carries little meaning for a vector',
  'By meaning, the PAY-418 page ranks 9th, behind general card pages',
  'By keywords, the exact code puts it 1st',
  'S3 Vectors merges the 2 lists: a page high in either list rises',
  'PAY-418 rises to 2nd: top in 1 list, present in both',
  'Hybrid search: the top 12 of the combined ranking go to the prompt',
];
</script>

<template>
  <AnimStage :step="s" :w="900" :h="420" :caption="captions">
    <text x="450" y="24" text-anchor="middle" font-weight="700" style="font-size: 17px; fill: var(--blue)">
      "Why does checkout show PAY-418?"
    </text>

    <!-- the 3 list frames -->
    <g v-for="(c, i) in COL" :key="'f' + i" class="anim-fade" :opacity="s >= i + 1 ? 1 : 0">
      <!-- inputs: 1 shared slate style; the combined ranking: blue tint and the thickest stroke -->
      <rect :x="c" y="40" :width="W" height="300" rx="10" :fill="i === 2 ? 'var(--tint-blue)' : 'var(--card)'"
        :stroke="i === 2 ? 'var(--blue)' : 'var(--slate)'" :stroke-width="i === 2 ? 4 : 2" class="anim-fade" />
      <text v-if="i < 2" :x="c + W / 2" y="70" text-anchor="middle" font-weight="750" style="font-size: 17px">
        {{ ['By meaning', 'By keywords'][i] }}
      </text>
      <template v-else>
        <text :x="c + W / 2" y="64" text-anchor="middle" font-weight="750" style="font-size: 17px; fill: var(--blue)">Hybrid search</text>
        <text :x="c + W / 2" y="83" text-anchor="middle" font-weight="650" style="font-size: 15px">combined ranking</text>
      </template>
    </g>

    <!-- semantic and keyword rows -->
    <g v-for="(list, li) in [semantic, keyword]" :key="'l' + li" class="anim-fade" :opacity="listOpacity(li)">
      <g v-for="(row, ri) in list" :key="ri" class="anim-node" :class="{ 'is-hidden': s < li + 1 }" :style="enter(ri, li + 1)">
        <rect v-if="isCode(row.t)" :x="COL[li] + 6" :y="rowY(ri) - 15" :width="W - 12" height="30" rx="6"
          fill="var(--card)" stroke="var(--slate)" stroke-width="2.5" />
        <text :x="COL[li] + 30" :y="rowY(ri) + 5" text-anchor="end" font-weight="700" style="font-size: 15px; fill: var(--muted)">{{ row.r }}</text>
        <text :x="COL[li] + 40" :y="rowY(ri) + 5" :font-weight="isCode(row.t) ? 750 : 400" style="font-size: 15px">{{ row.t }}</text>
      </g>
    </g>

    <!-- fused rows slide in from their source list -->
    <!-- rank change: a glide (ease-in-out transform), never a jump -->
    <g v-for="(f, i) in fused" :key="'u' + i" class="rm-glide" :opacity="s >= 3 ? 1 : 0"
      :style="{ transform: `translate(${pos(f, i).x}px, ${pos(f, i).y}px)`, transitionDelay: s === 3 ? `${i * 70}ms` : '0ms' }">
      <rect v-if="isCode(f.t)" x="6" y="-15" :width="W - 12" height="30" rx="6" fill="var(--card)"
        stroke="var(--blue)" stroke-width="3.5" class="anim-fade" :opacity="s >= 4 ? 1 : 0" />
      <text x="30" y="5" text-anchor="end" font-weight="700" style="font-size: 15px; fill: var(--muted)">{{ i + 1 }}</text>
      <text x="40" y="5" :font-weight="isCode(f.t) ? 750 : 400" style="font-size: 15px">{{ f.t }}</text>
    </g>
    <text class="anim-label" :opacity="s >= 3 ? 1 : 0" :x="COL[2] + 40" :y="rowY(5) + 5" style="font-size: 15px; fill: var(--muted)">… down to 12</text>


    <!-- top 12 go forward -->
    <g class="anim-fade" :opacity="s >= 5 ? 1 : 0">
      <path :d="`M${COL[2] + 22},${rowY(0) - 16} L${COL[2] + 14},${rowY(0) - 16} L${COL[2] + 14},${rowY(5) + 12} L${COL[2] + 22},${rowY(5) + 12}`"
        fill="none" stroke="var(--blue)" stroke-width="3" pathLength="1" stroke-dasharray="1" :stroke-dashoffset="s >= 5 ? 0 : 1" class="anim-draw" />
      <text class="anim-label" :opacity="s >= 5 ? 1 : 0" :x="COL[2] + W / 2" :y="rowY(6) + 6" text-anchor="middle" font-weight="750"
        style="font-size: 16px; fill: var(--blue)">top <ACount :value="12" :at="5" :ms="700" /> go to the prompt</text>
      <!-- the "what we use" marker under the combined column -->
      <rect :x="COL[2] + 20" y="352" :width="W - 40" height="34" rx="17" fill="var(--blue)" />
      <text :x="COL[2] + W / 2" y="375" text-anchor="middle" font-weight="750" style="font-size: 17px; fill: var(--card)">✓ What HIBA uses</text>
    </g>
  </AnimStage>
</template>

<style>
/* chart-animation: a rank change moves on screen, so ease-in-out; the fade is an entrance, so ease-out. */
.rm-glide { transition: transform 1100ms var(--ease-in-out), opacity 350ms var(--ease-out); }
.print-slide-container .rm-glide { transition: none; }
@media (prefers-reduced-motion: reduce) { .rm-glide { transition: opacity 350ms var(--ease-out); } }
</style>
