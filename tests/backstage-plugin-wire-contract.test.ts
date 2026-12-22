// The Backstage plugins are their own workspace and must stay self-contained (`pnpm run pack:check`), so they
// repeat the header names and the error kinds instead of importing contracts/. A rename in contracts/ would
// turn every request into a 403 or an unknown kind with every other test green. This reads both plugin
// sources as text, like tests/wire-contract-frontend.test.ts, and compares each literal with its home.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SESSION_HEADER, SHARED_SECRET_HEADER, USER_HEADER } from '../contracts/http-headers.js';
import contract from '../contracts/query-response.contract.json' with { type: 'json' };
import { repoPath } from './support/repo.js';
import { queryLambda, synthRetrieval } from './support/synth.js';

const router = readFileSync(repoPath('frontend/packages/backstage-plugin-rag-backend/src/router.ts'), 'utf8');
const limiter = readFileSync(repoPath('frontend/packages/backstage-plugin-rag-backend/src/limiter.ts'), 'utf8');
const client = readFileSync(repoPath('frontend/packages/backstage-plugin-rag/src/chat/client.ts'), 'utf8');

const literalOf = (src: string, name: string): string | undefined =>
  new RegExp(`const ${name}\\s*=\\s*'([^']+)'`).exec(src)?.[1];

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
    literalOf(limiter, 'BUSY_KIND'),
  ].filter((kind): kind is string => kind !== undefined);

  it('the scan finds the 3 kinds it emits', () => {
    expect([...new Set(emitted)].sort()).toEqual(['answering/timeout', 'request/rate-limited', 'serving/unexpected']);
  });

  it.each([...new Set(emitted)])('%s is a contract error kind', (kind) => {
    expect(contract.errorKinds).toContain(kind);
  });
});

// The backend plugin cannot import infra (its workspace must stay self-contained), so it holds its own copies of
// 2 numbers that derive from the query Lambda: how many questions may be in flight (the reserved concurrency
// minus 2 slots left for other callers) and how long a lost question may still run (the Lambda timeout plus 5 s).
// There is no runtime link, so this reads router.ts and limiter.ts as text and compares the numbers with the synthesized Lambda.
describe('the backend plugin limits follow the query Lambda', () => {
  const numberOf = (name: string): number =>
    Number(new RegExp(`const ${name}\\s*=\\s*([0-9_]+)`).exec(router + limiter)?.[1]?.replaceAll('_', ''));
  const lambda = queryLambda(synthRetrieval({ opsAlertEmail: 'ops@example.test' })).Properties as unknown as {
    ReservedConcurrentExecutions: number;
    Timeout: number;
  };

  it('MAX_IN_FLIGHT_TOTAL leaves 2 of the reserved slots free', () => {
    expect(numberOf('MAX_IN_FLIGHT_TOTAL')).toBe(lambda.ReservedConcurrentExecutions - 2);
  });

  it('LAMBDA_MAY_RUN_MS is the Lambda timeout plus 5 s', () => {
    expect(numberOf('LAMBDA_MAY_RUN_MS')).toBe((lambda.Timeout + 5) * 1000);
  });
});
