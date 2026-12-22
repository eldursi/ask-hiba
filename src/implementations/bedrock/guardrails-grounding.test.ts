// GuardrailsGrounding tests: exercise the production Grounding implementation against a MOCK client
// so the ApplyGuardrail mapping + error handling are proven with ZERO live AWS calls.
// Live guardrail provisioning and threshold calibration are not tested here.
import { describe, it, expect } from 'vitest';
import { GuardrailsGrounding } from './guardrails-grounding.js';
import type { AwsSendClient as GuardrailClient } from '../aws-send-client.js';
import { AnswerPolicy, REFUSAL_TEXT } from '../../modules/answering/answer-policy.js';
import { AnswerPath } from '../../modules/answer-path/answer-path.js';
import { handleQuery } from '../../modules/serving/query-handler.js';
import { Conversation } from '../../modules/conversation/conversation.js';
import { FakeAnswerGeneration } from '../fake/fake-answer-generation.js';
import { FakeAuditLog } from '../fake/fake-audit-log.js';
import { FakeConversationStore } from '../fake/fake-conversation-store.js';
import { FakeCostGuard } from '../fake/fake-cost-guard.js';
import { FakeFreshnessCheck } from '../fake/fake-freshness-check.js';
import { FakeNonAnswerCheck } from '../fake/fake-non-answer-check.js';
import { TEST_DEADLINE_MS } from '../../../tests/support/query-test-values.js';

const mockClient = (handler: (input: any) => unknown): GuardrailClient & { inputs: any[] } => {
  const inputs: any[] = [];
  return {
    inputs,
    async send(command: any) {
      inputs.push(command.input);
      return handler(command.input);
    },
  };
};

const CFG = { guardrailIdentifier: 'gr-1', guardrailVersion: 'DRAFT' };

describe('GuardrailsGrounding (mock client, no AWS calls)', () => {
  // action NONE + a grounding filter that PASSED => grounded; the request carries the evidence as
  // grounding_source and the answer as guard_content (the contextual-grounding wiring).
  it('returns grounded=true when the guardrail does not intervene and grounding ran', async () => {
    const client = mockClient(() => ({
      action: 'NONE',
      assessments: [
        {
          contextualGroundingPolicy: {
            filters: [{ type: 'GROUNDING', threshold: 0.8, score: 0.95, action: 'NONE', detected: false }],
          },
        },
      ],
    }));
    const res = await new GuardrailsGrounding(client, CFG).check('the user question', 'answer', 'evidence');
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.value.grounded).toBe(true);
    // verify the contextual-grounding request shape
    const input = client.inputs[0];
    expect(input.source).toBe('OUTPUT');
    // All three contextual-grounding inputs, in order: grounding_source, query, guard_content.
    expect(input.content[0].text.qualifiers).toEqual(['grounding_source']);
    expect(input.content[0].text.text).toBe('evidence');
    expect(input.content[1].text.qualifiers).toEqual(['query']);
    expect(input.content[1].text.text).toBe('the user question');
    expect(input.content[2].text.qualifiers).toEqual(['guard_content']);
    expect(input.content[2].text.text).toBe('answer');
  });

  // GUARDRAIL_INTERVENED => grounded=false (AnswerPolicy turns this into a Refusal),
  // and the contextual-grounding filters are surfaced as steps for tuning/audit.
  it('returns grounded=false with steps when the guardrail intervenes', async () => {
    const client = mockClient(() => ({
      action: 'GUARDRAIL_INTERVENED',
      assessments: [
        {
          contextualGroundingPolicy: {
            filters: [{ type: 'GROUNDING', threshold: 0.8, score: 0.2, action: 'BLOCKED', detected: true }],
          },
        },
      ],
    }));
    const res = await new GuardrailsGrounding(client, CFG).check('the user question', 'ungrounded answer', 'evidence');
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.value.grounded).toBe(false);
      expect(res.value.steps?.length).toBe(1);
      expect(res.value.steps?.[0].type).toBe('grounding:GROUNDING');
    }
  });

  // DEFENSE IN DEPTH: the top-level action stayed NONE because the filter is
  // configured to detect-but-not-block, but the GROUNDING filter itself flags detected=true - the
  // implementation must still refuse, independent of the configured filter action.
  it('returns grounded=false when the GROUNDING filter detected ungroundedness despite action=NONE', async () => {
    const client = mockClient(() => ({
      action: 'NONE',
      assessments: [
        {
          contextualGroundingPolicy: {
            filters: [{ type: 'GROUNDING', threshold: 0.8, score: 0.1, action: 'NONE', detected: true }],
          },
        },
      ],
    }));
    const res = await new GuardrailsGrounding(client, CFG).check('the user question', 'ungrounded', 'evidence');
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.value.grounded).toBe(false);
  });

  // Belt-and-suspenders: a score below threshold means ungrounded even if `detected` is absent.
  it('returns grounded=false when the GROUNDING score is below its threshold', async () => {
    const client = mockClient(() => ({
      action: 'NONE',
      assessments: [
        { contextualGroundingPolicy: { filters: [{ type: 'GROUNDING', threshold: 0.8, score: 0.5, action: 'NONE' }] } },
      ],
    }));
    const res = await new GuardrailsGrounding(client, CFG).check('the user question', 'weak', 'evidence');
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.value.grounded).toBe(false);
  });

  // REFUSE THE REQUEST: action='NONE' but NO contextual-grounding filter ran (misprovisioned guardrail)
  // must NOT be reported as grounded - it surfaces a config error instead of failing open.
  it('refuses the request (error) when action=NONE but contextual grounding did not run', async () => {
    const client = mockClient(() => ({ action: 'NONE', assessments: [] }));
    const res = await new GuardrailsGrounding(client, CFG).check('the user question', 'answer', 'evidence');
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.kind).toBe('grounding/backend-unavailable');
  });

  // A guardrail returning only a RELEVANCE filter (no GROUNDING) must NOT be accepted as grounded -
  // the guardrail configures no RELEVANCE filter, so GROUNDING must have actually run.
  it('refuses the request when only a RELEVANCE filter ran (no GROUNDING)', async () => {
    const client = mockClient(() => ({
      action: 'NONE',
      assessments: [
        { contextualGroundingPolicy: { filters: [{ type: 'RELEVANCE', threshold: 0.5, score: 0.9, action: 'NONE' }] } },
      ],
    }));
    const res = await new GuardrailsGrounding(client, CFG).check('the user question', 'answer', 'evidence');
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.kind).toBe('grounding/backend-unavailable');
  });

  // Invariant #4: a Guardrails failure becomes a typed GroundingError, never throws across the interface.
  it('maps an SDK failure to grounding/backend-unavailable without throwing', async () => {
    const client: GuardrailClient = {
      async send() {
        throw Object.assign(new Error('guardrail down'), { name: 'InternalServerException' });
      },
    };
    const res = await new GuardrailsGrounding(client, CFG).check('the user question', 'a', 'e');
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.kind).toBe('grounding/backend-unavailable');
  });
});

/**
 * Bedrock's contextual grounding policy documents hard input maxima:
 * "a maximum of 100,000 characters for grounding source, 1,000 characters for query, and 5,000
 * characters for response."
 * https://docs.aws.amazon.com/bedrock/latest/userguide/guardrails-contextual-grounding-check.html
 *
 * That prose page is REGION-BLIND. The binding limits are in the service quota table
 * (https://docs.aws.amazon.com/general/latest/gr/bedrock.html), which splits the grounding-source
 * ceiling by region - "us-east-1: 100, us-west-2: 100, Each of the other supported Regions: 50"
 * text units, not adjustable. eu-west-1 is in the 50 bucket, so our real ceiling is 50,000
 * characters. The query (1 unit) and response (5 units) limits are uniform across regions.
 *
 * The serving handler accepts questions up to 4,000 characters - four times the query maximum -
 * and nothing between there and here shortened them. AWS does NOT document what happens on
 * exceed, and both possibilities are bad: an exception becomes `grounding/backend-unavailable`
 * -> 502 AFTER the caller has already paid for generation; a silent truncation or skip
 * quietly degrades the RELEVANCE score that Grounding depends on, invisibly.
 *
 * So the implementation clamps to the documented maxima rather than letting a caller's length choice
 * reach a service limit. Clamping here rather than rejecting at the edge keeps long questions
 * usable - retrieval still sees the whole question, and an engineer pasting a stack trace is a
 * legitimate query, not a malformed one.
 */
describe('contextual-grounding input limits', () => {
  const okResponse = () => ({
    action: 'NONE',
    assessments: [
      {
        contextualGroundingPolicy: {
          filters: [{ type: 'GROUNDING', threshold: 0.8, score: 0.95, action: 'NONE', detected: false }],
        },
      },
    ],
  });
  const sent = (client: any) => ({
    evidence: client.inputs[0].content[0].text.text as string,
    query: client.inputs[0].content[1].text.text as string,
    answer: client.inputs[0].content[2].text.text as string,
  });

  it('clamps an over-long query to the documented 1,000-character maximum', async () => {
    const client = mockClient(okResponse);
    const res = await new GuardrailsGrounding(client, CFG).check('q'.repeat(4000), 'answer', 'evidence');
    expect(sent(client).query).toHaveLength(1000);
    // The truncation is recorded in the steps, so a weakened check is never silent.
    expect(res.ok && (res.value.steps ?? []).find((t) => t.type === 'grounding:input-truncated')?.detail).toContain(
      'query',
    );
  });

  // The limit depends on the Region, and the number the user-guide prose page quotes is the wrong one for us.
  // The service quota table (AWS docs, https://docs.aws.amazon.com/general/latest/gr/bedrock.html)
  // splits this limit by Region and the quota is not adjustable:
  //   "Contextual grounding source length in text units
  //      -> us-east-1: 100, us-west-2: 100, Each of the other supported Regions: 50"
  // 1 text unit = up to 1,000 characters. This system is eu-west-1 only, so the ceiling is
  // 50,000 characters, half the 100,000 the prose page advertises without mentioning the split.
  // A clamp at 100,000 would send a request the Region cannot accept; `numberOfResults` x chunk size
  // reaches this with ordinary configuration.
  // Guards the direction of the mistake specifically: evidence between the eu-west-1 ceiling and
  // the prose figure must be TRUNCATED, not passed through. A regression back to 100_000 leaves
  // the test above green only if it also re-breaks this one.
  it('truncates evidence sized between the eu-west-1 ceiling and the advertised 100,000', async () => {
    const client = mockClient(okResponse);
    const res = await new GuardrailsGrounding(client, CFG).check('q', 'answer', 'e'.repeat(80000));
    expect(sent(client).evidence).toHaveLength(50000);
    expect(res.ok).toBe(true);
    if (res.ok) {
      const truncation = (res.value.steps ?? []).find((t) => t.type === 'grounding:input-truncated');
      expect(truncation?.detail).toContain('grounding_source');
    }
  });

  it('leaves inputs within the limits untouched', async () => {
    const client = mockClient(okResponse);
    await new GuardrailsGrounding(client, CFG).check('question', 'answer', 'evidence');
    expect(sent(client)).toEqual({ evidence: 'evidence', query: 'question', answer: 'answer' });
  });

  it('reports truncation even when the guardrail intervenes', async () => {
    // The refusal path is exactly where an Owner asks "why?" - the steps must say the query
    // the check actually saw was shortened.
    const client = mockClient(() => ({
      action: 'GUARDRAIL_INTERVENED',
      assessments: [
        {
          contextualGroundingPolicy: {
            filters: [{ type: 'GROUNDING', threshold: 0.8, score: 0.2, action: 'BLOCKED', detected: true }],
          },
        },
      ],
    }));
    const res = await new GuardrailsGrounding(client, CFG).check('q'.repeat(4000), 'answer', 'evidence');
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect((res.value.steps ?? []).some((t) => t.type === 'grounding:input-truncated')).toBe(true);
  });

  it('AnswerPolicy refuses guard content over 5,000 characters and keeps the truncation step', async () => {
    const policy = new AnswerPolicy(new GuardrailsGrounding(mockClient(okResponse), CFG));
    const evidence = {
      passages: [{ text: 'evidence', sourceUri: 's3://b/doc.md' }],
      citations: [{ passageRef: 0 }],
    };
    const res = await policy.finalise('q', 'a'.repeat(6000), evidence as any);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.value.refused).toBe(true);
    expect(res.value.text).toBe(REFUSAL_TEXT);
    // The guardrail checks only the first 5,000 characters, so the rest is never checked: refuse.
    const truncation = (res.value.steps ?? []).find((t) => t.type === 'grounding:input-truncated');
    expect(truncation?.detail).toContain('guard_content');
  });

  it.each([
    { label: 'accepted answer', nonAnswerCheck: new FakeNonAnswerCheck(true), outcome: 'answered' },
    {
      label: 'non-answer refusal',
      nonAnswerCheck: new FakeNonAnswerCheck(false, [{ step: 0, type: 'non-answer-check', detail: 'NO_ANSWER' }]),
      outcome: 'refused',
    },
    { label: 'non-answer outage', nonAnswerCheck: new FakeNonAnswerCheck(true, [], true), outcome: 'answered' },
  ])(
    'records grounding:input-truncated in the audit log through handleQuery on a >1,000-char question ($label)',
    async ({ nonAnswerCheck, outcome }) => {
      const audit = new FakeAuditLog();
      const answerPath = new AnswerPath({
        generation: new FakeAnswerGeneration(),
        costGuard: new FakeCostGuard(),
        freshnessCheck: new FakeFreshnessCheck(),
        conversation: new Conversation(new FakeConversationStore(), 6),
        answerPolicy: new AnswerPolicy(new GuardrailsGrounding(mockClient(okResponse), CFG), nonAnswerCheck),
      });
      const res = await handleQuery(answerPath, audit, { text: 'q'.repeat(1500) }, { deadlineMs: TEST_DEADLINE_MS });
      expect(res.status).toBe(200);
      expect(audit.events[0]?.outcome).toBe(outcome);
      const truncation = (audit.events[0]?.steps ?? []).find((s) => s.type === 'grounding:input-truncated');
      expect(truncation?.detail).toContain('query');
    },
  );
});
