// ConversationStore: the latest turns of a conversation on the Converse path, which has no
// session of its own. 1 window of turns per session. A failure is a typed error the Conversation module (src/modules/conversation) turns into a soft fault: a new session, or
// an answer whose turn was not saved.
import type { Result } from '../../core/result/result.js';
import type { ConversationStoreError } from '../../core/errors/errors.js';
import type { Passage } from '../../core/entities/entities.js';

// One question and its final answer text, including citation markers;
// '' when the turn was refused or blocked.
export interface Turn {
  readonly question: string;
  readonly answer: string;
  readonly createdAt: string; // ISO 8601
  // The passages the answer cited, capped (modules/conversation/turn-caps.ts). Absent for a refused
  // turn, an older turn and a turn written before this field.
  readonly sources?: readonly Passage[];
}

// A stored turn and its 1-based number in the session, so the next turn takes the next number.
export interface RecordedTurn extends Turn {
  readonly turnNumber: number;
}

export interface ConversationStore {
  // The stored window of the session, oldest first. An unknown or expired session is an empty list.
  recent(sessionId: string): Promise<Result<readonly RecordedTurn[], ConversationStoreError>>;
  // Replaces the session's window with `turns` (oldest first, at most the window setting). The last turn is
  // the new one. If another request saved a turn since the caller read, the store re-reads and appends
  // the new turn after the stored ones under the next number.
  save(sessionId: string, turns: readonly RecordedTurn[]): Promise<Result<void, ConversationStoreError>>;
}
