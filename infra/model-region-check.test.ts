// Deploy-time model Region check (extends assertEuModelArn). Prompts carry
// retrieved document text, so every region a model call can reach must be an allowed European
// region. Synth stays AWS-free: the deploy tooling resolves profiles through a resolver interface, and
// these tests drive the check with a fake one.
import { describe, expect, it } from 'vitest';
import { EU_INFERENCE_REGIONS } from './config.js';
import {
  checkModelRegion,
  EU_GUARDRAIL_PROFILE_ID,
  guardrailProfileArn,
  parseGetInferenceProfile,
  type InferenceProfileResolver,
} from './model-region-check.js';

const ACCOUNT = '111122223333';
const EU_PROFILE = `arn:aws:bedrock:eu-west-1:${ACCOUNT}:inference-profile/eu.anthropic.claude-haiku-4-5-20251001-v1:0`;
const APP_PROFILE = `arn:aws:bedrock:eu-west-1:${ACCOUNT}:application-inference-profile/a1b2c3d4e5f6`;
const fm = (region: string, id = 'anthropic.claude-haiku-4-5-20251001-v1:0') =>
  `arn:aws:bedrock:${region}::foundation-model/${id}`;

const fakeResolver = (profiles: Record<string, { regions: string[] }>): InferenceProfileResolver => {
  return (arn) => {
    const p = profiles[arn];
    if (!p) throw new Error(`fake resolver: unknown ${arn}`);
    return { modelArns: p.regions.map((r) => fm(r)) };
  };
};

describe('model Region check at deploy', () => {
  it('defaults the allowed set to the 6 EU Regions the eu. profiles route to', () => {
    expect([...EU_INFERENCE_REGIONS].sort()).toEqual([
      'eu-central-1',
      'eu-north-1',
      'eu-south-1',
      'eu-south-2',
      'eu-west-1',
      'eu-west-3',
    ]);
  });

  it.each(['eu-west-2', 'eu-central-2'])('refuses %s by default: London and Zurich are not EU', (region) => {
    const resolver = fakeResolver({ [APP_PROFILE]: { regions: ['eu-west-1', region] } });
    expect(() => checkModelRegion([{ name: 'modelArn', arn: APP_PROFILE }], resolver)).toThrow(new RegExp(region));
  });

  it('passes a profile whose destinations are all allowed, and reports them', () => {
    const resolver = fakeResolver({
      [EU_PROFILE]: { regions: ['eu-west-1', 'eu-central-1', 'eu-west-3', 'eu-north-1'] },
    });
    expect(checkModelRegion([{ name: 'modelArn', arn: EU_PROFILE }], resolver)).toEqual([
      { name: 'modelArn', arn: EU_PROFILE, destinations: ['eu-central-1', 'eu-north-1', 'eu-west-1', 'eu-west-3'] },
    ]);
  });

  it('refuses a profile with any destination outside the allowed regions', () => {
    const resolver = fakeResolver({ [EU_PROFILE]: { regions: ['eu-west-1', 'us-east-1'] } });
    expect(() => checkModelRegion([{ name: 'modelArn', arn: EU_PROFILE }], resolver)).toThrow(/modelArn.*us-east-1/);
  });

  it('refuses an application profile whose destinations include a non-allowed region', () => {
    const resolver = fakeResolver({ [APP_PROFILE]: { regions: ['eu-west-1', 'il-central-1'] } });
    expect(() => checkModelRegion([{ name: 'modelArn', arn: APP_PROFILE }], resolver)).toThrow(/il-central-1/);
  });

  it('passes an application profile whose destinations are all allowed', () => {
    const resolver = fakeResolver({ [APP_PROFILE]: { regions: ['eu-west-1', 'eu-central-1'] } });
    expect(checkModelRegion([{ name: 'modelArn', arn: APP_PROFILE }], resolver)[0].destinations).toEqual([
      'eu-central-1',
      'eu-west-1',
    ]);
  });

  it('refuses a profile that resolves to no models, because nothing is proven', () => {
    const resolver: InferenceProfileResolver = () => ({ modelArns: [] });
    expect(() => checkModelRegion([{ name: 'modelArn', arn: APP_PROFILE }], resolver)).toThrow(/no destination/);
  });

  it('requires a foundation-model ARN to be in eu-west-1, in-region with the data', () => {
    const none = fakeResolver({});
    expect(checkModelRegion([{ name: 'modelArn', arn: fm('eu-west-1') }], none)[0].destinations).toEqual(['eu-west-1']);
    expect(() => checkModelRegion([{ name: 'modelArn', arn: fm('eu-central-1') }], none)).toThrow(/eu-west-1/);
  });

  it('lets a reranker foundation-model ARN sit in an allowed EU region (Rerank exists only in eu-central-1)', () => {
    const none = fakeResolver({});
    const rerank = fm('eu-central-1', 'cohere.rerank-v3-5:0');
    expect(checkModelRegion([{ name: 'rerankerModelArn', arn: rerank, reranker: true }], none)[0].destinations).toEqual(
      ['eu-central-1'],
    );
    expect(() =>
      checkModelRegion(
        [{ name: 'rerankerModelArn', arn: fm('us-west-2', 'cohere.rerank-v3-5:0'), reranker: true }],
        none,
      ),
    ).toThrow(/us-west-2/);
  });

  it('refuses a reranker outside eu-central-1: the Rerank client calls only that Region', () => {
    const none = fakeResolver({});
    expect(() =>
      checkModelRegion(
        [{ name: 'rerankerModelArn', arn: fm('eu-west-1', 'cohere.rerank-v3-5:0'), reranker: true }],
        none,
      ),
    ).toThrow(/eu-central-1/);
  });

  it('checks the eu. guardrail profile against its documented destinations without resolving it', () => {
    const neverCalled: InferenceProfileResolver = () => {
      throw new Error('GetInferenceProfile cannot resolve a guardrail profile');
    };
    const guardrail = `arn:aws:bedrock:eu-west-1:${ACCOUNT}:guardrail-profile/eu.guardrail.v1:0`;
    expect(checkModelRegion([{ name: 'guardrailProfile', arn: guardrail }], neverCalled)[0].destinations).toEqual([
      'eu-central-1',
      'eu-north-1',
      'eu-west-1',
      'eu-west-3',
    ]);
    const us = `arn:aws:bedrock:us-east-1:${ACCOUNT}:guardrail-profile/us.guardrail.v1:0`;
    expect(() => checkModelRegion([{ name: 'guardrailProfile', arn: us }], neverCalled)).toThrow(/guardrailProfile/);
  });

  // The Standard tier routes guardrail calls through this profile, so the deploy
  // check receives its ARN, built from the same constant the guardrail construct uses.
  it('builds the guardrail profile ARN the deploy check receives', () => {
    expect(guardrailProfileArn('eu-west-1', ACCOUNT)).toBe(
      `arn:aws:bedrock:eu-west-1:${ACCOUNT}:guardrail-profile/${EU_GUARDRAIL_PROFILE_ID}`,
    );
  });

  it('refuses an ARN it cannot classify rather than letting it through', () => {
    expect(() =>
      checkModelRegion(
        [{ name: 'modelArn', arn: 'arn:aws:bedrock:eu-west-1:1:provisioned-model/x' }],
        fakeResolver({}),
      ),
    ).toThrow(/cannot classify/);
  });

  it('names every refused model at once', () => {
    const resolver = fakeResolver({ [EU_PROFILE]: { regions: ['us-east-1'] } });
    expect(() =>
      checkModelRegion(
        [
          { name: 'modelArn', arn: EU_PROFILE },
          { name: 'nonAnswerCheckModelArn', arn: fm('eu-north-1') },
        ],
        resolver,
      ),
    ).toThrow(/modelArn[\s\S]*nonAnswerCheckModelArn/);
  });
});

describe('GetInferenceProfile response parsing (the production resolver contract)', () => {
  it('reads models[].modelArn', () => {
    const json = JSON.stringify({
      inferenceProfileArn: APP_PROFILE,
      type: 'APPLICATION',
      models: [{ modelArn: fm('eu-west-1') }, { modelArn: fm('eu-central-1') }],
    });
    expect(parseGetInferenceProfile(json)).toEqual({ modelArns: [fm('eu-west-1'), fm('eu-central-1')] });
  });

  it('refuses a response without a models list', () => {
    expect(() => parseGetInferenceProfile(JSON.stringify({ type: 'APPLICATION' }))).toThrow(/models/);
  });
});
