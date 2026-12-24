// Offline scorer for /query evaluation runs: no AWS call of its own, fully unit-testable.
//
// It scores the observations file the live runner (`run_live_eval.mjs`) writes: one entry per evaluation case with the
// /query response (refused flag, answer, citations, traceId) and the audit record read by traceId. Evaluation runs
// only through /query, so it measures what users get.
// - Citation recall: an answerable case passes when the answer cites its expected source (`citesSource`, the 1 copy
//   of the rule, in `live-runner.mjs`).
// - Refusal correctness: a `shouldRefuse` case passes when /query refused it.
// `live-runner.mjs` applies the same rule and pass marks to the live run, without the judges: change both together.
// - AgentCore judges (optional, `agentcore-judges.ts`): per answered case, a Faithfulness score of 0.75 or lower fails
//   the case. Correctness and relevance are reported per category as means and count against a pass mark only where `pass_marks.json`
//   carries a `judge` pass mark (owner input). The Refusal label is information only.
//
// A case without an answer (HTTP error, timeout, missing from the file, or no judge verdict) is INCONCLUSIVE, never a
// failure: an outage or an exhausted daily cap is not answer quality.
import { citesSource } from './live-runner.mjs';

/** In the fault test every wrong answer scored 0.75 or lower and every correct answer 1.0. */
export const FAITHFULNESS_FAILS_AT = 0.75;

/** The fields of an evaluation set case that the judges read. */
export interface JudgeCase {
  readonly id: string;
  readonly query?: string;
  readonly expectAnswerContains?: string;
}

/** The fields of a case's entry in the observations file that the judges read. */
export interface JudgeObservation {
  readonly answer?: string;
  readonly citations?: readonly { readonly sourceUri?: string | null; readonly snippet?: string }[];
}

export interface JudgeScore {
  readonly faithfulness: number;
  /** null when the case states no expected answer */
  readonly correctness: number | null;
  readonly relevance: number | null;
  /** the Refusal label, for information only */
  readonly refusal: string | null;
}

export type Judge = (testCase: JudgeCase, observation: JudgeObservation) => Promise<JudgeScore>;

/** The judge gave no usable verdict. */
export class JudgeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'JudgeError';
  }
}

export interface ScoredCase {
  readonly id: string;
  readonly category: string;
  readonly query?: string;
  readonly expectSource?: string;
  readonly expectAnswerContains?: string;
  readonly shouldRefuse?: boolean;
}

export interface CaseResult {
  readonly caseId: string;
  readonly category: string;
  readonly passed: boolean;
  readonly detail: string;
  readonly judge: JudgeScore | null;
}

/** What /query returned for one case. */
interface Observation {
  readonly citedUris: readonly string[];
  readonly refused: boolean | null;
}

interface CategoryReport {
  readonly passed: number;
  readonly total: number;
  /** unrounded; the CLI rounds for printing */
  readonly accuracy: number;
  readonly passMark: number | null;
  readonly ok: boolean;
  /** unrounded means, null when no case in the category has that score */
  readonly faithfulness: number | null;
  readonly correctness: number | null;
  readonly relevance: number | null;
}

type PassMarks = Readonly<Record<string, unknown>>;

interface Report {
  readonly categories: Record<string, CategoryReport>;
  readonly passed: boolean;
  readonly results: CaseResult[];
  readonly inconclusive: string[];
}

export const scoreCase = (testCase: ScoredCase, obs: Observation, judge: JudgeScore | null = null): CaseResult => {
  const { id: caseId, category } = testCase;
  if (testCase.shouldRefuse) {
    return {
      caseId,
      category,
      passed: obs.refused === true,
      detail: `refused=${obs.refused} (want true)`,
      judge: null,
    };
  }
  if (obs.refused) return { caseId, category, passed: false, detail: 'refused an answerable question', judge };
  const expect = testCase.expectSource ?? '';
  let hit = obs.citedUris.some((u) => citesSource(u, expect));
  let detail = `expected ${expect} ${hit ? 'cited' : 'NOT cited'}`;
  if (judge !== null && judge.faithfulness <= FAITHFULNESS_FAILS_AT) {
    hit = false;
    detail += `; faithfulness=${judge.faithfulness} (fails at ${FAITHFULNESS_FAILS_AT} or lower)`;
  }
  return { caseId, category, passed: hit, detail, judge };
};

const METRICS = ['faithfulness', 'correctness', 'relevance'] as const;

const mean = (values: number[]): number | null =>
  values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;

/**
 * Per-category accuracy (and judge means) against pass marks. A category with no pass mark is reported but does not
 * fail the run (explicit: don't silently pass a category with no pass mark). Means and accuracy are compared unrounded.
 */
export const aggregate = (
  results: readonly CaseResult[],
  passMarks: PassMarks,
): { categories: Record<string, CategoryReport>; passed: boolean } => {
  const judgeMarks = (passMarks.judge ?? {}) as Record<string, unknown>;
  const byCategory = new Map<string, CaseResult[]>();
  for (const r of results) byCategory.set(r.category, [...(byCategory.get(r.category) ?? []), r]);
  const categories: Record<string, CategoryReport> = {};
  let gatingPassed = true;
  for (const [category, rs] of [...byCategory].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    const passed = rs.filter((r) => r.passed).length;
    const accuracy = passed / rs.length;
    const rawMark = passMarks[category];
    const passMark = typeof rawMark === 'number' ? rawMark : null;
    let ok = passMark === null || accuracy >= passMark;
    const means = {} as Record<(typeof METRICS)[number], number | null>;
    for (const metric of METRICS) {
      const m = mean(rs.flatMap((r) => (r.judge && r.judge[metric] !== null ? [r.judge[metric] as number] : [])));
      means[metric] = m;
      const bar = judgeMarks[metric];
      if (m !== null && typeof bar === 'number' && m < bar) ok = false;
    }
    if (!ok) gatingPassed = false;
    categories[category] = { passed, total: rs.length, accuracy, passMark, ok, ...means };
  }
  return { categories, passed: gatingPassed };
};

export interface ObservationEntry {
  readonly id: string;
  readonly httpStatus?: number;
  readonly refused?: boolean;
  readonly answer?: string;
  readonly citations?: readonly { sourceUri?: string | null; snippet?: string }[];
}

interface ScorableCitation {
  readonly sourceUri: string;
  readonly snippet?: string;
}

const isValidCitation = (c: unknown): c is ScorableCitation =>
  typeof c === 'object' &&
  c !== null &&
  !Array.isArray(c) &&
  typeof (c as { sourceUri?: unknown }).sourceUri === 'string';

interface ScorableObservation {
  readonly id: string;
  readonly httpStatus: 200;
  readonly refused: boolean;
  readonly answer: string;
  readonly citations: readonly ScorableCitation[];
}

const isScorableObservation = (o: ObservationEntry | undefined): o is ScorableObservation =>
  o !== undefined &&
  o.httpStatus === 200 &&
  typeof o.refused === 'boolean' &&
  typeof o.answer === 'string' &&
  Array.isArray(o.citations) &&
  o.citations.every(isValidCitation);

/** Score a live run's observations file against the evaluation set and pass marks. */
export const scoreRun = async (
  observations: { cases?: readonly ObservationEntry[] },
  evaluationSet: { cases: readonly ScoredCase[] },
  passMarks: PassMarks,
  judge: Judge | null = null,
): Promise<Report> => {
  const byId = new Map((observations.cases ?? []).map((o) => [o.id, o]));
  const results: CaseResult[] = [];
  const inconclusive: string[] = [];
  for (const testCase of evaluationSet.cases) {
    const o = byId.get(testCase.id);
    if (!isScorableObservation(o)) {
      inconclusive.push(testCase.id);
      continue;
    }
    const obs: Observation = {
      citedUris: o.citations.map((c) => c.sourceUri),
      refused: o.refused,
    };
    let verdict: JudgeScore | null = null;
    if (judge !== null && !testCase.shouldRefuse && obs.refused === false) {
      try {
        verdict = await judge(testCase, o);
      } catch (e) {
        if (!(e instanceof JudgeError)) throw e;
        inconclusive.push(testCase.id);
        continue;
      }
    }
    results.push(scoreCase(testCase, obs, verdict));
  }
  return { ...aggregate(results, passMarks), results, inconclusive };
};
