// Every `body.<field>` the browser client (the Backstage plugin's `src/chat/client.ts`) reads must exist on a /query response
// interface in query-handler.ts. The two workspaces share no types, so this reads both sources as text:
// there is no runtime link between them. A missing field falls back silently, and `refused` falls back to false.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { repoPath } from './support/repo.js';

/** Field names declared by the /query response interfaces in the serving module. */
const serverResponseFields = (): Set<string> => {
  const src = readFileSync(repoPath(join('src/modules/serving/query-handler.ts')), 'utf8');
  const names = new Set<string>();
  for (const iface of ['ResponseDiagnostics', 'AnswerBody', 'ErrorBody']) {
    const m = new RegExp(`^(?:export )?interface ${iface}[^{]*\\{([\\s\\S]*?)\\n\\}`, 'm').exec(src);
    expect(m, `interface ${iface} not found - query-handler.ts changed shape`).not.toBeNull();
    for (const f of m![1].matchAll(/^\s*readonly\s+(\w+)\s*[?:]/gm)) names.add(f[1]!);
  }
  expect(names.size, 'no response fields parsed out of query-handler.ts').toBeGreaterThan(5);
  return names;
};

/** Field names the browser client reads off the parsed body. */
const clientReadFields = (): string[] => {
  const src = readFileSync(repoPath(join('frontend/packages/backstage-plugin-ask-hiba/src/chat/client.ts')), 'utf8');
  const names = [...new Set([...src.matchAll(/\bbody\.(\w+)/g)].map((m) => m[1]!))];
  expect(names.length, 'no `body.<field>` reads found - client.ts changed shape').toBeGreaterThan(5);
  return names.sort();
};

describe('the browser client and the serving response agree on field names', () => {
  it.each(clientReadFields())('server still sends `%s`', (field) => {
    expect(
      serverResponseFields().has(field),
      `the browser client reads body.${field}, and no /query response interface in query-handler.ts declares ` +
        `it. Either the server renamed the field or the client is reading a stale one: the client ` +
        `will silently use its default, which for \`refused\` means showing a refusal as an answer.`,
    ).toBe(true);
  });
});
