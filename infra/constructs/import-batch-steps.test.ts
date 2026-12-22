// Continuation, Retry-After and safe child failure outcomes.
import { describe, expect, it } from 'vitest';
import { Stack } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { DefinitionBody, QueryLanguage, StateMachine } from 'aws-cdk-lib/aws-stepfunctions';
import { buildImportProcessor } from './import-batch-steps.js';
import { definitions, simulate, TaskFailure, type TaskCall } from '../../tests/support/asl-simulator.js';
import { testApp } from '../../tests/support/test-app.js';

const stack = new Stack(testApp(), 'ImportProcessorTest');
new StateMachine(stack, 'Machine', {
  queryLanguage: QueryLanguage.JSONATA,
  definitionBody: DefinitionBody.fromChainable(buildImportProcessor(stack)),
});
const definition = Object.values(definitions(Template.fromStack(stack)))[0]!;
const input = { source: 'gitlab', projectOrSpace: 'group/project', functionArn: 'worker', owner: 'import#run' };
const run = (answer: (call: TaskCall) => unknown) => simulate(definition, answer, { input });

describe('CallImporter child', () => {
  it('has the 5 approved states', () => {
    expect(Object.keys(definition.States).sort()).toEqual([
      'CallImporter',
      'ImporterAnswer?',
      'ReturnImportResult',
      'ReturnUnsafeWrites',
      'WaitForRetryAfter',
    ]);
  });

  it('keeps starting batches while the importer reports more, then returns the completed import', () => {
    let calls = 0;
    const result = run(() => ({ Payload: ++calls <= 9 ? { status: 'more' } : { status: 'complete', partial: false } }));
    expect(calls).toBe(10);
    expect(result.status).toBe('SUCCEEDED');
    expect(result.output).toEqual({ projectOrSpace: 'group/project', status: 'complete', partial: false });
  });

  it('waits for the full requested delay without a separate wait cap', () => {
    let calls = 0;
    const result = run(() => ({
      Payload: ++calls === 1 ? { status: 'retry', retryAfterSeconds: 7200 } : { status: 'complete', partial: true },
    }));
    expect(result.visited).toContain('WaitForRetryAfter');
    expect(result.output).toEqual({ projectOrSpace: 'group/project', status: 'complete', partial: true });
  });

  it('returns a safe document-read failure without aborting the Map', () => {
    const result = run(() => ({ Payload: { status: 'failed', error: 'DocumentReadFailed' } }));
    expect(result.status).toBe('SUCCEEDED');
    expect(result.output).toEqual({ projectOrSpace: 'group/project', status: 'failed', error: 'DocumentReadFailed' });
  });

  for (const error of [
    'States.Timeout',
    'Sandbox.Timedout',
    'ScopeOwned',
    'CorpusWriteRefused',
    'LockLost',
    'StateCorruptError',
  ]) {
    it(`returns unsafe writes after ${error}, without repeating the document-writing invocation`, () => {
      const result = run(() => {
        throw new TaskFailure(error);
      });
      expect(result.calls).toHaveLength(1);
      expect(result.output).toEqual({ projectOrSpace: 'group/project', status: 'unsafe', error });
    });
  }

  it('retries only a refused call, which never ran', () => {
    let refused = 2;
    const result = run(() => {
      if (refused-- > 0) throw new TaskFailure('Lambda.TooManyRequestsException');
      return { Payload: { status: 'complete', partial: false } };
    });
    expect(result.calls).toHaveLength(3);
    expect(result.output).toMatchObject({ status: 'complete' });
  });

  for (const response of [{ status: 'busy' }, { status: 'complete' }, { status: 'retry', retryAfterSeconds: -1 }]) {
    it(`handles an unexpected response safely: ${JSON.stringify(response)}`, () => {
      expect(run(() => ({ Payload: response })).output).toMatchObject({
        status: 'unsafe',
        error: 'InvalidImportResult',
      });
    });
  }
});
