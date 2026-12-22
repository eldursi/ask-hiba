// Shared step state for the animated walkthroughs (AnimStage provides it).
import { computed, inject, type ComputedRef, type InjectionKey } from 'vue';

export const ANIM_STEP: InjectionKey<ComputedRef<number>> = Symbol('animStep');

// Kinds map to the deck's colour meanings (style.css): q = answering (blue), p = documents and
// indexing (green), r = risk or refusal (amber), x = shared (slate).
export type Kind = 'q' | 'p' | 'r' | 'x';
export const stroke = (k: Kind) => ({ q: 'var(--blue)', p: 'var(--green)', r: 'var(--amber)', x: 'var(--slate)' })[k];
export const tint = (k: Kind) =>
  ({ q: 'var(--tint-blue)', p: 'var(--tint-green)', r: 'var(--tint-amber)', x: 'var(--card)' })[k];

export const useAnimStep = (): ComputedRef<number> => {
  return inject(
    ANIM_STEP,
    computed(() => 99),
  );
};

// `hi`: the steps on which an element is highlighted: 1 step or a list of steps.
// Write a range with `range(3, 6)`.
export type Hi = number | number[] | undefined;
export const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
export const isHi = (step: number, hi: Hi): boolean => {
  if (hi === undefined) return false;
  return typeof hi === 'number' ? step === hi : hi.includes(step);
};
