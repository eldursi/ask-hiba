// Pure source import validation, shared by deployment config and CDK constructs.
import { BATCH_SIZE, TIME_MARGIN_MS, type SyncSource } from '../contracts/runtime-constants.js';

// The alarm fires this many seconds before the Lambda timeout.
export const IMPORT_DURATION_ALARM_HEADROOM_SECONDS = 60;
/**
 * The worker checks its deadline only after a whole step, so a busy call ends between the stop point and the
 * stop point + 1 step. The alarm stays quiet, and the call never times out, only while 1 step fits in the room between
 * the stop point and the alarm threshold: 840 - 780 = 60 s (which also keeps it inside `IMPORT_TIME_MARGIN`).
 */
export const IMPORT_STEP_HEADROOM_SECONDS = TIME_MARGIN_MS / 1000 - IMPORT_DURATION_ALARM_HEADROOM_SECONDS;

export interface SourceImportSettings {
  readonly requestsPerMinute: number;
  readonly concurrency: number;
}
export const SOURCE_IMPORT_DEFAULTS: Readonly<Record<SyncSource, SourceImportSettings>> = {
  gitlab: { requestsPerMinute: 200, concurrency: 1 },
  confluence: { requestsPerMinute: 300, concurrency: 1 },
};
/**
 * Source requests per document in a healthy step, at worst. GitLab: `readFile` plus `commitDate` (the commit read
 * for `modified_at`). The commit cache is per Lambda call (`GitLabScopeAdapter`), so files of
 * 1 commit share 1 read only inside 1 call. Confluence: `readPage` (confluence-client.ts).
 */
export const IMPORT_REQUESTS_PER_DOCUMENT: Readonly<Record<SyncSource, number>> = { gitlab: 2, confluence: 1 };
/** Worst-case seconds of 1 step: each call is paced at requestsPerMinute / concurrency (`workerRetry` in ingestion/handlers/run-import.ts). */
export const importStepSeconds = (source: SyncSource, settings: SourceImportSettings): number => {
  return (BATCH_SIZE * IMPORT_REQUESTS_PER_DOCUMENT[source] * 60 * settings.concurrency) / settings.requestsPerMinute;
};
export const MAX_IMPORT_CONCURRENCY = 40; // Application cost cap, not the Distributed Map service limit.
export const sourceImportSettings = (raw: unknown, source: SyncSource): SourceImportSettings => {
  const parsed: unknown = typeof raw === 'string' ? JSON.parse(raw) : raw;
  const given = (parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>)[source] : undefined) ?? {};
  if (typeof given !== 'object' || given === null || Array.isArray(given))
    throw new Error(`context sourceImport.${source} must be an object`);
  const merged = { ...SOURCE_IMPORT_DEFAULTS[source], ...given } as Record<string, unknown>;
  for (const [key, value] of Object.entries(merged)) {
    if (!(key in SOURCE_IMPORT_DEFAULTS[source]))
      throw new Error(`context sourceImport.${source}.${key} is not a setting`);
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 1)
      throw new Error(`context sourceImport.${source}.${key} must be a positive integer`);
  }
  const settings = merged as unknown as SourceImportSettings;
  if (settings.concurrency > MAX_IMPORT_CONCURRENCY)
    throw new Error(`context sourceImport.${source}.concurrency exceeds the application cap ${MAX_IMPORT_CONCURRENCY}`);
  const step = importStepSeconds(source, settings);
  if (step > IMPORT_STEP_HEADROOM_SECONDS) {
    const maxConcurrency = Math.floor(
      (IMPORT_STEP_HEADROOM_SECONDS * settings.requestsPerMinute) /
        (BATCH_SIZE * IMPORT_REQUESTS_PER_DOCUMENT[source] * 60),
    );
    throw new Error(
      `context sourceImport.${source}.concurrency ${settings.concurrency} at requestsPerMinute ${settings.requestsPerMinute} makes 1 step of ` +
        `${BATCH_SIZE} documents take ${step} s, over the ${IMPORT_STEP_HEADROOM_SECONDS} s left below the importer Duration alarm; ` +
        (maxConcurrency >= 1
          ? `use concurrency ${maxConcurrency} or less, or raise requestsPerMinute`
          : 'raise requestsPerMinute'),
    );
  }
  return settings;
};
