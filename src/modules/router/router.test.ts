// Answer path tests: drive the Router through the serving entry, `handleQuery`, on fake implementations.
// Identifier look-alikes, over-cap 429, graceful refusal and a fresh allowance per retry are in
// handler.test.ts.
import { TEST_DEADLINE_MS } from '../../../tests/support/query-test-values.js';
import { describe, it, expect, expectTypeOf } from 'vitest';
import { Router, type RouterDeps } from './router.js';
import { handleQuery, type QueryResponse } from '../serving/handler.js';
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

import type { CostGuard } from '../interfaces/cost-guard.js';



// Builds default Router dependencies with override hooks so each test can isolate one branch
// without duplicating the fake graph.
function deps(overrides: Partial<RouterDeps> = {}): RouterDeps {
  return {
    generation: new FakeAnswerGeneration(),
    conversation: new Conversation(new FakeConversationStore(), 6),
    
    costGuard: new FakeCostGuard(),
    freshnessCheck: new FakeFreshnessCheck(),
    answerPolicy: new AnswerPolicy(new FakeGrounding(true)),
    ...overrides,
  };
}

// One request through the serving entry.
function ask(router: Router, text: string): Promise<QueryResponse> {
  return handleQuery(router, new FakeAuditLog(), { text }, { deadlineMs: TEST_DEADLINE_MS });
}

function kindOf(res: QueryResponse): string | undefined {
  return 'kind' in res.body ? res.body.kind : undefined;
}

describe('Answer path (at handleQuery, on fakes)', () => {
  // An identifier question takes the same path as any other: there is no exact lookup.
  it('charges the daily cap for an identifier question like any other', async () => {
    const router = new Router(deps({ costGuard: new FakeCostGuard(1) }));
    const first = await ask(router, 'status of PROJ-1234');
    const second = await ask(router, 'status of PROJ-1234');
    expect(first.status).toBe(200);
    expect(kindOf(second)).toBe('cost/over-cap');
  });

  // The dependency-OUTAGE paths. Every "the dependency SAID NO" path (over-cap, Spend stop,
  // ungrounded) has a purpose-built test; "the dependency BROKE" paths need their
  // own, because an outage is precisely when these run. Each must surface a typed error, never an
  // answer and never a throw.
  // No continuing without it any more: the answer always comes from generation, so a retrieval failure on an
  // identifier question is surfaced like any other.
  it('surfaces a typed error when the retrieval backend is down, rather than answering', async () => {
    const generation: AnswerGeneration = {
      async generate() { return err({ kind: 'retrieval/backend-unavailable', message: 'bedrock down' }); },
    };
    for (const text of ['How does checkout work?', 'status of PROJ-1234']) {
      const res = await ask(new Router(deps({ generation })), text);
      expect(kindOf(res), text).toBe('retrieval/backend-unavailable');
    }
  });

  it('answers with unknown index age and audits a failed status read', async () => {
    let authorizations = 0;
    const costGuard: CostGuard = { async authorizeAnswer() { authorizations += 1; return ok(undefined); } };
    const router = new Router(deps({ freshnessCheck: new FakeFreshnessCheck('unavailable'), costGuard }));
    const audit = new FakeAuditLog();
    for (const text of ['How does checkout work?', 'Explain /checkout']) {
      const res = await handleQuery(router, audit, { text }, { deadlineMs: TEST_DEADLINE_MS });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ index: { updatedAt: null, stale: true, partial: false } });
      expect(res.body).not.toHaveProperty('indexReadError');
    }
    expect(authorizations).toBe(2);
    expect(audit.events).toHaveLength(2);
    for (const event of audit.events) expect(event).toMatchObject({ indexReadError: 'freshness item unavailable' });
  });

  // A stale index no longer blocks. It answers through the whole pipeline, cost guard included.
  it('answers from a stale index and still meters the cost guard', async () => {
    let authorizations = 0;
    const costGuard: CostGuard = { async authorizeAnswer() { authorizations += 1; return ok(undefined); } };
    const res = await ask(new Router(deps({ freshnessCheck: new FakeFreshnessCheck('stale'), costGuard })), 'How does checkout work?');
    expect(res.status).toBe(200);
    expect(authorizations).toBe(1);
  });

  // 1 daily-cap unit per /query, whatever the retriever did inside. A hybrid
  // retrieval, and a hybrid retrieval that fell back to vector-only, each take exactly 1 counter call.
  it('meters a hybrid answer and a hybrid fallback with exactly 1 cost-guard call each', async () => {
    for (const retrieval of [{}, { vectorOnly: true as const }]) {
      let authorizations = 0;
      const costGuard: CostGuard = { async authorizeAnswer() { authorizations += 1; return ok(undefined); } };
      const generation = new FakeAnswerGeneration({ ...FakeAnswerGeneration.defaultDraft(), retrieval });
      const res = await ask(new Router(deps({ generation, costGuard })), 'What is IDN-412?');
      expect(res.status, JSON.stringify(retrieval)).toBe(200);
      expect(authorizations, JSON.stringify(retrieval)).toBe(1);
    }
  });

  // A Spend stop block surfaces as cost/spend-stop (not cost/over-cap), so the audit log
  // records the right cause.
  it('maps a Spend stop block to cost/spend-stop', async () => {
    const res = await ask(new Router(deps({ costGuard: new FakeCostGuard(2000, true) })), 'how does billing work end to end?');
    expect(res.status).toBe(429);
    expect(kindOf(res)).toBe('cost/spend-stop');
  });

  it.each([
    { guard: new FakeCostGuard(0), kind: 'cost/over-cap', status: 429, detail: 'org-wide daily cap reached', message: 'HIBA has reached its daily question limit. It resets tomorrow.' },
    { guard: new FakeCostGuard(2000, true), kind: 'cost/spend-stop', status: 429, detail: 'Spend stop set', message: 'HIBA has reached its spending limit and is not answering right now.' },
    { guard: { async authorizeAnswer() { return err({ kind: 'cost/backend-unavailable' as const, message: 'admission outcome unknown' }); } }, kind: 'cost/backend-unavailable', status: 502, detail: 'admission outcome unknown', message: 'Something went wrong on our side and the question was not answered. Please try again shortly.' },
  ])('pins $kind and stops before opening the conversation', async ({ guard, kind, status, detail, message }) => {
    const store = new FakeConversationStore();
    const router = new Router(deps({ costGuard: guard, conversation: new Conversation(store, 6) }));
    const audit = new FakeAuditLog();
    const res = await handleQuery(router, audit, { text: 'question' }, { deadlineMs: TEST_DEADLINE_MS, sessionId: 'sess-1', traceId: 'cost-trace' });
    expect(res).toEqual({ status, body: { kind, error: message, traceId: 'cost-trace', latencyMs: expect.any(Number), index: { updatedAt: '2026-11-18T03:00:00.000Z', stale: false, partial: false } } });
    expect(audit.events[0]).toMatchObject({ status, errorKind: kind, errorDetail: detail });
    expect(store.reads).toEqual([]);
    expect(store.saved).toEqual([]);
  });

  // An admission result can be ambiguous at the network boundary. Do not try retrieval after a
  // typed CostGuard failure: the transaction might have committed and blind work would be unpaid.
  it('does not start retrieval after an ambiguous cost-guard failure', async () => {
    let retrievalCalls = 0;
    const unavailable: CostGuard = {
      async authorizeAnswer() {
        return err({ kind: 'cost/backend-unavailable', message: 'admission outcome unknown' });
      },
    };
    const generation: AnswerGeneration = {
      async generate() {
        retrievalCalls += 1;
        return new FakeAnswerGeneration().generate({ text: 'unused' }, []);
      },
    };
    const res = await ask(new Router(deps({ costGuard: unavailable, generation })), 'how does billing work end to end?');
    expect(kindOf(res)).toBe('cost/backend-unavailable');
    expect(retrievalCalls).toBe(0);
  });
});

// Continuing a conversation. The Router opens the Conversation of the caller's session id, hands its
// history to generation, and records the turn after the Answer policy; the session comes back in the
// answer and in the audit record; every turn still ends in the Answer policy and takes one cost-guard unit.
describe('Answer path - conversations', () => {
  // `shasum -a 256` of the 2 ids: the audit record keeps this, never the id itself.
  const SESS_1_SHA256 = 'abe633f3a47a2758174eabe9160daf36c4b1a33e8642ebf96e8f91c3fcbd5f9c';
  const HISTORY: RecordedTurn[] = [{ turnNumber: 1, question: 'how do I deploy?', answer: 'With the pipeline.', createdAt: '2026-11-26T10:00:00Z' }];

  // A generation engine that records the history it was given and returns `draft` (non-empty text by default).
  function recordingEngine(draft: Draft = FakeAnswerGeneration.defaultDraft()) {
    const histories: (readonly Turn[])[] = [];
    const generation: AnswerGeneration = {
      async generate(_question, history) {
        histories.push(history);
        return ok(draft);
      },
    };
    return { generation, histories };
  }

  function withConversation(turns: Record<string, readonly RecordedTurn[]> = { 'sess-1': HISTORY }, fail: { recent?: boolean; save?: boolean } = {}) {
    const store = new FakeConversationStore(turns, fail);
    return { store, conversation: new Conversation(store, 6) };
  }

  function askIn(router: Router, audit: FakeAuditLog, text: string, sessionId?: string): Promise<QueryResponse> {
    return handleQuery(router, audit, { text }, { deadlineMs: TEST_DEADLINE_MS, ...(sessionId ? { sessionId } : {}) });
  }

  it('continues the caller session: generation gets its history, and the answer returns the session', async () => {
    const { generation, histories } = recordingEngine();
    const { conversation, store } = withConversation();
    const audit = new FakeAuditLog();
    const res = await askIn(new Router(deps({ generation, conversation })), audit, 'and for production?', 'sess-1');

    expect(histories).toEqual([HISTORY]);
    expect(res.status).toBe(200);
    expect('sessionId' in res.body && res.body.sessionId).toBe('sess-1');
    expect(audit.events[0]).toMatchObject({ sessionHash: SESS_1_SHA256, sessionRestarted: false });
    expect(store.saved[0]!.turns.at(-1)).toMatchObject({ turnNumber: 2, question: 'and for production?', answer: 'Logs are retained for 90 days. [1]' });
  });

  it('records a restarted session in the audit record only', async () => {
    const { generation } = recordingEngine();
    const audit = new FakeAuditLog();
    const res = await askIn(new Router(deps({ generation, conversation: withConversation().conversation })), audit, 'and for production?', 'sess-expired');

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
    const router = new Router(deps({ generation, answerPolicy: new AnswerPolicy(grounding), conversation: withConversation().conversation }));
    const res = await askIn(router, new FakeAuditLog(), 'and the other one?', 'sess-1');

    expect('refused' in res.body && res.body.refused).toBe(true);
    expect('sessionId' in res.body && res.body.sessionId).toBe('sess-1');
    expect(checked).toEqual(['and the other one?']);
  });

  // The bug fix: the store keeps only text the Answer policy let through.
  it('a draft that grounding refuses is stored with an empty answer', async () => {
    const { generation } = recordingEngine();
    const { conversation, store } = withConversation();
    const router = new Router(deps({ generation, conversation, answerPolicy: new AnswerPolicy(new FakeGrounding(false)) }));
    const out = await router.run({ text: 'and for production?', sessionId: 'sess-1' }, new AbortController().signal);

    expect(out.result.ok && out.result.value.refused).toBe(true);
    expect(store.saved).toEqual([{ sessionId: 'sess-1', turns: [...HISTORY, { turnNumber: 2, question: 'and for production?', answer: '', createdAt: expect.any(String) }] }]);
  });

  it('a non-answer refusal is stored with an empty answer the same way', async () => {
    const { generation } = recordingEngine();
    const { conversation, store } = withConversation();
    const answerPolicy = new AnswerPolicy(new FakeGrounding(true), new FakeNonAnswerCheck(false));
    const out = await new Router(deps({ generation, conversation, answerPolicy })).run({ text: 'and for production?', sessionId: 'sess-1' }, new AbortController().signal);

    expect(out.result.ok && out.result.value.refused).toBe(true);
    expect(store.saved[0]!.turns.at(-1)).toMatchObject({ turnNumber: 2, answer: '' });
  });

  it('the next follow-up after a refused turn gets a history without the refused text', async () => {
    const { generation, histories } = recordingEngine();
    const { conversation } = withConversation();
    let grounded = false;
    const grounding = { async check() { return ok({ grounded, steps: [] }); } };
    const router = new Router(deps({ generation, conversation, answerPolicy: new AnswerPolicy(grounding) }));

    await router.run({ text: 'and for production?', sessionId: 'sess-1' }, new AbortController().signal);
    grounded = true;
    await router.run({ text: 'and for staging?', sessionId: 'sess-1' }, new AbortController().signal);

    expect(histories[1]).toEqual(HISTORY);
    expect(JSON.stringify(histories[1])).not.toContain(FakeAnswerGeneration.defaultDraft().text);
  });

  it('a failed save still answers and sets sessionSaveFailed on the audit record only', async () => {
    const { generation } = recordingEngine();
    const audit = new FakeAuditLog();
    const res = await askIn(new Router(deps({ generation, conversation: withConversation({ 'sess-1': HISTORY }, { save: true }).conversation })), audit, 'q', 'sess-1');

    expect(res.status).toBe(200);
    expect('refused' in res.body && res.body.refused).toBe(false);
    expect(audit.events[0]).toMatchObject({ outcome: 'answered', sessionSaveFailed: true });
    expect(JSON.stringify(res.body)).not.toContain('sessionSaveFailed');
  });

  it('a failed read starts a new session and its step reaches the refusal audit record', async () => {
    const empty: Draft = { text: '', evidence: { passages: [], citations: [], steps: [{ step: 0, type: 'no-evidence' }] }, retrievedSources: [] };
    const { generation } = recordingEngine(empty);
    const audit = new FakeAuditLog();
    const res = await askIn(new Router(deps({ generation, conversation: withConversation({}, { recent: true }).conversation })), audit, 'q', 'sess-1');

    expect('sessionId' in res.body && res.body.sessionId).toMatch(/^[0-9a-f-]{36}$/);
    expect(audit.events[0]).toMatchObject({ sessionRestarted: true, steps: [{ step: 0, type: 'session-read-failed' }, { step: 1, type: 'no-evidence' }] });
  });

  it('puts a failed session read before the Draft steps and renumbers them', async () => {
    const draft = FakeAnswerGeneration.defaultDraft();
    const { generation } = recordingEngine({ ...draft, evidence: { ...draft.evidence, steps: [{ step: 7, type: 'rewrite-failed' }, { step: 9, type: 'guardrail-intervened/output' }] } });
    const audit = new FakeAuditLog();
    await askIn(new Router(deps({ generation, conversation: withConversation({}, { recent: true }).conversation })), audit, 'q', 'sess-1');
    expect(audit.events[0]?.steps).toEqual([
      { step: 0, type: 'session-read-failed' }, { step: 1, type: 'rewrite-failed' }, { step: 2, type: 'guardrail-intervened/output' },
    ]);
  });

  it('a generation error saves no turn and returns no session', async () => {
    const generation: AnswerGeneration = { async generate() { return err({ kind: 'retrieval/backend-unavailable', message: 'down' }); } };
    const { conversation, store } = withConversation();
    const out = await new Router(deps({ generation, conversation })).run({ text: 'q', sessionId: 'sess-1' }, new AbortController().signal);

    expect(out.result.ok).toBe(false);
    expect(out.session).toBeUndefined();
    expect(store.saved).toEqual([]);
  });

  it('a turn whose deadline passed is not saved: the caller already got the timeout', async () => {
    const controller = new AbortController();
    let finished!: () => void;
    const done = new Promise<void>((resolve) => { finished = resolve; });
    const generation: AnswerGeneration = {
      async generate() {
        controller.abort(); // the deadline passes while generation runs
        return ok(FakeAnswerGeneration.defaultDraft());
      },
    };
    const { conversation, store } = withConversation();
    const recording = { open: conversation.open.bind(conversation), record: async (...a: Parameters<Conversation['record']>) => { const r = await conversation.record(...a); finished(); return r; } };
    const router = new Router(deps({ generation, conversation: recording as unknown as Conversation }));
    const out = await router.run({ text: 'q', sessionId: 'sess-1' }, controller.signal);
    await Promise.race([done, new Promise((r) => setTimeout(r, 50))]);

    expect(out.result.ok ? undefined : out.result.error.kind).toBe('retrieval/timeout');
    expect(store.saved).toEqual([]);
  });

  it('an unknown conversation starts with no history and returns its new sessionId', async () => {
    const { generation, histories } = recordingEngine();
    const audit = new FakeAuditLog();
    const res = await askIn(new Router(deps({ generation })), audit, 'and for production?', 'sess-1');

    expect(histories).toEqual([[]]);
    expect(res.status).toBe(200);
    expect('sessionId' in res.body && res.body.sessionId).toMatch(/^[0-9a-f-]{36}$/);
    expect(audit.events[0]).toMatchObject({ sessionHash: expect.any(String), sessionRestarted: true });
  });

  it('an error before generation opens no conversation and returns no sessionId, so the caller keeps its own', async () => {
    const { generation, histories } = recordingEngine();
    const { conversation, store } = withConversation();
    const res = await askIn(new Router(deps({ generation, conversation, costGuard: new FakeCostGuard(0) })), new FakeAuditLog(), 'q', 'sess-1');

    expect(res.status).toBe(429);
    expect(res.body).not.toHaveProperty('sessionId');
    expect(histories).toHaveLength(0);
    expect(store.reads).toEqual([]);
  });

  it('every turn of a conversation takes one cost-guard unit: the third turn on a cap of 2 is refused 429', async () => {
    const { generation } = recordingEngine();
    const router = new Router(deps({ generation, costGuard: new FakeCostGuard(2), conversation: withConversation().conversation }));
    const audit = new FakeAuditLog();

    expect((await askIn(router, audit, 'first question')).status).toBe(200);
    expect((await askIn(router, audit, 'a follow-up', 'sess-1')).status).toBe(200);
    expect((await askIn(router, audit, 'another follow-up', 'sess-1')).status).toBe(429);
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
  function engine() {
    const asked: (string | undefined)[] = [];
    const generation: AnswerGeneration = {
      async generate(question) {
        asked.push(question.sessionId);
        return ok(FakeAnswerGeneration.defaultDraft());
      },
    };
    const store = new FakeConversationStore();
    return { generation, asked, store, conversation: new Conversation(store, 6) };
  }

  async function turn(router: Router, audit: FakeAuditLog, binding: SessionBinding, sessionId?: string) {
    const res = await handleQuery(router, audit, { text: 'q' }, { deadlineMs: TEST_DEADLINE_MS, ...(sessionId ? { sessionId } : {}), binding });
    return 'sessionId' in res.body ? res.body.sessionId : undefined;
  }

  it('the owner gets a signed token, not the raw id, and the token continues the same Bedrock session', async () => {
    const { generation, asked, store, conversation } = engine();
    const router = new Router(deps({ generation, conversation }));
    const audit = new FakeAuditLog();

    const token = await turn(router, audit, alice);
    const rawId = store.saved[0]!.sessionId;
    expect(token).toBeDefined();
    expect(token).not.toBe(rawId);
    expect(await turn(router, audit, alice, token)).toBe(token);
    expect(asked).toEqual([undefined, rawId]);
    expect(audit.events[1]).toMatchObject({ sessionRestarted: false });
    expect(audit.events[1]?.sessionOwnerMismatch).toBeUndefined();
  });

  it("another user's token starts a new session: 200, never a 4xx, and the mismatch is in the audit record", async () => {
    const { generation, asked, conversation } = engine();
    const router = new Router(deps({ generation, conversation }));
    const audit = new FakeAuditLog();
    const alicesToken = await turn(router, audit, alice);

    const res = await handleQuery(router, audit, { text: 'q' }, { deadlineMs: TEST_DEADLINE_MS, ...(alicesToken ? { sessionId: alicesToken } : {}), binding: bob });
    expect(res.status).toBe(200);
    expect(asked[1]).toBeUndefined();
    expect(audit.events[1]).toMatchObject({ sessionOwnerMismatch: true, sessionRestarted: true });
    // Bob gets his own token for the new session, which is not Alice's.
    expect('sessionId' in res.body && res.body.sessionId).not.toBe(alicesToken);
  });

  it("the raw Bedrock id, for example copied from an old record, does not continue anyone's session", async () => {
    const { generation, asked, conversation } = engine();
    const audit = new FakeAuditLog();
    await turn(new Router(deps({ generation, conversation })), audit, alice, 'sess-1');
    expect(asked).toEqual([undefined]);
    expect(audit.events[0]).toMatchObject({ sessionOwnerMismatch: true, sessionRestarted: true });
  });

  it('a token signed with another secret (a replaced shared secret) starts a new session', async () => {
    const { generation, asked, conversation } = engine();
    const router = new Router(deps({ generation, conversation }));
    const oldToken = await turn(router, new FakeAuditLog(), { owner: alice.owner, secret: 'old-secret' });
    await turn(router, new FakeAuditLog(), alice, oldToken);
    expect(asked).toEqual([undefined, undefined]);
  });

  it('the audit record keeps neither the raw id nor the token, only the SHA-256 of the id', async () => {
    const { generation, store, conversation } = engine();
    const audit = new FakeAuditLog();
    const token = await turn(new Router(deps({ generation, conversation })), audit, alice);
    const rawId = store.saved[0]!.sessionId;
    const record = JSON.stringify(audit.events[0]);
    expect(record).not.toContain(rawId);
    expect(record).not.toContain(String(token));
    expect(audit.events[0]?.sessionHash).toBe(sessionHash(rawId));
  });
});

// A follow-up can cite a passage that an earlier answered turn cited: the Router stores the cited
// passages after the gate, and the next turn's generation receives them in `history`.
describe('Two-turn conversation: cited passages carry over', () => {
  const A = { text: 'Logs are kept 90 days.', title: 'Logging', sourceUri: 's3://docs/a.md', key: 'a.md', score: 0.9 };
  const draftCiting = (passage: typeof A): Draft => ({
    text: `${passage.text}`,
    evidence: { passages: [passage], citations: [{ endIndex: passage.text.length, passageRef: 0 }] },
    retrievedSources: [{ key: passage.key, cited: true }],
  });

  function setup(grounded: boolean[] = [true, true]) {
    const histories: (readonly Turn[])[] = [];
    const evidence: string[] = [];
    let call = 0;
    const generation: AnswerGeneration = {
      async generate(_q, history) {
        histories.push(history);
        // Turn 1 cites A. Turn 2 retrieved only B but cites A, found in the history sources.
        return ok(call++ === 0 ? draftCiting(A) : draftCiting(history[0]!.sources![0] as typeof A));
      },
    };
    const grounding = {
      async check(_q: string, _a: string, source: string) {
        evidence.push(source);
        return ok({ grounded: grounded[evidence.length - 1] ?? false, steps: [] });
      },
    };
    const store = new FakeConversationStore();
    const router = new Router(deps({ generation, answerPolicy: new AnswerPolicy(grounding), conversation: new Conversation(store, 6) }));
    return { router, histories, evidence, store };
  }
  const turn = (router: Router, text: string, sessionId?: string) => handleQuery(router, new FakeAuditLog(), { text }, { deadlineMs: TEST_DEADLINE_MS, ...(sessionId ? { sessionId } : {}) });

  it('turn 2 is answered, its citation resolves to passage A, and grounding received A', async () => {
    const { router, histories, evidence, store } = setup();
    await turn(router, 'how long are logs kept?');
    const second = await turn(router, 'and what else?', store.saved[0]!.sessionId);
    expect(second.status).toBe(200);
    expect('refused' in second.body && second.body.refused).toBe(false);
    expect('citations' in second.body && second.body.citations?.map((c) => c.sourceUri)).toEqual(['s3://docs/a.md']);
    expect(histories[1]![0]!.sources).toEqual([{ key: 'a.md', title: 'Logging', sourceUri: 's3://docs/a.md', text: 'Logs are kept 90 days.' }]);
    expect(evidence[1]).toContain('Logs are kept 90 days.');
    expect(store.saved[1]!.turns.at(-1)!.sources).toHaveLength(1);
  });

  it('an unsupported follow-up after a successful turn 1 is refused and stores no sources', async () => {
    const { router, store } = setup([true, false]);
    await turn(router, 'how long are logs kept?');
    const second = await turn(router, 'and what else?', store.saved[0]!.sessionId);
    expect('refused' in second.body && second.body.refused).toBe(true);
    const turns = store.saved[1]!.turns;
    expect(turns[0]!.sources).toHaveLength(1);
    expect(turns.at(-1)).toMatchObject({ turnNumber: 2, answer: '' });
    expect(turns.at(-1)).not.toHaveProperty('sources');
  });
});

it('conversation is required', () => {
  expectTypeOf<Pick<RouterDeps, 'conversation'>>().toEqualTypeOf<Required<Pick<RouterDeps, 'conversation'>>>();
});
