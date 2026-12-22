// Environment and allowlist readers for the importer handlers. They fail at cold start, not mid-run.

/** A missing required variable, or an allowlist file that is missing, empty or malformed. */
export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

export type Env = Readonly<Record<string, string | undefined>>;

export const required = (name: string, env: Env): string => {
  const value = env[name];
  if (!value) throw new ConfigError(`missing required env var: ${name}`);
  return value;
};

/** A required whole number of at least 0 (seconds, a rate): a bad value fails at the first call. */
export const requiredInt = (name: string, env: Env): number => {
  const text = required(name, env);
  const value = Number(text);
  if (!/^\d+$/.test(text) || !Number.isSafeInteger(value))
    throw new ConfigError(`env var ${name} must be a whole number of at least 0, got ${JSON.stringify(text)}`);
  return value;
};

/**
 * The allowlist file as a list: the GitLab project list or the Confluence space list, bundled in the
 * deployment package (`allowed-projects.json`, `allowed-spaces.json`), written at synth time from CDK
 * context. They are not Lambda env vars: env vars are capped at 4 KB in total, and 960 project paths join
 * to about 47 KB.
 *
 * This is the trust boundary of ADR-0010 (index only employee-readable sources configured for import). A
 * missing, empty or malformed file throws at cold start. There is no fallback that means "everything".
 * `text` is null when the file is missing.
 */
export const parseAllowlist = (filename: string, text: string | null): readonly string[] => {
  if (text === null)
    throw new ConfigError(`${filename} is missing from the deployment package (ADR-0010: no list, no import)`);
  let entries: unknown;
  try {
    entries = JSON.parse(text);
  } catch {
    throw new ConfigError(`${filename} is not valid JSON`);
  }
  if (!Array.isArray(entries)) throw new ConfigError(`${filename} must be a JSON array of strings`);
  if (entries.some((entry) => typeof entry !== 'string' || entry.trim() === '')) {
    throw new ConfigError(`${filename} must contain only non-empty strings`);
  }
  if (entries.length === 0) throw new ConfigError(`${filename} is empty: list the sources to import (ADR-0010)`);
  const paths = (entries as string[]).map((entry) => entry.trim());
  // A path that is a `/`-prefix of another shares its corpus prefix, so the cleanup of one could
  // delete the other's objects. `a/b` and `a/bc` share only a name start: no overlap.
  for (const path of paths) {
    const inner = paths.find((other) => other.startsWith(`${path}/`));
    if (inner !== undefined)
      throw new ConfigError(`${filename}: ${JSON.stringify(path)} is a /-prefix of ${JSON.stringify(inner)}`);
  }
  return paths;
};
