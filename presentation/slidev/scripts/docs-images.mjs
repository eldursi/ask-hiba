import { chromium } from 'playwright';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, rm, copyFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const deckDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outputDir = process.env.DOCS_IMAGES_OUTPUT_DIR
  ? resolve(process.env.DOCS_IMAGES_OUTPUT_DIR)
  : resolve(deckDir, '../../docs/assets/slides');
const python = process.env.DOCS_IMAGES_PYTHON || 'python3';
const port = process.env.DOCS_IMAGES_PORT || '3030';
const baseUrl = `http://localhost:${port}`;
const slides = [
  // Each docs image keeps its file name; it is captured from the current slide that shows the same part.
  // List only images that a docs page embeds, and only from a slide title that exists in the linked deck.
  // Entry shape: { name: 'refusal', title: 'When a question is refused', crop: '.slidev-layout', lastClick: 0 }.
  // Not listed, because no slide in the linked deck shows the same thing: no-agent-loop.
  { name: 'phases', title: 'How RAG works, stage by stage', crop: '.anim-stage', lastClick: 6 },
  { name: 'access-routes', title: 'Staleness and cost management', crop: '.core-map', lastClick: 0 },
  { name: 'architecture-full', title: 'HIBA: the full architecture', crop: '.core-map', lastClick: 0 },
  { name: 'sync-path-2', title: 'We run the job; Bedrock does the indexing', crop: '.anim-stage', lastClick: 9 },
  { name: 'question-path', title: 'Asking a question, end to end', crop: '.slidev-layout', lastClick: 1 },
  { name: 'guardrails', title: 'The guardrails we enabled', crop: '.slidev-layout', lastClick: 1 },
  {
    name: 'refusal',
    title: 'When a question is refused',
    crop: '.anim-stage',
    lastClick: 0,
    auto: { steps: 8, ms: 6000 },
  },
  { name: 'cost-timeline', title: 'Staleness and cost management', crop: '.slidev-layout', lastClick: 4 },
  { name: 'feedback-flow', title: 'Giving feedback through Backstage', crop: '.anim-stage', lastClick: 6 },
];

const pillow = spawnSync(python, ['-c', 'import PIL'], { encoding: 'utf8' });
if (pillow.status !== 0)
  throw new Error('Pillow is required. Set DOCS_IMAGES_PYTHON to a Python with Pillow installed.');

const tempDir = await mkdtemp(join(tmpdir(), 'rag-slide-images-'));
const server = spawn('pnpm', ['exec', 'slidev', '--port', port], { cwd: deckDir, stdio: 'pipe' });
let serverOutput = '';
server.stdout.on('data', (chunk) => {
  serverOutput += chunk;
});
server.stderr.on('data', (chunk) => {
  serverOutput += chunk;
});
let browser;
try {
  let ready = false;
  for (let attempt = 0; attempt < 100; attempt++) {
    if (server.exitCode !== null) throw new Error(`Slidev exited early: ${serverOutput}`);
    try {
      const response = await fetch(`${baseUrl}/`);
      if (response.ok && serverOutput.includes(`${baseUrl}/`)) {
        ready = true;
        break;
      }
    } catch {
      /* The server has not started yet. */
    }
    await new Promise((done) => setTimeout(done, 100));
  }
  if (!ready) throw new Error(`Slidev did not start: ${serverOutput}`);
  await mkdir(outputDir, { recursive: true });
  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({
    viewport: { width: 1600, height: 900 },
    deviceScaleFactor: 1,
    colorScheme: 'light',
  });
  // Slide numbers come from the running deck: a slide can have no title, and hidden slides get no number.
  await page.goto(`${baseUrl}/#/1`);
  await page.waitForFunction(() => window.__slidev__?.nav.slides.length > 0);
  const titles = await page.evaluate(() =>
    window.__slidev__.nav.slides.map((s) => ({ no: s.no, title: s.meta?.slide?.title?.trim() })),
  );
  for (const slide of slides) {
    const matches = titles.filter((t) => t.title === slide.title);
    if (matches.length !== 1) throw new Error(`Expected one slide titled "${slide.title}", found ${matches.length}.`);
    slide.number = matches[0].no;
  }
  for (const slide of slides) {
    const frames = [];
    const frameCount = slide.auto ? slide.auto.steps + 1 : slide.lastClick + 1;
    for (let frameNo = 0; frameNo < frameCount; frameNo++) {
      const click = slide.auto ? 0 : frameNo;
      // An auto-playing slide loads once; its later frames wait for the next step instead of a new click.
      if (slide.auto && frameNo > 0) {
        await page.waitForTimeout(slide.auto.ms);
        const frame = join(tempDir, `${slide.name}-${frameNo}.png`);
        const layout = page
          .locator('.slidev-layout')
          .filter({ has: page.getByRole('heading', { name: slide.title, exact: true }) })
          .first();
        await layout.locator(slide.crop).first().screenshot({ path: frame, animations: 'disabled' });
        frames.push(frame);
        continue;
      }
      await page.goto(`${baseUrl}/#/${slide.number}?clicks=${click}`);
      await page.reload({ waitUntil: 'load' });
      const heading = page.getByRole('heading', { name: slide.title, exact: true });
      await heading.first().waitFor();
      await page.waitForFunction(
        ({ number, click }) =>
          window.__slidev__?.nav.currentSlideNo === number && window.__slidev__?.nav.clicks === click,
        { number: slide.number, click },
      );
      await page.addStyleTag({
        content:
          '*, *::before, *::after { transition: none !important; animation: none !important; caret-color: transparent !important; } .dim { opacity: 1 !important; } .slide-animation { display: none !important; }',
      });
      // A tight crop can catch the bottom of the title; hide the title unless the crop is the whole slide.
      if (slide.crop !== '.slidev-layout')
        await page.addStyleTag({ content: '.slidev-layout h1 { opacity: 0 !important; }' });
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(350);
      const frame = join(tempDir, `${slide.name}-${click}.png`);
      const layout = page.locator('.slidev-layout').filter({ has: heading }).first();
      const target = slide.crop === '.slidev-layout' ? layout : layout.locator(slide.crop).first();
      await target.screenshot({ path: frame, animations: 'disabled' });
      frames.push(frame);
    }
    await copyFile(frames.at(-1), join(outputDir, `${slide.name}.png`));
    // An embedded GIF is a captured snapshot, shared with the live slide. Update it when its slide changes.
    if (slide.embedded) {
      await copyFile(join(deckDir, 'public/animations', `${slide.name}.gif`), join(outputDir, `${slide.name}.gif`));
      console.log(`${slide.name}: embedded GIF`);
      continue;
    }
    // A slide with no click steps gets a PNG only; the docs link a GIF only where there are steps.
    if (frames.length === 1) {
      await rm(join(outputDir, `${slide.name}.gif`), { force: true });
      console.log(`${slide.name}: 1 frame, no GIF`);
      continue;
    }
    const makeGif = [
      'from PIL import Image',
      'import sys',
      'frames = [Image.open(p).convert("RGB") for p in sys.argv[2:]]',
      'frames[0].save(sys.argv[1], save_all=True, append_images=frames[1:], duration=1800, loop=0, optimize=False, disposal=2)',
    ].join('\n');
    const result = spawnSync(python, ['-c', makeGif, join(outputDir, `${slide.name}.gif`), ...frames], {
      encoding: 'utf8',
    });
    if (result.status !== 0) throw new Error(`Could not build ${slide.name}.gif: ${result.stderr}`);
    console.log(`${slide.name}: ${frames.length} frames`);
  }
  await copyFile(join(deckDir, 'public/ui-answer.png'), join(outputDir, 'ui-answer.png'));
} finally {
  await browser?.close();
  server.kill('SIGTERM');
  await rm(tempDir, { recursive: true, force: true });
}
