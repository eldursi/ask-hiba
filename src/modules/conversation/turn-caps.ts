// Caps on what a conversation item stores and what a follow-up prompt carries. All limits live here.
import type { Passage } from '../../core/entities/entities.js';
import type { RecordedTurn } from '../interfaces/conversation-store.js';

// Most cited passages kept per turn: a prompt holds at most 20 passages, so 5 keep the main ones.
export const MAX_SOURCES_PER_TURN = 5;
// Answered turns that keep sources: older turns keep question and answer only.
export const SOURCE_TURNS_KEPT = 3;
// UTF-8 bytes for all stored sources: 1 item is far below the DynamoDB limit of 409,600 bytes.
export const SOURCES_BYTE_BUDGET = 60_000;
// UTF-8 bytes for the whole item as written: a margin under the DynamoDB limit of 409,600 bytes.
export const ITEM_BYTE_BUDGET = 300_000;
// Earlier passages added to a follow-up prompt: a small extra input cost (with a reranker, 20 + 5).
export const MAX_HISTORY_PASSAGES = 5;

const bytes = (value: unknown): number => Buffer.byteLength(JSON.stringify(value));

// The stored form of a turn's cited passages: no score, at most MAX_SOURCES_PER_TURN.
export const toSources = (passages: readonly Passage[]): Passage[] => {
  return passages.slice(0, MAX_SOURCES_PER_TURN).map(({ key, title, sourceUri, modifiedAt, text }) => ({
    ...(key !== undefined ? { key } : {}),
    ...(title !== undefined ? { title } : {}),
    ...(sourceUri !== undefined ? { sourceUri } : {}),
    ...(modifiedAt !== undefined ? { modifiedAt } : {}),
    text,
  }));
};

const withoutSources = (turn: RecordedTurn): RecordedTurn => {
  const { sources: _sources, ...rest } = turn;
  return rest;
};

// Applies every cap to a window of turns, oldest first. The newest turn always stays.
// `sessionId` is part of the item the store writes, so the item budget counts it.
export const capTurns = (turns: readonly RecordedTurn[], sessionId: string): RecordedTurn[] => {
  let answered = 0;
  const capped = [...turns]
    .reverse()
    .map((t) => {
      if (t.answer !== '') answered += 1;
      if (!t.sources) return t;
      return t.answer !== '' && answered <= SOURCE_TURNS_KEPT
        ? { ...t, sources: toSources(t.sources) }
        : withoutSources(t);
    })
    .reverse();
  // The item as the store writes it: session id, turns, last turn number, TTL (10 digits).
  const itemBytes = (): number =>
    bytes({ sessionId, turns: capped, lastTurn: capped.at(-1)?.turnNumber ?? 0, ttl: 9_999_999_999 });
  const drop = (): boolean => {
    const i = capped.findIndex((t) => t.sources !== undefined);
    if (i < 0) return false;
    const turn = capped[i]!;
    // Older turns lose all sources first; the newest keeps the leading passages that fit.
    capped[i] =
      i === capped.length - 1 && turn.sources!.length > 1
        ? { ...turn, sources: turn.sources!.slice(0, -1) }
        : withoutSources(turn);
    return true;
  };
  while (bytes(capped.flatMap((t) => t.sources ?? [])) > SOURCES_BYTE_BUDGET && drop());
  while (itemBytes() > ITEM_BYTE_BUDGET) {
    if (!drop()) {
      if (capped.length <= 1) break;
      capped.shift();
    }
  }
  return capped;
};
