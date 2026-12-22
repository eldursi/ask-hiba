// No tracked file (`git ls-files`, so the set that reaches a push) holds a credential. The patterns
// need enough entropy that documented placeholders such as `glpat-xxxx` cannot match. A dedicated
// secrets scanner would do this better; this is the in-repo check.
import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { repoPath } from './support/repo.js';

/** Credential shapes, each requiring more length than any placeholder in this repo uses. */
const CREDENTIALS: ReadonlyArray<readonly [string, RegExp]> = [
  ['GitLab personal access token', /glpat-[A-Za-z0-9_-]{20,}/],
  ['AWS access key id', /\bAKIA[0-9A-Z]{16}\b/],
  ['AWS secret access key', /aws_secret_access_key\s*[=:]\s*["']?[A-Za-z0-9/+=]{40}/i],
  ['Atlassian API token', /\bATATT[A-Za-z0-9_=-]{20,}/],
  ['GitHub token', /\bgh[pousr]_[A-Za-z0-9]{36,}/],
  ['private key block', /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/],
  ['Slack token', /\bxox[baprs]-[A-Za-z0-9-]{10,}/],
];

const trackedFiles = (): string[] => {
  // git ls-files IS the definition of "would be pushed" - it honours .gitignore, so a local .env
  // is out of scope and anything staged is in.
  return execFileSync('git', ['ls-files'], { cwd: repoPath('.'), encoding: 'utf8' })
    .split('\n')
    .filter(Boolean);
};

const FILES = trackedFiles();

describe('no tracked file carries a credential', () => {
  it('finds tracked files to scan', () => {
    // A scan over nothing passes trivially, and this check exists to notice exactly that class of
    // silence elsewhere - so it must not commit the same sin.
    expect(FILES.length).toBeGreaterThan(100);
  });

  it.each(CREDENTIALS)('contains no %s', (_label, pattern) => {
    const hits: string[] = [];
    for (const file of FILES) {
      let text: string;
      try {
        text = readFileSync(join(repoPath('.'), file), 'utf8');
      } catch {
        continue; // binary or unreadable; a credential in one is not the realistic case
      }
      const m = pattern.exec(text);
      // Report the file and the shape, never the value - a failing test must not print the secret
      // into CI logs, which is where it would then live forever.
      if (m) hits.push(`${file} (${m[0].length} chars)`);
    }
    expect(
      hits,
      'Rotate it first, then remove it. Deleting the line is not enough: the value stays in the ' +
        'object store and in every clone that already fetched it.',
    ).toEqual([]);
  });
});
