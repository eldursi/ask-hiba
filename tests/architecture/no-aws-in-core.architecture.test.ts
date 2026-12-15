// Architecture test (AGENTS.md rule 3, ADR-0012, ADR-0025): src/core, src/modules and ingestion/core import
// no AWS SDK or CDK, and their production code imports nothing from src/implementations. ESLint mirrors
// the first rule only.
// Static `from '...'` clauses only: a dynamic import would slip through.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { REPO, repoPath, walkFiles } from '../support/repo.js';

const ROOTS = ['src/core', 'src/modules', 'ingestion/core'];
const FORBIDDEN: ReadonlyArray<RegExp> = [
  /from\s+['"]@aws-sdk\//,
  /from\s+['"]aws-cdk-lib/,
  /from\s+['"]@aws-cdk\//,
  /from\s+['"]aws-cdk['"]/,
  /require\(\s*['"]@?aws-/,
];

const tsFiles = (dir: string): string[] => walkFiles(dir, (name) => name.endsWith('.ts'));

// Tests are exempt: a module test may import a fake from src/implementations/fake.
const IMPLEMENTATIONS_IMPORT = /from\s+['"][^'"]*\/implementations\/[^'"]*['"]/;

// Groups no-AWS checks by protected root so failures identify whether core or modules drifted.
describe('architecture: no AWS in core/modules (AGENTS.md rule 3)', () => {
  for (const root of ROOTS) {
    // Verifies one protected root at a time, because a precise failing path makes architecture
    // violations easier to fix without weakening the rule.
    it(`${root} imports no AWS SDK/CDK`, () => {
      const files = tsFiles(root);
      expect(files.length, `${root} has no .ts files: the scan would pass on nothing`).toBeGreaterThan(0);
      for (const file of files) {
        const src = readFileSync(file, 'utf8');
        for (const re of FORBIDDEN) {
          expect(re.test(src), `${file} must not match ${re}`).toBe(false);
        }
      }
    });

    // Same roots, second rule: nothing in core/modules may reach DOWN into the implementations layer.
    it(`${root} imports nothing from src/implementations (production code)`, () => {
      for (const file of tsFiles(root)) {
        if (file.endsWith('.test.ts')) continue;
        const src = readFileSync(file, 'utf8');
        expect(
          IMPLEMENTATIONS_IMPORT.test(src),
          `${file} must not import from src/implementations - the domain may not depend on the implementations layer`,
        ).toBe(false);
      }
    });
  }
});

// The scan itself: each import form it must refuse matches a FORBIDDEN pattern, so a violation in a
// root fails the test above.
it('the forbidden patterns match every AWS import form', () => {
  for (const line of [
    "import { S3Client } from '@aws-sdk/client-s3';",
    'import { Stack } from "aws-cdk-lib";',
    "import * as s3 from 'aws-cdk-lib/aws-s3';",
    "import { Template } from '@aws-cdk/assertions';",
    "const sdk = require('@aws-sdk/client-s3');",
  ]) {
    expect(FORBIDDEN.some((re) => re.test(line)), line).toBe(true);
  }
});

// Third rule (D-251): infra and the operator scripts take only types from src/. A value
// both sides share (a header name, a storage key, a runtime fact) lives in contracts/, so synth never
// loads Lambda code. Path strings such as a construct's ENTRY are not imports and stay allowed.
const IMPORT_CLAUSE = /(?:import|export)\s+([^;]*?)\s+from\s+['"]([^'"]+)['"]/g;
// No value-import exceptions remain: shared runtime values live in contracts/ (D-313).
const ALLOWED_VALUE_IMPORTS: ReadonlyArray<readonly [string, string]> = [];

const typeOnly = (clause: string): boolean => {
  if (/^type\s/.test(clause)) return true;
  const named = /^\{([^}]*)\}$/.exec(clause.trim());
  return named !== null && named[1]!.split(',').map((s) => s.trim()).filter(Boolean).every((s) => s.startsWith('type '));
};

const srcValueImports = (file: string): string[] => {
  const src = readFileSync(file, 'utf8');
  const out: string[] = [];
  for (const [, clause, spec] of src.matchAll(IMPORT_CLAUSE)) {
    if (!spec!.startsWith('.')) continue;
    const target = relative(REPO, resolve(dirname(file), spec!)).replace(/\.js$/, '.ts');
    if (!target.startsWith('src/') || typeOnly(clause!)) continue;
    const rel = relative(REPO, file);
    if (ALLOWED_VALUE_IMPORTS.some(([f, t]) => f === rel && t === target)) continue;
    out.push(`${rel} -> ${target}`);
  }
  return out;
};

describe('architecture: infra and scripts take only types from src/', () => {
  for (const root of ['infra', 'scripts']) {
    it(`${root} has no value import from src/ (production code)`, () => {
      const files = walkFiles(repoPath(root), (name) => /\.(ts|mjs)$/.test(name) && !/\.test\.ts$/.test(name));
      expect(files.length).toBeGreaterThan(0);
      expect(files.flatMap(srcValueImports), 'move the shared value to contracts/').toEqual([]);
    });
  }
});
