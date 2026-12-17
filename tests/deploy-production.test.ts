// The production deploy gate (scripts/deploy-production.ts): its refusals, and one review of a valid config
// that runs up to CDK against stub `aws` and `pnpm` programs. The deploy branch's call order is pinned by reading the script source.
import { afterEach, describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { main, option, readReview, assertReviewed, assertTemplatesMatch, templatesSha256, costTagVerdict, indexModeVerdict, isDeployedStatus, type ReviewArtifact } from '../scripts/deploy-production.js';
import { readDeploymentConfig } from '../infra/deployment-config.js';
import { FILLED_CONFIG, PLACEHOLDER_CONFIG, writeConfig } from './support/deployment-fixture.js';

const CONFIG = writeConfig(PLACEHOLDER_CONFIG);
const { config, sha256 } = readDeploymentConfig(writeConfig(FILLED_CONFIG));
const HEAD = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();

function tmpFile(name: string, body: string): string {
  const path = join(mkdtempSync(join(tmpdir(), 'rag-deploy-')), name);
  writeFileSync(path, body);
  return path;
}

const validArtifact: ReviewArtifact = {
  version: 1,
  revision: HEAD,
  configSha256: sha256,
  accountId: config.expectedAccountId,
  targetStacks: config.targetStacks,
  templatesSha256: 'c'.repeat(64),
};

describe('deploy gate: a production deploy cannot be started outside CI', () => {
  it('refuses before touching config or AWS', () => {
    const previous = process.env.GITLAB_CI;
    delete process.env.GITLAB_CI;
    try {
      // No --config at all: if this reached config handling it would report a usage error instead,
      // which is how we know the CI gate is checked first and needs nothing external.
      expect(() => main(['deploy'])).toThrow(/GitLab CI only/);
    } finally {
      if (previous === undefined) delete process.env.GITLAB_CI; else process.env.GITLAB_CI = previous;
    }
  });
});

describe('deploy gate: the review artifact must match what is being deployed', () => {
  it('accepts an artifact for this revision, config and target', () => {
    expect(() => assertReviewed(validArtifact, sha256, config)).not.toThrow();
  });

  it('refuses an artifact from a different revision', () => {
    const stale = { ...validArtifact, revision: 'a'.repeat(40) };
    expect(() => assertReviewed(stale, sha256, config)).toThrow(/different git revision/);
  });

  it('refuses an artifact reviewed against different configuration', () => {
    // The scenario: someone reviews a diff, then edits the config before the deploy job runs.
    expect(() => assertReviewed(validArtifact, 'b'.repeat(64), config)).toThrow(/different deployment configuration/);
  });

  it('refuses an artifact for a different account', () => {
    const wrongAccount = { ...validArtifact, accountId: '999999999999' };
    expect(() => assertReviewed(wrongAccount, sha256, config)).toThrow(/does not match deployment configuration/);
  });

  it('refuses an artifact for different target stacks', () => {
    const wrongStacks = { ...validArtifact, targetStacks: [...config.targetStacks].reverse() };
    expect(() => assertReviewed(wrongStacks, sha256, config)).toThrow(/does not match deployment configuration/);
  });
});

describe('deploy gate: a malformed review artifact is rejected, not coerced', () => {
  it('refuses a file that is not JSON', () => {
    expect(() => readReview(tmpFile('r.json', 'not json'))).toThrow(/not a valid review artifact/);
  });

  it('refuses JSON that is not an object', () => {
    expect(() => readReview(tmpFile('r.json', '"a string"'))).toThrow(/not a review artifact/);
  });

  it('refuses an unknown artifact version', () => {
    const body = JSON.stringify({ ...validArtifact, version: 2 });
    expect(() => readReview(tmpFile('r.json', body))).toThrow(/unsupported review artifact shape/);
  });

  it('refuses an artifact missing a field, rather than defaulting it', () => {
    const { accountId: _dropped, ...withoutAccount } = validArtifact;
    expect(() => readReview(tmpFile('r.json', JSON.stringify(withoutAccount)))).toThrow(/unsupported review artifact shape/);
  });

  it('round-trips a valid artifact', () => {
    expect(readReview(tmpFile('r.json', JSON.stringify(validArtifact)))).toEqual(validArtifact);
  });
});

describe('deploy gate: option parsing', () => {
  it('reads a value', () => {
    expect(option(['deploy', '--config', 'x.json'], '--config')).toBe('x.json');
  });

  it('returns undefined for an absent flag', () => {
    expect(option(['deploy'], '--config')).toBeUndefined();
  });

  it('refuses a flag with no value rather than silently taking the next flag as one', () => {
    expect(() => option(['deploy', '--config', '--review-input', 'r.json'], '--config'))
      .toThrow(/--config requires a value/);
    expect(() => option(['deploy', '--config'], '--config')).toThrow(/--config requires a value/);
  });
});

// The placeholder gate is one line - `assertDeployableProductionConfig(config)` - and it sits ABOVE
// the review/deploy branch, so that single call guards both paths. Which is also why deleting it
// opens both at once, and why nothing noticing would be bad: every existing test here either calls
// that function directly, or drives `main(['deploy'])` and is satisfied by the GitLab-CI refusal
// that throws earlier, so this pins the call site itself.
//
// Drives the real entry point against a template config that still carries `replace-me` values. It cannot reach AWS: validation throws before `assertIdentity`.
describe('deploy gate: the placeholder check is wired, not merely exported', () => {
  for (const command of ['review', 'deploy'] as const) {
    it(`refuses the unfilled template through main(['${command}'])`, () => {
      const previous = process.env.GITLAB_CI;
      process.env.GITLAB_CI = 'true'; // clear the CI gate so the placeholder check is what refuses
      try {
        const out = join(mkdtempSync(join(tmpdir(), 'deploy-gate-')), 'review.json');
        const args = command === 'review'
          ? ['review', '--config', CONFIG, '--review-output', out]
          : ['deploy', '--config', CONFIG, '--review-input', out];
        expect(() => main(args)).toThrow(/destination facts|placeholder/);
      } finally {
        if (previous === undefined) delete process.env.GITLAB_CI; else process.env.GITLAB_CI = previous;
      }
    });
  }
});

// `deploy:review` checks the `project` cost-allocation tag with the rule that
// `deploy-dev.sh --checks` uses. Without the tag both budgets match no spend, so the monthly stop
// (the budget that sets the Spend stop) cannot fire.
describe('deploy gate: review refuses while the project cost tag is inactive', () => {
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

// Hybrid search needs an ENHANCED index; a CLASSIC index rejects every full-text query.
// CloudFormation has no index-mode property, so `deploy:review` reads it with the raw API.
describe('deploy gate: review refuses a CLASSIC vector index', () => {
  it('passes when the index is ENHANCED', () => {
    expect(indexModeVerdict('ENHANCED', true).level).toBe('pass');
  });

  it('refuses a CLASSIC index and names the in-place fix', () => {
    const verdict = indexModeVerdict('CLASSIC', true);
    expect(verdict.level).toBe('fail');
    expect(verdict.message).toMatch(/CLASSIC.*UpdateIndexMode.*when-a-step-fails\.md/);
  });

  it('refuses when the stack exists but the mode cannot be read', () => {
    expect(indexModeVerdict(undefined, true).level).toBe('fail');
  });

  it('only warns on a first deploy: the stack creates the index in a new bucket, which defaults to ENHANCED', () => {
    const verdict = indexModeVerdict(undefined, false);
    expect(verdict.level).toBe('warn');
    expect(verdict.message).toMatch(/first deploy/);
  });

});

// M8(c): the review artifact binds the synthesized CloudFormation templates, so the deploy job
// refuses when the code it synthesizes is not the code the reviewer saw. Only the top-level
// `*.template.json` files of cdk.out are hashed: asset folders are not, because every template names
// its assets by content hash (the S3 key and image tag in the template), so a changed asset changes
// its template.
function templateDir(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'rag-templates-'));
  for (const [name, body] of Object.entries(files)) writeFileSync(join(dir, name), body);
  return dir;
}

describe('deploy gate: templatesSha256 is stable and sensitive', () => {
  const base = { 'A.template.json': '{"a":1}', 'B.template.json': '{"b":2}' };

  it('returns 64 hex characters, the same on every call', () => {
    const dir = templateDir(base);
    expect(templatesSha256(dir)).toMatch(/^[0-9a-f]{64}$/);
    expect(templatesSha256(dir)).toBe(templatesSha256(dir));
  });

  it('does not depend on the order the files were written', () => {
    const reversed = templateDir({ 'B.template.json': base['B.template.json'], 'A.template.json': base['A.template.json'] });
    expect(templatesSha256(reversed)).toBe(templatesSha256(templateDir(base)));
  });

  it('changes when a template changes', () => {
    const changed = templateDir({ ...base, 'B.template.json': '{"b":3}' });
    expect(templatesSha256(changed)).not.toBe(templatesSha256(templateDir(base)));
  });

  it('changes when a template is added, removed or renamed', () => {
    const reference = templatesSha256(templateDir(base));
    expect(templatesSha256(templateDir({ ...base, 'C.template.json': '{}' }))).not.toBe(reference);
    expect(templatesSha256(templateDir({ 'A.template.json': base['A.template.json'] }))).not.toBe(reference);
    expect(templatesSha256(templateDir({ 'A.template.json': base['A.template.json'], 'Z.template.json': base['B.template.json'] }))).not.toBe(reference);
  });

  it('ignores files that are not templates (manifest, assets, folders)', () => {
    const dir = templateDir({ ...base, 'manifest.json': '{"x":1}', 'tree.json': '{}' });
    mkdirSync(join(dir, 'asset.abc123'));
    writeFileSync(join(dir, 'asset.abc123', 'index.js'), 'x');
    expect(templatesSha256(dir)).toBe(templatesSha256(templateDir(base)));
  });

  it('refuses a folder with no template rather than hashing nothing', () => {
    expect(() => templatesSha256(templateDir({ 'manifest.json': '{}' }))).toThrow(/no CloudFormation template/);
  });
});

describe('deploy gate: the deploy refuses when the templates differ from the review', () => {
  it('accepts the same hash', () => {
    expect(() => assertTemplatesMatch(validArtifact, validArtifact.templatesSha256)).not.toThrow();
  });

  it('refuses a different hash with a message that says what to do', () => {
    expect(() => assertTemplatesMatch(validArtifact, 'd'.repeat(64))).toThrow(/synthesized templates differ from the reviewed templates.*run the review job again/s);
  });

  it('refuses an artifact that carries no template hash', () => {
    const { templatesSha256: _dropped, ...old } = validArtifact;
    expect(() => readReview(tmpFile('r.json', JSON.stringify(old)))).toThrow(/unsupported review artifact shape/);
  });

  it('is wired: review stores the hash, the production step checks it before the CDK call', () => {
    const source = readFileSync('scripts/deploy-production.ts', 'utf8');
    expect(source).toContain('templatesSha256: synthesizedTemplatesSha256(config)');
    const check = source.indexOf('assertTemplatesMatch(review, synthesizedTemplatesSha256');
    expect(check).toBeGreaterThan(-1);
    expect(check).toBeLessThan(source.indexOf("runCdk('deploy', config)"));
  });
});

describe('deploy gate: a rolled-back first create is not a deployed stack', () => {
  // A failed first create leaves the stack in ROLLBACK_COMPLETE with no deployed resources. Counting it
  // as deployed made the cost-tag and index-mode checks refuse a retry as if a real stack existed.
  it('does not count ROLLBACK_COMPLETE as deployed', () => {
    expect(isDeployedStatus('ROLLBACK_COMPLETE')).toBe(false);
  });

  it('counts every other status as deployed, so the checks fail closed', () => {
    for (const status of ['CREATE_COMPLETE', 'UPDATE_COMPLETE', 'UPDATE_ROLLBACK_COMPLETE', 'REVIEW_IN_PROGRESS',
      'ROLLBACK_FAILED', 'ROLLBACK_IN_PROGRESS', 'CREATE_FAILED', 'None', '']) {
      expect(isDeployedStatus(status), status).toBe(true);
    }
  });

  // stackExists needs AWS, so its use of isDeployedStatus is pinned in the source.
  it('is what stackExists returns for a stack that describe-stacks finds', () => {
    const source = readFileSync('scripts/deploy-production.ts', 'utf8');
    const body = source.slice(source.indexOf('function stackExists('), source.indexOf('function assertCostTag('));
    expect(body).toMatch(/'--query', 'Stacks\[0\]\.StackStatus'/);
    expect(body).toMatch(/return isDeployedStatus\(status\)/);
  });
});

// A review of a filled, valid config against stub `aws` and `pnpm` programs on PATH. The `aws` stub answers what
// the gates read (the account, the cost tag, the inference profile) and finds no stack, so the review is a
// first deploy. The `pnpm` stub refuses `cdk diff`: the review reaches CDK and stops there, and nothing is deployed.
describe('deploy gate: a filled, valid config passes every gate up to CDK', () => {
  const originalPath = process.env.PATH;
  const originalCi = process.env.GITLAB_CI;
  afterEach(() => {
    process.env.PATH = originalPath;
    if (originalCi === undefined) delete process.env.GITLAB_CI; else process.env.GITLAB_CI = originalCi;
  });

  function stubPrograms(): { calls: () => string[] } {
    const dir = mkdtempSync(join(tmpdir(), 'rag-stub-bin-'));
    const log = join(dir, 'calls.log');
    const program = (name: string, body: string): void => {
      const path = join(dir, name);
      writeFileSync(path, `#!/bin/sh\necho "${name} $*" >> '${log}'\n${body}\n`);
      chmodSync(path, 0o755);
    };
    program('aws', `case "$1 $2" in
  "sts get-caller-identity") echo '{"Account":"${config.expectedAccountId}"}' ;;
  "ce list-cost-allocation-tags") echo '{"CostAllocationTags":[{"TagKey":"project","Status":"Active"}]}' ;;
  "bedrock get-inference-profile") echo '{"models":[{"modelArn":"arn:aws:bedrock:eu-west-1::foundation-model/example"},{"modelArn":"arn:aws:bedrock:eu-central-1::foundation-model/example"}]}' ;;
  *) echo "no such resource" >&2; exit 255 ;;
esac`);
    program('pnpm', 'exit 1');
    process.env.PATH = `${dir}:${originalPath}`;
    return { calls: () => (readFileSync(log, 'utf8').trim().split('\n')) };
  }

  it('checks the account, the cost tag, the models and the stacks, then calls cdk diff for the configured stacks', async () => {
    const stubs = stubPrograms();
    process.env.GITLAB_CI = 'true';
    const out = join(mkdtempSync(join(tmpdir(), 'deploy-gate-')), 'review.json');
    await expect(main(['review', '--config', writeConfig(FILLED_CONFIG), '--review-output', out])).rejects.toThrow(/Command failed: pnpm exec cdk diff/);
    const calls = stubs.calls();
    const first = (prefix: string): number => calls.findIndex((c) => c.startsWith(prefix));
    expect(first('aws sts get-caller-identity')).toBe(0);
    expect(first('aws ce list-cost-allocation-tags --tag-keys project')).toBeGreaterThan(0);
    expect(first('aws cloudformation describe-stacks --stack-name RagIngestionStack')).toBeGreaterThan(0);
    expect(first('aws cloudformation list-stack-resources --stack-name RagIngestionStack')).toBeGreaterThan(first('aws ce list-cost-allocation-tags'));
    expect(first('aws bedrock get-inference-profile')).toBeGreaterThan(first('aws cloudformation describe-stacks'));
    expect(calls.at(-1)).toMatch(/^pnpm exec cdk diff RagIngestionStack RagRetrievalStack /);
    expect(calls.at(-1)).toContain(`modelArn=${config.context.modelArn}`);
  });
});
