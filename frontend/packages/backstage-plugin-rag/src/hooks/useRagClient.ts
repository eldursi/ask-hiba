// Builds the `RagClient` the widget uses. It calls the rag backend plugin (`/api/rag/query`,
// `/api/rag/feedback`), which forwards to the RAG API. In API mode `none` Backstage is the
// intended route, not an enforced boundary.
import { useMemo } from 'react';
import { discoveryApiRef, fetchApiRef, useApi } from '@backstage/core-plugin-api';
import { RagClient } from '../chat/client.js';

/** The plugin id of the rag backend plugin. */
const RAG_PLUGIN_ID = 'rag';

/**
 * Builds a `RagClient` wired to Backstage's own APIs.
 *
 * - `discoveryApi.getBaseUrl('rag')` finds the rag backend plugin, also when the app and the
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
