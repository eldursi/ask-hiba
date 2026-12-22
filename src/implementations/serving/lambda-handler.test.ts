// lambda-handler tests: prove the API Gateway event ↔ QueryRequest/QueryResponse mapping on the
// FAKE answer path graph (zero AWS). There is no IP allowlist.
import { describe, it, expect, vi } from 'vitest';
import { makeQueryHandler, makeFeedbackHandler, type ApiGatewayProxyEvent } from './lambda-handler.js';
import { createFakeAnswerPath } from '../../../tests/support/fake-answer-path.js';
import { FakeAuditLog } from '../fake/fake-audit-log.js';
import { FakeFeedback } from '../fake/fake-feedback.js';
import { FakeCostGuard } from '../fake/fake-cost-guard.js';
import { FakeAnswerGeneration } from '../fake/fake-answer-generation.js';
import { FakeConversationStore } from '../fake/fake-conversation-store.js';
import { FakeGrounding } from '../fake/fake-grounding.js';
import { AnswerPath } from '../../modules/answer-path/answer-path.js';
import { Conversation } from '../../modules/conversation/conversation.js';
import { AnswerPolicy } from '../../modules/answering/answer-policy.js';
import { ConverseGeneration } from '../bedrock/converse-generation.js';
import { hybridRetriever } from '../s3vectors/hybrid-retrieval.js';
import { deadlineAwareClient } from '../request-deadline.js';
import { ConverseCommand, InvokeModelCommand } from '@aws-sdk/client-bedrock-runtime';
import { EMBEDDING_DIMENSIONS } from '../../../contracts/runtime-constants.js';

const NO_ORIGINS = { trustedOrigins: [] };
const LAMBDA_CONTEXT = { getRemainingTimeInMillis: () => 25_000 };

const handlerWith = (grounded = true, trustedOrigins: readonly string[] = []) => {
  return makeQueryHandler(createFakeAnswerPath({ grounded }), new FakeAuditLog(), { trustedOrigins });
};

const event = (body: string | null, headers: Record<string, string> = {}): ApiGatewayProxyEvent => {
  return {
    body,
    headers: { 'content-type': 'application/json', ...headers },
    requestContext: { identity: { sourceIp: '10.0.0.1' } },
  };
};

describe('makeQueryHandler (fakes, no AWS calls)', () => {
  it('answers a well-formed query as 200', async () => {
    const res = await handlerWith()(
      event(JSON.stringify({ text: 'how do services depend on each other?' })),
      LAMBDA_CONTEXT,
    );
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body).refused).toBe(false);
  });

  // Response v2: the API Gateway request id flows through as the response traceId for log
  // correlation.
  it('echoes the API Gateway request id as the response traceId', async () => {
    const res = await handlerWith()(
      {
        body: JSON.stringify({ text: 'how do services depend on each other?' }),
        headers: { 'content-type': 'application/json' },
        requestContext: { identity: { sourceIp: '10.0.0.1' }, requestId: 'apigw-req-42' },
      },
      LAMBDA_CONTEXT,
    );
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body).traceId).toBe('apigw-req-42');
  });

  // The edge keeps 4 s of the Lambda's remaining time for the audit write, so a hung answer path
  // ends in a typed 504 that is still audited.
  it('answers 504 answering/timeout and audits it when the answer path outlasts the Lambda deadline', async () => {
    const audit = new FakeAuditLog();
    const hung = new AnswerPath({
      conversation: new Conversation(new FakeConversationStore(), 6),
      freshnessCheck: { readIndex: () => new Promise(() => {}) },
      generation: new FakeAnswerGeneration(),
      costGuard: new FakeCostGuard(),
      answerPolicy: new AnswerPolicy(new FakeGrounding()),
    });
    const handler = makeQueryHandler(hung, audit, NO_ORIGINS);
    const res = await handler(event(JSON.stringify({ text: 'how does billing work?' })), {
      getRemainingTimeInMillis: () => 4_005,
    });
    expect(res.statusCode).toBe(504);
    expect(JSON.parse(res.body).kind).toBe('answering/timeout');
    expect(audit.events).toContainEqual(expect.objectContaining({ outcome: 'error', errorKind: 'answering/timeout' }));
  });

  // The deadline reaches the SDK: the call the answer path is waiting on gets the abort signal, the
  // reply is the typed 504, and the audit record is still written.
  it.each(['embedding', 'converse'] as const)(
    'aborts the in-flight SDK %s call at the deadline, answers 504 and audits it',
    async (hangsOn) => {
      let aborted = false;
      const hang = (signal?: AbortSignal) =>
        new Promise<never>((_, reject) => {
          signal?.addEventListener(
            'abort',
            () => {
              aborted = true;
              reject(new Error('aborted'));
            },
            { once: true },
          );
        });
      const bedrock = deadlineAwareClient({
        async send(command, options) {
          if (command instanceof InvokeModelCommand) {
            if (hangsOn === 'embedding') return hang(options?.abortSignal);
            return {
              body: new TextEncoder().encode(JSON.stringify({ embedding: Array(EMBEDDING_DIMENSIONS).fill(0.1) })),
            };
          }
          if (command instanceof ConverseCommand) return hang(options?.abortSignal);
          throw new Error('unexpected command');
        },
      });
      const vectors = deadlineAwareClient({
        async send() {
          return {
            vectors: [{ key: 'k', scores: { fused: 1 }, metadata: { AMAZON_BEDROCK_TEXT: 'text', source: 'gitlab' } }],
          };
        },
      });
      const retriever = hybridRetriever(bedrock, vectors, {
        indexArn: 'arn:aws:s3vectors:eu-west-1:111122223333:bucket/vb/index/ix',
        embeddingModelArn: 'arn:aws:bedrock:eu-west-1::foundation-model/amazon.titan-embed-text-v2:0',
        numberOfResults: 5,
        suppressDeprecated: false,
      });
      const audit = new FakeAuditLog();
      const answerPath = new AnswerPath({
        conversation: new Conversation(new FakeConversationStore(), 6),
        freshnessCheck: { readIndex: async () => ({ index: { updatedAt: null, stale: false, partial: false } }) },
        generation: new ConverseGeneration(bedrock, {
          inputOutputGuardrail: { guardrailId: 'g', guardrailVersion: '1' },
          modelArn: 'arn:aws:bedrock:eu-west-1:111122223333:inference-profile/eu.test-model',
          retriever,
          passagesToModel: 5,
        }),
        costGuard: new FakeCostGuard(),
        answerPolicy: new AnswerPolicy(new FakeGrounding()),
      });
      const handler = makeQueryHandler(answerPath, audit, NO_ORIGINS);
      const res = await handler(event(JSON.stringify({ text: 'how does billing work?' })), {
        getRemainingTimeInMillis: () => 4_050,
      });
      expect(res.statusCode).toBe(504);
      expect(JSON.parse(res.body).kind).toBe('answering/timeout');
      await vi.waitFor(() => expect(aborted).toBe(true));
      expect(audit.events).toContainEqual(
        expect.objectContaining({ outcome: 'error', errorKind: 'answering/timeout' }),
      );
    },
  );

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
    const handler = makeQueryHandler(createFakeAnswerPath({}), audit, {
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

  it('permits an originless Backstage backend plugin request', async () => {
    const res = await handlerWith(true, ['https://backstage.example.test'])(
      event(JSON.stringify({ text: 'how do services depend on each other?' })),
      LAMBDA_CONTEXT,
    );
    expect(res.statusCode).toBe(200);
  });

  it('rejects a non-JSON content type before query work', async () => {
    const res = await handlerWith()(
      event(JSON.stringify({ text: 'a real question' }), {
        'content-type': 'text/plain',
      }),
      LAMBDA_CONTEXT,
    );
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
    const res = await handlerWith()(
      {
        body,
        isBase64Encoded: true,
        headers: { 'content-type': 'application/json' },
        requestContext: { identity: { sourceIp: '10.0.0.1' } },
      },
      LAMBDA_CONTEXT,
    );
    expect(res.statusCode).toBe(200);
  });

  // A request rejected at the edge is still audit-logged, with outcome 'rejected'
  // and the source IP, so probing is still visible.
  it('audit-logs a malformed request as rejected', async () => {
    const audit = new FakeAuditLog();
    const handler = makeQueryHandler(createFakeAnswerPath({}), audit, NO_ORIGINS);
    const res = await handler(event('{not json'), LAMBDA_CONTEXT);
    expect(res.statusCode).toBe(400);
    expect(audit.events).toHaveLength(1);
    expect(audit.events[0].outcome).toBe('rejected');
    expect(audit.events[0].sourceIp).toBe('10.0.0.1');
  });

  // Best-effort: an audit failure on a rejected request must NOT turn the 400 into a 500
  // (that would let malformed-request floods amplify into an outage).
  it.each([
    ['fails', new FakeAuditLog(true)],
    [
      'throws',
      {
        recordQuery: async () => {
          throw new Error('sink down');
        },
      },
    ],
  ])('still returns 400 (not 500) if the audit write for a rejected request %s', async (_name, audit) => {
    const res = await makeQueryHandler(
      createFakeAnswerPath({}),
      audit,
      NO_ORIGINS,
    )(event(JSON.stringify({ text: '   ' })), LAMBDA_CONTEXT);
    expect(res.statusCode).toBe(400);
  });

  // Best effort must not mean invisible. A failed rejected-request audit write
  // logs one `audit-delivery-failed` line, which a metric filter on the query Lambda logs counts.
  it('logs audit-delivery-failed when auditing a rejected request fails', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const handler = makeQueryHandler(createFakeAnswerPath({}), new FakeAuditLog(true), NO_ORIGINS);
      await handler(event('{not json'), LAMBDA_CONTEXT);
      expect(logged).toHaveBeenCalledTimes(1);
      expect(String(logged.mock.calls[0]![0])).toContain('audit-delivery-failed');
    } finally {
      logged.mockRestore();
    }
  });

  // The request-refused path (an answered query whose audit write fails) must log the same
  // marker, or the audit-failure alarm misses the case that withholds answers.
  it('logs audit-delivery-failed when the audit write of an answered query fails (the request is refused)', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const handler = makeQueryHandler(createFakeAnswerPath({}), new FakeAuditLog(true), NO_ORIGINS);
      const res = await handler(
        event(JSON.stringify({ text: 'how do services depend on each other?' })),
        LAMBDA_CONTEXT,
      );
      expect(res.statusCode).toBeGreaterThanOrEqual(500);
      expect(logged.mock.calls.some((call) => String(call[0]).includes('audit-delivery-failed'))).toBe(true);
    } finally {
      logged.mockRestore();
    }
  });

  it('logs no audit-delivery failure when the rejected-request audit is written', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      await makeQueryHandler(
        createFakeAnswerPath({}),
        new FakeAuditLog(),
        NO_ORIGINS,
      )(event('{not json'), LAMBDA_CONTEXT);
      expect(logged).not.toHaveBeenCalled();
    } finally {
      logged.mockRestore();
    }
  });

  it('passes a feedback category from the JSON body to the store', async () => {
    const feedback = new FakeFeedback();
    const handler = makeFeedbackHandler(feedback, NO_ORIGINS);
    const res = await handler(
      event(JSON.stringify({ traceId: 'trace-1', verdict: 'down', category: 'missing-source' })),
    );
    expect(res.statusCode).toBe(200);
    expect(feedback.recorded[0]).toMatchObject({ verdict: 'down', category: 'missing-source' });
  });

  it('rejects an untrusted browser origin before writing feedback', async () => {
    const feedback = new FakeFeedback();
    const handler = makeFeedbackHandler(feedback, { trustedOrigins: ['https://backstage.example.test'] });
    const res = await handler(
      event(JSON.stringify({ traceId: 'trace-1', verdict: 'up' }), {
        origin: 'https://untrusted.example.test',
      }),
    );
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

  const guarded = (audit = new FakeAuditLog()) => {
    return makeQueryHandler(createFakeAnswerPath({}), audit, { trustedOrigins: [] }, sharedSecret);
  };

  it.each([
    ['without the header', {}],
    ['with a wrong header', { 'x-rag-shared-secret': 'guess' }],
    ['with an empty header', { 'x-rag-shared-secret': '' }],
    // Only the `x-rag-shared-secret` name counts: the secret under another name is refused.
    ['with the right secret under another header name', { 'x-rag-proxy-secret': SECRET }],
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
// edge only carries it to the AnswerPath; a bad value is never a 4xx or a 5xx.
describe('x-rag-session-id, the conversation header', () => {
  const sessionSeenBy = async (
    headers: Record<string, string>,
  ): Promise<{ status: number; sessionId: string | undefined }> => {
    const answerPath = createFakeAnswerPath();
    const run = vi.spyOn(answerPath, 'run');
    const res = await makeQueryHandler(
      answerPath,
      new FakeAuditLog(),
      NO_ORIGINS,
    )(event(JSON.stringify({ text: 'and for production?' }), headers), LAMBDA_CONTEXT);
    return { status: res.statusCode, sessionId: run.mock.calls[0]?.[0].sessionId };
  };

  it('carries the header, trimmed and in any case, to the answer path', async () => {
    expect(await sessionSeenBy({ 'X-Rag-Session-Id': ' sess-1 ' })).toEqual({ status: 200, sessionId: 'sess-1' });
  });

  it('treats an empty header as no session', async () => {
    expect(await sessionSeenBy({ 'x-rag-session-id': '   ' })).toEqual({ status: 200, sessionId: undefined });
  });

  it('still answers 200 for a malformed session id: the Conversation starts a new session', async () => {
    expect((await sessionSeenBy({ 'x-rag-session-id': 'not a valid id!' })).status).toBe(200);
  });
});

// In mode `secret-header` only the Backstage plugin can call the API, so
// its `x-rag-user` names the signed-in user and the edge binds the session to it. In mode `none`
// anyone can send any `x-rag-user`, so there is no binding: per-user session privacy is impossible.
describe('the session is bound to x-rag-user in mode secret-header', () => {
  const SECRET = 'the-shared-secret';

  // A fake pipeline whose every turn ends in the Bedrock session 'sess-1'.
  const sessionAnswerPath = () => {
    const answerPath = createFakeAnswerPath();
    const original = answerPath.run.bind(answerPath);
    const run = vi.spyOn(answerPath, 'run').mockImplementation(async (question, signal) => ({
      ...(await original(question, signal)),
      session: { id: 'sess-1', restarted: false },
    }));
    return { answerPath, run };
  };

  const ask = (handler: ReturnType<typeof makeQueryHandler>, headers: Record<string, string>) => {
    return handler(event(JSON.stringify({ text: 'and for production?' }), headers), LAMBDA_CONTEXT);
  };

  it("continues the owner's session and starts a new one for another user's token (200, counted in the audit record)", async () => {
    const { answerPath, run } = sessionAnswerPath();
    const audit = new FakeAuditLog();
    const handler = makeQueryHandler(answerPath, audit, NO_ORIGINS, async () => SECRET);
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
    const { answerPath, run } = sessionAnswerPath();
    const handler = makeQueryHandler(answerPath, new FakeAuditLog(), NO_ORIGINS);

    const first = await ask(handler, { 'x-rag-user': 'alice-hash' });
    expect(JSON.parse(first.body).sessionId).toBe('sess-1');
    await ask(handler, { 'x-rag-user': 'bob-hash', 'x-rag-session-id': 'sess-1' });
    expect(run.mock.calls[1]?.[0].sessionId).toBe('sess-1');
  });
});
