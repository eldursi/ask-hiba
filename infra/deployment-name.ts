// The deployment name of a dev branch copy. Context `deploymentName` (set by scripts/deploy-dev.sh from the git
// branch) puts a short suffix on every fixed physical name, so 2 copies of HIBA can live in 1 account. Without it
// every name stays exactly as production has it. Resource names that CloudFormation generates (buckets, tables,
// roles, functions, secrets, the dashboard) already hold the stack name or a random part, so they need nothing.
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { realpathSync } from 'node:fs';
import type { IConstruct } from 'constructs';

/**
 * The longest suffix. The tightest name is the application inference profile, `AskHibaRetrievalStack-<suffix>-non-answer-check-<8 hex>`
 * in 64 characters: 22 + suffix + 18 + 8 leaves 16.
 */
export const DEPLOYMENT_NAME_MAX = 16;
const HASH_LENGTH = 6;

/**
 * The suffix for a raw deployment name (a branch name), or undefined when none is set.
 * The result holds lower case letters, digits and single hyphens, starts and ends with a letter or digit, and is at most
 * DEPLOYMENT_NAME_MAX long. A name that sanitising or truncating changed gets a hash of the full raw name, so
 * `feat/x`, `feat-x` and `Feat-X` stay 3 different names.
 */
export const parseDeploymentName = (raw: unknown): string | undefined => {
  if (raw === undefined || raw === null || raw === '') return undefined;
  if (typeof raw !== 'string') throw new Error('context deploymentName must be a string');
  const slug = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (slug === '') throw new Error(`context deploymentName "${raw}" has no letter or digit`);
  if (slug === raw && slug.length <= DEPLOYMENT_NAME_MAX) return slug;
  const hash = createHash('sha256').update(raw).digest('hex').slice(0, HASH_LENGTH);
  const room = DEPLOYMENT_NAME_MAX - HASH_LENGTH - 1;
  return `${slug.slice(0, room).replace(/-+$/, '')}-${hash}`;
};

/** `<base>-<suffix>`, or the base itself when there is no suffix. */
export const withSuffix = (base: string, suffix: string | undefined, separator = '-'): string =>
  suffix === undefined ? base : `${base}${separator}${suffix}`;

/** The suffix of the app that holds `scope`: undefined in production and in a plain dev deploy. */
export const deploymentSuffix = (scope: IConstruct): string | undefined =>
  parseDeploymentName(scope.node.tryGetContext('deploymentName'));

/** `base` with the app's suffix. */
export const scopedName = (scope: IConstruct, base: string, separator = '-'): string =>
  withSuffix(base, deploymentSuffix(scope), separator);

/** The name of a stack of this app, for scripts: `stackNameFor('AskHibaRetrievalStack', raw)`. */
export const stackNameFor = (base: string, rawDeploymentName?: string): string =>
  withSuffix(base, parseDeploymentName(rawDeploymentName));

// `tsx infra/deployment-name.ts <raw name>` prints the suffix (nothing when there is none). deploy-dev.sh and
// try-it.sh call it, so the scripts and the stacks compute the name in 1 place.
if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const suffix = parseDeploymentName(process.argv[2]);
    if (suffix !== undefined) console.log(suffix);
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    process.exitCode = 1;
  }
}
