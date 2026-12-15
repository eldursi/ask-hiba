// The source credentials in Secrets Manager (twin of the secret reading tests of test_gitlab_client.py and
// test_confluence_client.py: the secret format is the importer's, the HTTP use of it is part B's).
import { GetSecretValueCommand } from '@aws-sdk/client-secrets-manager';
import { describe, expect, it } from 'vitest';
import { readConfluenceCredentials, readGitLabToken, type SecretsSender } from '../aws/secrets.js';

function secrets(value: string | undefined) {
  const asked: unknown[] = [];
  const client = { send: async (command: unknown) => {
    if (!(command instanceof GetSecretValueCommand)) throw new Error('unexpected command');
    asked.push(command.input.SecretId);
    return { SecretString: value };
  } } as unknown as SecretsSender;
  return { client, asked };
}

describe('TestGitLabToken', () => {
  it('a raw secret is the token', async () => {
    const { client, asked } = secrets('glpat-raw');
    expect(await readGitLabToken(client, 'arn:x')).toBe('glpat-raw');
    expect(asked).toEqual(['arn:x']);
  });

  it('a json secret holds the token', async () => {
    expect(await readGitLabToken(secrets('{"token": "glpat-json"}').client, 'arn:x')).toBe('glpat-json');
  });

  it('json without a token field and an empty secret fall back to the raw text', async () => {
    expect(await readGitLabToken(secrets('{"other": 1}').client, 'arn:x')).toBe('{"other": 1}');
    expect(await readGitLabToken(secrets('[1]').client, 'arn:x')).toBe('[1]');
    expect(await readGitLabToken(secrets(undefined).client, 'arn:x')).toBe('');
  });
});

describe('TestConfluenceCredentials', () => {
  it('email and token are read', async () => {
    expect(await readConfluenceCredentials(secrets('{"email": "e@x", "token": "t"}').client, 'arn:x')).toEqual({ email: 'e@x', token: 't' });
  });

  it('a secret without both fields fails with a clear message', async () => {
    for (const value of ['{"email": "e@x"}', '{"token": "t"}', '{}', '', undefined]) {
      await expect(readConfluenceCredentials(secrets(value).client, 'arn:x'), String(value)).rejects.toThrow("Confluence secret must contain both 'email' and 'token'");
    }
  });

  // JSON.parse puts the start of the text into its message, so a raw token would reach the logs.
  it('a secret that is not JSON fails with the same message, and the error holds no part of the secret', async () => {
    const error: unknown = await readConfluenceCredentials(secrets('not-json').client, 'arn:x').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe("Confluence secret must contain both 'email' and 'token'");
    expect((error as Error).cause).toBeUndefined();
  });
});
