#!/usr/bin/env node
// Read-only check of deployed docs against the local build, including binary bytes with browser Accept headers.
// node scripts/check-docs.mjs --url https://<id>.execute-api.eu-west-1.amazonaws.com/prod/docs/index.html
import { readFileSync, readdirSync } from 'node:fs';
import { extname, join, relative, resolve, sep } from 'node:path';

const option = (name) => process.argv[process.argv.indexOf(name) + 1];
const suppliedUrl = process.argv.includes('--url') ? option('--url') : undefined;
if (!suppliedUrl) {
  console.error('Usage: node scripts/check-docs.mjs --url <docs-url> [--site site/]');
  process.exit(2);
}
const site = resolve(process.argv.includes('--site') ? option('--site') : 'site');
const types = {
  '.html': ['text/html'],
  '.css': ['text/css'],
  '.js': ['application/javascript', 'text/javascript'],
  '.json': ['application/json'],
  '.png': ['image/png'],
  '.gif': ['image/gif'],
  '.svg': ['image/svg+xml'],
  '.jpg': ['image/jpeg'],
  '.jpeg': ['image/jpeg'],
  '.webp': ['image/webp'],
  '.ico': ['image/x-icon', 'image/vnd.microsoft.icon'],
  '.woff2': ['font/woff2'],
  '.woff': ['font/woff'],
  '.ttf': ['font/ttf'],
  '.xml': ['application/xml', 'text/xml'],
  '.txt': ['text/plain'],
};
const files = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? files(join(dir, entry.name)) : [join(dir, entry.name)],
  );
const get = (url, accept = '*/*') =>
  fetch(url, {
    headers: { Accept: accept },
    redirect: 'manual',
    signal: AbortSignal.timeout(15_000),
  });

try {
  const canonical = new URL(suppliedUrl);
  const base = new URL('./', canonical);
  if (!canonical.pathname.endsWith('/docs/index.html')) throw new Error('URL must end with /docs/index.html');
  const entry = new URL(base);
  entry.pathname = entry.pathname.replace(/\/$/, '');
  const redirect = await get(entry);
  const location = redirect.headers.get('location');
  if (redirect.status !== 302 || !location || new URL(location, entry).href !== canonical.href) {
    throw new Error('/docs must redirect to /docs/index.html');
  }
  const built = files(site);
  let failures = 0;
  for (const file of built) {
    const key = relative(site, file).split(sep).join('/');
    const extension = extname(file);
    const accept = ['.png', '.gif', '.jpg', '.jpeg', '.webp'].includes(extension)
      ? 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8'
      : '*/*';
    const response = await get(new URL(key, base), accept);
    const body = Buffer.from(await response.arrayBuffer());
    const type = response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase();
    const expected = types[extension];
    const errors = [];
    if (response.status !== 200) errors.push(`status ${response.status}`);
    if (!body.equals(readFileSync(file))) errors.push('bytes differ');
    if (expected && !expected.includes(type)) errors.push(`Content-Type ${type}, expected ${expected.join(' or ')}`);
    if (body.length > 10 * 1024 * 1024) errors.push('exceeds API Gateway response limit');
    if (errors.length) {
      failures++;
      console.error(`${key}: ${errors.join('; ')}`);
    }
  }
  const missing = await get(new URL(`missing-${crypto.randomUUID()}.html`, base));
  if (missing.status !== 404) {
    failures++;
    console.error(`missing object: expected 404, got ${missing.status}`);
  }
  console.log(`${built.length} files checked; ${failures} failures`);
  process.exitCode = failures ? 1 : 0;
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
