// Twin of test_allowlist.py: the GitLab project list and the Confluence space list live in a JSON file
// bundled in the deployment package, not in a Lambda env var (the env vars are capped at 4 KB in total). The
// loader is the trust boundary: a missing, empty or malformed file stops the Lambda at cold start, so a bad
// file can never turn into "index everything" (ADR-0010).
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { bundleDir, loadAllowlist } from '../aws/allowlist.js';

describe('TestLoadAllowlist', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'allowlist-'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const write = (text: string, name = 'allowed-projects.json') => writeFileSync(join(dir, name), text, 'utf8');
  const load = () => loadAllowlist('allowed-projects.json', dir);

  it('returns the entries in file order', () => {
    write(JSON.stringify(['team/repo-b', 'team/repo-a']));
    expect(load()).toEqual(['team/repo-b', 'team/repo-a']);
  });

  it('loads 960 entries that would not fit in an env var', () => {
    const entries = Array.from({ length: 960 }, (_, i) => `group/subgroup/project-${String(i).padStart(4, '0')}`);
    write(JSON.stringify(entries));
    const loaded = load();
    expect(loaded).toHaveLength(960);
    expect(loaded.join(',').length).toBeGreaterThan(4096);
  });

  it('strips blanks around entries', () => {
    write(JSON.stringify(['  team/repo-a  ']));
    expect(load()).toEqual(['team/repo-a']);
  });

  it('missing file fails loudly', () => {
    expect(load).toThrow(/allowed-projects.json.*missing/);
  });

  it('empty list fails loudly', () => {
    write('[]');
    expect(load).toThrow(/allowed-projects.json.*empty/);
  });

  it('empty file fails loudly', () => {
    write('');
    expect(load).toThrow(/allowed-projects.json.*not valid JSON/);
  });

  it('malformed json fails loudly', () => {
    write('["team/repo-a",');
    expect(load).toThrow(/allowed-projects.json.*not valid JSON/);
  });

  it('an object instead of a list fails loudly', () => {
    write('{"projects": ["team/repo-a"]}');
    expect(load).toThrow(/allowed-projects.json.*JSON array/);
  });

  it('a non string entry fails loudly', () => {
    write(JSON.stringify(['team/repo-a', 7]));
    expect(load).toThrow(/allowed-projects.json.*non-empty strings/);
  });

  it('a blank entry fails loudly', () => {
    write(JSON.stringify(['team/repo-a', '  ']));
    expect(load).toThrow(/allowed-projects.json.*non-empty strings/);
  });

  // A path that is a `/`-prefix of another would let a removed scope's prefix hold a
  // configured scope's objects, or the reverse. A shared name start (`a/b`, `a/bc`) is no overlap.
  it('a path that is a /-prefix of another fails loudly', () => {
    write(JSON.stringify(['team/repo-a', 'team', 'other']));
    expect(load).toThrow(expect.objectContaining({ name: 'ConfigError', message: expect.stringMatching(/"team".*"team\/repo-a"/) }));
    write(JSON.stringify(['a/b/c', 'a/b']));
    expect(load).toThrow(expect.objectContaining({ name: 'ConfigError' }));
    write(JSON.stringify(['a/b', 'a/bc']));
    expect(load()).toEqual(['a/b', 'a/bc']);
  });

  it('the directory is the package root of the Lambda', () => {
    // In the Lambda package the files sit next to the bundle (LAMBDA_TASK_ROOT, /var/task).
    expect(bundleDir({ LAMBDA_TASK_ROOT: '/var/task' })).toBe('/var/task');
    expect(() => bundleDir({})).toThrow('missing required env var: LAMBDA_TASK_ROOT');
  });

  // Added: only a missing file is "missing"; any other read error is not hidden behind that message.
  it('a directory in place of the file is not reported as missing', () => {
    mkdirSync(join(dir, 'allowed-projects.json'));
    expect(load).toThrow(/EISDIR|illegal operation/);
  });

  it('the failures are named errors', () => {
    expect(load).toThrow(expect.objectContaining({ name: 'ConfigError' }));
  });
});
