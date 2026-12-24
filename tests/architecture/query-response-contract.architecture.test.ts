// Architecture test: the backend half of the /query and /feedback wire contract in
// contracts/query-response.contract.json. src and frontend share no types, so each side asserts its
// runtime lists against that file; the client half is frontend/packages/backstage-plugin-ask-hiba/test/chat/contract.test.ts.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { ERROR_PRESENTATION } from '../../src/modules/serving/query-handler.js';
import { REQUEST_ERROR_KINDS } from '../../src/implementations/serving/lambda-handler.js';
import type { IndexStatus } from '../../src/modules/interfaces/freshness-check.js';
import { GATEWAY_ERROR_KINDS } from '../../infra/constructs/query-api-construct.js';
import { FEEDBACK_CATEGORIES } from '../../src/modules/interfaces/feedback.js';
import { GUARDRAIL_BLOCK_TEXT } from '../../src/modules/answering/answer-policy.js';

const contract = JSON.parse(
  readFileSync(new URL('../../contracts/query-response.contract.json', import.meta.url), 'utf8'),
) as {
  errorKinds: string[];
  indexFields: string[];
  feedbackCategories: string[];
  guardrailBlockText: string;
};

describe('architecture: /query response contract (backend side)', () => {
  // Every producer, because each reaches `body.kind`. The edge kinds were the ones nobody noticed:
  // a request rejected before it reaches the AnswerPath is not an AppError, but on the wire it is
  // indistinguishable from one. API Gateway itself is a producer too - its `THROTTLED`
  // gateway response carries `request/rate-limited` and never reaches the Lambda.
  it('every kind the wire can carry is exactly the contract error-kind set', () => {
    const emitted = [...Object.keys(ERROR_PRESENTATION), ...REQUEST_ERROR_KINDS, ...GATEWAY_ERROR_KINDS];
    expect(emitted.sort()).toEqual([...contract.errorKinds].sort());
  });

  // Every answer and Refusal carries `index: { updatedAt, stale, partial }`.
  it('the index status carries exactly the contract fields', () => {
    const index = { updatedAt: null, stale: true, partial: false } satisfies Record<keyof IndexStatus, unknown>;
    expect(Object.keys(index).sort()).toEqual([...contract.indexFields].sort());
  });

  it('FEEDBACK_CATEGORIES is exactly the contract category set', () => {
    expect([...FEEDBACK_CATEGORIES].sort()).toEqual([...contract.feedbackCategories].sort());
  });

  // The client picks the block title by an exact match of the answer text.
  it('GUARDRAIL_BLOCK_TEXT is exactly the contract text', () => {
    expect(GUARDRAIL_BLOCK_TEXT).toBe(contract.guardrailBlockText);
  });
});
