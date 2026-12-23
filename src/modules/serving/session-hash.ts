import { createHash } from 'node:crypto';

// The audit value for a session: the lowercase hex SHA-256 of the session id. It groups the turns of
// one conversation, and it cannot be sent back to continue it. Unkeyed on purpose: the Conversation
// mints the id as a random UUID, so it is not a guessable value, and an Owner can hash an id a user reports.
export const sessionHash = (sessionId: string): string => {
  return createHash('sha256').update(sessionId, 'utf8').digest('hex');
};
