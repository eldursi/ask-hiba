// Architecture test: every interface in src/modules/interfaces that declares a method has a fake
// under src/implementations/fake, derived by reading both folders. Interfaces with fields only are data shapes,
// not services, and need no fake. tsc checks that each fake satisfies its interface; each implementation's own
// test checks behaviour. The real AnswerGeneration is tested in
// src/implementations/bedrock/answer-generation-fake-contract.test.ts.
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { repoPath } from '../support/repo.js';

/** Interfaces under src/modules/interfaces that declare at least 1 method. */
const serviceInterfaces = (): string[] => {
  const dir = repoPath(join('src', 'modules', 'interfaces'));
  const names = readdirSync(dir)
    .filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'))
    .flatMap((f) =>
      [...readFileSync(join(dir, f), 'utf8').matchAll(/export interface (\w+)[^{]*\{([\s\S]*?)\n\}/g)]
        .filter((m) => /^\s+(readonly\s+)?\w+\??\s*\(/m.test(m[2]!))
        .map((m) => m[1]!),
    );
  expect(names.length, 'no interfaces with methods found - src/modules/interfaces changed shape').toBeGreaterThan(0);
  return [...new Set(names)].sort();
};

/** Interfaces some fake declares it implements. */
const interfacesWithAFake = (): Set<string> => {
  const dir = repoPath(join('src', 'implementations', 'fake'));
  const implemented = readdirSync(dir)
    .filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'))
    .flatMap((f) => [...readFileSync(join(dir, f), 'utf8').matchAll(/implements (\w+)\b/g)].map((m) => m[1]!));
  expect(
    implemented.length,
    'no fake declares `implements <Interface>` - src/implementations/fake changed shape',
  ).toBeGreaterThan(0);
  return new Set(implemented);
};

describe('Every interface has a fake, as a rule rather than a list', () => {
  it('finds a fake implementing every interface that declares a method', () => {
    const withFake = interfacesWithAFake();
    const missing = serviceInterfaces().filter((p) => !withFake.has(p));

    expect(
      missing,
      'An interface with no fake cannot be exercised without AWS, which is what keeps src/core and ' +
        'src/modules testable. Add a fake under src/implementations/fake that ' +
        'declares `implements <Interface>`.',
    ).toEqual([]);
  });
});
