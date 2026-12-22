// DynamoConversationStore against a mock client: 1 item per session read by key only, the window
// written whole with a refreshed 24-hour TTL, and the typed errors.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GetCommand, PutCommand } from '@aws-sdk/lib-dynamodb';
import { DynamoConversationStore } from './dynamo-conversation-store.js';
import type { RecordedTurn } from '../../modules/interfaces/conversation-store.js';
import { failingClient, namedError, recordingClient } from '../test-support/clients.js';

const client = (item?: Record<string, unknown>) =>
  recordingClient((_input, command) => (command instanceof GetCommand && item ? { Item: item } : {}));
const failing = failingClient();
const turn = (turnNumber: number, question: string, answer = `${question} answered`): RecordedTurn => ({
  turnNumber,
  question,
  answer,
  createdAt: '2026-11-26T10:00:00Z',
});
const WINDOW = [turn(3, 'third'), turn(4, 'fourth', ''), turn(5, 'fifth')];

describe('DynamoConversationStore (mock client, no AWS calls)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000_000);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('saves the whole window in 1 item, with the last turn number and a TTL 24 hours after this write', async () => {
    const doc = client();
    const store = new DynamoConversationStore(doc, { tableName: 'conversations', windowTurns: 3 });
    const saved = await store.save('s-1', WINDOW);
    expect(saved).toEqual({ ok: true, value: undefined });
    const put = doc.commands[0] as PutCommand;
    expect(put).toBeInstanceOf(PutCommand);
    expect(put.input).toEqual({
      TableName: 'conversations',
      Item: { sessionId: 's-1', turns: WINDOW, lastTurn: 5, ttl: 1_000_000 + 86_400 },
      ConditionExpression: 'lastTurn = :prev',
      ExpressionAttributeValues: { ':prev': 4 },
    });
  });

  it('the first write of a new session needs the item to be absent', async () => {
    const doc = client();
    await new DynamoConversationStore(doc, { tableName: 'conversations', windowTurns: 3 }).save('s-new', [
      turn(1, 'first'),
    ]);
    const put = doc.commands[0] as PutCommand;
    expect(put.input.ConditionExpression).toBe('attribute_not_exists(sessionId)');
    expect(put.input.ExpressionAttributeValues).toBeUndefined();
  });

  // Tab A and tab B both read turns 1..2 and both save turn 3. A wins; B's write fails its condition.
  const conflicting = (stored: Record<string, unknown>, failures: number) => {
    let puts = 0;
    return recordingClient((_input, command) => {
      if (command instanceof GetCommand) return { Item: stored };
      if (command instanceof PutCommand && ++puts <= failures) throw namedError('ConditionalCheckFailedException');
      return {};
    });
  };
  // A live item: its TTL is far in the future (expired items are ignored).
  const storedAfterA = {
    sessionId: 's-1',
    turns: [turn(1, 'one'), turn(2, 'two'), turn(3, 'from A')],
    lastTurn: 3,
    ttl: 9_999_999_999,
  };

  it('a lost race re-reads and appends the turn after the stored ones, in order, with the next number', async () => {
    const doc = conflicting(storedAfterA, 1);
    const store = new DynamoConversationStore(doc, { tableName: 'conversations', windowTurns: 3 });
    const saved = await store.save('s-1', [turn(1, 'one'), turn(2, 'two'), turn(3, 'from B')]);
    expect(saved).toEqual({ ok: true, value: undefined });
    expect(doc.commands.map((c) => (c as object).constructor)).toEqual([PutCommand, GetCommand, PutCommand]);
    expect((doc.commands[1] as GetCommand).input.ConsistentRead).toBe(true);
    const retry = (doc.commands[2] as PutCommand).input;
    expect(retry.Item).toEqual({
      sessionId: 's-1',
      turns: [turn(2, 'two'), turn(3, 'from A'), turn(4, 'from B')],
      lastTurn: 4,
      ttl: 1_000_000 + 86_400,
    });
    expect(retry.ConditionExpression).toBe('lastTurn = :prev');
    expect(retry.ExpressionAttributeValues).toEqual({ ':prev': 3 });
  });

  it.each([2, 6])('the retry keeps the last %i turns, the window setting', async (windowTurns) => {
    const many = Array.from({ length: 8 }, (_, i) => turn(i + 1, `q${i + 1}`));
    const doc = conflicting({ sessionId: 's-1', turns: many, lastTurn: 8, ttl: 9_999_999_999 }, 1);
    await new DynamoConversationStore(doc, { tableName: 'conversations', windowTurns }).save('s-1', [
      ...many.slice(0, 7),
      turn(8, 'from B'),
    ]);
    const retry = (doc.commands[2] as PutCommand).input.Item as { turns: RecordedTurn[] };
    expect(retry.turns.map((t) => t.turnNumber)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9].slice(-windowTurns));
  });

  it('a second conflict is a typed conversation error and writes nothing more', async () => {
    const doc = conflicting(storedAfterA, 2);
    const saved = await new DynamoConversationStore(doc, { tableName: 'conversations', windowTurns: 3 }).save('s-1', [
      turn(1, 'one'),
      turn(2, 'two'),
      turn(3, 'from B'),
    ]);
    expect(!saved.ok && saved.error.kind).toBe('conversation/backend-unavailable');
    expect(doc.commands.filter((c) => c instanceof PutCommand)).toHaveLength(2);
  });

  // Model only the absent-or-expired retry condition; the first write always loses a race.
  const expiredConflict = (ttl: number, refreshed = false) => {
    let puts = 0;
    return recordingClient((input, command) => {
      if (command instanceof GetCommand) return { Item: { ...storedAfterA, ttl } };
      if (command instanceof PutCommand) {
        const currentTtl = refreshed ? 9_999_999_999 : ttl;
        const replacesExpired =
          input.ConditionExpression === 'attribute_not_exists(sessionId) OR ttl <= :now' &&
          currentTtl <= input.ExpressionAttributeValues?.[':now'];
        if (++puts === 1 || !replacesExpired) throw namedError('ConditionalCheckFailedException');
      }
      return {};
    });
  };

  it.each([999_999, 1_000_000])(
    'retries an expired-item conflict with an atomic expiry condition (ttl %i)',
    async (ttl) => {
      const doc = expiredConflict(ttl);
      const saved = await new DynamoConversationStore(doc, { tableName: 'conversations', windowTurns: 3 }).save('s-1', [
        turn(3, 'from B'),
      ]);
      expect(saved).toEqual({ ok: true, value: undefined });
      const retry = (doc.commands[2] as PutCommand).input;
      expect(retry.Item).toEqual({ sessionId: 's-1', turns: [turn(1, 'from B')], lastTurn: 1, ttl: 1_086_400 });
      expect(retry.ConditionExpression).toBe('attribute_not_exists(sessionId) OR ttl <= :now');
      expect(retry.ExpressionAttributeValues).toEqual({ ':now': 1_000_000 });
    },
  );

  it('reports a second conflict when another request refreshes the expired item before the retry', async () => {
    const doc = expiredConflict(1_000_000, true);
    const saved = await new DynamoConversationStore(doc, { tableName: 'conversations', windowTurns: 3 }).save('s-1', [
      turn(3, 'from B'),
    ]);
    expect(!saved.ok && saved.error.kind).toBe('conversation/backend-unavailable');
    expect(doc.commands.map((c) => (c as object).constructor)).toEqual([PutCommand, GetCommand, PutCommand]);
    expect((doc.commands[2] as PutCommand).input.ConditionExpression).toBe(
      'attribute_not_exists(sessionId) OR ttl <= :now',
    );
  });

  it.each([null, undefined])('preserves the original thrown value when a write fails with %s', async (cause) => {
    const doc = recordingClient(() => {
      throw cause;
    });
    expect(
      await new DynamoConversationStore(doc, { tableName: 'conversations', windowTurns: 3 }).save('s-1', [
        turn(1, 'q'),
      ]),
    ).toEqual({
      ok: false,
      error: { kind: 'conversation/backend-unavailable', message: String(cause) },
    });
    expect(doc.commands).toHaveLength(1);
  });

  it('reads the window with 1 strongly consistent GetItem by key, oldest first, empty answers included', async () => {
    const doc = client({ sessionId: 's-1', turns: WINDOW, lastTurn: 5, ttl: 1_000_100 });
    const read = await new DynamoConversationStore(doc, { tableName: 'conversations', windowTurns: 3 }).recent('s-1');
    const get = doc.commands[0] as GetCommand;
    expect(get).toBeInstanceOf(GetCommand);
    expect(get.input).toEqual({ TableName: 'conversations', Key: { sessionId: 's-1' }, ConsistentRead: true });
    expect(read).toEqual({ ok: true, value: WINDOW });
  });

  it('returns an empty list for an unknown or expired session', async () => {
    const read = await new DynamoConversationStore(client(), { tableName: 'conversations', windowTurns: 3 }).recent(
      'gone',
    );
    expect(read).toEqual({ ok: true, value: [] });
  });

  it('a malformed item is a typed error, not a partial history', async () => {
    const read = await new DynamoConversationStore(
      client({ sessionId: 's-1', turns: [{ turnNumber: 'x', question: 'q' }], ttl: 9_999_999_999 }),
      { tableName: 'conversations', windowTurns: 3 },
    ).recent('s-1');
    expect(!read.ok && read.error.kind).toBe('conversation/backend-unavailable');
  });

  it('maps a failed read and a failed write to the typed conversation error', async () => {
    const store = new DynamoConversationStore(failing, { tableName: 'conversations', windowTurns: 3 });
    const expected = {
      ok: false,
      error: { kind: 'conversation/backend-unavailable', message: 'DynamoDB unavailable' },
    };
    expect(await store.recent('s-1')).toEqual(expected);
    expect(await store.save('s-1', [turn(1, 'q')])).toEqual(expected);
  });

  describe('cited passages (sources)', () => {
    const src = {
      key: 'a.md',
      title: 'Alpha',
      sourceUri: 's3://c/a.md',
      modifiedAt: 1_700_000_000,
      text: 'Alpha text',
    };
    const live = (turns: unknown[]) => ({ sessionId: 's-1', turns, lastTurn: 2, ttl: 9_999_999_999 });
    const store = (doc: ReturnType<typeof client>) =>
      new DynamoConversationStore(doc, { tableName: 'conversations', windowTurns: 20 });

    it('round trip: the item holds sources and a read returns them', async () => {
      const withSources = { ...turn(1, 'one'), sources: [src] };
      const doc = client();
      await store(doc).save('s-1', [withSources]);
      expect(((doc.commands[0] as PutCommand).input.Item as { turns: unknown[] }).turns).toEqual([withSources]);
      const read = await store(client(live([withSources]))).recent('s-1');
      expect(read).toEqual({ ok: true, value: [withSources] });
    });

    it('a turn saved without sources reads without sources', async () => {
      const read = await store(client(live([turn(1, 'one')]))).recent('s-1');
      expect(read.ok && read.value[0]).not.toHaveProperty('sources');
    });

    it.each([
      ['not an array', 'oops'],
      ['an element without text', [{ key: 'a.md' }]],
      ['a wrong field type', [{ ...src, modifiedAt: 'x' }]],
    ])('malformed sources (%s) read as none, the turn stays', async (_name, sources) => {
      const read = await store(client(live([{ ...turn(1, 'one'), sources }]))).recent('s-1');
      expect(read).toEqual({ ok: true, value: [turn(1, 'one')] });
    });

    it('retry: the whole written item stays under 300,000 bytes', async () => {
      const long = '€'.repeat(10_000);
      const stored = Array.from({ length: 19 }, (_, i) => ({
        ...turn(i + 1, long, long),
        sources: [{ ...src, text: 'é'.repeat(5_000) }],
      }));
      const doc = conflicting({ sessionId: 's-1', turns: stored, lastTurn: 19, ttl: 9_999_999_999 }, 1);
      await store(doc).save('s-1', [...stored.slice(0, 18), { ...turn(19, 'from B', 'x'), sources: [src] }]);
      const item = (doc.commands[2] as PutCommand).input.Item!;
      expect(Buffer.byteLength(JSON.stringify(item))).toBeLessThanOrEqual(300_000);
      expect((item.turns as { turnNumber: number }[]).at(-1)!.turnNumber).toBe(20);
    });
  });
});
