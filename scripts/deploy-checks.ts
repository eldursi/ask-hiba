#!/usr/bin/env node
// deploy-checks.ts: the account checks that `deploy-dev.sh --checks` and `deploy-production.ts review`
// share: who is signed in, whether our stacks exist, and the `project` cost-allocation tag.
// The production script imports the functions. The dev script runs the commands (read-only):
//   pnpm exec tsx scripts/deploy-checks.ts identity --region <r> --expected <id|""> [--account-file <path>]
//   pnpm exec tsx scripts/deploy-checks.ts cost-tag --region <r> --stack <name> [--stack <name>...]
// Each command prints the PASS, WARN or FAIL lines of deploy-dev.sh and exits 1 on a FAIL.
// `identity` exits 2 when no account can be read: nothing else can run then.
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { ACCOUNT_ID, COST_TAG_KEY } from '../infra/config.js';

export interface Verdict {
  readonly level: 'pass' | 'warn' | 'fail';
  readonly message: string;
  /** What to do next: shown as `fix:` under a FAIL and `note:` under a WARN. */
  readonly next?: string;
}

/** The account ID the AWS CLI is signed in to. Throws when no identity can be read. */
export const callerAccountId = (region: string): string => {
  let output: string;
  try {
    output = execFileSync('aws', ['sts', 'get-caller-identity', '--region', region, '--output', 'json'], {
      encoding: 'utf8',
    });
  } catch {
    throw new Error('AWS identity is not resolvable; refusing before CDK can change anything');
  }
  let account: unknown;
  try {
    account = JSON.parse(output).Account;
  } catch {
    throw new Error('AWS identity response was not valid JSON');
  }
  if (typeof account !== 'string' || !ACCOUNT_ID.test(account))
    throw new Error('AWS identity response did not contain a valid account ID');
  return account;
};

/** The dev checks compare the signed-in account with `expectedAccountId` (empty when it is not set). */
export const identityVerdict = (account: string, expected: string): Verdict => {
  if (!expected) {
    return {
      level: 'fail',
      message: `expectedAccountId is not set (signed in to ${account})`,
      next: 'pass --context expectedAccountId=<12-digit account id> or export EXPECTED_ACCOUNT_ID',
    };
  }
  if (account === expected) return { level: 'pass', message: `account ${account} matches expectedAccountId` };
  return {
    level: 'fail',
    message: `account ${account} is not expectedAccountId ${expected}`,
    next: `sign in to account ${expected} (AWS_PROFILE=<profile for ${expected}>), or correct expectedAccountId`,
  };
};

/** A stack whose first create rolled back holds no deployed resources, so the checks treat it as a
 * first deploy. Every other status counts as deployed, so the checks fail closed. */
export const isDeployedStatus = (status: string): boolean => {
  return status !== 'ROLLBACK_COMPLETE';
};

export const stackExists = (name: string, region: string): boolean => {
  try {
    const status = execFileSync(
      'aws',
      [
        'cloudformation',
        'describe-stacks',
        '--stack-name',
        name,
        '--region',
        region,
        '--query',
        'Stacks[0].StackStatus',
        '--output',
        'text',
      ],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
    ).trim();
    return isDeployedStatus(status);
  } catch {
    return false;
  }
};

// Without an Active `project` cost-allocation tag both budgets match no spend, so the monthly stop
// cannot fire. AWS lists the tag only after tagged resources exist, so a first deploy only warns.
// `status` is undefined when the read failed (for example a role that may not read Billing data):
// that proves nothing, so it warns.
export const costTagVerdict = (status: string | undefined, stacksExist: boolean): Verdict => {
  const where = 'Billing, Cost allocation tags, User-defined (the management account in an Organization)';
  if (status === 'Active') return { level: 'pass', message: `cost-allocation tag ${COST_TAG_KEY} is Active` };
  if (status === undefined) {
    return {
      level: 'warn',
      message: `cost-allocation tag ${COST_TAG_KEY}: status could not be read (ce list-cost-allocation-tags failed)`,
      next: `check it in the account that pays the bill: Billing, Cost allocation tags, User-defined; the budgets match no spend until ${COST_TAG_KEY} is Active`,
    };
  }
  if (stacksExist) {
    return {
      level: 'fail',
      message: `cost-allocation tag ${COST_TAG_KEY} is not Active: the budgets match no spend and the monthly stop cannot fire`,
      next: `activate ${COST_TAG_KEY} in ${where}; see docs/deploy/hand-over.md, "Activate the cost tag"`,
    };
  }
  return {
    level: 'warn',
    message: `cost-allocation tag ${COST_TAG_KEY} is not Active (first deploy: no stack exists yet)`,
    next: `AWS shows the tag only after tagged resources exist; activate it after the first deploy in ${where}. From then on this check fails until it is Active`,
  };
};

/** The status of the cost tag; '' when AWS lists none; undefined when the read failed. */
export const readCostTagStatus = (): string | undefined => {
  try {
    const out = execFileSync(
      'aws',
      ['ce', 'list-cost-allocation-tags', '--tag-keys', COST_TAG_KEY, '--region', 'us-east-1', '--output', 'json'],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
    );
    const status: unknown = JSON.parse(out).CostAllocationTags?.[0]?.Status;
    return typeof status === 'string' ? status : '';
  } catch {
    return undefined;
  }
};

/** The verdict for the cost tag of the given stacks (a first deploy when none of them exists). */
export const costTagCheck = (stacks: readonly string[], region: string): Verdict =>
  costTagVerdict(
    readCostTagStatus(),
    stacks.some((name) => stackExists(name, region)),
  );

/** The lines `deploy-dev.sh` prints: `PASS message`, or `WARN message` / `FAIL message` and the next step. */
export const formatVerdict = (verdict: Verdict): string => {
  const head = `${verdict.level.toUpperCase()} ${verdict.message}`;
  if (verdict.level === 'pass' || !verdict.next) return head;
  return `${head}\n     ${verdict.level === 'fail' ? 'fix' : 'note'}: ${verdict.next}`;
};

/** The one-line form `deploy-production.ts review` prints and throws. */
export const formatVerdictOneLine = (verdict: Verdict): string =>
  `${verdict.message}${verdict.level !== 'pass' && verdict.next ? `; ${verdict.next}` : ''}`;

const values = (args: string[], name: string): string[] =>
  args.flatMap((arg, i) => (arg === name && args[i + 1] !== undefined ? [args[i + 1]] : []));

export const cli = (args: string[]): number => {
  const [command] = args;
  const region = values(args, '--region')[0] ?? 'eu-west-1';
  if (command === 'identity') {
    let account: string;
    try {
      account = callerAccountId(region);
    } catch {
      console.log(
        formatVerdict({
          level: 'fail',
          message: 'AWS credentials not resolvable',
          next: 'eval "$(aws configure export-credentials --profile <your-profile> --format env)", or run with AWS_PROFILE=<your-profile>',
        }),
      );
      return 2;
    }
    const accountFile = values(args, '--account-file')[0];
    if (accountFile) writeFileSync(accountFile, account);
    const verdict = identityVerdict(account, values(args, '--expected')[0] ?? '');
    console.log(formatVerdict(verdict));
    return verdict.level === 'fail' ? 1 : 0;
  }
  if (command === 'cost-tag') {
    const verdict = costTagCheck(values(args, '--stack'), region);
    console.log(formatVerdict(verdict));
    return verdict.level === 'fail' ? 1 : 0;
  }
  console.error('Usage: deploy-checks.ts <identity|cost-tag> --region <region> ...');
  return 64;
};

// Run only when this file IS the entry point, so a test can import it without running a check.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = cli(process.argv.slice(2));
}
