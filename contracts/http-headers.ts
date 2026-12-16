// The query API's request header names. 3 sides use them: the query Lambda reads them
// (src/implementations/serving/lambda-handler.ts), the API's CORS allows the session header
// (infra/constructs/query-api-construct.ts), and the Backstage backend plugin sends them
// (frontend/packages/backstage-plugin-rag-backend/src/router.ts, its own workspace, so it repeats the
// literals). Pure: no AWS SDK, no CDK.

// secret-header mode: the header the Backstage backend plugin sets.
export const SHARED_SECRET_HEADER = 'x-rag-shared-secret';

// The session id an earlier answer returned. The Backstage backend plugin forwards it on /query;
// CORS allows it.
export const SESSION_HEADER = 'x-rag-session-id';

// The caller header the Backstage backend plugin sets: a SHA-256 of the signed-in user. Read only
// in secret-header mode, where only the plugin can reach the API, to bind a session to its
// owner. In mode `none` anyone can send it, so it binds nothing there.
export const USER_HEADER = 'x-rag-user';
