// 2 keys added to Slidev's defaults (README "Keys"):
//   p  opens the presenter view (notes, next slide, timer) in a new window, at the current slide
//   f  toggles fullscreen
// Slidev's defineShortcutsSetup is an identity helper from @slidev/types, which is not a direct
// dependency here; a plain function has the same shape (ShortcutsSetup).
import type { ShortcutOptions } from '@slidev/types';

export default (_nav: unknown, base: ShortcutOptions[]): ShortcutOptions[] => [
  ...base,
  {
    name: 'open_presenter',
    key: 'p',
    fn: () => {
      // The deck uses hash URLs (routerMode: hash), so slide 7 is `#/7`.
      const no = location.hash.match(/#\/(\d+)/)?.[1] ?? '1';
      window.open(`${import.meta.env.BASE_URL}#/presenter/${no}`, 'slidev-presenter');
    },
  },
  {
    name: 'toggle_fullscreen',
    key: 'f',
    fn: () => {
      if (document.fullscreenElement) document.exitFullscreen();
      else document.documentElement.requestFullscreen();
    },
  },
];
