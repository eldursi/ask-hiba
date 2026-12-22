// feedback-handler tests: validation + record + backend-failure mapping, with the fake feedback store.
import { describe, it, expect } from 'vitest';
import { handleFeedback } from './feedback-handler.js';
import { FakeFeedback } from '../../implementations/fake/fake-feedback.js';

describe('handleFeedback', () => {
  it('records a valid up-vote and returns 200', async () => {
    const feedback = new FakeFeedback();
    const res = await handleFeedback(feedback, { traceId: 't-1', verdict: 'up' });
    expect(res.status).toBe(200);
    expect(feedback.recorded).toHaveLength(1);
    expect(feedback.recorded[0]).toMatchObject({ traceId: 't-1', verdict: 'up' });
    expect(typeof feedback.recorded[0].timestamp).toBe('string');
  });

  it('records a down-vote with a comment', async () => {
    const feedback = new FakeFeedback();
    const res = await handleFeedback(feedback, { traceId: 't-2', verdict: 'down', comment: 'wrong service' });
    expect(res.status).toBe(200);
    expect(feedback.recorded[0]).toMatchObject({ verdict: 'down', comment: 'wrong service' });
  });

  it.each(['not-factually-correct', 'outdated', 'missing-source', 'other'] as const)(
    'records a down-vote with category %s',
    async (category) => {
      const feedback = new FakeFeedback();
      const res = await handleFeedback(feedback, { traceId: 't-3', verdict: 'down', category, comment: 'details' });
      expect(res.status).toBe(200);
      expect(feedback.recorded[0]).toMatchObject({ verdict: 'down', category, comment: 'details' });
    },
  );

  it('records a down-vote without a category (the category is optional)', async () => {
    const feedback = new FakeFeedback();
    const res = await handleFeedback(feedback, { traceId: 't-4', verdict: 'down' });
    expect(res.status).toBe(200);
    expect(feedback.recorded[0]).not.toHaveProperty('category');
  });

  it.each(['wrong', '', 'Outdated', 5, null])(
    '400s the category %j, which is not one of the 4 keys',
    async (category) => {
      const feedback = new FakeFeedback();
      const res = await handleFeedback(feedback, { traceId: 't', verdict: 'down', category });
      expect(res.status).toBe(400);
      expect(feedback.recorded).toHaveLength(0);
    },
  );

  it('400s a category on an up-vote, even a valid one', async () => {
    const feedback = new FakeFeedback();
    const res = await handleFeedback(feedback, { traceId: 't', verdict: 'up', category: 'outdated' });
    expect(res.status).toBe(400);
    expect(feedback.recorded).toHaveLength(0);
  });

  it('400s an over-long comment', async () => {
    const res = await handleFeedback(new FakeFeedback(), { traceId: 't', verdict: 'up', comment: 'x'.repeat(2001) });
    expect(res.status).toBe(400);
  });

  it('400s an over-long traceId (DynamoDB partition-key cap) instead of failing the write as a 502', async () => {
    const res = await handleFeedback(new FakeFeedback(), { traceId: 'x'.repeat(257), verdict: 'up' });
    expect(res.status).toBe(400);
  });

  it('502s when the store is unavailable (never affects an answer)', async () => {
    const res = await handleFeedback(new FakeFeedback(/* fail */ true), { traceId: 't', verdict: 'up' });
    expect(res.status).toBe(502);
  });

  // The module validates the decoded body itself; no field is cast or dropped at the edge.
  it.each([5, null, { text: 'x' }, ['x']])('400s the non-string comment %j instead of dropping it', async (comment) => {
    const feedback = new FakeFeedback();
    const res = await handleFeedback(feedback, { traceId: 't', verdict: 'down', comment });
    expect(res).toEqual({ status: 400, body: { error: 'comment must be a string <= 2000 chars' } });
    expect(feedback.recorded).toHaveLength(0);
  });

  it.each(['meh', 'UP', 1, null, undefined])('400s the verdict %j, which is not up or down', async (verdict) => {
    const feedback = new FakeFeedback();
    const res = await handleFeedback(feedback, { traceId: 't', verdict });
    expect(res).toEqual({ status: 400, body: { error: "verdict must be 'up' or 'down'" } });
    expect(feedback.recorded).toHaveLength(0);
  });

  it.each([7, null, undefined, ''])('400s the traceId %j as missing', async (traceId) => {
    const res = await handleFeedback(new FakeFeedback(), { traceId, verdict: 'up' });
    expect(res).toEqual({ status: 400, body: { error: 'traceId is required' } });
  });

  it('400s a body that is not an object', async () => {
    const res = await handleFeedback(new FakeFeedback(), 'up');
    expect(res.status).toBe(400);
  });
});
