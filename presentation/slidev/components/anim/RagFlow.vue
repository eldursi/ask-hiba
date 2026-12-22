<script setup lang="ts">
// Walkthrough: RAG in 4 stages, after the owner's reference picture (a flow grouped as Retrieval, Augmented,
// Generation) and Gao et al. 2023 (naive RAG: indexing, retrieval, generation). Top row: indexing, ahead of time.
// Bottom row: every question. The 2 embedding models sit one above the other: it is the same model.
// Steps: 0 the 4 stage frames · 1 indexing · 2 the question, same embedding model · 3 retrieval ·
// 4 augmentation · 5 generation · 6 the whole flow, every arrow moving.
import { computed } from 'vue';
import AnimStage from './AnimStage.vue';
import ANode from './ANode.vue';
import AEdge from './AEdge.vue';
import AToken from './AToken.vue';

const props = withDefaults(defineProps<{ step?: number }>(), { step: 0 });
const s = computed(() => props.step);

const TI = 112,
  TQ = 310; // row centres: indexing, question
const LY = 374; // arrow labels under the question row
// The stage frames on the question row; the current one is tinted.
const frames = [
  { t: 'Retrieval', x: 360, w: 170, at: 3 },
  { t: 'Augmented', x: 537, w: 176, at: 4 },
  { t: 'Generation', x: 726, w: 231, at: 5 },
];
// Each arrow keeps moving on its own step and again on the last step.
const fl = (at: number) => [at, 6];
const DIM = [2, 3, 4, 5]; // the indexing row fades back while a question runs
// Step 3: a small similarity-search picture above the vector store: the question vector and its nearest chunks.
const QP = [426, 199];
const near = [
  [406, 187],
  [452, 191],
  [434, 218],
];
const far = [
  [396, 216],
  [464, 216],
  [466, 182],
  [414, 219],
  [393, 199],
];

const captions = [
  'RAG in 4 stages: indexing ahead of time, then 3 for every question',
  'Indexing: split the documents into chunks, embed each chunk, store the vectors',
  'A question goes through the same embedding model',
  'Retrieval: a similarity search finds the chunks nearest the question vector',
  'Augmented: the chunks go into the prompt as text, with the question',
  'Generation: the LLM writes the response from that prompt',
  'Indexing fills the vector store; every question reads from it',
];
</script>

<template>
  <AnimStage :step="s" :w="960" :h="452" :caption="captions">
    <!-- indexing frame -->
    <g class="anim-fade" :opacity="DIM.includes(s) ? 0.35 : 1">
      <rect x="4" y="62" width="526" height="100" rx="14" :fill="s === 1 ? 'var(--tint-green)' : 'none'" stroke="var(--green)"
        stroke-width="2" stroke-dasharray="8 6" class="anim-fade" />
      <text x="16" y="50" font-weight="800" style="font-size: 19px; fill: var(--green)">Indexing <tspan font-weight="500" style="fill: var(--muted)">(ahead of time)</tspan></text>
    </g>
    <!-- question-row stage frames -->
    <g v-for="f in frames" :key="f.t">
      <rect :x="f.x" y="256" :width="f.w" height="102" rx="14" :fill="s === f.at ? 'var(--tint-blue)' : 'none'" stroke="var(--blue)"
        :stroke-width="s === f.at ? 3 : 2" stroke-dasharray="8 6" class="anim-fade" />
      <text :x="f.x + 4" y="244" font-weight="800" style="font-size: 19px; fill: var(--blue)">{{ f.t }}</text>
    </g>

    <!-- 1 indexing: documents -> embedding model -> vector store -->
    <ANode :x="80" :y="TI" :w="140" :h="64" label="Documents" sub="split into chunks" kind="p" :at="1" :hi="1" :dim="DIM" :size="17" />
    <AEdge :d="`M150,${TI} L172,${TI}`" kind="p" dashed :at="1" :flow="fl(1)" :dim="DIM" />
    <ANode :x="262" :y="TI" :w="176" :h="64" label="Embedding model" sub="chunk → vector" kind="p" :at="1" :hi="1" :dim="DIM" :size="17" />
    <AEdge :d="`M350,${TI} L490,${TI} L490,272`" kind="p" dashed :at="1" :flow="fl(1)" :dim="DIM" label="chunk vectors" :lx="420" :ly="TI - 10" :size="14" />
    <ANode :x="445" :y="TQ" :w="150" :h="72" label="Vector store" :sub="s === 3 ? 'similarity search' : 'index + metadata'" kind="p" :at="1" :hi="[1, 3]" :size="17" />
    <AToken :d="`M80,${TI} L262,${TI}`" :at="1" :until="2" label="chunk" kind="p" :ms="900" :size="14" vanish />
    <AToken :d="`M262,${TI} L490,${TI} L490,${TQ - 4}`" :at="1" :until="2" label="vectors" kind="p" :ms="1100" :delay="900" :size="14" vanish />

    <!-- 2 the question, through the same embedding model -->
    <ANode :x="72" :y="TQ" :w="124" :h="72" label="Question" sub="plain words" kind="q" :at="2" :hi="2" :size="17" />
    <AEdge :d="`M134,${TQ} L172,${TQ}`" kind="q" dashed :at="2" :flow="fl(2)" label="question" :lx="153" :ly="LY" :size="14" />
    <ANode :x="262" :y="TQ" :w="176" :h="72" label="Embedding model" sub="question → vector" kind="q" :at="2" :hi="2" :size="17" />
    <AEdge :d="`M262,146 L262,272`" kind="r" dashed :at="2" :hi="2" label="same model" :lx="272" :ly="214" anchor="start" :size="16" />
    <AToken :d="`M72,${TQ} L262,${TQ}`" :at="2" :until="3" label="question" kind="q" :ms="900" :size="14" vanish />

    <!-- 3 retrieval: a light picture of the similarity search; the embedding slides explain it -->
    <g class="anim-fade" :opacity="s >= 3 ? (s === 3 || s === 6 ? 1 : 0.45) : 0">
      <rect x="384" y="172" width="96" height="56" rx="8" :fill="s === 3 ? 'var(--tint-blue)' : 'var(--card)'" stroke="var(--blue)" stroke-width="2" class="anim-fade" />
      <path d="M474,228 L474,272" stroke="var(--blue)" stroke-width="2" stroke-dasharray="4 4" fill="none" />
      <circle v-for="m in far" :key="`${m[0]}-${m[1]}`" :cx="m[0]" :cy="m[1]" r="3.5" fill="none" stroke="var(--green)" stroke-width="1.5" />
      <path v-for="n in near" :key="`l${n[0]}`" :d="`M${QP[0]},${QP[1]} L${n[0]},${n[1]}`" stroke="var(--blue)" stroke-width="2" fill="none" />
      <circle v-for="n in near" :key="`n${n[0]}`" :cx="n[0]" :cy="n[1]" r="5" fill="var(--green)" />
      <circle :cx="QP[0]" :cy="QP[1]" r="6" fill="var(--blue)" />
    </g>
    <AEdge :d="`M350,${TQ} L368,${TQ}`" kind="q" dashed :at="3" :flow="fl(3)" label="query vector" :lx="335" :ly="LY" :size="14" />
    <AToken :d="`M262,${TQ} L445,${TQ}`" :at="3" :until="4" label="vector" kind="q" :ms="900" :size="14" vanish />

    <!-- 4 augmented: the top K chunks and the question become 1 prompt -->
    <AEdge :d="`M520,${TQ} L543,${TQ}`" kind="q" dashed :at="4" :flow="fl(4)" label="top K chunks" :lx="532" :ly="LY" :size="14" />
    <AEdge :d="`M72,346 L72,424 L625,424 L625,348`" kind="q" dashed :at="4" :flow="fl(4)" label="the question, as text" :lx="340" :ly="444" :size="14" />
    <g class="anim-node" :class="{ 'is-hidden': s < 4 }" :opacity="s >= 4 ? 1 : 0">
      <rect x="545" y="274" width="160" height="72" rx="10" :fill="s === 4 ? 'var(--tint-blue)' : 'var(--card)'" stroke="var(--blue)"
        :stroke-width="s === 4 ? 4 : 2" class="anim-fade" />
      <text x="625" y="296" text-anchor="middle" font-weight="750" style="font-size: 17px">Prompt</text>
      <text x="625" y="316" text-anchor="middle" style="font-size: 14px; fill: var(--muted)">instructions + question</text>
      <text x="625" y="334" text-anchor="middle" style="font-size: 14px; fill: var(--muted)">+ top K chunks</text>
    </g>
    <AToken :d="`M445,${TQ} L625,${TQ}`" :at="4" :until="5" label="chunks" kind="p" :ms="900" :size="14" vanish />
    <AToken :d="`M72,346 L72,424 L625,424 L625,350`" :at="4" :until="5" label="question" kind="q" :ms="1300" :size="14" vanish />

    <!-- 5 generation -->
    <AEdge :d="`M705,${TQ} L735,${TQ}`" kind="q" dashed :at="5" :flow="fl(5)" label="augmented prompt" :lx="722" :ly="LY" :size="14" />
    <ANode :x="780" :y="TQ" :w="86" :h="72" label="LLM" sub="writes" kind="q" :at="5" :hi="5" :size="17" />
    <AEdge :d="`M823,${TQ} L844,${TQ}`" kind="q" dashed :at="5" :flow="fl(5)" />
    <ANode :x="898" :y="TQ" :w="104" :h="72" label="Response" sub="with sources" kind="q" :at="5" :hi="[5, 6]" :size="17" />
    <AToken :d="`M625,${TQ} L780,${TQ}`" :at="5" :until="6" label="prompt" kind="q" :ms="900" :size="14" vanish />
    <AToken :d="`M780,${TQ} L898,${TQ}`" :at="5" :until="6" label="answer" kind="q" :ms="800" :delay="900" :size="14" vanish />
  </AnimStage>
</template>
