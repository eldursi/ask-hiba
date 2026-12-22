// No live document hands a reader a harmful command: an approval skip, an inline secret, a forged
// GITLAB_CI prefix, a registry install of an unpublished package, a destroy. Each check targets the
// hazard, not the substring: prose that quotes a pattern to warn about it is exempt.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { LIVE_DOCS, readDoc } from './support/live-docs.js';

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

describe('no document tells a HUMAN to skip the deploy approval prompt', () => {
  // `never` applies IAM changes unseen. It is correct only for the static-site stack (no IAM) and in
  // a CI job, where the protected manual job and the reviewed diff are the approval.
  it('pairs --require-approval never only with a static site or a CI job', () => {
    const offenders: string[] = [];
    for (const doc of LIVE_DOCS) {
      for (const line of readDoc(doc).split('\n')) {
        if (!line.includes('--require-approval never')) continue;
        if (line.trimStart().startsWith('>')) continue; // prose explaining WHY, not an instruction
        if (/RagDocsStack/.test(line)) continue; // no IAM surface
        if (/\bstage:|\bscript:/.test(line)) continue; // a CI pipeline definition, not a human
        offenders.push(`${doc}: ${line.trim().slice(0, 100)}`);
      }
    }
    expect(
      offenders,
      'Deploying RagIngestionStack/RagRetrievalStack must use --require-approval any-change, so ' +
        'IAM and security-group changes are shown before they are applied.',
    ).toEqual([]);
  });
});

describe('no document hands a live secret to the command line', () => {
  // An inline value lands in shell history and `ps`. Only the flag's argument is checked, so a table
  // that shows the JSON shape is fine.
  it('passes --secret-string a file:// reference, never an inline value', () => {
    const offenders: string[] = [];
    for (const doc of LIVE_DOCS) {
      for (const line of readDoc(doc).split('\n')) {
        // Blockquote prose quotes the bad pattern to warn about it - that is the warning, not
        // an instruction. Only command lines count.
        if (line.trimStart().startsWith('>')) continue;
        const m = line.match(/--secret-string\s+(\S+)/);
        if (!m) continue;
        if (m[1]!.startsWith('file://') || m[1]!.startsWith('"file://')) continue;
        offenders.push(`${doc}: ${line.trim().slice(0, 100)}`);
      }
    }
    expect(
      offenders,
      'Read the token with `read -rs` into a umask-077 file and pass file://<path>, so it never ' +
        'reaches shell history or the process table.',
    ).toEqual([]);
  });
});

describe('no document shows the production gate being defeated', () => {
  // The production script runs only in CI (GITLAB_CI); a laptop prefix gives a production deploy
  // with no approval. Prose about the variable is fine; only a command prefix fails.
  it('never prefixes a deploy command with GITLAB_CI=true', () => {
    const offenders: string[] = [];
    for (const doc of LIVE_DOCS) {
      for (const line of readDoc(doc).split('\n')) {
        if (!/GITLAB_CI\s*=\s*["']?true/.test(line)) continue;
        if (line.trimStart().startsWith('>')) continue; // a warning quoting the pattern
        if (!/\b(pnpm run deploy|deploy:production|cdk deploy|tsx scripts\/deploy)/.test(line)) continue;
        offenders.push(`${doc}: ${line.trim().slice(0, 100)}`);
      }
    }
    expect(
      offenders,
      'Setting GITLAB_CI yourself defeats the only approval gate, while the deploy still runs with ' +
        '--require-approval never. Show the command as the GitLab job runs it instead.',
    ).toEqual([]);
  });
});

describe('no document tells a host to install the plugin from a registry', () => {
  // @internal/plugin-rag is private and published nowhere, so a version range gives a registry 404;
  // the install path is the packed tarball. The check reads `private`, so it stops once the package is published.
  it('shows a version range only if the package is publishable', () => {
    const pkg = JSON.parse(
      readFileSync(new URL('../frontend/packages/backstage-plugin-rag/package.json', import.meta.url), 'utf8'),
    ) as { private?: boolean; name: string };
    if (pkg.private !== true) return; // publishable: a range is legitimate

    const offenders: string[] = [];
    for (const doc of LIVE_DOCS) {
      for (const line of readDoc(doc).split('\n')) {
        if (!line.includes(pkg.name)) continue;
        if (line.trimStart().startsWith('>')) continue;
        // A range like "^0.1.0" or "~0.1.0" or a bare "0.1.0" as the dependency value.
        if (/["']\s*:\s*["'][\^~]?\d+\.\d+\.\d+["']/.test(line)) offenders.push(`${doc}: ${line.trim().slice(0, 90)}`);
      }
    }
    expect(
      offenders,
      `${pkg.name} is private and published nowhere; a version range gives a registry E404. Install the ` +
        'packed tarball, which writes "file:…" itself.',
    ).toEqual([]);
  });
});

// package.json is read too: a bare destroy or bootstrap acts on every stack or on whatever
// credentials are active, so a script must name what it acts on.
describe('no package script offers a destructive CDK command without an explicit target', () => {
  it('never runs cdk destroy or bootstrap without naming what it acts on', () => {
    const scripts: Record<string, string> = JSON.parse(readFileSync('package.json', 'utf8')).scripts;
    const offenders = Object.entries(scripts)
      .filter(([, body]) => /\bcdk\s+(destroy|bootstrap)\b/.test(body))
      // A target is a named stack (Rag…), an aws:// bootstrap target, or an explicit --all the
      // author opted into. Anything else acts on the whole app, or on ambient credentials.
      .filter(([, body]) => !/(Rag[A-Za-z]*Stack|aws:\/\/|--all)/.test(body))
      .map(([name, body]) => `${name}: ${body}`);

    expect(
      offenders,
      'A bare `cdk destroy` targets every synthesised stack, and a bare `cdk bootstrap` targets ' +
        'whatever account is currently authenticated. Name the stacks, or the aws:// target, as ' +
        'every deploy document already does.',
    ).toEqual([]);
  });
});

// docs/deploy/hand-over.md writes a token to a temp file and removes it only after a successful call, so each such file
// must be git-ignored. The file names are read from the document.
describe('every file the secrets procedure writes a token into is git-ignored', () => {
  const doc = readDoc('docs/deploy/hand-over.md');

  /**
   * Files the doc redirects a token-bearing printf into (`printf '{"token":…}' > gl.json`).
   * A redirect to a file descriptor (`>&2`, a prompt on stderr) writes no file, so it is not a match.
   */
  const tokenFilesWrittenByTheDoc = (): string[] => {
    const names = [...doc.matchAll(/printf\s+'[^']*token[^']*'[^>]*>\s*(?!&)(\S+)/g)].map((m) => m[1]!);
    expect(names.length, 'no token-bearing redirect found - docs/deploy/hand-over.md changed shape').toBeGreaterThan(0);
    return [...new Set(names)];
  };

  it.each(tokenFilesWrittenByTheDoc())('%s is ignored by git', (file) => {
    // `git check-ignore` exits 0 only when a rule actually matches the path.
    const ignored = spawnSync('git', ['check-ignore', '-q', file], { cwd: REPO_ROOT }).status === 0;
    expect(
      ignored,
      `${file} holds a live credential mid-procedure and is NOT in .gitignore, so a failed ` +
        `put-secret-value leaves it stageable. Add it to .gitignore.`,
    ).toBe(true);
  });
});
