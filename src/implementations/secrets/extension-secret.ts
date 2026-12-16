// Reads one Secrets Manager secret through the AWS Parameters and Secrets Lambda Extension (a layer
// the query Lambda carries only in secret-header mode). The extension serves
// GetSecretValue on localhost, so no Secrets Manager SDK client is bundled. The request carries the
// function's session token, as the extension requires:
// https://docs.aws.amazon.com/secretsmanager/latest/userguide/retrieving-secrets_lambda.html
//
// The value is read once per cold start: the first successful read is kept for the life of the
// execution environment. A failed read is not kept, so the next request tries again. Until a read
// succeeds every request fails, which refuses the request: no request passes without a known secret.
const DEFAULT_EXTENSION_PORT = '2773';

export function extensionSecret(
  secretId: string,
  env: NodeJS.ProcessEnv,
): () => Promise<string> {
  let value: Promise<string> | undefined;
  const read = async (): Promise<string> => {
    const port = env.PARAMETERS_SECRETS_EXTENSION_HTTP_PORT || DEFAULT_EXTENSION_PORT;
    const res = await fetch(`http://localhost:${port}/secretsmanager/get?secretId=${encodeURIComponent(secretId)}`, {
      headers: { 'X-Aws-Parameters-Secrets-Token': env.AWS_SESSION_TOKEN ?? '' },
    });
    if (!res.ok) throw new Error(`secrets extension returned HTTP ${res.status}`);
    const { SecretString } = (await res.json()) as { SecretString?: unknown };
    if (typeof SecretString !== 'string' || SecretString === '') throw new Error('shared secret is empty');
    return SecretString;
  };
  return () => {
    value ??= read().catch((e: unknown) => {
      value = undefined;
      throw e;
    });
    return value;
  };
}
