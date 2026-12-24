// DynamoConversationStore: the production ConversationStore implementation. 1 item per session, read
// and written by key only (the query Lambda has no Query or Scan): pk `sessionId` (S), no sort key.
// Attributes: `turns` (the latest turns, oldest first, empty-answer turns included; an answered turn
// may hold the passages it cited, capped), `lastTurn` and
// the TTL `ttl`, set 24 hours after every write, so a session expires 24 hours after its last turn.
import { GetCommand, PutCommand } from '@aws-sdk/lib-dynamodb';
import { ok, err, type Result } from '../../core/result/result.js';
import { errorMessage, errorName, type ConversationStoreError } from '../../core/errors/errors.js';
import type { Passage } from '../../core/entities/entities.js';
import type { ConversationStore, RecordedTurn } from '../../modules/interfaces/conversation-store.js';
import { capTurns } from '../../modules/conversation/turn-caps.js';
import type { AwsSendClient } from '../aws-send-client.js';
import { SECONDS_PER_DAY, epochSeconds } from './time.js';

const TTL_SECONDS = SECONDS_PER_DAY;

interface DynamoConversationStoreConfig {
  readonly tableName: string;
  // The turns the retry keeps: setting conversationWindowTurns.
  readonly windowTurns: number;
}

export class DynamoConversationStore implements ConversationStore {
  constructor(
    private readonly client: AwsSendClient,
    private readonly config: DynamoConversationStoreConfig,
  ) {}

  // A strong read: an eventually consistent read could miss the last turn, and the next save would
  // then write a window without it under a reused turn number.
  async recent(sessionId: string): Promise<Result<readonly RecordedTurn[], ConversationStoreError>> {
    try {
      const out = (await this.client.send(
        new GetCommand({ TableName: this.config.tableName, Key: { sessionId }, ConsistentRead: true }),
      )) as { Item?: Record<string, unknown> };
      // Physical TTL deletion is asynchronous. Expired records never continue a session.
      const ttl = out.Item?.ttl;
      if (!out.Item || typeof ttl !== 'number' || !Number.isFinite(ttl) || ttl <= epochSeconds()) return ok([]);
      const raw = out.Item.turns;
      const turns = Array.isArray(raw) ? raw.map(toTurn) : [undefined];
      if (turns.some((t) => t === undefined))
        return err({ kind: 'conversation/backend-unavailable', message: 'malformed conversation item' });
      return ok(turns as RecordedTurn[]);
    } catch (e) {
      return err({ kind: 'conversation/backend-unavailable', message: errorMessage(e) });
    }
  }

  // The last turn of `turns` is the new one; the earlier turns are what the caller read. The write
  // needs `lastTurn` to still be the new turn's number minus 1 (or the item to be absent for turn 1).
  // If another request saved first, read again, put the new turn after the stored turns under the next
  // number, and write once more. A second conflict is an error: the answer still returns.
  async save(sessionId: string, turns: readonly RecordedTurn[]): Promise<Result<void, ConversationStoreError>> {
    try {
      const added = turns.at(-1)!;
      if (await this.put(sessionId, turns, added.turnNumber - 1)) return ok(undefined);
      const stored = await this.recent(sessionId);
      if (!stored.ok) return stored;
      const lastStored = stored.value.at(-1)?.turnNumber ?? 0;
      const window = capTurns(
        [...stored.value, { ...added, turnNumber: lastStored + 1 }].slice(-this.config.windowTurns),
        sessionId,
      );
      // An expired item reads as empty but can still exist until DynamoDB deletes it.
      if (await this.put(sessionId, window, lastStored, lastStored === 0)) return ok(undefined);
      return err({
        kind: 'conversation/backend-unavailable',
        message: 'conversation changed by another request twice',
      });
    } catch (e) {
      return err({ kind: 'conversation/backend-unavailable', message: errorMessage(e) });
    }
  }

  // false when the condition fails; any other failure throws.
  private async put(
    sessionId: string,
    turns: readonly RecordedTurn[],
    previousTurn: number,
    replaceExpired = false,
  ): Promise<boolean> {
    const now = epochSeconds();
    try {
      await this.client.send(
        new PutCommand({
          TableName: this.config.tableName,
          Item: { sessionId, turns, lastTurn: turns.at(-1)?.turnNumber ?? 0, ttl: now + TTL_SECONDS },
          ...(previousTurn === 0
            ? {
                ConditionExpression: replaceExpired
                  ? 'attribute_not_exists(sessionId) OR ttl <= :now'
                  : 'attribute_not_exists(sessionId)',
                ...(replaceExpired ? { ExpressionAttributeValues: { ':now': now } } : {}),
              }
            : { ConditionExpression: 'lastTurn = :prev', ExpressionAttributeValues: { ':prev': previousTurn } }),
        }),
      );
      return true;
    } catch (e) {
      if (errorName(e) === 'ConditionalCheckFailedException') return false;
      throw e;
    }
  }
}

const toTurn = (value: unknown): RecordedTurn | undefined => {
  const { turnNumber, question, answer, createdAt, sources } = (value ?? {}) as Record<string, unknown>;
  if (
    !Number.isInteger(turnNumber) ||
    typeof question !== 'string' ||
    typeof answer !== 'string' ||
    typeof createdAt !== 'string'
  )
    return undefined;
  const cited = readSources(sources);
  return { turnNumber: turnNumber as number, question, answer, createdAt, ...(cited ? { sources: cited } : {}) };
};

// Malformed sources read as none: a soft fault, never an error.
const readSources = (value: unknown): Passage[] | undefined => {
  if (!Array.isArray(value)) return undefined;
  const out: Passage[] = [];
  for (const item of value) {
    const { key, title, sourceUri, modifiedAt, text } = (item ?? {}) as Record<string, unknown>;
    const optional =
      [key, title, sourceUri].every((v) => v === undefined || typeof v === 'string') &&
      (modifiedAt === undefined || typeof modifiedAt === 'number');
    if (typeof text !== 'string' || !optional) return undefined;
    out.push({
      ...(key !== undefined ? { key: key as string } : {}),
      ...(title !== undefined ? { title: title as string } : {}),
      ...(sourceUri !== undefined ? { sourceUri: sourceUri as string } : {}),
      ...(modifiedAt !== undefined ? { modifiedAt: modifiedAt as number } : {}),
      text,
    });
  }
  return out;
};
