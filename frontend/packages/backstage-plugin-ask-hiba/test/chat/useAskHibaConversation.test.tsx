import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { AskHibaClient } from '../../src/chat/client.js';
import { useAskHibaConversation } from '../../src/chat/hooks.js';
import type { AskHibaAnswer, AskHibaResult } from '../../src/chat/types.js';

/**
 * `useAskHibaConversation`: the thread the chat shows. Each question sends back
 * the session the last answer ended in; "New conversation" forgets the turns and the session.
 * Timeout, cancel and unmount come from `useAskHibaQuery`, pinned in `useAskHibaQuery.test.tsx`.
 */

const answer = (traceId: string, sessionId?: string): AskHibaAnswer => {
  return {
    answer: `answer ${traceId}`,
    citations: [],
    refused: false,
    traceId,
    ...(sessionId ? { sessionId } : {}),
  };
};

describe('useAskHibaConversation', () => {
  it('a reset while a question is in flight drops its late answer', async () => {
    let release: (r: Response) => void = () => {};
    const fetchImpl = (() =>
      new Promise<Response>((resolve) => {
        release = resolve;
      })) as typeof fetch;
    const client = new AskHibaClient({ apiBaseUrl: () => 'https://api.example.com', fetchImpl });
    const { result } = renderHook(() => useAskHibaConversation(client));

    let asked: Promise<AskHibaResult | null> = Promise.resolve(null);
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
    const client = new AskHibaClient({
      apiBaseUrl: () => new Promise<string>(() => {}),
      fetchImpl: (() => new Promise<Response>(() => {})) as typeof fetch,
    });
    const { result } = renderHook(() => useAskHibaConversation(client));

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
    const client = new AskHibaClient({ apiBaseUrl: () => 'https://api.example.com', fetchImpl });
    const { result } = renderHook(() => useAskHibaConversation(client));
    const ok = (id: string) =>
      new Response(JSON.stringify(answer(id, `s-${id}`)), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });

    let first: Promise<AskHibaResult | null> = Promise.resolve(null);
    let second: Promise<AskHibaResult | null> = Promise.resolve(null);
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
  describe('pendingQuestion', () => {
    // Every fetch parks until the test releases it, in call order.
    const setup = () => {
      const releases: Array<(r: Response) => void> = [];
      const fetchImpl = (() =>
        new Promise<Response>((resolve) => {
          releases.push(resolve);
        })) as typeof fetch;
      const client = new AskHibaClient({ apiBaseUrl: () => 'https://api.example.com', fetchImpl });
      const ok = (id: string) =>
        new Response(JSON.stringify(answer(id, `s-${id}`)), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      const flush = () =>
        act(async () => {
          for (let i = 0; i < 10; i += 1) await Promise.resolve();
        });
      return { releases, ok, flush, hook: renderHook(() => useAskHibaConversation(client)) };
    };

    it('a normal answer clears pendingQuestion and adds the turn', async () => {
      const { releases, ok, flush, hook } = setup();
      const { result } = hook;
      expect(result.current.pendingQuestion).toBeNull();

      let asked: Promise<AskHibaResult | null> = Promise.resolve(null);
      act(() => {
        asked = result.current.ask('why?');
      });
      await flush();
      expect(result.current.pendingQuestion).toBe('why?');

      await act(async () => {
        releases[0]?.(ok('a'));
        await asked;
      });

      expect(result.current.pendingQuestion).toBeNull();
      expect(result.current.conversation.turns.map((t) => t.question)).toEqual(['why?']);
    });

    it('a superseded question settling first does not clear the newer pending question', async () => {
      const { releases, ok, flush, hook } = setup();
      const { result } = hook;

      let a: Promise<AskHibaResult | null> = Promise.resolve(null);
      act(() => {
        a = result.current.ask('A');
      });
      await flush();
      act(() => {
        void result.current.ask('B');
      });
      await flush();
      await act(async () => {
        releases[0]?.(ok('a'));
        await a;
      });

      expect(await a).toBeNull();
      expect(result.current.pendingQuestion).toBe('B');
      expect(result.current.conversation.turns).toEqual([]);
    });

    it('a question dropped by a reset does not clear the pending question asked after the reset', async () => {
      const { releases, ok, flush, hook } = setup();
      const { result } = hook;

      let a: Promise<AskHibaResult | null> = Promise.resolve(null);
      act(() => {
        a = result.current.ask('A');
      });
      await flush();
      act(() => {
        result.current.reset();
      });
      expect(result.current.pendingQuestion).toBeNull();
      act(() => {
        void result.current.ask('B');
      });
      await flush();
      await act(async () => {
        releases[0]?.(ok('a'));
        await a;
      });

      expect(await a).toBeNull();
      expect(result.current.pendingQuestion).toBe('B');
      expect(result.current.conversation.turns).toEqual([]);
    });

    it('the same text asked twice is tracked by request, not by text', async () => {
      const { releases, ok, flush, hook } = setup();
      const { result } = hook;

      let first: Promise<AskHibaResult | null> = Promise.resolve(null);
      let second: Promise<AskHibaResult | null> = Promise.resolve(null);
      act(() => {
        first = result.current.ask('same');
      });
      await flush();
      act(() => {
        second = result.current.ask('same');
      });
      await flush();
      await act(async () => {
        releases[0]?.(ok('first'));
        await first;
      });
      expect(await first).toBeNull();
      expect(result.current.pendingQuestion).toBe('same');

      await act(async () => {
        releases[1]?.(ok('second'));
        await second;
      });
      expect(result.current.pendingQuestion).toBeNull();
      expect(result.current.conversation.turns.map((t) => t.question)).toEqual(['same']);
    });
  });
});
