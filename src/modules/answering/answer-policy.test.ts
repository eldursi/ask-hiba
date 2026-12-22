// AnswerPolicy tests: prove grounding/refusal behavior is centralized and independent of
// Bedrock Guardrails (AGENTS.md rule 5).
import { describe, it, expect } from 'vitest';
import { AnswerPolicy, REFUSAL_TEXT, GUARDRAIL_BLOCK_TEXT } from './answer-policy.js';
import { FakeGrounding } from '../../implementations/fake/fake-grounding.js';
import { FakeNonAnswerCheck } from '../../implementations/fake/fake-non-answer-check.js';
import { err, ok } from '../../core/result/result.js';
import type { Evidence } from '../../core/entities/entities.js';
import type { Grounding } from '../interfaces/grounding.js';

const evidence: Evidence = {
  passages: [{ text: 'Retention is 90 days.' }],
  citations: [{ endIndex: 10, passageRef: 0 }],
};

// Groups finalization behavior around the two possible grounding outcomes.
describe('AnswerPolicy', () => {
  it('inserts unsorted markers at their original positions and keeps equal-position order', async () => {
    const input: Evidence = {
      passages: [{ text: 'a' }, { text: 'b' }, { text: 'c' }],
      citations: [
        { endIndex: 9, passageRef: 0 },
        { endIndex: 4, passageRef: 1 },
        { endIndex: 9, passageRef: 2 },
      ],
    };
    const result = await new AnswerPolicy(new FakeGrounding(true)).finalise('q', 'One. Two.', input);
    expect(result.ok && result.value.text).toBe('One. [2] Two. [1] [3]');
    expect(input.citations.map((c) => c.endIndex)).toEqual([9, 4, 9]);
  });

  it('numbers cited pages by first appearance while grounding every distinct passage', async () => {
    let grounded = '';
    const checker: Grounding = {
      async check(_q, _a, text) {
        grounded = text;
        return ok({ grounded: true, steps: [] });
      },
    };
    const input: Evidence = {
      passages: [
        { text: 'first', sourceUri: 'https://page/a', title: 'A', modifiedAt: 1 },
        { text: 'second', sourceUri: 'https://page/a', title: 'Other', modifiedAt: 2 },
        { text: 'first', sourceUri: 'https://page/b', title: 'B' },
      ],
      citations: [
        { endIndex: 4, passageRef: 0 },
        { endIndex: 9, passageRef: 1 },
        { endIndex: 16, passageRef: 2 },
        { endIndex: 21, passageRef: 0 },
      ],
    };
    const result = await new AnswerPolicy(checker).finalise('q', 'One. Two. Three. End.', input);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.text).toBe('One. [1] Two. [1] Three. [2] End. [1]');
    expect(result.value.citations).toEqual([
      { snippet: 'first', sourceUri: 'https://page/a', title: 'A', modifiedAt: 1 },
      { snippet: 'first', sourceUri: 'https://page/b', title: 'B' },
    ]);
    expect(grounded).toBe(
      'A (last updated: 1 January 1970)\nfirst\n\nOther (last updated: 1 January 1970)\nsecond\n\nB\nfirst',
    );
  });
  // Verifies grounded answers return RESOLVED citations (snippet provenance), because successful
  // answers must stay cited with something the caller can verify (C1 at the boundary).
  it('returns a grounded answer with resolved citations when the grounding check passes', async () => {
    const policy = new AnswerPolicy(new FakeGrounding(true));
    const res = await policy.finalise('the user question', 'Retention is 90 days.', evidence);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.value.refused).toBe(false);
      expect(res.value.citations).toHaveLength(1);
      expect(res.value.citations[0].snippet).toBe('Retention is 90 days.');
    }
  });

  // Dedupe is on header + body: the same body under another header is a different source entry.
  it('counts the same body once under the same header and twice under different headers', async () => {
    let seen = '';
    const spy: Grounding = {
      async check(_q, _a, text) {
        seen = text;
        return ok({ grounded: true, steps: [] });
      },
    };
    const input: Evidence = {
      passages: [
        { text: 'body', title: 'A', modifiedAt: 0 },
        { text: 'body', title: 'A', modifiedAt: 0, sourceUri: 's3://other' },
        { text: 'body', title: 'B', modifiedAt: 0 },
      ],
      citations: [0, 1, 2].map((passageRef) => ({ endIndex: passageRef + 1, passageRef })),
    };
    await new AnswerPolicy(spy).finalise('q', 'abc', input);
    expect(seen).toBe('A (last updated: 1 January 1970)\nbody\n\nB (last updated: 1 January 1970)\nbody');
  });

  it('keeps 20 dated passages of about 2,000 characters under the 50,000-character grounding limit', async () => {
    let seen = '';
    const spy: Grounding = {
      async check(_q, _a, text) {
        seen = text;
        return ok({ grounded: true, steps: [] });
      },
    };
    const passages = Array.from({ length: 20 }, (_, i) => ({
      text: `${i}`.padEnd(2000, 'x'),
      title: `Page title number ${i}`,
      modifiedAt: 1773446400,
    }));
    const input: Evidence = {
      passages,
      citations: passages.map((_, passageRef) => ({ endIndex: passageRef + 1, passageRef })),
    };
    await new AnswerPolicy(spy).finalise('q', 'a'.repeat(20), input);
    expect(seen.length).toBeLessThan(50_000);
    expect(seen.length).toBeGreaterThan(40_000);
  });

  // A citation whose passageRef does not resolve is DROPPED (never shipped); duplicate refs to
  // the same passage collapse to one source.
  it('drops dangling citation refs and dedupes by passage', async () => {
    const policy = new AnswerPolicy(new FakeGrounding(true));
    const messy: Evidence = {
      passages: [{ text: 'p0', sourceUri: 's3://p0' }],
      citations: [
        { endIndex: 1, passageRef: 0 },
        { endIndex: 3, passageRef: 0 }, // duplicate ref -> deduped
        { endIndex: 1, passageRef: 9 }, // dangling -> dropped
      ],
    };
    const res = await policy.finalise('the user question', 'p0', messy);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.value.citations).toHaveLength(1);
      expect(res.value.citations[0].sourceUri).toBe('s3://p0');
    }
  });

  // Generation may emit the same source as several passages (distinct passageRefs);
  // content-identical citations must collapse to one card, not repeat the source.
  it('dedupes citations that are DIFFERENT passages but the SAME source content', async () => {
    const policy = new AnswerPolicy(new FakeGrounding(true));
    const dupContent: Evidence = {
      passages: [
        { text: 'Deploys go through the deployer.', sourceUri: 's3://runbook', title: 'Runbook' },
        { text: 'Deploys go through the deployer.', sourceUri: 's3://runbook', title: 'Runbook' },
      ],
      citations: [
        { endIndex: 1, passageRef: 0 },
        { endIndex: 6, passageRef: 1 }, // distinct ref, identical content -> deduped
      ],
    };
    const res = await policy.finalise('how do we deploy', 'Deploys go through the deployer.', dupContent);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.value.citations).toHaveLength(1);
      expect(res.value.citations[0].title).toBe('Runbook');
    }
  });

  // Nothing to ground -> Refusal BEFORE Guardrails is ever called (an empty answer
  // would otherwise 502 ApplyGuardrail or ship vacuously "grounded").
  it('refuses without calling grounding when the answer text is empty', async () => {
    let called = false;
    const spy: Grounding = {
      async check() {
        called = true;
        return ok({ grounded: true });
      },
    };
    const res = await new AnswerPolicy(spy).finalise('the user question', '   ', evidence);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.value.refused).toBe(true);
      expect(res.value.text).toBe(REFUSAL_TEXT);
    }
    expect(called).toBe(false); // grounding never called - refused by the Answer policy
  });

  it('refuses when evidence has no passages (nothing to ground)', async () => {
    const res = await new AnswerPolicy(new FakeGrounding(true)).finalise('the user question', 'something', {
      passages: [],
      citations: [],
    });
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.value.refused).toBe(true);
  });

  // An answer whose citations all dangle has nothing verifiable to ship -> refuse.
  it('refuses when no citation resolves to a passage', async () => {
    const dangling: Evidence = { passages: [{ text: 'p0' }], citations: [{ endIndex: 1, passageRef: 9 }] };
    const res = await new AnswerPolicy(new FakeGrounding(true)).finalise('the user question', 'answer', dangling);
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.value.refused).toBe(true);
  });

  // A guardrail block is still a refusal (200, refused: true), with its own user
  // text. Only the Answer policy chooses the text; it never calls grounding on a block.
  it('refuses a guardrail block with the block text, runs no grounding check, and keeps the steps', async () => {
    const steps = [{ step: 0, type: 'guardrail-intervened/input', detail: 'INTERVENED' }];
    const checks: string[] = [];
    const policy = new AnswerPolicy({
      async check(_q, answer) {
        checks.push(answer);
        return ok({ grounded: true });
      },
    });
    const res = await policy.finalise('Can I sue my manager?', '', {
      passages: [],
      citations: [],
      steps,
      guardrailBlocked: true,
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.value).toEqual({ text: GUARDRAIL_BLOCK_TEXT, citations: [], refused: true, steps });
    expect(GUARDRAIL_BLOCK_TEXT).toBe("I can't help with this request.");
    expect(checks).toEqual([]);
  });

  // Verifies refusal traces are preserved for audit logging, because the grounding rule requires every
  // grounding block to be logged with its step for threshold tuning.
  it('carries grounding steps on Refusal for audit logging', async () => {
    const steps = [{ step: 1, type: 'grounding-block', detail: 'unsupported answer' }];
    const policy = new AnswerPolicy(new FakeGrounding(false, steps));
    const res = await policy.finalise('the user question', 'a confident guess', evidence);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.value.refused).toBe(true);
      expect(res.value.text).toBe(REFUSAL_TEXT);
      expect(res.value.citations).toHaveLength(0);
      expect(res.value.steps).toEqual(steps);
    }
  });

  // Non-answer check: every answer comes from answer generation, so the check runs on every
  // grounded answer when it is wired.

  // D-294: the User reads the model's own reply, the turn still counts as refused, and no citation ships.
  it('counts a grounded non-answer as refused but shows the model reply with no citations', async () => {
    const steps = [{ step: 0, type: 'non-answer-check', detail: 'NO_ANSWER' }];
    const policy = new AnswerPolicy(new FakeGrounding(true), new FakeNonAnswerCheck(false, steps));
    const res = await policy.finalise('what was Q3 revenue?', 'I could not find that in the docs.', evidence);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.value.refused).toBe(true);
      expect(res.value.text).toBe('I could not find that in the docs.');
      expect(res.value.text).not.toBe(REFUSAL_TEXT);
      expect(res.value.citations).toHaveLength(0);
      expect(res.value.steps).toEqual(steps);
    }
  });

  // The frontend finds a guardrail block by text equality, so a judged non-answer must never equal it.
  it('returns REFUSAL_TEXT when a judged non-answer reply equals the guardrail block text', async () => {
    const steps = [{ step: 0, type: 'non-answer-check', detail: 'NO_ANSWER' }];
    const policy = new AnswerPolicy(new FakeGrounding(true), new FakeNonAnswerCheck(false, steps));
    const res = await policy.finalise('what was Q3 revenue?', `${GUARDRAIL_BLOCK_TEXT} `, evidence);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.value.refused).toBe(true);
      expect(res.value.text).toBe(REFUSAL_TEXT);
      expect(res.value.citations).toHaveLength(0);
      expect(res.value.steps).toEqual(steps);
    }
  });

  it('answers when a model answer is grounded AND the non-answer check says it is answerable', async () => {
    const policy = new AnswerPolicy(new FakeGrounding(true), new FakeNonAnswerCheck(true));
    const res = await policy.finalise('the user question', 'Retention is 90 days.', evidence);
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.value.refused).toBe(false);
  });

  // The GROUNDING backend must refuse the request - the opposite of the non-answer check directly below, and the
  // asymmetry is the whole point. The non-answer check answers "is this a non-answer?", so losing it costs
  // a nicety and availability wins. Guardrails answers "is this answer supported by the evidence?",
  // which is the question the system exists to answer; losing it means we cannot tell, and shipping
  // an answer we cannot vouch for is exactly what AGENTS.md rule 5 forbids.
  //
  // This had NO test. Deleting `if (!checked.ok) return checked;` left the whole suite green, so a
  // Guardrails outage would have shipped unverified answers as grounded, silently. The risk is not
  // hypothetical: the two behaviours sit five lines apart in one file, and the one that continues unchecked is the
  // documented one - someone making them "consistent" would flip this with nothing going red.
  it('refuses the request: surfaces the error when the GROUNDING backend fails, never an answer', async () => {
    let checks = 0;
    const brokenGrounding: Grounding = {
      async check() {
        checks += 1;
        return err({ kind: 'grounding/backend-unavailable', message: 'ApplyGuardrail timed out' });
      },
    };
    const res = await new AnswerPolicy(brokenGrounding).finalise(
      'the user question',
      'Retention is 90 days.',
      evidence,
    );

    expect(checks).toBe(1); // it really did reach the grounding call
    expect(res.ok).toBe(false); // a typed error, NOT ok({ refused: true }) and NOT an answer
    if (!res.ok) expect(res.error.kind).toBe('grounding/backend-unavailable');
  });

  // Failing open must not be silent. The shipped answer carries an
  // `non-answer-check/backend-unavailable` step, which the audit record keeps.
  it('lets the request continue unchecked with a non-answer-check/backend-unavailable step for the audit record', async () => {
    const policy = new AnswerPolicy(new FakeGrounding(true), new FakeNonAnswerCheck(true, [], /* fail */ true));
    const res = await policy.finalise('the user question', 'Retention is 90 days.', evidence);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.value.refused).toBe(false);
    expect(res.value.citations).toHaveLength(1);
    expect(res.value.steps).toEqual([
      { step: 0, type: 'non-answer-check/backend-unavailable', detail: 'fake judge outage' },
    ]);
  });

  // Steps from before the policy (a guardrail intervention, session steps) stay in the audit record
  // on every path, ahead of the policy's own steps.
  describe('keeps the steps the Draft carries', () => {
    const prior = [{ step: 0, type: 'guardrail-intervened/output', detail: 'INTERVENED' }];
    const withPrior: Evidence = { ...evidence, steps: prior };

    it('on an answer', async () => {
      const res = await new AnswerPolicy(new FakeGrounding(true), new FakeNonAnswerCheck(true)).finalise(
        'q',
        'Retention is 90 days.',
        withPrior,
      );
      expect(res.ok && res.value.refused).toBe(false);
      expect(res.ok && res.value.steps).toEqual(prior);
    });

    it('on a grounding refusal, before the grounding steps', async () => {
      const own = [{ step: 0, type: 'grounding-block', detail: 'unsupported answer' }];
      const res = await new AnswerPolicy(new FakeGrounding(false, own)).finalise('q', 'a guess', withPrior);
      expect(res.ok && res.value.steps).toEqual([...prior, { ...own[0], step: 1 }]);
    });

    it('on a judged non-answer, before the non-answer check steps', async () => {
      const own = [{ step: 0, type: 'non-answer-check', detail: 'NO_ANSWER' }];
      const res = await new AnswerPolicy(new FakeGrounding(true), new FakeNonAnswerCheck(false, own)).finalise(
        'q',
        'I could not find that.',
        withPrior,
      );
      expect(res.ok && res.value.steps).toEqual([...prior, { ...own[0], step: 1 }]);
    });

    it('on a non-answer check outage, before the outage step', async () => {
      const res = await new AnswerPolicy(new FakeGrounding(true), new FakeNonAnswerCheck(true, [], true)).finalise(
        'q',
        'Retention is 90 days.',
        withPrior,
      );
      expect(res.ok && res.value.steps).toEqual([
        ...prior,
        { step: 1, type: 'non-answer-check/backend-unavailable', detail: 'fake judge outage' },
      ]);
    });
  });

  describe('keeps grounding steps on every grounded: true path', () => {
    const groundingSteps = [
      { step: 0, type: 'grounding:GROUNDING', detail: 'score=0.95 threshold=0.7 action=NONE' },
      { step: 1, type: 'grounding:input-truncated', detail: 'clamped to documented maxima: query' },
    ];
    const prior = [{ step: 0, type: 'session-read-failed', detail: 'dynamo timeout' }];
    const withPrior: Evidence = { ...evidence, steps: prior };

    it('on an accepted answer (after Draft steps)', async () => {
      const res = await new AnswerPolicy(
        new FakeGrounding(true, groundingSteps),
        new FakeNonAnswerCheck(true),
      ).finalise('q', 'Retention is 90 days.', withPrior);
      expect(res.ok && res.value.refused).toBe(false);
      expect(res.ok && res.value.steps).toEqual([
        { step: 0, type: 'session-read-failed', detail: 'dynamo timeout' },
        { step: 1, type: 'grounding:GROUNDING', detail: 'score=0.95 threshold=0.7 action=NONE' },
        { step: 2, type: 'grounding:input-truncated', detail: 'clamped to documented maxima: query' },
      ]);
    });

    it('on a judged non-answer (between Draft steps and non-answer steps)', async () => {
      const judgeSteps = [{ step: 0, type: 'non-answer-check', detail: 'NO_ANSWER' }];
      const res = await new AnswerPolicy(
        new FakeGrounding(true, groundingSteps),
        new FakeNonAnswerCheck(false, judgeSteps),
      ).finalise('q', 'I could not find that.', withPrior);
      expect(res.ok && res.value.refused).toBe(true);
      expect(res.ok && res.value.steps).toEqual([
        { step: 0, type: 'session-read-failed', detail: 'dynamo timeout' },
        { step: 1, type: 'grounding:GROUNDING', detail: 'score=0.95 threshold=0.7 action=NONE' },
        { step: 2, type: 'grounding:input-truncated', detail: 'clamped to documented maxima: query' },
        { step: 3, type: 'non-answer-check', detail: 'NO_ANSWER' },
      ]);
    });

    it('on a non-answer check outage (before the outage step)', async () => {
      const res = await new AnswerPolicy(
        new FakeGrounding(true, groundingSteps),
        new FakeNonAnswerCheck(true, [], true),
      ).finalise('q', 'Retention is 90 days.', withPrior);
      expect(res.ok && res.value.refused).toBe(false);
      expect(res.ok && res.value.steps).toEqual([
        { step: 0, type: 'session-read-failed', detail: 'dynamo timeout' },
        { step: 1, type: 'grounding:GROUNDING', detail: 'score=0.95 threshold=0.7 action=NONE' },
        { step: 2, type: 'grounding:input-truncated', detail: 'clamped to documented maxima: query' },
        { step: 3, type: 'non-answer-check/backend-unavailable', detail: 'fake judge outage' },
      ]);
    });
  });
});
