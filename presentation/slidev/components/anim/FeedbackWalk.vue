<script setup lang="ts">
// Giving feedback through Backstage, AWS diagram style (D-270). 1 hop per click; every arrow shows on
// every click, and the hop being explained is lit and animated (AEdge `flow`, plus a travelling chip).
// Each hop is checked against the code and cdk synth (RagRetrievalStack, RagIngestionStack):
//   0 Backstage plugin -> POST /feedback, only on "Send report" (FeedbackControl.tsx, D-271; the Backstage backend plugin forwards it)
//   1 API Gateway -> query Lambda (QueryApifeedbackPOST integrates QueryApiQueryFn; query-api-construct.ts:284-289)
//   2 query Lambda -> FeedbackTable PutItem, pk = traceId, 30-day TTL, up-votes stored too
//     (feedback-handler.ts, dynamo-feedback.ts, retrieval-stack.ts:74-82)
//   3 FeedbackTable -> its stream, NEW_IMAGE (retrieval-stack.ts:77)
//   4 stream -> the feedback Pipe (EventBridge Pipes): 1 filter, NewImage.verdict = down, batch size 1
//     (feedback-notify-construct.ts:50-63)
//   5 the Pipe -> SNS OpsAlerts, 1 message per report, no daily cap (input template FEEDBACK_EMAIL_TEMPLATE)
//   6 OpsAlerts -> email subscription from context opsAlertEmail (ingestion-stack.ts:58-64)
// The stream uses the official Amazon DynamoDB Stream resource icon (AWS icon package 07312026). No official
// EventBridge Pipes icon is in the repo: the Pipe uses the Amazon EventBridge icon.
// Solid arrow = data flow; dashed box = outside AWS.
import { computed } from 'vue';
import AnimStage from './AnimStage.vue';
import AEdge from './AEdge.vue';
import AToken from './AToken.vue';
import { isHi, type Hi } from './step';

const props = withDefaults(defineProps<{ step?: number }>(), { step: 0 });
const s = computed(() => props.step);

const R1 = 122,
  R2 = 300; // row centres
const halo = 'paint-order: stroke; stroke: var(--page); stroke-width: 5px';

// AWS resources: official icon, official service name, then our resource name.
// `up`: labels above the icon (row 1), so the arrows below stay clear.
type R = { id: string; x: number; y: number; icon: string; name: string[]; sub: string; hi: Hi; up?: boolean };
const res: R[] = [
  {
    id: 'apigw',
    x: 270,
    y: R1,
    icon: 'AmazonAPIGateway',
    name: ['Amazon', 'API Gateway'],
    sub: 'POST /feedback',
    hi: [0, 1],
    up: true,
  },
  { id: 'query', x: 455, y: R1, icon: 'AWSLambda', name: ['AWS Lambda'], sub: 'Query Lambda', hi: [1, 2], up: true },
  {
    id: 'table',
    x: 640,
    y: R1,
    icon: 'AmazonDynamoDB',
    name: ['Amazon DynamoDB'],
    sub: 'FeedbackTable',
    hi: [2, 3],
    up: true,
  },
  {
    id: 'stream',
    x: 850,
    y: R1,
    icon: 'AmazonDynamoDBStream',
    name: ['Amazon DynamoDB', 'Streams'],
    sub: 'FeedbackTable stream',
    hi: [3, 4],
    up: true,
  },
  {
    id: 'pipe',
    x: 850,
    y: R2,
    icon: 'AmazonEventBridge',
    name: ['Amazon EventBridge', 'Pipes'],
    sub: 'feedback pipe',
    hi: [4, 5],
  },
  {
    id: 'sns',
    x: 560,
    y: R2,
    icon: 'AmazonSimpleNotificationService',
    name: ['Amazon SNS'],
    sub: 'OpsAlerts topic',
    hi: [5, 6],
  },
];
const nameY = (r: R, i: number) => (r.up ? r.y - 32 - (r.name.length - i) * 17 : r.y + 40 + i * 17);
const subY = (r: R) => (r.up ? r.y - 32 : r.y + 40 + r.name.length * 17);
const HALF = 22; // half the icon size

// The hops, in order; hop k is explained on click k.
type Hop = {
  d: string;
  dashed?: boolean;
  label: string;
  lx: number;
  ly: number;
  anchor?: 'start' | 'middle' | 'end';
  token: string;
  kind?: 'q' | 'x';
};
const hops: Hop[] = [
  { d: `M136,${R1} L244,${R1}`, label: 'thumbs-down', lx: 190, ly: R1 + 24, token: 'report', kind: 'q' },
  { d: `M296,${R1} L429,${R1}`, label: 'request', lx: 362, ly: R1 + 24, token: 'request', kind: 'q' },
  { d: `M481,${R1} L614,${R1}`, label: 'PutItem', lx: 548, ly: R1 + 24, token: '1 item', kind: 'q' },
  { d: `M666,${R1} L824,${R1}`, label: 'every change', lx: 745, ly: R1 + 24, token: 'change', kind: 'x' },
  {
    d: `M850,${R1 + 26} L850,${R2 - 26}`,
    label: 'verdict = down',
    lx: 838,
    ly: 186,
    anchor: 'end',
    token: 'down',
    kind: 'x',
  },
  {
    d: `M824,${R2 + 8} L586,${R2 + 8}`,
    label: 'publish: 1 message',
    lx: 690,
    ly: R2 + 30,
    token: '1 message',
    kind: 'x',
  },
  { d: `M534,${R2} L136,${R2}`, label: 'email subscription', lx: 340, ly: R2 - 12, token: 'email', kind: 'x' },
];
// The travelling chip stops before the icon at the end of its arrow, so it never hides behind it:
// its path is the hop's straight line, cut short by half the chip's length (AToken: width = n * size * 0.6 + 22) plus a gap.
// Chips on a vertical hop are cut by half the chip's height instead.
const tokenPath = (h: Hop) => {
  const [x1, y1, x2, y2] = h.d.match(/-?\d+(\.\d+)?/g)!.map(Number);
  const len = Math.hypot(x2 - x1, y2 - y1);
  const cut = (x1 === x2 ? 14 * 0.85 : (h.token.length * 14 * 0.6 + 22) / 2) + 6;
  const t = Math.max(0, (len - cut) / len);
  return `M${x1},${y1} L${x1 + (x2 - x1) * t},${y1 + (y2 - y1) * t}`;
};
const captions = [
  'In Backstage, "Send report" sends the verdict, a category and a comment',
  'API Gateway passes POST /feedback to the Query Lambda',
  'The Query Lambda stores 1 item per answer; a thumbs-up is stored too',
  'Every change to FeedbackTable goes onto its DynamoDB stream',
  'The EventBridge Pipe keeps only changes whose new verdict is down',
  'Each thumbs-down becomes 1 message to the OpsAlerts topic',
  'The OpsAlerts topic emails the trace id, category and comment',
];
</script>

<template>
  <AnimStage class="fb-aws" :step="s" :w="960" :h="410" :caption="captions">
    <!-- AWS Cloud group -->
    <rect x="160" y="4" width="792" height="402" fill="none" stroke="var(--slate)" stroke-width="2" />
    <image href="/aws-icons/AWSCloudlogo.svg" x="160" y="4" width="30" height="30" />
    <text x="198" y="25" font-weight="700" style="font-size: 16px">AWS Cloud (eu-west-1)</text>

    <!-- outside AWS: the Backstage plugin and the owner's inbox -->
    <g v-for="b in [{ y: R1, name: 'Backstage', sub: 'rag plugin', hi: 0 }, { y: R2, name: 'Email', sub: 'owner\'s inbox', hi: 6 }]" :key="b.name">
      <rect x="8" :y="b.y - 32" width="128" height="64" rx="8" fill="var(--card)" stroke="var(--slate)"
        :stroke-width="isHi(s, b.hi) ? 4 : 2" stroke-dasharray="6 4" class="anim-fade" />
      <text x="72" :y="b.y - 4" text-anchor="middle" font-weight="700" style="font-size: 16px">{{ b.name }}</text>
      <text x="72" :y="b.y + 16" text-anchor="middle" font-weight="600" style="font-size: 14px; fill: var(--muted)">{{ b.sub }}</text>
    </g>

    <!-- every hop is drawn on every click; the one being explained is lit and flowing -->
    <AEdge v-for="(h, k) in hops" :key="k" :d="h.d" kind="x" :hi="k" :flow="k" :label="h.label"
      :lx="h.lx" :ly="h.ly" :anchor="h.anchor ?? 'middle'" :size="14" />
    <AToken v-for="(h, k) in hops" :key="'t' + k" :d="tokenPath(h)" :at="k" :until="k + 1" :label="h.token" :kind="h.kind" :size="14" :ms="1100" vanish :hold="600" />

    <!-- AWS resources -->
    <g v-for="r in res" :key="r.id">
      <rect v-if="isHi(s, r.hi)" :x="r.x - HALF - 4" :y="r.y - HALF - 4" :width="2 * HALF + 8" :height="2 * HALF + 8" rx="7"
        fill="var(--tint-pink)" class="anim-fade" />
      <image :href="`/aws-icons/${r.icon}.svg`" :x="r.x - HALF" :y="r.y - HALF" :width="2 * HALF" :height="2 * HALF" />
      <text v-for="(t, i) in r.name" :key="i" :x="r.x" :y="nameY(r, i)" text-anchor="middle" font-weight="700"
        :style="`font-size: 15px; ${halo}`">{{ t }}</text>
      <text :x="r.x" :y="subY(r)" text-anchor="middle" font-weight="600" :style="`font-size: 14px; fill: var(--muted); ${halo}`">{{ r.sub }}</text>
    </g>

    <!-- legend -->
    <g style="font-size: 13px" font-weight="600">
      <line x1="184" y1="372" x2="216" y2="372" stroke="var(--slate)" stroke-width="2" marker-end="url(#anim-arrow)" />
      <text x="222" y="377">data</text>
      <rect x="270" y="362" width="32" height="20" rx="4" fill="none" stroke="var(--slate)" stroke-width="2" stroke-dasharray="6 4" />
      <text x="308" y="377">outside AWS</text>
    </g>
  </AnimStage>
</template>

<style>
/* The same highlight tokens as ImportWalk.vue. */
.fb-aws { --tint-pink: #fde7f1; }
html.dark .fb-aws { --tint-pink: #3a1426; }
</style>
