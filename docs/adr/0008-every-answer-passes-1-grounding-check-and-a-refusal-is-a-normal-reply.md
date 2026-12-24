# ADR-0008: Every answer passes 1 Grounding check, and a refusal is a normal reply

- **Status:** accepted
- **Date:** 2026-06-23
- **Decision:** The Answer policy puts every answer through 1 Grounding check and a Non-answer check, and a refusal, the reply when the cited evidence does not support the answer, is a normal reply.
- **Decided by:** Hiba Eldursi

## Context

The system answers questions from internal documents, and Bedrock offers a contextual grounding check through its Guardrails. The check scores an answer against 3 inputs, which are the source (the evidence), the query and the answer, and Bedrock rejects the call when the query is missing.

A model can write a confident answer that the retrieved passages do not support. The Grounding check alone is not enough, and 2 cases show why:

- A faithful non-answer, such as "I couldn't find this in the docs", does not contradict the evidence, so grounding passes it.
- A follow-up answer with a small reasoning step, such as "1 week" said as "7 days", scored 0.11 on the Classic tier of the Bedrock Guardrail, the older of its 2 tiers, in a dev test, and the Classic tier refuses it. AWS states that Classic "does not support conversational use cases". On dev, the Standard tier passed these answers and still blocked every wrong or invented claim, in 11 cases.

For an internal tool, a refusal costs less than a confident wrong answer.

## Decision

We run 1 Grounding check for every answer, and a refusal is a normal reply.

Every answer path ends in the Answer policy, and this is the only Grounding check. It calls the Bedrock Guardrail with a contextual-grounding policy and all 3 inputs. The code that calls the Guardrail cuts each input to the eu-west-1 limits: the query to 1,000 characters, the source to 50,000 and the answer to 5,000. For a follow-up question, the grounding source holds the passages the answer cites, including passages that earlier questions in the same conversation cited and that the generation prompt included again. The 50,000-character limit on the source is an accepted risk.

When the check fails, the reply is marked as refused and carries the standard refusal text. The audit record keeps the Guardrail trace event for each block (the Guardrail's own record of what it blocked), so we can tune the grounding threshold, which is the grounding score below which the check blocks an answer.

We set a configurable threshold to refuse unsupported answers, and it stays provisional until the Owner calibrates it. The deployment settings hold the value (see the Threshold row under Where it lives). We chose 0.6 for production without company evaluation scores. A dev deploy runs 0.6 only when it passes the threshold as context. On the Standard tier the scores we have seen are 1 for a correct answer, 0 for wrong facts and 0.6 for a hedged 2-step inference. AWS blocks below the threshold, so 0.6 passes the hedged inference and every wrong fact still blocks.

The grounding Guardrail runs on the Standard tier through the EU cross-Region Guardrail profile, with 1 filter, grounding. We do not use the relevance filter until it has its own test. The grounding inputs (question, answer and cited passages) can be processed in eu-central-1, eu-west-1, eu-west-3 or eu-north-1, so the EU-only rule holds.

CloudFormation has no grounding tier property on its Guardrail resource. To set the tier, a CloudFormation custom resource that calls the Bedrock API directly is the only writer of the grounding Guardrail, and it always sends the full policy, tier setting included, because AWS resets the tier to Classic on an update without it. The Guardrail must move to a native resource when CloudFormation has the property.

After grounding passes, the Non-answer check asks a model for 1 word, `ANSWERED` or `NO_ANSWER`, through the Bedrock Converse API. The Answer policy refuses only on an explicit `NO_ANSWER`. When the Non-answer check is unsure, it returns `ANSWERED`, and when it is down, the system returns the grounded answer without the check. An environment setting turns the check off.

The [Answer policy stage](../system/question-path-reference.md#stage-8-answer-policy) and [Chat messages](../system/chat-messages.md) give the text that a refused turn shows. A refused turn is stored in the conversation with an empty answer and no sources.

A second Guardrail, the input-output Guardrail, runs in the generation call. It has no grounding filter, so the Answer policy stays the only Grounding check. It blocks prompt attacks and harmful content in the question and masks personal data in the answer; [AWS resources](../system/aws-resources.md#amazon-bedrock-guardrails) lists its filters. A deployment setting chooses its tier (see the Where it lives table), and the grounding Guardrail is always Standard. A change to either Guardrail's settings creates a new version, and an architecture test pins both versions.

This decision does not cover the index status read, which never stops an answer.

- We considered a minimum retrieval score as the answerability check. We did not choose it because in-corpus and out-of-corpus top scores overlap on our corpus.
- We considered denied topics in the input-output Guardrail. We did not choose them because a trial blocked fair questions.

## Consequences

- A refusal replaces a confident guess, and some correct answers are refused when the score falls below the threshold.
- Nobody has calibrated the threshold. The code default (0.7) and the production value (0.6) stay provisional until the Owner picks 1 value from the first real-corpus Evaluation run.
- The Non-answer check adds 1 model call per grounded answer, and none when it is turned off. When it is down, the system returns the grounded answer without the check.
- The grounding Guardrail has 1 writer, a custom resource, and its policy must always carry the tier setting.
- We revisit this decision when the company Evaluation gives real scores, or when CloudFormation gets a grounding tier property.

## Where it lives

| What | Where |
| --- | --- |
| The Grounding check | `AnswerPolicy.finalise` ([Answer policy](../system/question-path-reference.md#stage-8-answer-policy)) |
| Grounding adapter and input limits | `src/implementations/bedrock/guardrails-grounding.ts` |
| Refusal text | `REFUSAL_TEXT`; the texts the reader sees are on [Chat messages](../system/chat-messages.md) |
| Threshold | `groundingThreshold` row in `contracts/query-settings.ts`, which holds the code default of 0.7; context `groundingThreshold`; dev `--context groundingThreshold`; production in `deployment/production.json` |
| Guardrail profile and filters | `eu.guardrail.v1:0`; filter `GROUNDING`; `RELEVANCE` not used |
| Grounding Guardrail custom resource | `AwsCustomResource` `GroundingGuardrail` in `infra/constructs/query-guardrails.ts`; Guardrail name `ask-hiba-grounding-guardrail`; policy carries `tierConfig` |
| Tier setting of the input-output Guardrail | context `guardrailTier`, `classic` (default) or `standard` |
| Non-answer check | `BedrockNonAnswerCheck` |
| Non-answer model | `nonAnswerCheckModelArn`, else `modelArn` |
| Calibration | [Company evaluation set](../deploy/company-evaluation-set.md), step 6 |
| Evaluation rules | `eval/AGENTS.md` |
| Index status read | [ADR-0027](0027-a-stale-or-unreadable-index-still-answers-and-says-so.md) |
