// Owner decision: redrive of the sync machines stays denied. CDK adds `states:RedriveExecution` to the
// ImportSource Distributed Map policy; the grant must keep only the 3 actions the Map needs.
import { describe, it, expect } from 'vitest';
import { synthIngestion, policyStatements } from './support/synth.js';

const template = synthIngestion({ gitlabProjects: 'team/a', confluenceSpaces: 'ENG' });
const actions = (s: { Action: string | string[] }) => [s.Action].flat();

describe('ImportSource machine role', () => {
  it('no IAM policy statement allows states:RedriveExecution', () => {
    const allows = policyStatements(template).filter(
      (s) => s.Effect === 'Allow' && actions(s).includes('states:RedriveExecution'),
    );
    expect(allows).toEqual([]);
  });

  it('the Distributed Map policy still allows Start, Describe and Stop on the child executions', () => {
    const [entry] = Object.entries(template.findResources('AWS::IAM::Policy')).filter(([id]) =>
      id.startsWith('ImportSourceMachineDistributedMapPolicy'),
    );
    expect(entry, 'the Distributed Map policy').toBeDefined();
    const allowed = (entry![1].Properties.PolicyDocument.Statement as { Effect: string; Action: string | string[] }[])
      .filter((s) => s.Effect === 'Allow')
      .flatMap(actions);
    expect(allowed.sort()).toEqual(['states:DescribeExecution', 'states:StartExecution', 'states:StopExecution']);
  });
});
