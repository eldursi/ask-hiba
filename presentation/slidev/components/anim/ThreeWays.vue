<script setup lang="ts">
// Walkthrough: how can we make internal information available to an LLM? The owner's order (talk-script.md):
// 0 option 1, documents in the context window · 1 option 2, an agent with search tools · 2 option 3, retrieve
// from a prepared index · 3 the chosen approach: RAG. An option's frame appears with its contents: no empty frames.
// RAG is named only on the last step, so the audience reaches it with the speaker.
// No answer path here runs an agentic loop (AGENTS.md rule 5, D-142).
import { computed } from 'vue';
import AnimStage from './AnimStage.vue';
import ANode from './ANode.vue';
import AEdge from './AEdge.vue';
import AToken from './AToken.vue';

const props = withDefaults(defineProps<{ step?: number }>(), { step: 0 });
const s = computed(() => props.step);

const A = 150,
  B = 460,
  C = 770;
const cols = [
  {
    x: A,
    at: 0,
    n: 'Option 1',
    t: 'Paste into the context',
    notes: [
      '+ simple for a few documents',
      '– many files, many repositories',
      '– the model sorts out what matters',
      '– cost grows with every question',
    ],
  },
  {
    x: B,
    at: 1,
    n: 'Option 2',
    t: 'An agent with search tools',
    notes: [
      '+ flexible',
      '– how will it search? which words?',
      '– it may or may not find it',
      '– repeated calls: cost, latency',
    ],
  },
  {
    x: C,
    at: 2,
    n: 'Option 3',
    t: 'Retrieve from an index',
    notes: [
      '+ finds documents you did not name',
      '+ 1 search per question',
      '+ answers can cite their source',
      '– the index must stay up to date',
    ],
  },
];
// Focus + context: the option being explained is at full strength; earlier ones fade back to 0.35.
// The last step lights the chosen option and fades the other 2.
const colOp = (x: number, at: number) => {
  if (s.value < at) return 0;
  if (s.value === 3) return x === C ? 1 : 0.35;
  return s.value === at ? 1 : 0.35;
};
const stag = (at: number, i: number) => ({ transitionDelay: s.value === at ? `${i * 60}ms` : '0ms' });

const captions = [
  'Option 1: put the documents straight into the context window',
  'Option 2: give an agent tools to search the documentation',
  'Option 3: retrieve the relevant chunks from a prepared index',
  'My chosen approach: option 3, retrieval-augmented generation (RAG)',
];
</script>

<template>
  <AnimStage :step="s" :w="920" :h="390" :caption="captions">
    <!-- the 3 options: each frame appears with its contents, on its own step -->
    <g v-for="c in cols" :key="c.t" class="anim-fade" :opacity="s >= c.at ? 1 : 0">
      <rect :x="c.x - 145" y="6" width="290" height="380" rx="14" :fill="s === 3 && c.x === C ? 'var(--tint-blue)' : 'none'"
        :stroke="s === 3 && c.x === C ? 'var(--blue)' : 'var(--line)'" :stroke-width="s === 3 && c.x === C ? 4 : 2" class="anim-fade" />
      <text :x="c.x" y="32" text-anchor="middle" font-weight="800" style="font-size: 16px; fill: var(--muted)">{{ c.n }}</text>
      <text :x="c.x" y="56" text-anchor="middle" font-weight="750" style="font-size: 18px">{{ c.t }}</text>
      <g class="anim-label" :opacity="colOp(c.x, c.at)">
        <text v-for="(n, i) in c.notes" :key="n" :x="c.x - 132" :y="314 + i * 20" style="font-size: 15px; fill: var(--muted)">{{ n }}</text>
      </g>
    </g>

    <!-- option 1: documents in the context window -->
    <g class="anim-fade" :opacity="colOp(A, 0)">
      <ANode :x="A" :y="110" :w="230" :h="48" label="You pick the documents" kind="r" :at="0" :style="stag(0, 0)" />
      <ANode :x="A" :y="190" :w="230" :h="48" label="Paste into the prompt" kind="x" :at="0" :style="stag(0, 1)" />
      <ANode :x="A" :y="266" :w="230" :h="44" label="LLM" kind="q" :at="0" :style="stag(0, 2)" />
      <AEdge :d="`M${A},134 L${A},164`" :at="0" />
      <AEdge :d="`M${A},214 L${A},242`" :at="0" :flow="0" />
      <AToken :d="`M${A},214 L${A},236`" :at="0" :until="1" label="all of it" kind="x" :ms="900" :size="15" />
    </g>

    <!-- option 2: an agent searches, reads and searches again -->
    <g class="anim-fade" :opacity="colOp(B, 1)">
      <ANode :x="B" :y="102" :w="180" :h="42" label="Agent + tools" kind="r" :at="1" :style="stag(1, 0)" />
      <ANode :x="B" :y="160" :w="180" :h="42" label="Search" kind="x" :at="1" :style="stag(1, 1)" />
      <ANode :x="B" :y="218" :w="180" :h="42" label="Read" kind="x" :at="1" :style="stag(1, 2)" />
      <ANode :x="B" :y="274" :w="180" :h="38" label="LLM" kind="q" :at="1" :style="stag(1, 3)" />
      <AEdge :d="`M${B},123 L${B},137`" :at="1" />
      <AEdge :d="`M${B},181 L${B},195`" :at="1" />
      <AEdge :d="`M${B},239 L${B},253`" :at="1" />
      <AEdge :d="`M${B + 90},218 C ${B + 124},218 ${B + 124},160 ${B + 92},160`" kind="r" :at="1" :flow="1" label="again?" :lx="B + 118" :ly="191" :size="15" />
    </g>

    <!-- option 3: retrieve from a prepared index -->
    <g class="anim-fade" :opacity="colOp(C, 2)">
      <ANode :x="C" :y="110" :w="230" :h="48" label="Index, prepared ahead" kind="p" :at="2" :style="stag(2, 0)" />
      <ANode :x="C" :y="190" :w="230" :h="48" label="Retrieve chunks" kind="q" :at="2" :style="stag(2, 1)" />
      <ANode :x="C" :y="266" :w="230" :h="44" label="LLM" kind="q" :at="2" :style="stag(2, 2)" />
      <AEdge :d="`M${C},134 L${C},164`" kind="p" :at="2" />
      <AEdge :d="`M${C},214 L${C},242`" kind="q" :at="2" :flow="2" />
      <AToken :d="`M${C},214 L${C},236`" :at="2" :until="3" label="relevant only" kind="q" :ms="900" :size="15" />
    </g>
    <text class="anim-fade" :opacity="s === 3 ? 1 : 0" :x="C" y="80" text-anchor="middle" font-weight="800" style="font-size: 16px; fill: var(--blue)">✓ my choice: RAG</text>
  </AnimStage>
</template>
