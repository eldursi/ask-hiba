// The source credentials in Secrets Manager. Importer handlers read the secret per invocation and never log it.
import { GetSecretValueCommand, type SecretsManagerClient } from '@aws-sdk/client-secrets-manager';

export type SecretsSender = Pick<SecretsManagerClient, 'send'>;

/** The secret as stored: a raw token, or a JSON blob `{"token": "..."}`. */
export const readGitLabToken = async (client: SecretsSender, secretArn: string): Promise<string> => {
  const { SecretString } = await client.send(new GetSecretValueCommand({ SecretId: secretArn }));
  const secret = SecretString ?? '';
  try {
    const parsed: unknown = JSON.parse(secret);
    if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) && 'token' in parsed)
      return String(parsed.token);
  } catch {
    // not JSON: the secret is the raw token
  }
  return secret;
};

/** The secret is a JSON blob `{"email": "...", "token": "..."}` (Confluence Cloud Basic auth). */
export const readConfluenceCredentials = async (
  client: SecretsSender,
  secretArn: string,
): Promise<{ email: string; token: string }> => {
  const { SecretString } = await client.send(new GetSecretValueCommand({ SecretId: secretArn }));
  const missing = "Confluence secret must contain both 'email' and 'token'";
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(SecretString || '{}') as Record<string, unknown>;
  } catch {
    throw new Error(missing); // no cause: the JSON.parse message quotes the start of the secret
  }
  const email = String(parsed.email ?? '');
  const token = String(parsed.token ?? '');
  if (!email || !token) throw new Error(missing);
  return { email, token };
};
