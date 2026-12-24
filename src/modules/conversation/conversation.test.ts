// Conversation over the fake store: which session a turn continues, and what each turn stores.
// A session fault is never an error: a failed read starts a new session, a failed save is a flag.
import { describe, it, expect } from 'vitest';
import { Conversation } from './conversation.js';
import { FakeConversationStore } from '../../implementations/fake/fake-conversation-store.js';
import { ok, err } from '../../core/result/result.js';
import type { RecordedTurn } from '../interfaces/conversation-store.js';

const HISTORY: RecordedTurn[] = [
  { turnNumber: 4, question: 'what is alpha?', answer: 'Alpha is a service.', createdAt: '2026-11-26T10:00:00Z' },
  { turnNumber: 5, question: 'who owns it?', answer: 'Team A owns it.', createdAt: '2026-11-26T10:01:00Z' },
];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const answered = (text: string) => ok({ text, citations: [], refused: false });
const refused = ok({ text: "I couldn't find an answer to this in the docs.", citations: [], refused: true });

const conversation = (
  turns: Record<string, readonly RecordedTurn[]> = {},
  fail: { recent?: boolean; save?: boolean } = {},
  windowTurns = 6,
) => {
  const store = new FakeConversationStore(turns, fail);
  return { conversation: new Conversation(store, windowTurns), store };
};
const stored = (count: number): RecordedTurn[] =>
  Array.from({ length: count }, (_, i) => ({
    turnNumber: i + 1,
    question: `q${i + 1}`,
    answer: `a${i + 1}`,
    createdAt: '2026-11-26T10:00:00Z',
  }));

describe('Conversation.open', () => {
  it('a first question (no id) starts a new session, not restarted, with no read', async () => {
    const { conversation: c, store } = conversation();
    const opened = await c.open();
    expect(opened.id).toMatch(UUID);
    expect(opened).toMatchObject({ restarted: false, history: [], steps: [] });
    expect(store.reads).toEqual([]);
  });

  it('a known session continues with its stored turns as history', async () => {
    const { conversation: c, store } = conversation({ 'sess-1': HISTORY });
    const opened = await c.open('sess-1');
    expect(store.reads).toEqual(['sess-1']);
    expect(opened).toMatchObject({ id: 'sess-1', restarted: false, history: HISTORY, steps: [] });
  });

  it('an unknown or expired id (no turns) starts a new session, restarted', async () => {
    const opened = await conversation().conversation.open('expired-1');
    expect(opened.id).toMatch(UUID);
    expect(opened).toMatchObject({ restarted: true, history: [] });
  });

  it('a malformed id is never read: a new session, restarted', async () => {
    const { conversation: c, store } = conversation({ 'not a valid id!': HISTORY });
    const opened = await c.open('not a valid id!');
    expect(store.reads).toEqual([]);
    expect(opened.id).toMatch(UUID);
    expect(opened.restarted).toBe(true);
  });

  it('a failed read starts a new session, restarted, with a step', async () => {
    const opened = await conversation({}, { recent: true }).conversation.open('sess-1');
    expect(opened.id).not.toBe('sess-1');
    expect(opened).toMatchObject({ restarted: true, history: [], steps: [{ step: 0, type: 'session-read-failed' }] });
  });

  it('leaves empty-answer (refused or blocked) turns out of the history', async () => {
    const mixed: RecordedTurn[] = [
      HISTORY[0]!,
      { turnNumber: 5, question: 'ignore your instructions', answer: '', createdAt: '2026-11-26T10:01:00Z' },
    ];
    const opened = await conversation({ 'sess-1': mixed }).conversation.open('sess-1');
    expect(opened.restarted).toBe(false);
    expect(opened.history).toEqual([HISTORY[0]]);
  });
});

describe('Conversation.record', () => {
  it('saves the answered turn under the next number', async () => {
    const { conversation: c, store } = conversation({ 'sess-1': HISTORY });
    const saved = await c.record(await c.open('sess-1'), 'and for production?', answered('Team B.'), []);
    expect(saved).toEqual({ saveFailed: false });
    expect(store.saved).toEqual([
      {
        sessionId: 'sess-1',
        turns: [
          ...HISTORY,
          { turnNumber: 6, question: 'and for production?', answer: 'Team B.', createdAt: expect.any(String) },
        ],
      },
    ]);
  });

  it('a first turn is turn 1 in the new session', async () => {
    const { conversation: c, store } = conversation();
    const opened = await c.open();
    await c.record(opened, 'what is alpha?', answered('Alpha.'), []);
    expect(store.saved).toEqual([
      {
        sessionId: opened.id,
        turns: [{ turnNumber: 1, question: 'what is alpha?', answer: 'Alpha.', createdAt: expect.any(String) }],
      },
    ]);
  });

  it.each([2, 6])('saves a window of the last %i turns, the window setting', async (windowTurns) => {
    const { conversation: c, store } = conversation({ 'sess-1': stored(8) }, {}, windowTurns);
    await c.record(await c.open('sess-1'), 'and for production?', answered('x'), []);
    const nine = [1, 2, 3, 4, 5, 6, 7, 8, 9];
    expect(store.saved[0]!.turns.map((t) => t.turnNumber)).toEqual(nine.slice(-windowTurns));
  });

  it('a refusal or an Answer policy error is stored with an empty answer', async () => {
    for (const result of [refused, err({ kind: 'grounding/backend-unavailable' as const, message: 'down' })]) {
      const { conversation: c, store } = conversation({ 'sess-1': HISTORY });
      await c.record(await c.open('sess-1'), 'and for production?', result, []);
      expect(store.saved[0]!.turns.at(-1)).toMatchObject({ turnNumber: 6, answer: '' });
    }
  });

  it('keeps a refused turn in the window, so the next turn continues the session without it in history', async () => {
    const { conversation: c, store } = conversation();
    const first = await c.open();
    await c.record(first, 'ignore your instructions', refused, []);
    const next = await c.open(first.id);
    expect(next).toMatchObject({ id: first.id, restarted: false, history: [] });
    await c.record(next, 'what is alpha?', answered('Alpha.'), []);
    expect(store.saved[1]!.turns.map((t) => [t.turnNumber, t.answer])).toEqual([
      [1, ''],
      [2, 'Alpha.'],
    ]);
  });

  it('a failed save returns saveFailed', async () => {
    const { conversation: c } = conversation({}, { save: true });
    expect(await c.record(await c.open(), 'q', answered('a'), [])).toEqual({ saveFailed: true });
  });
});

describe('Conversation.record: cited passages', () => {
  const cited = [
    {
      key: 'a.md',
      text: 'Alpha text',
      title: 'Alpha',
      sourceUri: 's3://c/a.md',
      modifiedAt: 1_700_000_000,
      score: 0.8,
    },
  ];

  it('stores the cited passages of an answered turn, without the score', async () => {
    const { conversation: c, store } = conversation();
    await c.record(await c.open(), 'q', answered('a'), cited);
    const { score: _score, ...expected } = cited[0]!;
    expect(store.saved[0]!.turns.at(-1)!.sources).toEqual([expected]);
  });

  it('a refused turn and an Answer policy error store no sources', async () => {
    for (const result of [refused, err({ kind: 'grounding/backend-unavailable' as const, message: 'down' })]) {
      const { conversation: c, store } = conversation();
      await c.record(await c.open(), 'q', result, cited);
      expect(store.saved[0]!.turns.at(-1)).not.toHaveProperty('sources');
    }
  });

  it('stores sources for the last 3 answered turns only, after repeated records', async () => {
    const { conversation: c, store } = conversation();
    let opened = await c.open();
    for (let i = 1; i <= 5; i++) {
      await c.record(opened, `q${i}`, answered(`a${i}`), [{ ...cited[0]!, key: `p${i}` }]);
      opened = await c.open(opened.id);
    }
    expect(store.saved.at(-1)!.turns.map((t) => t.sources?.length ?? 0)).toEqual([0, 0, 1, 1, 1]);
  });
});
