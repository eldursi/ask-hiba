// The caps on what a conversation item stores: cited passages per turn, answered turns that keep them,
// bytes for all sources, and bytes for the whole item.
import { describe, it, expect } from 'vitest';
import {
  capTurns,
  toSources,
  MAX_SOURCES_PER_TURN,
  SOURCE_TURNS_KEPT,
  SOURCES_BYTE_BUDGET,
  ITEM_BYTE_BUDGET,
} from './turn-caps.js';
import type { RecordedTurn } from '../interfaces/conversation-store.js';
import type { Passage } from '../../core/entities/entities.js';

const passage = (key: string, text = `text of ${key}`): Passage => ({
  key,
  text,
  title: key,
  sourceUri: `s3://c/${key}`,
  modifiedAt: 1_700_000_000,
});
const turn = (n: number, sources?: Passage[], answer = `a${n}`): RecordedTurn => ({
  turnNumber: n,
  question: `q${n}`,
  answer,
  createdAt: '2026-12-04T10:00:00Z',
  ...(sources ? { sources } : {}),
});
const bytes = (v: unknown) => Buffer.byteLength(JSON.stringify(v));

describe('toSources', () => {
  it('keeps key, title, sourceUri, modifiedAt and text, never the score, at most 5 passages', () => {
    const many = Array.from({ length: 7 }, (_, i) => ({ ...passage(`p${i}`), score: 0.9 }));
    const out = toSources(many);
    expect(out).toHaveLength(MAX_SOURCES_PER_TURN);
    expect(out[0]).toEqual(passage('p0'));
    expect(out[0]).not.toHaveProperty('score');
  });
});

describe('capTurns', () => {
  it('removes trailing sources from the newest turn until the source budget holds', () => {
    const first = passage('first', 'é'.repeat(15_000));
    const second = passage('second', 'é'.repeat(15_000));
    const input = [turn(1, [passage('old')]), turn(2, [first, second])];
    const out = capTurns(input, 's-1');
    expect(out[0]).not.toHaveProperty('sources');
    expect(out[1]!.sources).toEqual([first]);
    expect(bytes(out.flatMap((t) => t.sources ?? []))).toBeLessThanOrEqual(SOURCES_BYTE_BUDGET);
    expect(input[1]!.sources).toEqual([first, second]);
  });

  it('trims the newest sources for the item budget before discarding an older turn', () => {
    const first = passage('first', 'x'.repeat(10_000));
    const second = passage('second', 'x'.repeat(10_000));
    const input = [
      { ...turn(1), question: 'x'.repeat(140_000) },
      { ...turn(2, [first, second]), answer: 'x'.repeat(145_000) },
    ];
    const out = capTurns(input, 's-1');
    expect(out.map((t) => t.turnNumber)).toEqual([1, 2]);
    expect(out[1]!.sources).toEqual([first]);
    expect(bytes({ sessionId: 's-1', turns: out, lastTurn: 2, ttl: 9_999_999_999 })).toBeLessThanOrEqual(
      ITEM_BYTE_BUDGET,
    );
  });

  it('trims the newest sources for the item budget even with only 1 turn', () => {
    const first = passage('first', 'x'.repeat(10_000));
    const second = passage('second', 'x'.repeat(10_000));
    const out = capTurns([{ ...turn(1, [first, second]), answer: 'x'.repeat(285_000) }], 's-1');
    expect(out).toHaveLength(1);
    expect(out[0]!.sources).toEqual([first]);
    expect(bytes({ sessionId: 's-1', turns: out, lastTurn: 1, ttl: 9_999_999_999 })).toBeLessThanOrEqual(
      ITEM_BYTE_BUDGET,
    );
  });

  it('drops all newest sources when the first passage alone exceeds the source budget', () => {
    const out = capTurns([turn(1, [passage('large', 'x'.repeat(SOURCES_BYTE_BUDGET))])], 's-1');
    expect(out[0]).not.toHaveProperty('sources');
    expect(out[0]!.turnNumber).toBe(1);
  });

  it('only the last 3 answered turns keep sources; a refused turn does not count', () => {
    const turns = [1, 2, 3, 4, 5].map((n) => turn(n, [passage(`p${n}`)]));
    const withRefused = [...turns.slice(0, 4), turn(5, undefined, ''), turn(6, [passage('p6')])];
    expect(SOURCE_TURNS_KEPT).toBe(3);
    expect(capTurns(turns, 's-1').map((t) => t.sources?.length ?? 0)).toEqual([0, 0, 1, 1, 1]);
    // answered turns 6, 4, 3 keep sources; 2 and 1 lose them
    expect(capTurns(withRefused, 's-1').map((t) => t.sources?.length ?? 0)).toEqual([0, 0, 1, 1, 0, 1]);
  });

  it('keeps at most 5 passages of a turn', () => {
    const t = turn(
      1,
      Array.from({ length: 8 }, (_, i) => passage(`p${i}`)),
    );
    expect(capTurns([t], 's-1')[0]!.sources).toHaveLength(5);
  });

  it('drops the oldest turn sources first when all sources pass 60,000 bytes (multi-byte text)', () => {
    const big = (k: string) => passage(k, 'é'.repeat(12_000)); // 24,000 bytes each
    const turns = [turn(1, [big('a')]), turn(2, [big('b')]), turn(3, [big('c')])];
    const out = capTurns(turns, 's-1');
    const total = bytes(out.flatMap((t) => t.sources ?? []));
    expect(total).toBeLessThanOrEqual(SOURCES_BYTE_BUDGET);
    expect(out.map((t) => t.sources?.length ?? 0)).toEqual([0, 1, 1]);
  });

  it('keeps the whole item under 300,000 bytes at window 20 with maximum-length multi-byte text', () => {
    const long = '€'.repeat(10_000); // 30,000 bytes
    const turns = Array.from({ length: 20 }, (_, i) => ({
      ...turn(i + 1, [passage(`p${i}`, 'é'.repeat(5_000))]),
      question: long,
      answer: long,
    }));
    const out = capTurns(turns, 's-1');
    expect(bytes(out)).toBeLessThanOrEqual(ITEM_BYTE_BUDGET);
    // the newest turn survives
    expect(out.at(-1)!.turnNumber).toBe(20);
    // sources went before whole turns: some old turn is kept without sources
    expect(out.length).toBeGreaterThan(1);
  });

  it('leaves a small window as it is', () => {
    const turns = [turn(1, [passage('a')]), turn(2)];
    expect(capTurns(turns, 's-1')).toEqual(turns);
  });

  it('counts an answered turn without sources toward the 3 answered turns', () => {
    const turns = [turn(1, [passage('p1')]), turn(2, [passage('p2')]), turn(3), turn(4, [passage('p4')]), turn(5)];
    // answered turns 5, 4, 3 are the 3 kept; turns 1 and 2 lose their sources
    expect(capTurns(turns, 's-1').map((t) => t.sources?.length ?? 0)).toEqual([0, 0, 0, 1, 0]);
  });

  it('measures the whole item written (session id, lastTurn, ttl, turns) against 300,000 bytes', () => {
    const sessionId = 's'.repeat(100);
    const base = Array.from({ length: 4 }, (_, i) => ({ ...turn(i + 1), question: '' }));
    // questions sized so `turns` alone is 50 bytes under the budget
    const fill = Math.floor((ITEM_BYTE_BUDGET - 50 - bytes(base)) / 4);
    const turns = base.map((t) => ({ ...t, question: 'a'.repeat(fill) }));
    const item = (t: RecordedTurn[]) =>
      bytes({ sessionId, turns: t, lastTurn: t.at(-1)!.turnNumber, ttl: 9_999_999_999 });
    expect(bytes(turns)).toBeLessThanOrEqual(ITEM_BYTE_BUDGET);
    expect(item(turns)).toBeGreaterThan(ITEM_BYTE_BUDGET);
    const out = capTurns(turns, sessionId);
    expect(item(out)).toBeLessThanOrEqual(ITEM_BYTE_BUDGET);
    expect(out.length).toBe(3);
  });
});
