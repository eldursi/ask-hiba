import { describe, expect, it } from 'vitest';
import { prependDraftSteps } from './prepend-draft-steps.js';
import type { Draft } from './entities/entities.js';

describe('prependDraftSteps', () => {
  it.each([undefined, []])('an empty prefix preserves the Draft and its steps: %j', (steps) => {
    const draft: Draft = { text: 'answer', retrievedSources: [], evidence: { passages: [], citations: [], ...(steps ? { steps } : {}) } };
    expect(prependDraftSteps(draft, [])).toBe(draft);
    expect(Object.hasOwn(draft.evidence, 'steps')).toBe(steps !== undefined);
  });

  it.each([undefined, []])('adds steps when the Draft steps are %j', (steps) => {
    const draft: Draft = { text: 'answer', retrievedSources: [], evidence: { passages: [], citations: [], ...(steps ? { steps } : {}) } };
    expect(prependDraftSteps(draft, [{ step: 7, type: 'prefix' }]).evidence.steps).toEqual([{ step: 0, type: 'prefix' }]);
  });

  it('puts the prefix first, renumbers from 0 and changes neither input', () => {
    const prefix = Object.freeze([Object.freeze({ step: 8, type: 'session-read-failed' })]);
    const own = Object.freeze([Object.freeze({ step: 4, type: 'rewrite-failed' }), Object.freeze({ step: 9, type: 'guardrail-intervened/output' })]);
    const draft: Draft = Object.freeze({ text: 'answer', retrievedSources: [], evidence: Object.freeze({ passages: [], citations: [], steps: own }) });
    const out = prependDraftSteps(draft, prefix);
    expect(out).toEqual({ ...draft, evidence: { ...draft.evidence, steps: [
      { step: 0, type: 'session-read-failed' }, { step: 1, type: 'rewrite-failed' }, { step: 2, type: 'guardrail-intervened/output' },
    ] } });
    expect(prefix).toEqual([{ step: 8, type: 'session-read-failed' }]);
    expect(draft.evidence.steps).toEqual([{ step: 4, type: 'rewrite-failed' }, { step: 9, type: 'guardrail-intervened/output' }]);
  });
});
