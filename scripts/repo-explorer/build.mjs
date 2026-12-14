// Builds docs/system/repo-explorer.html: template.html with the file map (map.json) and the
// review (review.json) put in its 2 placeholders. tests/repo-explorer.test.ts checks that the map
// covers every tracked file and that the committed page equals this build.
// Run: node scripts/repo-explorer/build.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = import.meta.dirname;
export const PAGE = join(HERE, '..', '..', 'docs', 'system', 'repo-explorer.html');

const readJson = (name) => JSON.parse(readFileSync(join(HERE, name), 'utf8'));
// A "</script" inside the data would end the page's script element early.
const inline = (value) => JSON.stringify(value).replace(/<\/script/gi, '<\\/script');

/** The page text. */
export function buildExplorer() {
  // 1 pass, so a placeholder name inside the inserted data is never replaced.
  const data = { __MAP_DATA__: 'map.json', __REVIEW_DATA__: 'review.json' };
  return readFileSync(join(HERE, 'template.html'), 'utf8').replace(/__MAP_DATA__|__REVIEW_DATA__/g, (name) =>
    inline(readJson(data[name]))
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  writeFileSync(PAGE, buildExplorer());
  console.log(`wrote ${PAGE}`);
}
