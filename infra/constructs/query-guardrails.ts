// The 2 Bedrock guardrails of the query path and their published versions: the contextual grounding
// guardrail (BLOCK-only) and the input-output guardrail (question filters, answer PII masks).
// A guardrail-policy change touches only this file. Not a Construct: the resources are created in the
// caller's scope. The grounding guardrail is a custom resource (D-291).
import { createHash } from 'node:crypto';
import { Stack } from 'aws-cdk-lib';
import { CfnGuardrail, CfnGuardrailVersion } from 'aws-cdk-lib/aws-bedrock';
import { PolicyStatement } from 'aws-cdk-lib/aws-iam';
import {
  AwsCustomResource,
  AwsCustomResourcePolicy,
  PhysicalResourceId,
  PhysicalResourceIdReference,
  type AwsSdkCall,
} from 'aws-cdk-lib/custom-resources';
import type { Construct } from 'constructs';
import { COST_TAG_KEY, COST_TAG_VALUE, ENV } from '../config.js';
import { scopedName } from '../deployment-name.js';
import { opsLogGroup } from './log-retention.js';
import { EU_GUARDRAIL_PROFILE_ID, guardrailProfileArn, guardrailProfileDestinations } from '../config.js';
import type { GuardrailTier, QueryContext } from '../../contracts/query-settings.js';
import { IO_GUARDRAIL_BLOCKED_INPUT_MESSAGE } from '../../contracts/runtime-constants.js';

// Content filters the input-output guardrail applies to the question. The answer is not
// content-filtered: it is generated from the indexed corpus and grounded in the Answer policy.
// VIOLENCE, INSULTS and MISCONDUCT are MEDIUM: on HIGH they trip on ordinary ops words
// ("kill the process", "attack surface") from employees.
const INPUT_CONTENT_FILTERS = {
  SEXUAL: 'HIGH',
  HATE: 'HIGH',
  VIOLENCE: 'MEDIUM',
  INSULTS: 'MEDIUM',
  MISCONDUCT: 'MEDIUM',
} as const;
const PROMPT_ATTACK_STRENGTH = 'HIGH';
// PII the input-output guardrail masks in the answer (ANONYMIZE, output only): credentials and
// personal identifiers that have no place in an answer.
const OUTPUT_PII_ENTITIES = [
  'ADDRESS',
  'PASSWORD',
  'AWS_ACCESS_KEY',
  'AWS_SECRET_KEY',
  'CREDIT_DEBIT_CARD_NUMBER',
  'UK_NATIONAL_INSURANCE_NUMBER',
] as const;
// NAME is not masked: team names double as first names and came back as `{NAME}`.
// EMAIL, PHONE and USERNAME are not masked: employees ask HIBA who to contact.
//
// The version description names the tier and a short fingerprint of the policy: the PII
// list, each content filter as `TYPE=STRENGTH`, and the 2 blocked messages. `Description` is the only property
// that makes CloudFormation replace the version, so a changed policy must change it, or the old
// version stays live. Order in the list does not matter; the input and output messages are labelled, so
// swapping them changes the description. Only letters, digits,
// spaces, commas, dots and hyphens are used; the Bedrock limit is 1-200 characters
// (https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-resource-bedrock-guardrailversion.html).
export const ioGuardrailVersionDescription = (
  tier: GuardrailTier,
  policy: readonly string[],
  blockedInputMessage: string,
  blockedOutputMessage: string,
): string => {
  const fingerprint = createHash('sha256')
    .update([...policy].sort().join(',') + `\ninput:${blockedInputMessage}\noutput:${blockedOutputMessage}`)
    .digest('hex')
    .slice(0, 8);
  return `Input filters and output PII masking, tier ${tier}, policy ${fingerprint}, D-125. New version cut per tier, filter, PII list or message change.`;
};

// The grounding version description: the literal threshold (so the console shows what a version holds),
// the tier, and a fingerprint of the rest of the policy (the 2 messages and the guardrail profile). A
// change to any of them updates only the draft, so it must change the description to cut a new version.
export const groundingGuardrailVersionDescription = (threshold: number, policy: readonly string[]): string => {
  const fingerprint = createHash('sha256')
    .update([...policy].sort().join('\n'))
    .digest('hex')
    .slice(0, 8);
  return `Contextual grounding threshold ${threshold}, tier standard, policy ${fingerprint} (ADR-0008, D-291). New version cut per policy change.`;
};

export interface QueryGuardrails {
  // The query Lambda env values (GUARDRAIL_ID, GUARDRAIL_VERSION, IO_GUARDRAIL_ID, IO_GUARDRAIL_VERSION).
  readonly env: {
    readonly guardrailId: string;
    readonly guardrailVersion: string;
    readonly ioGuardrailId: string;
    readonly ioGuardrailVersion: string;
  };
  // Every resource bedrock:ApplyGuardrail needs: both guardrails and the EU guardrail profile in each
  // destination Region.
  readonly applyResources: readonly string[];
  // Both guardrails with their published versions: the dashboard's text-unit widget.
  readonly versions: ReadonlyArray<{ readonly arn: string; readonly version: string }>;
}

export const createQueryGuardrails = (
  scope: Construct,
  settings: Pick<QueryContext, 'groundingThreshold' | 'guardrailTier'>,
): QueryGuardrails => {
  const stack = Stack.of(scope);
  // Guardrail: contextual grounding, BLOCK-only (rule 5). The threshold is a placeholder
  // until the eval harness calibrates it. Bound once and used by both the guardrail and the version
  // description below, so the enforced number and the named number cannot drift apart.
  const groundingThreshold = settings.groundingThreshold;
  // Context `guardrailTier` sets the input-output guardrail's tier only. The Standard tier needs a
  // cross-Region guardrail profile: the EU one, whose destinations the deploy-time model Region check
  // verifies (infra/model-region-check.ts).
  const guardrailTier = settings.guardrailTier;
  const profileArn = guardrailProfileArn(ENV.region, stack.account);
  const crossRegionConfig =
    guardrailTier === 'standard' ? { crossRegionConfig: { guardrailProfileArn: profileArn } } : {};

  // The grounding guardrail always runs on the Standard tier (ADR-0008 amendment, D-291): it passes
  // answers with a small reasoning step that Classic refuses, and still blocks wrong facts (dev
  // experiment, 11 cases). CloudFormation's
  // AWS::Bedrock::Guardrail cannot set the grounding tier, so an AwsCustomResource owns this guardrail:
  // it is the only writer, and it sends the full policy, tierConfig included, on create and on every
  // update (AWS: an update without tierConfig resets the tier to CLASSIC). Move it back to a native
  // resource when CloudFormation has the property.
  const blockedInputMessaging = 'This request cannot be processed.';
  const blockedOutputsMessaging = "I couldn't find a grounded answer in the docs.";
  const groundingPolicy = {
    name: scopedName(scope, 'ask-hiba-grounding-guardrail'),
    blockedInputMessaging,
    blockedOutputsMessaging,
    contextualGroundingPolicyConfig: {
      // BLOCK and enabled are explicit: without an action the filter can default to NONE (detect
      // only) and ungrounded answers ship. The runtime implementation also refuses the request when no
      // GROUNDING filter ran, so grounding holds even if this config drifts. GROUNDING only: RELEVANCE
      // waits for its own test (owner decision).
      filtersConfig: [{ type: 'GROUNDING', threshold: groundingThreshold, action: 'BLOCK', enabled: true }],
      tierConfig: { tierName: 'STANDARD' },
    },
    crossRegionConfig: { guardrailProfileIdentifier: profileArn },
  };
  // Create and Update must return the same fields: the attributes are the last call's response.
  const outputPaths = ['guardrailId', 'guardrailArn'];
  const physicalResourceId = PhysicalResourceId.fromResponse('guardrailId');
  const onCreate: AwsSdkCall = {
    service: 'Bedrock',
    action: 'createGuardrail',
    outputPaths,
    physicalResourceId,
    // Stack tags do not reach a resource made by an API call; the cost tag must.
    parameters: { ...groundingPolicy, tags: [{ key: COST_TAG_KEY, value: COST_TAG_VALUE }] },
  };
  const onUpdate: AwsSdkCall = {
    service: 'Bedrock',
    action: 'updateGuardrail',
    outputPaths,
    physicalResourceId,
    parameters: { guardrailIdentifier: new PhysicalResourceIdReference(), ...groundingPolicy },
  };
  const onDelete: AwsSdkCall = {
    service: 'Bedrock',
    action: 'deleteGuardrail',
    parameters: { guardrailIdentifier: new PhysicalResourceIdReference() },
    ignoreErrorCodesMatching: 'ResourceNotFoundException',
  };
  const grounding = new AwsCustomResource(scope, 'GroundingGuardrail', {
    onCreate,
    onUpdate,
    onDelete,
    policy: AwsCustomResourcePolicy.fromStatements([
      // AWS "Permissions for using cross-Region inference with Amazon Bedrock Guardrails": the guardrail
      // and the profile in the source Region. TagResource for the cost tag on create.
      new PolicyStatement({
        actions: [
          'bedrock:CreateGuardrail',
          'bedrock:UpdateGuardrail',
          'bedrock:DeleteGuardrail',
          'bedrock:GetGuardrail',
          'bedrock:TagResource',
        ],
        resources: [stack.formatArn({ service: 'bedrock', resource: 'guardrail', resourceName: '*' }), profileArn],
      }),
    ]),
    // tierConfig for grounding is a recent field: the Lambda runtime's bundled SDK may not know the
    // field and would drop it silently, leaving the guardrail on Classic. So the latest SDK is installed.
    // Kept on because AWS does not publish the SDK version bundled in nodejs24.x (it varies by Region
    // and runtime release), so no version is known to have the field (docs/system/status-and-risks.md).
    installLatestAwsSdk: true,
    logGroup: opsLogGroup(scope, 'GroundingGuardrailLogs'),
  });
  const groundingId = grounding.getResponseField('guardrailId');
  const groundingArn = grounding.getResponseField('guardrailArn');
  // The immutable snapshot the query Lambda calls (GUARDRAIL_VERSION), never DRAFT: DRAFT can be
  // changed in the console with no CloudFormation event, so nobody could say which threshold
  // answered a query. A GuardrailVersion has only 2 properties, and only `Description`
  // forces a new version: a policy change updates the guardrail draft in place, so the
  // description carries the threshold and a fingerprint of the rest of the policy, or the Lambda keeps
  // calling the old snapshot. AWS: https://docs.aws.amazon.com/bedrock/latest/userguide/guardrails-manage-versions.html
  // CloudFormation creates the new version before it deletes the old one, so /query never calls a
  // deleted version. A version made right after the update holds the new policy (measured on dev).
  const guardrailVersion = new CfnGuardrailVersion(scope, 'GuardrailVersion', {
    guardrailIdentifier: groundingId,
    description: groundingGuardrailVersionDescription(groundingThreshold, [
      blockedInputMessaging,
      blockedOutputsMessaging,
      EU_GUARDRAIL_PROFILE_ID,
      'GROUNDING',
      'BLOCK',
    ]),
  });

  const ioBlockedOutputMessage = 'This answer cannot be shown.';
  // A second, non-grounding guardrail, applied in the generation call to the question (prompt
  // attack, content filters) and the answer (PII masking). It has no grounding filter: grounding
  // stays the single check in the Answer policy. Versioned like the grounding guardrail.
  const ioGuardrail = new CfnGuardrail(scope, 'InputOutputGuardrail', {
    ...crossRegionConfig,
    name: scopedName(scope, 'ask-hiba-input-output-guardrail'),
    blockedInputMessaging: IO_GUARDRAIL_BLOCKED_INPUT_MESSAGE,
    blockedOutputsMessaging: ioBlockedOutputMessage,
    contentPolicyConfig: {
      contentFiltersTierConfig: { tierName: guardrailTier === 'standard' ? 'STANDARD' : 'CLASSIC' },
      filtersConfig: [
        // A prompt-attack filter applies to input only; AWS requires its output strength NONE.
        {
          type: 'PROMPT_ATTACK',
          inputStrength: PROMPT_ATTACK_STRENGTH,
          outputStrength: 'NONE',
          inputAction: 'BLOCK',
          inputEnabled: true,
        },
        ...Object.entries(INPUT_CONTENT_FILTERS).map(([type, inputStrength]) => ({
          type,
          inputStrength,
          inputAction: 'BLOCK',
          inputEnabled: true,
          outputStrength: 'NONE',
          outputEnabled: false,
        })),
      ],
    },
    sensitiveInformationPolicyConfig: {
      piiEntitiesConfig: OUTPUT_PII_ENTITIES.map((type) => ({
        type,
        action: 'ANONYMIZE',
        inputEnabled: false,
        outputEnabled: true,
        outputAction: 'ANONYMIZE',
      })),
    },
  });
  const ioGuardrailVersion = new CfnGuardrailVersion(scope, 'InputOutputGuardrailVersion', {
    guardrailIdentifier: ioGuardrail.attrGuardrailId,
    description: ioGuardrailVersionDescription(
      guardrailTier,
      [
        ...OUTPUT_PII_ENTITIES,
        `PROMPT_ATTACK=${PROMPT_ATTACK_STRENGTH}`,
        ...Object.entries(INPUT_CONTENT_FILTERS).map(([type, strength]) => `${type}=${strength}`),
      ],
      IO_GUARDRAIL_BLOCKED_INPUT_MESSAGE,
      ioBlockedOutputMessage,
    ),
  });
  // Grounding calls (always) and input-output calls (on `standard`) may run in each documented
  // destination Region of the EU profile, and the role needs ApplyGuardrail on the profile ARN in every one.
  const guardrailProfileResources = guardrailProfileDestinations(ENV.region).map((region) =>
    guardrailProfileArn(region, stack.account),
  );

  return {
    env: {
      guardrailId: groundingId,
      guardrailVersion: guardrailVersion.attrVersion,
      ioGuardrailId: ioGuardrail.attrGuardrailId,
      ioGuardrailVersion: ioGuardrailVersion.attrVersion,
    },
    applyResources: [groundingArn, ioGuardrail.attrGuardrailArn, ...guardrailProfileResources],
    versions: [
      { arn: groundingArn, version: guardrailVersion.attrVersion },
      { arn: ioGuardrail.attrGuardrailArn, version: ioGuardrailVersion.attrVersion },
    ],
  };
};
