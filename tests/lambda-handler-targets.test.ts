// Every `handler:` string a construct deploys names a function that exists, and every `entryFile:` of the
// ingestion Lambdas (ADR-0025) names a file that exports `handler`. The string has no compiler link, and unit
// tests import the functions directly, so a rename would pass them. Roots, handler strings and entry files are
// all read from disk, so a new Lambda is covered without a list.
import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { repoPath } from './support/repo.js';

const CONSTRUCTS = repoPath(join('infra', 'constructs'));

const constructFiles = (): string[] =>
  readdirSync(CONSTRUCTS).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'));

/**
 * Asset roots any construct declares, as `const X = join(dirname(fileURLToPath(import.meta.url)),
 * …segments)`. Collected across every construct because a handler string and the root it resolves
 * against need not sit in the same file.
 */
const declaredRoots = (): string[] => {
  const roots = constructFiles().flatMap((f) => {
    const src = readFileSync(join(CONSTRUCTS, f), 'utf8');
    return [...src.matchAll(/const \w+ = join\(\s*dirname\(fileURLToPath\(import\.meta\.url\)\),([^)]*)\)/g)].map((m) =>
      join(CONSTRUCTS, ...[...m[1]!.matchAll(/'([^']+)'/g)].map((s) => s[1]!)),
    );
  });
  return [...new Set(roots)];
};

/** Every `handler: '…'` string the constructs deploy. */
const handlerStrings = (): string[] => {
  const found = constructFiles().flatMap((f) =>
    [...readFileSync(join(CONSTRUCTS, f), 'utf8').matchAll(/handler: '([^']+)'/g)].map((m) => m[1]!),
  );
  return [...new Set(found)];
};

/** Every `entryFile: '…'` string the constructs pass to `ingestionFunction`. */
const entryFiles = (): string[] => {
  const found = constructFiles().flatMap((f) =>
    [...readFileSync(join(CONSTRUCTS, f), 'utf8').matchAll(/entryFile: '([^']+)'/g)].map((m) => m[1]!),
  );
  return [...new Set(found)];
};

/** Does `handler` name something that exists under `root`? */
const resolvesUnder = (root: string, handler: string): boolean => {
  const parts = handler.split('.');
  const fn = parts[parts.length - 1]!;
  if (/\.(ts|mjs|js)$/.test(root)) {
    // The root IS the entry file; the handler must be a bare exported identifier.
    return parts.length === 1 && exportsName(root, fn);
  }
  // The root is an entry directory (ingestion/handlers): a bare identifier is valid when every entry file in
  // it that a construct names exports that function.
  const inRoot = entryFiles().filter((file) => existsSync(join(root, file)));
  if (parts.length === 1 && inRoot.length > 0) return inRoot.every((file) => exportsName(join(root, file), fn));
  // Otherwise the leading segments are a file path within the root.
  const stem = join(root, ...parts.slice(0, -1));
  return ['.mjs', '.js', '.ts'].some((ext) => existsSync(stem + ext) && exportsName(stem + ext, fn));
};

const exportsName = (file: string, name: string): boolean => {
  return new RegExp(`export (const|function|async function) ${name}\\b`, 'm').test(readFileSync(file, 'utf8'));
};

describe('every deployed Lambda handler string names a function that exists', () => {
  it('finds handlers and roots to check, so this cannot pass by matching nothing', () => {
    // 1 distinct string: 'handler', which every Node.js Lambda uses.
    expect(
      handlerStrings().length,
      'no `handler:` strings found - the constructs changed shape',
    ).toBeGreaterThanOrEqual(1);
    expect(declaredRoots().length, 'no asset roots found - the constructs changed shape').toBeGreaterThan(2);
    // The 6 ingestion Lambdas: 2 importers, cleanup, acceptance, finalisation and the queue consumer.
    expect(entryFiles().length, 'no `entryFile:` strings found - the constructs changed shape').toBeGreaterThanOrEqual(
      6,
    );
  });

  it('resolves each ingestion entry file to a file that exports `handler`', () => {
    const roots = declaredRoots();
    const unresolved = entryFiles().filter(
      (file) => !roots.some((r) => existsSync(join(r, file)) && exportsName(join(r, file), 'handler')),
    );
    expect(
      unresolved,
      'an entryFile names nothing, or a file with no exported `handler`: the bundle would start no function',
    ).toEqual([]);
  });

  it('resolves each one against a declared asset root', () => {
    const roots = declaredRoots();
    const unresolved = handlerStrings().filter((h) => !roots.some((r) => resolvesUnder(r, h)));

    expect(
      unresolved,
      'A handler string naming nothing deploys a Lambda that cannot start, and no other test in ' +
        'this repository would catch it: the architecture tests compare the template string to their ' +
        'own copy of it, and the unit tests import the function directly rather than by name.',
    ).toEqual([]);
  });
});
