// The conversation model: which session the next question continues, and the
// turns the thread shows.
import { describe, expect, it } from 'vitest';
import { NEW_CONVERSATION, addTurn } from '../../src/chat/conversation.js';
import type { AskHibaAnswer, AskHibaResult } from '../../src/chat/types.js';

const answer = (over: Partial<AskHibaAnswer> = {}): AskHibaResult => ({
  ok: true,
  answer: {
    answer: 'Deploys freeze on Friday.',
    citations: [],
    refused: false,
    traceId: 't-1',
    ...over,
  },
});
const failure = (kind: 'cost/over-cap' | 'cancelled'): AskHibaResult => ({
  ok: false,
  status: kind === 'cancelled' ? 0 : 429,
  error: { error: 'x', kind },
});

describe('the conversation model', () => {
  it('adds each question with its result, in order', () => {
    const first = addTurn(NEW_CONVERSATION, 'when is the freeze?', answer({ sessionId: 's-1' }));
    const second = addTurn(first, 'and for production?', answer({ sessionId: 's-1', traceId: 't-2' }));
    expect(second.turns.map((t) => t.question)).toEqual(['when is the freeze?', 'and for production?']);
    expect(first.turns).toHaveLength(1); // the earlier value is not changed
  });

  it('continues the session the last answer ended in', () => {
    const conversation = addTurn(NEW_CONVERSATION, 'q', answer({ sessionId: 's-1' }));
    expect(conversation.sessionId).toBe('s-1');
    expect(addTurn(conversation, 'q2', answer({ sessionId: 's-2' })).sessionId).toBe('s-2');
  });

  it('a refusal keeps the conversation going with its session', () => {
    expect(addTurn(NEW_CONVERSATION, 'q', answer({ refused: true, sessionId: 's-1' })).sessionId).toBe('s-1');
  });

  it('an answer without a session ends the memory: the next question starts fresh', () => {
    const conversation = addTurn(NEW_CONVERSATION, 'q', answer({ sessionId: 's-1' }));
    expect(addTurn(conversation, 'q2', answer()).sessionId).toBeUndefined();
  });

  it('an error or a cancellation keeps the session, so the next question still continues it', () => {
    const conversation = addTurn(NEW_CONVERSATION, 'q', answer({ sessionId: 's-1' }));
    expect(addTurn(conversation, 'q2', failure('cost/over-cap')).sessionId).toBe('s-1');
    expect(addTurn(conversation, 'q2', failure('cancelled')).sessionId).toBe('s-1');
  });
});
