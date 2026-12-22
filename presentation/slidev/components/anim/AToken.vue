<script setup lang="ts">
// A labelled chip that travels along the SVG path `d` when the walkthrough reaches step `at`
// (the thing moving: a page, a question, an indexRequest, the lock). After the move it rests at
// the end of the path until step `until` (exclusive), then disappears. Going back a step
// resets it. Reduced motion, print and export show it at rest, without motion.
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { useAnimStep, stroke, tint, type Kind } from './step';

const props = withDefaults(
  defineProps<{
    d: string;
    at: number;
    until?: number;
    label: string;
    kind?: Kind;
    ms?: number;
    size?: number;
    vanish?: boolean;
    delay?: number;
    hold?: number; // with `vanish`: ms the chip rests at the end of its path before it fades
  }>(),
  { kind: 'q', ms: 1200, until: 999, size: 16, vanish: false, delay: 0, hold: 0 },
);

const step = useAnimStep();
const pathEl = ref<SVGPathElement>();
const pos = ref<{ x: number; y: number } | null>(null);
// `vanish`: fade out once it arrives, so the resting chip never covers the label it points at.
const arrived = ref(false);
let raf = 0;

const visible = computed(() => step.value >= props.at && step.value < props.until);
const width = computed(() => props.label.length * props.size * 0.6 + 22);

function pointAt(t: number) {
  const p = pathEl.value;
  if (!p) return null;
  const pt = p.getPointAtLength(p.getTotalLength() * t);
  return { x: pt.x, y: pt.y };
}
const reduced = () =>
  typeof window === 'undefined' ||
  window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ||
  document.querySelector('.print-slide-container') !== null;

// The animate skill's --ease-in-out, cubic-bezier(0.77, 0, 0.175, 1), solved for y at time t.
function easeInOut(t: number) {
  const [x1, y1, x2, y2] = [0.77, 0, 0.175, 1];
  const bx = (u: number) => 3 * x1 * u * (1 - u) ** 2 + 3 * x2 * u * u * (1 - u) + u ** 3;
  const by = (u: number) => 3 * y1 * u * (1 - u) ** 2 + 3 * y2 * u * u * (1 - u) + u ** 3;
  let lo = 0,
    hi = 1,
    u = t;
  for (let i = 0; i < 30; i++) {
    u = (lo + hi) / 2;
    if (bx(u) < t) lo = u;
    else hi = u;
  }
  return by(u);
}

function run() {
  cancelAnimationFrame(raf);
  arrived.value = false;
  if (reduced()) {
    pos.value = pointAt(1);
    arrived.value = true;
    return;
  }
  // `delay`: wait before moving (ATrace plays hops one after another); hidden until it starts.
  pos.value = props.delay ? null : pointAt(0);
  const start = performance.now() + props.delay;
  const tick = (now: number) => {
    if (now < start) {
      raf = requestAnimationFrame(tick);
      return;
    }
    const t = Math.min(1, (now - start) / props.ms);
    pos.value = pointAt(easeInOut(t));
    if (t < 1) raf = requestAnimationFrame(tick);
    else arrived.value = true;
  };
  raf = requestAnimationFrame(tick);
}

watch(
  step,
  (now, before) => {
    if (now === props.at && (before ?? -1) < props.at) run();
    else if (visible.value) {
      cancelAnimationFrame(raf);
      pos.value = pointAt(1);
      arrived.value = true;
    }
  },
  { flush: 'post' },
);
watch(pathEl, () => {
  if (visible.value) {
    pos.value = pointAt(1);
    arrived.value = true;
  }
});
onBeforeUnmount(() => cancelAnimationFrame(raf));
</script>

<template>
  <g>
    <path ref="pathEl" :d="d" fill="none" stroke="none" />
    <g v-if="visible && pos" :transform="`translate(${pos.x} ${pos.y})`"
      :opacity="vanish && arrived ? 0 : 1" :style="{ transition: `opacity 300ms var(--ease-out) ${vanish && arrived ? hold : 0}ms` }">
      <rect :x="-width / 2" :y="-size * 0.85" :width="width" :height="size * 1.7" :rx="size * 0.85"
        :fill="tint(kind)" :stroke="stroke(kind)" stroke-width="2.5" />
      <text x="0" :y="size * 0.36" text-anchor="middle" :style="{ fontSize: (size) + 'px' }" font-weight="700">{{ label }}</text>
    </g>
  </g>
</template>
