<script setup lang="ts">
// An arrow on an animated diagram, drawn along the SVG path `d`. Data flow is solid; control flow
// (`dashed`) is dashed, so the 2 differ without colour. Draws itself in on step `at`.
// `flow`: steps on which dots march along the arrow, to show data moving through it now.
import { computed } from 'vue';
import { useAnimStep, isHi, stroke, type Hi, type Kind } from './step';

const props = withDefaults(
  defineProps<{
    d: string;
    kind?: Kind;
    at?: number;
    hi?: Hi;
    dim?: Hi;
    dashed?: boolean;
    label?: string;
    lx?: number;
    ly?: number;
    anchor?: 'start' | 'middle' | 'end';
    size?: number;
    flow?: Hi;
  }>(),
  { kind: 'x', at: 0, anchor: 'middle', size: 16 },
);

const step = useAnimStep();
const shown = computed(() => step.value >= props.at);
const lit = computed(() => isHi(step.value, props.hi));
const faded = computed(() => isHi(step.value, props.dim));
// diagram-animation skill: data moving along the active arrow shows as marching dashes.
const flowing = computed(() => shown.value && isHi(step.value, props.flow));
</script>

<template>
  <g class="anim-fade" :opacity="!shown ? 0 : faded ? 0.35 : 1">
    <path :d="d" fill="none" :stroke="stroke(kind)" :stroke-width="lit ? 3.5 : 2"
      :stroke-dasharray="dashed ? '8 6' : 1" :stroke-dashoffset="dashed || shown ? 0 : 1" :pathLength="dashed ? undefined : 1"
      marker-end="url(#anim-arrow)" :class="dashed ? 'anim-fade' : 'anim-draw'" />
    <path v-if="flowing" :d="d" fill="none" :stroke="stroke(kind)" stroke-width="5" stroke-linecap="round"
      stroke-dasharray="2 14" class="anim-flow" />
    <text v-if="label" class="anim-label" :opacity="shown ? 1 : 0" :x="lx" :y="ly" :text-anchor="anchor" :style="{ fontSize: (size) + 'px' }" font-weight="600"
      style="fill: var(--muted); paint-order: stroke; stroke: var(--page); stroke-width: 4px">{{ label }}</text>
  </g>
</template>
