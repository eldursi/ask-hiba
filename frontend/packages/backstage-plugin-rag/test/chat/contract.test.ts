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
  RAG_BACKEND_ERROR_KINDS,
  type RagIndexStatus,
  errorTitle,
  errorTone,
  feedbackCategoryLabel,
} from '../../src/chat/types.js';

const contract = JSON.parse(
  // A path, not `new URL(..., import.meta.url)`: Vite rewrites that pattern into an asset URL.
  readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../../../../../contracts/query-response.contract.json'), 'utf8'),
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
    expect(contract.feedbackCategories.map((key) => feedbackCategoryLabel(key as (typeof FEEDBACK_CATEGORIES)[number]))).toEqual([
      'Not factually correct',
      'Outdated',
      'Missing source',
      'Other',
    ]);
  });
});

// A guardrail block is a refusal whose answer is this exact text; the view-model keys its title on it.
describe('guardrail block text contract (client side)', () => {
  it('GUARDRAIL_BLOCK_TEXT is exactly the contract text', () => {
    expect(GUARDRAIL_BLOCK_TEXT).toBe(contract.guardrailBlockText);
  });
});

// Related links are retired; the response contract no longer lists them.
describe('/query has no related links (client side)', () => {
  it('the contract names no related-link fields', () => {
    expect(contract).not.toHaveProperty('relatedLinkFields');
  });
});

// Every answer and Refusal carries `index: { updatedAt, stale, partial }`.
describe('/query index contract (client side)', () => {
  it('the index type has exactly the contract index fields', () => {
    const index = { updatedAt: null, stale: true, partial: false } satisfies Record<keyof RagIndexStatus, unknown>;
    expect(Object.keys(index).sort()).toEqual([...contract.indexFields].sort());
  });
});

describe('/query error-kind contract (client side)', () => {
  it('RAG_BACKEND_ERROR_KINDS is exactly the contract error-kind set', () => {
    expect([...RAG_BACKEND_ERROR_KINDS].sort()).toEqual([...contract.errorKinds].sort());
  });

  // The compiler checks exhaustiveness only for kinds it knows about. This catches a kind added
  // to the contract and to the union, then given no thought beyond satisfying the switch.
  it('every contract kind has a tone and a heading', () => {
    for (const kind of contract.errorKinds) {
      const k = kind as (typeof RAG_BACKEND_ERROR_KINDS)[number];
      expect(errorTone(k), `no tone for "${kind}"`).toBeTruthy();
      expect(errorTitle(k), `no heading for "${kind}"`).toBeTruthy();
    }
  });

  // An unrecognised kind must become 'broken', not throw: the backend may ship a new kind
  // before this client is redeployed.
  it('an unrecognised kind degrades instead of throwing', () => {
    expect(contract.errorKinds).not.toContain('unknown_error');
    expect(errorTone('unknown_error')).toBe('broken');
  });
});
