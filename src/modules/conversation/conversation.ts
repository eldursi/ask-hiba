// Conversation (GLOSSARY): the Questions and Answers of 1 chat thread, over the ConversationStore port.
// The AnswerPath opens it before generation and records the turn after the Answer policy, so the store
// keeps only text the Answer policy let through: a refusal, a blocked turn or an Answer policy error is stored
// with an empty answer, which is never sent to the model again. A session fault never errors: a
// failed read starts a new session with a step; a failed save comes back as `saveFailed`.
import { randomUUID } from 'node:crypto';
import type { Answer, Passage, Session, Step } from '../../core/entities/entities.js';
import type { Result } from '../../core/result/result.js';
import type { ConversationStore, RecordedTurn, Turn } from '../interfaces/conversation-store.js';
import { capTurns, toSources } from './turn-caps.js';

// A session id this module continues: 2 to 100 characters of `[0-9a-zA-Z._:-]` (the ids it mints and accepts). Any other id starts a new session.
const SESSION_ID = /^[0-9a-zA-Z._:-]{2,100}$/;

interface OpenConversation extends Session {
  // The earlier answered turns, oldest first: what generation may show the model.
  readonly history: readonly Turn[];
  // `session-read-failed` when the read failed; else empty.
  readonly steps: readonly Step[];
  // The stored window, refused turns included: `record` appends to it.
  readonly turns: readonly RecordedTurn[];
}

export class Conversation {
  constructor(
    private readonly store: ConversationStore,
    // How many of the latest turns the session keeps: setting conversationWindowTurns.
    private readonly windowTurns: number,
  ) {}

  // A well-formed id with stored turns continues. Anything else is a new session, restarted when the
  // caller sent an id. A failed read is a new session too, with a step.
  async open(sessionId?: string): Promise<OpenConversation> {
    const steps: Step[] = [];
    if (sessionId !== undefined && SESSION_ID.test(sessionId)) {
      const read = await this.store.recent(sessionId);
      if (read.ok && read.value.length > 0) {
        return {
          id: sessionId,
          restarted: false,
          history: read.value.filter((t) => t.answer !== ''),
          steps,
          turns: read.value,
        };
      }
      if (!read.ok) steps.push({ step: 0, type: 'session-read-failed' });
    }
    return { id: randomUUID(), restarted: sessionId !== undefined, history: [], steps, turns: [] };
  }

  // Saves the turn after the Answer policy: the answer text and its cited passages when answered, ''
  // and none otherwise. The store keeps 1 window per session, the last `windowTurns` turns, written
  // whole, with the caps of `capTurns`.
  async record(
    opened: OpenConversation,
    question: string,
    result: Result<Answer, unknown>,
    cited: readonly Passage[] = [],
  ): Promise<{ readonly saveFailed: boolean }> {
    const answered = result.ok && !result.value.refused;
    const answer = answered ? result.value.text : '';
    const sources = answered && cited.length > 0 ? { sources: toSources(cited) } : {};
    const turn: RecordedTurn = {
      turnNumber: (opened.turns.at(-1)?.turnNumber ?? 0) + 1,
      question,
      answer,
      createdAt: new Date().toISOString(),
      ...sources,
    };
    const saved = await this.store.save(
      opened.id,
      capTurns([...opened.turns, turn].slice(-this.windowTurns), opened.id),
    );
    return { saveFailed: !saved.ok };
  }
}
