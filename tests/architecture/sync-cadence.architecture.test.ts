// Architecture test: the sync cadence survives 1 missed run. The schedule, a healthy run,
// the ownership expiries and the stale-index threshold live in different files; this test relates them, reading
// the deployed values from the synthesized stacks.
import { describe, it, expect } from 'vitest';
import type { Template } from 'aws-cdk-lib/assertions';
import {
  FRESHNESS_ALARM_WINDOW_HOURS,
  HEALTHY_RUN_HOURS,
  MAX_HEALTHY_LAST_COMPLETE_SYNC_SILENCE_HOURS,
  SYNC_SCHEDULE_HOURS_UTC,
} from '../../infra/constructs/sync-timing.js';
import { definitions } from '../support/asl-simulator.js';
import { queryLambdaEnv, synthIngestion, synthRetrieval } from '../support/synth.js';

// The waits between consecutive runs, wrapping midnight - a [3, 23] pair is 4 hours apart at the
// wrap, not 20, and reading only the forward differences would miss that.
function gapsHours(hours: readonly number[]): number[] {
  const sorted = [...hours].sort((a, b) => a - b);
  return sorted.map((h, i) =>
    i === sorted.length - 1 ? sorted[0]! + 24 - h : sorted[i + 1]! - h);
}

// Worst-case last complete sync age after ONE missed run: the largest sum of two consecutive waits, since
// a miss means the next capture lands two gaps after the last good one.
function worstAgeAfterOneMissHours(hours: readonly number[]): number {
  const g = gapsHours(hours);
  return Math.max(...g.map((gap, i) => gap + g[(i + 1) % g.length]!));
}

// The deployed stale-index threshold, read off the synthesized query Lambda.
const deployedIndexWarnHours = (): number => Number(queryLambdaEnv(synthRetrieval()).INDEX_WARN_AFTER_HOURS);

const configured = (): Template => synthIngestion({ gitlabProjects: 'group/repo', confluenceSpaces: 'ENG' });

describe('architecture: the sync cadence survives one missed run', () => {
  it('runs more than once per stale-index threshold', () => {
    expect(SYNC_SCHEDULE_HOURS_UTC.length, 'one run a day leaves no slack at all').toBeGreaterThan(1);
  });

  // Miss one run and the next capture lands two gaps after the last good one, so
  // the index stays unflagged through a single failure only while that worst case stays under the
  // stale-index threshold.
  it('one missed run does not mark the index stale', () => {
    const worst = worstAgeAfterOneMissHours(SYNC_SCHEDULE_HOURS_UTC);
    const threshold = deployedIndexWarnHours();
    expect(worst, `a missed run leaves the last complete sync ${worst}h old, against a ${threshold}h threshold`)
      .toBeLessThan(threshold);
  });

  // Expiries are fixed from an execution start. The import expiry covers the ImportSource timeout
  // plus the queue handoff (and so 1 importer call after a timeout); the index expiry is the IndexSource timeout.
  // Recovery after expiry still needs a terminal holder and a drain (ingestion/aws/source-lock.ts).
  it('the ownership expiries cover their machine timeouts', () => {
    const t = configured();
    const timeout = (prefix: string) => Number((Object.entries(definitions(t)).find(([id]) => id.startsWith(prefix))![1] as { TimeoutSeconds?: number }).TimeoutSeconds);
    const accept = Object.entries(t.findResources('AWS::Lambda::Function'))
      .find(([id]) => id.startsWith('IndexSourceAcceptFn'))![1];
    const vars = accept.Properties.Environment.Variables;
    const importer = Object.values(t.findResources('AWS::Lambda::Function'))
      .find((f) => f.Properties?.Environment?.Variables?.REQUESTS_PER_MINUTE !== undefined)!; // an importer
    expect(Number(vars.IMPORT_OWNERSHIP_SECONDS)).toBeGreaterThan(timeout('ImportSource') + importer.Properties.Timeout);
    expect(Number(vars.INDEX_OWNERSHIP_SECONDS)).toBeGreaterThanOrEqual(timeout('IndexSource'));
  });

  // 1 EventBridge Scheduler schedule per source starts ImportSource with that source, and nothing else
  // starts a sync. The schedules stay off unless context syncSchedulesEnabled is true.
  it('deploys exactly 1 declared schedule per source, on ImportSource only, off by default', () => {
    const t = configured();
    const schedules = Object.values(t.findResources('AWS::Scheduler::Schedule')).map((r) => r.Properties);
    expect(schedules.map((s) => JSON.parse(s.Target.Input as string)).sort((a, b) => a.source.localeCompare(b.source)))
      .toEqual([{ source: 'confluence' }, { source: 'gitlab' }]);
    const machine = Object.entries(t.findResources('AWS::StepFunctions::StateMachine'))
      .find(([id]) => id.startsWith('ImportSource'))?.[0];
    expect(machine, 'the ImportSource machine').toBeDefined();
    const hours = [...SYNC_SCHEDULE_HOURS_UTC].sort((a, b) => a - b).join(',');
    for (const s of schedules) {
      expect(s.State).toBe('DISABLED');
      expect(s.ScheduleExpression).toBe(`cron(0 ${hours} * * ? *)`);
      expect(s.ScheduleExpressionTimezone).toBe('UTC');
      expect(s.FlexibleTimeWindow).toEqual({ Mode: 'OFF' });
      expect(s.Target.RetryPolicy).toEqual({ MaximumRetryAttempts: 2, MaximumEventAgeInSeconds: 3600 });
      expect(s.Target.DeadLetterConfig?.Arn).toBeDefined();
      expect(s.Target.Arn).toEqual({ Ref: machine });
    }
  });

  it('syncSchedulesEnabled=true turns both schedules on; with the source mock it fails synth', () => {
    const on = synthIngestion({ gitlabProjects: 'team/repo-a', confluenceSpaces: 'ENG', syncSchedulesEnabled: 'true' });
    expect(Object.values(on.findResources('AWS::Scheduler::Schedule')).map((r) => r.Properties.State)).toEqual(['ENABLED', 'ENABLED']);
    expect(() => synthIngestion({ gitlabProjects: 'team/repo-a', sourceMock: 'true', syncSchedulesEnabled: 'true' }))
      .toThrow(/syncSchedulesEnabled=true cannot be used with sourceMock=true/);
  });

  it('no EventBridge rule targets a sync machine or an importer', () => {
    const t = configured();
    const rules = JSON.stringify(t.findResources('AWS::Events::Rule'));
    expect(rules).not.toMatch(/StateMachine|Machine[0-9A-F]{8}|ImportFn/);
  });
});

// The freshness alarm is the only thing that tells an Owner the index is going stale, and it
// has to sit in a window bounded on BOTH sides. Too early and it pages on a slow but correct run,
// which trains people to ignore it. Too late and users already see a stale index.
describe('architecture: the freshness alarm warns before users see a stale index', () => {
  it('does not page on the longest silence a healthy system can produce', () => {
    expect(FRESHNESS_ALARM_WINDOW_HOURS,
      `a fast run followed by a slow one is ${MAX_HEALTHY_LAST_COMPLETE_SYNC_SILENCE_HOURS}h of legitimate silence`)
      .toBeGreaterThan(MAX_HEALTHY_LAST_COMPLETE_SYNC_SILENCE_HOURS);
  });

  it('pages inside the 48 h stale-index threshold, with real warning left', () => {
    const window = deployedIndexWarnHours();
    expect(window).toBe(48);
    expect(FRESHNESS_ALARM_WINDOW_HOURS, 'the alarm must fire before users see a stale index')
      .toBeLessThan(window);
    expect(window - FRESHNESS_ALARM_WINDOW_HOURS, 'too little warning to act on')
      .toBeGreaterThan(window / 4);
  });

  it('derives from the cadence and a healthy run, not from a machine timeout', () => {
    // The 24 h backstop timeouts would push the window past 48 h, so it uses HEALTHY_RUN_HOURS.
    // With unequal gaps a healthy system is silent for the longest gap plus 1 healthy run.
    expect(MAX_HEALTHY_LAST_COMPLETE_SYNC_SILENCE_HOURS).toBe(
      Math.max(...gapsHours(SYNC_SCHEDULE_HOURS_UTC)) + HEALTHY_RUN_HOURS,
    );
    expect(MAX_HEALTHY_LAST_COMPLETE_SYNC_SILENCE_HOURS).toBe(19);
    expect(FRESHNESS_ALARM_WINDOW_HOURS).toBe(22);
  });
});
