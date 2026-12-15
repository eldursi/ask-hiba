# ADR-0008 - Every answer passes 1 grounding gate and a refusal is a normal reply

- **Status:** accepted
- **Date:** 2026-06-23
- **Decision:** Every answer path ends in `AnswerPolicy.finalise`, the only grounding check, which refuses an answer that the cited evidence does not support, at a provisional threshold, and which also runs a non-answer check.
- **Decided by:** owner

## Context

The system answers questions from internal documents. A model can write a confident answer that the retrieved passages do not support, and for an internal tool an honest refusal costs less than a confident wrong answer.

Bedrock offers a contextual grounding check through `ApplyGuardrail`. It scores an answer against 3 inputs, which are the source (the evidence), the query and the answer, and Bedrock rejects the call when the query is missing.

The grounding check alone is not enough, and 2 cases show why:

- A faithful non-answer, such as "I couldn't find this in the docs", does not contradict the evidence, so grounding passes it.
- A follow-up answer with a small reasoning step, such as "1 week" said as "7 days", scored 0.11 on the Classic tier in a dev test, and the Classic tier refuses it. AWS states that Classic "does not support conversational use cases". On dev, the Standard tier passed these answers and still blocked every wrong or invented claim, in 11 cases.

Nobody has calibrated the threshold. Calibration needs the owner's golden set and pass marks.

## Decision

We run 1 grounding gate for every answer, and a refusal is a normal reply. The gate, the refusal, the threshold, the tier, the non-answer check and the input-output guardrail are described in turn.

**1 grounding gate.** Every answer path ends in `AnswerPolicy.finalise`, and this is the only grounding check. It calls `ApplyGuardrail` with a contextual-grounding policy and all 3 inputs. The adapter clamps the inputs to the eu-west-1 limits: the query to 1,000 characters, the source to 50,000 and the answer to 5,000. For a follow-up question, the grounding source holds the passages the answer cites, including passages that earlier answered turns of the same conversation cited and that the prompt carried again. The gate grounds and resolves exactly the cited passages. The 50,000-character limit carries an accepted risk.

**A graceful refusal, not a block page.** When the check fails, the reply has `refused: true` and the standard refusal text. The audit record keeps the trace event of each block, so we can tune the threshold.

**The threshold is provisional.** The code default is 0.7, and production must set the threshold in its deployment settings. Dev runs 0.6, and production also runs 0.6. We chose 0.6 without company evaluation scores. On the Standard tier the scores we have seen are 1 for a correct answer, 0 for wrong facts and 0.6 for a hedged 2-step inference. AWS blocks below the threshold, so 0.6 passes the hedged inference and every wrong fact still blocks.

**The Standard tier.** The grounding guardrail runs on the Standard tier through the EU cross-Region guardrail profile `eu.guardrail.v1:0`, with 1 filter, GROUNDING. RELEVANCE waits for its own test. The grounding inputs (question, answer and cited passages) can be processed in eu-central-1, eu-west-1, eu-west-3 or eu-north-1, so the EU-only rule holds. The tier setting applies to the input-output guardrail only, and its value is `classic` by default or `standard`.

CloudFormation has no grounding tier property on its guardrail resource, `AWS::Bedrock::Guardrail`. In order to set the tier, a custom resource creates, updates and deletes the grounding guardrail `rag-grounding-guardrail`. It is the only writer of that guardrail. The custom resource sends the full policy, `tierConfig` included, on create and on every update: AWS says that an update without it resets the tier to Classic. It also installs the latest SDK, because the runtime SDK can drop the new field. The published version is a native `AWS::Bedrock::GuardrailVersion`. The guardrail must move to a native resource when CloudFormation has the property.

**The non-answer check.** After grounding passes, `BedrockNonAnswerCheck` asks a model for 1 word, ANSWERED or NO_ANSWER, through the Bedrock `Converse` API.

- `AnswerPolicy` refuses only on an explicit NO_ANSWER. When the judge is unsure, it returns ANSWERED.
- A NO_ANSWER turn counts as refused in the response, the audit record and the evaluation, with `refused: true` and no citations.
- The user reads the model's own reply for a NO_ANSWER turn, not the standard refusal text.
- A reply equal to the guardrail block text becomes the standard refusal text, because the frontend finds a guardrail block by text.
- A grounding refusal, and an empty draft with no guardrail block, return the standard refusal text.
- An empty draft marked as a guardrail block returns the guardrail block text.
- An empty reply from the model itself is a backend failure (`retrieval/backend-unavailable`), not a refusal.
- The Conversation stores a refused turn with an empty answer and no sources.
- The judge fails open: if it is down, the system returns the grounded answer.
- The environment variable `NON_ANSWER_CHECK=off` turns the check off.
- The judge model is the one in `nonAnswerCheckModelArn`, or `modelArn` when that is not set.

**The input-output guardrail.** A second guardrail runs in the generation call. It has no grounding filter, so `AnswerPolicy` stays the only grounding check.

- On the question, it blocks prompt attacks at HIGH.
- On the question, content filters `SEXUAL` and `HATE` run at HIGH, and `VIOLENCE`, `INSULTS` and `MISCONDUCT` run at MEDIUM.
- It has no topic policy.
- On the answer, it masks 6 PII types: `ADDRESS`, `PASSWORD`, `AWS_ACCESS_KEY`, `AWS_SECRET_KEY`, `CREDIT_DEBIT_CARD_NUMBER` and `UK_NATIONAL_INSURANCE_NUMBER`.
- Names, emails, phones and usernames stay visible.
- A blocked question is a refusal with the guardrail block text, "I can't help with this request.", and the audit trace event is `guardrail-intervened/input`.

**Version fingerprints.** A change to the threshold, a message or the profile cuts a new grounding `GuardrailVersion`. A change to the PII list, a filter strength or the tier cuts a new input-output `GuardrailVersion`. An architecture test pins both.

**Freshness (D-313).** The index status read never stops answering. A DynamoDB error or unprocessed source keys reports an unknown index age and keeps the raw failure in the audit record as `indexReadError`. A stale, unknown or unreadable Last complete sync, the record of when a source last synced, does not refuse. Every answer and refusal carries an `index` field with 3 values:

- `updatedAt` is the oldest Last complete sync capture time across the sources, or `null` when any source has no readable record or the status read fails.
- `stale` is true when `updatedAt` is `null` or older than `indexWarnAfterHours` (default 48).
- `partial` is true when a source recorded items it could not update. A failed status read reports `partial: false`.

We considered a minimum retrieval score as the answerability gate. We did not choose it because in-corpus and out-of-corpus top scores overlap on our corpus.

We considered denied topics in the input-output guardrail. We did not choose them because a trial blocked fair questions.

### Where it lives

| What | Where |
| --- | --- |
| The gate | `AnswerPolicy.finalise`; the only grounding check (D-49) |
| Grounding adapter and input limits | `src/implementations/bedrock/guardrails-grounding.ts` |
| 50,000-character source limit, accepted risk | D-289 |
| Refusal text | `REFUSAL_TEXT` |
| Guardrail block text | `GUARDRAIL_BLOCK_TEXT` |
| Threshold | `groundingThreshold` row in `contracts/query-settings.ts`, context `groundingThreshold`, code default 0.7; dev `--context groundingThreshold=0.6`; production 0.6 in `deployment/production.json` (D-292, D-293) |
| Tier setting | context `guardrailTier` |
| Grounding guardrail custom resource | `AwsCustomResource` `GroundingGuardrail` in `infra/constructs/query-guardrails.ts` |
| Non-answer check | `BedrockNonAnswerCheck`; reply text rules D-294 |
| Fingerprint test | `tests/architecture/guardrail-version.architecture.test.ts`; imports `IO_GUARDRAIL_BLOCKED_INPUT_MESSAGE` from `src/implementations/bedrock/converse-generation.ts` (D-195) |
| Freshness field on every answer and refusal | `index: { updatedAt, stale, partial }` |
| Stale-index rule | [D-75](../decision-log.md#d-75) |
| Release rule, 1 release, the MVP | [D-213](../decision-log.md#d-213) |
| Calibration needs owner golden set and pass marks | D-213; the Deployer calibrates it in `DEPLOYER.md` section 5, check 8, step 6 |
| Eval harness rules | `eval/AGENTS.md` |
| Retrieval score rejection | D-24 |
| Denied topics trial | [D-155](../decision-log.md#d-155) |

## Consequences

An honest refusal replaces a confident guess, and some correct answers are refused when the score falls below the threshold.

The threshold has no calibrated value. The values 0.7 and 0.6 stay provisional until the owner supplies the golden set and pass marks.

The non-answer check adds 1 model call per grounded answer, and none when `NON_ANSWER_CHECK=off`. It fails open, so during an outage the system returns the grounded answer.

The grounding guardrail has 1 writer, a custom resource. Its policy must always carry `tierConfig`.

We revisit this decision when the company evaluation gives real scores, or when CloudFormation gets a grounding tier property.
