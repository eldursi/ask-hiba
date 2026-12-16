// Router: the answer path. One run takes one query to one outcome (`QueryOutcome`); the serving
// module projects that outcome into the response and the audit record. Every question takes the
// same steps: freshness check -> cost guard -> open the Conversation -> generate ->
// Answer policy -> record the turn, so grounding, refusal and the daily cap apply to all of them, and
// the Conversation stores only what the Answer policy let through.
import { prependDraftSteps } from '../../core/prepend-draft-steps.js';
import { err, type Result } from '../../core/result/result.js';
import type { Answer, Question, RetrievedSource, Session, RetrievalInfo } from '../../core/entities/entities.js';
import { errorMessage, type AppError } from '../../core/errors/errors.js';
import type { AnswerGeneration } from '../interfaces/answer-generation.js';
import type { CostGuard } from '../interfaces/cost-guard.js';
import type { FreshnessCheck, IndexStatus } from '../interfaces/freshness-check.js';
import type { AnswerPolicy } from '../answering/answer-policy.js';
import type { Conversation } from '../conversation/conversation.js';

// Interfaces only: the wiring file injects real or fake implementations, so the same logic runs in tests
// and in production.
export interface RouterDeps {
  readonly generation: AnswerGeneration;
  readonly costGuard: CostGuard;
  readonly freshnessCheck: FreshnessCheck;
  readonly answerPolicy: AnswerPolicy;
  readonly conversation: Conversation;
}

// The result of 1 question. The response and audit record read the fields they need.
export interface QueryOutcome {
  readonly result: Result<Answer, AppError>;
  // Retrieved keys, scores where the path has them, cited flags. Set whenever generation ran.
  // Audit record only.
  readonly retrievedSources?: readonly RetrievedSource[];
  // The index age and completeness. Absent when the run timed out or threw.
  readonly index?: IndexStatus;
  readonly indexReadError?: string; // audit record only
  // The session this turn ended in, from the Conversation. The response returns its id; the audit
  // record keeps both fields.
  readonly session?: Session;
  readonly retrieval?: RetrievalInfo; // audit record only
  readonly sessionSaveFailed?: true; // audit record only
}

export class Router {
  constructor(private readonly deps: RouterDeps) {}

  // Never throws: a deadline timeout (`signal` aborted) and an unexpected rejection from below
  // (`serving/unexpected`) both come back as an outcome.
  async run(question: Question, signal?: AbortSignal): Promise<QueryOutcome> {
    try {
      const steps = this.steps(question, signal);
      return await (signal ? Promise.race([steps, rejectOnAbort(signal)]) : steps);
    } catch (reason) {
      // Return the typed timeout at once, without waiting for the transport to notice the abort,
      // so the reserved Lambda time remains for the audit write.
      const error: AppError = signal?.aborted
        ? { kind: 'retrieval/timeout', message: 'query request deadline exceeded' }
        : { kind: 'serving/unexpected', message: errorMessage(reason) };
      return { result: err(error) };
    }
  }

  private async steps(question: Question, signal?: AbortSignal): Promise<QueryOutcome> {
    const { index, readError } = await this.deps.freshnessCheck.readIndex();
    const indexRead = { index, ...(readError !== undefined ? { indexReadError: readError } : {}) };
    // The cost guard runs before any model call. Every run takes a new
    // allowance.
    const auth = await this.deps.costGuard.authorizeAnswer();
    if (!auth.ok) return { ...indexRead, result: auth };
    // A session fault never errors: a failed read is a new session with a step, a failed save a flag.
    const conversation = this.deps.conversation;
    const opened = await conversation.open(question.sessionId);
    const generated = await this.deps.generation.generate(question, opened.history);
    if (!generated.ok) return { ...indexRead, result: generated };
    const draft = prependDraftSteps(generated.value, opened.steps);
    const result = await this.deps.answerPolicy.finalise(question.text, draft.text, draft.evidence);
    // After the gate: a refused or failed turn is stored with an empty answer. A turn whose
    // deadline passed is not stored: the caller already got the timeout, never this answer.
    const saveFailed = !signal?.aborted
      ? (await conversation.record(opened, question.text, result, draft.evidence.passages)).saveFailed
      : false;
    return {
      ...indexRead,
      result,
      retrievedSources: draft.retrievedSources,
      session: { id: opened.id, restarted: opened.restarted },
      ...(draft.retrieval ? { retrieval: draft.retrieval } : {}),
      ...(saveFailed ? { sessionSaveFailed: true as const } : {}),
    };
  }
}

function rejectOnAbort(signal: AbortSignal): Promise<never> {
  return new Promise<never>((_, reject) => {
    if (signal.aborted) reject(signal.reason);
    else signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  });
}
