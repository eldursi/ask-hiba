<script setup lang="ts">
// A Step Functions Task state, drawn like the console graph: the official icon of the service the state
// calls (public/aws-icons/<icon>.svg) at the left, then the state name. Wraps ANode, so it shows,
// highlights and fades the same way. States that call no service (Choice, Wait, Succeed, Fail) use ANode.
import ANode from './ANode.vue';
import type { Hi, Kind } from './step';

const props = withDefaults(
  defineProps<{
    x: number;
    y: number;
    w: number;
    h?: number;
    label: string;
    sub?: string;
    icon: string;
    kind?: Kind;
    at?: number;
    hi?: Hi;
    dim?: Hi;
    size?: number;
  }>(),
  { h: 40, kind: 'x', at: 0, size: 15 },
);
const ICON = 18;
</script>

<template>
  <ANode :x="x" :y="y" :w="w" :h="h" label="" :kind="kind" :at="at" :hi="hi" :dim="dim">
    <image :href="`/aws-icons/${icon}.svg`" :x="x - w / 2 + 8" :y="(sub ? y - size * 0.35 - 6 : y) - ICON / 2" :width="ICON" :height="ICON" />
    <text :x="x - w / 2 + 8 + ICON + 6" :y="sub ? y - 4 : y + props.size * 0.35" font-weight="700" :style="{ fontSize: size + 'px' }">{{ label }}</text>
    <text v-if="sub" :x="x - w / 2 + 8 + ICON + 6" :y="y + size * 0.95" :style="{ fontSize: Math.max(13, size - 2) + 'px', fill: 'var(--muted)' }">{{ sub }}</text>
  </ANode>
</template>
