// createQueryGuardrails (infra/constructs/query-guardrails.ts): the query role may ApplyGuardrail on both
// guardrails it builds, so neither the grounding check nor the in-call guardrail is denied at runtime.
// The grounding guardrail always runs on the Standard tier through the EU guardrail profile (D-291), so
// the query role also needs ApplyGuardrail on that profile in each of its destination Regions.
import { describe, it, expect } from 'vitest';
import { guardrailProfileDestinations } from '../model-region-check.js';
import { groundingGuardrailCalls, synthRetrieval } from '../../tests/support/synth.js';

describe('query guardrails: ApplyGuardrail grant', () => {
  // Only the query role's policy: the custom resource's own policy also names the profile, so a
  // whole-template search could pass without the grant the runtime needs.
  const queryApplyResources = (template: ReturnType<typeof synthRetrieval>) =>
    JSON.stringify(
      Object.entries(template.findResources('AWS::IAM::Policy'))
        .filter(([id]) => id.startsWith('QueryApiQueryFn'))
        .flatMap(
          ([, p]) =>
            (p as { Properties: { PolicyDocument: { Statement: { Action: unknown; Resource: unknown }[] } } })
              .Properties.PolicyDocument.Statement,
        )
        .filter((s) => [s.Action].flat().includes('bedrock:ApplyGuardrail'))
        .map((s) => s.Resource),
    );

  it('grants bedrock:ApplyGuardrail on the input-output guardrail and the grounding guardrail', () => {
    const template = synthRetrieval();
    const resources = queryApplyResources(template);
    const native = Object.keys(template.findResources('AWS::Bedrock::Guardrail'));
    expect(native).toHaveLength(1);
    expect(resources).toContain(JSON.stringify({ 'Fn::GetAtt': [native[0], 'GuardrailArn'] }));
    const { logicalId } = groundingGuardrailCalls(template);
    expect(resources).toContain(JSON.stringify({ 'Fn::GetAtt': [logicalId, 'guardrailArn'] }));
  });

  it('grants bedrock:ApplyGuardrail on the EU guardrail profile in every destination Region, on the default context', () => {
    const resources = queryApplyResources(synthRetrieval());
    // Each profile ARN renders as Fn::Join of 'arn:aws:bedrock:<region>:', the account Ref and the profile path.
    // Foundation-model ARNs also name these Regions, so the whole ARN is matched, not the Region alone.
    for (const region of guardrailProfileDestinations('eu-west-1')) {
      expect(resources).toContain(
        JSON.stringify({
          'Fn::Join': [
            '',
            [`arn:aws:bedrock:${region}:`, { Ref: 'AWS::AccountId' }, ':guardrail-profile/eu.guardrail.v1:0'],
          ],
        }),
      );
    }
  });
});
