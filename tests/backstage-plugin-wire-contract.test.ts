// The Backstage plugins are their own workspace and must stay self-contained (`pnpm run pack:check`), so they
// repeat the header names and the error kinds instead of importing contracts/. A rename in contracts/ would
// turn every request into a 403 or an unknown kind with every other test green. This reads both plugin
// sources as text, like tests/wire-contract-frontend.test.ts, and compares each literal with its home.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SESSION_HEADER, SHARED_SECRET_HEADER, USER_HEADER } from '../contracts/http-headers.js';
import contract from '../contracts/query-response.contract.json' with { type: 'json' };
import { repoPath } from './support/repo.js';

const router = readFileSync(repoPath('frontend/packages/backstage-plugin-rag-backend/src/router.ts'), 'utf8');
const client = readFileSync(repoPath('frontend/packages/backstage-plugin-rag/src/chat/client.ts'), 'utf8');

const literalOf = (src: string, name: string): string | undefined => new RegExp(`const ${name}\\s*=\\s*'([^']+)'`).exec(src)?.[1];

describe('the Backstage plugins use the header names of contracts/http-headers.ts', () => {
  it.each([
    ['SHARED_SECRET_HEADER', SHARED_SECRET_HEADER],
    ['SESSION_HEADER', SESSION_HEADER],
    ['USER_HEADER', USER_HEADER],
  ])('router.ts %s', (name, home) => {
    expect(literalOf(router, name), `router.ts no longer declares const ${name} as a string literal`).toBe(home);
  });

  it('client.ts sends the session header', () => {
    expect(client).toContain(`'${SESSION_HEADER}'`);
  });
});

describe('the error kinds the backend plugin emits are in contracts/query-response.contract.json', () => {
  const emitted = [
    ...[...router.matchAll(/kind:\s*'([^']+)'/g)].map((m) => m[1]!),
    literalOf(router, 'BUSY_KIND'),
  ].filter((kind): kind is string => kind !== undefined);

  it('the scan finds the 3 kinds it emits', () => {
    expect([...new Set(emitted)].sort()).toEqual(['request/rate-limited', 'retrieval/timeout', 'serving/unexpected']);
  });

  it.each([...new Set(emitted)])('%s is a contract error kind', (kind) => {
    expect(contract.errorKinds).toContain(kind);
  });
});
