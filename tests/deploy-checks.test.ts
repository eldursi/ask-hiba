// scripts/deploy-checks.ts: the identity and cost-allocation-tag checks that `deploy-dev.sh --checks` and
// `deploy-production.ts review` share. The dev script's printed lines are pinned end to end in
// deploy-checks-cli.test.ts (a fake `aws` on PATH); this file pins the rules and the line format.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  costTagVerdict,
  formatVerdict,
  formatVerdictOneLine,
  identityVerdict,
  isDeployedStatus,
} from '../scripts/deploy-checks.js';

// Without the tag both budgets match no spend, so the monthly stop (the budget that sets the Spend stop)
// cannot fire.
describe('cost-allocation tag verdict', () => {
  it('passes when the tag is Active', () => {
    expect(costTagVerdict('Active', true).level).toBe('pass');
  });

  it('refuses when our stacks exist and the tag is Inactive', () => {
    const verdict = costTagVerdict('Inactive', true);
    expect(verdict.level).toBe('fail');
    expect(verdict.message).toMatch(/not Active.*monthly stop cannot fire/);
  });

  it('refuses when our stacks exist and the tag is not listed at all', () => {
    expect(costTagVerdict('', true).level).toBe('fail');
  });

  it('only warns on a first deploy: AWS lists the tag after tagged resources exist', () => {
    const verdict = costTagVerdict('Inactive', false);
    expect(verdict.level).toBe('warn');
    expect(verdict.message).toMatch(/first deploy/);
  });

  it('only warns when the status cannot be read: a failed read proves nothing', () => {
    expect(costTagVerdict(undefined, true).level).toBe('warn');
    expect(costTagVerdict(undefined, false).level).toBe('warn');
  });
});

describe('identity verdict', () => {
  it('passes when the signed-in account is the expected one', () => {
    expect(formatVerdict(identityVerdict('123456789012', '123456789012'))).toBe(
      'PASS account 123456789012 matches expectedAccountId',
    );
  });

  it('fails with a fix line for another account', () => {
    const verdict = identityVerdict('999999999999', '123456789012');
    expect(verdict.level).toBe('fail');
    expect(formatVerdict(verdict)).toContain(
      'FAIL account 999999999999 is not expectedAccountId 123456789012\n     fix: ',
    );
  });

  it('fails when no expected account is set', () => {
    expect(identityVerdict('123456789012', '').message).toBe(
      'expectedAccountId is not set (signed in to 123456789012)',
    );
  });
});

describe('verdict lines', () => {
  it('prints a note under a WARN and a fix under a FAIL, as deploy-dev.sh does', () => {
    expect(formatVerdict({ level: 'warn', message: 'm', next: 'n' })).toBe('WARN m\n     note: n');
    expect(formatVerdict({ level: 'fail', message: 'm', next: 'n' })).toBe('FAIL m\n     fix: n');
    expect(formatVerdict({ level: 'pass', message: 'm' })).toBe('PASS m');
  });

  it('joins the next step into one line for the production review', () => {
    expect(formatVerdictOneLine({ level: 'fail', message: 'm', next: 'n' })).toBe('m; n');
    expect(formatVerdictOneLine({ level: 'pass', message: 'm' })).toBe('m');
  });
});

describe('a rolled-back first create is not a deployed stack', () => {
  // A failed first create leaves the stack in ROLLBACK_COMPLETE with no deployed resources. Counting it
  // as deployed made the cost-tag and index-mode checks refuse a retry as if a real stack existed.
  it('does not count ROLLBACK_COMPLETE as deployed', () => {
    expect(isDeployedStatus('ROLLBACK_COMPLETE')).toBe(false);
  });

  it('counts every other status as deployed, so the checks fail closed', () => {
    for (const status of [
      'CREATE_COMPLETE',
      'UPDATE_COMPLETE',
      'UPDATE_ROLLBACK_COMPLETE',
      'REVIEW_IN_PROGRESS',
      'ROLLBACK_FAILED',
      'ROLLBACK_IN_PROGRESS',
      'CREATE_FAILED',
      'None',
      '',
    ]) {
      expect(isDeployedStatus(status), status).toBe(true);
    }
  });

  // stackExists needs AWS, so its use of isDeployedStatus is pinned in the source.
  it('is what stackExists returns for a stack that describe-stacks finds', () => {
    const source = readFileSync('scripts/deploy-checks.ts', 'utf8');
    const body = source.slice(source.indexOf('export const stackExists ='), source.indexOf('// Without an Active'));
    expect(body).toMatch(/'--query',\s*'Stacks\[0\]\.StackStatus'/);
    expect(body).toMatch(/return isDeployedStatus\(status\)/);
  });
});

describe('both deploy scripts use the shared checks', () => {
  it('deploy-production.ts imports them and deploy-dev.sh runs them', () => {
    expect(readFileSync('scripts/deploy-production.ts', 'utf8')).toContain("from './deploy-checks.js'");
    const dev = readFileSync('scripts/deploy-dev.sh', 'utf8');
    expect(dev).toContain('scripts/deploy-checks.ts identity');
    expect(dev).toContain('scripts/deploy-checks.ts cost-tag');
  });
});
