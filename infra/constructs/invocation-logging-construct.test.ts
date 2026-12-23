// Bedrock model invocation logging is opt-in by context `invocationLogging=on`: 1 setting per
// account and Region. The logs hold prompts and answers before masking, so the log group is
// KMS-encrypted, kept 30 days and masks personal data on read.
import { describe, it, expect } from 'vitest';
import { Match, type Template } from 'aws-cdk-lib/assertions';
import { synthRetrieval } from '../../tests/support/synth.js';

const LOG_GROUP = '/ask-hiba/bedrock-invocations';

const retrieval = (context: Record<string, unknown> = {}): Template => synthRetrieval(context);

describe('Bedrock model invocation logging', () => {
  it('keeps the account logging configuration when its log group and key are retained', () => {
    const t = synthRetrieval({ invocationLogging: 'on' }, true);
    const configs = Object.values(t.findResources('Custom::AWS')).filter((r) =>
      JSON.stringify(r.Properties.Create).includes('PutModelInvocationLoggingConfiguration'),
    );
    expect(configs).toHaveLength(1);
    expect(configs[0]!.Properties).not.toHaveProperty('Delete');
    expect(configs[0]!.Properties.Update).toEqual(configs[0]!.Properties.Create);
    t.hasResource('AWS::Logs::LogGroup', { Properties: { LogGroupName: LOG_GROUP }, DeletionPolicy: 'Retain' });
    t.hasResource('AWS::KMS::Key', { DeletionPolicy: 'Retain' });
  });

  it('is off unless the context turns it on', () => {
    const t = retrieval({});
    t.resourcePropertiesCountIs('AWS::Logs::LogGroup', { LogGroupName: LOG_GROUP }, 0);
    expect(JSON.stringify(t.findResources('Custom::AWS'))).not.toContain('PutModelInvocationLoggingConfiguration');
  });

  it('rejects a value that is not on or off', () => {
    expect(() => retrieval({ invocationLogging: 'yes' })).toThrow(/invocationLogging context must be on or off/);
  });

  describe('when on', () => {
    const t = retrieval({ invocationLogging: 'on' });

    it('writes to a KMS-encrypted log group kept 30 days, with a data protection policy', () => {
      t.hasResourceProperties('AWS::Logs::LogGroup', {
        LogGroupName: LOG_GROUP,
        RetentionInDays: 30,
        KmsKeyId: Match.anyValue(),
        DataProtectionPolicy: Match.objectLike({
          Statement: Match.arrayWith([
            Match.objectLike({ Operation: Match.objectLike({ Deidentify: Match.anyValue() }) }),
          ]),
        }),
      });
      t.hasResourceProperties('AWS::KMS::Key', { EnableKeyRotation: true });
    });

    it("lets only this account's Bedrock assume the delivery role", () => {
      t.hasResourceProperties('AWS::IAM::Role', {
        AssumeRolePolicyDocument: Match.objectLike({
          Statement: Match.arrayWith([
            Match.objectLike({
              Principal: { Service: 'bedrock.amazonaws.com' },
              Condition: Match.objectLike({
                StringEquals: { 'aws:SourceAccount': Match.anyValue() },
                ArnLike: { 'aws:SourceArn': Match.anyValue() },
              }),
            }),
          ]),
        }),
      });
    });

    it('sets the configuration with text delivery on, and removes it when the stack goes', () => {
      const custom = JSON.stringify(t.findResources('Custom::AWS'));
      expect(custom).toContain('PutModelInvocationLoggingConfiguration');
      expect(custom).toContain('textDataDeliveryEnabled');
      expect(custom).toContain('DeleteModelInvocationLoggingConfiguration');
      expect(custom).toContain(LOG_GROUP);
    });

    it('attaches an explicit 30-day operational log group to the Config custom resource and leaves no Lambda unbounded', () => {
      const logGroups = t.findResources('AWS::Logs::LogGroup');
      const configLogs = Object.entries(logGroups).filter(([id]) => id.includes('InvocationLoggingConfigLogs'));
      expect(configLogs).toHaveLength(1);
      expect(configLogs[0]![1].Properties).toMatchObject({ RetentionInDays: 30 });

      for (const [id, fn] of Object.entries(t.findResources('AWS::Lambda::Function'))) {
        const logging = (fn.Properties as { LoggingConfig?: { LogGroup?: unknown } }).LoggingConfig;
        expect(Boolean(logging?.LogGroup), `Lambda ${id} has no explicit LogGroup`).toBe(true);
      }
    });
  });
});
