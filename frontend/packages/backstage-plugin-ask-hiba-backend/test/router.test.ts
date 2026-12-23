import { createHash } from 'node:crypto';
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import type { ErrorRequestHandler } from 'express';
import type {
  BackstageCredentials,
  HttpAuthService,
  LoggerService,
  UserInfoService,
} from '@backstage/backend-plugin-api';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createQueryLimiter } from '../src/limiter';
import { createRouter, type AskHibaRouterConfig } from '../src/router';

// --- A fake ask-hiba API: a real HTTP server on port 0, under the `/prod` stage path. ---------------

interface Seen {
  method: string;
  path: string;
  headers: IncomingHttpHeaders;
  body: string;
}

interface FakeApi {
  baseUrl: string;
  seen: Seen[];
  /** How many hanging calls the plugin closed before the API answered. */
  closedEarly(): number;
  close(): Promise<void>;
}

type Reply = { status: number; body: string; contentType?: string } | 'hang';

const startFakeApi = async (reply: (seen: Seen) => Reply): Promise<FakeApi> => {
  const seen: Seen[] = [];
  let closedEarly = 0;
  const server: Server = createServer((req, res) => {
    let body = '';
    req.on('data', (chunk: Buffer) => (body += chunk.toString('utf8')));
    req.on('end', () => {
      const entry = { method: req.method ?? '', path: req.url ?? '', headers: req.headers, body };
      seen.push(entry);
      const r = reply(entry);
      if (r === 'hang') {
        // Never answers; the plugin must time out or abort.
        res.on('close', () => (closedEarly += 1));
        return;
      }
      res.writeHead(r.status, { 'content-type': r.contentType ?? 'application/json' });
      res.end(r.body);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${port}/prod`,
    seen,
    closedEarly: () => closedEarly,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
};

// --- A Backstage-like host around the router. ----------------------------------------------------
// The fake httpAuth mirrors DefaultHttpAuthService.credentials in @backstage/backend-defaults:
// no credential -> AuthenticationError (401); a principal type outside `allow` -> NotAllowedError
// (403). The error handler mirrors MiddlewareFactory.error: status by error name, body
// `{ error: { name, message } }`. Test credentials ride in `x-test-principal`: `user:<ref>` or
// `service:<subject>`.

const backstageError = (name: string, message: string): Error => {
  const e = new Error(message);
  e.name = name;
  return e;
};

const fakeHttpAuth = {
  async credentials(req: express.Request, options?: { allow?: string[] }) {
    const raw = req.header('x-test-principal');
    if (!raw) throw backstageError('AuthenticationError', 'Missing credentials');
    const [type, id] = raw.split(/:(.*)/s) as [string, string];
    const principal = type === 'user' ? { type, userEntityRef: id } : { type, subject: id };
    if (options?.allow && !options.allow.includes(type)) {
      throw backstageError('NotAllowedError', `This endpoint does not allow '${type}' credentials`);
    }
    return { $$type: '@backstage/BackstageCredentials', principal };
  },
} as unknown as HttpAuthService;

const fakeUserInfo: UserInfoService = {
  async getUserInfo(credentials: BackstageCredentials) {
    const p = credentials.principal as { userEntityRef: string };
    return { userEntityRef: p.userEntityRef, ownershipEntityRefs: [p.userEntityRef] };
  },
};

interface LogLine {
  level: string;
  message: string;
  meta?: unknown;
}

const recordingLogger = (lines: LogLine[]): LoggerService => {
  const logger: LoggerService = {
    error: (message, meta) => lines.push({ level: 'error', message, meta }),
    warn: (message, meta) => lines.push({ level: 'warn', message, meta }),
    info: (message, meta) => lines.push({ level: 'info', message, meta }),
    debug: (message, meta) => lines.push({ level: 'debug', message, meta }),
    child: () => logger,
  };
  return logger;
};

const STATUS_BY_NAME: Record<string, number> = { AuthenticationError: 401, NotAllowedError: 403 };
// Like Backstage's error middleware: a `status` or `statusCode` on the error (body-parser sets one) wins.
const backstageErrorHandler: ErrorRequestHandler = (err: Error & { status?: number }, _req, res, _next) => {
  res.status(err.status ?? STATUS_BY_NAME[err.name] ?? 500).json({ error: { name: err.name, message: err.message } });
};

const fakeConfig = (values: Record<string, unknown>): AskHibaRouterConfig => {
  return {
    getString: (key) => {
      const v = values[key];
      if (typeof v !== 'string') throw new Error(`Missing required config value at '${key}'`);
      return v;
    },
    getOptionalNumber: (key) => values[key] as number | undefined,
  };
};

interface Host {
  url: string;
  logs: LogLine[];
  close(): Promise<void>;
}

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

const startHost = async (config: Record<string, unknown>): Promise<Host> => {
  const logs: LogLine[] = [];
  const router = createRouter({
    httpAuth: fakeHttpAuth,
    userInfo: fakeUserInfo,
    logger: recordingLogger(logs),
    config: fakeConfig(config),
  });
  const app = express();
  app.use('/api/ask-hiba', router);
  app.use(backstageErrorHandler);
  const server = await new Promise<Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const { port } = server.address() as AddressInfo;
  const host = {
    url: `http://127.0.0.1:${port}/api/ask-hiba`,
    logs,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
  cleanups.push(host.close);
  return host;
};

const withApi = async (reply: (seen: Seen) => Reply, extraConfig: Record<string, unknown> = {}) => {
  const api = await startFakeApi(reply);
  cleanups.push(api.close);
  const host = await startHost({ 'askHiba.apiBaseUrl': api.baseUrl, ...extraConfig });
  return { api, host };
};

const USER_REF = 'user:default/jane.doe';
const USER_HASH = createHash('sha256').update(USER_REF).digest('hex');
const QUESTION = 'How do I rotate the payments-api TLS certificate?';
const ANSWER = JSON.stringify({ answer: 'Use the runbook.', citations: [], traceId: 'trace-123' });

// The headers the plugin sends to the API, without the ones the HTTP client adds on its own.
const CLIENT_ADDED_HEADERS = new Set([
  'accept',
  'accept-encoding',
  'accept-language',
  'sec-fetch-mode',
  'connection',
  'content-length',
  'host',
  'user-agent',
]);
const forwardedHeaderKeys = (call: Seen): string[] =>
  Object.keys(call.headers)
    .filter((key) => !CLIENT_ADDED_HEADERS.has(key))
    .sort();

const post = (host: Host, path: string, body: unknown, headers: Record<string, string>) => {
  return fetch(`${host.url}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
};

// --- Tests -------------------------------------------------------------------------------------

describe('askHiba.timeoutMs at startup', () => {
  it.each([1.5, Number.POSITIVE_INFINITY, Number.NaN, 2 ** 31, 0.5])(
    'rejects %s and names the setting',
    async (value) => {
      await expect(
        startHost({ 'askHiba.apiBaseUrl': 'http://127.0.0.1:9/prod', 'askHiba.timeoutMs': value }),
      ).rejects.toThrow(/askHiba\.timeoutMs/);
    },
  );

  it.each([1, 35_000, 2 ** 31 - 1])('accepts %s', async (value) => {
    await expect(
      startHost({ 'askHiba.apiBaseUrl': 'http://127.0.0.1:9/prod', 'askHiba.timeoutMs': value }),
    ).resolves.toBeDefined();
  });
});

describe('POST /query', () => {
  it("forwards a signed-in user's question to {apiBaseUrl}/query and returns the answer unchanged", async () => {
    const { api, host } = await withApi(() => ({ status: 200, body: ANSWER }));

    const res = await post(
      host,
      '/query',
      { text: QUESTION },
      {
        'x-test-principal': `user:${USER_REF}`,
        origin: 'https://backstage.example.com',
        cookie: 'session=abc',
        authorization: 'Bearer backstage-token',
      },
    );

    expect(res.status).toBe(200);
    expect(await res.text()).toBe(ANSWER);
    expect(api.seen).toHaveLength(1);
    const call = api.seen[0]!;
    expect(call.method).toBe('POST');
    expect(call.path).toBe('/prod/query');
    expect(JSON.parse(call.body)).toEqual({ text: QUESTION });
    expect(call.headers['content-type']).toBe('application/json');
    expect(forwardedHeaderKeys(call)).toEqual(['content-type']);
  });

  // A follow-up carries the conversation's session id. The plugin forwards it on
  // /query only, and never logs it: whoever holds the id can continue that conversation.
  it('forwards x-ask-hiba-session-id on /query and keeps it out of the log', async () => {
    const { api, host } = await withApi(() => ({ status: 200, body: ANSWER }));

    await post(
      host,
      '/query',
      { text: QUESTION },
      { 'x-test-principal': `user:${USER_REF}`, 'x-ask-hiba-session-id': 'sess-1' },
    );

    expect(api.seen[0]!.headers['x-ask-hiba-session-id']).toBe('sess-1');
    expect(forwardedHeaderKeys(api.seen[0]!)).toEqual(['content-type', 'x-ask-hiba-session-id']);
    expect(JSON.stringify(host.logs)).not.toContain('sess-1');
  });

  it('sends no session header on a first question (absent stays absent)', async () => {
    const { api, host } = await withApi(() => ({ status: 200, body: ANSWER }));

    await post(
      host,
      '/query',
      { text: QUESTION },
      { 'x-test-principal': `user:${USER_REF}`, 'x-ask-hiba-session-id': '' },
    );

    expect(api.seen[0]!.headers['x-ask-hiba-session-id']).toBeUndefined();
  });

  it('does not forward the session header on /feedback', async () => {
    const { api, host } = await withApi(() => ({ status: 202, body: JSON.stringify({ ok: true }) }));

    await post(
      host,
      '/feedback',
      { traceId: 't', verdict: 'up' },
      { 'x-test-principal': `user:${USER_REF}`, 'x-ask-hiba-session-id': 'sess-1' },
    );

    expect(api.seen[0]!.headers['x-ask-hiba-session-id']).toBeUndefined();
  });
});

describe('request bodies', () => {
  const headers = { 'x-test-principal': `user:${USER_REF}`, 'content-type': 'application/json' };

  it.each(['/query', '/feedback'])('%s with malformed JSON: 400 and no call to the API', async (path) => {
    const { api, host } = await withApi(() => ({ status: 200, body: ANSWER }));

    const res = await fetch(`${host.url}${path}`, { method: 'POST', headers, body: '{"text": ' });

    expect(res.status).toBe(400);
    expect(api.seen).toHaveLength(0);
  });

  it('a body over the 100 kB limit: 413 and no call to the API', async () => {
    const { api, host } = await withApi(() => ({ status: 200, body: ANSWER }));

    const res = await post(host, '/query', { text: 'x'.repeat(200_000) }, headers);

    expect(res.status).toBe(413);
    expect(api.seen).toHaveLength(0);
  });
});

describe('POST /feedback', () => {
  it('forwards to {apiBaseUrl}/feedback with the hashed user', async () => {
    const accepted = JSON.stringify({ ok: true });
    const { api, host } = await withApi(() => ({ status: 202, body: accepted }));
    const feedback = { traceId: 'trace-123', verdict: 'up', comment: 'helpful' };

    const res = await post(host, '/feedback', feedback, {
      'x-test-principal': `user:${USER_REF}`,
      origin: 'https://backstage.example.com',
      cookie: 'session=abc',
      authorization: 'Bearer backstage-token',
    });

    expect(res.status).toBe(202);
    expect(await res.text()).toBe(accepted);
    const call = api.seen[0]!;
    expect(call.path).toBe('/prod/feedback');
    expect(JSON.parse(call.body)).toEqual(feedback);
    expect(forwardedHeaderKeys(call)).toEqual(['content-type']);
  });
});

describe('credentials', () => {
  for (const route of ['/query', '/feedback']) {
    it(`${route}: no credential gets 401 and the ask-hiba API is not called`, async () => {
      const { api, host } = await withApi(() => ({ status: 200, body: ANSWER }));

      const res = await post(host, route, { text: QUESTION }, {});

      expect(res.status).toBe(401);
      expect(api.seen).toHaveLength(0);
    });

    // Backstage's httpAuth throws NotAllowedError (403) for a principal type outside `allow`; only a
    // missing credential is an AuthenticationError (401). See DefaultHttpAuthService.credentials in
    // @backstage/backend-defaults.
    it(`${route}: a service-only credential is refused with 403 and the ask-hiba API is not called`, async () => {
      const { api, host } = await withApi(() => ({ status: 200, body: ANSWER }));

      const res = await post(
        host,
        route,
        { text: QUESTION },
        {
          'x-test-principal': 'service:plugin:catalog',
        },
      );

      expect(res.status).toBe(403);
      expect(api.seen).toHaveLength(0);
    });
  }
});

describe('API errors pass through unchanged', () => {
  // Odd spacing on purpose: the body must arrive byte-equal, not re-serialised.
  const cases = [
    {
      name: '429 cost/spend-stop with index',
      status: 429,
      body: '{"error":"The spending limit has been reached.","kind":"cost/spend-stop","index":{"updatedAt":"2026-11-17T08:00:00Z","stale":false,"partial":true}}',
    },
  ];
  for (const c of cases) {
    it(c.name, async () => {
      const { host } = await withApi(() => ({ status: c.status, body: c.body }));

      const res = await post(
        host,
        '/query',
        { text: QUESTION },
        {
          'x-test-principal': `user:${USER_REF}`,
        },
      );

      expect(res.status).toBe(c.status);
      expect(res.headers.get('content-type')).toMatch(/^application\/json/);
      expect(await res.text()).toBe(c.body);
    });
  }
});

// API Gateway's own 500 body: the Lambda was throttled and never ran, so nothing was counted.
const GATEWAY_500 = '{"message": "Internal server error"}';

describe('a throttled Lambda behind API Gateway', () => {
  it('retries a gateway 500 once and returns the answer', async () => {
    let calls = 0;
    const { api, host } = await withApi(() =>
      ++calls === 1 ? { status: 500, body: GATEWAY_500 } : { status: 200, body: ANSWER },
    );

    const res = await post(
      host,
      '/query',
      { text: QUESTION },
      {
        'x-test-principal': `user:${USER_REF}`,
      },
    );

    expect(res.status).toBe(200);
    expect(await res.text()).toBe(ANSWER);
    expect(api.seen).toHaveLength(2);
  });

  it('a second gateway 500: 503 with Retry-After 5 and a contract kind', async () => {
    const { api, host } = await withApi(() => ({ status: 500, body: GATEWAY_500 }));

    const res = await post(
      host,
      '/query',
      { text: QUESTION },
      {
        'x-test-principal': `user:${USER_REF}`,
      },
    );

    expect(res.status).toBe(503);
    expect(res.headers.get('retry-after')).toBe('5');
    expect(await res.json()).toEqual({
      error: 'HIBA is busy. Try again in a few seconds.',
      kind: 'request/rate-limited',
    });
    expect(api.seen).toHaveLength(2);
  });

  it('a 500 with a contract body comes from the Lambda: no retry, passed through', async () => {
    const body = '{"error":"Something went wrong.","kind":"serving/unexpected"}';
    const { api, host } = await withApi(() => ({ status: 500, body }));

    const res = await post(
      host,
      '/query',
      { text: QUESTION },
      {
        'x-test-principal': `user:${USER_REF}`,
      },
    );

    expect(res.status).toBe(500);
    expect(await res.text()).toBe(body);
    expect(api.seen).toHaveLength(1);
  });

  it('a 500 whose body has the gateway message AND other fields is not retried', async () => {
    const body = '{"message":"Internal server error","kind":"serving/unexpected"}';
    const { api, host } = await withApi(() => ({ status: 500, body }));

    const res = await post(
      host,
      '/query',
      { text: QUESTION },
      {
        'x-test-principal': `user:${USER_REF}`,
      },
    );

    expect(res.status).toBe(500);
    expect(await res.text()).toBe(body);
    expect(api.seen).toHaveLength(1);
  });

  // The client can close while the gateway 500 is being read. Over HTTP the close lands in the
  // middle of that read only if the read is slow, so the test replaces the upstream fetch with 1
  // whose body arrives after the client has gone.
  it('a client already gone when the retry wait would start: no wait and no second call', async () => {
    const { api, host } = await withApi(() => ({ status: 200, body: ANSWER }));
    const realFetch = globalThis.fetch;
    let apiCalls = 0;
    let releaseBody: () => void = () => undefined;
    const bodyReleased = new Promise<void>((resolve) => (releaseBody = resolve));
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      if (!String(input).startsWith(api.baseUrl)) return realFetch(input, init);
      apiCalls += 1;
      return {
        status: 500,
        text: async () => {
          await bodyReleased;
          return GATEWAY_500;
        },
      } as unknown as Response;
    });
    const waits: number[] = [];
    const realSetTimeout = globalThis.setTimeout;
    vi.spyOn(globalThis, 'setTimeout').mockImplementation(((handler: () => void, ms?: number) => {
      waits.push(ms ?? 0);
      return realSetTimeout(handler, ms);
    }) as typeof setTimeout);
    cleanups.push(async () => {
      vi.restoreAllMocks();
    });

    const client = startHanging(host, USER_REF);
    await until(() => apiCalls === 1);
    client.abort();
    await new Promise((r) => realSetTimeout(r, 100)); // the host sees the close
    releaseBody();
    await until(() => host.logs.some((l) => l.message === 'ask-hiba request forwarded'));

    expect(waits.filter((ms) => ms >= 1_000 && ms < 2_000)).toEqual([]); // no retry wait (1 to 2 s) was started
    expect(apiCalls).toBe(1);
    expect(host.logs).toContainEqual(
      expect.objectContaining({
        message: 'ask-hiba request forwarded',
        meta: expect.objectContaining({ clientClosed: true }),
      }),
    );
  });

  it('a client that disconnects during the retry wait skips the second call and logs clientClosed without a warning', async () => {
    let calls = 0;
    const { api, host } = await withApi((seen) => {
      calls += 1;
      if (calls === 1) return { status: 500, body: GATEWAY_500 };
      return replyOrHang(seen);
    });

    const startedAt = performance.now();
    const client = startHanging(host, USER_REF);
    await until(() => api.seen.length === 1);
    client.abort();
    await until(() => host.logs.some((l) => l.message === 'ask-hiba request forwarded'));

    expect(performance.now() - startedAt).toBeLessThan(900); // aborted the 1-2 s retry wait
    expect(api.seen).toHaveLength(1);
    expect(host.logs.some((l) => l.level === 'warn')).toBe(false);
    const forwarded = host.logs.find((l) => l.message === 'ask-hiba request forwarded');
    expect(forwarded?.meta).toMatchObject({ clientClosed: true });
    expect(forwarded?.meta).not.toHaveProperty('status');
    // Shared capacity remains available while the closed call holds its slot.
    expect((await ask(host, USER_REF)).status).toBe(200);
  });

  it('a gateway 502 (the Lambda ran and crashed) is not retried', async () => {
    const { api, host } = await withApi(() => ({ status: 502, body: GATEWAY_500 }));

    const res = await post(
      host,
      '/query',
      { text: QUESTION },
      {
        'x-test-principal': `user:${USER_REF}`,
      },
    );

    expect(res.status).toBe(502);
    expect(api.seen).toHaveLength(1);
  });
});

describe('failures of the plugin itself use contract kinds', () => {
  const UNREACHABLE = {
    error: 'Backstage could not reach HIBA. Try again in a few minutes.',
    kind: 'serving/unexpected',
  };

  it('ask-hiba API unreachable: 502 serving/unexpected', async () => {
    const api = await startFakeApi(() => ({ status: 200, body: ANSWER }));
    await api.close(); // nothing listens on this port any more
    const host = await startHost({ 'askHiba.apiBaseUrl': api.baseUrl });

    const res = await post(
      host,
      '/query',
      { text: QUESTION },
      {
        'x-test-principal': `user:${USER_REF}`,
      },
    );

    expect(res.status).toBe(502);
    expect(await res.json()).toEqual(UNREACHABLE);
  });

  it('a non-JSON body from the API: 502 with the unreachable body', async () => {
    const { host } = await withApi(() => ({ status: 502, body: '<html>Bad Gateway</html>', contentType: 'text/html' }));

    const res = await post(
      host,
      '/query',
      { text: QUESTION },
      {
        'x-test-principal': `user:${USER_REF}`,
      },
    );

    expect(res.status).toBe(502);
    expect(await res.json()).toEqual(UNREACHABLE);
  });

  it('no answer within askHiba.timeoutMs: 504 answering/timeout', async () => {
    const { host } = await withApi(() => 'hang', { 'askHiba.timeoutMs': 100 });

    const res = await post(
      host,
      '/query',
      { text: QUESTION },
      {
        'x-test-principal': `user:${USER_REF}`,
      },
    );

    expect(res.status).toBe(504);
    expect(await res.json()).toEqual({
      error: 'HIBA did not answer in time. Try again.',
      kind: 'answering/timeout',
    });
  });

  it('a timeout below 1 ms fails at init and names the setting', async () => {
    await expect(
      startHost({ 'askHiba.apiBaseUrl': 'http://127.0.0.1:9/prod', 'askHiba.timeoutMs': -1 }),
    ).rejects.toThrow(/askHiba\.timeoutMs.*-1/);
  });
});

describe('upstream failure logging', () => {
  it('warns with the failure name, not the question or the entity ref', async () => {
    const api = await startFakeApi(() => ({ status: 200, body: ANSWER }));
    await api.close();
    const host = await startHost({ 'askHiba.apiBaseUrl': api.baseUrl });

    await post(host, '/query', { text: QUESTION }, { 'x-test-principal': `user:${USER_REF}` });

    const warn = host.logs.find((l) => l.level === 'warn');
    expect(warn, 'an unreachable API is logged as a warning').toBeDefined();
    expect(warn!.meta).toMatchObject({ route: '/query', failure: expect.any(String) });
    const everything = JSON.stringify(host.logs);
    expect(everything).not.toContain(QUESTION);
    expect(everything).not.toContain('jane.doe');
  });

  it('logs a timeout as a timeout and a non-JSON body as a bad body', async () => {
    const slow = await withApi(() => 'hang', { 'askHiba.timeoutMs': 50 });
    await post(slow.host, '/query', { text: QUESTION }, { 'x-test-principal': `user:${USER_REF}` });
    expect(slow.host.logs.find((l) => l.level === 'warn')?.meta).toMatchObject({ failure: 'timeout' });

    const bad = await withApi(() => ({ status: 200, body: 'not json' }));
    await post(bad.host, '/query', { text: QUESTION }, { 'x-test-principal': `user:${USER_REF}` });
    expect(bad.host.logs.find((l) => l.level === 'warn')?.meta).toMatchObject({ failure: 'invalid-body' });
  });

  it('does not log a client abort as status 502 or as an upstream failure', async () => {
    const { api, host } = await withApi(replyOrHang, { 'askHiba.timeoutMs': 30_000 });
    const first = startHanging(host, USER_REF);
    await until(() => api.seen.length === 1);
    first.abort();
    await until(() => api.closedEarly() === 1, 2_000);
    await until(() => host.logs.some((l) => l.message === 'ask-hiba request forwarded'));

    expect(host.logs.some((l) => l.level === 'warn')).toBe(false);
    const forwarded = host.logs.find((l) => l.message === 'ask-hiba request forwarded');
    expect(forwarded!.meta).toMatchObject({ clientClosed: true });
    expect(forwarded!.meta).not.toHaveProperty('status');
  });

  it('does not log a client abort on /feedback as status 502 or as an upstream failure', async () => {
    const { api, host } = await withApi(() => 'hang', { 'askHiba.timeoutMs': 30_000 });
    const controller = new AbortController();
    fetch(`${host.url}/feedback`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-test-principal': `user:${USER_REF}` },
      body: JSON.stringify({ traceId: 't-1', verdict: 'up' }),
      signal: controller.signal,
    }).catch(() => undefined);

    await until(() => api.seen.length === 1);
    controller.abort();
    await until(() => api.closedEarly() === 1, 2_000);
    await until(() => host.logs.some((l) => l.message === 'ask-hiba request forwarded'));

    expect(host.logs.some((l) => l.level === 'warn')).toBe(false);
    const forwarded = host.logs.find((l) => l.message === 'ask-hiba request forwarded');
    expect(forwarded!.meta).toMatchObject({ route: '/feedback', clientClosed: true });
    expect(forwarded!.meta).not.toHaveProperty('status');
  });
});

describe('logging', () => {
  it('logs the hashed user, route, status and traceId, never the question or the entity ref', async () => {
    const { host } = await withApi(() => ({ status: 200, body: ANSWER }));

    await post(
      host,
      '/query',
      { text: QUESTION },
      {
        'x-test-principal': `user:${USER_REF}`,
      },
    );

    expect(host.logs).toContainEqual(
      expect.objectContaining({
        meta: expect.objectContaining({ user: USER_HASH, route: '/query', status: 200, traceId: 'trace-123' }),
      }),
    );
    const everything = JSON.stringify(host.logs);
    expect(everything).not.toContain(QUESTION);
    expect(everything).not.toContain(USER_REF);
    expect(everything).not.toContain('jane.doe');
  });

  it('logs a failed call without the question or the entity ref', async () => {
    const { host } = await withApi(() => ({ status: 200, body: 'not json' }));

    await post(
      host,
      '/query',
      { text: QUESTION },
      {
        'x-test-principal': `user:${USER_REF}`,
      },
    );

    expect(host.logs).toContainEqual(
      expect.objectContaining({ meta: expect.objectContaining({ user: USER_HASH, route: '/query', status: 502 }) }),
    );
    const everything = JSON.stringify(host.logs);
    expect(everything).not.toContain(QUESTION);
    expect(everything).not.toContain('jane.doe');
  });
});

// --- Shared capacity on /query and abort on client close. ---------------
// 18 in flight in total. Over the limit: 429 with Retry-After: 5; the API is not called.

const until = async (check: () => boolean, ms = 3_000): Promise<void> => {
  const end = performance.now() + ms;
  while (!check()) {
    if (performance.now() > end) throw new Error('condition not met in time');
    await new Promise((r) => setTimeout(r, 10));
  }
};

const HANG = 'hang please';
const replyOrHang = (seen: Seen): Reply => (seen.body.includes(HANG) ? 'hang' : { status: 200, body: ANSWER });

/** Starts a question that the fake API never answers; returns its abort handle. */
const startHanging = (host: Host, userRef: string): AbortController => {
  const controller = new AbortController();
  fetch(`${host.url}/query`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-test-principal': `user:${userRef}` },
    body: JSON.stringify({ text: HANG }),
    signal: controller.signal,
  }).catch(() => undefined);
  return controller;
};

const expectLimited = async (res: Response): Promise<void> => {
  expect(res.status).toBe(429);
  expect(res.headers.get('retry-after')).toBe('5');
  expect(res.headers.get('content-type')).toMatch(/^application\/json/);
  const body = (await res.json()) as { error?: unknown; kind?: unknown };
  expect(typeof body.error).toBe('string');
  // "Busy, try again", not "Something went wrong".
  expect(body.kind).toBe('request/rate-limited');
};

const ask = (host: Host, userRef: string) =>
  post(host, '/query', { text: QUESTION }, { 'x-test-principal': `user:${userRef}` });

describe('limits on /query', () => {
  it('admits concurrent questions from the same signed-in user while shared capacity remains', async () => {
    const { api, host } = await withApi(replyOrHang, { 'askHiba.timeoutMs': 10_000 });
    const first = startHanging(host, USER_REF);
    try {
      await until(() => api.seen.length === 1);
      expect((await ask(host, USER_REF)).status).toBe(200);
      expect(api.seen).toHaveLength(2);
    } finally {
      first.abort();
    }
  });

  it('admits repeated questions from the same signed-in user without a per-user rate limit', async () => {
    const { api, host } = await withApi(replyOrHang);
    for (let i = 0; i < 12; i += 1) expect((await ask(host, USER_REF)).status).toBe(200);
    expect(api.seen).toHaveLength(12);
  });

  it('caps the questions in flight at 18 in total: the 19th user gets 429', async () => {
    const { api, host } = await withApi(replyOrHang, { 'askHiba.timeoutMs': 10_000 });
    const hanging = Array.from({ length: 18 }, (_, i) => startHanging(host, `user:default/u${i}`));
    await until(() => api.seen.length === 18);

    await expectLimited(await ask(host, 'user:default/u18'));
    expect(api.seen).toHaveLength(18);
    for (const h of hanging) h.abort();
  });

  it('aborts the upstream call when the client closes the connection, and frees the slot', async () => {
    const { api, host } = await withApi(replyOrHang, { 'askHiba.timeoutMs': 30_000 });
    const first = startHanging(host, USER_REF);
    await until(() => api.seen.length === 1);

    first.abort();
    await until(() => api.closedEarly() === 1, 2_000);

    expect((await ask(host, USER_REF)).status).toBe(200);
  });

  // API Gateway does not stop a running Lambda when its caller goes away, so a
  // closed question still holds 1 of the 20 Lambda slots. The user may ask again at once, but the
  // total count keeps the slot for 30 s (the query Lambda times out after 25 s).
  it('keeps a closed question in the total of 18 for 30 s', async () => {
    const { api, host } = await withApi(replyOrHang, { 'askHiba.timeoutMs': 5_000 });
    const closed = startHanging(host, 'user:default/a');
    await until(() => api.seen.length === 1);
    closed.abort();
    await until(() => api.closedEarly() === 1);

    const again = startHanging(host, 'user:default/a'); // the same user, at once: admitted
    const others = Array.from({ length: 16 }, (_, i) => startHanging(host, `user:default/u${i}`));
    await until(() => api.seen.length === 18);

    // 17 live questions + 1 closed one still running in the Lambda = 18.
    await expectLimited(await ask(host, 'user:default/u16'));
    expect(api.seen).toHaveLength(18);
    for (const h of [again, ...others]) h.abort();
  });

  // The plugin deadline can end before the Lambda (25 s timeout) does, so a timed-out
  // question also keeps its place in the total.
  it('keeps a timed-out question in the total of 18: the Lambda may still run', async () => {
    const { api, host } = await withApi(replyOrHang, { 'askHiba.timeoutMs': 100 });
    for (let i = 0; i < 18; i += 1) startHanging(host, `user:default/t${i}`);
    await until(() => api.closedEarly() === 18); // all 18 deadlines ended them

    await expectLimited(await ask(host, 'user:default/t18'));
  });

  it('does not limit /feedback', async () => {
    const { api, host } = await withApi(() => ({ status: 202, body: JSON.stringify({ ok: true }) }));
    for (let i = 0; i < 7; i += 1) {
      const res = await post(
        host,
        '/feedback',
        { traceId: 't', verdict: 'up' },
        { 'x-test-principal': `user:${USER_REF}` },
      );
      expect(res.status).toBe(202);
    }
    expect(api.seen).toHaveLength(7);
  });
});

describe('createQueryLimiter lease idempotency', () => {
  it('calling finishTotal multiple times (immediate or delayed) decrements the total slot at most once', () => {
    vi.useFakeTimers();
    try {
      const limiter = createQueryLimiter();
      const probe = limiter.admit();
      if (!probe.allowed) throw new Error('expected probe admit to succeed');
      probe.finishTotal(0);
      probe.finishTotal(0);

      // Fill all 18 total slots; a 19th must still be refused (total was not decremented below 0).
      const leases = Array.from({ length: 18 }, (_, i) => {
        const res = limiter.admit();
        if (!res.allowed) throw new Error(`expected u${i} to be admitted`);
        return res;
      });
      expect(limiter.admit().allowed).toBe(false);

      // Delayed finishTotal called repeatedly only frees 1 slot after keepSlotMs, not multiple.
      const first = leases[0]!;
      first.finishTotal(30_000);
      first.finishTotal(30_000);
      first.finishTotal(0);

      vi.advanceTimersByTime(29_999);
      expect(limiter.admit().allowed).toBe(false);

      vi.advanceTimersByTime(1);
      const next = limiter.admit();
      expect(next.allowed).toBe(true);
      expect(limiter.admit().allowed).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});
