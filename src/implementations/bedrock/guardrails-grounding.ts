// GuardrailsGrounding: the production Grounding implementation over Bedrock Guardrails contextual
// grounding (ApplyGuardrail). AnswerPolicy calls it once per answer. BLOCK only: any
// guardrail intervention counts as "not grounded", which AnswerPolicy turns into a graceful refusal.
// Contextual grounding needs all 3 inputs: grounding_source (evidence), query and guard_content
// (answer); ApplyGuardrail rejects a call without any of them.
import {
  ApplyGuardrailCommand,
  type ApplyGuardrailResponse,
  type GuardrailContextualGroundingFilter,
} from '@aws-sdk/client-bedrock-runtime';
import { ok, err, type Result } from '../../core/result/result.js';
import type { Step } from '../../core/entities/entities.js';
import { errorMessage, type GroundingError } from '../../core/errors/errors.js';
import type { GroundingDecision, Grounding } from '../../modules/interfaces/grounding.js';
import type { AwsSendClient } from '../aws-send-client.js';

interface GuardrailsGroundingConfig {
  readonly guardrailIdentifier: string;
  readonly guardrailVersion: string;
}

// Maxima for the contextual-grounding policy's three inputs, from the Bedrock service quota table
// (https://docs.aws.amazon.com/general/latest/gr/bedrock.html): in eu-west-1 the source is 50 text
// units (not the 100 the user guide quotes), the query 1, the response 5; 1 text unit = 1,000
// characters, none adjustable. The edge accepts 4,000-character questions, so each input is clamped
// here, not rejected: retrieval still sees the whole question, and the steps record the clamp.
// AWS does not document the behaviour on exceed. A clamped answer is refused, because its tail was
// never checked.
const GROUNDING_SOURCE_MAX_CHARS = 50_000;
const QUERY_MAX_CHARS = 1_000;
const GUARD_CONTENT_MAX_CHARS = 5_000;

interface Clamped {
  readonly text: string;
  readonly truncated: boolean;
}

function clamp(text: string, max: number): Clamped {
  return text.length > max ? { text: text.slice(0, max), truncated: true } : { text, truncated: false };
}

// A contextual-grounding filter as a Step, so every block is logged with its steps.
function filterToStep(filter: GuardrailContextualGroundingFilter, step: number): Step {
  return {
    step,
    type: `grounding:${filter.type ?? 'UNKNOWN'}`,
    detail: `score=${filter.score ?? '?'} threshold=${filter.threshold ?? '?'} action=${filter.action ?? '?'}`,
  };
}

export class GuardrailsGrounding implements Grounding {
  // Client is injected so the wiring file owns region-pinned wiring (client.ts) and tests
  // pass a mock - keeping this implementation free of live AWS calls.
  constructor(
    private readonly client: AwsSendClient,
    private readonly config: GuardrailsGroundingConfig,
  ) {}

  // Checks the answer against its evidence via ApplyGuardrail. grounded = the guardrail did NOT
  // intervene; any intervention → grounded:false → AnswerPolicy graceful refusal.
  async check(
    question: string,
    answerText: string,
    evidenceText: string,
  ): Promise<Result<GroundingDecision, GroundingError>> {
    const evidence = clamp(evidenceText, GROUNDING_SOURCE_MAX_CHARS);
    const clampedQuestion = clamp(question, QUERY_MAX_CHARS);
    const answer = clamp(answerText, GUARD_CONTENT_MAX_CHARS);
    const truncated = [
      evidence.truncated ? 'grounding_source' : '',
      clampedQuestion.truncated ? 'query' : '',
      answer.truncated ? 'guard_content' : '',
    ].filter(Boolean);

    try {
      const resp = (await this.client.send(
        new ApplyGuardrailCommand({
          guardrailIdentifier: this.config.guardrailIdentifier,
          guardrailVersion: this.config.guardrailVersion,
          source: 'OUTPUT', // we are assessing the generated answer, not user input
          content: [
            // All three are REQUIRED by the contextual-grounding policy: evidence (grounding
            // source), the original query, and the answer (guarded content). Each is clamped to
            // its documented maximum above.
            { text: { text: evidence.text, qualifiers: ['grounding_source'] } },
            { text: { text: clampedQuestion.text, qualifiers: ['query'] } },
            { text: { text: answer.text, qualifiers: ['guard_content'] } },
          ],
        }),
      )) as ApplyGuardrailResponse;

      // Surface the contextual-grounding filters as steps, so refusals are explainable/tunable.
      const filters =
        resp.assessments?.flatMap((a) => a.contextualGroundingPolicy?.filters ?? []) ?? [];
      const steps = filters.map((f, i) => filterToStep(f, i));
      // A check run on shortened input must never look like a check run on the whole thing - the
      // refusal path is exactly where an Owner asks what the guardrail actually saw.
      if (truncated.length > 0) {
        steps.push({
          step: steps.length,
          type: 'grounding:input-truncated',
          detail: `clamped to documented maxima: ${truncated.join(', ')}`,
        });
      }

      if (resp.action === 'GUARDRAIL_INTERVENED') {
        // Any intervention → not grounded → AnswerPolicy graceful refusal (BLOCK-only).
        return ok({ grounded: false, ...(steps.length ? { steps } : {}) });
      }
      // REFUSE THE REQUEST: action='NONE' is only trustworthy if a GROUNDING filter ACTUALLY ran. The
      // guardrail configures no RELEVANCE filter, so a RELEVANCE-only response proves nothing.
      // A misprovisioned guardrail (wrong id/version, GROUNDING disabled) thus 502s every Question -
      // the safe result: no answer goes out unchecked, so grounding is never skipped.
      const groundingFilters = filters.filter((f) => f.type === 'GROUNDING');
      if (groundingFilters.length === 0) {
        return err({
          kind: 'grounding/backend-unavailable',
          message: 'contextual grounding (GROUNDING filter) did not run - check the guardrail id/version',
        });
      }
      // DEFENSE IN DEPTH: do NOT trust the top-level action alone. If the
      // GROUNDING filter ITSELF reports the answer is ungrounded - detected=true, action=BLOCKED,
      // or score below its threshold - refuse, even if the guardrail's configured filter action is
      // NONE (detect-but-don't-block) so the top-level action stayed 'NONE'. This makes grounding
      // correct regardless of how the guardrail's action is provisioned (CfnGuardrail sets BLOCK,
      // but config can drift).
      const ungrounded = groundingFilters.some(
        (f) =>
          f.detected === true ||
          f.action === 'BLOCKED' ||
          (typeof f.score === 'number' && typeof f.threshold === 'number' && f.score < f.threshold),
      );
      // Refuse the request on a clamped answer: the guardrail checked only the first
      // GUARD_CONTENT_MAX_CHARS characters, so the rest is unchecked and the answer must not ship.
      if (ungrounded || answer.truncated) {
        return ok({ grounded: false, ...(steps.length ? { steps } : {}) });
      }
      return ok({ grounded: true, ...(steps.length ? { steps } : {}) });
    } catch (e) {
      return err({ kind: 'grounding/backend-unavailable', message: errorMessage(e) });
    }
  }
}
