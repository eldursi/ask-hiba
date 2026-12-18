// Live documents must state the values the code defines: the sync hours, the CI validate jobs and the
// query/production settings in docs/deploy/configuration-reference.md. A failure names the documents to
// update. The freshness arithmetic itself is pinned in architecture/sync-cadence; dangerous commands in
// docs are checked by doc-unsafe-commands.
import { describe, it, expect } from 'vitest';
import { QUERY_SETTINGS } from '../contracts/query-settings.js';
import { SYNC_SCHEDULE_HOURS_UTC } from '../infra/constructs/sync-timing.js';
import { PRODUCTION_CONTEXT_KEYS } from '../infra/deployment-config.js';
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
    const ciDoc = readDoc('docs/ci-pipeline.md');
    const undocumented = validateJobs().filter((job) => !ciDoc.includes(job));

    expect(undocumented, 'Add each job to the job table in docs/ci-pipeline.md.').toEqual([]);
  });
});

describe('docs/deploy/configuration-reference.md matches QUERY_SETTINGS and PRODUCTION_CONTEXT_KEYS', () => {
  const doc = readDoc('docs/deploy/configuration-reference.md');

  /** Parses Markdown tables with a `| Key | Default |` or `| Key | Code default |` header into key → default cell. */
  const documentedDefaults = (): Map<string, string> => {
    const out = new Map<string, string>();
    const lines = doc.split('\n');
    let inDefaultTable = false;
    for (const line of lines) {
      if (/^\|\s*Key\s*\|\s*(?:Code default|Default)\s*\|/.test(line)) {
        inDefaultTable = true;
        continue;
      }
      if (inDefaultTable && /^\|---/.test(line)) continue;
      if (inDefaultTable && !line.startsWith('|')) {
        inDefaultTable = false;
        continue;
      }
      if (!inDefaultTable) continue;
      const cells = line.split('|').slice(1, -1).map((c) => c.trim());
      const key = /^`([^`]+)`$/.exec(cells[0] ?? '')?.[1];
      if (key && cells[1] !== undefined) out.set(key, cells[1].replace(/^`|`$/g, ''));
    }
    return out;
  };

  it('documents every context key from QUERY_SETTINGS and PRODUCTION_CONTEXT_KEYS', () => {
    const queryKeys = Object.values(QUERY_SETTINGS).flatMap((r) => ('context' in r && r.context ? [r.context] : []));
    const prodKeys = PRODUCTION_CONTEXT_KEYS.map((k) => k.key);
    expect(queryKeys.length).toBeGreaterThan(10);
    expect(prodKeys.length).toBeGreaterThan(20);

    const missing = [...new Set([...queryKeys, ...prodKeys])].filter((key) => !doc.includes(`\`${key}\``));
    expect(missing, 'Add missing context keys to docs/deploy/configuration-reference.md').toEqual([]);
  });

  it('states the code default for every defaulted QUERY_SETTINGS context key', () => {
    const cliToProdKey = new Map(
      PRODUCTION_CONTEXT_KEYS.filter((k) => k.cli).map((k) => [k.cli!, k.key]),
    );
    const defaults = documentedDefaults();
    expect(defaults.size).toBeGreaterThan(10);

    const mismatches: string[] = [];
    for (const row of Object.values(QUERY_SETTINGS)) {
      if (!('context' in row) || !row.context) continue;
      const rawDefault = 'default' in row ? row.default : 'coldStartDefault' in row ? row.coldStartDefault : undefined;
      if (rawDefault === undefined || Array.isArray(rawDefault)) continue;
      if (row.context === 'nonAnswerCheck') continue; // `on` / `off` flag, documented in the non-production table
      const docKey = cliToProdKey.get(row.context) ?? row.context;
      const actual = defaults.get(docKey);
      const expected = String(rawDefault);
      if (actual !== expected) mismatches.push(`${docKey}: doc=${JSON.stringify(actual)} code=${JSON.stringify(expected)}`);
    }
    expect(mismatches).toEqual([]);
  });
});
