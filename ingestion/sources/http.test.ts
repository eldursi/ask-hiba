// `validatedHttpsBase`, `getJson`, `quote` and `urlencode` (ingestion/sources/http.ts).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HttpError } from '../core/retry.js';
import { getJson, InvalidSettingError, quote, urlencode, validatedHttpsBase } from './http.js';
import { fakeFetch, jsonResponse, noWaitRetry } from '../tests/support/fake-http.js';

describe('validated https base', () => {
  it('accepts a plain https url with a host and a path', () => {
    expect(validatedHttpsBase('https://api.atlassian.com/ex/confluence/x', 'S').pathname).toBe('/ex/confluence/x');
  });

  it('refuses anything else', () => {
    for (const bad of [
      'http://h',
      'https://u:p@h',
      'https://u@h',
      'https://h?q=1',
      'https://h#f',
      'https://',
      'not a url',
      'ftp://h',
    ]) {
      expect(() => validatedHttpsBase(bad, 'SETTING'), bad).toThrow(InvalidSettingError);
    }
    expect(() => validatedHttpsBase('http://h', 'SETTING')).toThrow(
      'SETTING must be a plain https URL, got "http://h"',
    );
  });
});

describe('quoting', () => {
  it('quote percent-encodes like urllib quote', () => {
    expect(quote('team/repo')).toBe('team%2Frepo');
    expect(quote("a b#?!'()*~_.-")).toBe('a%20b%23%3F%21%27%28%29%2A~_.-');
    expect(quote('docs/a b.md', '/')).toBe('docs/a%20b.md');
    expect(quote('é')).toBe('%C3%A9');
  });

  it('urlencode keeps the key order and writes a space as plus', () => {
    expect(urlencode({ from: 'a b', to: 'c~d', limit: 250 })).toBe('from=a+b&to=c~d&limit=250');
    expect(urlencode({ 'space-id': '1' })).toBe('space-id=1');
  });
});

describe('get json', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('returns the body and headers and keeps the rate limit header', async () => {
    const api = fakeFetch(() => jsonResponse({ a: 1 }, { 'x-ratelimit-remaining': '7', 'X-Next-Page': '2' }));
    vi.stubGlobal('fetch', api.fetch);
    const retry = noWaitRetry();
    const reply = await getJson('https://h/x', { K: 'v' }, retry);
    expect(reply.body).toEqual({ a: 1 });
    expect(reply.headers.get('x-next-page')).toBe('2');
    expect(retry.rateRemaining).toBe('7');
    expect(api.inits[0]).toMatchObject({ redirect: 'error', headers: { K: 'v', Accept: 'application/json' } });
  });

  it('an answer without the header clears the rate limit value', async () => {
    const retry = noWaitRetry();
    retry.rateRemaining = '5';
    vi.stubGlobal('fetch', fakeFetch(() => jsonResponse({})).fetch);
    await getJson('https://h/x', {}, retry);
    expect(retry.rateRemaining).toBeNull();
  });

  it('an error status throws HttpError with the headers after the retries', async () => {
    const api = fakeFetch(() => new Response('no', { status: 404, headers: { 'retry-after': '3' } }));
    vi.stubGlobal('fetch', api.fetch);
    await expect(getJson('https://h/x', {}, noWaitRetry())).rejects.toMatchObject({
      name: 'HttpError',
      status: 404,
      url: 'https://h/x',
    });
    expect(api.urls).toHaveLength(1);
    const down = fakeFetch(() => new Response('no', { status: 502 }));
    vi.stubGlobal('fetch', down.fetch);
    await expect(getJson('https://h/x', {}, noWaitRetry())).rejects.toBeInstanceOf(HttpError);
    expect(down.urls).toHaveLength(4);
  });

  it('an answer that is not utf-8 or not json fails and is not retried', async () => {
    for (const body of [new Uint8Array([0x7b, 0xff, 0x7d]), 'not json']) {
      const api = fakeFetch(() => new Response(body, { status: 200 }));
      vi.stubGlobal('fetch', api.fetch);
      await expect(getJson('https://h/x', {}, noWaitRetry())).rejects.toThrow();
      expect(api.urls).toHaveLength(1);
    }
  });
});
