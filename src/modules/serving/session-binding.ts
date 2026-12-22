// Session binding: a conversation session belongs to the user who started it.
//
// In API mode `secret-header` only the Backstage backend plugin holds the shared secret, so only it
// can call the API. The plugin sets `x-rag-user` from the signed-in Backstage user. So in that mode
// the edge can trust `x-rag-user` and builds a SessionBinding from it and the shared secret.
//
// The caller then never sees the raw session id. It gets a signed token: the id plus an HMAC
// (a keyed hash only the holder of the key can compute) over the owner and the id. A token signed for
// another owner, a tampered token, a raw id, or a token signed under a replaced secret does not open.
// The turn then starts a new session (the answer continues without it); the audit record counts it.
//
// In mode `none` the API is public and anyone can send any `x-rag-user`, so there is no binding
// and per-user session privacy is impossible there (an accepted risk).
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

export interface SessionBinding {
  // Who asks: the `x-rag-user` value (a SHA-256 of the Backstage user entity ref), or '' when absent.
  readonly owner: string;
  // The shared secret value. The sealing key is derived from it with a fixed label, so the secret
  // itself never signs anything directly.
  readonly secret: string;
}

// '~' is outside the session id alphabet (`[0-9a-zA-Z._:-]`), so the split is unambiguous.
const SEPARATOR = '~';
const KEY_LABEL = 'rag-session-binding-v1';

const seal = (sessionId: string, { owner, secret }: SessionBinding): string => {
  const key = createHmac('sha256', secret).update(KEY_LABEL).digest();
  // JSON keeps the 2 fields apart whatever characters the owner holds.
  return createHmac('sha256', key)
    .update(JSON.stringify([owner, sessionId]))
    .digest('hex');
};

// The token the caller gets back instead of the raw session id.
export const signSession = (sessionId: string, binding: SessionBinding): string => {
  return `${sessionId}${SEPARATOR}${seal(sessionId, binding)}`;
};

// The session id inside a token signed for this owner under this secret; otherwise undefined.
export const openSession = (token: string, binding: SessionBinding): string | undefined => {
  const at = token.lastIndexOf(SEPARATOR);
  if (at <= 0) return undefined;
  const sessionId = token.slice(0, at);
  const given = Buffer.from(token.slice(at + 1), 'utf8');
  const expected = Buffer.from(seal(sessionId, binding), 'utf8');
  return given.length === expected.length && timingSafeEqual(given, expected) ? sessionId : undefined;
};

// The audit value for a session: the lowercase hex SHA-256 of the session id. It groups the turns of
// one conversation, and it cannot be sent back to continue it. Unkeyed on purpose: the Conversation
// mints the id as a random UUID, so it is not a guessable value, and an Owner can hash an id a user reports.
export const sessionHash = (sessionId: string): string => {
  return createHash('sha256').update(sessionId, 'utf8').digest('hex');
};
