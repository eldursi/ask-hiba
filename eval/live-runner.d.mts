// Types for live-runner.mjs, so the TypeScript runner Lambda and the tests can import it.
export interface EvalCase {
  readonly id: string;
  readonly category: string;
  readonly query: string;
  readonly expectSource?: string;
  readonly shouldRefuse?: boolean;
}

export interface CaseObservation {
  readonly id: string;
  readonly httpStatus: number;
  readonly traceId?: string | null;
  readonly refused?: boolean;
  readonly answer?: string;
  readonly citations?: readonly { sourceUri: string | null; snippet: string }[];
  auditRecord?: unknown;
}

export interface LiveEvalResult {
  readonly exitCode: 0 | 1 | 2;
  readonly observations: { readonly version: 1; readonly cases: CaseObservation[] };
}

export type AuditReader = (traceId: string) => Promise<unknown>;

export const REQUEST_TIMEOUT_MS: number;
export function evalSetFiles(
  evalDir: string,
  exists: (path: string) => boolean,
): { evaluationSet: string; passMarks: string };
export function parseBaseUrl(
  raw: string | undefined,
): { baseUrl: string; error?: undefined } | { error: string; baseUrl?: undefined };
export function diagnose(status: number, kind?: string): string;
export function citesSource(uri: string | null | undefined, expectSource: string): boolean;
export function cloudWatchAuditReader(
  filterLogEvents: (params: {
    logGroupName: string;
    startTime?: number;
    filterPattern: string;
    limit: number;
    nextToken?: string;
  }) => Promise<{ events?: { message?: string }[]; nextToken?: string } | undefined>,
  logGroupName: string,
  options?: { startTime?: number; attempts?: number; delayMs?: number },
): AuditReader;
export function runLiveEval(options: {
  baseUrl: string;
  cases: readonly EvalCase[];
  passMarks: Readonly<Record<string, unknown>>;
  readAuditRecord?: AuditReader;
  fetchImpl?: typeof fetch;
  log?: (line: string) => void;
  timeoutMs?: number;
}): Promise<LiveEvalResult>;
