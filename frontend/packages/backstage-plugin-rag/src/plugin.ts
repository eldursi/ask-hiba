// Registers the classic Backstage plugin `rag` and its 1 extension: the floating widget for the app root.
import { createComponentExtension, createPlugin } from '@backstage/core-plugin-api';

/**
 * The RAG Backstage frontend plugin. The widget draws the chat with Material UI in the host's theme
 * (`src/components/`) and calls the rag backend plugin through `discoveryApi`/`fetchApi`.
 */
export const ragPlugin = createPlugin({ id: 'rag' });

/**
 * The floating "HIBA" widget: a button bottom-right that opens a side panel. Not routable.
 * Mount it once, outside the route tree, next to `<SignalsDisplay />`:
 *
 * ```tsx
 * // packages/app/src/App.tsx
 * import { RagChatWidget } from '@internal/plugin-rag';
 * app.createRoot(<> ... <SignalsDisplay /> <RagChatWidget /> <AppRouter>...</AppRouter> </>)
 * ```
 */
export const RagChatWidget = ragPlugin.provide(
  createComponentExtension({
    name: 'RagChatWidget',
    component: {
      lazy: () => import('./components/RagChatWidget/RagChatWidget.js').then((m) => m.RagChatWidget),
    },
  }),
);
