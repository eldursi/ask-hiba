<script setup lang="ts">
// Walkthrough: only configured projects and spaces enter (allowlist: `loadAllowlist` in ingestion/aws/allowlist.ts,
// allowed-projects.json, allowed-spaces.json). Steps: 0 the Sources · 1 the configuration wall ·
// 2 configured projects and spaces pass into the import · 3 the rest stays outside; the corpus is shared.
// It plays on its own when the slide is shown (useAutoStep); print and export show step 3.
// Project and space names are illustrative.
import { computed } from 'vue';
import AnimStage from './AnimStage.vue';
import ANode from './ANode.vue';
import AEdge from './AEdge.vue';
import AToken from './AToken.vue';
import { useAutoStep } from './useAutoStep';

const s = useAutoStep(3);
const items = [
  { y: 78, t: 'payments-api', ok: true },
  { y: 124, t: 'platform-docs', ok: true },
  { y: 170, t: 'security-incidents', ok: false },
  { y: 262, t: 'PAY space', ok: true },
  { y: 308, t: 'ENG space', ok: true },
  { y: 354, t: 'HR-CASES space', ok: false },
];
const GATE = 390;
// The configuration wall, with an opening at each configured item.
const wall = computed(() => {
  const open = items
    .filter((i) => i.ok)
    .map((i) => i.y)
    .sort((a, b) => a - b);
  let y = 30,
    d = '';
  for (const o of open) {
    d += `M${GATE},${y} L${GATE},${o - 17} `;
    y = o + 17;
  }
  return d + `M${GATE},${y} L${GATE},385`;
});
const bucket = (x: number, y: number, w: number, h: number) => {
  const x0 = x - w / 2,
    x1 = x + w / 2,
    y0 = y - h / 2,
    y1 = y + h / 2,
    e = 10;
  return `M${x0},${y0 + e} A${w / 2},${e} 0 0 1 ${x1},${y0 + e} L${x1},${y1 - e} A${w / 2},${e} 0 0 1 ${x0},${y1 - e} Z M${x0},${y0 + e} A${w / 2},${e} 0 0 0 ${x1},${y0 + e}`;
};
const captions = [
  'GitLab projects and Confluence spaces: not every one is for everyone',
  'The deployment configuration names the projects and spaces to import',
  'Only configured projects and spaces are imported',
  'The rest stays outside; there is no per-document access control',
];
</script>

<template>
  <AnimStage :step="s" :w="900" :h="400" :caption="captions">
    <text x="30" y="44" font-weight="700" style="font-size: 16px; fill: var(--muted)">GitLab projects</text>
    <text x="30" y="228" font-weight="700" style="font-size: 16px; fill: var(--muted)">Confluence spaces</text>
    <ANode v-for="i in items" :key="i.t" :x="140" :y="i.y" :w="220" :h="36" :label="i.t" :size="16"
      :kind="i.ok ? 'p' : 'r'" :hi="i.ok ? 2 : undefined" :dashed="!i.ok && s >= 3" :hatch="!i.ok && s >= 3" />
    <text v-for="i in items.filter(x => !x.ok)" :key="'n' + i.t" class="anim-fade" :opacity="s >= 3 ? 1 : 0"
      x="262" :y="i.y + 5" font-weight="700" style="font-size: 15px; fill: var(--amber)">not imported</text>

    <!-- the configuration wall -->
    <g class="anim-fade" :opacity="s >= 1 ? 1 : 0">
      <path :d="wall" stroke="var(--slate)" stroke-width="7" stroke-linecap="round" fill="none" />
      <text :x="GATE" y="16" text-anchor="middle" font-weight="700" style="font-size: 16px">Configuration</text>
      <text :x="GATE + 14" y="36" style="font-size: 15px; fill: var(--muted)">projects and spaces</text>
      <text :x="GATE + 14" y="55" style="font-size: 15px; fill: var(--muted)">to import</text>
    </g>

    <!-- configured items pass -->
    <AEdge v-for="i in items.filter(x => x.ok)" :key="'e' + i.t" :d="`M252,${i.y} L${GATE + 20},${i.y} L568,200`" kind="p" :at="2" :flow="2" />
    <AToken d="M252,262 L410,262 L640,200" :at="2" :until="3" label="edited page" kind="p" :size="15" />
    <ANode :x="640" :y="200" :w="140" label="ImportSource" kind="p" :hi="2" :at="1" />
    <AEdge d="M710,200 L746,200" kind="p" :at="2" />
    <path :d="bucket(820, 200, 140, 90)" :fill="s >= 3 ? 'var(--tint-green)' : 'var(--card)'" stroke="var(--green)" stroke-width="2" class="anim-fade" />
    <text x="820" y="208" text-anchor="middle" font-weight="700" style="font-size: 17px">Corpus</text>
    <text x="820" y="228" text-anchor="middle" style="font-size: 15px; fill: var(--muted)">bucket</text>

    <g class="anim-fade" :opacity="s >= 3 ? 1 : 0">
      <text x="760" y="290" text-anchor="middle" font-weight="700" style="font-size: 16px; fill: var(--green)">Shared corpus:</text>
      <text x="760" y="312" text-anchor="middle" font-weight="700" style="font-size: 16px; fill: var(--green)">anyone in Backstage can read it</text>
    </g>
  </AnimStage>
</template>
