// Live documents must state the values the code defines: the sync hours, the CI validate jobs and the
// query/production settings in docs/deploy/configuration-reference.md. A failure names the documents to
// update. The freshness arithmetic itself is pinned in architecture/sync-cadence; dangerous commands in
// docs are checked by doc-unsafe-commands.
import { describe, it, expect } from 'vitest';
import { INGESTION_ENV } from '../contracts/ingestion-env.js';
import { QUERY_SETTINGS } from '../contracts/query-settings.js';
import { DEFAULT_DAILY_BUDGET_USD, DEFAULT_MONTHLY_BUDGET_USD, REFUSAL_ALARM_SETTINGS } from '../infra/config.js';
import { SYNC_SCHEDULE_HOURS_UTC } from '../infra/constructs/sync-timing.js';
import { SOURCE_IMPORT_DEFAULTS } from '../infra/source-import-settings.js';
import { CONTEXT_KEYS } from '../infra/deployment-config.js';
import { LIVE_DOCS, readDoc } from './support/live-docs.js';

const PRODUCTION_CONTEXT_KEYS = CONTEXT_KEYS.map(({ key, required, cli }) => ({
  key,
  required: Boolean(required),
  cli,
}));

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
      const cells = line
        .split('|')
        .slice(1, -1)
        .map((c) => c.trim());
      const key = /^`([^`]+)`$/.exec(cells[0] ?? '')?.[1];
      if (key && cells[1] !== undefined) out.set(key, cells[1].replace(/^`|`$/g, ''));
    }
    return out;
  };

  it('documents every context key from QUERY_SETTINGS and PRODUCTION_CONTEXT_KEYS in the right section', () => {
    const queryKeys = Object.values(QUERY_SETTINGS).flatMap((r) => ('context' in r && r.context ? [r.context] : []));
    expect(queryKeys.length).toBeGreaterThan(10);
    expect(PRODUCTION_CONTEXT_KEYS.length).toBeGreaterThan(20);

    const missingQuery = queryKeys.filter((key) => !doc.includes(`\`${key}\``));
    expect(missingQuery, 'Add missing QUERY_SETTINGS context keys to docs/deploy/configuration-reference.md').toEqual(
      [],
    );

    const sectionOf = (heading: string): string => {
      const start = doc.indexOf(`### ${heading}`);
      expect(start, `missing ### ${heading} in docs/deploy/configuration-reference.md`).toBeGreaterThan(-1);
      const next = doc.indexOf('\n### ', start + 4);
      return doc.slice(start, next === -1 ? undefined : next);
    };
    const requiredSection = sectionOf('Required context keys');
    const optionalSection = sectionOf('Optional context keys');

    const misplaced = PRODUCTION_CONTEXT_KEYS.flatMap(({ key, required }) => {
      const section = required ? requiredSection : optionalSection;
      return section.includes(`| \`${key}\` |`)
        ? []
        : [`${key} (expected under ${required ? 'Required' : 'Optional'} context keys)`];
    });
    expect(misplaced).toEqual([]);
  });

  it('states the code default for every defaulted QUERY_SETTINGS context key', () => {
    const cliToProdKey = new Map(PRODUCTION_CONTEXT_KEYS.filter((k) => k.cli).map((k) => [k.cli!, k.key]));
    const defaults = documentedDefaults();
    expect(defaults.size).toBeGreaterThan(10);

    const mismatches: string[] = [];
    for (const row of Object.values(QUERY_SETTINGS)) {
      if (!('context' in row) || !row.context) continue;
      const rawDefault = 'default' in row ? row.default : 'coldStartDefault' in row ? row.coldStartDefault : undefined;
      if (rawDefault === undefined || Array.isArray(rawDefault)) continue;
      if (row.context === 'nonAnswerCheck') {
        const expectedFlag = rawDefault ? 'on' : 'off';
        if (!doc.includes(`| \`nonAnswerCheck\` | \`${expectedFlag}\` (default)`)) {
          mismatches.push(`nonAnswerCheck: expected \`${expectedFlag}\` (default) in configuration-reference.md`);
        }
        continue;
      }
      const docKey = cliToProdKey.get(row.context) ?? row.context;
      const actual = defaults.get(docKey);
      const expected = String(rawDefault);
      if (actual !== expected)
        mismatches.push(`${docKey}: doc=${JSON.stringify(actual)} code=${JSON.stringify(expected)}`);
    }
    expect(mismatches).toEqual([]);
  });

  it('lists no stale or unknown key in Required or Optional context keys (two-way check)', () => {
    const sectionOf = (heading: string): string => {
      const start = doc.indexOf(`### ${heading}`);
      const next = doc.indexOf('\n### ', start + 4);
      return doc.slice(start, next === -1 ? undefined : next);
    };
    const keysInTable = (section: string): string[] => {
      const lines = section.split('\n');
      const keys: string[] = [];
      let inKeyTable = false;
      for (const line of lines) {
        if (/^\|\s*Key\s*\|/.test(line)) {
          inKeyTable = true;
          continue;
        }
        if (inKeyTable && /^\|---/.test(line)) continue;
        if (inKeyTable && !line.startsWith('|')) {
          inKeyTable = false;
          continue;
        }
        if (!inKeyTable) continue;
        const firstCell = line.split('|')[1]?.trim() ?? '';
        const key = /^`([^`]+)`$/.exec(firstCell)?.[1];
        if (key) keys.push(key);
      }
      return keys;
    };
    const knownRequired = new Set<string>(PRODUCTION_CONTEXT_KEYS.filter((k) => k.required).map((k) => k.key));
    const knownOptional = new Set<string>(PRODUCTION_CONTEXT_KEYS.filter((k) => !k.required).map((k) => k.key));
    // Required context keys section also has a second "Code default" table with dev-only rerank keys.
    const requiredFirstTable = sectionOf('Required context keys').split('\n\nA deploy without')[0]!;
    const staleRequired = keysInTable(requiredFirstTable).filter((k) => !knownRequired.has(k));
    const staleOptional = keysInTable(sectionOf('Optional context keys')).filter((k) => !knownOptional.has(k));
    expect({ staleRequired, staleOptional }).toEqual({ staleRequired: [], staleOptional: [] });
  });

  it('states the code defaults for budgets, refusal alarms, schedule/org flags, and sourceImport', () => {
    const defaults = documentedDefaults();
    expect(defaults.get('monthlyBudgetUsd')).toBe(String(DEFAULT_MONTHLY_BUDGET_USD));
    expect(defaults.get('dailyBudgetUsd')).toBe(String(DEFAULT_DAILY_BUDGET_USD));
    expect(defaults.get('refusalAlarmCount')).toBe(String(REFUSAL_ALARM_SETTINGS.refusalAlarmCount.fallback));
    expect(defaults.get('refusalAlarmMinutes')).toBe(String(REFUSAL_ALARM_SETTINGS.refusalAlarmMinutes.fallback));
    expect(defaults.get('organizationManagementAccount')).toBe('false');
    expect(defaults.get('syncSchedulesEnabled')).toBe('false');

    const gitlab = SOURCE_IMPORT_DEFAULTS.gitlab;
    const confluence = SOURCE_IMPORT_DEFAULTS.confluence;
    expect(doc).toContain(`| GitLab | ${gitlab.requestsPerMinute} | ${gitlab.concurrency} |`);
    expect(doc).toContain(`| Confluence | ${confluence.requestsPerMinute} | ${confluence.concurrency} |`);
  });

  it('documents every INGESTION_ENV variable and the exact QUERY_SETTINGS env variable count', () => {
    const envVars = Object.values(INGESTION_ENV);
    expect(envVars.length).toBeGreaterThan(10);
    const missing = envVars.filter((v) => !doc.includes(`\`${v}\``));
    expect(missing, 'Add missing INGESTION_ENV variables to docs/deploy/configuration-reference.md').toEqual([]);

    const queryEnvCount = Object.values(QUERY_SETTINGS).filter((r) => 'env' in r && r.env).length;
    expect(doc).toContain(`reads ${queryEnvCount} environment variables`);
    expect(readDoc('docs/system/code.md')).toContain(`There are ${queryEnvCount} variables`);
  });
});

describe('documented config examples, audit queries, and code fences match code', () => {
  it('docs/deploy/prepare.md production.json snippet uses only known PRODUCTION_CONTEXT_KEYS', () => {
    const prepare = readDoc('docs/deploy/prepare.md');
    const match = /```json\n([\s\S]*?)\n```/.exec(prepare);
    expect(match, 'expected a json block in docs/deploy/prepare.md').not.toBeNull();
    const block = match![1]!;
    const ctxMatch = /"context"\s*:\s*\{([\s\S]*?)\}/.exec(block);
    expect(ctxMatch, 'expected a context object in the prepare.md json block').not.toBeNull();
    const keys = [...ctxMatch![1]!.matchAll(/"([a-zA-Z0-9_]+)"\s*:/g)].map((m) => m[1]!);
    expect(keys.length).toBeGreaterThan(10);
    const known = new Set<string>(PRODUCTION_CONTEXT_KEYS.map((k) => k.key));
    expect(keys.filter((k) => !known.has(k))).toEqual([]);
  });

  it('Logs Insights queries in docs/operations.md reference only fields on QueryAuditEvent', () => {
    const auditSrc = readDoc('src/modules/interfaces/audit-log.ts');
    const iface = /export interface QueryAuditEvent \{([\s\S]*?)\n\}/.exec(auditSrc);
    expect(iface).not.toBeNull();
    const validFields = new Set([...iface![1]!.matchAll(/readonly\s+([a-zA-Z0-9_]+)\??:/g)].map((m) => m[1]!));
    expect(validFields.size).toBeGreaterThan(10);

    const ops = readDoc('docs/operations.md');
    const queries = [...ops.matchAll(/^\s*(?:stats|filter)\s+.+$/gm)].map((m) => m[0]!);
    expect(queries.length).toBeGreaterThan(3);

    const referenced = new Set<string>();
    for (const q of queries) {
      for (const [, list] of q.matchAll(/\bfields\s+([^|]+)/g)) {
        for (const item of list!.split(',')) {
          const token = item.trim();
          if (token.startsWith('@') || token.includes('(')) continue;
          const name = /^([a-zA-Z][a-zA-Z0-9_]*)$/.exec(token)?.[1];
          if (name) referenced.add(name);
        }
      }
      for (const [, field] of q.matchAll(/\bby\s+([a-zA-Z][a-zA-Z0-9_]*)/g)) referenced.add(field!);
      for (const [, field] of q.matchAll(/\bfilter\s+([a-zA-Z][a-zA-Z0-9_]*)\s*(?:=|>=|<=|>|<)/g))
        referenced.add(field!);
    }
    expect(referenced.size).toBeGreaterThan(5);
    const unknown = [...referenced].filter((f) => !validFields.has(f));
    expect(unknown, 'Logs Insights queries in docs/operations.md must use QueryAuditEvent fields').toEqual([]);
  });

  it('every fenced code block in docs/ has an explicit language tag', () => {
    const unlabeled: string[] = [];
    for (const docPath of LIVE_DOCS.filter((p) => p.startsWith('docs/'))) {
      let inFence = false;
      readDoc(docPath)
        .split('\n')
        .forEach((line, i) => {
          const m = /^(\s*)```(.*)$/.exec(line);
          if (!m) return;
          if (!inFence) {
            inFence = true;
            if (!m[2]!.trim()) unlabeled.push(`${docPath}:${i + 1}`);
          } else {
            inFence = false;
          }
        });
    }
    expect(unlabeled, 'Add a language tag (e.g. text, bash, json, sql) to every opening ``` fence in docs/').toEqual(
      [],
    );
  });
});
