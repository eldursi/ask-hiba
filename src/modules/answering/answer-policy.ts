// AnswerPolicy: the single post-generation check for grounding and Refusal (AGENTS.md
// rule 5). Every answer path is checked here, the same way.
import { ok, type Result } from '../../core/result/result.js';
import type { Answer, Evidence, ResponseCitation, Step } from '../../core/entities/entities.js';
import { passageHeader } from '../../core/passage-header.js';
import type { GroundingError } from '../../core/errors/errors.js';
import type { Grounding } from '../interfaces/grounding.js';
import type { NonAnswerCheck } from '../interfaces/non-answer-check.js';

// The Refusal message: a Refusal is better than a confident guess.
export const REFUSAL_TEXT = "I couldn't find an answer to this in the docs.";

// What the user sees when the input-output guardrail blocks the question. Still a refusal
// (`refused: true`), never an error. `contracts/query-response.contract.json` pins the text.
export const GUARDRAIL_BLOCK_TEXT = "I can't help with this request.";

// Resolves internal Evidence citations into caller-facing ResponseCitations. Drops a citation whose
// passageRef does not resolve to a real passage, and lists each supporting source once however
// many answer spans reference it.
const resolveCitations = (
  evidence: Evidence,
): { citations: ResponseCitation[]; markers: { end: number; number: number }[] } => {
  const seen = new Map<string, number>();
  const out: ResponseCitation[] = [];
  const markers: { end: number; number: number }[] = [];
  for (const c of evidence.citations) {
    const passage = evidence.passages[c.passageRef];
    if (!passage) continue; // a citation that does not resolve to a passage is never returned
    const key = passage.sourceUri ? `uri:${passage.sourceUri}` : `content:${passage.title ?? ''}␟${passage.text}`;
    let number = seen.get(key);
    if (number === undefined) {
      number = out.length + 1;
      seen.set(key, number);
      out.push({
        snippet: passage.text,
        ...(passage.title ? { title: passage.title } : {}),
        ...(passage.sourceUri ? { sourceUri: passage.sourceUri } : {}),
        ...(passage.modifiedAt !== undefined ? { modifiedAt: passage.modifiedAt } : {}),
      });
    }
    if (!markers.some((m) => m.end === c.endIndex && m.number === number)) markers.push({ end: c.endIndex, number });
  }
  return { citations: out, markers };
};

// On a failed check it returns a Refusal (a valid Answer with refused=true), never an
// ungrounded answer.
export class AnswerPolicy {
  // `nonAnswerCheck` is optional: when set, a grounded reply that is a non-answer ("I couldn't find
  // it") becomes a refusal.
  constructor(
    private readonly grounding: Grounding,
    private readonly nonAnswerCheck?: NonAnswerCheck,
  ) {}

  async finalise(question: string, answerText: string, evidence: Evidence): Promise<Result<Answer, GroundingError>> {
    // Nothing to ground or cite: refuse before calling Guardrails. ApplyGuardrail would either fail
    // on empty content or pass vacuously. An answer with no resolvable citation must not ship either.
    // The implementation's steps (for example `guardrail-intervened/input`) are carried on the refusal, so
    // the audit record keeps its kind.
    const { citations, markers } = resolveCitations(evidence);
    if (answerText.trim() === '' || evidence.passages.length === 0 || citations.length === 0) {
      const text = evidence.guardrailBlocked ? GUARDRAIL_BLOCK_TEXT : REFUSAL_TEXT;
      return ok({ text, citations: [], refused: true, ...(evidence.steps ? { steps: evidence.steps } : {}) });
    }

    // A repeated passage would bill grounding text units again, so each distinct header + body
    // counts once. The header (title and edit date) is what the model saw, so the check sees it too.
    const evidenceText = [
      ...new Set(evidence.passages.map((p) => [passageHeader(p), p.text].filter(Boolean).join('\n'))),
    ].join('\n\n');
    // Contextual grounding needs all 3 inputs: source, question, answer.
    const checked = await this.grounding.check(question, answerText, evidenceText);
    if (!checked.ok) return checked;

    const groundedSteps = after(evidence.steps, checked.value.steps);
    if (!checked.value.grounded) {
      return ok({
        text: REFUSAL_TEXT,
        citations: [],
        refused: true,
        ...(groundedSteps ? { steps: groundedSteps } : {}),
      });
    }

    // Grounding confirmed the answer is faithful, but a faithful "I couldn't find this in the docs"
    // is a non-answer that counts as refused and ships with no citation (D-294). The User reads the model's
    // own reply, not REFUSAL_TEXT. Refuse only on an explicit non-answer verdict; a non-answer check outage lets the request continue unchecked, because grounding already ran.
    if (this.nonAnswerCheck) {
      const judged = await this.nonAnswerCheck.assess(question, answerText);
      if (judged.ok && !judged.value.answerable) {
        // The frontend finds a guardrail block by text equality, so a model reply equal to
        // GUARDRAIL_BLOCK_TEXT must not reach the User as is.
        const text = answerText.trim() === GUARDRAIL_BLOCK_TEXT ? REFUSAL_TEXT : answerText;
        const steps = after(groundedSteps, judged.value.steps);
        return ok({ text, citations: [], refused: true, ...(steps ? { steps } : {}) });
      }
      // Let the request continue unchecked, but not silently: the audit record keeps the outage.
      if (!judged.ok) {
        const outage = [{ step: 0, type: judged.error.kind, detail: judged.error.message }];
        const steps = after(groundedSteps, outage);
        return ok({ text: addMarkers(answerText, markers), citations, refused: false, ...(steps ? { steps } : {}) });
      }
    }
    return ok({
      text: addMarkers(answerText, markers),
      citations,
      refused: false,
      ...(groundedSteps ? { steps: groundedSteps } : {}),
    });
  }
}

// The Draft's own steps (a guardrail intervention, session steps) go first in the audit record; the policy's
// steps follow, numbered on from them.
const after = (prior: readonly Step[] | undefined, own: readonly Step[] | undefined): readonly Step[] | undefined => {
  if (!prior?.length) return own?.length ? own : undefined;
  if (!own?.length) return prior;
  return [...prior, ...own.map((s) => ({ ...s, step: s.step + prior.length }))];
};

const addMarkers = (text: string, markers: readonly { end: number; number: number }[]): string => {
  let result = text;
  for (const marker of [...markers].sort((a, b) => a.end - b.end).reverse()) {
    result = `${result.slice(0, marker.end)} [${marker.number}]${result.slice(marker.end)}`;
  }
  return result;
};
