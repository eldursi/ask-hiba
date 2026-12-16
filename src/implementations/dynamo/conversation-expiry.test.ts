import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GetCommand, PutCommand } from '@aws-sdk/lib-dynamodb';
import { DynamoConversationStore } from './dynamo-conversation-store.js';
import { Conversation } from '../../modules/conversation/conversation.js';
import { recordingClient } from '../test-support/clients.js';
import { ok } from '../../core/result/result.js';

describe('logical conversation expiry', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(1_000_000); });
  afterEach(() => { vi.useRealTimers(); });

  const turns = [{ turnNumber: 3, question: 'old question', answer: 'old answer', createdAt: '2026-12-02T10:00:00Z' }];
  it.each([999, 1000, undefined, '1001', NaN])('ignores a physically present expired or invalid session (%s)', async ttl => {
    const client = recordingClient(() => ({ Item: { sessionId: 'old-session', turns, lastTurn: 3, ttl } }));
    expect(await new DynamoConversationStore(client, { tableName: 'conversations', windowTurns: 6 }).recent('old-session'))
      .toEqual(ok([]));
  });
  it('continues a session before its expiry', async () => {
    const client = recordingClient(() => ({ Item: { turns, lastTurn: 3, ttl: 1001 } }));
    expect(await new DynamoConversationStore(client, { tableName: 'conversations', windowTurns: 6 }).recent('old-session'))
      .toEqual(ok(turns));
  });
  it('starts and saves a new session without touching the expired physical item', async () => {
    const client = recordingClient((_input, command) => command instanceof GetCommand ? { Item: { turns, ttl: 1000, lastTurn: 3 } } : {});
    const conversation = new Conversation(new DynamoConversationStore(client, { tableName: 'conversations', windowTurns: 6 }), 6);
    const opened = await conversation.open('old-session');
    expect(opened).toMatchObject({ id: expect.stringMatching(/^[0-9a-f-]{36}$/), restarted: true, history: [], turns: [] });
    await conversation.record(opened, 'new question', ok({ text: 'new answer', citations: [], refused: false }));
    const put = client.commands.find(command => command instanceof PutCommand) as PutCommand;
    expect(put.input.Item).toMatchObject({ sessionId: opened.id, lastTurn: 1, ttl: 87400, turns: [{ question: 'new question', answer: 'new answer', turnNumber: 1 }] });
    expect(put.input.ConditionExpression).toBe('attribute_not_exists(sessionId)');
  });
});
