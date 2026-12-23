// Check the deployed-docs verifier against HTTP, including a corrupted font with the correct media type.
import { createServer } from 'node:http';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { expect, it } from 'vitest';

it('compares bytes and media types, follows nested paths, and checks missing objects', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ask-hiba-docs-check-'));
  const files = new Map([
    ['index.html', Buffer.from('<html>docs</html>')],
    ['nested/page.html', Buffer.from('<html>nested</html>')],
    ['image.png', Buffer.from([137, 80, 78, 71, 255, 0])],
    ['font.woff2', Buffer.from([119, 79, 70, 50, 255, 0])],
  ]);
  let corrupt = false;
  const seen: string[] = [];
  const server = createServer((req, res) => {
    seen.push(`${req.url} ${req.headers.accept}`);
    if (req.url === '/prod/docs') {
      res.writeHead(302, { Location: 'docs/index.html' }).end();
      return;
    }
    const key = req.url!.replace('/prod/docs/', '');
    const body = files.get(key);
    if (!body) {
      res.writeHead(404).end();
      return;
    }
    const type = key.endsWith('.woff2') ? 'font/woff2' : key.endsWith('.png') ? 'image/png' : 'text/html';
    res.writeHead(200, { 'Content-Type': type }).end(corrupt && key === 'font.woff2' ? Buffer.from('damaged') : body);
  });
  const run = (url: string) =>
    new Promise<{ status: number | null; output: string }>((resolve, reject) => {
      const child = spawn(process.execPath, ['scripts/check-docs.mjs', '--url', url, '--site', dir]);
      let output = '';
      child.stdout.on('data', (b) => {
        output += b;
      });
      child.stderr.on('data', (b) => {
        output += b;
      });
      child.on('error', reject);
      child.on('close', (status) => resolve({ status, output }));
    });
  try {
    for (const [name, bytes] of files) {
      mkdirSync(join(dir, name, '..'), { recursive: true });
      writeFileSync(join(dir, name), bytes);
    }
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address() as { port: number };
    const url = `http://127.0.0.1:${address.port}/prod/docs/index.html`;
    const good = await run(url);
    expect(good.status, good.output).toBe(0);
    expect(good.output).toContain('4 files');
    expect(seen).toContain('/prod/docs/font.woff2 */*');
    expect(seen.some((s) => s.startsWith('/prod/docs/nested/page.html'))).toBe(true);
    corrupt = true;
    const bad = await run(url);
    expect(bad.status, bad.output).toBe(1);
    expect(bad.output).toContain('font.woff2: bytes differ');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    rmSync(dir, { recursive: true, force: true });
  }
});
