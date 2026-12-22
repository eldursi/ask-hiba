<script setup lang="ts">
// The last slide, "Any questions?" (owner 2026-12-03, option "chat bubbles"): 3 chat bubbles pop up with
// typing dots, as if people are typing, then they merge into 1 big bubble that says "Any questions?".
// It plays on its own when the slide is shown (useAutoStep, 1 step every 0.8 s); print and export show the big bubble.
import { useAutoStep } from './useAutoStep';

const s = useAutoStep(4, 800);
// Where each small bubble sits before the merge (offset from the centre, px) and which side its tail is on.
const small = [
  { x: -300, y: -150, tail: 'l', at: 1 },
  { x: 290, y: -110, tail: 'r', at: 2 },
  { x: -210, y: 140, tail: 'l', at: 3 },
];
</script>

<template>
  <div class="qe">
    <div v-for="(b, i) in small" :key="i" class="qe-small" :class="[`t-${b.tail}`, { on: s >= b.at && s < 4, merged: s >= 4 }]"
      :style="{ '--x': `${b.x}px`, '--y': `${b.y}px` }">
      <span class="dot" /><span class="dot" /><span class="dot" />
    </div>
    <div class="qe-big" :class="{ on: s >= 4 }">Any questions?</div>
  </div>
</template>

<style scoped>
.qe { position: absolute; inset: 0; }
.qe-small, .qe-big { position: absolute; left: 50%; top: 50%; background: var(--tint-blue); border: 3px solid var(--blue); }
/* A small bubble: pops in with a bounce at its place, then shrinks into the centre on the merge. */
.qe-small { display: flex; gap: 10px; padding: 18px 26px; border-radius: 30px; opacity: 0;
  transform: translate(calc(-50% + var(--x)), calc(-50% + var(--y))) scale(0.2);
  transition: transform 520ms cubic-bezier(0.34, 1.56, 0.64, 1), opacity 220ms ease-out; }
.qe-small.on { opacity: 1; transform: translate(calc(-50% + var(--x)), calc(-50% + var(--y))) scale(1); }
.qe-small.merged { opacity: 0; transform: translate(-50%, -50%) scale(0.4);
  transition: transform 420ms cubic-bezier(0.55, 0, 0.75, 0.3), opacity 420ms ease-in; }
.qe-small.t-l { border-bottom-left-radius: 6px; }
.qe-small.t-r { border-bottom-right-radius: 6px; }
.dot { width: 14px; height: 14px; border-radius: 50%; background: var(--blue); animation: qe-typing 1.1s infinite ease-in-out; }
.dot:nth-child(2) { animation-delay: 150ms; }
.dot:nth-child(3) { animation-delay: 300ms; }
@keyframes qe-typing { 0%, 60%, 100% { transform: translateY(0); opacity: 0.45; } 30% { transform: translateY(-9px); opacity: 1; } }
/* The big bubble: pops in with a bounce where the small ones met, then stays. */
.qe-big { padding: 34px 64px 40px; border-radius: 56px; border-bottom-left-radius: 12px; border-width: 4px;
  font-size: 84px; font-weight: 800; letter-spacing: -0.02em; color: var(--text); white-space: nowrap;
  opacity: 0; transform: translate(-50%, -50%) scale(0.3);
  transition: transform 640ms cubic-bezier(0.34, 1.56, 0.64, 1) 300ms, opacity 200ms ease-out 300ms; }
.qe-big.on { opacity: 1; transform: translate(-50%, -50%) scale(1); }
@media (prefers-reduced-motion: reduce) {
  .qe-small, .qe-big, .qe-small.merged { transition: opacity 200ms linear; }
  .dot { animation: none; opacity: 1; }
}
</style>
