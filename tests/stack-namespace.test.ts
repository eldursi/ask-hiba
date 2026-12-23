// Every stack the app synthesizes starts with `AskHiba`. Another project in the shared dev account
// owns stacks such as `IngestionStack`; a stack with the same name would deploy as an update to that
// project's live stack, with no error. A prefix rule, not a name list, so a new AskHiba stack passes.
import { describe, it, expect } from 'vitest';
import { Stack } from 'aws-cdk-lib';
import { buildApp } from '../infra/app.js';
import { NO_BUNDLING, TEST_EMBEDDING_MODEL_ARN, testOutdir } from './support/test-app.js';

describe('every stack is AskHiba*-namespaced, so a deploy cannot update a neighbour', () => {
  const stackNames = buildApp({ ...NO_BUNDLING, embeddingModelArn: TEST_EMBEDDING_MODEL_ARN }, testOutdir())
    .node.children.filter((c): c is Stack => Stack.isStack(c))
    .map((s) => s.stackName);

  it('gives every stack the AskHiba prefix', () => {
    expect(stackNames.length).toBeGreaterThan(0);
    expect(stackNames.filter((n) => !n.startsWith('AskHiba'))).toEqual([]);
  });
});
