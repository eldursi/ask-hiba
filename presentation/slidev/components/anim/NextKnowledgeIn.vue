<script setup lang="ts">
// What's next (2 of 3): more knowledge in. Every source goes through the same pipeline: our importers
// (AWS Lambda) copy documents into the corpus bucket (Amazon S3), Amazon Bedrock Knowledge Bases indexes
// them into Amazon S3 Vectors (import-source-construct.ts, index-source-construct.ts).
// Steps: 0 the pipeline alone · 1 today: GitLab and Confluence · 2 option: Lucid diagrams · 3 option: SharePoint,
// through our own importer (Bedrock can no longer create a SharePoint connector on a customer-managed knowledge
// base) · 4 option: page attachments (the default parser reads PDF, Word and Excel text; D-210) · 5 option: images
// and diagrams (a foundation-model parser, a Claude or Nova vision model, turns each picture into text; a new data source).
// AWS services use the official icons; products outside AWS use a neutral NGlyph and their name as text.
import { useAutoStep } from './useAutoStep';
import AnimStage from './AnimStage.vue';
import AEdge from './AEdge.vue';
import AToken from './AToken.vue';
import NGlyph, { type Glyph } from './NGlyph.vue';

// It plays on its own when the slide is shown, 1 step every 9 s (about 45 s in all); print and export show the last step.
const s = useAutoStep(5, 9000);
const LAST = 5;

const halo = 'paint-order: stroke; stroke: var(--page); stroke-width: 5px';
const CX1 = 390,
  CX2 = 962,
  CY1 = 4; // the AWS Cloud group
const PY = 166; // pipeline row
const IMP = 500,
  S3 = 634,
  KB = 772,
  VEC = 906;

type C = { id: string; at: number; y: number; glyph: Glyph; name: string; sub: string; today: boolean; tok: string };
const X1 = 6,
  X2 = 330,
  H2 = 28;
const cards: C[] = [
  { id: 'gitlab', at: 1, y: 34, glyph: 'repo', name: 'GitLab', sub: 'Markdown in projects', today: true, tok: 'page' },
  {
    id: 'confluence',
    at: 1,
    y: 98,
    glyph: 'pages',
    name: 'Confluence',
    sub: 'pages in spaces',
    today: true,
    tok: 'page',
  },
  {
    id: 'lucid',
    at: 2,
    y: 162,
    glyph: 'diagram',
    name: 'Lucid diagrams',
    sub: 'from Lucidchart',
    today: false,
    tok: 'diagram',
  },
  {
    id: 'sharepoint',
    at: 3,
    y: 226,
    glyph: 'folder',
    name: 'SharePoint',
    sub: 'sites and libraries',
    today: false,
    tok: 'page',
  },
  {
    id: 'attach',
    at: 4,
    y: 290,
    glyph: 'clip',
    name: 'Page attachments',
    sub: 'Confluence, GitLab files',
    today: false,
    tok: 'file',
  },
  {
    id: 'images',
    at: 5,
    y: 354,
    glyph: 'image',
    name: 'Images and diagrams',
    sub: 'pictures on our pages',
    today: false,
    tok: 'image',
  },
];
// Each source's arrow ends at the importers icon; the ends are spread over the icon's height, 9 apart,
// so the arrowheads do not stack.
type P = [number, number];
const curve = (c: C, i: number): P[] => {
  const y = PY + (i - (cards.length - 1) / 2) * 9;
  return [
    [X2 + 2, c.y],
    [X2 + 44, c.y],
    [IMP - 80, y],
    [IMP - 30, y],
  ];
};
const toD = (p: P[]) => `M${p[0][0]},${p[0][1]} C${p[1][0]},${p[1][1]} ${p[2][0]},${p[2][1]} ${p[3][0]},${p[3][1]}`;
const edge = (c: C, i: number) => toD(curve(c, i));
// The chip's path: the same curve, cut (de Casteljau) where the chip's right edge is 6 left of the importers
// label (x IMP - 50), so the resting chip covers neither the icon nor its name (as tokenPath in FeedbackWalk.vue).
const tokenPath = (c: C, i: number) => {
  const p = curve(c, i);
  const stopX = IMP - 50 - 6 - (c.tok.length * 14 * 0.6 + 22) / 2;
  const lerp = (a: P, b: P, t: number): P => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  const xAt = (t: number) =>
    (1 - t) ** 3 * p[0][0] + 3 * (1 - t) ** 2 * t * p[1][0] + 3 * (1 - t) * t * t * p[2][0] + t ** 3 * p[3][0];
  let lo = 0,
    hi = 1;
  for (let k = 0; k < 30; k++) {
    const m = (lo + hi) / 2;
    if (xAt(m) < stopX) lo = m;
    else hi = m;
  }
  const t = lo;
  const a = lerp(p[0], p[1], t),
    b = lerp(p[1], p[2], t),
    d = lerp(a, b, t);
  const e = lerp(b, lerp(p[2], p[3], t), t);
  return toD([p[0], a, d, lerp(d, e, t)]);
};
const shown = (c: C) => s.value >= c.at;
const lit = (c: C) => s.value === c.at;
const fl = (c: C) => [c.at, LAST];

// AWS resources on the pipeline: official icon, official service name, our resource name.
const res = [
  { x: IMP, icon: 'AWSLambda', name: ['AWS Lambda'], sub: 'our importers', hi: [1, 2, 3, 4] },
  { x: S3, icon: 'AmazonSimpleStorageService', name: ['Amazon S3'], sub: 'corpus bucket', hi: [] as number[] },
  { x: KB, icon: 'AmazonBedrock', name: ['Amazon Bedrock', 'Knowledge Bases'], sub: 'indexing', hi: [5] },
  {
    x: VEC,
    icon: 'AmazonSimpleStorageServiceS3Vectors',
    name: ['Amazon', 'S3 Vectors'],
    sub: 'vector index',
    hi: [] as number[],
  },
];
// What each option changes in the pipeline: a tag under the resource it touches.
const tags = [
  { at: 2, x: IMP, y: 282, w: 200, text: '+ 1 importer each', kind: 'p' },
  { at: 4, x: IMP, y: 318, w: 200, text: '+ files, not only text', kind: 'p' },
  { at: 5, x: KB, y: 282, w: 266, text: 'a vision model reads pictures', kind: 'p' },
  { at: 5, x: KB, y: 318, w: 266, text: '⚠ 1 model call per picture', kind: 'r' },
] as { at: number; x: number; y: number; w: number; text: string; kind: 'p' | 'r' }[];

const captions = [
  'Everything we answer from goes through 1 import and indexing pipeline',
  'Today: GitLab Markdown and Confluence pages',
  'Option: Lucid diagrams, through 1 more importer',
  'Option: SharePoint, through our own importer',
  'Option: attachments; Bedrock already reads PDF, Word and Excel text',
  'Option: images and diagrams; a vision model turns each picture into text',
];
</script>

<template>
  <AnimStage :step="s" :w="968" :h="388" :caption="captions">
    <!-- the pipeline, in the AWS Cloud group -->
    <rect :x="CX1" :y="CY1" :width="CX2 - CX1" height="380" fill="none" stroke="var(--slate)" stroke-width="2" />
    <image href="/aws-icons/AWSCloudlogo.svg" :x="CX1" :y="CY1" width="30" height="30" />
    <text :x="CX1 + 38" :y="CY1 + 21" font-weight="700" style="font-size: 15px">AWS Cloud (eu-west-1)</text>
    <path v-for="(d, i) in [[IMP, S3], [S3, KB], [KB, VEC]]" :key="'p' + i" :d="`M${d[0] + 30},${PY} L${d[1] - 32},${PY}`"
      fill="none" stroke="var(--green)" stroke-width="2" marker-end="url(#anim-arrow)" />
    <g v-for="r in res" :key="r.icon">
      <rect v-if="r.hi.includes(s)" :x="r.x - 30" :y="PY - 30" width="60" height="60" rx="8" fill="var(--tint-green)" stroke="var(--green)" stroke-width="2" class="anim-fade" />
      <rect v-if="r.icon.endsWith('Vectors')" :x="r.x - 25" :y="PY - 25" width="50" height="50" rx="6" fill="#ffffff" />
      <image :href="`/aws-icons/${r.icon}.svg`" :x="r.x - 24" :y="PY - 24" width="48" height="48" />
      <text v-for="(t, i) in r.name" :key="i" :x="r.x" :y="PY + 50 + i * 18" text-anchor="middle" font-weight="700" :style="`font-size: 15px; ${halo}`">{{ t }}</text>
      <text :x="r.x" :y="PY + 50 + r.name.length * 18" text-anchor="middle" font-weight="600" :style="`font-size: 14px; fill: var(--muted); ${halo}`">{{ r.sub }}</text>
    </g>
    <g v-for="t in tags" :key="t.text" class="anim-node" :class="{ 'is-hidden': s < t.at }" :opacity="s >= t.at ? 1 : 0">
      <rect :x="t.x - t.w / 2" :y="t.y - 14" :width="t.w" height="28" rx="14" :fill="t.kind === 'r' ? 'var(--tint-amber)' : 'var(--tint-green)'"
        :stroke="t.kind === 'r' ? 'var(--amber)' : 'var(--green)'" stroke-width="2" stroke-dasharray="6 4" />
      <text :x="t.x" :y="t.y + 5" text-anchor="middle" font-weight="700" style="font-size: 15px">{{ t.text }}</text>
    </g>

    <!-- the sources: an arrow each into our importers -->
    <AEdge v-for="(c, i) in cards" :key="'e' + c.id" :d="edge(c, i)" kind="p" :at="c.at" :hi="c.at" :flow="fl(c)" />
    <AToken v-for="(c, i) in cards" :key="'t' + c.id" :d="tokenPath(c, i)" :at="c.at" :until="c.at + 1" :label="c.tok" kind="p" :size="14" :ms="1100" vanish :hold="300" />
    <g v-for="c in cards" :key="c.id" class="anim-node" :class="{ 'is-hidden': !shown(c) }" :opacity="shown(c) ? 1 : 0">
      <rect :x="X1" :y="c.y - H2" :width="X2 - X1" :height="2 * H2" rx="10" :fill="lit(c) ? 'var(--tint-green)' : 'var(--card)'"
        stroke="var(--green)" :stroke-width="lit(c) ? 3.5 : 2" :stroke-dasharray="c.today ? undefined : '8 5'" class="anim-fade" />
      <NGlyph :x="X1 + 28" :y="c.y" :type="c.glyph" kind="p" :size="38" :lit="lit(c)" />
      <text :x="X1 + 56" :y="c.y - 4" font-weight="700" style="font-size: 17px">{{ c.name }}</text>
      <text :x="X1 + 56" :y="c.y + 17" font-weight="600" style="font-size: 14px; fill: var(--muted)">{{ c.sub }}</text>
      <rect :x="X2 - 70" :y="c.y - 12" width="60" height="24" rx="12" fill="var(--card)"
        :stroke="c.today ? 'var(--slate)' : 'var(--green)'" stroke-width="2" :stroke-dasharray="c.today ? undefined : '5 3'" />
      <text :x="X2 - 40" :y="c.y + 5" text-anchor="middle" font-weight="800"
        :style="`font-size: 14px; fill: ${c.today ? 'var(--slate)' : 'var(--green)'}`">{{ c.today ? 'today' : 'option' }}</text>
    </g>
  </AnimStage>
</template>
