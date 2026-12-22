<script setup lang="ts">
// Walkthrough: RAG at question time, as 1 loop, after the owner's reference pictures (a laptop, the question as
// numbers, a vector store, an LLM box, handwritten notes). Generic "LLM": no vendor logos. Same level of detail
// as RagFlow; this is the recap before the AWS architecture.
// Steps: 0 a person asks a question · 1 the question becomes numbers · 2 similarity search in the vector store ·
// 3 the best chunks go into the prompt, with the question · 4 the LLM writes the answer · 5 the answer goes back.
import { computed } from 'vue';
import AnimStage from './AnimStage.vue';
import ANode from './ANode.vue';
import AEdge from './AEdge.vue';
import AToken from './AToken.vue';

const props = withDefaults(defineProps<{ step?: number }>(), { step: 0 });
const s = computed(() => props.step);

const LAST = 5;
const TOP = 112,
  BOT = 336; // row centres
const LAP = 120,
  MID = 430,
  RIGHT = 790; // column centres
// Each arrow moves on its own step and again on the last step, when the whole loop runs.
const fl = (at: number) => [at, LAST];
// An annotation is full strength on its own step and the last step, softer once the walkthrough moves on.
const note = (at: number) => (s.value < at ? 0 : s.value === at || s.value === LAST ? 1 : 0.55);

const notes = [
  { at: 0, x: LAP, y: 26, lines: ['you ask a question'], anchor: 'middle', a: '' },
  {
    at: 1,
    x: MID,
    y: 28,
    lines: ['turns the question into numbers'],
    anchor: 'middle',
    a: `M${MID - 30},36 C${MID - 40},44 ${MID - 40},48 ${MID - 34},56`,
  },
  {
    at: 2,
    x: RIGHT,
    y: 22,
    lines: ['finds the chunks nearest in meaning'],
    anchor: 'middle',
    a: `M${RIGHT + 60},30 C${RIGHT + 72},36 ${RIGHT + 74},40 ${RIGHT + 68},50`,
  },
  { at: 3, x: 806, y: 192, lines: ['the best chunks', 'go into the prompt,', 'with the question'], a: '' },
  {
    at: 4,
    x: MID,
    y: 418,
    lines: ['writes the answer from those chunks'],
    anchor: 'middle',
    a: `M${MID - 150},406 C${MID - 160},398 ${MID - 140},386 ${MID - 100},382`,
  },
  { at: 5, x: 138, y: 236, lines: ['the answer comes back,', 'with its sources'], a: '' },
] as { at: number; x: number; y: number; lines: string[]; anchor?: 'middle'; a: string }[];
</script>

<template>
  <AnimStage :step="s" :w="960" :h="440">
    <!-- the laptop: the question on screen, then the answer -->
    <g class="anim-fade">
      <rect :x="LAP - 92" y="40" width="184" height="124" rx="10" fill="var(--card)"
        :stroke="s === 0 || s === LAST ? 'var(--blue)' : 'var(--slate)'" :stroke-width="s === 0 || s === LAST ? 3.5 : 2.5" class="anim-fade" />
      <path :d="`M${LAP - 104},170 L${LAP + 104},170 L${LAP + 118},184 L${LAP - 118},184 z`" fill="var(--card)" stroke="var(--slate)" stroke-width="2.5" stroke-linejoin="round" />
      <rect :x="LAP - 80" y="50" width="160" height="54" rx="8" fill="var(--tint-blue)" stroke="var(--blue)" stroke-width="1.5" />
      <text :x="LAP - 70" y="72" font-weight="650" style="font-size: 15px">What payment types</text>
      <text :x="LAP - 70" y="93" font-weight="650" style="font-size: 15px">do we offer?</text>
      <g class="anim-fade" :opacity="s >= LAST ? 1 : 0">
        <rect :x="LAP - 80" y="112" width="160" height="44" rx="8" fill="var(--tint-green)" stroke="var(--green)" stroke-width="1.5" />
        <text :x="LAP - 70" y="131" style="font-size: 14px">PayPal, Visa, Apple…</text>
        <text :x="LAP - 70" y="149" font-weight="700" style="font-size: 14px; fill: var(--green)">[1] [2] [3]</text>
      </g>
    </g>

    <!-- 1 the question becomes numbers -->
    <AEdge :d="`M${LAP + 98},${TOP} L${MID - 114},${TOP}`" kind="q" dashed :at="1" :flow="fl(1)" />
    <ANode :x="MID" :y="TOP" :w="220" :h="96" label="" kind="q" :at="1" :hi="1" :size="17">
      <text :x="MID" :y="TOP - 16" text-anchor="middle" font-weight="700" style="font-size: 17px">Embedding model</text>
      <text :x="MID" :y="TOP + 12" text-anchor="middle" font-weight="650" style="font-size: 16px; font-variant-numeric: tabular-nums">[0.031, −0.118, 0.072, …]</text>
      <text :x="MID" :y="TOP + 34" text-anchor="middle" style="font-size: 14px; fill: var(--muted)">1,024 numbers</text>
    </ANode>
    <AToken :d="`M${LAP},${TOP} L${MID},${TOP}`" :at="1" :until="2" label="question" kind="q" :ms="1000" :size="15" vanish />

    <!-- 2 similarity search in the vector store -->
    <AEdge :d="`M${MID + 110},${TOP} L${RIGHT - 90},${TOP}`" kind="q" dashed :at="2" :flow="fl(2)" />
    <g class="anim-node" :class="{ 'is-hidden': s < 2 }" :opacity="s >= 2 ? 1 : 0">
      <path :d="`M${RIGHT - 85},${TOP - 46} L${RIGHT - 85},${TOP + 42} A85,16 0 0 0 ${RIGHT + 85},${TOP + 42} L${RIGHT + 85},${TOP - 46}`"
        :fill="s === 2 ? 'var(--tint-green)' : 'var(--card)'" stroke="var(--green)" :stroke-width="s === 2 ? 4 : 2.5" class="anim-fade" />
      <ellipse :cx="RIGHT" :cy="TOP - 46" rx="85" ry="16" :fill="s === 2 ? 'var(--tint-green)' : 'var(--card)'" stroke="var(--green)"
        :stroke-width="s === 2 ? 4 : 2.5" class="anim-fade" />
      <text :x="RIGHT" :y="TOP + 8" text-anchor="middle" font-weight="700" style="font-size: 17px">Vector store</text>
      <text :x="RIGHT" :y="TOP + 30" text-anchor="middle" style="font-size: 14px; fill: var(--muted)">chunks + vectors</text>
    </g>
    <AToken :d="`M${MID},${TOP} L${RIGHT},${TOP}`" :at="2" :until="3" label="vector" kind="q" :ms="1000" :size="15" vanish />

    <!-- 3 the best chunks go into the prompt, with the question -->
    <AEdge :d="`M${RIGHT},${TOP + 62} L${RIGHT},${BOT - 70}`" kind="p" dashed :at="3" :flow="fl(3)" />
    <g class="anim-node" :class="{ 'is-hidden': s < 3 }" :opacity="s >= 3 ? 1 : 0">
      <rect :x="RIGHT - 105" :y="BOT - 64" width="210" height="128" rx="10" :fill="s === 3 ? 'var(--tint-blue)' : 'var(--card)'"
        stroke="var(--blue)" :stroke-width="s === 3 ? 4 : 2.5" class="anim-fade" />
      <text :x="RIGHT - 88" :y="BOT - 36" font-weight="750" style="font-size: 17px">Prompt</text>
      <rect :x="RIGHT - 88" :y="BOT - 22" width="6" height="18" rx="2" fill="var(--slate)" />
      <text :x="RIGHT - 74" :y="BOT - 8" style="font-size: 15px">our instructions</text>
      <rect :x="RIGHT - 88" :y="BOT + 4" width="6" height="18" rx="2" fill="var(--blue)" />
      <text :x="RIGHT - 74" :y="BOT + 18" style="font-size: 15px">the question</text>
      <rect :x="RIGHT - 88" :y="BOT + 30" width="6" height="18" rx="2" fill="var(--green)" />
      <text :x="RIGHT - 74" :y="BOT + 44" style="font-size: 15px">the best chunks</text>
    </g>
    <AToken :d="`M${RIGHT},${TOP} L${RIGHT},${BOT}`" :at="3" :until="4" label="chunks" kind="p" :ms="1000" :size="15" vanish />
    <!-- the question also goes into the prompt as text, not only as a vector (same as RagFlow) -->
    <AEdge :d="`M${LAP + 60},192 L${LAP + 60},210 L650,210 L650,300 L${RIGHT - 109},300`" kind="q" dashed :at="3" :flow="fl(3)"
      label="the question, as text" :lx="420" :ly="202" :size="14" />

    <!-- 4 the LLM writes the answer -->
    <AEdge :d="`M${RIGHT - 109},${BOT} L${MID + 94},${BOT}`" kind="q" dashed :at="4" :flow="fl(4)" />
    <ANode :x="MID" :y="BOT" :w="180" :h="84" label="LLM" sub="language model" kind="q" :at="4" :hi="4" :size="22" />
    <AToken :d="`M${RIGHT},${BOT} L${MID},${BOT}`" :at="4" :until="5" label="prompt" kind="q" :ms="1000" :size="15" vanish />

    <!-- 5 the answer goes back to the person who asked -->
    <AEdge :d="`M${MID - 92},${BOT} L${LAP},${BOT} L${LAP},192`" kind="q" dashed :at="5" :flow="fl(5)" />
    <AToken :d="`M${MID},${BOT} L${LAP},${BOT} L${LAP},${TOP + 40}`" :at="5" :until="6" label="answer" kind="p" :ms="1300" :size="15" vanish />

    <!-- handwritten notes, 1 per step -->
    <g v-for="n in notes" :key="n.at" class="anim-fade qt-note" :opacity="note(n.at)">
      <text v-for="(l, i) in n.lines" :key="i" :x="n.x" :y="n.y + i * 23" :text-anchor="n.anchor ?? 'start'">{{ l }}</text>
      <path v-if="n.a" :d="n.a" fill="none" stroke="var(--muted)" stroke-width="2" stroke-linecap="round" marker-end="url(#anim-arrow)" />
    </g>
  </AnimStage>
</template>

<style>
/* The notes, 1 per step, in the deck font (owner 2026-12-03: the handwritten font looked chunky). */
.qt-note text {
  font-family: "Inter", "Helvetica Neue", Helvetica, Arial, sans-serif;
  font-size: 19px; fill: var(--text); font-weight: 600;
}
</style>
