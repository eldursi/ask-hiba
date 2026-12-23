// The query API's request header names. 3 sides use them: the query Lambda reads them
// (src/implementations/serving/lambda-handler.ts), the API's CORS allows the session header
// (infra/constructs/query-api-construct.ts), and the Backstage backend plugin sends them
// (frontend/packages/backstage-plugin-ask-hiba-backend/src/router.ts, its own workspace, so it repeats the
// literals). Pure: no AWS SDK, no CDK.

// The session id an earlier answer returned. The Backstage backend plugin forwards it on /query;
// CORS allows it.
export const SESSION_HEADER = 'x-ask-hiba-session-id';
