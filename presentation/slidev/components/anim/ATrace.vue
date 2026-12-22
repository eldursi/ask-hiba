<script setup lang="ts">
// An ordered trace through a diagram: the hops the system really makes, in execution order.
// On step `at`, hop 1 draws on and its token travels, then hop 2, and so on (`ms` per hop).
// Each hop keeps a numbered badge, so the finished frame reads as a numbered sequence. A return
// trip (chunks back, answer back) is its own hop with a path drawn in the return direction.
// Before `at` nothing shows; going back resets; print and reduced motion show every hop drawn and
// numbered, without movement.
import { computed } from 'vue';
import AToken from './AToken.vue';
import { useAnimStep, stroke, tint, type Kind } from './step';

export type Hop = {
  d: string; // SVG path, drawn in the direction of travel
  kind?: Kind;
  token?: string; // label on the travelling chip, e.g. "question", "12 chunks"
  label?: string; // short text beside the badge, e.g. "embed"
  bx?: number; // badge position (default: path start)
  by?: number;
  lx?: number; // label position (default: right of the badge)
  ly?: number;
};
// `rest`: ms each token rests at the end of its hop before the next hop starts (default 0: no pause).
const props = withDefaults(defineProps<{ hops: Hop[]; at: number; until?: number; ms?: number; rest?: number }>(), {
  until: 999,
  ms: 900,
  rest: 0,
});

const step = useAnimStep();
const shown = computed(() => step.value >= props.at && step.value < props.until);
const playing = computed(() => step.value === props.at);
const start = (d: string) => {
  const m = /M\s*([-\d.]+)[ ,]+([-\d.]+)/.exec(d);
  return m ? { x: Number(m[1]), y: Number(m[2]) } : { x: 0, y: 0 };
};
const badge = (h: Hop) => ({ x: h.bx ?? start(h.d).x, y: h.by ?? start(h.d).y });
const delay = (i: number) => (playing.value ? i * (props.ms + props.rest) : 0);
</script>

<template>
  <g>
    <g v-for="(h, i) in hops" :key="i">
      <path :d="h.d" fill="none" :stroke="stroke(h.kind ?? 'q')" stroke-width="3.5" stroke-linecap="round"
        pathLength="1" stroke-dasharray="1" :stroke-dashoffset="shown ? 0 : 1" marker-end="url(#anim-arrow)"
        class="anim-trace" :opacity="shown ? 1 : 0" :style="{ transitionDelay: `${delay(i)}ms`, transitionDuration: `${shown ? ms * 0.8 : 1}ms` }" />
      <g class="anim-trace-badge" :opacity="shown ? 1 : 0" :style="{ transitionDelay: `${delay(i)}ms` }">
        <circle :cx="badge(h).x" :cy="badge(h).y" r="12" :fill="tint(h.kind ?? 'q')" :stroke="stroke(h.kind ?? 'q')" stroke-width="2.5" />
        <text :x="badge(h).x" :y="badge(h).y + 5" text-anchor="middle" font-weight="800" style="font-size: 14px; font-variant-numeric: tabular-nums">{{ i + 1 }}</text>
        <text v-if="h.label" :x="h.lx ?? badge(h).x + 18" :y="h.ly ?? badge(h).y + 5" font-weight="700"
          :style="{ fontSize: '15px', fill: stroke(h.kind ?? 'q'), paintOrder: 'stroke', stroke: 'var(--page)', strokeWidth: '4px' }">{{ h.label }}</text>
      </g>
      <AToken v-if="h.token" :d="h.d" :at="at" :until="at + 1" :label="h.token" :kind="h.kind ?? 'q'"
        :delay="i * (ms + rest)" :ms="ms * 0.85" :hold="rest" vanish />
    </g>
  </g>
</template>

<style>
.anim-trace { transition-property: stroke-dashoffset, opacity; transition-timing-function: var(--ease-in-out); }
.anim-trace-badge { transition: opacity 250ms var(--ease-out); }
@media (prefers-reduced-motion: reduce) { .anim-trace, .anim-trace-badge { transition: none !important; } }
.print-slide-container .anim-trace, .print-slide-container .anim-trace-badge { transition: none !important; }
</style>
