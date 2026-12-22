// AnswerPath: the 1 fixed sequence of steps from a question to an outcome (`QueryOutcome`); the serving
// module projects that outcome into the response and the audit record. Every question takes the
// same steps: freshness check -> cost guard -> open the Conversation -> generate (retrieve, optional
// Rerank, Converse; `AnswerGeneration`) ->
// Answer policy -> record the turn, so grounding, refusal and the daily cap apply to all of them, and
// the Conversation stores only what the Answer policy let through.
import { prependDraftSteps } from '../../core/prepend-draft-steps.js';
import { err, type Err, type Result } from '../../core/result/result.js';
import type { Answer, Question, RetrievedSource, Session, RetrievalInfo } from '../../core/entities/entities.js';
import { errorMessage, type AppError } from '../../core/errors/errors.js';
import type { AnswerGeneration } from '../interfaces/answer-generation.js';
import type { CostGuard } from '../interfaces/cost-guard.js';
import type { FreshnessCheck, IndexStatus } from '../interfaces/freshness-check.js';
import type { AnswerPolicy } from '../answering/answer-policy.js';
import type { Conversation } from '../conversation/conversation.js';

// Interfaces only: the wiring file injects real or fake implementations, so the same logic runs in tests
// and in production.
export interface AnswerPathDeps {
  readonly generation: AnswerGeneration;
  readonly costGuard: CostGuard;
  readonly freshnessCheck: FreshnessCheck;
  readonly answerPolicy: AnswerPolicy;
  readonly conversation: Conversation;
}

// The result of 1 question. The response and audit record read the fields they need.
interface OutcomeDetails {
  // Retrieved keys, scores where the path has them, cited flags. Set whenever generation ran.
  // Audit record only.
  readonly retrievedSources?: readonly RetrievedSource[];
  readonly indexReadError?: string; // audit record only
  // The session this turn ended in, from the Conversation. The response returns its id; the audit
  // record keeps both fields.
  readonly session?: Session;
  readonly retrieval?: RetrievalInfo; // audit record only
  readonly sessionSaveFailed?: true; // audit record only
}

// Every run that gets past the index read carries the index age and completeness, so every answer has it.
interface IndexedOutcome extends OutcomeDetails {
  readonly result: Result<Answer, AppError>;
  readonly index: IndexStatus;
}

// The run timed out or threw: an error with no index age.
interface AbortedOutcome extends OutcomeDetails {
  readonly result: Err<AppError>;
  readonly index?: undefined;
}

export type QueryOutcome = IndexedOutcome | AbortedOutcome;

export class AnswerPath {
  constructor(private readonly deps: AnswerPathDeps) {}

  // Never throws: a deadline timeout (`signal` aborted) and an unexpected rejection from below
  // (`serving/unexpected`) both come back as an outcome.
  async run(question: Question, signal: AbortSignal): Promise<QueryOutcome> {
    const abort = rejectOnAbort(signal);
    try {
      return await Promise.race([this.steps(question, signal), abort.promise]);
    } catch (reason) {
      // Return the typed timeout at once, without waiting for the transport to notice the abort,
      // so the reserved Lambda time remains for the audit write.
      const error: AppError = signal.aborted
        ? { kind: 'answering/timeout', message: 'answer deadline exceeded' }
        : { kind: 'serving/unexpected', message: errorMessage(reason) };
      return { result: err(error) };
    } finally {
      abort.cleanup();
    }
  }

  private async steps(question: Question, signal: AbortSignal): Promise<IndexedOutcome> {
    // A soft-fault step never fails the run, so it can absorb an abort; check between steps so an
    // aborted run starts no further (paid) work.
    signal.throwIfAborted();
    const { index, readError } = await this.deps.freshnessCheck.readIndex();
    signal.throwIfAborted();
    const indexRead = { index, ...(readError !== undefined ? { indexReadError: readError } : {}) };
    // The cost guard runs before any model call. Every run takes a new
    // allowance.
    const auth = await this.deps.costGuard.authorizeAnswer();
    if (!auth.ok) return { ...indexRead, result: auth };
    signal.throwIfAborted();
    // A session fault never errors: a failed read is a new session with a step, a failed save a flag.
    const conversation = this.deps.conversation;
    const opened = await conversation.open(question.sessionId);
    signal.throwIfAborted();
    const generated = await this.deps.generation.generate(question, opened.history);
    signal.throwIfAborted();
    if (!generated.ok) return { ...indexRead, result: generated };
    const draft = prependDraftSteps(generated.value, opened.steps);
    const result = await this.deps.answerPolicy.finalise(question.text, draft.text, draft.evidence);
    // After the Answer policy: a refused or failed turn is stored with an empty answer. A turn whose
    // deadline passed is not stored: the caller already got the timeout, never this answer.
    const saveFailed = !signal.aborted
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

// Rejects when the signal aborts. `cleanup` removes the listener once the run settles, so a
// long-lived signal does not keep one listener per finished run.
const rejectOnAbort = (signal: AbortSignal): { promise: Promise<never>; cleanup: () => void } => {
  let onAbort: (() => void) | undefined;
  const promise = new Promise<never>((_, reject) => {
    if (signal.aborted) {
      reject(signal.reason);
      return;
    }
    onAbort = () => reject(signal.reason);
    signal.addEventListener('abort', onAbort, { once: true });
  });
  return {
    promise,
    cleanup: () => {
      if (onAbort) signal.removeEventListener('abort', onAbort);
    },
  };
};
