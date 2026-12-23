import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AskHibaClient } from '../../src/chat/client.js';
import { ASK_HIBA_ERROR_KIND, ASK_HIBA_QUERY_TIMEOUT_MS } from '../../src/chat/errors.js';
import { useAskHibaFeedback, useAskHibaQuery } from '../../src/chat/hooks.js';
import type { AskHibaAnswer, AskHibaResult } from '../../src/chat/types.js';

/**
 * `useAskHibaQuery` is the single loading-state owner for the chat, so its abort behaviour is
 * pinned once, here.
 */

const answer = (text: string, traceId: string): AskHibaAnswer => {
  return {
    answer: text,
    citations: [],
    refused: false,
    traceId,
  };
};

const jsonResponse = (body: unknown): Response => {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
};

interface Deferred {
  promise: Promise<Response>;
  resolve: (r: Response) => void;
}

const deferred = (): Deferred => {
  let resolve!: (r: Response) => void;
  const promise = new Promise<Response>((res) => {
    resolve = res;
  });
  return { promise, resolve };
};

/** A fetch that never settles by itself but honours abort, like the real one. */
const hangingClient = (): { client: AskHibaClient; signals: AbortSignal[] } => {
  const signals: AbortSignal[] = [];
  const fetchImpl = ((_input: RequestInfo | URL, init?: RequestInit) => {
    const signal = init?.signal;
    if (signal) signals.push(signal);
    return new Promise<Response>((_resolve, reject) => {
      if (!signal) return;
      if (signal.aborted) {
        reject(signal.reason);
        return;
      }
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    });
  }) as typeof fetch;
  return { client: new AskHibaClient({ apiBaseUrl: () => 'https://api.example.com', fetchImpl }), signals };
};

/**
 * Let a settled request walk the rest of its promise chain into React state.
 *
 * Not `waitFor(() => expect(result.current...))`: RTL runs that callback inside its own `act`
 * scope, and a render queued inside an `act` is only committed when that scope exits - so
 * `result.current` is frozen for the whole poll and the wait can only ever time out. Flushing
 * explicitly, then asserting outside, is both correct and deterministic.
 */
const settle = async (): Promise<void> => {
  await act(async () => {
    for (let i = 0; i < 20; i += 1) await Promise.resolve();
  });
};

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('useAskHibaQuery timeout', () => {
  it('leaves the request alone right up to the deadline', async () => {
    vi.useFakeTimers();
    const { client } = hangingClient();
    const { result } = renderHook(() => useAskHibaQuery(client));

    act(() => {
      void result.current.ask('q');
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ASK_HIBA_QUERY_TIMEOUT_MS - 1);
    });
    await settle();

    expect(result.current.loading).toBe(true);
  });

  it('clears the deadline timer once a request settles, so a later tick cannot fire', async () => {
    vi.useFakeTimers();
    const fetchImpl = (async () => jsonResponse(answer('done', 't-1'))) as typeof fetch;
    const client = new AskHibaClient({ apiBaseUrl: () => 'https://api.example.com', fetchImpl });
    const { result } = renderHook(() => useAskHibaQuery(client));

    let first: AskHibaResult | null = null;
    await act(async () => {
      first = await result.current.ask('q');
    });
    expect(first).toMatchObject({ ok: true });

    // Asserted BEFORE advancing: a timer left armed would still be pending here. (Checking only
    // after advancing proves nothing - a fired timer and a cleared one both leave a count of 0.)
    expect(vi.getTimerCount()).toBe(0);

    // And nothing left over can stomp the answer that already arrived.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ASK_HIBA_QUERY_TIMEOUT_MS * 2);
    });
    expect(result.current.loading).toBe(false);
  });
});

describe('useAskHibaQuery cancellation', () => {
  /**
   * Cancelling in the window between `ask()` and the actual `fetch` is a real case, not a
   * contrived one: the Backstage plugin resolves its base URL through `discoveryApi.getBaseUrl()`,
   * an async round-trip. The request must not go out at all, and the caller must still be told.
   */
  it('cancels a request that has not reached fetch yet, without sending it', async () => {
    const signals: AbortSignal[] = [];
    const fetchImpl = ((_input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.signal) signals.push(init.signal);
      return new Promise<Response>(() => {});
    }) as typeof fetch;
    // An async resolver, exactly as the Backstage plugin builds its client.
    const client = new AskHibaClient({
      apiBaseUrl: async () => 'https://api.example.com',
      fetchImpl,
    });
    const { result } = renderHook(() => useAskHibaQuery(client));

    let asked: Promise<AskHibaResult | null> = Promise.resolve(null);
    act(() => {
      asked = result.current.ask('q');
      result.current.cancel();
    });
    const cancelled = await asked;
    await settle();

    expect(signals).toHaveLength(0);
    expect(result.current.loading).toBe(false);
    expect(cancelled).toMatchObject({ ok: false, error: { kind: ASK_HIBA_ERROR_KIND.cancelled } });
  });
});

describe('useAskHibaQuery request ordering', () => {
  /**
   * A fetch keyed by the question text, that deliberately IGNORES its abort signal. Keying by
   * text (not call order) keeps the test exact, because a superseded request can be dropped
   * before it ever reaches fetch; ignoring abort is the point of these two tests, because a host
   * fetch wrapper - Backstage's, a proxy, a polyfill - need not honour abort at all, and the id
   * guard has to hold even when nothing was actually torn down.
   */
  const deafClient = (): { client: AskHibaClient; pending: Map<string, Deferred> } => {
    const pending = new Map<string, Deferred>();
    const fetchImpl = ((_input: RequestInfo | URL, init?: RequestInit) => {
      const { text } = JSON.parse(String(init?.body)) as { text: string };
      const d = deferred();
      pending.set(text, d);
      return d.promise;
    }) as typeof fetch;
    return { client: new AskHibaClient({ apiBaseUrl: () => 'https://api.example.com', fetchImpl }), pending };
  };

  /**
   * Two Enter keypresses in the same frame both observe `loading === false` - `setLoading(true)`
   * has not been flushed yet - so the component-level guard cannot stop the second.
   */
  it('lets only the newer of two same-frame questions produce an answer', async () => {
    const { client, pending } = deafClient();
    const { result } = renderHook(() => useAskHibaQuery(client));

    let first: Promise<AskHibaResult | null> = Promise.resolve(null);
    let second: Promise<AskHibaResult | null> = Promise.resolve(null);
    act(() => {
      first = result.current.ask('first');
      second = result.current.ask('second');
    });
    await settle();

    pending.get('second')?.resolve(jsonResponse(answer('fresh', 't-fresh')));
    await settle();

    expect(result.current.loading).toBe(false);
    await expect(first).resolves.toBeNull();
    await expect(second).resolves.toMatchObject({ ok: true, answer: { traceId: 't-fresh' } });
  });

  it('never lets a superseded response overwrite a newer one', async () => {
    const { client, pending } = deafClient();
    const { result } = renderHook(() => useAskHibaQuery(client));

    let first: Promise<AskHibaResult | null> = Promise.resolve(null);
    let second: Promise<AskHibaResult | null> = Promise.resolve(null);
    act(() => {
      first = result.current.ask('first');
    });
    await settle();
    act(() => {
      second = result.current.ask('second');
    });
    await settle();
    expect(pending.size).toBe(2);

    // The stale one comes back FIRST - the out-of-order case that motivates the id. It must
    // neither render its answer nor declare the form idle while a real request is still running.
    pending.get('first')?.resolve(jsonResponse(answer('stale', 't-stale')));
    await settle();
    await expect(first).resolves.toBeNull();
    expect(result.current.loading).toBe(true);

    pending.get('second')?.resolve(jsonResponse(answer('fresh', 't-fresh')));
    await settle();

    expect(result.current.loading).toBe(false);
    await expect(second).resolves.toMatchObject({ ok: true, answer: { traceId: 't-fresh' } });
  });

  it('aborts the superseded request rather than leaving it running', async () => {
    const { client, signals } = hangingClient();
    const { result } = renderHook(() => useAskHibaQuery(client));

    act(() => {
      void result.current.ask('first');
    });
    await waitFor(() => expect(signals).toHaveLength(1));

    act(() => {
      void result.current.ask('second');
    });
    await waitFor(() => expect(signals).toHaveLength(2));

    expect(signals[0]?.aborted).toBe(true);
    expect(signals[1]?.aborted).toBe(false);
  });
});

describe('useAskHibaFeedback', () => {
  it('aborts its post on unmount', async () => {
    const { client, signals } = hangingClient();
    const { result, unmount } = renderHook(() => useAskHibaFeedback(client));

    act(() => {
      void result.current.submit({ traceId: 't-1', verdict: 'up' });
    });
    await waitFor(() => expect(signals).toHaveLength(1));

    unmount();
    expect(signals[0]?.aborted).toBe(true);
  });
});
