// Architecture test: a guardrail setting change must cut a new GuardrailVersion.
// A version has only GuardrailIdentifier and Description, and a guardrail change updates only the
// working draft, so each version Description carries the settings it was cut from (AWS: "Changes to
// the working draft are not automatically reflected in existing versions").
import { describe, it, expect } from 'vitest';
import { type Template } from 'aws-cdk-lib/assertions';
import {
  groundingGuardrailVersionDescription,
  ioGuardrailVersionDescription,
} from '../../infra/constructs/query-guardrails.js';
import { EU_GUARDRAIL_PROFILE_ID } from '../../infra/model-region-check.js';
import { IO_GUARDRAIL_BLOCKED_INPUT_MESSAGE } from '../../contracts/runtime-constants.js';
import { groundingGuardrailCalls, queryLambdaEnv, synthRetrieval } from '../support/synth.js';

type CfnProps = Record<string, unknown>;

// The single GROUNDING GuardrailVersion resource synthesized at a given threshold, as CloudFormation
// sees it. The stack also has an input-output guardrail, so the grounding version is picked by its
// description; there must be exactly one.
const guardrailVersionProps = (template: Template): CfnProps => {
  const found = template.findResources('AWS::Bedrock::GuardrailVersion');
  const grounding = Object.values(found)
    .map((r) => (r as { Properties: CfnProps }).Properties)
    .filter((p) => String(p.Description).startsWith('Contextual grounding'));
  expect(grounding, 'exactly one grounding AWS::Bedrock::GuardrailVersion per stack').toHaveLength(1);
  return grounding[0];
};

const retrievalStackVersion = (threshold: string): CfnProps => {
  return guardrailVersionProps(synthRetrieval({ groundingThreshold: threshold }));
};

// The grounding threshold is a deploy-time knob; if tuning it does not cut a new version, it does nothing.
describe('architecture: grounding threshold cuts a new guardrail version', () => {
  // The load-bearing assertion: two different thresholds must produce two DIFFERENT version
  // resources, so CloudFormation replaces the version and the Lambda's GUARDRAIL_VERSION moves.
  it('synthesizes a different GuardrailVersion resource for a different threshold', () => {
    const low = retrievalStackVersion('0.7');
    const high = retrievalStackVersion('0.95');
    expect(high).not.toEqual(low);
  });

  // The version's Description must name the LITERAL threshold (not a hash), so the Bedrock console
  // shows which threshold each version snapshots. Also pins the two structural constraints that
  // make the fix work at all: GuardrailVersion accepts only GuardrailIdentifier + Description, and
  // Description is limited to 1-200 characters.
  it('names the literal threshold in the version description', () => {
    for (const threshold of ['0.7', '0.95']) {
      const props = retrievalStackVersion(threshold);
      expect(Object.keys(props).sort()).toEqual(['Description', 'GuardrailIdentifier']);
      const description = props.Description;
      expect(typeof description).toBe('string');
      expect(description as string).toContain(threshold);
      expect((description as string).length).toBeGreaterThanOrEqual(1);
      expect((description as string).length).toBeLessThanOrEqual(200);
    }
  });

  // A changed message or guardrail profile updates only the draft, so the description also carries a
  // fingerprint of them; otherwise the Lambda keeps calling the old snapshot.
  it('fingerprints the messages and the profile in the description, next to the literal threshold', () => {
    const a = groundingGuardrailVersionDescription(0.7, ['message a', 'profile p']);
    expect(groundingGuardrailVersionDescription(0.7, ['message b', 'profile p'])).not.toEqual(a);
    expect(groundingGuardrailVersionDescription(0.7, ['message a', 'profile q'])).not.toEqual(a);
    expect(groundingGuardrailVersionDescription(0.7, ['profile p', 'message a'])).toEqual(a);
    const description = retrievalStackVersion('0.7').Description as string;
    expect(description).toMatch(/^Contextual grounding threshold 0\.7, tier standard, policy [0-9a-f]{8}/);
    expect(description).toMatch(/^[A-Za-z0-9 ,.\-()]{1,200}$/);
    // The synthesized description is the helper applied to the values the Update call sends, in the order
    // the construct lists them: a policy field dropped from the production list would not change the fingerprint.
    const params = groundingGuardrailCalls(synthRetrieval()).update.parameters;
    expect(JSON.stringify(params.crossRegionConfig)).toContain(EU_GUARDRAIL_PROFILE_ID);
    const threshold = (params.contextualGroundingPolicyConfig as { filtersConfig: { threshold: number }[] })
      .filtersConfig[0].threshold;
    expect(description).toEqual(
      groundingGuardrailVersionDescription(threshold, [
        params.blockedInputMessaging as string,
        params.blockedOutputsMessaging as string,
        EU_GUARDRAIL_PROFILE_ID,
        'GROUNDING',
        'BLOCK',
      ]),
    );
  });

  // An unset threshold states the value it snapshots, so a deploy that adds an explicit
  // `groundingThreshold=0.7` (the same value) synthesizes the same version.
  it('states the default threshold when none is configured', () => {
    const props = guardrailVersionProps(synthRetrieval());
    expect(props.Description as string).toContain('0.7');
    expect(retrievalStackVersion('0.7')).toEqual(props);
  });
});

// The grounding guardrail runs on the Standard tier through the EU guardrail profile (ADR-0008 amendment,
// D-291). CloudFormation's AWS::Bedrock::Guardrail cannot set the grounding tier, so an AwsCustomResource
// creates, updates and deletes it, and sends the full policy, tier included, on every update (an update
// without tierConfig resets the tier to CLASSIC). A second, native guardrail screens the question (prompt
// attack, content filters) and masks PII in the answer, in-call on Converse; context guardrailTier sets its
// tier only. Grounding stays the single check in the Answer policy, so the second guardrail carries no grounding filter.
describe('architecture: guardrail tier, EU guardrail profile and input-output filters', () => {
  type Resource = { Properties: CfnProps };
  const EU_PROFILE = 'guardrail-profile/eu.guardrail.v1:0';

  const retrievalTemplate = (context: Record<string, string> = {}): Template => synthRetrieval(context);
  // The input-output guardrail is the only native guardrail; the grounding guardrail is a Custom::AWS.
  const guardrails = (template: Template): { io: CfnProps } => {
    const all = Object.values(template.findResources('AWS::Bedrock::Guardrail')).map((r) => (r as Resource).Properties);
    expect(all, 'only the input-output guardrail is native').toHaveLength(1);
    expect(all[0].ContextualGroundingPolicyConfig).toBeUndefined();
    return { io: all[0] };
  };
  const filters = (io: CfnProps) =>
    (io.ContentPolicyConfig as { FiltersConfig: Record<string, unknown>[] }).FiltersConfig;

  it('creates, updates and deletes the grounding guardrail by AwsCustomResource, Standard tier, GROUNDING only', () => {
    const calls = groundingGuardrailCalls(retrievalTemplate());
    expect(calls.create.action).toBe('createGuardrail');
    expect(calls.update.action).toBe('updateGuardrail');
    expect(calls.delete.action).toBe('deleteGuardrail');
    for (const call of [calls.create, calls.update]) {
      const params = call.parameters;
      expect(params.name).toBe('ask-hiba-grounding-guardrail');
      expect(params.contextualGroundingPolicyConfig).toEqual({
        filtersConfig: [{ type: 'GROUNDING', threshold: 0.7, action: 'BLOCK', enabled: true }],
        tierConfig: { tierName: 'STANDARD' },
      });
      expect(JSON.stringify(params.crossRegionConfig)).toContain(EU_PROFILE);
      expect(call.physicalResourceId).toEqual({ responsePath: 'guardrailId' });
      expect(call.outputPaths).toEqual(['guardrailId', 'guardrailArn']);
    }
    // Update and Delete name the guardrail by the physical id CloudFormation holds, never a fixed id.
    expect(calls.update.parameters.guardrailIdentifier).toBe('PHYSICAL:RESOURCEID:');
    expect(calls.delete.parameters.guardrailIdentifier).toBe('PHYSICAL:RESOURCEID:');
    expect(calls.delete.ignoreErrorCodesMatching).toBe('ResourceNotFoundException');
    // The cost tag: stack tags do not reach a resource created by an API call.
    expect(calls.create.parameters.tags).toEqual([{ key: 'project', value: 'ask-hiba' }]);
    // tierConfig for grounding is newer than the Lambda runtime SDK, which could drop it silently.
    expect(calls.resource.InstallLatestAwsSdk).toBe(true);
  });

  it('keeps the grounding guardrail on Standard whatever guardrailTier says', () => {
    for (const tier of ['classic', 'standard']) {
      const params = groundingGuardrailCalls(retrievalTemplate({ guardrailTier: tier })).update.parameters as CfnProps;
      expect(params.contextualGroundingPolicyConfig).toMatchObject({ tierConfig: { tierName: 'STANDARD' } });
    }
  });

  it('changes the Update call when the threshold changes, so CloudFormation sends the new policy', () => {
    const update = (threshold: string) =>
      JSON.stringify(groundingGuardrailCalls(retrievalTemplate({ groundingThreshold: threshold })).update);
    expect(update('0.95')).not.toEqual(update('0.7'));
    expect(update('0.95')).toContain('0.95');
  });

  it('hands the grounding guardrail id and its published version to the query Lambda', () => {
    const template = retrievalTemplate();
    const { logicalId } = groundingGuardrailCalls(template);
    const env = queryLambdaEnv(template);
    expect(env.GUARDRAIL_ID).toEqual({ 'Fn::GetAtt': [logicalId, 'guardrailId'] });
    const version = Object.entries(template.findResources('AWS::Bedrock::GuardrailVersion')).find(([, r]) =>
      String((r as Resource).Properties.Description).startsWith('Contextual grounding'),
    )!;
    expect((version[1] as Resource).Properties.GuardrailIdentifier).toEqual({
      'Fn::GetAtt': [logicalId, 'guardrailId'],
    });
    expect(env.GUARDRAIL_VERSION).toEqual({ 'Fn::GetAtt': [version[0], 'Version'] });
  });

  it('synthesizes 1 native and 1 custom-resource guardrail, each with its own version', () => {
    const template = retrievalTemplate();
    guardrails(template);
    template.resourceCountIs('AWS::Bedrock::GuardrailVersion', 2);
  });

  it('screens the question with prompt-attack and content filters, and never filters the answer with them', () => {
    const { io } = guardrails(retrievalTemplate());
    const byType = Object.fromEntries(filters(io).map((f) => [f.Type, f]));
    expect(byType.PROMPT_ATTACK).toMatchObject({ InputStrength: 'HIGH', OutputStrength: 'NONE' });
    // MEDIUM for the 3 filters that trip on ordinary ops words ("kill the process").
    const strengths: Record<string, string> = {
      SEXUAL: 'HIGH',
      HATE: 'HIGH',
      VIOLENCE: 'MEDIUM',
      INSULTS: 'MEDIUM',
      MISCONDUCT: 'MEDIUM',
    };
    for (const [type, strength] of Object.entries(strengths)) {
      expect(byType[type], type).toMatchObject({
        InputStrength: strength,
        InputEnabled: true,
        OutputStrength: 'NONE',
        OutputEnabled: false,
      });
    }
  });

  it('masks PII in the answer (ANONYMIZE on output only) and carries no grounding filter', () => {
    const { io } = guardrails(retrievalTemplate());
    const pii = (io.SensitiveInformationPolicyConfig as { PiiEntitiesConfig: Record<string, unknown>[] })
      .PiiEntitiesConfig;
    expect(pii.length).toBeGreaterThan(0);
    for (const entity of pii) {
      expect(entity).toMatchObject({
        Action: 'ANONYMIZE',
        InputEnabled: false,
        OutputEnabled: true,
        OutputAction: 'ANONYMIZE',
      });
    }
    expect(io.ContextualGroundingPolicyConfig).toBeUndefined();
  });

  it('defaults the input-output guardrail to the Classic tier with no cross-Region profile', () => {
    const { io } = guardrails(retrievalTemplate());
    expect(io.CrossRegionConfig).toBeUndefined();
    expect(io.ContentPolicyConfig).toMatchObject({ ContentFiltersTierConfig: { TierName: 'CLASSIC' } });
  });

  it('routes the input-output guardrail through the EU guardrail profile on guardrailTier=standard', () => {
    const { io } = guardrails(retrievalTemplate({ guardrailTier: 'standard' }));
    expect(JSON.stringify(io.CrossRegionConfig)).toContain(EU_PROFILE);
    expect(io.ContentPolicyConfig).toMatchObject({ ContentFiltersTierConfig: { TierName: 'STANDARD' } });
  });

  it('cuts a new input-output version when guardrailTier changes; the grounding version always names Standard', () => {
    const versions = (t: Template) =>
      Object.values(t.findResources('AWS::Bedrock::GuardrailVersion')).map((r) =>
        String((r as Resource).Properties.Description),
      );
    const io = (t: Template) => versions(t).filter((d) => d.startsWith('Input filters'));
    expect(io(retrievalTemplate())[0]).toContain('tier classic');
    expect(io(retrievalTemplate({ guardrailTier: 'standard' }))[0]).toContain('tier standard');
    for (const tier of ['classic', 'standard']) {
      const grounding = versions(retrievalTemplate({ guardrailTier: tier })).filter((d) =>
        d.startsWith('Contextual grounding'),
      );
      expect(grounding[0]).toContain('tier standard');
    }
  });

  it('refuses an unknown guardrailTier at synth', () => {
    expect(() => retrievalTemplate({ guardrailTier: 'premium' })).toThrow(/guardrailTier/);
  });

  // When the guardrail trace is missing, the implementation tells an input block from an output
  // intervention by this message alone. If the two strings drift apart, such an input block is
  // audited as an output intervention.
  it('blocks the question with the message the implementation reads as an input block', () => {
    const { io } = guardrails(retrievalTemplate());
    expect(io.BlockedInputMessaging).toBe(IO_GUARDRAIL_BLOCKED_INPUT_MESSAGE);
    expect(io.BlockedOutputsMessaging).not.toBe(IO_GUARDRAIL_BLOCKED_INPUT_MESSAGE);
  });

  it('hands the input-output guardrail id and version to the query Lambda', () => {
    const env = queryLambdaEnv(retrievalTemplate());
    expect(env.IO_GUARDRAIL_ID).toBeDefined();
    expect(env.IO_GUARDRAIL_VERSION).toBeDefined();
  });
});

// The output PII list leaves NAME, EMAIL, PHONE and USERNAME unmasked (employees ask who to contact,
// and team names double as first names), and the input-output
// version description carries a fingerprint of the list, so a changed list cuts a new version.
describe('architecture: output PII list and its version fingerprint', () => {
  const ioVersionDescription = (context: Record<string, string> = {}): string => {
    const template = synthRetrieval(context);
    const versions = Object.values(template.findResources('AWS::Bedrock::GuardrailVersion'))
      .map((r) => String((r as { Properties: CfnProps }).Properties.Description))
      .filter((d) => d.startsWith('Input filters'));
    expect(versions).toHaveLength(1);
    return versions[0];
  };

  it('does not mask NAME, EMAIL, PHONE or USERNAME, and still masks the other 6 entities', () => {
    const template = synthRetrieval();
    const io = Object.values(template.findResources('AWS::Bedrock::Guardrail'))
      .map((r) => (r as { Properties: CfnProps }).Properties)
      .find((p) => p.ContextualGroundingPolicyConfig === undefined)!;
    const types = (
      io.SensitiveInformationPolicyConfig as { PiiEntitiesConfig: { Type: string }[] }
    ).PiiEntitiesConfig.map((e) => e.Type).sort();
    expect(types).toEqual([
      'ADDRESS',
      'AWS_ACCESS_KEY',
      'AWS_SECRET_KEY',
      'CREDIT_DEBIT_CARD_NUMBER',
      'PASSWORD',
      'UK_NATIONAL_INSURANCE_NUMBER',
    ]);
  });

  it('gives 2 different PII lists 2 different descriptions, and the same list the same one', () => {
    const a = ioGuardrailVersionDescription('classic', ['EMAIL', 'PHONE'], 'in', 'out');
    const b = ioGuardrailVersionDescription('classic', ['EMAIL', 'PHONE', 'NAME'], 'in', 'out');
    expect(a).not.toEqual(b);
    expect(ioGuardrailVersionDescription('classic', ['PHONE', 'EMAIL'], 'in', 'out')).toEqual(a);
    expect(ioGuardrailVersionDescription('standard', ['EMAIL', 'PHONE'], 'in', 'out')).not.toEqual(a);
  });

  // A filter strength change alone must also cut a new version, so the fingerprint covers
  // the content filters as well as the PII list.
  it('fingerprints the synthesized PII list and filter strengths together', () => {
    const template = synthRetrieval();
    const io = Object.values(template.findResources('AWS::Bedrock::Guardrail'))
      .map((r) => (r as { Properties: CfnProps }).Properties)
      .find((p) => p.ContextualGroundingPolicyConfig === undefined)!;
    const pii = (
      io.SensitiveInformationPolicyConfig as { PiiEntitiesConfig: { Type: string }[] }
    ).PiiEntitiesConfig.map((e) => e.Type);
    const filterItems = (
      io.ContentPolicyConfig as { FiltersConfig: { Type: string; InputStrength: string }[] }
    ).FiltersConfig.map((f) => `${f.Type}=${f.InputStrength}`);
    expect(ioVersionDescription()).toEqual(
      ioGuardrailVersionDescription(
        'classic',
        [...pii, ...filterItems],
        io.BlockedInputMessaging as string,
        io.BlockedOutputsMessaging as string,
      ),
    );
    expect(ioGuardrailVersionDescription('classic', ['EMAIL', 'VIOLENCE=HIGH'], 'in', 'out')).not.toEqual(
      ioGuardrailVersionDescription('classic', ['EMAIL', 'VIOLENCE=MEDIUM'], 'in', 'out'),
    );
  });

  // The 2 blocked messages are part of the guardrail, so editing either must cut a new version. They are
  // labelled, so swapping them is also a change.
  it('gives a changed input message, a changed output message and swapped messages different descriptions', () => {
    const base = ioGuardrailVersionDescription('classic', ['EMAIL'], 'in', 'out');
    expect(ioGuardrailVersionDescription('classic', ['EMAIL'], 'in', 'out')).toEqual(base);
    expect(ioGuardrailVersionDescription('classic', ['EMAIL'], 'in changed', 'out')).not.toEqual(base);
    expect(ioGuardrailVersionDescription('classic', ['EMAIL'], 'in', 'out changed')).not.toEqual(base);
    expect(ioGuardrailVersionDescription('classic', ['EMAIL'], 'out', 'in')).not.toEqual(base);
  });

  it('keeps the tier and stays within 1-200 safe characters in the synthesized description', () => {
    const description = ioVersionDescription();
    expect(description).toContain('tier classic');
    // biome-ignore lint/complexity/noUselessEscapeInRegex: architecture test stays code-unchanged (AGENTS.md rule 9)
    expect(description).toMatch(/^[A-Za-z0-9 ,.\-]{1,200}$/);
    expect(ioVersionDescription({ guardrailTier: 'standard' })).toContain('tier standard');
  });
});
