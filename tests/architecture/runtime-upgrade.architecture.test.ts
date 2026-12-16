// Pins the Lambda runtime baseline (D-66): target-stack functions run Node.js 24 (the ingestion Lambdas too, ADR-0025).
// Must not pass on a stack that still has an older runtime; bump it with a decision-log entry.
import { describe, expect, it } from 'vitest';
import { Match } from 'aws-cdk-lib/assertions';
import { importerProperties, synthStacks } from '../support/synth.js';

describe('architecture: supported Lambda runtime baseline', () => {
  it('uses Node.js 24 for target-stack functions', () => {
    const { ingestionTemplate, retrievalTemplate } = synthStacks({}, true);

    for (const source of ['gitlab', 'confluence']) {
      ingestionTemplate.hasResourceProperties('AWS::Lambda::Function', importerProperties(source));
    }
    // No function in either stack is left on another runtime: the query Lambda, the importers, the
    // Budget watcher and the CDK-provided functions. The production synth has no sample-corpus seed.
    for (const template of [ingestionTemplate, retrievalTemplate]) {
      for (const [id, fn] of Object.entries(template.findResources('AWS::Lambda::Function'))) {
        expect(fn.Properties.Runtime, `${id} runs Node.js 24`).toBe('nodejs24.x');
      }
    }
    retrievalTemplate.hasResourceProperties('AWS::Lambda::Function', {
      Handler: 'index.handler',
      Environment: Match.objectLike({ Variables: Match.objectLike({ CONVERSATION_TABLE_NAME: Match.anyValue() }) }),
    });
  });
});
