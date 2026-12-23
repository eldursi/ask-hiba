// The client half of the /query response contract.
//
// `src/**` (backend) and `frontend/**` are separate pnpm workspaces with no build dependency in
// either direction, so a TypeScript type cannot span them. `contracts/query-response.contract.json`
// is the shared point instead: each side derives its union from a runtime constant and asserts that
// constant against the file, so neither side can move alone. The backend half is
// `tests/architecture/query-response-contract.architecture.test.ts`.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  FEEDBACK_CATEGORIES,
  GUARDRAIL_BLOCK_TEXT,
  ASK_HIBA_BACKEND_ERROR_KINDS,
  type AskHibaIndexStatus,
} from '../../src/chat/types.js';
import { feedbackCategoryLabel, toErrorView } from '../../src/chat/answer-view-model.js';

const contract = JSON.parse(
  // A path, not `new URL(..., import.meta.url)`: Vite rewrites that pattern into an asset URL.
  readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), '../../../../../contracts/query-response.contract.json'),
    'utf8',
  ),
) as {
  errorKinds: string[];
  indexFields: string[];
  feedbackCategories: string[];
  guardrailBlockText: string;
};

// The optional category on a thumbs-down. The wire carries the key; the UI shows the label.
describe('/feedback category contract (client side)', () => {
  it('FEEDBACK_CATEGORIES is exactly the contract category set', () => {
    expect([...FEEDBACK_CATEGORIES].sort()).toEqual([...contract.feedbackCategories].sort());
  });

  it('every category key has its owner-approved label', () => {
    expect(
      contract.feedbackCategories.map((key) => feedbackCategoryLabel(key as (typeof FEEDBACK_CATEGORIES)[number])),
    ).toEqual(['Not factually correct', 'Outdated', 'Missing source', 'Other']);
  });
});

// A guardrail block is a refusal whose answer is this exact text; the view-model keys its title on it.
describe('guardrail block text contract (client side)', () => {
  it('GUARDRAIL_BLOCK_TEXT is exactly the contract text', () => {
    expect(GUARDRAIL_BLOCK_TEXT).toBe(contract.guardrailBlockText);
  });
});

// Every answer and Refusal carries `index: { updatedAt, stale, partial }`.
describe('/query index contract (client side)', () => {
  it('AskHibaIndexStatus has exactly the contract index fields', () => {
    // The type checker rejects a missing or an extra key, so this object lists the interface's fields.
    const fields: Record<keyof AskHibaIndexStatus, true> = { updatedAt: true, stale: true, partial: true };
    expect(Object.keys(fields).sort()).toEqual([...contract.indexFields].sort());
  });
});

describe('/query error-kind contract (client side)', () => {
  it('ASK_HIBA_BACKEND_ERROR_KINDS is exactly the contract error-kind set', () => {
    expect([...ASK_HIBA_BACKEND_ERROR_KINDS].sort()).toEqual([...contract.errorKinds].sort());
  });

  // The compiler checks exhaustiveness only for kinds it knows about. This catches a kind added
  // to the contract and to the union, then given no thought beyond satisfying the switch.
  it('every contract kind has a severity and a heading', () => {
    for (const kind of contract.errorKinds) {
      const k = kind as (typeof ASK_HIBA_BACKEND_ERROR_KINDS)[number];
      const view = toErrorView({ error: 'x', kind: k });
      expect(view.severity, `no severity for "${kind}"`).toBeTruthy();
      expect(view.title, `no heading for "${kind}"`).toBeTruthy();
    }
  });

  // An unrecognised kind must become an error, not throw: the backend may ship a new kind
  // before this client is redeployed.
  it('an unrecognised kind degrades instead of throwing', () => {
    expect(contract.errorKinds).not.toContain('unknown_error');
    expect(toErrorView({ error: 'x', kind: 'unknown_error' }).severity).toBe('error');
  });
});
