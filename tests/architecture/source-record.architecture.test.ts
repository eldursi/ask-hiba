// Architecture test (ADR-0022, D-265): `source#<source>` has 1 writer,
// ingestion/aws/source-lock.ts, called only by FinaliseResult. `lock#<source>` has 2: source-lock.ts acquires and takes
// over ownership (the acceptance Lambda) and commits or releases it (FinaliseResult); ImportSource only marks
// it draining and releases it natively, with the conditions of contracts/source-record.contract.json.
// IndexSource's only own write is SaveJobIdOnLock: `indexJobId` on its own record, on the same condition.
// A request that is sent keeps ownership for IndexSource.
// The commit decision (COMPLETE job, 0 failed documents, complete import) is tested in
// ingestion/handlers/finalise-index.test.ts; here the assertions read the synthesized state graph.
import { describe, it, expect } from 'vitest';
import { synthIngestion } from '../support/synth.js';
import sourceRecord from '../../contracts/source-record.contract.json' with { type: 'json' };

type State = Record<string, unknown> & {
  Type: string;
  Next?: string;
  Default?: string;
  Resource?: string;
  Choices?: Record<string, unknown>[];
  Catch?: { Next: string }[];
  Parameters?: Record<string, unknown>;
  Branches?: { States: Record<string, State> }[];
  ItemProcessor?: { States: Record<string, State> };
};

const template = synthIngestion({ gitlabProjects: 'team/repo-a', confluenceSpaces: 'ENG' });

// The states of 1 machine, Parallel branches flattened in. Each CloudFormation token becomes its own
// JSON text (quotes swapped), so 2 states that name the same function compare equal.
const states = (machine: 'ImportSource' | 'IndexSource'): Record<string, State> => {
  const found = Object.entries(template.findResources('AWS::StepFunctions::StateMachine')).filter(([id]) =>
    id.startsWith(machine),
  );
  expect(found.length).toBe(1);
  const parts = (found[0]![1].Properties.DefinitionString as { 'Fn::Join': [string, unknown[]] })['Fn::Join'][1];
  const text = parts.map((p) => (typeof p === 'string' ? p : JSON.stringify(p).replace(/"/g, "'"))).join('');
  const flat = (all: Record<string, State>): Record<string, State> =>
    Object.assign(
      {},
      all,
      ...Object.values(all).flatMap((s) =>
        [...(s.Branches ?? []), ...(s.ItemProcessor ? [s.ItemProcessor] : [])].map((b) => flat(b.States)),
      ),
    );
  return flat((JSON.parse(text) as { States: Record<string, State> }).States);
};

// Every state that can transition into `target`, with the transition that does it.
const into = (all: Record<string, State>, target: string): string[] => {
  const from: string[] = [];
  for (const [name, s] of Object.entries(all)) {
    if (s.Next === target) from.push(`${name}.Next`);
    if (s.Default === target) from.push(`${name}.Default`);
    s.Choices?.forEach((c, i) => {
      if (c.Next === target) from.push(`${name}.Choices[${i}]`);
    });
    s.Catch?.forEach((c, i) => {
      if (c.Next === target) from.push(`${name}.Catch[${i}]`);
    });
  }
  return from;
};

const IMPORT_OWNER = "{% 'import#' & $states.context.Execution.Name %}";

describe('architecture: the writers of the source record', () => {
  const indexSource = states('IndexSource');
  const importSource = states('ImportSource');
  const dynamo = (all: Record<string, State>) =>
    Object.entries(all).filter(([, s]) => (s.Resource ?? '').includes(':dynamodb:'));

  it('IndexSource only records its job id; ImportSource only marks draining and releases; all on the contract condition', () => {
    expect(dynamo(indexSource).map(([n]) => n)).toEqual(['SaveJobIdOnLock']);
    const record = indexSource.SaveJobIdOnLock!;
    expect(record.Resource).toBe('arn:aws:states:::dynamodb:updateItem');
    expect(record.Arguments).toMatchObject({
      UpdateExpression: 'SET indexJobId = :job',
      ConditionExpression: sourceRecord.lock.conditions.release,
      ExpressionAttributeValues: { ':me': { S: "{% 'index#' & $states.context.Execution.Name %}" } },
    });
    expect(into(indexSource, 'SaveJobIdOnLock')).toEqual(['StartIngestionJob.Next']);
    const writes = Object.fromEntries(dynamo(importSource));
    expect(Object.keys(writes).sort()).toEqual(['MarkLockDraining', 'ReleaseSourceLock']);
    expect(writes.MarkLockDraining!.Resource).toBe('arn:aws:states:::dynamodb:updateItem');
    expect(writes.ReleaseSourceLock!.Resource).toBe('arn:aws:states:::dynamodb:deleteItem');
    for (const name of ['MarkLockDraining', 'ReleaseSourceLock']) {
      const args = writes[name]!.Arguments as {
        ConditionExpression: string;
        ExpressionAttributeValues: { ':me': unknown };
      };
      expect(args.ConditionExpression, name).toBe(sourceRecord.lock.conditions.release);
      expect(args.ExpressionAttributeValues[':me'], name).toEqual({ S: IMPORT_OWNER });
    }
    expect(JSON.stringify(importSource)).not.toContain('source#');
  });

  it('IndexSource has 2 Lambda steps; only FinaliseResult can commit, and it runs only after the 1 start or a job read', () => {
    const lambdas = Object.entries(indexSource).filter(
      ([, s]) => s.Type === 'Task' && (s.Resource ?? '').includes(':lambda:'),
    );
    expect(lambdas.map(([n]) => n).sort()).toEqual(['AcceptIndexRequest', 'FinaliseResult']);
    expect(into(indexSource, 'FinaliseResult').sort()).toEqual([
      'CheckJobAndOutcome.Choices[2]',
      'GetJob.Catch[1]',
      'StartIngestionJob.Catch[0]',
    ]);
    expect(into(indexSource, 'StartIngestionJob')).toEqual(['AcceptIndexRequest.Next']);
    expect(indexSource.NotifyIndexFailed!.Next).toBe('IndexFailed');
  });

  it('ImportSource releases only after an error; a request that was sent keeps ownership for IndexSource', () => {
    expect(into(importSource, 'ReleaseSourceLock').sort()).toEqual(
      [
        'AcquireSourceLock.Catch[0]',
        'WaitForDrain.Next',
        'CheckCleanupAndResults.Default',
        'SendIndexRequest.Catch[0]',
      ].sort(),
    );
    expect(into(importSource, 'MarkLockDraining').sort()).toEqual(
      [
        'CleanupRemovedContent.Catch[0]',
        'ImportProjectsOrSpaces.Catch[0]',
        'CheckCleanupAndResults.Choices[1]',
        'ImportSafe?.Choices[0]',
      ].sort(),
    );
    expect(into(importSource, 'WaitForDrain')).toEqual(['MarkLockDraining.Next']); // a failed mark keeps ownership
    expect(importSource.MarkLockDraining!.Catch!.map((c) => c.Next)).toEqual(['NotifyImportFailed']);
    expect(importSource.SendIndexRequest!.Next).toBe('RequestSent');
    expect(importSource.RequestSent!.Type).toBe('Succeed');
  });
});
