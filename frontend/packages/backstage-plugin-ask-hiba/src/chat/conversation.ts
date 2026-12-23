// The conversation model: the turns a thread shows, and the session the next question continues.
// Pure functions, no React; `useAskHibaConversation` (`hooks.ts`) holds the state.
//
// The server keeps the conversation's memory. The API stores the last turns of a session (6 by default)
// (question and answer text) in its `ConversationTable` for 24 hours after the last turn. This client keeps
// only the session id and what it has already shown, in memory: nothing goes into browser storage,
// so a page reload starts a new conversation.
import type { AskHibaResult } from './types.js';

/** One question and what came back for it: an answer, a refusal or an error. */
export interface AskHibaTurn {
  readonly question: string;
  readonly result: AskHibaResult;
}

/** A thread of turns, and the session id the next question sends back (absent = start fresh). */
export interface AskHibaConversation {
  readonly turns: readonly AskHibaTurn[];
  readonly sessionId?: string;
}

/** A conversation with no turns and no session: what "New conversation" returns to. */
export const NEW_CONVERSATION: AskHibaConversation = { turns: [] };

/**
 * Adds a turn. The session follows the backend:
 * - an answer (a refusal included) carries the session it ended in, and the next question continues
 *   it; an answer with no session clears it, so the next question starts fresh;
 * - an error or a cancellation never reached the conversation's memory, so the session stays.
 */
export const addTurn = (
  conversation: AskHibaConversation,
  question: string,
  result: AskHibaResult,
): AskHibaConversation => {
  const turns = [...conversation.turns, { question, result }];
  const sessionId = result.ok ? result.answer.sessionId : conversation.sessionId;
  return sessionId !== undefined ? { turns, sessionId } : { turns };
};
