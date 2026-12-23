// CI configuration has no runtime import: check artifact wiring so review/deploy use the same site build.
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

it('publishes site assets and passes them unchanged through production review to deploy', () => {
  const ci = readFileSync('.gitlab-ci.yml', 'utf8');
  const job = (name: string) => new RegExp(`^${name}:\\s*\\n((?:[ \\t].*\\n|\\n)*)`, 'm').exec(ci)?.[1] ?? '';
  expect(job('documentation')).toMatch(/artifacts:[\s\S]*paths:[\s\S]*- site\//);
  expect(job('deployment:review')).toMatch(/dependencies:\s*\n\s*- documentation/);
  expect(job('deployment:review')).not.toMatch(/\bneeds:/);
  expect(job('deployment:review')).toMatch(/artifacts:[\s\S]*paths:[\s\S]*- site\//);
  expect(job('deployment:production')).toMatch(/needs:[\s\S]*job: deployment:review[\s\S]*artifacts: true/);
});
