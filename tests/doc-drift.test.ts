// Live documents must state the values the code defines: the sync hours and the CI validate jobs.
// A failure names the documents to update. The freshness arithmetic itself is pinned in
// architecture/sync-cadence; dangerous commands in docs are checked by doc-unsafe-commands.
import { describe, it, expect } from 'vitest';
import { SYNC_SCHEDULE_HOURS_UTC } from '../infra/constructs/sync-timing.js';
import { LIVE_DOCS, readDoc } from './support/live-docs.js';

describe('the documentation states the sync cadence the code schedules', () => {
  it('finds documents to check (a guard that silently checks nothing is worse than none)', () => {
    // Without this, a broken walk would make every assertion below vacuously pass.
    expect(LIVE_DOCS.length).toBeGreaterThan(20);
    expect(LIVE_DOCS).toContain('docs/RUNBOOK.md');
    expect(LIVE_DOCS).toContain('docs/system/architecture.md');
  });

  it('every hour these documents attribute to the sync is one the code schedules', () => {
    const scheduled = new Set(SYNC_SCHEDULE_HOURS_UTC.map((h) => String(h).padStart(2, '0')));
    const wrong: string[] = [];
    for (const doc of LIVE_DOCS) {
      for (const line of readDoc(doc).split('\n')) {
        if (!/\bsync\b/i.test(line)) continue;
        for (const [, hh] of line.matchAll(/\b(\d{2}):00 UTC/g)) {
          if (!scheduled.has(hh)) wrong.push(`${doc}: "${line.trim().slice(0, 90)}"`);
        }
      }
    }
    expect(wrong, `Scheduled sync hours are ${[...scheduled].join(', ')} UTC`).toEqual([]);
  });
});

describe('the documented verification surfaces are the jobs CI actually defines', () => {
  /** Top-level `.gitlab-ci.yml` jobs whose stage is `validate`. */
  const validateJobs = (): string[] => {
    // A line-scan: no YAML parser is a declared dependency.
    const lines = readDoc('.gitlab-ci.yml').split('\n');
    const jobs = lines.flatMap((line, i) => {
      const name = /^([a-z][a-z0-9_-]*):\s*$/.exec(line)?.[1];
      if (!name) return [];
      const stage = lines.slice(i + 1, i + 6).find((l) => /^\s+stage:/.test(l));
      return /stage:\s*validate\b/.test(stage ?? '') ? [name] : [];
    });
    expect(jobs.length, 'no `stage: validate` jobs found - .gitlab-ci.yml changed shape').toBeGreaterThan(0);
    return jobs;
  };

  it('names every validate job in the CI pipeline page, so none can be quietly dropped from the list', () => {
    const handoff = readDoc('docs/ci-pipeline.md');
    const undocumented = validateJobs().filter((job) => !handoff.includes(job));

    expect(undocumented, 'Add each job to the job table in docs/ci-pipeline.md.').toEqual([]);
  });
});
