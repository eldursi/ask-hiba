// lambda-handler tests: prove the API Gateway event ↔ QueryRequest/QueryResponse mapping on the
// FAKE router graph (zero AWS). There is no IP allowlist.
import { describe, it, expect, vi } from 'vitest';
import { makeApiGatewayHandler, makeFeedbackHandler, type ApiGatewayProxyEvent } from './lambda-handler.js';
import { createFakeRouter } from '../../../tests/support/fake-router.js';
import { FakeAuditLog } from '../fake/fake-audit-log.js';
import { FakeFeedback } from '../fake/fake-feedback.js';
import { FakeCostGuard } from '../fake/fake-cost-guard.js';
import { FakeAnswerGeneration } from '../fake/fake-answer-generation.js';
import { FakeConversationStore } from '../fake/fake-conversation-store.js';
import { FakeGrounding } from '../fake/fake-grounding.js';
import { Router } from '../../modules/router/router.js';
import { Conversation } from '../../modules/conversation/conversation.js';
import { AnswerPolicy } from '../../modules/answering/answer-policy.js';

const NO_ORIGINS = { trustedOrigins: [] };
const LAMBDA_CONTEXT = { getRemainingTimeInMillis: () => 25_000 };

function handlerWith(grounded = true, trustedOrigins: readonly string[] = []) {
  return makeApiGatewayHandler(createFakeRouter({ grounded }), new FakeAuditLog(), { trustedOrigins });
}

function event(body: string | null, headers: Record<string, string> = {}): ApiGatewayProxyEvent {
  return {
    body,
    headers: { 'content-type': 'application/json', ...headers },
    requestContext: { identity: { sourceIp: '10.0.0.1' } },
  };
}

describe('makeApiGatewayHandler (fakes, no AWS calls)', () => {
  it('answers a well-formed query as 200', async () => {
    const res = await handlerWith()(event(JSON.stringify({ text: 'how do services depend on each other?' })), LAMBDA_CONTEXT);
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body).refused).toBe(false);
  });

  // Response v2: the API Gateway request id flows through as the response traceId for log
  // correlation.
  it('echoes the API Gateway request id as the response traceId', async () => {
    const res = await handlerWith()({
      body: JSON.stringify({ text: 'how do services depend on each other?' }),
      headers: { 'content-type': 'application/json' },
      requestContext: { identity: { sourceIp: '10.0.0.1' }, requestId: 'apigw-req-42' },
    }, LAMBDA_CONTEXT);
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body).traceId).toBe('apigw-req-42');
  });

  // The edge keeps 4 s of the Lambda's remaining time for the audit write, so a hung answer path
  // ends in a typed 504 that is still audited.
  it('answers 504 retrieval/timeout and audits it when the answer path outlasts the Lambda deadline', async () => {
    const audit = new FakeAuditLog();
    const hung = new Router({
      conversation: new Conversation(new FakeConversationStore(), 6),
      freshnessCheck: { readIndex: () => new Promise(() => {}) },
      generation: new FakeAnswerGeneration(),
      costGuard: new FakeCostGuard(),
      answerPolicy: new AnswerPolicy(new FakeGrounding()),
    });
    const handler = makeApiGatewayHandler(hung, audit, NO_ORIGINS);
    const res = await handler(event(JSON.stringify({ text: 'how does billing work?' })), { getRemainingTimeInMillis: () => 4_005 });
    expect(res.statusCode).toBe(504);
    expect(JSON.parse(res.body).kind).toBe('retrieval/timeout');
    expect(audit.events).toContainEqual(expect.objectContaining({ outcome: 'error', errorKind: 'retrieval/timeout' }));
  });

  it('rejects a malformed JSON body with 400', async () => {
    const res = await handlerWith()(event('{not json'), LAMBDA_CONTEXT);
    expect(res.statusCode).toBe(400);
  });

  it('rejects a missing text field with 400', async () => {
    const res = await handlerWith()(event(JSON.stringify({ text: '   ' })), LAMBDA_CONTEXT);
    expect(res.statusCode).toBe(400);
  });

  // The API has no idempotency key. A request with only `text` is served, and its audit
  // record has no such field; a caller that still sends the old header or field is served too.
  it('serves a request with only text and writes an audit record without an idempotency key', async () => {
    const audit = new FakeAuditLog();
    const handler = makeApiGatewayHandler(createFakeRouter({ grounded: true }), audit, NO_ORIGINS);
    const res = await handler({
      body: JSON.stringify({ text: 'how do services depend on each other?' }),
      headers: { 'content-type': 'application/json' },
      requestContext: { identity: { sourceIp: '10.0.0.1' }, requestId: 'apigw-req-7' },
    }, LAMBDA_CONTEXT);
    expect(res.statusCode).toBe(200);
    expect(audit.events).toHaveLength(1);
    expect(audit.events[0]).not.toHaveProperty('idempotencyKey');
    expect(audit.events[0].traceId).toBe('apigw-req-7');
  });

  it('ignores an old x-idempotency-key header and idempotencyKey field', async () => {
    const audit = new FakeAuditLog();
    const handler = makeApiGatewayHandler(createFakeRouter({ grounded: true }), audit, NO_ORIGINS);
    const res = await handler(event(JSON.stringify({ text: 'how do services depend on each other?', idempotencyKey: 'old' }), { 'x-idempotency-key': 'k1' }), LAMBDA_CONTEXT);
    expect(res.statusCode).toBe(200);
    expect(audit.events[0]).not.toHaveProperty('idempotencyKey');
  });

  it('allows a configured browser origin and mirrors it on the response', async () => {
    const res = await handlerWith(true, ['https://backstage.example.test'])(
      event(JSON.stringify({ text: 'how do services depend on each other?' }), {
        origin: 'https://backstage.example.test',
      }),
    LAMBDA_CONTEXT,
    );
    expect(res.statusCode).toBe(200);
    expect(res.headers['access-control-allow-origin']).toBe('https://backstage.example.test');
    expect(res.headers.vary).toBe('Origin');
  });

  it('rejects an untrusted browser origin before query work and records the rejection', async () => {
    const audit = new FakeAuditLog();
    const handler = makeApiGatewayHandler(createFakeRouter({}), audit, {
      trustedOrigins: ['https://backstage.example.test'],
    });
    const res = await handler(
      event(JSON.stringify({ text: 'how do services depend on each other?' }), {
        origin: 'https://untrusted.example.test',
      }),
    LAMBDA_CONTEXT,
    );
    expect(res.statusCode).toBe(403);
    expect(JSON.parse(res.body).kind).toBe('request/disallowed-origin');
    expect(audit.events).toHaveLength(1);
    expect(audit.events[0]).toMatchObject({ outcome: 'rejected', note: 'disallowed origin' });
  });

  it('permits an originless Backstage server-side proxy request', async () => {
    const res = await handlerWith(true, ['https://backstage.example.test'])(
      event(JSON.stringify({ text: 'how do services depend on each other?' })),
    LAMBDA_CONTEXT,
    );
    expect(res.statusCode).toBe(200);
  });

  it('rejects a browser origin equal to the API host when it is not in the allowlist', async () => {
    const res = await handlerWith()(
      event(JSON.stringify({ text: 'how do services depend on each other?' }), {
        origin: 'https://api.example.test',
        host: 'api.example.test',
      }),
    LAMBDA_CONTEXT,
    );
    expect(res.statusCode).toBe(403);
    expect(JSON.parse(res.body).kind).toBe('request/disallowed-origin');
  });

  it('rejects a non-JSON content type before query work', async () => {
    const res = await handlerWith()(event(JSON.stringify({ text: 'a real question' }), {
      'content-type': 'text/plain',
    }), LAMBDA_CONTEXT);
    expect(res.statusCode).toBe(415);
    expect(JSON.parse(res.body).kind).toBe('request/unsupported-media-type');
  });

  // A JSON body of literal "null" is valid JSON but not an object - must 400, not 500.
  it('returns 400 (not 500) for a JSON null body', async () => {
    const res = await handlerWith()(event('null'), LAMBDA_CONTEXT);
    expect(res.statusCode).toBe(400);
  });

  // A base64-encoded body (API Gateway binary handling) is decoded before parsing.
  it('decodes a base64-encoded body', async () => {
    const body = Buffer.from(JSON.stringify({ text: 'how do services depend on each other?' })).toString('base64');
    const res = await handlerWith()({ body, isBase64Encoded: true, headers: { 'content-type': 'application/json' }, requestContext: { identity: { sourceIp: '10.0.0.1' } } }, LAMBDA_CONTEXT);
    expect(res.statusCode).toBe(200);
  });

  // Oversized text is rejected at the edge as 400, not passed through to a paid model call.
  it('rejects text over the max length with 400', async () => {
    const res = await handlerWith()(event(JSON.stringify({ text: 'x'.repeat(5000) })), LAMBDA_CONTEXT);
    expect(res.statusCode).toBe(400);
  });

  // M9: a request rejected at the edge is still audit-logged, with outcome 'rejected'
  // and the source IP, so probing is still visible.
  it('audit-logs a malformed request as rejected', async () => {
    const audit = new FakeAuditLog();
    const handler = makeApiGatewayHandler(createFakeRouter({}), audit, NO_ORIGINS);
    const res = await handler(event('{not json'), LAMBDA_CONTEXT);
    expect(res.statusCode).toBe(400);
    expect(audit.events).toHaveLength(1);
    expect(audit.events[0].outcome).toBe('rejected');
    expect(audit.events[0].sourceIp).toBe('10.0.0.1');
  });

  // Best-effort: an audit failure on a rejected request must NOT turn the 400 into a 500
  // (that would let malformed-request floods amplify into an outage).
  it('still returns 400 (not 500) if auditing a rejected request fails', async () => {
    const handler = makeApiGatewayHandler(createFakeRouter({}), new FakeAuditLog(true), NO_ORIGINS);
    const res = await handler(event(JSON.stringify({ text: '   ' })), LAMBDA_CONTEXT);
    expect(res.statusCode).toBe(400);
  });

  // Best effort must not mean invisible. A failed rejected-request audit write
  // logs one `audit-delivery-failed` line, which a metric filter on the query Lambda logs counts.
  it('logs audit-delivery-failed when auditing a rejected request fails', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const handler = makeApiGatewayHandler(createFakeRouter({}), new FakeAuditLog(true), NO_ORIGINS);
      await handler(event('{not json'), LAMBDA_CONTEXT);
      expect(logged).toHaveBeenCalledTimes(1);
      expect(String(logged.mock.calls[0]![0])).toContain('audit-delivery-failed');
    } finally {
      logged.mockRestore();
    }
  });

  // Review M10: the request-refused path (an answered query whose audit write fails) must log the same
  // marker, or the audit-failure alarm misses the case that withholds answers.
  it('logs audit-delivery-failed when the audit write of an answered query fails (the request is refused)', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const handler = makeApiGatewayHandler(createFakeRouter({}), new FakeAuditLog(true), NO_ORIGINS);
      const res = await handler(event(JSON.stringify({ text: 'how do services depend on each other?' })), LAMBDA_CONTEXT);
      expect(res.statusCode).toBeGreaterThanOrEqual(500);
      expect(logged.mock.calls.some((call) => String(call[0]).includes('audit-delivery-failed'))).toBe(true);
    } finally {
      logged.mockRestore();
    }
  });

  it('logs no audit-delivery failure when the rejected-request audit is written', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      await makeApiGatewayHandler(createFakeRouter({}), new FakeAuditLog(), NO_ORIGINS)(event('{not json'), LAMBDA_CONTEXT);
      expect(logged).not.toHaveBeenCalled();
    } finally {
      logged.mockRestore();
    }
  });

  it('still returns 400 if the audit write for a rejected request throws', async () => {
    const throwing = { recordQuery: async () => { throw new Error('sink down'); } };
    const handler = makeApiGatewayHandler(createFakeRouter({}), throwing, NO_ORIGINS);
    const res = await handler(event('{not json'), LAMBDA_CONTEXT);
    expect(res.statusCode).toBe(400);
  });

  it('passes a feedback category from the JSON body to the store', async () => {
    const feedback = new FakeFeedback();
    const handler = makeFeedbackHandler(feedback, NO_ORIGINS);
    const res = await handler(event(JSON.stringify({ traceId: 'trace-1', verdict: 'down', category: 'missing-source' })));
    expect(res.statusCode).toBe(200);
    expect(feedback.recorded[0]).toMatchObject({ verdict: 'down', category: 'missing-source' });
  });

  it.each([['"wrong"'], ['5'], ['null']])('400s a feedback category of %s without writing', async (category) => {
    const feedback = new FakeFeedback();
    const handler = makeFeedbackHandler(feedback, NO_ORIGINS);
    const res = await handler(event(`{"traceId":"trace-1","verdict":"down","category":${category}}`));
    expect(res.statusCode).toBe(400);
    expect(feedback.recorded).toHaveLength(0);
  });

  it('rejects an untrusted browser origin before writing feedback', async () => {
    const feedback = new FakeFeedback();
    const handler = makeFeedbackHandler(feedback, { trustedOrigins: ['https://backstage.example.test'] });
    const res = await handler(event(JSON.stringify({ traceId: 'trace-1', verdict: 'up' }), {
      origin: 'https://untrusted.example.test',
    }));
    expect(res.statusCode).toBe(403);
    expect(feedback.recorded).toHaveLength(0);
  });
});

// secret-header mode: the API accepts a request only when x-rag-shared-secret equals
// the deployed secret. A missing or wrong header is a 403 BEFORE the cost guard, so an anonymous
// caller cannot spend the org-wide cap, and it is audited best effort like other edge rejects.
describe('secret-header API protection', () => {
  const SECRET = 's3cret-value-from-secrets-manager';
  const sharedSecret = async () => SECRET;
  const question = JSON.stringify({ text: 'how do services depend on each other?' });

  function guarded(audit = new FakeAuditLog()) {
    return makeApiGatewayHandler(createFakeRouter({}), audit, { trustedOrigins: [] }, sharedSecret);
  }

  it.each([
    ['without the header', {}],
    ['with a wrong header', { 'x-rag-shared-secret': 'guess' }],
    ['with an empty header', { 'x-rag-shared-secret': '' }],
    // The header was renamed in 1 step, with no compatibility read: the old name is refused.
    ['with the right secret under the old header name', { 'x-rag-proxy-secret': SECRET }],
  ])('rejects a query %s with 403 request/forbidden, audited, before the cost guard', async (_name, headers) => {
    const spent = vi.spyOn(FakeCostGuard.prototype, 'authorizeAnswer');
    try {
      const audit = new FakeAuditLog();
      const res = await guarded(audit)(event(question, headers), LAMBDA_CONTEXT);
      expect(res.statusCode).toBe(403);
      expect(JSON.parse(res.body).kind).toBe('request/forbidden');
      expect(spent).not.toHaveBeenCalled();
      expect(audit.events).toHaveLength(1);
      expect(audit.events[0]).toMatchObject({ outcome: 'rejected', note: 'missing or wrong shared secret' });
    } finally {
      spent.mockRestore();
    }
  });

  it('answers a query that carries the right header (any case)', async () => {
    const spent = vi.spyOn(FakeCostGuard.prototype, 'authorizeAnswer');
    try {
      const res = await guarded()(event(question, { 'X-Rag-Shared-Secret': SECRET }), LAMBDA_CONTEXT);
      expect(res.statusCode).toBe(200);
      expect(spent).toHaveBeenCalled();
    } finally {
      spent.mockRestore();
    }
  });

  it('rejects feedback without the right header and writes nothing', async () => {
    const feedback = new FakeFeedback();
    const handler = makeFeedbackHandler(feedback, { trustedOrigins: [] }, sharedSecret);
    const body = JSON.stringify({ traceId: 'trace-1', verdict: 'up' });
    const res = await handler(event(body, { 'x-rag-shared-secret': 'guess' }));
    expect(res.statusCode).toBe(403);
    expect(JSON.parse(res.body).kind).toBe('request/forbidden');
    expect(feedback.recorded).toHaveLength(0);
    expect((await handler(event(body, { 'x-rag-shared-secret': SECRET }))).statusCode).toBe(200);
  });
});

// The caller continues a conversation with the `x-rag-session-id` header. The
// edge only carries it to the Router; a bad value is never a 4xx or a 5xx.
describe('x-rag-session-id, the conversation header', () => {
  async function sessionSeenBy(headers: Record<string, string>): Promise<{ status: number; sessionId: string | undefined }> {
    const router = createFakeRouter();
    const run = vi.spyOn(router, 'run');
    const res = await makeApiGatewayHandler(router, new FakeAuditLog(), NO_ORIGINS)(
      event(JSON.stringify({ text: 'and for production?' }), headers),
      LAMBDA_CONTEXT,
    );
    return { status: res.statusCode, sessionId: run.mock.calls[0]?.[0].sessionId };
  }

  it('carries the header, trimmed and in any case, to the answer path', async () => {
    expect(await sessionSeenBy({ 'X-Rag-Session-Id': ' sess-1 ' })).toEqual({ status: 200, sessionId: 'sess-1' });
  });

  it('treats an empty header as no session', async () => {
    expect(await sessionSeenBy({ 'x-rag-session-id': '   ' })).toEqual({ status: 200, sessionId: undefined });
  });

  it('still answers 200 for a malformed value: the engine starts a new session', async () => {
    expect((await sessionSeenBy({ 'x-rag-session-id': 'not a valid id!' })).status).toBe(200);
  });
});

// In mode `secret-header` only the Backstage plugin can call the API, so
// its `x-rag-user` names the signed-in user and the edge binds the session to it. In mode `none`
// anyone can send any `x-rag-user`, so there is no binding: per-user session privacy is impossible.
describe('the session is bound to x-rag-user in mode secret-header', () => {
  const SECRET = 'the-shared-secret';

  // A fake pipeline whose every turn ends in the Bedrock session 'sess-1'.
  function sessionRouter() {
    const router = createFakeRouter();
    const original = router.run.bind(router);
    const run = vi
      .spyOn(router, 'run')
      .mockImplementation(async (question, signal) => ({ ...(await original(question, signal)), session: { id: 'sess-1', restarted: false } }));
    return { router, run };
  }

  function ask(handler: ReturnType<typeof makeApiGatewayHandler>, headers: Record<string, string>) {
    return handler(event(JSON.stringify({ text: 'and for production?' }), headers), LAMBDA_CONTEXT);
  }

  it("continues the owner's session and starts a new one for another user's token (200, counted in the audit record)", async () => {
    const { router, run } = sessionRouter();
    const audit = new FakeAuditLog();
    const handler = makeApiGatewayHandler(router, audit, NO_ORIGINS, async () => SECRET);
    const auth = { 'x-rag-shared-secret': SECRET };

    const first = await ask(handler, { ...auth, 'x-rag-user': 'alice-hash' });
    const token = JSON.parse(first.body).sessionId as string;
    expect(token).not.toBe('sess-1');

    await ask(handler, { ...auth, 'x-rag-user': 'alice-hash', 'x-rag-session-id': token });
    expect(run.mock.calls[1]?.[0].sessionId).toBe('sess-1');

    const stolen = await ask(handler, { ...auth, 'x-rag-user': 'bob-hash', 'x-rag-session-id': token });
    expect(stolen.statusCode).toBe(200);
    expect(run.mock.calls[2]?.[0].sessionId).toBeUndefined();
    expect(audit.events[2]).toMatchObject({ sessionOwnerMismatch: true, sessionRestarted: true });
  });

  it('in mode none the raw Bedrock id goes back and comes in unbound (accepted risk)', async () => {
    const { router, run } = sessionRouter();
    const handler = makeApiGatewayHandler(router, new FakeAuditLog(), NO_ORIGINS);

    const first = await ask(handler, { 'x-rag-user': 'alice-hash' });
    expect(JSON.parse(first.body).sessionId).toBe('sess-1');
    await ask(handler, { 'x-rag-user': 'bob-hash', 'x-rag-session-id': 'sess-1' });
    expect(run.mock.calls[1]?.[0].sessionId).toBe('sess-1');
  });
});
