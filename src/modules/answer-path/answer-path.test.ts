// Answer path tests: drive the AnswerPath through the serving entry, `handleQuery`, on fake implementations.
// Over-cap 429, Refusal and the status-read cases are in query-handler.test.ts.
import { TEST_DEADLINE_MS } from '../../../tests/support/query-test-values.js';
import { describe, it, expect, expectTypeOf, vi } from 'vitest';
import { AnswerPath, type AnswerPathDeps } from './answer-path.js';
import { handleQuery, type QueryResponse } from '../serving/query-handler.js';
import { sessionHash, type SessionBinding } from '../serving/session-binding.js';
import { AnswerPolicy } from '../answering/answer-policy.js';
import { FakeAnswerGeneration } from '../../implementations/fake/fake-answer-generation.js';

import { FakeCostGuard } from '../../implementations/fake/fake-cost-guard.js';
import { FakeGrounding } from '../../implementations/fake/fake-grounding.js';
import { FakeFreshnessCheck } from '../../implementations/fake/fake-freshness-check.js';
import { FakeAuditLog } from '../../implementations/fake/fake-audit-log.js';
import { ok, err } from '../../core/result/result.js';
import { Conversation } from '../conversation/conversation.js';
import { FakeConversationStore } from '../../implementations/fake/fake-conversation-store.js';
import { FakeNonAnswerCheck } from '../../implementations/fake/fake-non-answer-check.js';
import type { RecordedTurn, Turn } from '../interfaces/conversation-store.js';
import type { Draft } from '../../core/entities/entities.js';
import type { AnswerGeneration } from '../interfaces/answer-generation.js';

// Builds default AnswerPath dependencies with override hooks so each test can isolate one branch
// without duplicating the fake graph.
const deps = (overrides: Partial<AnswerPathDeps> = {}): AnswerPathDeps => {
  return {
    generation: new FakeAnswerGeneration(),
    conversation: new Conversation(new FakeConversationStore(), 6),

    costGuard: new FakeCostGuard(),
    freshnessCheck: new FakeFreshnessCheck(),
    answerPolicy: new AnswerPolicy(new FakeGrounding(true)),
    ...overrides,
  };
};

// One request through the serving entry.
const ask = (answerPath: AnswerPath, text: string): Promise<QueryResponse> => {
  return handleQuery(answerPath, new FakeAuditLog(), { text }, { deadlineMs: TEST_DEADLINE_MS });
};

const kindOf = (res: QueryResponse): string | undefined => {
  return 'kind' in res.body ? res.body.kind : undefined;
};

describe('Answer path (at handleQuery, on fakes)', () => {
  // The dependency-OUTAGE paths. Every "the dependency SAID NO" path (over-cap, Spend stop,
  // ungrounded) has a purpose-built test; "the dependency BROKE" paths need their
  // own, because an outage is precisely when these run. Each must surface a typed error, never an
  // answer and never a throw.
  it('surfaces a typed error when the retrieval backend is down, rather than answering', async () => {
    const generation: AnswerGeneration = {
      async generate() {
        return err({ kind: 'retrieval/backend-unavailable', message: 'bedrock down' });
      },
    };
    const res = await ask(new AnswerPath(deps({ generation })), 'How does checkout work?');
    expect(kindOf(res)).toBe('retrieval/backend-unavailable');
  });

  it.each([
    {
      guard: new FakeCostGuard(0),
      kind: 'cost/over-cap',
      status: 429,
      detail: 'org-wide daily cap reached',
      message: 'HIBA has reached its daily question limit. It resets tomorrow.',
    },
    {
      guard: new FakeCostGuard(2000, true),
      kind: 'cost/spend-stop',
      status: 429,
      detail: 'Spend stop set',
      message: 'HIBA has reached its spending limit and is not answering right now.',
    },
    {
      guard: {
        async authorizeAnswer() {
          return err({ kind: 'cost/backend-unavailable' as const, message: 'admission outcome unknown' });
        },
      },
      kind: 'cost/backend-unavailable',
      status: 502,
      detail: 'admission outcome unknown',
      message: 'Something went wrong on our side and the question was not answered. Please try again shortly.',
    },
  ])('pins $kind and stops before opening the conversation', async ({ guard, kind, status, detail, message }) => {
    const store = new FakeConversationStore();
    const generation: AnswerGeneration = { generate: vi.fn() };
    const answerPath = new AnswerPath(deps({ costGuard: guard, generation, conversation: new Conversation(store, 6) }));
    const audit = new FakeAuditLog();
    const res = await handleQuery(
      answerPath,
      audit,
      { text: 'question' },
      { deadlineMs: TEST_DEADLINE_MS, sessionId: 'sess-1', traceId: 'cost-trace' },
    );
    expect(res).toEqual({
      status,
      body: {
        kind,
        error: message,
        traceId: 'cost-trace',
        latencyMs: expect.any(Number),
        index: { updatedAt: '2026-11-18T03:00:00.000Z', stale: false, partial: false },
      },
    });
    expect(audit.events[0]).toMatchObject({ status, errorKind: kind, errorDetail: detail });
    expect(store.reads).toEqual([]);
    expect(store.saved).toEqual([]);
    expect(generation.generate).not.toHaveBeenCalled();
  });
});

// Continuing a conversation. The AnswerPath opens the Conversation of the caller's session id, hands its
// history to generation, and records the turn after the Answer policy; the session comes back in the
// answer and in the audit record; every turn still ends in the Answer policy and takes one cost-guard unit.
describe('Answer path - conversations', () => {
  // `shasum -a 256` of the 2 ids: the audit record keeps this, never the id itself.
  const SESS_1_SHA256 = 'abe633f3a47a2758174eabe9160daf36c4b1a33e8642ebf96e8f91c3fcbd5f9c';
  const HISTORY: RecordedTurn[] = [
    { turnNumber: 1, question: 'how do I deploy?', answer: 'With the pipeline.', createdAt: '2026-11-26T10:00:00Z' },
  ];

  // A generation that records the history it was given and returns `draft` (non-empty text by default).
  const recordingEngine = (draft: Draft = FakeAnswerGeneration.defaultDraft()) => {
    const histories: (readonly Turn[])[] = [];
    const generation: AnswerGeneration = {
      async generate(_question, history) {
        histories.push(history);
        return ok(draft);
      },
    };
    return { generation, histories };
  };

  const withConversation = (
    turns: Record<string, readonly RecordedTurn[]> = { 'sess-1': HISTORY },
    fail: { recent?: boolean; save?: boolean } = {},
  ) => {
    const store = new FakeConversationStore(turns, fail);
    return { store, conversation: new Conversation(store, 6) };
  };

  const askIn = (
    answerPath: AnswerPath,
    audit: FakeAuditLog,
    text: string,
    sessionId?: string,
  ): Promise<QueryResponse> => {
    return handleQuery(
      answerPath,
      audit,
      { text },
      { deadlineMs: TEST_DEADLINE_MS, ...(sessionId ? { sessionId } : {}) },
    );
  };

  it('continues the caller session: generation gets its history, and the answer returns the session', async () => {
    const { generation, histories } = recordingEngine();
    const { conversation, store } = withConversation();
    const audit = new FakeAuditLog();
    const res = await askIn(new AnswerPath(deps({ generation, conversation })), audit, 'and for production?', 'sess-1');

    expect(histories).toEqual([HISTORY]);
    expect(res.status).toBe(200);
    expect('sessionId' in res.body && res.body.sessionId).toBe('sess-1');
    expect(audit.events[0]).toMatchObject({ sessionHash: SESS_1_SHA256, sessionRestarted: false });
    expect(store.saved[0]!.turns.at(-1)).toMatchObject({
      turnNumber: 2,
      question: 'and for production?',
      answer: 'Logs are retained for 90 days. [1]',
    });
  });

  it('records a restarted session in the audit record only', async () => {
    const { generation } = recordingEngine();
    const audit = new FakeAuditLog();
    const res = await askIn(
      new AnswerPath(deps({ generation, conversation: withConversation().conversation })),
      audit,
      'and for production?',
      'sess-expired',
    );

    const minted = 'sessionId' in res.body ? res.body.sessionId : undefined;
    expect(minted).toMatch(/^[0-9a-f-]{36}$/);
    expect(minted).not.toBe('sess-expired');
    expect(res.body).not.toHaveProperty('sessionRestarted');
    expect(audit.events[0]).toMatchObject({ sessionHash: sessionHash(minted!), sessionRestarted: true });
  });

  it('a refused follow-up still returns its session, and grounding saw the follow-up as typed', async () => {
    const { generation } = recordingEngine();
    const checked: string[] = [];
    const grounding = {
      async check(question: string) {
        checked.push(question);
        return ok({ grounded: false, steps: [] });
      },
    };
    const answerPath = new AnswerPath(
      deps({ generation, answerPolicy: new AnswerPolicy(grounding), conversation: withConversation().conversation }),
    );
    const res = await askIn(answerPath, new FakeAuditLog(), 'and the other one?', 'sess-1');

    expect('refused' in res.body && res.body.refused).toBe(true);
    expect('sessionId' in res.body && res.body.sessionId).toBe('sess-1');
    expect(checked).toEqual(['and the other one?']);
  });

  // The bug fix: the store keeps only text the Answer policy let through.
  it.each([
    { name: 'grounding refuses the draft', policy: () => new AnswerPolicy(new FakeGrounding(false)) },
    {
      name: 'the non-answer check judges it a non-answer',
      policy: () => new AnswerPolicy(new FakeGrounding(true), new FakeNonAnswerCheck(false)),
    },
  ])('a refused turn is stored with an empty answer when $name', async ({ policy }) => {
    const { generation } = recordingEngine();
    const { conversation, store } = withConversation();
    const out = await new AnswerPath(deps({ generation, conversation, answerPolicy: policy() })).run(
      { text: 'and for production?', sessionId: 'sess-1' },
      new AbortController().signal,
    );

    expect(out.result.ok && out.result.value.refused).toBe(true);
    expect(store.saved).toEqual([
      {
        sessionId: 'sess-1',
        turns: [
          ...HISTORY,
          { turnNumber: 2, question: 'and for production?', answer: '', createdAt: expect.any(String) },
        ],
      },
    ]);
  });

  it('the next follow-up after a refused turn gets a history without the refused text', async () => {
    const { generation, histories } = recordingEngine();
    const { conversation } = withConversation();
    let grounded = false;
    const grounding = {
      async check() {
        return ok({ grounded, steps: [] });
      },
    };
    const answerPath = new AnswerPath(deps({ generation, conversation, answerPolicy: new AnswerPolicy(grounding) }));

    await answerPath.run({ text: 'and for production?', sessionId: 'sess-1' }, new AbortController().signal);
    grounded = true;
    await answerPath.run({ text: 'and for staging?', sessionId: 'sess-1' }, new AbortController().signal);

    expect(histories[1]).toEqual(HISTORY);
    expect(JSON.stringify(histories[1])).not.toContain(FakeAnswerGeneration.defaultDraft().text);
  });

  it('a failed read starts a new session and its step reaches the refusal audit record', async () => {
    const empty: Draft = {
      text: '',
      evidence: { passages: [], citations: [], steps: [{ step: 0, type: 'no-evidence' }] },
      retrievedSources: [],
    };
    const { generation } = recordingEngine(empty);
    const audit = new FakeAuditLog();
    const res = await askIn(
      new AnswerPath(deps({ generation, conversation: withConversation({}, { recent: true }).conversation })),
      audit,
      'q',
      'sess-1',
    );

    expect('sessionId' in res.body && res.body.sessionId).toMatch(/^[0-9a-f-]{36}$/);
    expect(audit.events[0]).toMatchObject({
      sessionRestarted: true,
      steps: [
        { step: 0, type: 'session-read-failed' },
        { step: 1, type: 'no-evidence' },
      ],
    });
  });

  it('puts a failed session read before the Draft steps and renumbers them', async () => {
    const draft = FakeAnswerGeneration.defaultDraft();
    const { generation } = recordingEngine({
      ...draft,
      evidence: {
        ...draft.evidence,
        steps: [
          { step: 7, type: 'rewrite-failed' },
          { step: 9, type: 'guardrail-intervened/output' },
        ],
      },
    });
    const audit = new FakeAuditLog();
    await askIn(
      new AnswerPath(deps({ generation, conversation: withConversation({}, { recent: true }).conversation })),
      audit,
      'q',
      'sess-1',
    );
    expect(audit.events[0]?.steps).toEqual([
      { step: 0, type: 'session-read-failed' },
      { step: 1, type: 'rewrite-failed' },
      { step: 2, type: 'guardrail-intervened/output' },
    ]);
  });

  it('a generation error saves no turn and returns no session', async () => {
    const generation: AnswerGeneration = {
      async generate() {
        return err({ kind: 'retrieval/backend-unavailable', message: 'down' });
      },
    };
    const { conversation, store } = withConversation();
    const out = await new AnswerPath(deps({ generation, conversation })).run(
      { text: 'q', sessionId: 'sess-1' },
      new AbortController().signal,
    );

    expect(out.result.ok).toBe(false);
    expect(out.session).toBeUndefined();
    expect(store.saved).toEqual([]);
  });

  it('a turn whose deadline passed is not saved: the caller already got the timeout', async () => {
    const controller = new AbortController();
    let finished!: () => void;
    const done = new Promise<void>((resolve) => {
      finished = resolve;
    });
    const generation: AnswerGeneration = {
      async generate() {
        controller.abort(); // the deadline passes while generation runs
        return ok(FakeAnswerGeneration.defaultDraft());
      },
    };
    const { conversation, store } = withConversation();
    const recording = {
      open: conversation.open.bind(conversation),
      record: async (...a: Parameters<Conversation['record']>) => {
        const r = await conversation.record(...a);
        finished();
        return r;
      },
    };
    const answerPath = new AnswerPath(deps({ generation, conversation: recording as unknown as Conversation }));
    const out = await answerPath.run({ text: 'q', sessionId: 'sess-1' }, controller.signal);
    await Promise.race([done, new Promise((r) => setTimeout(r, 50))]);

    expect(out.result.ok ? undefined : out.result.error.kind).toBe('answering/timeout');
    expect(store.saved).toEqual([]);
  });

  it('starts no steps when the signal is already aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    const freshnessCheck = new FakeFreshnessCheck();
    const readIndex = vi.spyOn(freshnessCheck, 'readIndex');
    const out = await new AnswerPath(deps({ freshnessCheck })).run({ text: 'q' }, controller.signal);
    expect(out.result.ok ? undefined : out.result.error.kind).toBe('answering/timeout');
    expect(readIndex).not.toHaveBeenCalled();
  });

  it('does not invoke the answer policy when generation returns after cancellation', async () => {
    const controller = new AbortController();
    const generation: AnswerGeneration = {
      async generate() {
        controller.abort();
        return ok(FakeAnswerGeneration.defaultDraft());
      },
    };
    const answerPolicy = new AnswerPolicy(new FakeGrounding(true));
    const finalise = vi.spyOn(answerPolicy, 'finalise');
    const out = await new AnswerPath(deps({ generation, answerPolicy })).run({ text: 'q' }, controller.signal);
    expect(out.result.ok ? undefined : out.result.error.kind).toBe('answering/timeout');
    expect(finalise).not.toHaveBeenCalled();
  });

  it('does not invoke costGuard or later steps when aborted during freshnessCheck', async () => {
    const controller = new AbortController();
    const costGuard = { authorizeAnswer: vi.fn(async () => ok(undefined)) };
    const generation: AnswerGeneration = { generate: vi.fn(async () => ok(FakeAnswerGeneration.defaultDraft())) };
    const freshnessCheck = {
      async readIndex() {
        controller.abort();
        return { index: { updatedAt: null, stale: true, partial: false } };
      },
    };
    const out = await new AnswerPath(deps({ freshnessCheck, costGuard, generation })).run(
      { text: 'q' },
      controller.signal,
    );
    await new Promise((r) => setTimeout(r, 20));
    expect(out.result.ok ? undefined : out.result.error.kind).toBe('answering/timeout');
    expect(costGuard.authorizeAnswer).not.toHaveBeenCalled();
    expect(generation.generate).not.toHaveBeenCalled();
  });

  it('does not invoke generation when aborted during conversation.open', async () => {
    const controller = new AbortController();
    const generation: AnswerGeneration = { generate: vi.fn(async () => ok(FakeAnswerGeneration.defaultDraft())) };
    const { conversation } = withConversation();
    const abortingConversation = {
      open: async (id?: string) => {
        const opened = await conversation.open(id);
        controller.abort();
        return opened;
      },
      record: conversation.record.bind(conversation),
    };
    const out = await new AnswerPath(
      deps({ generation, conversation: abortingConversation as unknown as Conversation }),
    ).run({ text: 'q', sessionId: 'sess-1' }, controller.signal);
    await new Promise((r) => setTimeout(r, 20));
    expect(out.result.ok ? undefined : out.result.error.kind).toBe('answering/timeout');
    expect(generation.generate).not.toHaveBeenCalled();
  });

  it('removes its abort listener from the signal on normal completion', async () => {
    const controller = new AbortController();
    const addSpy = vi.spyOn(controller.signal, 'addEventListener');
    const removeSpy = vi.spyOn(controller.signal, 'removeEventListener');
    const out = await new AnswerPath(deps()).run({ text: 'q' }, controller.signal);
    expect(out.result.ok).toBe(true);
    expect(addSpy).toHaveBeenCalledWith('abort', expect.any(Function), { once: true });
    expect(removeSpy).toHaveBeenCalledWith('abort', addSpy.mock.calls[0]![1]);
  });

  it('every turn of a conversation takes one cost-guard unit: the third turn on a cap of 2 is refused 429', async () => {
    const { generation } = recordingEngine();
    const answerPath = new AnswerPath(
      deps({ generation, costGuard: new FakeCostGuard(2), conversation: withConversation().conversation }),
    );
    const audit = new FakeAuditLog();

    expect((await askIn(answerPath, audit, 'first question')).status).toBe(200);
    expect((await askIn(answerPath, audit, 'a follow-up', 'sess-1')).status).toBe(200);
    expect((await askIn(answerPath, audit, 'another follow-up', 'sess-1')).status).toBe(429);
  });
});

// In mode `secret-header` the session is bound to the signed-in user. The
// edge passes a SessionBinding: the caller (`x-rag-user`, set by the trusted Backstage plugin) and
// the shared secret. The caller then gets a signed session token, not Bedrock's raw id, and a token
// signed for someone else starts a new session instead of continuing theirs.
describe('Answer path - a session bound to its owner', () => {
  const SECRET = 'shared-secret-value';
  const alice: SessionBinding = { owner: 'hash-of-alice', secret: SECRET };
  const bob: SessionBinding = { owner: 'hash-of-bob', secret: SECRET };

  // Generation records the session id it was asked in; the Conversation mints the id and the store keeps it.
  const engine = () => {
    const asked: (string | undefined)[] = [];
    const generation: AnswerGeneration = {
      async generate(question) {
        asked.push(question.sessionId);
        return ok(FakeAnswerGeneration.defaultDraft());
      },
    };
    const store = new FakeConversationStore();
    return { generation, asked, store, conversation: new Conversation(store, 6) };
  };

  const turn = async (answerPath: AnswerPath, audit: FakeAuditLog, binding: SessionBinding, sessionId?: string) => {
    const res = await handleQuery(
      answerPath,
      audit,
      { text: 'q' },
      { deadlineMs: TEST_DEADLINE_MS, ...(sessionId ? { sessionId } : {}), binding },
    );
    return 'sessionId' in res.body ? res.body.sessionId : undefined;
  };

  it('the owner gets a signed token, not the raw id, and the token continues the same Bedrock session', async () => {
    const { generation, asked, store, conversation } = engine();
    const answerPath = new AnswerPath(deps({ generation, conversation }));
    const audit = new FakeAuditLog();

    const token = await turn(answerPath, audit, alice);
    const rawId = store.saved[0]!.sessionId;
    expect(token).toBeDefined();
    expect(token).not.toBe(rawId);
    expect(await turn(answerPath, audit, alice, token)).toBe(token);
    expect(asked).toEqual([undefined, rawId]);
    expect(audit.events[1]).toMatchObject({ sessionRestarted: false });
    expect(audit.events[1]?.sessionOwnerMismatch).toBeUndefined();
  });

  it("another user's token starts a new session: 200, never a 4xx, and the mismatch is in the audit record", async () => {
    const { generation, asked, conversation } = engine();
    const answerPath = new AnswerPath(deps({ generation, conversation }));
    const audit = new FakeAuditLog();
    const alicesToken = await turn(answerPath, audit, alice);

    const res = await handleQuery(
      answerPath,
      audit,
      { text: 'q' },
      { deadlineMs: TEST_DEADLINE_MS, ...(alicesToken ? { sessionId: alicesToken } : {}), binding: bob },
    );
    expect(res.status).toBe(200);
    expect(asked[1]).toBeUndefined();
    expect(audit.events[1]).toMatchObject({ sessionOwnerMismatch: true, sessionRestarted: true });
    // Bob gets his own token for the new session, which is not Alice's.
    expect('sessionId' in res.body && res.body.sessionId).not.toBe(alicesToken);
  });

  it("a raw session id does not continue anyone's session", async () => {
    const { generation, asked, conversation } = engine();
    const audit = new FakeAuditLog();
    await turn(new AnswerPath(deps({ generation, conversation })), audit, alice, 'sess-1');
    expect(asked).toEqual([undefined]);
    expect(audit.events[0]).toMatchObject({ sessionOwnerMismatch: true, sessionRestarted: true });
  });

  it('a token signed with another secret (a replaced shared secret) starts a new session', async () => {
    const { generation, asked, conversation } = engine();
    const answerPath = new AnswerPath(deps({ generation, conversation }));
    const oldToken = await turn(answerPath, new FakeAuditLog(), { owner: alice.owner, secret: 'old-secret' });
    await turn(answerPath, new FakeAuditLog(), alice, oldToken);
    expect(asked).toEqual([undefined, undefined]);
  });

  it('the audit record keeps neither the raw id nor the token, only the SHA-256 of the id', async () => {
    const { generation, store, conversation } = engine();
    const audit = new FakeAuditLog();
    const token = await turn(new AnswerPath(deps({ generation, conversation })), audit, alice);
    const rawId = store.saved[0]!.sessionId;
    const record = JSON.stringify(audit.events[0]);
    expect(record).not.toContain(rawId);
    expect(record).not.toContain(String(token));
    expect(audit.events[0]?.sessionHash).toBe(sessionHash(rawId));
  });
});

// A follow-up can cite a passage that an earlier answered turn cited: the AnswerPath stores the cited
// passages after the Answer policy, and the next turn's generation receives them in `history`.
describe('Two-turn conversation: cited passages carry over', () => {
  const A = { text: 'Logs are kept 90 days.', title: 'Logging', sourceUri: 's3://docs/a.md', key: 'a.md', score: 0.9 };
  const draftCiting = (passage: typeof A): Draft => ({
    text: `${passage.text}`,
    evidence: { passages: [passage], citations: [{ endIndex: passage.text.length, passageRef: 0 }] },
    retrievedSources: [{ key: passage.key, cited: true }],
  });

  const setup = (grounded: boolean[] = [true, true]) => {
    const histories: (readonly Turn[])[] = [];
    const evidence: string[] = [];
    let call = 0;
    const generation: AnswerGeneration = {
      async generate(_q, history) {
        histories.push(history);
        // Turn 1 cites A. Turn 2 retrieved only B but cites A, found in the history sources.
        if (call++ === 0) return ok(draftCiting(A));
        // The audit list names this turn's retrieval only: passage B was retrieved and not cited.
        return ok({
          ...draftCiting(history[0]!.sources![0] as typeof A),
          retrievedSources: [{ key: 'b.md', cited: false }],
        });
      },
    };
    const grounding = {
      async check(_q: string, _a: string, source: string) {
        evidence.push(source);
        return ok({ grounded: grounded[evidence.length - 1] ?? false, steps: [] });
      },
    };
    const store = new FakeConversationStore();
    const answerPath = new AnswerPath(
      deps({ generation, answerPolicy: new AnswerPolicy(grounding), conversation: new Conversation(store, 6) }),
    );
    return { answerPath, histories, evidence, store };
  };
  const turn = (answerPath: AnswerPath, text: string, sessionId?: string) =>
    handleQuery(
      answerPath,
      new FakeAuditLog(),
      { text },
      { deadlineMs: TEST_DEADLINE_MS, ...(sessionId ? { sessionId } : {}) },
    );

  it('turn 2 is answered, its citation resolves to passage A, and grounding received A', async () => {
    const { answerPath, histories, evidence, store } = setup();
    await turn(answerPath, 'how long are logs kept?');
    const second = await turn(answerPath, 'and what else?', store.saved[0]!.sessionId);
    expect(second.status).toBe(200);
    expect('refused' in second.body && second.body.refused).toBe(false);
    expect('citations' in second.body && second.body.citations?.map((c) => c.sourceUri)).toEqual(['s3://docs/a.md']);
    expect(histories[1]![0]!.sources).toEqual([
      { key: 'a.md', title: 'Logging', sourceUri: 's3://docs/a.md', text: 'Logs are kept 90 days.' },
    ]);
    expect(evidence[1]).toContain('Logs are kept 90 days.');
    // Documented: a follow-up that cites only an earlier turn's passage shows 0% context usage.
    expect('contextUsagePercent' in second.body && second.body.contextUsagePercent).toBe(0);
    expect(store.saved[1]!.turns.at(-1)!.sources).toHaveLength(1);
  });

  it('an unsupported follow-up after a successful turn 1 is refused and stores no sources', async () => {
    const { answerPath, store } = setup([true, false]);
    await turn(answerPath, 'how long are logs kept?');
    const second = await turn(answerPath, 'and what else?', store.saved[0]!.sessionId);
    expect('refused' in second.body && second.body.refused).toBe(true);
    const turns = store.saved[1]!.turns;
    expect(turns[0]!.sources).toHaveLength(1);
    expect(turns.at(-1)).toMatchObject({ turnNumber: 2, answer: '' });
    expect(turns.at(-1)).not.toHaveProperty('sources');
  });
});

it('conversation is required', () => {
  expectTypeOf<Pick<AnswerPathDeps, 'conversation'>>().toEqualTypeOf<Required<Pick<AnswerPathDeps, 'conversation'>>>();
});
