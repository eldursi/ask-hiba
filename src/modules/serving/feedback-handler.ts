// Feedback handler: transport-agnostic /feedback logic. Validates a user's verdict on an answer and
// records it through Feedback. It validates every field of the decoded body itself; the Lambda
// implementation owns HTTP parsing only.
import {
  FEEDBACK_CATEGORIES,
  type FeedbackCategory,
  type Feedback,
  type FeedbackVerdict,
} from '../interfaces/feedback.js';

// Bound on the optional comment on the unauthenticated endpoint. Generous for a real note, well
// under the DynamoDB 400 KB item limit.
const MAX_COMMENT_CHARS = 2000;

// Bound on traceId: it is the DynamoDB partition key, capped at 2048 bytes, so an over-long one
// would fail the write as a 502 instead of a clean 400. A real traceId is about 36 characters.
const MAX_TRACE_ID_CHARS = 256;

interface FeedbackResponse {
  readonly status: number;
  readonly body: { ok: true } | { error: string };
}

const isVerdict = (v: unknown): v is FeedbackVerdict => {
  return v === 'up' || v === 'down';
};

const isCategory = (v: unknown): v is FeedbackCategory => {
  return typeof v === 'string' && (FEEDBACK_CATEGORIES as readonly string[]).includes(v);
};

// One field of the decoded body; undefined when the body is not an object or lacks the field.
const field = (body: unknown, name: string): unknown => {
  return typeof body === 'object' && body !== null
    ? Object.entries(body).find(([key]) => key === name)?.[1]
    : undefined;
};

// Records one feedback verdict from the decoded request body. 400 on a malformed request (no
// traceId, bad verdict, unknown category, a category on an up-vote, a comment that is not a string
// or is over-long); 502 if the store is unavailable; 200 on success. Feedback never blocks or alters
// an answer, so failures here are isolated to this endpoint.
export const handleFeedback = async (feedback: Feedback, body: unknown): Promise<FeedbackResponse> => {
  const traceId = field(body, 'traceId');
  const verdict = field(body, 'verdict');
  const category = field(body, 'category');
  const comment = field(body, 'comment');
  if (typeof traceId !== 'string' || traceId.trim() === '') {
    return { status: 400, body: { error: 'traceId is required' } };
  }
  if (traceId.length > MAX_TRACE_ID_CHARS) {
    return { status: 400, body: { error: `traceId must be <= ${MAX_TRACE_ID_CHARS} chars` } };
  }
  if (!isVerdict(verdict)) {
    return { status: 400, body: { error: "verdict must be 'up' or 'down'" } };
  }
  if (category !== undefined) {
    if (!isCategory(category)) {
      return { status: 400, body: { error: `category must be one of ${FEEDBACK_CATEGORIES.join(', ')}` } };
    }
    if (verdict !== 'down') {
      return { status: 400, body: { error: "category is only allowed with verdict 'down'" } };
    }
  }
  if (comment !== undefined && (typeof comment !== 'string' || comment.length > MAX_COMMENT_CHARS)) {
    return { status: 400, body: { error: `comment must be a string <= ${MAX_COMMENT_CHARS} chars` } };
  }

  const recorded = await feedback.record({
    traceId,
    verdict,
    ...(category ? { category } : {}),
    ...(comment ? { comment } : {}),
    timestamp: new Date().toISOString(),
  });

  if (!recorded.ok) return { status: 502, body: { error: 'could not record feedback' } };
  return { status: 200, body: { ok: true } };
};
