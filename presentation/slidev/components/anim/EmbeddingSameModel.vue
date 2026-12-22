<script setup lang="ts">
// Walkthrough: chunks and the question need the same embedding model. Each model has its own vector space,
// so a vector from model B means nothing among model A's vectors. The space and the point positions are
// illustrative; the owner's reference picture shows a query and its nearest chunks highlighted.
// Steps: 0 model A embeds the chunks · 1 the question through model A lands by the payment chunks ·
// 2 the same question through model B lands among unrelated chunks.
import { computed } from 'vue';
import AnimStage from './AnimStage.vue';
import ANode from './ANode.vue';
import AEdge from './AEdge.vue';
import AToken from './AToken.vue';

const props = withDefaults(defineProps<{ step?: number }>(), { step: 0 });
const s = computed(() => props.step);

const MA = { x: 400, y: 120 },
  MB = { x: 400, y: 318 };
// Chunk points in model A's space; labels left or right so none collides with a link.
const pts = [
  { t: 'PayPal', x: 640, y: 112, side: 'start' },
  { t: 'Visa, Mastercard', x: 722, y: 150, side: 'start' },
  { t: 'Gift cards', x: 610, y: 206, side: 'start' },
  { t: 'Refunds', x: 868, y: 118, side: 'end' },
  { t: 'Rollback', x: 728, y: 318, side: 'end' },
  { t: 'On-call rota', x: 900, y: 252, side: 'end' },
  { t: 'Deploy approval', x: 806, y: 368, side: 'end' },
];
const QA = { x: 664, y: 166 }; // the question through model A
const QB = { x: 806, y: 316 }; // the question through model B
const nearA = [0, 1, 2],
  nearB = [4, 5, 6];
const link = (q: { x: number; y: number }, p: { x: number; y: number }) => {
  const dx = p.x - q.x,
    dy = p.y - q.y,
    l = Math.hypot(dx, dy);
  return `M${q.x + (dx * 14) / l},${q.y + (dy * 14) / l} L${p.x - (dx * 9) / l},${p.y - (dy * 9) / l}`;
};
const lx = (p: (typeof pts)[number]) => (p.side === 'start' ? p.x + 13 : p.x - 13);

const captions = [
  'Model A embeds every chunk into its own vector space',
  'Through model A, the same model, the question lands next to the payment chunks',
  'Through a different model B, the same question lands among unrelated chunks',
];
</script>

<template>
  <AnimStage :step="s" :w="960" :h="410" :caption="captions">
    <!-- inputs -->
    <g class="anim-fade" :opacity="s === 2 ? 0.4 : 1">
      <rect x="10" y="62" width="210" height="116" rx="10" fill="var(--card)" stroke="var(--green)" stroke-width="2" />
      <text x="26" y="92" font-weight="750" style="font-size: 17px">Chunks</text>
      <text x="26" y="118" style="font-size: 15px; fill: var(--muted)">payments, refunds,</text>
      <text x="26" y="140" style="font-size: 15px; fill: var(--muted)">on-call, deployments</text>
      <text x="26" y="162" style="font-size: 15px; fill: var(--muted)">(indexed ahead of time)</text>
    </g>
    <g class="anim-node" :class="{ 'is-hidden': s < 1 }" :opacity="s >= 1 ? 1 : 0">
      <rect x="10" y="258" width="210" height="64" rx="10" :fill="s >= 1 ? 'var(--tint-blue)' : 'var(--card)'" stroke="var(--blue)" stroke-width="2" />
      <text x="26" y="284" font-weight="750" style="font-size: 17px">Question</text>
      <text x="26" y="308" style="font-size: 15px">"What payment types…"</text>
    </g>

    <!-- model A -->
    <AEdge :d="`M220,${MA.y} L${MA.x - 92},${MA.y}`" kind="p" :flow="0" :dim="2" />
    <AEdge :d="`M220,276 L${MA.x - 92},${MA.y + 26}`" kind="q" :at="1" :flow="1" :dim="2" label="model A" :lx="262" :ly="236" anchor="start" :size="15" />
    <ANode :x="MA.x" :y="MA.y" :w="184" :h="64" label="Embedding model A" sub="used for the chunks" kind="p" :hi="[0, 1]" :dim="2" :size="17" />
    <AEdge :d="`M${MA.x + 92},${MA.y} L564,${MA.y}`" kind="p" :flow="[0, 1]" :dim="2" label="vectors" :lx="528" :ly="MA.y - 10" :size="14" />

    <!-- model B -->
    <AEdge :d="`M220,300 L${MB.x - 92},${MB.y}`" kind="r" :at="2" :flow="2" label="model B" :lx="228" :ly="338" anchor="start" :size="15" />
    <g class="anim-node" :class="{ 'is-hidden': s < 2 }" :opacity="s >= 2 ? 1 : 0">
      <rect :x="MB.x - 92" :y="MB.y - 32" width="184" height="64" rx="10" fill="var(--tint-amber)" stroke="var(--amber)" stroke-width="3" stroke-dasharray="7 5" />
      <text :x="MB.x" :y="MB.y - 4" text-anchor="middle" font-weight="700" style="font-size: 17px">Embedding model B</text>
      <text :x="MB.x" :y="MB.y + 16" text-anchor="middle" style="font-size: 14px; fill: var(--muted)">a different model</text>
    </g>
    <AEdge :d="`M${MB.x + 92},${MB.y} L564,${MB.y}`" kind="r" :at="2" :flow="2" label="vector" :lx="528" :ly="MB.y - 10" :size="14" />

    <!-- model A's vector space -->
    <rect x="566" y="42" width="384" height="356" rx="14" fill="none" stroke="var(--green)" stroke-width="2" />
    <text x="582" y="30" font-weight="750" style="font-size: 16px; fill: var(--green)">Model A's vector space (illustrative)</text>
    <g v-for="(p, i) in pts" :key="p.t" class="anim-fade"
      :opacity="s === 1 && !nearA.includes(i) ? 0.45 : s === 2 && !nearB.includes(i) ? 0.45 : 1"
      :style="{ transitionDelay: s === 0 ? `${i * 50}ms` : '0ms' }">
      <circle :cx="p.x" :cy="p.y" r="7" fill="var(--green)" />
      <text :x="lx(p)" :y="p.y + 5" :text-anchor="p.side" style="font-size: 15px; paint-order: stroke; stroke: var(--page); stroke-width: 4px">{{ p.t }}</text>
    </g>

    <!-- the question through model A: lands by the payment chunks -->
    <g class="anim-fade" :opacity="s >= 1 ? (s === 2 ? 0.4 : 1) : 0">
      <path v-for="i in nearA" :key="i" :d="link(QA, pts[i])" stroke="var(--blue)" stroke-width="2.5" fill="none" />
    </g>
    <g class="anim-node" :class="{ 'is-hidden': s < 1 }" :opacity="s >= 1 ? (s === 2 ? 0.4 : 1) : 0">
      <circle :cx="QA.x" :cy="QA.y" r="12" fill="var(--tint-blue)" stroke="var(--blue)" stroke-width="2.5" />
      <text :x="QA.x" :y="QA.y + 6" text-anchor="middle" font-weight="800" style="font-size: 16px">?</text>
    </g>
    <text x="582" y="236" font-weight="700" class="anim-label" :opacity="s === 1 ? 1 : 0" style="font-size: 15px; fill: var(--blue)">nearest: the payment chunks</text>
    <AToken :d="`M${MA.x},${MA.y + 32} L${MA.x},200 L${QA.x},${QA.y}`" :at="1" :until="2" label="?" kind="q" :ms="1000" :size="16" vanish />

    <!-- the question through model B: unrelated neighbours -->
    <g class="anim-fade" :opacity="s >= 2 ? 1 : 0">
      <path v-for="i in nearB" :key="i" :d="link(QB, pts[i])" stroke="var(--amber)" stroke-width="2.5" stroke-dasharray="5 4" fill="none" />
    </g>
    <g class="anim-node" :class="{ 'is-hidden': s < 2 }" :opacity="s >= 2 ? 1 : 0">
      <circle :cx="QB.x" :cy="QB.y" r="12" fill="var(--tint-amber)" stroke="var(--amber)" stroke-width="2.5" />
      <text :x="QB.x" :y="QB.y + 6" text-anchor="middle" font-weight="800" style="font-size: 16px">?</text>
    </g>
    <text x="582" y="262" font-weight="700" class="anim-label" :opacity="s === 2 ? 1 : 0" style="font-size: 15px; fill: var(--amber)">model B's numbers mean</text>
    <text x="582" y="282" font-weight="700" class="anim-label" :opacity="s === 2 ? 1 : 0" style="font-size: 15px; fill: var(--amber)">nothing in this space</text>
  </AnimStage>
</template>
