// Contract suite for AnswerGeneration: the 1 production implementation, ConverseGeneration, and
// FakeAnswerGeneration, the test double the Router and AnswerPolicy tests run on. Every test drives
// every implementation through the same situation and asserts the same Draft, so the fake cannot drift
// from the real Draft shape. The fake returns canned Drafts only, so the error cases run on Converse
// alone. converse-generation.test.ts tests the API mapping.
import { describe, it, expect } from 'vitest';
import { ConverseGeneration } from './converse-generation.js';
import { FakeAnswerGeneration } from '../fake/fake-answer-generation.js';
import type { AnswerGeneration } from '../../modules/interfaces/answer-generation.js';
import type { Passage } from '../../core/entities/entities.js';
import { TEST_MODEL_ARN as MODEL, failingClient } from '../test-support/clients.js';

const ANSWER = 'The deploy freeze starts Friday.';
const SOURCE = 's3://corpus-bucket/gitlab/policy.md';

const throwing = (name: string) => failingClient(name, `${name} boom`);

// For Converse the retriever is a fake that returns the given Passages, and the
// Converse call is faked by the client (Rerank is off here; its own tests are in
// converse-generation.test.ts). "An answer with zero references" is a retrieval that finds nothing: the
// implementation then calls no model. The citation spans the answer text before the marker.
function converseFake(converse: unknown) {
  return {
    async send(): Promise<unknown> {
      return converse;
    },
  };
}
const FREEZE_PASSAGE: Passage = { text: 'Freeze policy text', sourceUri: SOURCE, key: 'gitlab/policy.md', title: 'Policy' };
const converse = (client: { send(c: unknown): Promise<unknown> }, retrieved: Passage[] = [FREEZE_PASSAGE]) =>
  new ConverseGeneration(client, {
    modelArn: MODEL,
    inputOutputGuardrail: { guardrailId: 'io-guard', guardrailVersion: '1' },
    retriever: async () => ({ ok: true, value: { passages: retrieved } }),
    passagesToModel: 20,
  });

const IMPLEMENTATIONS: ReadonlyArray<{
  name: string;
  citedSpan: { endIndex: number };
  citedAnswer: () => AnswerGeneration;
  answerWithoutReferences: () => AnswerGeneration;
  malformedResponse?: () => AnswerGeneration;
  failing?: (sdkErrorName: string) => AnswerGeneration;
}> = [
  {
    name: 'ConverseGeneration (retriever + Converse)',
    citedSpan: { endIndex: ANSWER.length },
    citedAnswer: () =>
      converse(converseFake({ output: { message: { role: 'assistant', content: [{ text: `${ANSWER} [1]` }] } } })),
    answerWithoutReferences: () => converse(converseFake({ output: { message: { content: [{ text: 'an unsupported claim' }] } } }), []),
    malformedResponse: () => converse(converseFake({})),
    failing: (name) => converse(throwing(name)),
  },
  {
    name: 'FakeAnswerGeneration (the test double)',
    citedSpan: { endIndex: ANSWER.length },
    citedAnswer: () =>
      new FakeAnswerGeneration({
        text: ANSWER,
        evidence: {
          passages: [{ text: 'Freeze policy text', sourceUri: SOURCE, key: 'gitlab/policy.md', title: 'Policy' }],
          citations: [{ endIndex: ANSWER.length, passageRef: 0 }],
        },
        retrievedSources: [{ key: 'gitlab/policy.md', cited: true }],
      }),
    answerWithoutReferences: () =>
      new FakeAnswerGeneration({ text: '', evidence: { passages: [], citations: [], steps: [{ step: 0, type: 'no-evidence' }] }, retrievedSources: [] }),
  },
];

describe('AnswerGeneration: the implementation and the fake return the same Draft', () => {
  for (const implementation of IMPLEMENTATIONS) {
    describe(implementation.name, () => {
      it('a cited answer becomes a Draft: text, keyed Evidence and a cited retrieved-sources list', async () => {
        const res = await implementation.citedAnswer().generate({ text: 'when is the freeze?' }, []);
        expect(res.ok).toBe(true);
        if (!res.ok) return;
        expect(res.value.text).toBe(ANSWER);
        expect(res.value.evidence.passages).toEqual([
          { text: 'Freeze policy text', sourceUri: SOURCE, key: 'gitlab/policy.md', title: 'Policy' },
        ]);
        expect(res.value.evidence.citations).toEqual([{ ...implementation.citedSpan, passageRef: 0 }]);
        // The fixture result has no score, so `score` is absent, not 0.
        expect(res.value.retrievedSources).toEqual([{ key: 'gitlab/policy.md', cited: true }]);
      });

      // An answer with nothing to cite is not a backend failure: the service worked and found
      // nothing citable, and an uncited answer must not ship, so it becomes a graceful refusal downstream.
      it('an answer with ZERO references is a refusal-eligible Draft, not an error', async () => {
        const res = await implementation.answerWithoutReferences().generate({ text: 'q' }, []);
        expect(res.ok, 'must not be an error').toBe(true);
        if (!res.ok) return;
        // Load-bearing: keeping the text would ship ungrounded prose; '' makes the Answer policy refuse.
        expect(res.value.text, 'the unsupported answer must be dropped').toBe('');
        expect(res.value.evidence.passages).toEqual([]);
        expect(res.value.evidence.citations).toEqual([]);
        expect(res.value.evidence.steps?.some((t) => t.type === 'no-evidence')).toBe(true);
        expect(res.value.retrievedSources).toEqual([]);
      });

      // The other side of the line, so "ok on empty" never swallows a genuinely malformed response.
      const { malformedResponse, failing } = implementation;
      if (!malformedResponse || !failing) return;
      it('a response carrying nothing usable is a backend failure', async () => {
        const res = await malformedResponse().generate({ text: 'q' }, []);
        expect(!res.ok && res.error.kind).toBe('generation/backend-unavailable');
      });

      // One failure vocabulary across engines (AGENTS.md rule 4): SDK errors become typed values.
      for (const [name, kind] of [
        ['ValidationException', 'generation/invalid-input'],
        ['AccessDeniedException', 'generation/permanent'],
        ['TimeoutError', 'generation/backend-unavailable'],
        ['ThrottlingException', 'generation/backend-unavailable'],
      ] as const) {
        it(`maps a thrown ${name} to ${kind}`, async () => {
          const res = await failing(name).generate({ text: 'q' }, []);
          expect(!res.ok && res.error.kind).toBe(kind);
        });
      }
    });
  }
});
