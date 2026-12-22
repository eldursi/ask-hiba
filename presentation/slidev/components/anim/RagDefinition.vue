<script setup lang="ts">
// Walkthrough: what retrieval-augmented generation means, word by word, before any mechanics.
// Sources: Lewis et al. 2020 (arXiv 2005.11401, the term); AWS "What is RAG?" (definition, augment step);
// Gao et al. 2023 (arXiv 2312.10997, naive RAG: indexing, retrieval, generation).
// Steps: 0 the term · 1 retrieval · 2 augmented · 3 generation · 4 the definition and what it gives us.
import { computed } from 'vue';
import AnimStage from './AnimStage.vue';
import { stroke, tint, type Kind } from './step';

const props = withDefaults(defineProps<{ step?: number }>(), { step: 0 });
const s = computed(() => props.step);

const words: { w: string; at: number; k: Kind; what: string; how: string }[] = [
  {
    w: 'Retrieval',
    at: 1,
    k: 'p',
    what: 'Find the chunks that match the question',
    how: 'in a knowledge source outside the model',
  },
  { w: 'Augmented', at: 2, k: 'x', what: 'Add those chunks to the prompt', how: 'together with the question' },
  { w: 'Generation', at: 3, k: 'q', what: 'The LLM writes the answer', how: 'from the chunks it was given' },
];
const X = (i: number) => 160 + i * 290;
const gives = ['knowledge beyond its training', 'kept current, no retraining', 'answers that name sources'];

const captions = [
  'Retrieval-augmented generation: 3 words, 3 steps',
  'Retrieval: find the relevant chunks',
  'Augmented: put them in the prompt with the question',
  'Generation: the model answers from them',
  '', // step 4: the definition on the slide says it; no caption (owner, 2026-12-03)
];
</script>

<template>
  <AnimStage :step="s" :w="900" :h="400" :caption="captions">
    <!-- the 3 words, each a box that fills in on its step -->
    <g v-for="(d, i) in words" :key="d.w">
      <rect :x="X(i) - 130" y="20" width="260" height="190" rx="14" :fill="s === d.at ? tint(d.k) : 'var(--card)'"
        :stroke="stroke(d.k)" :stroke-width="s === d.at ? 4 : 2" :stroke-dasharray="s >= d.at ? undefined : '7 6'" class="anim-fade" />
      <text :x="X(i)" y="62" text-anchor="middle" font-weight="800" :style="{ fontSize: '26px', fill: stroke(d.k) }">{{ d.w }}</text>
      <g class="anim-fade" :opacity="s >= d.at ? 1 : 0">
        <foreignObject :x="X(i) - 112" y="82" width="224" height="120">
          <div class="rd-what">{{ d.what }}</div>
          <div class="rd-how">{{ d.how }}</div>
        </foreignObject>
      </g>
      <path v-if="i < 2" :d="`M${X(i) + 134},115 L${X(i) + 152},115`" fill="none" stroke="var(--slate)" stroke-width="2.5"
        marker-end="url(#anim-arrow)" class="anim-fade" :opacity="s > d.at ? 1 : 0" />
    </g>

    <!-- the definition and what it gives us -->
    <g class="anim-fade" :opacity="s >= 4 ? 1 : 0">
      <foreignObject x="20" y="232" width="860" height="80">
        <div class="rd-def">RAG lets a language model answer from your own documents: it first finds the chunks
          that match the question, then writes its answer from them.</div>
      </foreignObject>
      <g v-for="(g, i) in gives" :key="g" class="anim-fade" :style="{ transitionDelay: s === 4 ? `${400 + i * 150}ms` : '0ms' }">
        <text :x="X(i)" y="362" text-anchor="middle" font-weight="650" style="font-size: 16px"><tspan font-weight="900" style="fill: var(--green)">✓ </tspan>{{ g }}</text>
      </g>
    </g>
  </AnimStage>
</template>

<style>
.rd-what { font-size: 19px; font-weight: 700; line-height: 1.25; text-align: center; color: var(--text); }
.rd-how { font-size: 16px; line-height: 1.3; text-align: center; color: var(--muted); margin-top: 8px; }
.rd-def { font-size: 21px; font-weight: 600; line-height: 1.4; color: var(--text); text-align: center; }
</style>
