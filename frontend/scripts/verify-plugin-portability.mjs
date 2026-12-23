#!/usr/bin/env node
// Each Backstage plugin tarball must install into a Backstage checkout that has no access to this
// repository. Inside this workspace a devDependency or a sibling package always resolves, so
// typecheck, build and tests pass even when the tarball would not.
//
// This check packs the real tarball, unpacks it somewhere outside the repository, and inspects
// what a host would actually receive: no unresolvable dependency specifiers, no import of a package
// the manifest does not declare, and no relative import of a file the tarball does not carry
// (such as a non-code asset). It is deliberately offline and dependency-free.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const frontendDir = join(fileURLToPath(new URL('../packages/backstage-plugin-ask-hiba/', import.meta.url)));
const backendDir = join(fileURLToPath(new URL('../packages/backstage-plugin-ask-hiba-backend/', import.meta.url)));
const failures = [];
const note = (m) => console.log(`  ${m}`);

// Pack one plugin and inspect what a host would receive.
const checkPlugin = (pluginDir) => {
  const work = mkdtempSync(join(tmpdir(), 'ask-hiba-plugin-portability-'));
  try {
    // 1. Produce the real deliverable, exactly as a release would.
    const packed = execFileSync('pnpm', ['pack', '--pack-destination', work], {
      cwd: pluginDir,
      encoding: 'utf8',
    })
      .trim()
      .split('\n')
      .pop();
    const tarball = resolve(work, packed); // pnpm prints an absolute path
    note(`packed ${tarball}`);

    // 2. Unpack it where the source sibling does not exist.
    const extracted = join(work, 'host');
    execFileSync('mkdir', ['-p', extracted]);
    execFileSync('tar', ['-xzf', tarball, '-C', extracted]);
    const root = join(extracted, 'package');

    const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
    const bundled = new Set(manifest.bundleDependencies ?? manifest.bundledDependencies ?? []);

    // 3. No dependency may point at a path that only exists in this repository, unless the tarball
    //    carries that package itself.
    for (const [name, spec] of Object.entries(manifest.dependencies ?? {})) {
      if (typeof spec === 'string' && /^(file:|link:|\.\.?\/)/.test(spec) && !bundled.has(name)) {
        failures.push(`dependency ${name}="${spec}" cannot resolve outside this repo and is not bundled`);
      }
    }

    // 4. Nothing the host runs may import a package the host was not given.
    const walk = (dir) =>
      readdirSync(dir).flatMap((entry) => {
        const full = join(dir, entry);
        return statSync(full).isDirectory() ? walk(full) : [full];
      });
    const shipped = walk(root).filter((f) => /\.(js|mjs|cjs|d\.ts)$/.test(f) && !f.includes('/node_modules/'));
    const specifier = /(?:from|import|require)\s*\(?\s*['"]([^'".][^'"]*)['"]/g;
    // Relative specifiers must point at something the tarball actually carries.
    const relSpecifier = /(?:from|import|require)\s*\(?\s*['"](\.[^'"]*)['"]/g;

    const declared = new Set([
      ...Object.keys(manifest.dependencies ?? {}),
      ...Object.keys(manifest.peerDependencies ?? {}),
    ]);
    // Strip comments first: a usage example in a doc block is documentation, not a dependency.
    const stripComments = (text) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^[ \t]*\/\/.*$/gm, '');
    for (const file of shipped) {
      const text = stripComments(readFileSync(file, 'utf8'));
      for (const [, spec] of text.matchAll(specifier)) {
        if (spec.startsWith('node:')) continue; // Node builtins ship with the host
        const pkg = spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split('/')[0];
        if (!declared.has(pkg)) {
          failures.push(`${relative(root, file)} imports "${spec}", which the manifest never declares`);
          continue;
        }
        if (bundled.has(pkg)) {
          try {
            statSync(join(root, 'node_modules', pkg, 'package.json'));
          } catch {
            failures.push(
              `${relative(root, file)} imports bundled "${pkg}", but the tarball carries no node_modules/${pkg}`,
            );
          }
        }
      }
      for (const [, spec] of text.matchAll(relSpecifier)) {
        const target = join(dirname(file), spec);
        const candidates = [target, `${target}.js`, `${target}.d.ts`, join(target, 'index.js')];
        if (
          !candidates.some((c) => {
            try {
              statSync(c);
              return true;
            } catch {
              return false;
            }
          })
        ) {
          failures.push(`${relative(root, file)} imports "${spec}", which the tarball does not contain`);
        }
      }
    }

    note(`inspected ${shipped.length} shipped files`);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
};

checkPlugin(frontendDir);
checkPlugin(backendDir);

if (failures.length) {
  console.error('\nA Backstage plugin tarball is NOT portable:');
  for (const f of [...new Set(failures)]) console.error(`  - ${f}`);
  console.error('\nA host installing this tarball alone would fail to resolve it.');
  process.exit(1);
}
console.log('Both Backstage plugin tarballs are self-contained.');
