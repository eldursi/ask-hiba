// NonAnswerCheck: the model check that lets AnswerPolicy turn a grounded non-answer into a
// refusal. Grounding checks faithfulness (is the answer supported by the evidence); this checks
// whether the answer answers the question. Out-of-corpus questions produced a faithful "I couldn't
// find this in the docs" that shipped with a weak citation, and a retrieval-score threshold cannot
// catch it, because in-corpus and out-of-corpus scores overlap.
import type { Result } from '../../core/result/result.js';
import type { Step } from '../../core/entities/entities.js';
import type { NonAnswerCheckError } from '../../core/errors/errors.js';

export interface NonAnswerCheckDecision {
  // true = the reply actually answers the question; false = it's a non-answer (a grounded
  // "couldn't find it", an apology, or empty) that must become a Refusal.
  readonly answerable: boolean;
  readonly steps?: readonly Step[];
}

export interface NonAnswerCheck {
  // A backend failure lets the request continue unchecked: grounding has already run, so an outage must not refuse
  // every question.
  assess(question: string, answerText: string): Promise<Result<NonAnswerCheckDecision, NonAnswerCheckError>>;
}
