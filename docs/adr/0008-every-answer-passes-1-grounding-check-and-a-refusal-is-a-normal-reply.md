# ADR-0008 - Every answer passes 1 grounding check, and a refusal is a normal reply

- **Status:** accepted
- **Date:** 2026-06-23
- **Decision:** Every answer path ends in the answer policy, the only grounding check, which refuses an answer that the cited evidence does not support, at a provisional threshold, and which also runs a non-answer check.
- **Decided by:** owner

## Context

The system answers questions from internal documents. A model can write a confident answer that the retrieved passages do not support, and for an internal tool a refusal costs less than a confident wrong answer.

Bedrock offers a contextual grounding check through its guardrails. It scores an answer against 3 inputs, which are the source (the evidence), the query and the answer, and Bedrock rejects the call when the query is missing.

The grounding check alone is not enough, and 2 cases show why:

- A faithful non-answer, such as "I couldn't find this in the docs", does not contradict the evidence, so grounding passes it.
- A follow-up answer with a small reasoning step, such as "1 week" said as "7 days", scored 0.11 on the Classic tier in a dev test, and the Classic tier refuses it. AWS states that Classic "does not support conversational use cases". On dev, the Standard tier passed these answers and still blocked every wrong or invented claim, in 11 cases.

Nobody has calibrated the threshold. The Owner picks it from the first real-corpus Evaluation run.

## Decision

We run 1 grounding check for every answer, and a refusal is a normal reply. This decision does not cover the index status read, which never stops an answer.

Every answer path ends in the answer policy, and this is the only grounding check. It calls the Bedrock guardrail with a contextual-grounding policy and all 3 inputs. The adapter clamps the inputs to the eu-west-1 limits: the query to 1,000 characters, the source to 50,000 and the answer to 5,000. For a follow-up question, the grounding source holds the passages the answer cites, including passages that earlier turns of the same conversation cited and that the prompt carried again. The 50,000-character limit carries an accepted risk.

When the check fails, the reply is marked as refused and carries the standard refusal text. The audit record keeps the trace event of each block, so we can tune the threshold.

The threshold is provisional. The code has its own default of 0.7, and production must set the threshold in its deployment settings. Production sets 0.6, and a dev deploy runs 0.6 only when it passes the threshold as context. We chose 0.6 without company evaluation scores. On the Standard tier the scores we have seen are 1 for a correct answer, 0 for wrong facts and 0.6 for a hedged 2-step inference. AWS blocks below the threshold, so 0.6 passes the hedged inference and every wrong fact still blocks.

The grounding guardrail runs on the Standard tier through the EU cross-Region guardrail profile, with 1 filter, grounding. The relevance filter waits for its own test. The grounding inputs (question, answer and cited passages) can be processed in eu-central-1, eu-west-1, eu-west-3 or eu-north-1, so the EU-only rule holds.

CloudFormation has no grounding tier property on its guardrail resource. In order to set the tier, a custom resource creates, updates and deletes the grounding guardrail, and it is the only writer of that guardrail. The custom resource sends the full policy, tier setting included, on create and on every update: AWS says that an update without it resets the tier to Classic. It also installs the latest SDK, because the runtime SDK can drop the new field. The published version is a native CloudFormation resource. The guardrail must move to a native resource when CloudFormation has the property. A deployment setting chooses the tier of the input-output guardrail: Classic by default, or Standard. The grounding guardrail is always Standard.

After grounding passes, the non-answer check asks a model for 1 word, ANSWERED or NO_ANSWER, through the Bedrock Converse API. The answer policy refuses only on an explicit NO_ANSWER. When the Non-answer check is unsure, it returns ANSWERED, and when it is down, the system returns the grounded answer without the check. An environment setting turns the check off. The table at the end lists the reply rules for a refused turn.

A second guardrail runs in the generation call. It has no grounding filter, so the answer policy stays the only grounding check, and it has no topic policy. It blocks prompt attacks and harmful content in the question, and it masks 6 types of personal data in the answer. Names, emails, phones and usernames stay visible. A blocked question is a refusal with the guardrail block text, and the audit record names the input block as its trace event. A change to the threshold, a message or the profile creates a new version of the grounding guardrail. A change to the personal data list, a filter strength or the tier creates a new version of the input-output guardrail. An architecture test pins both.

- We considered a minimum retrieval score as the answerability check. We did not choose it because in-corpus and out-of-corpus top scores overlap on our corpus.
- We considered denied topics in the input-output guardrail. We did not choose them because a trial blocked fair questions.

## Consequences

- A refusal replaces a confident guess, and some correct answers are refused when the score falls below the threshold.
- The threshold has no calibrated value. The code default and the production value stay provisional until the Owner picks a value from the first real-corpus Evaluation run.
- The non-answer check adds 1 model call per grounded answer, and none when it is turned off. When it is down, the system returns the grounded answer without the check.
- The grounding guardrail has 1 writer, a custom resource, and its policy must always carry the tier setting.
- We revisit this decision when the company Evaluation gives real scores, or when CloudFormation gets a grounding tier property.

## Where it lives

| What | Where |
| --- | --- |
| The grounding check | `AnswerPolicy.finalise`; the only grounding check (D-49) |
| Grounding call | `ApplyGuardrail` |
| Grounding adapter and input limits | `src/implementations/bedrock/guardrails-grounding.ts` |
| 50,000-character source limit, accepted risk | D-289 |
| Refused reply | `refused: true` |
| Refusal text | `REFUSAL_TEXT` |
| Guardrail block text | `GUARDRAIL_BLOCK_TEXT` |
| Threshold | `groundingThreshold` row in `contracts/query-settings.ts`, which holds the code default; context `groundingThreshold`; dev `--context groundingThreshold`; production in `deployment/production.json` (D-292, D-293) |
| Guardrail profile and filters | `eu.guardrail.v1:0`; filter `GROUNDING`; `RELEVANCE` not used |
| Grounding guardrail custom resource | `AwsCustomResource` `GroundingGuardrail` in `infra/constructs/query-guardrails.ts`; guardrail name `rag-grounding-guardrail`; policy carries `tierConfig` |
| CloudFormation resources | `AWS::Bedrock::Guardrail` (no tier property), `AWS::Bedrock::GuardrailVersion` |
| Tier setting of the input-output guardrail | context `guardrailTier`, `classic` (default) or `standard` |
| Non-answer check | `BedrockNonAnswerCheck`; reply text rules D-294 |
| Backend failure on an empty model reply | `generation/backend-unavailable` |
| Non-answer check switch | `NON_ANSWER_CHECK=off` |
| Reply rule: a NO_ANSWER turn | counts as refused in the response, the audit record and the evaluation, with no citations; the user reads the model's own reply, not the standard refusal text |
| Reply rule: a reply equal to the guardrail block text | becomes the standard refusal text, because the frontend finds a guardrail block by text |
| Reply rule: a grounding refusal, or an empty draft with no guardrail block | the standard refusal text |
| Reply rule: an empty draft marked as a guardrail block | the guardrail block text |
| Reply rule: a refused turn in the conversation | stored with an empty answer and no sources |
| Question block text | "I can't help with this request." |
| Prompt attack filter on the question | `PROMPT_ATTACK` at HIGH |
| Non-answer model | `nonAnswerCheckModelArn`, else `modelArn` |
| Content filters on the question | `SEXUAL`, `HATE` at HIGH; `VIOLENCE`, `INSULTS`, `MISCONDUCT` at MEDIUM |
| Masked personal data types | `ADDRESS`, `PASSWORD`, `AWS_ACCESS_KEY`, `AWS_SECRET_KEY`, `CREDIT_DEBIT_CARD_NUMBER`, `UK_NATIONAL_INSURANCE_NUMBER` |
| Trace event of a blocked question | `guardrail-intervened/input` |
| Version fingerprint test | `tests/architecture/guardrail-version.architecture.test.ts`; imports `IO_GUARDRAIL_BLOCKED_INPUT_MESSAGE` from `contracts/runtime-constants.ts` (D-195) |
| Release rule, 1 release, the MVP | [D-213](../decision-log.md#d-213) |
| Calibration needs the real-corpus Evaluation set and pass marks | D-213; the Deployer runs the Evaluation in [Company evaluation set](../deploy/company-evaluation-set.md), and the Owner picks the value (step 6 of that page) |
| Evaluation rules | `eval/AGENTS.md` |
| Index status read never stops an answer | [ADR-0027](0027-a-stale-or-unreadable-index-still-answers-and-says-so.md) |
| Retrieval score rejection | D-24 |
| Denied topics trial | [D-155](../decision-log.md#d-155) |

## Related pages

- [ADR index](index.md): every ADR by theme, and the entry point to the decisions.
- [Answer policy](../system/architecture.md#stage-8-answer-policy): how the code runs the grounding check.
- [Chat messages](../system/chat-messages.md): the refusal texts that the reader sees.
