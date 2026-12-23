// Builds the `RagClient` the widget uses. It calls the ask-hiba backend plugin (`/api/ask-hiba/query`,
// `/api/ask-hiba/feedback`), which forwards to the ask-hiba API. Backstage is the
// intended route, not an enforced boundary.
import { useMemo } from 'react';
import { discoveryApiRef, fetchApiRef, useApi } from '@backstage/core-plugin-api';
import { RagClient } from '../chat/client.js';

/** The plugin id of the ask-hiba backend plugin. */
const RAG_PLUGIN_ID = 'ask-hiba';

/**
 * Builds a `RagClient` wired to Backstage's own APIs.
 *
 * - `discoveryApi.getBaseUrl('ask-hiba')` finds the ask-hiba backend plugin, also when the app and the
 *   backend are served from different origins. It is async, so `RagClient` takes a resolver and
 *   resolves the URL per request.
 * - `fetchApi.fetch` carries the user's Backstage identity token, which the backend plugin
 *   requires. It is wrapped rather than passed by reference: a detached method loses its `this`.
 */
export const useRagClient = (): RagClient => {
  const discoveryApi = useApi(discoveryApiRef);
  const fetchApi = useApi(fetchApiRef);

  return useMemo(
    () =>
      new RagClient({
        apiBaseUrl: () => discoveryApi.getBaseUrl(RAG_PLUGIN_ID),
        fetchImpl: (input, init) => fetchApi.fetch(input, init),
      }),
    [discoveryApi, fetchApi],
  );
};
