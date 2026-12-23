// Architecture test: pins the alarm logical ids (without the hash suffix), so a renamed or dropped
// alarm fails here. Owners find alarms by name, and a renamed alarm is deleted and recreated. A new
// alarm: add it to EXPECTED and add a row to the docs/RUNBOOK.md alarm table. Both sources are configured.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { synthStacks } from '../support/synth.js';

const EXPECTED = [
  // AskHibaIngestionStack
  'ConfluenceImportDurationAlarm',
  'ConfluenceImportErrorsAlarm',
  'ConfluenceImportHeldBackAlarm',
  'ConfluenceImportStaleProjectAlarm',
  'GitLabImportDurationAlarm',
  'GitLabImportErrorsAlarm',
  'GitLabImportHeldBackAlarm',
  'GitLabImportStaleProjectAlarm',
  'ImportSourceAbortedExecutionsAlarm',
  'ImportSourceScheduleDlqAlarm',
  'ImportSourceTimedOutExecutionsAlarm',
  'IndexSourceAbortedExecutionsAlarm',
  'IndexSourceDlqAlarm',
  'IndexSourceQueueAgeAlarm',
  'IndexSourceSourceFreshnessAlarmconfluence',
  'IndexSourceSourceFreshnessAlarmgitlab',
  'IndexSourceTimedOutExecutionsAlarm',
  'S3VectorsKbKbIngestionFailureAlarm',
  // AskHibaRetrievalStack
  'CostControlBudgetWatcherUnrecognisedAlarm',
  'CostControlBudgetWatcherErrorsAlarm',
  'CostControlSpendStopSetAlarm',
  'FeedbackNotifyDlqAlarm',
  'ObservabilityAuditDeliveryFailedAlarm',
  'ObservabilityBedrockThrottlesAlarm',
  'ObservabilityCapReachedAlarm',
  'ObservabilityGroundingUnavailableAlarm',
  'ObservabilityPermanentFailuresAlarm',
  'ObservabilityRefusalsAlarm',
  'QueryApiApi5xxAlarm',
  'QueryApiQueryFnDurationAlarm',
  'QueryApiQueryFnErrorsAlarm',
  'QueryApiQueryFnThrottlesAlarm',
].sort();

const alarmIds = (): string[] => {
  const { ingestionTemplate, retrievalTemplate } = synthStacks({
    gitlabProjects: 'team/repo-a',
    confluenceSpaces: 'ENG',
  });
  return [ingestionTemplate, retrievalTemplate]
    .flatMap((template) => {
      const alarms = template.findResources('AWS::CloudWatch::Alarm');
      return Object.entries(alarms).map(([logicalId, r]) => {
        // A hand-set name would bypass the logical-id pin; it must be pinned here instead.
        expect((r.Properties as { AlarmName?: unknown }).AlarmName, logicalId).toBeUndefined();
        return logicalId.replace(/[0-9A-F]{8}$/, '');
      });
    })
    .sort();
};

describe('architecture: the alarm set is pinned by name', () => {
  const ids = alarmIds();

  it('synthesizes exactly the pinned alarms', () => {
    expect(ids).toEqual(EXPECTED);
  });

  it('every alarm named in docs/RUNBOOK.md exists in the synth', () => {
    const runbook = readFileSync(new URL('../../docs/RUNBOOK.md', import.meta.url), 'utf8');
    // Backticked names such as `CapReachedAlarm` or `SourceFreshnessAlarm-<source>`.
    const named = [...runbook.matchAll(/`([A-Z]\w*Alarm)(?:-<source>)?`/g)].map((m) => m[1]!);
    expect(named.length).toBeGreaterThanOrEqual(7);
    for (const name of new Set(named)) {
      expect(
        ids.some((id) => id.includes(name)),
        `${name} is in the runbook but not in the synth`,
      ).toBe(true);
    }
  });

  // AWS best-practices check, OPS05-BP01: every pinned alarm has a row in the runbook
  // alarm table, written as its full pinned id. CloudFormation builds the console name as
  // `<stack>-<logical id>-<suffix>`, so the pinned id is what the Owner searches for.
  it('every pinned alarm id has a row in the docs/RUNBOOK.md alarm table', () => {
    const runbook = readFileSync(new URL('../../docs/RUNBOOK.md', import.meta.url), 'utf8');
    const lines = runbook.split('\n');
    const header = lines.findIndex((l) => /^\s*\| Alarm \| Meaning \| What to check or do first \|/.test(l));
    expect(header, 'the runbook alarm table header is missing').toBeGreaterThan(-1);
    const end = lines.findIndex((l, i) => i > header && !/^\s*\|/.test(l));
    const table = lines.slice(header, end === -1 ? undefined : end).join('\n');
    const missing = EXPECTED.filter((id) => !table.includes(`\`${id}\``));
    expect(missing, 'pinned alarms with no row in the runbook alarm table').toEqual([]);
  });
});
