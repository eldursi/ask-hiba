// Repo paths and the 1 directory walk the repo-scanning tests share.
import { lstatSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPO = fileURLToPath(new URL('../..', import.meta.url));

/** Resolve a repo-relative path. */
export const repoPath = (rel: string): string => join(REPO, rel);

const SKIP = new Set(['node_modules', 'cdk.out', 'dist', 'build', 'site', '__pycache__', 'presentation']);

/**
 * Every file under `dir` whose name passes `keep`. Skips dependencies, build output, dot-directories
 * (.git, .venv, worktrees) and symlinks; a virtualenv's broken symlinks would throw on stat().
 * A missing `dir` throws, so a moved root cannot make a scan pass with 0 files.
 */
export const walkFiles = (dir: string, keep: (name: string) => boolean = () => true): string[] => {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    if (name.startsWith('.') || SKIP.has(name)) continue;
    const path = join(dir, name);
    const st = lstatSync(path);
    if (st.isSymbolicLink()) continue;
    if (st.isDirectory()) out.push(...walkFiles(path, keep));
    else if (keep(name)) out.push(path);
  }
  return out;
};
