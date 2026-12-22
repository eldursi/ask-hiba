<script setup lang="ts">
// Walkthrough: indexing 1 source, in the AWS icon style of CoreMap (official icons from public/aws-icons/,
// copied from docs/assets/diagrams/aws-icons/). The point: our Step Functions state machine IndexSource
// starts and watches 1 Bedrock ingestion job; Bedrock reads, splits, embeds and stores.
// States and edges as in the synthesized IndexSource definition (`cdk synth` with 2 sources, 2026-12-03):
// AcceptIndexRequest -> StartIngestionJob -> RecordIndexJob -> WaitJob (60 s) -> GetJob -> Finished?;
// Finished?: not ended -> WaitJob; job ended -> FinaliseResult -> Finished?; finalised and clean -> Done;
// finalised otherwise -> Notify (sns:publish) -> Failed. Task states carry a small icon of the service they call:
// Lambda (AcceptIndexRequest, FinaliseResult), Bedrock (StartIngestionJob, GetJob), DynamoDB (RecordIndexJob),
// SNS (Notify). Resources: SQS IndexSourceRequests -> consumer Lambda (SQS event source) -> StartExecution;
// the lock table (DynamoDB); the OpsAlerts topic (SNS); Knowledge Base rag-s3v-kb on S3 Vectors (Titan V2, 1,024).
import { computed } from 'vue';
import AnimStage from './AnimStage.vue';
import ANode from './ANode.vue';
import AEdge from './AEdge.vue';
import AToken from './AToken.vue';
import ACount from './ACount.vue';
import { isHi, range, type Hi } from './step';

const props = withDefaults(defineProps<{ step?: number }>(), { step: 0 });
const s = computed(() => props.step);

// Step Functions panel and its 3 rows; the Bedrock panel on the right. Compact: the diagram must sit
// between the slide title and the caption with clear space (owner R5-10).
const H = 392;
const PX = 140,
  PR = 760,
  PT = 46,
  PB = 292;
const A = 98,
  B = 178,
  C = 258;
const C1 = 235,
  C2 = 425,
  C3 = 615;
const BX = 775,
  BI = 812; // Bedrock panel left edge; x of its icons and arrows

// Focus + context: finished parts fade back; the last step shows everything at full strength.
const START = range(4, 8); // the start of the run is done once polling starts
const POLL = [5, 6]; // the poll waits while Bedrock works
const BED = [7, 8]; // Bedrock's part is done once the job ends

// AWS resources outside the state machine: icon, official name lines, our role.
// `side`: labels to the right of the icon instead of below it.
type R = {
  id: string;
  x: number;
  y: number;
  icon: string;
  name: string[];
  sub: string[];
  at: number;
  hi?: Hi;
  dim?: Hi;
  outline?: boolean;
  side?: boolean;
};
const res: R[] = [
  {
    id: 'sqs',
    x: 68,
    y: 76,
    icon: 'AmazonSimpleQueueService',
    name: ['Amazon SQS'],
    sub: ['index requests'],
    at: 0,
    hi: [0, 1],
    dim: START,
  },
  { id: 'fn', x: 68, y: 176, icon: 'AWSLambda', name: ['AWS Lambda'], sub: ['consumer'], at: 1, hi: 1, dim: START },
  {
    id: 'ddb',
    x: 68,
    y: 284,
    icon: 'AmazonDynamoDB',
    name: ['Amazon DynamoDB'],
    sub: ['Source lock'],
    at: 1,
    hi: [1, 3, 8],
    dim: [2, 4, 5, 6, 7],
  },
  {
    id: 'sns',
    x: 535,
    y: 346,
    icon: 'AmazonSimpleNotificationService',
    name: ['Amazon SNS'],
    sub: ['OpsAlerts topic email'],
    at: 9,
    hi: 9,
    side: true,
  },
  {
    id: 's3',
    x: BI,
    y: 104,
    icon: 'AmazonSimpleStorageService',
    name: ['Amazon S3'],
    sub: ['corpus bucket'],
    at: 5,
    hi: 5,
    dim: BED,
    side: true,
  },
  {
    id: 'titan',
    x: BI,
    y: 248,
    icon: 'AmazonBedrock',
    name: ['Titan Text', 'Embeddings V2'],
    sub: [],
    at: 6,
    hi: 6,
    dim: BED,
    side: true,
  },
  {
    id: 'vec',
    x: BI,
    y: 322,
    icon: 'AmazonSimpleStorageServiceS3Vectors',
    name: ['Amazon S3 Vectors'],
    sub: ['vector index'],
    at: 6,
    hi: 6,
    dim: BED,
    outline: true,
    side: true,
  },
];
const op = (r: { at: number; dim?: Hi }) => (s.value < r.at ? 0 : isHi(s.value, r.dim) ? 0.35 : 1);
const lines = (r: R) => r.name.length + r.sub.length + (r.id === 'titan' ? 1 : 0);
// Below the icon: name lines, then sub lines. Beside it: the whole block centred on the icon.
const ty = (r: R, i: number) => (r.side ? r.y - (lines(r) - 1) * 8 + 5 + i * 16 : r.y + 37 + i * 16);
const tx = (r: R) => (r.side ? r.x + 30 : r.x);
// A small badge on a Task state: the service it calls.
type Badge = { x: number; y: number; icon: string; at: number; dim?: Hi };
const badges: Badge[] = [
  { x: C1 + 80, y: A - 23, icon: 'AWSLambda', at: 1, dim: START },
  { x: C2 + 80, y: A - 23, icon: 'AmazonBedrock', at: 2, dim: START },
  { x: C3 + 80, y: A - 23, icon: 'AmazonDynamoDB', at: 3, dim: START },
  { x: C2 + 80, y: B - 23, icon: 'AmazonBedrock', at: 4 },
  { x: C1 + 80, y: C - 23, icon: 'AWSLambda', at: 7 },
  { x: 560 + 55, y: C - 23, icon: 'AmazonSimpleNotificationService', at: 9 },
];
const halo = 'paint-order: stroke; stroke: var(--page); stroke-width: 5px';

const captions = [
  'IndexSource starts and watches 1 job; Bedrock does the indexing',
  'A consumer Lambda starts 1 run; AcceptIndexRequest takes the Source lock',
  'StartIngestionJob asks Bedrock to index the source: 1 job per run',
  'RecordIndexJob writes the job id on the lock record',
  'IndexSource polls: every 60 seconds, GetJob reads the job status',
  'Bedrock reads the payment page from S3 and splits it into chunks',
  'Titan Text Embeddings V2 turns each chunk into a vector in S3 Vectors',
  'When the job ends, FinaliseResult decides the outcome',
  'A clean job records the last complete sync and releases the lock',
  'A failure sends 1 email through Amazon SNS; the run ends Failed',
];
</script>

<template>
  <AnimStage class="index-walk" :step="s" :w="1000" :h="H" :caption="captions">
    <!-- AWS Cloud group -->
    <rect x="2" y="2" width="996" :height="H - 4" fill="none" stroke="var(--slate)" stroke-width="2" />
    <image href="/aws-icons/AWSCloudlogo.svg" x="2" y="2" width="30" height="30" />
    <text x="40" y="23" font-weight="700" style="font-size: 15px">AWS Cloud (eu-west-1)</text>

    <!-- our part: the IndexSource state machine -->
    <rect :x="PX" :y="PT" :width="PR - PX" :height="PB - PT" rx="10" fill="none" stroke="var(--blue)" stroke-width="2.5" />
    <rect :x="PX + 8" :y="PT - 14" width="306" height="28" fill="var(--page)" />
    <image href="/aws-icons/AWSStepFunctions.svg" :x="PX + 12" :y="PT - 13" width="26" height="26" />
    <text :x="PX + 46" :y="PT + 6" font-weight="800" :style="`font-size: 16px; fill: var(--blue); ${halo}`">Ours: AWS Step Functions, IndexSource</text>

    <!-- Bedrock's part: the ingestion job -->
    <rect :x="BX" :y="PT" :width="988 - BX" :height="H - 12 - PT" rx="10" fill="none" stroke="var(--green)" stroke-width="2.5" stroke-dasharray="9 6" />
    <rect :x="BX + 6" :y="PT - 14" width="140" height="28" fill="var(--page)" />
    <image href="/aws-icons/AmazonBedrock.svg" :x="BX + 10" :y="PT - 13" width="26" height="26" />
    <text :x="BX + 44" :y="PT + 6" font-weight="800" :style="`font-size: 16px; fill: var(--green); ${halo}`">AWS: Bedrock</text>
    <text :x="BX + 14" :y="PT + 28" font-weight="700" style="font-size: 14px; fill: var(--muted)">Knowledge Base job</text>

    <!-- arrows outside and between the panels -->
    <AEdge d="M68,136 L68,152" :at="1" :hi="1" :flow="1" :dim="START" />
    <AEdge :d="`M92,176 L${PX - 2},176`" :at="1" :hi="1" :dim="START" dashed label="starts" :lx="116" :ly="166" :size="13" />
    <AEdge :d="`M${C1 - 80},${A + 6} L148,${A + 6} L148,278 L92,278`" :at="1" :hi="1" :dim="[2, 3, 4, 5, 6, 7]" dashed label="lock" :lx="120" :ly="271" :size="13" />
    <AEdge :d="`M${C2 + 55},${A - 23} L${C2 + 55},62 L${BX - 2},62`" :at="2" :hi="2" :dim="START" dashed label="start 1 job" :lx="700" :ly="57" :size="14" />
    <AEdge :d="`M${C2},${B + 23} L${C2},212 L${BX - 2},212`" :at="4" :hi="[4, 5, 6]" :dim="[7, 8]" dashed label="job status" :lx="735" :ly="207" :size="14" />
    <AEdge :d="`M${C1 - 80},${C + 8} L148,${C + 8} L148,290 L92,290`" :at="8" :hi="8" dashed />
    <AEdge :d="`M560,${C + 23} L560,319`" kind="r" :at="9" :hi="9" :flow="9" label="1 email" :lx="552" :ly="312" anchor="end" :size="14" />

    <!-- row A: take the lock, start the job, record its id -->
    <ANode :x="C1" :y="A" :w="160" :h="46" label="AcceptIndexRequest" sub="take the lock" :at="1" :hi="1" :dim="START" :size="15" />
    <AEdge :d="`M${C1 + 80},${A} L${C2 - 82},${A}`" :at="2" :hi="2" :dim="START" />
    <ANode :x="C2" :y="A" :w="160" :h="46" label="StartIngestionJob" sub="1 job per run" :at="2" :hi="2" :dim="START" :size="15" />
    <AEdge :d="`M${C2 + 80},${A} L${C3 - 82},${A}`" :at="3" :hi="3" :dim="START" />
    <ANode :x="C3" :y="A" :w="160" :h="46" label="RecordIndexJob" sub="job id on the lock" :at="3" :hi="3" :dim="START" :size="15" />
    <AEdge :d="`M${C3},${A + 23} L${C3},${B - 25}`" :at="4" :hi="4" :dim="POLL" />

    <!-- row B: the poll, right to left -->
    <ANode :x="C3" :y="B" :w="160" :h="46" label="WaitJob" sub="60 seconds" :at="4" :hi="4" :dim="POLL" :size="15" />
    <AEdge :d="`M${C3 - 80},${B} L${C2 + 82},${B}`" :at="4" :hi="4" :flow="4" :dim="POLL" />
    <ANode :x="C2" :y="B" :w="160" :h="46" label="GetJob" sub="job status" :at="4" :hi="4" :dim="POLL" :size="15" />
    <AEdge :d="`M${C2 - 80},${B} L${C1 + 82},${B}`" :at="4" :hi="4" :flow="4" :dim="POLL" />
    <ANode :x="C1" :y="B" :w="160" :h="46" label="Finished?" sub="choice" :at="4" :hi="[4, 7]" :dim="POLL" dashed :size="15" />
    <AEdge :d="`M${C1 + 30},${B - 23} L${C1 + 30},138 L${C3 - 40},138 L${C3 - 40},${B - 25}`" :at="4" :hi="4" :flow="4" :dim="POLL"
      dashed label="still running" :lx="C2" :ly="143" :size="13" />

    <!-- row C: the outcome -->
    <AEdge :d="`M${C1 - 25},${B + 23} L${C1 - 25},${C - 25}`" :at="7" :hi="7" :flow="7" label="job ended" :lx="C1 - 32" :ly="222" anchor="end" :size="13" />
    <ANode :x="C1" :y="C" :w="160" :h="46" label="FinaliseResult" sub="commit or release" :at="7" :hi="[7, 8]" :size="15" />
    <AEdge :d="`M${C1 + 25},${C - 23} L${C1 + 25},${B + 25}`" :at="7" :hi="7" label="outcome" :lx="C1 + 32" :ly="222" anchor="start" :size="13" />
    <AEdge :d="`M${C1 + 80},${B + 12} L335,${B + 12} L335,224 L405,224 L405,${C - 25}`" kind="p" :at="8" :hi="8" :flow="8" />
    <ANode :x="405" :y="C" :w="110" :h="46" label="Done" sub="no email" kind="p" :at="8" :hi="8" :size="15" />
    <AEdge :d="`M335,224 L560,224 L560,${C - 25}`" kind="r" :at="9" :hi="9" :flow="9" />
    <ANode :x="560" :y="C" :w="110" :h="46" label="Notify" sub="on failure" kind="r" :at="9" :hi="9" :size="15" />
    <AEdge :d="`M615,${C} L638,${C}`" kind="r" :at="9" :hi="9" />
    <ANode :x="690" :y="C" :w="100" :h="46" label="Failed" kind="r" :at="9" :hi="9" hatch :size="15" />

    <!-- Bedrock: read, split, embed, store -->
    <AEdge :d="`M${BI},128 L${BI},148`" kind="p" :at="5" :hi="5" :flow="5" :dim="BED" />
    <ANode :x="882" :y="172" :w="190" :h="44" label="Split into chunks" sub=" " kind="p" :at="5" :hi="5" :dim="BED" :size="15">
      <text x="882" y="187" text-anchor="middle" style="font-size: 13px; fill: var(--muted)">semantic, max <ACount :value="512" :at="5" /> tokens</text>
    </ANode>
    <AEdge :d="`M${BI},194 L${BI},224`" kind="p" :at="6" :hi="6" :flow="6" :dim="BED" />
    <AEdge :d="`M${BI},272 L${BI},298`" kind="p" :at="6" :hi="6" :flow="6" :dim="BED" />

    <!-- AWS resources: official icon, official name, our role -->
    <g v-for="r in res" :key="r.id" class="anim-fade" :opacity="op(r)">
      <rect v-if="r.outline" :x="r.x - 21" :y="r.y - 21" width="42" height="42" rx="5" fill="#ffffff" />
      <rect v-if="isHi(s, r.hi)" :x="r.x - 25" :y="r.y - 25" width="50" height="50" rx="8" fill="none"
        :stroke="r.id === 'sns' ? 'var(--amber)' : 'var(--green)'" stroke-width="3" />
      <image :href="`/aws-icons/${r.icon}.svg`" :x="r.x - 20" :y="r.y - 20" width="40" height="40" />
      <text v-for="(t, i) in r.name" :key="'n' + i" :x="tx(r)" :y="ty(r, i)" :text-anchor="r.side ? 'start' : 'middle'"
        font-weight="700" :style="`font-size: 15px; ${halo}`">{{ t }}</text>
      <text v-for="(t, i) in r.sub" :key="'s' + i" :x="tx(r)" :y="ty(r, r.name.length + i)" :text-anchor="r.side ? 'start' : 'middle'"
        font-weight="600" :style="`font-size: 14px; fill: var(--muted); ${halo}`">{{ t }}</text>
    </g>
    <text :x="tx(res[5])" :y="ty(res[5], 2)" font-weight="600" class="anim-fade" :opacity="op(res[5])"
      :style="`font-size: 14px; fill: var(--muted); ${halo}`"><ACount :value="1024" :at="6" /> numbers</text>

    <!-- service badges on Task states -->
    <g v-for="(b, i) in badges" :key="i" class="anim-fade" :opacity="op(b)">
      <image :href="`/aws-icons/${b.icon}.svg`" :x="b.x - 10" :y="b.y - 10" width="20" height="20" />
    </g>

    <!-- what moves -->
    <AToken d="M68,76 L68,176" :at="1" :until="2" label="index request" kind="p" :size="14" :ms="1100" vanish />
    <AToken :d="`M${BI},104 L${BI},172`" :at="5" :until="6" label="payment page" kind="p" :size="14" :ms="1100" vanish />
    <AToken :d="`M${BI},248 L${BI},322`" :at="6" :until="7" label="vectors" kind="p" :size="14" :ms="1100" vanish />
  </AnimStage>
</template>

<style>
.index-walk { width: 100%; max-width: 900px; margin: 0 auto; }
</style>
