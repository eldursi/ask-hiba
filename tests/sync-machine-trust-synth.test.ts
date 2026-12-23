// Owner decision (D-339): the 2 sync machines have fixed names, so each machine's execution role can trust
// Step Functions only for that 1 machine of this account (`aws:SourceArn` and `aws:SourceAccount`).
import { describe, it, expect } from 'vitest';
import { synthIngestion } from './support/synth.js';

const template = synthIngestion({ gitlabProjects: 'team/a', confluenceSpaces: 'ENG' });
const MACHINES = [
  { id: 'ImportSource', name: 'AskHibaIngestionStack-import-source' },
  { id: 'IndexSource', name: 'AskHibaIngestionStack-index-source' },
] as const;

const resourceStarting = (type: string, prefix: string) => {
  const found = Object.entries(template.findResources(type)).filter(([id]) => id.startsWith(prefix));
  expect(found, `${type} ${prefix}`).toHaveLength(1);
  return found[0]!;
};

describe.each(MACHINES)('$id machine', ({ id, name }) => {
  it(`has the fixed name ${name}`, () => {
    const [, machine] = resourceStarting('AWS::StepFunctions::StateMachine', `${id}Machine`);
    expect(machine.Properties.StateMachineName).toBe(name);
  });

  it('its execution role trusts Step Functions only for this machine of this account', () => {
    const [, machine] = resourceStarting('AWS::StepFunctions::StateMachine', `${id}Machine`);
    const roleId = (machine.Properties.RoleArn as { 'Fn::GetAtt': [string, string] })['Fn::GetAtt'][0];
    const role = template.findResources('AWS::IAM::Role')[roleId]!;
    const statements = role.Properties.AssumeRolePolicyDocument.Statement as {
      Principal: unknown;
      Condition?: Record<string, Record<string, unknown>>;
    }[];
    expect(statements).toHaveLength(1);
    expect(statements[0]!.Principal).toEqual({ Service: 'states.amazonaws.com' });
    const condition = statements[0]!.Condition!;
    expect(condition.StringEquals).toEqual({ 'aws:SourceAccount': { Ref: 'AWS::AccountId' } });
    const sourceArn = JSON.stringify(condition.ArnLike?.['aws:SourceArn']);
    expect(sourceArn).toContain(`:stateMachine:${name}`);
    expect(sourceArn).not.toContain('*');
  });
});
