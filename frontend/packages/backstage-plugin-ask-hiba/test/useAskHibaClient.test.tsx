// Where the browser sends its requests: the ask-hiba backend plugin, found through
// `discoveryApi.getBaseUrl('ask-hiba')`, so `/api/ask-hiba/query` and `/api/ask-hiba/feedback` carry the Backstage
// sign-in through `fetchApi`. The frontend never reads `askHiba.apiBaseUrl` (backend-only config).
import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import fixture from './fixtures/query-response.json' with { type: 'json' };
import { DISCOVERY_ORIGIN, json, setUpBackstage } from './backstage-fakes.js';
import { useAskHibaClient } from '../src/backstage/useAskHibaClient.js';

vi.mock('@backstage/core-plugin-api', async (importOriginal) => {
  const { fakeUseApi } = await import('./backstage-fakes.js');
  return { ...(await importOriginal<object>()), useApi: fakeUseApi };
});

const respond = () => json(200, fixture);

describe('useAskHibaClient', () => {
  it('sends /query and /feedback to the ask-hiba backend plugin through fetchApi', async () => {
    const { calls } = setUpBackstage({ respond });
    const client = renderHook(() => useAskHibaClient()).result.current;

    await client.query('how do I roll back?');
    await client.submitFeedback({ traceId: 'trace-fixture-1', verdict: 'up' });

    expect(calls.map((c) => c.url)).toEqual([
      `${DISCOVERY_ORIGIN}/api/ask-hiba/query`,
      `${DISCOVERY_ORIGIN}/api/ask-hiba/feedback`,
    ]);
  });
});
