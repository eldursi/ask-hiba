<script setup lang="ts">
// The canvas every animated walkthrough draws on. A slide passes its click count as `step`
// (`:step="$clicks"`); children read it through `useAnimStep()` and decide what shows,
// what is highlighted and which token travels. Print and PDF export pass the last click,
// so the final state is a complete static diagram.
import { computed, provide } from 'vue';
import { ANIM_STEP } from './step';

const props = withDefaults(defineProps<{ step?: number; w?: number; h?: number; caption?: string[] }>(), {
  step: 0,
  w: 900,
  h: 420,
});
provide(
  ANIM_STEP,
  computed(() => props.step),
);
const line = computed(() => props.caption?.[Math.min(props.step, (props.caption?.length ?? 1) - 1)] ?? '');
</script>

<template>
  <figure class="anim-stage">
    <svg :viewBox="`0 0 ${w} ${h}`" role="img" class="anim-svg">
      <!-- #anim-arrow and #anim-hatch are defined once in global-bottom.vue -->
      <slot />
    </svg>
    <figcaption v-if="caption" class="anim-caption">{{ line }}</figcaption>
  </figure>
</template>

<style>
/* Motion tokens from the animate skill (Emil Kowalski): strong ease-out for entering, ease-in-out for movement. */
.anim-stage {
  --ease-out: cubic-bezier(0.23, 1, 0.32, 1);
  --ease-in-out: cubic-bezier(0.77, 0, 0.175, 1);
  margin: 0; display: flex; flex-direction: column; align-items: center;
}
.anim-svg { width: 100%; height: auto; overflow: visible; font-family: inherit; }
.anim-caption { margin-top: 6px; font-size: 22px; font-weight: 650; color: var(--text); min-height: 1.4em; text-align: center; }
.anim-svg text { fill: var(--text); }
/* Fades and highlights: opacity, stroke and fill only, never `all`. */
.anim-fade { transition: opacity 350ms var(--ease-out), stroke 250ms ease, fill 250ms ease, stroke-width 250ms ease; }
/* Boxes enter from 0.95 scale, never from nothing. */
.anim-node { transform-box: fill-box; transform-origin: center; transition: opacity 350ms var(--ease-out), transform 350ms var(--ease-out); }
.anim-node.is-hidden { transform: scale(0.95); }
/* Solid arrows draw on after their boxes; labels follow. */
.anim-draw { transition: stroke-dashoffset 550ms var(--ease-in-out) 120ms, stroke 250ms ease, stroke-width 250ms ease; }
.anim-label { transition: opacity 300ms var(--ease-out) 300ms; }
/* Flowing connector: constant motion, so linear. */
.anim-flow { animation: anim-march 700ms linear infinite; }
@keyframes anim-march { to { stroke-dashoffset: -16; } }
.print-slide-container .anim-flow { animation: none; }
@media (prefers-reduced-motion: reduce) {
  .anim-flow { animation: none; }
  .anim-node, .anim-node.is-hidden { transform: none; }
  .anim-draw { transition: none; }
}
</style>
