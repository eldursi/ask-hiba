// The declared Node version (engines, .nvmrc, CI images) must be the one the Lambdas run on. The
// Lambda runtime in infra/ is the source of truth; a stale declaration misleads more than none.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { repoPath, walkFiles } from './support/repo.js';

/** The Node major every Lambda in `infra/` is deployed on. */
const lambdaNodeMajor = (): number => {
  const found = new Set<number>();
  for (const file of walkFiles(repoPath('infra'), (name) => name.endsWith('.ts'))) {
    for (const [, major] of readFileSync(file, 'utf8').matchAll(/NODEJS_(\d+)_X/g)) found.add(Number(major));
  }
  // A mixed set is its own defect: two runtimes means one of them is unintended.
  expect([...found], 'infra declares more than one Node Lambda runtime').toHaveLength(1);
  return [...found][0]!;
};

const LAMBDA_MAJOR = lambdaNodeMajor();

describe('the declared Node version matches what the code deploys on', () => {
  it('package.json engines.node admits the Lambda runtime major and nothing older', () => {
    const pkg = JSON.parse(readFileSync(repoPath('package.json'), 'utf8')) as {
      engines?: { node?: string };
    };
    expect(pkg.engines?.node, 'declare engines.node so npm warns on a mismatch').toBeDefined();
    const floor = Number(/(\d+)/.exec(pkg.engines!.node!)?.[1]);
    expect(floor, `engines.node should floor at ${LAMBDA_MAJOR}, the Lambda runtime`).toBe(LAMBDA_MAJOR);
  });

  it('.nvmrc selects the Lambda runtime major, so tooling picks it by default', () => {
    const nvmrc = readFileSync(repoPath('.nvmrc'), 'utf8').trim();
    expect(Number(nvmrc.replace(/^v/, '').split('.')[0])).toBe(LAMBDA_MAJOR);
  });

  it('every node CI image pins the same major', () => {
    // A runner on a different major than the Lambdas would validate a build nobody ships.
    const ci = readFileSync(repoPath('.gitlab-ci.yml'), 'utf8');
    const majors = [...ci.matchAll(/image:\s*node:(\d+)/g)].map((m) => Number(m[1]));
    expect(majors.length, 'no node image found in .gitlab-ci.yml').toBeGreaterThan(0);
    expect([...new Set(majors)], 'CI node images disagree with the Lambda runtime').toEqual([LAMBDA_MAJOR]);
  });
});
