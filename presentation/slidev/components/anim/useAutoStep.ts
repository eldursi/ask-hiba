// A walkthrough that plays on its own: the step goes from 0 to `last`, 1 step every `ms`, then stays on `last`.
// It starts only while its slide is the current one (Slidev mounts the neighbouring slides too) and starts again
// from 0 each time the slide is entered. Print and export (`?print`, the export route) show `last` at once.
import { onBeforeUnmount, ref, watch, type Ref } from 'vue';
import { useIsSlideActive, useNav } from '@slidev/client';

export const useAutoStep = (last: number, ms = 2200): Ref<number> => {
  const { isPrintMode } = useNav();
  const active = useIsSlideActive();
  const printUrl = typeof location !== 'undefined' && /[?&]print\b/.test(location.href);
  const step = ref(0);
  let timer: ReturnType<typeof setInterval> | undefined;
  const stop = () => {
    clearInterval(timer);
    timer = undefined;
  };

  watch(
    [active, isPrintMode],
    ([isActive, isPrint]) => {
      stop();
      if (isPrint || printUrl) {
        step.value = last;
        return;
      }
      step.value = 0;
      if (!isActive) return;
      timer = setInterval(() => {
        step.value += 1;
        if (step.value >= last) stop();
      }, ms);
    },
    { immediate: true },
  );
  onBeforeUnmount(stop);
  return step;
};
