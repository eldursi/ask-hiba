// The scheduled evaluation run: EventBridge → runner Lambda → /query, opt-in per deploy with
// `--context evalSchedule=<rate or cron expression>`. Off by default, because every run spends
// daily-cap units and production must not pay for it unasked.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it, expect, afterEach } from 'vitest';
import { Match, type Template } from 'aws-cdk-lib/assertions';
import { synthRetrieval } from '../../tests/support/synth.js';
import { evalFilesCopyCommand } from './evaluation-schedule-construct.js';

const retrievalTemplate = (context: Record<string, unknown> = {}): Template => synthRetrieval(context);

describe('scheduled evaluation run', () => {
  const scheduled = retrievalTemplate({ evalSchedule: 'rate(7 days)' });

  it('is absent unless the deploy asks for it', () => {
    const template = retrievalTemplate();
    template.resourceCountIs('AWS::Events::Rule', 0);
    template.resourcePropertiesCountIs(
      'AWS::Lambda::Function',
      {
        Environment: {
          Variables: Match.objectLike({ AUDIT_LOG_GROUP: Match.anyValue(), ASK_HIBA_BASE_URL: Match.anyValue() }),
        },
      },
      0,
    );
  });

  it('runs the runner Lambda on the configured schedule without retries', () => {
    scheduled.hasResourceProperties('AWS::Events::Rule', {
      ScheduleExpression: 'rate(7 days)',
      Targets: [Match.objectLike({ RetryPolicy: { MaximumRetryAttempts: 0 } })],
    });
  });

  it('points the runner at the /query API and the audit log group', () => {
    scheduled.hasResourceProperties('AWS::Lambda::Function', {
      Environment: {
        Variables: {
          ASK_HIBA_BASE_URL: Match.anyValue(),
          AUDIT_LOG_GROUP: Match.anyValue(),
        },
      },
    });
  });

  it('may read the audit log with logs:FilterLogEvents', () => {
    scheduled.hasResourceProperties('AWS::IAM::Policy', {
      PolicyDocument: {
        Statement: Match.arrayWith([Match.objectLike({ Action: 'logs:FilterLogEvents', Effect: 'Allow' })]),
      },
    });
  });

  it('rejects a schedule that is not a rate or cron expression at synth time', () => {
    expect(() => retrievalTemplate({ evalSchedule: 'weekly' })).toThrow(/evalSchedule/);
  });
});

describe('evaluation files shipped in the runner bundle', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });
  const evalDir = (companyFiles: boolean): string => {
    const dir = mkdtempSync(join(tmpdir(), 'ask-hiba-eval-'));
    dirs.push(dir);
    for (const name of ['evaluation_set.json', 'pass_marks.json']) writeFileSync(join(dir, name), '{}');
    if (companyFiles) {
      mkdirSync(join(dir, 'company'));
      for (const name of ['evaluation_set.json', 'pass_marks.json']) writeFileSync(join(dir, 'company', name), '{}');
    }
    return dir;
  };

  it('copies the company files when the company folder holds them', () => {
    const dir = evalDir(true);
    const command = evalFilesCopyCommand(dir, '/out', existsSync);
    expect(command).toContain(join(dir, 'company', 'evaluation_set.json'));
    expect(command).toContain(join(dir, 'company', 'pass_marks.json'));
  });

  it('copies the sample files when there is no company folder', () => {
    const dir = evalDir(false);
    const command = evalFilesCopyCommand(dir, '/out', existsSync);
    expect(command).toContain(join(dir, 'evaluation_set.json'));
    expect(command).not.toContain('company');
  });
});
