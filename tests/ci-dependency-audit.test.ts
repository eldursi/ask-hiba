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
