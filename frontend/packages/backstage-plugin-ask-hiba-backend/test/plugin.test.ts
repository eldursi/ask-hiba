// The plugin as a host installs it: `backend.add(import('@internal/plugin-ask-hiba-backend'))` in a real
// Backstage backend, with Backstage's own auth services. `router.test.ts` pins the forwarding rules;
// this file pins the wiring: the routes are under /api/ask-hiba, the default auth policy stays on, and
// only a user credential gets through.
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mockCredentials, mockServices, startTestBackend } from '@backstage/backend-test-utils';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import askHibaPlugin from '../src';

let api: Server;
let apiBaseUrl: string;
let apiCalls = 0;

beforeEach(async () => {
  apiCalls = 0;
  api = createServer((_req, res) => {
    apiCalls += 1;
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ answer: 'ok', citations: [], refused: false, traceId: 't-1' }));
  });
  await new Promise<void>((resolve) => api.listen(0, '127.0.0.1', resolve));
  apiBaseUrl = `http://127.0.0.1:${(api.address() as AddressInfo).port}/prod`;
});

afterEach(async () => {
  await new Promise<void>((resolve) => api.close(() => resolve()));
});

/** Starts a backend with the plugin, POSTs `body` to `route` with `authorization`, and stops the backend. */
const post = async (route: string, body: unknown, authorization: string): Promise<number> => {
  const backend = await startTestBackend({
    features: [askHibaPlugin, mockServices.rootConfig.factory({ data: { askHiba: { apiBaseUrl } } })],
  });
  try {
    const response = await fetch(`http://localhost:${backend.server.port()}/api/ask-hiba/${route}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization },
      body: JSON.stringify(body),
    });
    await response.arrayBuffer();
    return response.status;
  } finally {
    await backend.stop();
  }
};

describe.each([
  { route: 'query', body: { text: 'how do I roll back?' } },
  { route: 'feedback', body: { traceId: 't-1', verdict: 'up' } },
])('ask-hiba backend plugin in a Backstage backend, POST /api/ask-hiba/$route', ({ route, body }) => {
  it('forwards a signed-in user to the API', async () => {
    const status = await post(route, body, mockCredentials.user.header('user:default/ada'));

    expect(status).toBe(200);
    expect(apiCalls).toBe(1);
  });

  // The test backend reads a request with no header as its default user, so "no credential" is
  // sent as the header the test utilities define for an unauthenticated caller.
  it('refuses a request without a credential with 401 and does not call the API', async () => {
    const status = await post(route, body, mockCredentials.none.header());

    expect(status).toBe(401);
    expect(apiCalls).toBe(0);
  });

  it('refuses a service credential with 403 and does not call the API', async () => {
    const status = await post(route, body, mockCredentials.service.header());

    expect(status).toBe(403);
    expect(apiCalls).toBe(0);
  });
});
