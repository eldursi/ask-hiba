import { describe, expect, it, vi } from 'vitest';
import { AskHibaClient } from '../../src/chat/client.js';
import {
  ASK_HIBA_CANCEL_ABORT_REASON,
  ASK_HIBA_ERROR_KIND,
  ASK_HIBA_TIMEOUT_ABORT_REASON,
} from '../../src/chat/errors.js';

/**
 * Discovery (`apiBaseUrl`) can stall. An abort or deadline during that wait must settle the call at
 * once and must never send a request when the lookup resolves late.
 */

const stalledClient = (): {
  client: AskHibaClient;
  fetchImpl: ReturnType<typeof vi.fn>;
  resolveUrl: (url: string) => void;
  rejectUrl: (e: Error) => void;
} => {
  let resolveUrl!: (url: string) => void;
  let rejectUrl!: (e: Error) => void;
  const pending = new Promise<string>((resolve, reject) => {
    resolveUrl = resolve;
    rejectUrl = reject;
  });
  const fetchImpl = vi.fn(async () => new Response('{}', { status: 200 }));
  const client = new AskHibaClient({ apiBaseUrl: () => pending, fetchImpl: fetchImpl as unknown as typeof fetch });
  return { client, fetchImpl, resolveUrl, rejectUrl };
};

const settledWithin = async (promise: Promise<unknown>): Promise<'settled' | 'pending'> => {
  return Promise.race([
    promise.then(() => 'settled' as const),
    new Promise<'pending'>((r) => setTimeout(() => r('pending'), 50)),
  ]);
};

describe('AskHibaClient with a stalled discovery lookup', () => {
  it('query settles as cancelled on abort and sends nothing when the lookup resolves late', async () => {
    const { client, fetchImpl, resolveUrl } = stalledClient();
    const controller = new AbortController();
    const result = client.query('q', { signal: controller.signal });
    controller.abort(ASK_HIBA_CANCEL_ABORT_REASON);
    expect(await settledWithin(result)).toBe('settled');
    expect(await result).toMatchObject({ ok: false, error: { kind: ASK_HIBA_ERROR_KIND.cancelled } });
    resolveUrl('https://api.example.com');
    await new Promise((r) => setTimeout(r, 10));
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('query settles as timeout on the deadline abort', async () => {
    const { client } = stalledClient();
    const controller = new AbortController();
    const result = client.query('q', { signal: controller.signal });
    controller.abort(ASK_HIBA_TIMEOUT_ABORT_REASON);
    expect(await settledWithin(result)).toBe('settled');
    expect(await result).toMatchObject({ ok: false, error: { kind: ASK_HIBA_ERROR_KIND.timeout } });
  });

  it('a lookup that rejects after the abort causes no unhandled rejection', async () => {
    const { client, rejectUrl } = stalledClient();
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    const controller = new AbortController();
    const result = client.query('q', { signal: controller.signal });
    controller.abort(ASK_HIBA_CANCEL_ABORT_REASON);
    await result;
    rejectUrl(new Error('discovery down'));
    await new Promise((r) => setTimeout(r, 10));
    process.off('unhandledRejection', unhandled);
    expect(unhandled).not.toHaveBeenCalled();
  });

  it('submitFeedback settles on abort and sends nothing when the lookup resolves late', async () => {
    const { client, fetchImpl, resolveUrl } = stalledClient();
    const controller = new AbortController();
    const result = client.submitFeedback({ traceId: 't', verdict: 'up' }, { signal: controller.signal });
    controller.abort(ASK_HIBA_CANCEL_ABORT_REASON);
    expect(await settledWithin(result)).toBe('settled');
    expect(await result).toEqual({ ok: false });
    resolveUrl('https://api.example.com');
    await new Promise((r) => setTimeout(r, 10));
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
