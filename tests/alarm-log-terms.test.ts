// Each log term the importers write is either alarmed or named as log-only. An alarmed term has a metric filter on
// every importer log group and an alarm on that filter's metric; a log-only term has no filter. A new term in
// `contracts/runtime-constants.ts` fails here until it is classified, so a rename in code cannot leave an alarm silent.
import { describe, expect, it } from 'vitest';
import * as constants from '../contracts/runtime-constants.js';
import { synthIngestion } from './support/synth.js';

const ALARMED: string[] = [constants.HELD_BACK_LOG_TERM, constants.PROJECT_STALE_LOG_TERM];
const LOG_ONLY: string[] = [constants.SCOPE_DONE_LOG_TERM];
const SOURCES = ['gitlab', 'confluence'];

type Props = Record<string, unknown> & {
  FilterPattern?: string;
  MetricTransformations?: { MetricName: string; MetricNamespace: string }[];
};

describe('importer log terms and their alarms', () => {
  const template = synthIngestion({ gitlabProjects: 'group/repo', confluenceSpaces: 'ENG' });
  const filters = Object.values(template.findResources('AWS::Logs::MetricFilter')).map((r) => r.Properties as Props);
  const alarms = Object.values(template.findResources('AWS::CloudWatch::Alarm')).map(
    (r) => r.Properties as { MetricName?: string; Namespace?: string },
  );
  const filtersFor = (term: string) => filters.filter((f) => f.FilterPattern === `"${term}"`);

  it('every log term in the contracts is classified as alarmed or log-only', () => {
    const exported = Object.entries(constants)
      .filter(([name]) => name.endsWith('_LOG_TERM'))
      .map(([, value]) => value as string);
    expect(exported.sort()).toEqual([...ALARMED, ...LOG_ONLY].sort());
  });

  it.each(ALARMED)('%s has a metric filter on each importer log group and an alarm on its metric', (term) => {
    const found = filtersFor(term);
    expect(found, `${term}: 1 filter per source`).toHaveLength(SOURCES.length);
    expect(new Set(found.map((f) => JSON.stringify(f.LogGroupName))).size).toBe(SOURCES.length);
    for (const filter of found) {
      const metric = filter.MetricTransformations![0]!;
      expect(
        alarms.some((a) => a.MetricName === metric.MetricName && a.Namespace === metric.MetricNamespace),
        `no alarm on ${metric.MetricName}`,
      ).toBe(true);
    }
  });

  it.each(LOG_ONLY)('%s is written to the log only: no metric filter', (term) => {
    expect(filtersFor(term)).toEqual([]);
  });
});
