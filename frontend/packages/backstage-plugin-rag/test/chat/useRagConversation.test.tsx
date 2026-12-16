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

function answer(traceId: string, sessionId?: string): RagAnswer {
  return {
    answer: `answer ${traceId}`,
    citations: [],
    refused: false,
    traceId,
    ...(sessionId ? { sessionId } : {}),
  };
}

/** Answers each `/query` with the next body in the list and records the session header it got. */
function scriptedClient(...bodies: RagAnswer[]): { client: RagClient; calls: Call[] } {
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
}

describe('useRagConversation', () => {
  it('a reset while a question is in flight drops its late answer', async () => {
    let release: (r: Response) => void = () => {};
    const fetchImpl = (() => new Promise<Response>((resolve) => { release = resolve; })) as typeof fetch;
    const client = new RagClient({ apiBaseUrl: () => 'https://api.example.com', fetchImpl });
    const { result } = renderHook(() => useRagConversation(client));

    let asked: Promise<RagResult | null> = Promise.resolve(null);
    act(() => { asked = result.current.ask('slow question'); });
    act(() => { result.current.reset(); });
    await act(async () => {
      release(new Response(JSON.stringify(answer('late', 's-late')), { status: 200, headers: { 'content-type': 'application/json' } }));
      await asked;
    });

    expect(result.current.conversation).toEqual({ turns: [] });
    expect(result.current.loading).toBe(false);
  });
});
