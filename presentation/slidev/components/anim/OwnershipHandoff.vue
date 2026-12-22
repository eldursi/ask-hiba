<script setup lang="ts">
// Each source syncs independently, AWS diagram style. Per source (synth with both sources configured):
// its own EventBridge Scheduler schedule (ImportSourceSchedulegitlab, ImportSourceScheduleconfluence),
// its own ImportSource execution, its own index request on the 1 shared SQS queue (IndexSourceRequests),
// its own IndexSource execution, and its own Source lock row (lock#gitlab, lock#confluence) in 1 DynamoDB table.
// Both index into 1 Bedrock Knowledge Base with 2 S3 data sources (2 AWS::Bedrock::DataSource).
// Steps: 0 the 2 lanes · 1 both imports start at 03:00 · 2 Confluence fails and releases; GitLab sends its
// request · 3 GitLab indexes its data source · 4 GitLab releases its lock; Confluence retries at the next schedule.
// The failure is illustrative. Lock recovery rules are in the speaker notes.
import { computed } from 'vue';
import AnimStage from './AnimStage.vue';
import AEdge from './AEdge.vue';

const props = withDefaults(defineProps<{ step?: number }>(), { step: 0 });
const s = computed(() => props.step);

const G = 120,
  C = 290; // lane centres
const halo = 'paint-order: stroke; stroke: var(--page); stroke-width: 5px';

type Lane = { id: 'gitlab' | 'confluence'; y: number; name: string };
const lanes: Lane[] = [
  { id: 'gitlab', y: G, name: 'GitLab' },
  { id: 'confluence', y: C, name: 'Confluence' },
];

const failed = (l: Lane) => l.id === 'confluence' && s.value >= 2;
const importRunning = (l: Lane) => s.value === 1 || (l.id === 'gitlab' && s.value === 2);
const indexRunning = (l: Lane) => l.id === 'gitlab' && (s.value === 2 || s.value === 3);
const importStatus = (l: Lane) => {
  if (s.value === 0) return 'waits for 03:00 or 12:00 UTC';
  if (failed(l)) return 'ImportFailed: 1 email';
  if (s.value === 1) return 'running: changed pages to S3';
  return 'RequestSent';
};
const indexStatus = (l: Lane) => {
  if (l.id === 'confluence') return s.value >= 2 ? 'no request: nothing to index' : 'waits for an index request';
  if (s.value < 2) return 'waits for an index request';
  if (s.value === 2) return 'takes over the lock';
  if (s.value === 3) return 'ingestion job: gitlab data source';
  return 'Done: lock released';
};
const owner = (l: Lane) => {
  if (s.value === 1) return 'import#run';
  if (l.id === 'gitlab' && (s.value === 2 || s.value === 3)) return 'index#run';
  return 'no holder';
};
const lockChanged = (l: Lane) => s.value === 1 || (l.id === 'gitlab' ? s.value === 2 || s.value === 4 : s.value === 2);
const captions = [
  'GitLab and Confluence each have their own schedule, executions and Source lock',
  'At 03:00 both imports start at the same time',
  'Confluence fails and releases its lock; GitLab carries on and sends its request',
  'GitLab indexes its own data source; Confluence is not involved',
  'GitLab releases its lock; Confluence tries again at 12:00',
];
</script>

<template>
  <AnimStage class="import-aws" :step="s" :w="960" :h="430" :caption="captions">
    <!-- AWS Cloud group -->
    <rect x="4" y="4" width="952" height="422" fill="none" stroke="var(--slate)" stroke-width="2" />
    <image href="/aws-icons/AWSCloudlogo.svg" x="4" y="4" width="30" height="30" />
    <text x="42" y="25" font-weight="700" style="font-size: 16px">AWS Cloud (eu-west-1)</text>

    <g v-for="l in lanes" :key="l.id">
      <!-- lane label -->
      <text x="20" :y="l.y - 58" font-weight="800" style="font-size: 16px">{{ l.name }}</text>

      <!-- its own schedule -->
      <image href="/aws-icons/AmazonEventBridgeScheduler.svg" x="40" :y="l.y - 30" width="36" height="36" />
      <text x="58" :y="l.y + 24" text-anchor="middle" font-weight="700" :style="`font-size: 14px; ${halo}`">EventBridge</text>
      <text x="58" :y="l.y + 40" text-anchor="middle" font-weight="700" :style="`font-size: 14px; ${halo}`">Scheduler</text>
      <AEdge :d="`M78,${l.y - 12} L126,${l.y - 12}`" kind="x" dashed :hi="1" :flow="1" />

      <!-- its own ImportSource execution -->
      <rect x="128" :y="l.y - 50" width="240" height="96" rx="10" fill="var(--card)"
        :stroke="failed(l) ? 'var(--amber)' : 'var(--exec)'" :stroke-width="importRunning(l) || failed(l) ? 3.5 : 2" stroke-dasharray="8 5" class="anim-fade" />
      <image href="/aws-icons/AWSStepFunctions.svg" x="138" :y="l.y - 42" width="26" height="26" />
      <text x="172" :y="l.y - 30" font-weight="700" style="font-size: 15px">ImportSource execution</text>
      <text x="172" :y="l.y - 13" font-weight="600" style="font-size: 14px; fill: var(--muted)">source = {{ l.id }}</text>
      <text x="140" :y="l.y + 22" font-weight="700" class="anim-fade"
        :style="{ fontSize: '14px', fill: failed(l) ? 'var(--amber)' : 'var(--text)' }">{{ importStatus(l) }}</text>

      <!-- its own IndexSource execution -->
      <g class="anim-fade" :opacity="failed(l) ? 0.45 : 1">
        <rect x="520" :y="l.y - 50" width="250" height="96" rx="10" fill="var(--card)" stroke="var(--exec)"
          :stroke-width="indexRunning(l) ? 3.5 : 2" stroke-dasharray="8 5" class="anim-fade" />
        <image href="/aws-icons/AWSStepFunctions.svg" x="530" :y="l.y - 42" width="26" height="26" />
        <text x="564" :y="l.y - 30" font-weight="700" style="font-size: 15px">IndexSource execution</text>
        <text x="564" :y="l.y - 13" font-weight="600" style="font-size: 14px; fill: var(--muted)">source = {{ l.id }}</text>
        <text x="532" :y="l.y + 22" font-weight="700" style="font-size: 14px">{{ indexStatus(l) }}</text>
      </g>
    </g>

    <!-- 1 SQS queue: 1 index request per source; the consumer starts that source's IndexSource -->
    <image href="/aws-icons/AmazonSimpleQueueService.svg" x="424" y="185" width="36" height="36" />
    <text x="416" y="200" text-anchor="end" font-weight="700" :style="`font-size: 14px; ${halo}`">Amazon SQS</text>
    <text x="416" y="216" text-anchor="end" font-weight="600" :style="`font-size: 14px; fill: var(--muted); ${halo}`">1 request</text>
    <text x="416" y="232" text-anchor="end" font-weight="600" :style="`font-size: 14px; fill: var(--muted); ${halo}`">per source</text>
    <AEdge :d="`M368,${G} L442,${G} L442,183`" kind="x" dashed :hi="2" :flow="2" />
    <AEdge :d="`M462,197 L490,197 L490,${G} L518,${G}`" kind="x" dashed :hi="2" :flow="2" label="starts" :lx="474" :ly="108" anchor="middle" :size="13" />
    <AEdge :d="`M368,${C} L442,${C} L442,223`" kind="x" dashed :dim="[2, 3, 4]" />
    <AEdge :d="`M462,211 L490,211 L490,${C} L518,${C}`" kind="x" dashed :dim="[2, 3, 4]" />

    <!-- 1 Knowledge Base, 2 S3 data sources -->
    <image href="/aws-icons/AmazonBedrock.svg" x="845" y="185" width="40" height="40" />
    <text x="865" y="244" text-anchor="middle" font-weight="700" :style="`font-size: 14px; ${halo}`">Amazon Bedrock</text>
    <text x="865" y="260" text-anchor="middle" font-weight="700" :style="`font-size: 14px; ${halo}`">Knowledge Bases</text>
    <text x="865" y="277" text-anchor="middle" font-weight="600" :style="`font-size: 14px; fill: var(--muted); ${halo}`">1 Knowledge Base,</text>
    <text x="865" y="293" text-anchor="middle" font-weight="600" :style="`font-size: 14px; fill: var(--muted); ${halo}`">2 data sources</text>
    <AEdge :d="`M770,${G} L800,${G} L800,198 L843,198`" kind="p" :hi="3" :flow="3" label="ingestion job" :lx="806" :ly="160" anchor="start" :size="13" />
    <AEdge :d="`M770,${C} L800,${C} L800,214 L843,214`" kind="p" :dim="[2, 3, 4]" />

    <!-- the Source lock rows: 1 per source in 1 DynamoDB table -->
    <image href="/aws-icons/AmazonDynamoDB.svg" x="20" y="366" width="36" height="36" />
    <text x="64" y="380" font-weight="700" style="font-size: 15px">Amazon DynamoDB</text>
    <text x="64" y="398" font-weight="600" style="font-size: 14px; fill: var(--muted)">1 Source lock row per source</text>
    <g v-for="(l, i) in lanes" :key="'lock' + l.id">
      <rect :x="300 + i * 300" y="364" width="280" height="42" rx="8" fill="var(--card)" stroke="var(--slate)"
        :stroke-width="lockChanged(l) ? 4 : 2" class="anim-fade" />
      <text :x="314 + i * 300" y="390" font-weight="700" style="font-size: 15px">lock#{{ l.id }}:<tspan dx="6" font-weight="600" style="fill: var(--muted)">{{ owner(l) }}</tspan></text>
    </g>
  </AnimStage>
</template>

<style>
/* AWS pink marks an execution (same tokens as ImportWalk.vue). */
.import-aws { --exec: #c2185b; --tint-pink: #fde7f1; }
html.dark .import-aws { --exec: #f48fb8; --tint-pink: #3a1426; }
</style>
