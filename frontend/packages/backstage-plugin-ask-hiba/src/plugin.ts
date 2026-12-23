// Registers the classic Backstage plugin `ask-hiba` and its 1 extension: the floating widget for the app root.
import { createComponentExtension, createPlugin } from '@backstage/core-plugin-api';

/**
 * The ask-hiba Backstage frontend plugin. The widget draws the chat with Material UI in the host's theme
 * (`src/components/`) and calls the ask-hiba backend plugin through `discoveryApi`/`fetchApi`.
 */
export const askHibaPlugin = createPlugin({ id: 'ask-hiba' });

/**
 * The floating "HIBA" widget: a button bottom-right that opens a side panel. Not routable.
 * Mount it once, outside the route tree, next to `<SignalsDisplay />`:
 *
 * ```tsx
 * // packages/app/src/App.tsx
 * import { AskHibaChatWidget } from '@internal/plugin-ask-hiba';
 * app.createRoot(<> ... <SignalsDisplay /> <AskHibaChatWidget /> <AppRouter>...</AppRouter> </>)
 * ```
 */
export const AskHibaChatWidget = askHibaPlugin.provide(
  createComponentExtension({
    name: 'AskHibaChatWidget',
    component: {
      lazy: () => import('./components/AskHibaChatWidget.js').then((m) => m.AskHibaChatWidget),
    },
  }),
);
