import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { RagClient } from '../../src/chat/client.js';
import { useRagConversation } from '../../src/chat/hooks.js';
import type { RagAnswer, RagResult } from '../../src/chat/types.js';

/**
 * `useRagConversation`: the thread `<RagChat>` shows. Each question sends back
 * the session the last answer ended in; "New conversation" forgets the turns and the session.
 * Timeout, cancel and unmount come from `useRagQuery`, pinned in `useRagQuery.test.tsx`.
 */

interface Call {
  text: string;
  sessionHeader: string | undefined;
}

const answer = (traceId: string, sessionId?: string): RagAnswer => {
  return {
    answer: `answer ${traceId}`,
    citations: [],
    refused: false,
    traceId,
    ...(sessionId ? { sessionId } : {}),
  };
};

/** Answers each `/query` with the next body in the list and records the session header it got. */
const scriptedClient = (...bodies: RagAnswer[]): { client: RagClient; calls: Call[] } => {
  const calls: Call[] = [];
  const fetchImpl = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    const headers = (init?.headers ?? {}) as Record<string, string>;
    calls.push({ text: JSON.parse(String(init?.body)).text, sessionHeader: headers['x-rag-session-id'] });
    return new Response(JSON.stringify(bodies[calls.length - 1]), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof fetch;
  return { client: new RagClient({ apiBaseUrl: () => 'https://api.example.com', fetchImpl }), calls };
};

describe('useRagConversation', () => {
  it('a reset while a question is in flight drops its late answer', async () => {
    let release: (r: Response) => void = () => {};
    const fetchImpl = (() =>
      new Promise<Response>((resolve) => {
        release = resolve;
      })) as typeof fetch;
    const client = new RagClient({ apiBaseUrl: () => 'https://api.example.com', fetchImpl });
    const { result } = renderHook(() => useRagConversation(client));

    let asked: Promise<RagResult | null> = Promise.resolve(null);
    act(() => {
      asked = result.current.ask('slow question');
    });
    act(() => {
      result.current.reset();
    });
    await act(async () => {
      release(
        new Response(JSON.stringify(answer('late', 's-late')), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      );
      await asked;
    });

    expect(result.current.conversation).toEqual({ turns: [] });
    expect(result.current.loading).toBe(false);
  });

  it('a reset clears loading at once when the request cannot be stopped', async () => {
    // A discovery lookup that never settles and a fetch that ignores abort: nothing ends the request.
    const client = new RagClient({
      apiBaseUrl: () => new Promise<string>(() => {}),
      fetchImpl: (() => new Promise<Response>(() => {})) as typeof fetch,
    });
    const { result } = renderHook(() => useRagConversation(client));

    act(() => {
      void result.current.ask('stuck question');
    });
    expect(result.current.loading).toBe(true);
    act(() => {
      result.current.reset();
    });

    expect(result.current.loading).toBe(false);
    expect(result.current.conversation).toEqual({ turns: [] });
  });

  it('after a reset, a new question gets its own answer, not the old one', async () => {
    let calls = 0;
    const releases: Array<(r: Response) => void> = [];
    const fetchImpl = (() =>
      new Promise<Response>((resolve) => {
        calls += 1;
        releases.push(resolve);
      })) as typeof fetch;
    const client = new RagClient({ apiBaseUrl: () => 'https://api.example.com', fetchImpl });
    const { result } = renderHook(() => useRagConversation(client));
    const ok = (id: string) =>
      new Response(JSON.stringify(answer(id, `s-${id}`)), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });

    let first: Promise<RagResult | null> = Promise.resolve(null);
    let second: Promise<RagResult | null> = Promise.resolve(null);
    act(() => {
      first = result.current.ask('old');
    });
    await act(async () => {
      for (let i = 0; i < 10; i += 1) await Promise.resolve();
    });
    act(() => {
      result.current.reset();
    });
    act(() => {
      second = result.current.ask('new');
    });
    await act(async () => {
      for (let i = 0; i < 10; i += 1) await Promise.resolve();
    });
    await act(async () => {
      releases[0]?.(ok('old'));
      releases[1]?.(ok('new'));
      await Promise.all([first, second]);
    });

    expect(calls).toBe(2);
    expect(await first).toBeNull();
    expect(result.current.conversation.turns.map((t) => t.question)).toEqual(['new']);
    expect(result.current.loading).toBe(false);
  });
});
