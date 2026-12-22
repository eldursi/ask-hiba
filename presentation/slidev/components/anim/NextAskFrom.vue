<script setup lang="ts">
// What's next (1 of 3): enabling MCP through AgentCore Gateway. Every way in calls the same HIBA API
// (API Gateway POST /query -> the Query Lambda), so each answer keeps the same checks.
// Steps: 0 the API alone · 1 today's 2 routes (Backstage plugin, agent skill), straight to the API ·
// 2 option: Amazon Bedrock AgentCore Gateway as our MCP server in front of POST /query, with coding agents ·
// 3 option: Slackbot, through Slack's MCP client · 4 option: a Copilot Studio agent with our MCP tool, used in
// Teams or Microsoft 365 Copilot. It plays on its own (useAutoStep, 1 step every 15 s); print shows step 4.
// AWS services use the official icons (public/aws-icons/; no AgentCore icon is in the repo, so the gateway uses
// the Amazon Bedrock icon with the full service name); products outside AWS use a neutral NGlyph and their
// name as text, never a brand logo. Dashed = an option, nothing built.
import AnimStage from './AnimStage.vue';
import AEdge from './AEdge.vue';
import AToken from './AToken.vue';
import NGlyph, { type Glyph } from './NGlyph.vue';
import { useAutoStep } from './useAutoStep';

const LAST = 4;
const s = useAutoStep(LAST, 15000);

const halo = 'paint-order: stroke; stroke: var(--page); stroke-width: 5px';
// The AWS Cloud group in the middle.
const AX1 = 290,
  AX2 = 680,
  AY1 = 30,
  AY2 = 380;
const IY = 160; // the API row
const APIGW = 385,
  LAMBDA = 505;
const GX = 560,
  GY = 290; // the gateway

type C = {
  id: string;
  at: number;
  x1: number;
  x2: number;
  y: number;
  glyph: Glyph;
  name: string;
  sub: string[];
  today: boolean;
  d: string;
};
const cards: C[] = [
  {
    id: 'backstage',
    at: 1,
    x1: 14,
    x2: 256,
    y: 110,
    glyph: 'browser',
    name: 'Backstage',
    sub: ['the HIBA', 'plugin'],
    today: true,
    d: `M258,110 C290,110 300,152 ${APIGW - 28},156`,
  },
  {
    id: 'skill',
    at: 1,
    x1: 14,
    x2: 256,
    y: 250,
    glyph: 'terminal',
    name: 'Agent skill',
    sub: ['ask-hiba,', 'in a coding agent'],
    today: true,
    d: `M258,250 C292,250 300,172 ${APIGW - 28},166`,
  },
  {
    id: 'agents',
    at: 2,
    x1: 714,
    x2: 954,
    y: 110,
    glyph: 'mcp',
    name: 'Coding agents',
    sub: ['Cursor, Kiro or', 'any MCP agent'],
    today: false,
    d: `M712,110 C640,110 650,276 ${GX + 30},282`,
  },
  {
    id: 'slack',
    at: 3,
    x1: 714,
    x2: 954,
    y: 230,
    glyph: 'chat',
    name: 'Slackbot',
    sub: ["through Slack's", 'own MCP client'],
    today: false,
    d: `M712,230 C650,230 650,288 ${GX + 30},290`,
  },
  {
    id: 'copilot',
    at: 4,
    x1: 714,
    x2: 954,
    y: 340,
    glyph: 'chats',
    name: 'Copilot Studio agent',
    sub: ['in Teams or', 'Microsoft 365 Copilot'],
    today: false,
    d: `M712,340 C650,340 650,302 ${GX + 30},298`,
  },
];
const H2 = 44; // half a card's height
const shown = (c: C) => s.value >= c.at;
const lit = (c: C) => s.value === c.at;
// Each new route moves on its own step; on the last step every route moves.
const fl = (c: C) => [c.at, LAST];
// The gateway into the API: 1 call, POST /query.
const GW_EDGE = `M${GX - 28},${GY} H${APIGW} V${IY + 28}`;

const captions = [
  'Every answer comes from 1 API, with the same checks',
  'Today: Backstage and the agent skill call the API directly',
  'Option: AgentCore Gateway as our MCP server, in front of the same API',
  'Option: Slackbot uses the same MCP server',
  '1 MCP server, many places to ask; the same checks on every answer',
];
</script>

<template>
  <AnimStage :step="s" :w="968" :h="392" :caption="captions">
    <!-- the AWS Cloud group -->
    <rect :x="AX1" :y="AY1" :width="AX2 - AX1" :height="AY2 - AY1" fill="none" stroke="var(--slate)" stroke-width="2" />
    <image href="/aws-icons/AWSCloudlogo.svg" :x="AX1" :y="AY1" width="30" height="30" />
    <text :x="AX1 + 38" :y="AY1 + 21" font-weight="700" style="font-size: 15px">AWS Cloud (eu-west-1)</text>
    <text :x="(APIGW + LAMBDA) / 2" :y="AY1 + 56" text-anchor="middle" font-weight="800" style="font-size: 20px; fill: var(--blue)">HIBA API</text>

    <!-- the API: API Gateway (labels above, so the gateway's arrow comes up clear) and the Query Lambda -->
    <image href="/aws-icons/AmazonAPIGateway.svg" :x="APIGW - 24" :y="IY - 24" width="48" height="48" />
    <image href="/aws-icons/AWSLambda.svg" :x="LAMBDA - 24" :y="IY - 24" width="48" height="48" />
    <path :d="`M${APIGW + 28},${IY} L${LAMBDA - 30},${IY}`" fill="none" stroke="var(--blue)" stroke-width="2" marker-end="url(#anim-arrow)" />
    <text :x="APIGW" :y="IY - 46" text-anchor="middle" font-weight="700" :style="`font-size: 15px; ${halo}`">Amazon API Gateway</text>
    <text :x="APIGW" :y="IY - 30" text-anchor="middle" font-weight="600" :style="`font-size: 14px; fill: var(--muted); ${halo}`">POST /query</text>
    <text :x="LAMBDA" :y="IY + 44" text-anchor="middle" font-weight="700" :style="`font-size: 15px; ${halo}`">AWS Lambda</text>
    <text :x="LAMBDA" :y="IY + 61" text-anchor="middle" font-weight="600" :style="`font-size: 14px; fill: var(--muted); ${halo}`">Query Lambda</text>

    <!-- the gateway: an option, so dashed; it calls the same POST /query -->
    <g class="anim-node" :class="{ 'is-hidden': s < 2 }" :opacity="s >= 2 ? 1 : 0">
      <rect :x="GX - 92" :y="GY - 36" width="184" height="124" rx="10" :fill="s === 2 ? 'var(--tint-blue)' : 'var(--card)'"
        stroke="var(--blue)" :stroke-width="s === 2 ? 3.5 : 2" stroke-dasharray="8 5" class="anim-fade" />
      <image href="/aws-icons/AmazonBedrock.svg" :x="GX - 24" :y="GY - 24" width="48" height="48" />
      <text :x="GX" :y="GY + 42" text-anchor="middle" font-weight="700" style="font-size: 15px">Amazon Bedrock</text>
      <text :x="GX" :y="GY + 59" text-anchor="middle" font-weight="700" style="font-size: 15px">AgentCore Gateway</text>
      <text :x="GX" :y="GY + 77" text-anchor="middle" font-weight="600" style="font-size: 14px; fill: var(--muted)">our MCP server</text>
    </g>
    <AEdge :d="GW_EDGE" kind="q" :at="2" :hi="2" :flow="[2, LAST]" />

    <!-- the routes in: an arrow per channel, drawn when its card appears -->
    <AEdge v-for="c in cards" :key="'e' + c.id" :d="c.d" kind="q" :at="c.at" :hi="c.at" :flow="fl(c)" />
    <AToken v-for="c in cards" :key="'t' + c.id" :d="c.d" :at="c.at" :until="c.at + 1" label="question" kind="q" :size="14" :ms="1100" vanish :hold="300" />

    <!-- the channels: solid card = today, dashed card = an option -->
    <g v-for="c in cards" :key="c.id" class="anim-node" :class="{ 'is-hidden': !shown(c) }" :opacity="shown(c) ? 1 : 0">
      <rect :x="c.x1" :y="c.y - H2" :width="c.x2 - c.x1" :height="2 * H2" rx="10" :fill="lit(c) ? 'var(--tint-blue)' : 'var(--card)'"
        stroke="var(--blue)" :stroke-width="lit(c) ? 3.5 : 2" :stroke-dasharray="c.today ? undefined : '8 5'" class="anim-fade" />
      <NGlyph :x="c.x1 + 34" :y="c.y" :type="c.glyph" kind="q" :size="42" :lit="lit(c)" />
      <text :x="c.x1 + 66" :y="c.y - 10" font-weight="700" style="font-size: 16px">{{ c.name }}</text>
      <text v-for="(l, i) in c.sub" :key="i" :x="c.x1 + 66" :y="c.y + 12 + i * 18" font-weight="600" style="font-size: 15px; fill: var(--muted)">{{ l }}</text>
      <!-- tag on the top edge: today or option, so the difference is not only the dashed line -->
      <rect :x="c.x2 - 76" :y="c.y - H2 - 12" width="64" height="24" rx="12" fill="var(--card)"
        :stroke="c.today ? 'var(--slate)' : 'var(--blue)'" stroke-width="2" :stroke-dasharray="c.today ? undefined : '5 3'" />
      <text :x="c.x2 - 44" :y="c.y - H2 + 5" text-anchor="middle" font-weight="800"
        :style="`font-size: 14px; fill: ${c.today ? 'var(--slate)' : 'var(--blue)'}`">{{ c.today ? 'today' : 'option' }}</text>
    </g>
  </AnimStage>
</template>
