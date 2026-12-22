import { describe, expect, it, vi } from 'vitest';
import { RagClient } from '../../src/chat/client.js';
import { RAG_CANCEL_ABORT_REASON, RAG_ERROR_KIND, RAG_TIMEOUT_ABORT_REASON } from '../../src/chat/errors.js';

/**
 * Discovery (`apiBaseUrl`) is an async lookup. A Stop or the deadline during that lookup must never
 * send the request: an abort that still sends would count a question nobody waits for.
 */

const slowLookupClient = (): {
  client: RagClient;
  fetchImpl: ReturnType<typeof vi.fn>;
  resolveUrl: (url: string) => void;
  rejectUrl: (e: Error) => void;
} => {
  let resolveUrl!: (url: string) => void;
  let rejectUrl!: (e: Error) => void;
  const lookup = new Promise<string>((resolve, reject) => {
    resolveUrl = resolve;
    rejectUrl = reject;
  });
  const fetchImpl = vi.fn(async () => new Response('{}', { status: 200 }));
  const client = new RagClient({ apiBaseUrl: () => lookup, fetchImpl: fetchImpl as unknown as typeof fetch });
  return { client, fetchImpl, resolveUrl, rejectUrl };
};

describe('RagClient aborted during the discovery lookup', () => {
  it.each([
    [RAG_CANCEL_ABORT_REASON, RAG_ERROR_KIND.cancelled],
    [RAG_TIMEOUT_ABORT_REASON, RAG_ERROR_KIND.timeout],
  ])('query aborted with %s reports %s and sends nothing', async (reason, kind) => {
    const { client, fetchImpl, resolveUrl } = slowLookupClient();
    const controller = new AbortController();
    const result = client.query('q', { signal: controller.signal });

    controller.abort(reason);
    resolveUrl('https://api.example.com');

    expect(await result).toMatchObject({ ok: false, error: { kind } });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('query aborted while the lookup fails reports the abort, not a network error', async () => {
    const { client, fetchImpl, rejectUrl } = slowLookupClient();
    const controller = new AbortController();
    const result = client.query('q', { signal: controller.signal });

    controller.abort(RAG_CANCEL_ABORT_REASON);
    rejectUrl(new Error('discovery down'));

    expect(await result).toMatchObject({ ok: false, error: { kind: RAG_ERROR_KIND.cancelled } });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('submitFeedback aborted during the lookup sends nothing', async () => {
    const { client, fetchImpl, resolveUrl } = slowLookupClient();
    const controller = new AbortController();
    const result = client.submitFeedback({ traceId: 't', verdict: 'up' }, { signal: controller.signal });

    controller.abort(RAG_CANCEL_ABORT_REASON);
    resolveUrl('https://api.example.com');

    expect(await result).toEqual({ ok: false });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
