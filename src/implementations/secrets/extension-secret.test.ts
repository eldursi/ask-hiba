// Reads the secret-header mode's secret through the AWS Parameters and Secrets
// Lambda Extension, with a stubbed fetch: zero AWS.
import { afterEach, describe, it, expect, vi } from 'vitest';
import { extensionSecret } from './extension-secret.js';

const ARN = 'arn:aws:secretsmanager:eu-west-1:111122223333:secret:RagProxySecret-abc';
const ENV = { AWS_SESSION_TOKEN: 'session-token', PARAMETERS_SECRETS_EXTENSION_HTTP_PORT: '2773' };

const reply = (status: number, body: unknown) => {
  return vi.fn(async () => new Response(JSON.stringify(body), { status }));
};

describe('extensionSecret', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('asks the extension for the secret with the session token, once per cold start', async () => {
    const fetchFn = reply(200, { SecretString: 'the-value' });
    vi.stubGlobal('fetch', fetchFn);
    const read = extensionSecret(ARN, ENV);
    expect(await read()).toBe('the-value');
    expect(await read()).toBe('the-value');
    expect(fetchFn).toHaveBeenCalledTimes(1);
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`http://localhost:2773/secretsmanager/get?secretId=${encodeURIComponent(ARN)}`);
    expect(init.headers).toEqual({ 'X-Aws-Parameters-Secrets-Token': 'session-token' });
  });

  it('refuses the request on an empty secret and on an extension error, and retries the next time', async () => {
    vi.stubGlobal('fetch', reply(200, { SecretString: '' }));
    const empty = extensionSecret(ARN, ENV);
    await expect(empty()).rejects.toThrow(/empty/);

    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce(new Response('{"message":"not ready"}', { status: 400 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ SecretString: 'v2' }), { status: 200 }));
    vi.stubGlobal('fetch', fetchFn);
    const read = extensionSecret(ARN, ENV);
    await expect(read()).rejects.toThrow(/400/);
    expect(await read()).toBe('v2');
  });
});
