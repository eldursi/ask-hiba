// Pins AGENTS.md rule 1 (EU only): every CDK stack deploys to eu-west-1, so the service cannot
// drift into a non-approved AWS region.
import { describe, it, expect } from 'vitest';
import { Stack } from 'aws-cdk-lib';
import { buildApp } from '../../infra/app.js';
import { NO_BUNDLING, TEST_EMBEDDING_MODEL_ARN, testOutdir } from '../support/test-app.js';

describe('architecture: region pinned to eu-west-1 (#1)', () => {
  // Verifies every synthesized stack has the pinned region, because the docs and Bedrock
  // availability assumptions are scoped to Dublin.
  it('every stack in the app is eu-west-1', () => {
    const app = buildApp({ ...NO_BUNDLING, embeddingModelArn: TEST_EMBEDDING_MODEL_ARN }, testOutdir());
    const stacks = app.node.children.filter((c): c is Stack => Stack.isStack(c));
    expect(stacks.length).toBeGreaterThan(0);
    for (const stack of stacks) {
      expect(stack.region, `${stack.stackName} must be eu-west-1`).toBe('eu-west-1');
    }
  });
});
