// Builds the `AskHibaClient` the widget uses. It calls the ask-hiba backend plugin (`/api/ask-hiba/query`,
// `/api/ask-hiba/feedback`), which forwards to the ask-hiba API. Backstage is the
// intended route, not an enforced boundary.
import { useMemo } from 'react';
import { discoveryApiRef, fetchApiRef, useApi } from '@backstage/core-plugin-api';
import { AskHibaClient } from '../chat/client.js';

/** The plugin id of the ask-hiba backend plugin. */
const ASK_HIBA_PLUGIN_ID = 'ask-hiba';

/**
 * Builds a `AskHibaClient` wired to Backstage's own APIs.
 *
 * - `discoveryApi.getBaseUrl('ask-hiba')` finds the ask-hiba backend plugin, also when the app and the
 *   backend are served from different origins. It is async, so `AskHibaClient` takes a resolver and
 *   resolves the URL per request.
 * - `fetchApi.fetch` carries the user's Backstage identity token, which the backend plugin
 *   requires. It is wrapped rather than passed by reference: a detached method loses its `this`.
 */
export const useAskHibaClient = (): AskHibaClient => {
  const discoveryApi = useApi(discoveryApiRef);
  const fetchApi = useApi(fetchApiRef);

  return useMemo(
    () =>
      new AskHibaClient({
        apiBaseUrl: () => discoveryApi.getBaseUrl(ASK_HIBA_PLUGIN_ID),
        fetchImpl: (input, init) => fetchApi.fetch(input, init),
      }),
    [discoveryApi, fetchApi],
  );
};
