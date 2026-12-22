// Where the browser sends its requests: the rag backend plugin, found through
// `discoveryApi.getBaseUrl('rag')`, so `/api/rag/query` and `/api/rag/feedback` carry the Backstage
// sign-in through `fetchApi`. The frontend never reads `rag.apiBaseUrl` (backend-only config).
import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import fixture from './fixtures/query-response.json' with { type: 'json' };
import { DISCOVERY_ORIGIN, json, setUpBackstage } from './backstage-fakes.js';
import { useRagClient } from '../src/backstage/useRagClient.js';

vi.mock('@backstage/core-plugin-api', async (importOriginal) => {
  const { fakeUseApi } = await import('./backstage-fakes.js');
  return { ...(await importOriginal<object>()), useApi: fakeUseApi };
});

const respond = () => json(200, fixture);

describe('useRagClient', () => {
  it('sends /query and /feedback to the rag backend plugin through fetchApi', async () => {
    const { calls } = setUpBackstage({ respond });
    const client = renderHook(() => useRagClient()).result.current;

    await client.query('how do I roll back?');
    await client.submitFeedback({ traceId: 'trace-fixture-1', verdict: 'up' });

    expect(calls.map((c) => c.url)).toEqual([
      `${DISCOVERY_ORIGIN}/api/rag/query`,
      `${DISCOVERY_ORIGIN}/api/rag/feedback`,
    ]);
  });
});
