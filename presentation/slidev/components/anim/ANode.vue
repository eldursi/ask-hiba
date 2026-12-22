<script setup lang="ts">
// A box on an animated diagram. Centre at (x, y). Shows from step `at`; highlighted on the
// steps in `hi` (thicker border, tinted fill); fades to `dim` opacity when `dim` steps say so.
import { computed } from 'vue';
import { useAnimStep, isHi, stroke, tint, type Hi, type Kind } from './step';

const props = withDefaults(
  defineProps<{
    x: number;
    y: number;
    w?: number;
    h?: number;
    label: string;
    sub?: string;
    kind?: Kind;
    at?: number;
    hi?: Hi;
    dim?: Hi;
    dashed?: boolean;
    hatch?: boolean;
    size?: number;
  }>(),
  { w: 140, h: 56, kind: 'x', at: 0, size: 18 },
);

const step = useAnimStep();
const shown = computed(() => step.value >= props.at);
const lit = computed(() => isHi(step.value, props.hi));
const faded = computed(() => isHi(step.value, props.dim));
</script>

<template>
  <g class="anim-node" :class="{ 'is-hidden': !shown }" :opacity="!shown ? 0 : faded ? 0.35 : 1">
    <rect :x="x - w / 2" :y="y - h / 2" :width="w" :height="h" rx="10"
      :fill="hatch ? 'url(#anim-hatch)' : lit ? tint(kind) : 'var(--card)'"
      :stroke="stroke(kind)" :stroke-width="lit ? 4 : 2" :stroke-dasharray="dashed ? '7 5' : undefined" class="anim-fade" />
    <text :x="x" :y="sub ? y - 4 : y + size * 0.35" text-anchor="middle" :style="{ fontSize: (size) + 'px' }" font-weight="700">{{ label }}</text>
    <text v-if="sub" :x="x" :y="y + size * 0.95" text-anchor="middle" :style="{ fontSize: Math.max(14, size - 3) + 'px', fill: 'var(--muted)' }">{{ sub }}</text>
    <slot />
  </g>
</template>
