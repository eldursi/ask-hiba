// The validate stage scans production dependencies of both pnpm workspaces for high-severity advisories.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ci = readFileSync(resolve(__dirname, '..', '.gitlab-ci.yml'), 'utf8');
const job = /^dependency-audit:\s*\n((?:[ \t].*\n|\n)*)/m.exec(ci)?.[1] ?? '';

describe('.gitlab-ci.yml dependency-audit job', () => {
  it('is a validate job that audits the root and the frontend workspace', () => {
    expect(job, 'job dependency-audit is missing').not.toBe('');
    expect(job).toMatch(/stage:\s*validate\b/);
    expect(job).toContain('pnpm audit --prod --audit-level=high');
    expect(job).toMatch(/cd frontend\s*\n\s*- pnpm audit --prod --audit-level=high/);
  });
});

// The 2 manual production jobs and the AWS CLI they install. Read as text: no runner is available to a test.
const jobBody = (name: string): string => new RegExp(`^${name}:\\s*\\n((?:[ \\t].*\\n|\\n)*)`, 'm').exec(ci)?.[1] ?? '';
const installer = /^\.awscli-v2-setup:\s*\n((?:[ \t].*\n|\n)*)/m.exec(ci)?.[1] ?? '';

describe('.gitlab-ci.yml production jobs', () => {
  for (const name of ['deployment:review', 'deployment:production']) {
    it(`${name} runs only on the default branch, in the production resource group`, () => {
      const job = jobBody(name);
      expect(job, `job ${name} is missing`).not.toBe('');
      expect(job).toContain('$CI_COMMIT_BRANCH == $CI_DEFAULT_BRANCH');
      expect(job).toMatch(/resource_group:\s*production\b/);
    });
  }

  it('every Node job uses the same image tag', () => {
    const tags = [...ci.matchAll(/image:\s*(node:\S+)/g)].map((m) => m[1]);
    expect(tags.length).toBeGreaterThan(0);
    expect([...new Set(tags)]).toHaveLength(1);
  });

  it('installs a pinned AWS CLI v2 and verifies its SHA-256 before unzipping', () => {
    expect(installer, 'job template .awscli-v2-setup is missing').not.toBe('');
    expect(installer).toMatch(
      /awscli-exe-linux-\$\{?\w*\}?-\$\{?AWSCLI_VERSION\}?\.zip|awscli-exe-linux-\S*\d+\.\d+\.\d+\.zip/,
    );
    expect(installer).not.toMatch(/awscli-exe-linux-\$\(uname -m\)\.zip/); // the unversioned URL moves
    expect(ci).toMatch(/AWSCLI_VERSION:\s*"?\d+\.\d+\.\d+"?/);
    expect([...ci.matchAll(/AWSCLI_SHA256_(?:X86_64|AARCH64):\s*"?([0-9a-f]{64})"?/g)]).toHaveLength(2);
    const check = installer.indexOf('sha256sum -c');
    expect(check, 'no sha256sum -c').toBeGreaterThan(-1);
    expect(check).toBeLessThan(installer.indexOf('unzip -q'));
  });
});
