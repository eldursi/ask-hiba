// The allowlist loader: reads `allowed-projects.json` or `allowed-spaces.json` from the deployment package.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseAllowlist, required, type Env } from '../core/env.js';

/** In the Lambda package this is `LAMBDA_TASK_ROOT` (/var/task): the folder that holds the bundle and the list files. */
export const bundleDir = (env: Env): string => required('LAMBDA_TASK_ROOT', env);

/** Throws `ConfigError` on a missing, empty or malformed file (D-121, ADR-0010). */
export const loadAllowlist = (filename: string, baseDir: string): readonly string[] => {
  let text: string | null;
  try {
    text = readFileSync(join(baseDir, filename), 'utf8');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
    text = null;
  }
  return parseAllowlist(filename, text);
};
