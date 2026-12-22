<script setup lang="ts">
// A key number that counts up to `value` when the walkthrough reaches step `at` (animated-infographic
// and chart-animation skills: ease-out cubic, rounded, fixed-width digits). Before `at` it shows 0;
// going back resets it; reduced motion, print and export show the final value at once.
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useAnimStep } from './step';

const props = withDefaults(
  defineProps<{
    value: number;
    at: number;
    decimals?: number;
    prefix?: string;
    suffix?: string;
    ms?: number;
  }>(),
  { decimals: 0, prefix: '', suffix: '', ms: 900 },
);

const step = useAnimStep();
const shown = ref(step.value >= props.at ? props.value : 0);
let raf = 0;
const fmt = computed(
  () =>
    new Intl.NumberFormat('en-GB', { minimumFractionDigits: props.decimals, maximumFractionDigits: props.decimals }),
);
const still = () =>
  typeof window === 'undefined' ||
  window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ||
  document.querySelector('.print-slide-container') !== null;

function countUp() {
  cancelAnimationFrame(raf);
  const t0 = performance.now();
  const tick = (t: number) => {
    const k = Math.min(1, (t - t0) / props.ms);
    shown.value = props.value * (1 - (1 - k) ** 3);
    if (k < 1) raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);
}
watch(step, (now, before) => {
  cancelAnimationFrame(raf);
  if (now < props.at) {
    shown.value = 0;
    return;
  }
  if (now !== props.at || (before ?? -1) >= props.at || still()) {
    shown.value = props.value;
    return;
  }
  countUp();
});
// A number visible from the slide's first step counts up when the slide mounts.
onMounted(() => {
  if (step.value === props.at && props.at === 0 && !still()) {
    shown.value = 0;
    countUp();
  }
});
onBeforeUnmount(() => cancelAnimationFrame(raf));
</script>

<template>
  <tspan style="font-variant-numeric: tabular-nums">{{ prefix }}{{ fmt.format(shown) }}{{ suffix }}</tspan>
</template>
