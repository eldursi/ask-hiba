<script setup lang="ts">
// The failure endings of 1 ImportSource execution, AWS diagram style. Checked against the synthesized
// ImportSource definition (cdk synth with both sources configured; infra/constructs/import-source-construct.ts):
//   ImportProjectsOrSpaces catch -> MarkDraining; CleanupRemovedContent catch -> MarkDraining;
//   ImportSafe? (a child returned unsafe) -> MarkDraining; ImportResult? (a deferred cleanup, CleanupDeferred) -> MarkDraining;
//   MarkDraining (dynamodb:updateItem, SET draining: every later owner check is refused, so a late importer
//   call cannot write) -> DrainBeforeRelease (Wait drainWait = 960 s = 16 min, longer than the 15-minute
//   importer Lambda timeout) -> Release (dynamodb:deleteItem) -> NotifyFailure (sns:publish to OpsAlerts,
//   subject "RAG sync: import failed") -> ImportFailed.
//   AcquireImport catch, SendIndexRequest catch and the ImportResult? default (nothing usable, for example
//   no space could be listed): no importer call can still run -> Release at once.
// Task states show the icon of the service they call (AStateNode): MarkDraining and Release call DynamoDB,
// NotifyFailure calls SNS. DrainBeforeRelease is a Wait state: no icon.
// It plays on its own when the slide is shown (useAutoStep); print and export show step 3.
// Steps: 0 the 2 ways in · 1 an importer may still run: mark the lock, wait 16 minutes · 2 delete the lock,
// email, ImportFailed · 3 no importer running: delete the lock at once, then the email.
import AnimStage from './AnimStage.vue';
import ANode from './ANode.vue';
import AStateNode from './AStateNode.vue';
import AEdge from './AEdge.vue';
import { useAutoStep } from './useAutoStep';
import { isHi, range, type Hi } from './step';

const s = useAutoStep(3, 5000);

type R = { id: string; x: number; y: number; icon: string; name: string; sub: string[]; hi: Hi };
const res: R[] = [
  { id: 'ddb', x: 762, y: 112, icon: 'AmazonDynamoDB', name: 'Amazon DynamoDB', sub: ['source lock'], hi: range(1, 3) },
  {
    id: 'sns',
    x: 762,
    y: 250,
    icon: 'AmazonSimpleNotificationService',
    name: 'Amazon SNS',
    sub: ['OpsAlerts topic email'],
    hi: [2, 3],
  },
];
const halo = 'paint-order: stroke; stroke: var(--page); stroke-width: 5px';
const captions = [
  'A failed import ends in 1 of 2 ways',
  'An importer may still run: mark the lock, then wait 16 minutes',
  'Then delete the lock, send 1 email and end as ImportFailed',
  'No importer running: delete the lock at once. Both ways send 1 email',
];
</script>

<template>
  <AnimStage class="import-aws" :step="s" :w="960" :h="334" :caption="captions">
    <!-- AWS Cloud group -->
    <rect x="4" y="4" width="952" height="326" fill="none" stroke="var(--slate)" stroke-width="2" />
    <image href="/aws-icons/AWSCloudlogo.svg" x="4" y="4" width="30" height="30" />
    <text x="42" y="25" font-weight="700" style="font-size: 16px">AWS Cloud (eu-west-1)</text>

    <!-- 1 ImportSource execution -->
    <rect x="14" y="44" width="690" height="276" rx="10" fill="none" stroke="var(--exec)" stroke-width="2" stroke-dasharray="8 5" />
    <image href="/aws-icons/AWSStepFunctions.svg" x="24" y="50" width="26" height="26" />
    <text x="58" y="68" font-weight="700" style="font-size: 15px">AWS Step Functions: ImportSource<tspan font-weight="600" style="fill: var(--muted)">, the failure states</tspan></text>

    <!-- way 1: an importer call may still be running -->
    <ANode :x="125" :y="130" :w="210" :h="60" label="Importer may still run" sub="a space or cleanup failed" kind="r" dashed :size="15" :hi="1" />
    <AEdge d="M230,130 L243,130" kind="r" dashed :hi="1" />
    <AStateNode :x="320" :y="130" :w="150" :h="48" label="MarkDraining" sub="mark the lock" icon="AmazonDynamoDB" kind="r" :hi="1" />
    <AEdge d="M395,130 L418,130" kind="r" dashed :hi="1" />
    <ANode :x="520" :y="130" :w="200" :h="48" label="DrainBeforeRelease" sub="wait 16 minutes" kind="r" :size="15" :hi="1" />
    <AEdge d="M320,106 L320,98 L740,98" kind="r" dashed :hi="1" :flow="1" label="mark lock" :lx="620" :ly="92" :size="14" />
    <AEdge d="M520,154 L520,196 L300,196 L300,226" kind="r" dashed :hi="2" />

    <!-- way 2: every importer call has ended -->
    <ANode :x="125" :y="250" :w="210" :h="60" label="No importer running" sub="lock, listing or send failed" kind="x" dashed :size="15" :hi="3" />
    <AEdge d="M230,250 L253,250" kind="x" dashed :hi="3" :flow="3" />

    <!-- the shared end -->
    <AStateNode :x="320" :y="250" :w="130" :h="48" label="Release" sub="delete lock" icon="AmazonDynamoDB" kind="r" :hi="[2, 3]" />
    <AEdge d="M385,250 L400,250" kind="r" dashed :hi="[2, 3]" />
    <AStateNode :x="480" :y="250" :w="156" :h="48" label="NotifyFailure" sub="send 1 email" icon="AmazonSimpleNotificationService" kind="r" :hi="[2, 3]" />
    <AEdge d="M558,250 L573,250" kind="r" dashed :hi="[2, 3]" />
    <ANode :x="630" :y="250" :w="110" :h="48" label="ImportFailed" kind="r" hatch :size="15" :hi="[2, 3]" />
    <AEdge d="M340,226 L340,212 L722,212 L722,126 L740,126" kind="r" dashed :hi="[2, 3]" :flow="[2, 3]" label="delete" :lx="660" :ly="206" :size="14" />
    <AEdge d="M480,274 L480,300 L762,300 L762,272" kind="r" dashed :hi="[2, 3]" :flow="[2, 3]" label="publish" :lx="640" :ly="294" :size="14" />

    <!-- AWS resources: icon, official service name, our resource -->
    <g v-for="r in res" :key="r.id">
      <rect v-if="isHi(s, r.hi)" :x="r.x - 24" :y="r.y - 24" width="48" height="48" rx="7" fill="var(--tint-pink)" class="anim-fade" />
      <image :href="`/aws-icons/${r.icon}.svg`" :x="r.x - 20" :y="r.y - 20" width="40" height="40" />
      <text :x="r.x + 30" :y="r.y - 4" font-weight="700" :style="`font-size: 15px; ${halo}`">{{ r.name }}</text>
      <text v-for="(t, i) in r.sub" :key="i" :x="r.x + 30" :y="r.y + 14 + i * 17" font-weight="600" :style="`font-size: 14px; fill: var(--muted); ${halo}`">{{ t }}</text>
    </g>
  </AnimStage>
</template>

<style>
/* AWS pink marks an execution, as in docs/assets/diagrams/sync-import.svg (same tokens as ImportWalk.vue). */
.import-aws { --exec: #c2185b; --tint-pink: #fde7f1; }
html.dark .import-aws { --exec: #f48fb8; --tint-pink: #3a1426; }
</style>
