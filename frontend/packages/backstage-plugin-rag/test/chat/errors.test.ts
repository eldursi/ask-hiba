// The copy `ragErrorMessage` writes for the errors the client makes itself, and the pass-through
// for everything else.
import { describe, expect, it } from 'vitest';
import { ragErrorMessage } from '../../src/chat/answer-view.js';
import { RAG_ERROR_KIND, RAG_QUERY_TIMEOUT_MS } from '../../src/chat/errors.js';

describe('ragErrorMessage', () => {
  it('gives a timeout its own copy, naming the deadline the user actually waited', () => {
    const message = ragErrorMessage({ error: 'The request timed out.', kind: RAG_ERROR_KIND.timeout });
    expect(message).toContain(String(Math.round(RAG_QUERY_TIMEOUT_MS / 1000)));
    expect(message).toMatch(/again/i);
  });

  it('gives a cancellation different copy from a timeout', () => {
    const timeout = ragErrorMessage({ error: 'x', kind: RAG_ERROR_KIND.timeout });
    const cancelled = ragErrorMessage({ error: 'x', kind: RAG_ERROR_KIND.cancelled });
    expect(cancelled).not.toBe(timeout);
    expect(cancelled).toMatch(/cancel/i);
  });

  // The owner-approved text for a refused request.
  it('asks the reader to sign in again on a refused request', () => {
    const message = ragErrorMessage({ error: 'refused (HTTP 401)', kind: RAG_ERROR_KIND.notAllowed });
    expect(message).toBe('HIBA refused this request. If you use Backstage, sign in again.');
  });

  it('passes a backend error message through untouched', () => {
    expect(ragErrorMessage({ error: 'text is required', kind: 'retrieval/invalid-query' })).toBe('text is required');
  });

  it('passes a real network failure through untouched', () => {
    expect(ragErrorMessage({ error: 'Failed to fetch', kind: RAG_ERROR_KIND.network })).toBe('Failed to fetch');
  });
});
