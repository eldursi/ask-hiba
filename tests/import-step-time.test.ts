// Finding 1 of the 2026-12-02 code review: the importer checks its deadline only after each step of
// CHECKPOINT_EVERY documents, and each call is paced at requestsPerMinute / concurrency. A step that outlasts the
// headroom between the stop point and the Duration alarm makes healthy calls trip the alarm or time out.
// Synth must refuse such a setting. The 2 worker constants live in ingestion/core/scope-worker.ts, which the
// infra code does not import (core is pure); this test imports them and pins the infra copies to them.
import { describe, it, expect } from 'vitest';
import { CHECKPOINT_EVERY, TIME_MARGIN_MS } from '../ingestion/core/scope-worker.js';
import {
  IMPORT_DURATION_ALARM, IMPORT_STEP_DOCUMENTS, IMPORT_STEP_HEADROOM_SECONDS, IMPORT_TIME_MARGIN, IMPORT_REQUESTS_PER_DOCUMENT,
  MAX_IMPORT_CONCURRENCY, SOURCE_IMPORT_DEFAULTS, SYNC_SOURCES, SYNC_TIMING, importStepSeconds, sourceImportSettings,
} from '../infra/constructs/sync-timing.js';

describe('import step time', () => {
  it('reads CHECKPOINT_EVERY and TIME_MARGIN_MS from the worker, so they cannot drift', () => {
    expect(IMPORT_STEP_DOCUMENTS).toBe(CHECKPOINT_EVERY);
    expect(IMPORT_TIME_MARGIN.toMilliseconds()).toBe(TIME_MARGIN_MS);
  });

  it('the headroom is the alarm threshold minus the planned stop point: 840 - 780 = 60 s', () => {
    const stopPoint = SYNC_TIMING.importerLambdaTimeout.toSeconds() - IMPORT_TIME_MARGIN.toSeconds();
    expect(IMPORT_STEP_HEADROOM_SECONDS).toBe(IMPORT_DURATION_ALARM.toSeconds() - stopPoint);
    expect(IMPORT_STEP_HEADROOM_SECONDS).toBe(60);
  });

  // A GitLab document is a file read plus a commit read for its date (D-282), so 2 at worst.
  it('a GitLab document costs 2 source requests (file and commit), a Confluence page 1', () => {
    expect(IMPORT_REQUESTS_PER_DOCUMENT).toEqual({ gitlab: 2, confluence: 1 });
  });

  it('the defaults pass', () => {
    for (const source of SYNC_SOURCES) {
      expect(() => sourceImportSettings(undefined, source)).not.toThrow();
      expect(importStepSeconds(source, SOURCE_IMPORT_DEFAULTS[source])).toBeLessThanOrEqual(IMPORT_STEP_HEADROOM_SECONDS);
    }
  });

  it('a step is documents x requests x 60 x concurrency / requestsPerMinute seconds', () => {
    expect(importStepSeconds('gitlab', { requestsPerMinute: 200, concurrency: 4 })).toBe(60);
    expect(importStepSeconds('confluence', { requestsPerMinute: 300, concurrency: 12 })).toBe(60);
  });

  it('a concurrency that is too high for the default rate is refused, naming the setting', () => {
    expect(() => sourceImportSettings({ gitlab: { concurrency: 5 } }, 'gitlab')).toThrow(/sourceImport\.gitlab\.concurrency/);
    expect(() => sourceImportSettings({ confluence: { concurrency: 40 } }, 'confluence')).toThrow(/sourceImport\.confluence\.concurrency/);
    expect(MAX_IMPORT_CONCURRENCY).toBe(40);
  });

  it('the boundary: 60 s passes and the next concurrency is refused', () => {
    expect(sourceImportSettings({ gitlab: { concurrency: 4 } }, 'gitlab').concurrency).toBe(4);
    expect(() => sourceImportSettings({ gitlab: { concurrency: 5 } }, 'gitlab')).toThrow(/75 s.*use concurrency 4 or less/);
    expect(sourceImportSettings({ confluence: { concurrency: 12 } }, 'confluence').concurrency).toBe(12);
    expect(() => sourceImportSettings({ confluence: { concurrency: 13 } }, 'confluence')).toThrow(/sourceImport\.confluence\.concurrency/);
  });

  it('a requestsPerMinute that is too low for the concurrency is refused, and a higher rate allows more concurrency', () => {
    expect(() => sourceImportSettings({ gitlab: { requestsPerMinute: 20 } }, 'gitlab')).toThrow(/sourceImport\.gitlab\.concurrency/);
    expect(sourceImportSettings({ gitlab: { requestsPerMinute: 2000, concurrency: 40 } }, 'gitlab').concurrency).toBe(40);
  });
});
