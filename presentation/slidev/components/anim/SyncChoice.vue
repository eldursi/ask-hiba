<script setup lang="ts">
// Walkthrough: how we import: webhooks considered, a scheduled sync twice a day chosen for simplicity (D-211; schedule: infra/constructs/sync-timing.ts,
// SYNC_SCHEDULE_HOURS_UTC = [3, 12], so the longest gap is 15 h). Steps: 0 the 2 options ·
// 1 the event-driven flow · 2 its costs · 3 the scheduled flow and its cost.
import { computed } from 'vue';
import AnimStage from './AnimStage.vue';
import ANode from './ANode.vue';
import AEdge from './AEdge.vue';

const props = withDefaults(defineProps<{ step?: number }>(), { step: 0 });
const s = computed(() => props.step);
const ev = [
  { y: 90, t: 'Source', sub: 'GitLab, Confluence' },
  { y: 170, t: 'Webhook', sub: 'per change' },
  { y: 250, t: 'Public endpoint', sub: 'receiver' },
  { y: 330, t: 'Queue', sub: 'then import' },
];
const sc = [
  { y: 90, t: 'Scheduler', sub: '03:00, 12:00 UTC' },
  { y: 170, t: 'Full listing', sub: 'each project or space' },
  { y: 250, t: 'Reconcile', sub: 'changes and deletions' },
  { y: 330, t: 'Corpus bucket', sub: 'documents' },
];
const risks = [
  { y: 84, a: 'Confluence: needs an app;', b: 'no feed reports deletions' },
  { y: 244, a: 'Needs a public receiver;', b: 'our token is read-only' },
];
const captions = [
  'We considered 2 ways to learn what changed in GitLab and Confluence',
  'Webhooks: each change calls a public endpoint',
  'Their cost: a public receiver, a Confluence app, and no deletion events',
  'For simplicity: a scheduled sync twice a day, at 03:00 and 12:00 UTC',
];
</script>

<template>
  <AnimStage :step="s" :w="900" :h="380" :caption="captions">
    <rect x="8" y="8" width="446" height="368" rx="12" fill="none" stroke="var(--amber)" stroke-width="2" stroke-dasharray="7 5" />
    <text x="24" y="34" font-weight="700" style="font-size: 18px">Webhooks: considered</text>
    <rect x="466" y="8" width="426" height="368" rx="12" fill="none" stroke="var(--green)" :stroke-width="s >= 3 ? 4 : 2" class="anim-fade" />
    <text x="482" y="34" font-weight="700" style="font-size: 18px">Scheduled sync: chosen</text>

    <ANode v-for="(n, i) in ev" :key="n.t" :x="120" :y="n.y" :w="190" :h="54" :label="n.t" :sub="n.sub" kind="x" :at="1" />
    <AEdge v-for="i in 3" :key="'ee' + i" :d="`M120,${ev[i - 1].y + 27} L120,${ev[i].y - 29}`" kind="x" dashed :at="1" />
    <g v-for="r in risks" :key="r.a" class="anim-fade" :opacity="s >= 2 ? 1 : 0">
      <path :d="`M222,${r.y + 6} L234,${r.y + 6}`" stroke="var(--amber)" stroke-width="3" />
      <text x="242" :y="r.y" font-weight="700" style="font-size: 15px; fill: var(--amber)">{{ r.a }}</text>
      <text x="242" :y="r.y + 20" font-weight="700" style="font-size: 15px; fill: var(--amber)">{{ r.b }}</text>
    </g>

    <ANode v-for="(n, i) in sc" :key="n.t" :x="580" :y="n.y" :w="200" :h="54" :label="n.t" :sub="n.sub" kind="p" :at="3" :hi="3" />
    <AEdge v-for="i in 3" :key="'se' + i" :d="`M580,${sc[i - 1].y + 27} L580,${sc[i].y - 29}`" kind="p" :dashed="i === 1" :at="3" />
    <g class="anim-fade" :opacity="s >= 3 ? 1 : 0">
      <path d="M686,170 L700,170" stroke="var(--amber)" stroke-width="3" />
      <text x="708" y="164" font-weight="700" style="font-size: 15px; fill: var(--amber)">Delayed freshness:</text>
      <text x="708" y="184" font-weight="700" style="font-size: 15px; fill: var(--amber)">up to 15 h</text>
      <path d="M686,250 L700,250" stroke="var(--green)" stroke-width="3" />
      <text x="708" y="244" font-weight="700" style="font-size: 15px; fill: var(--green)">A missing page</text>
      <text x="708" y="264" font-weight="700" style="font-size: 15px; fill: var(--green)">gets a removal marker</text>
    </g>
  </AnimStage>
</template>
