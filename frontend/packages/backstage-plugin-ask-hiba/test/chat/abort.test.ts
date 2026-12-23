import { describe, expect, it } from 'vitest';
import { AskHibaClient } from '../../src/chat/client.js';
import {
  ASK_HIBA_CANCEL_ABORT_REASON,
  ASK_HIBA_ERROR_KIND,
  ASK_HIBA_TIMEOUT_ABORT_REASON,
} from '../../src/chat/errors.js';
import type { AskHibaAnswer } from '../../src/chat/types.js';

/**
 * `signal` reaches `fetch`, and an abort comes back as its own kind, with a timeout told apart
 * from a cancellation and both told apart from a dead network.
 */

const jsonResponse = (status: number, body: unknown): Response => {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
};

const sampleAnswer: AskHibaAnswer = {
  answer: 'ok',
  citations: [],
  refused: false,
  traceId: 't-1',
};

interface RecordedCall {
  url: string;
  init: RequestInit | undefined;
}

const recordingFetch = (
  handler: (call: RecordedCall) => Response | Promise<Response>,
): {
  fetchImpl: typeof fetch;
  calls: RecordedCall[];
} => {
  const calls: RecordedCall[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const call: RecordedCall = { url: String(input), init };
    calls.push(call);
    return handler(call);
  }) as typeof fetch;
  return { fetchImpl, calls };
};

/**
 * A fetch that behaves like the real one under abort: it never settles on its own, and rejects
 * with the signal's own `reason` the moment the signal fires (the WHATWG behaviour the abort
 * mapping relies on).
 */
const abortableFetch = (): typeof fetch => {
  return ((_input: RequestInfo | URL, init?: RequestInit) =>
    new Promise<Response>((_resolve, reject) => {
      const signal = init?.signal;
      if (!signal) return;
      if (signal.aborted) {
        reject(signal.reason);
        return;
      }
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    })) as typeof fetch;
};

describe('AskHibaQueryOptions.signal', () => {
  it('threads the caller signal into the /query fetch', async () => {
    const { fetchImpl, calls } = recordingFetch(() => jsonResponse(200, sampleAnswer));
    const client = new AskHibaClient({ apiBaseUrl: () => 'https://api.example.com', fetchImpl });
    const controller = new AbortController();

    await client.query('hello', { signal: controller.signal });

    expect(calls[0]?.init?.signal).toBe(controller.signal);
  });

  it('threads the caller signal into the /feedback fetch', async () => {
    const { fetchImpl, calls } = recordingFetch(() => jsonResponse(200, {}));
    const client = new AskHibaClient({ apiBaseUrl: () => 'https://api.example.com', fetchImpl });
    const controller = new AbortController();

    await client.submitFeedback({ traceId: 't-1', verdict: 'up' }, { signal: controller.signal });

    expect(calls[0]?.init?.signal).toBe(controller.signal);
  });

  it('does not send the request when the abort lands while the base URL is still resolving', async () => {
    const { fetchImpl, calls } = recordingFetch(() => jsonResponse(200, sampleAnswer));
    const controller = new AbortController();
    // An async resolver, as the Backstage plugin uses (`discoveryApi.getBaseUrl()`).
    const client = new AskHibaClient({
      apiBaseUrl: async () => {
        controller.abort(ASK_HIBA_CANCEL_ABORT_REASON);
        return 'https://api.example.com';
      },
      fetchImpl,
    });

    const result = await client.query('hello', { signal: controller.signal });

    expect(calls).toHaveLength(0);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.kind).toBe(ASK_HIBA_ERROR_KIND.cancelled);
  });

  /**
   * An already-aborted request must not even ASK where the API is. Resolving the base URL is a
   * network round-trip in the Backstage host (`discoveryApi.getBaseUrl()`), and spending it on a
   * request that is already dead is waste the caller cannot see.
   */
  it('never calls fetch, or even resolves the base URL, when the signal is already aborted', async () => {
    const { fetchImpl, calls } = recordingFetch(() => jsonResponse(200, sampleAnswer));
    let resolverCalls = 0;
    const client = new AskHibaClient({
      apiBaseUrl: () => {
        resolverCalls += 1;
        return 'https://api.example.com';
      },
      fetchImpl,
    });
    const controller = new AbortController();
    controller.abort(ASK_HIBA_CANCEL_ABORT_REASON);

    const result = await client.query('hello', { signal: controller.signal });

    expect(calls).toHaveLength(0);
    expect(resolverCalls).toBe(0);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.kind).toBe(ASK_HIBA_ERROR_KIND.cancelled);
  });
});

describe('AskHibaClient abort error kinds', () => {
  it('reports a deadline abort as kind "timeout", not "network_error"', async () => {
    const client = new AskHibaClient({ apiBaseUrl: () => 'https://api.example.com', fetchImpl: abortableFetch() });
    const controller = new AbortController();

    const pending = client.query('hello', { signal: controller.signal });
    controller.abort(ASK_HIBA_TIMEOUT_ABORT_REASON);
    const result = await pending;

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.status).toBe(0);
    expect(result.error.kind).toBe(ASK_HIBA_ERROR_KIND.timeout);
  });

  it('reports a caller cancellation as kind "cancelled", not "timeout"', async () => {
    const client = new AskHibaClient({ apiBaseUrl: () => 'https://api.example.com', fetchImpl: abortableFetch() });
    const controller = new AbortController();

    const pending = client.query('hello', { signal: controller.signal });
    controller.abort(ASK_HIBA_CANCEL_ABORT_REASON);
    const result = await pending;

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.status).toBe(0);
    expect(result.error.kind).toBe(ASK_HIBA_ERROR_KIND.cancelled);
  });

  it('reports the host fetch\'s own TimeoutError as kind "timeout"', async () => {
    const fetchImpl = (async () => {
      throw new DOMException('The operation timed out.', 'TimeoutError');
    }) as typeof fetch;
    const client = new AskHibaClient({ apiBaseUrl: () => 'https://api.example.com', fetchImpl });

    const result = await client.query('hello', { signal: new AbortController().signal });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.kind).toBe(ASK_HIBA_ERROR_KIND.timeout);
  });

  it('still reports a genuine network failure as "network_error" when a signal is present', async () => {
    const fetchImpl = (async () => {
      throw new TypeError('Failed to fetch');
    }) as typeof fetch;
    const client = new AskHibaClient({ apiBaseUrl: () => 'https://api.example.com', fetchImpl });
    const controller = new AbortController();

    const result = await client.query('hello', { signal: controller.signal });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.kind).toBe(ASK_HIBA_ERROR_KIND.network);
  });

  it('reports an aborted /feedback post as a plain failure without rejecting', async () => {
    const client = new AskHibaClient({ apiBaseUrl: () => 'https://api.example.com', fetchImpl: abortableFetch() });
    const controller = new AbortController();

    const pending = client.submitFeedback({ traceId: 't-1', verdict: 'up' }, { signal: controller.signal });
    controller.abort(ASK_HIBA_CANCEL_ABORT_REASON);

    await expect(pending).resolves.toEqual({ ok: false });
  });
});
