// Offline scoring: score a live run's observations file against the evaluation set and the pass marks.
//
//   pnpm run eval:score --observations <run.json> [--set evaluation_set.json] [--pass-marks pass_marks.json]
//                       [--judge agentcore] [--region eu-west-1]
//
// The default set and pass marks are the company files in `eval/company/` when they exist, else the sample files next
// to this script (paths from the `eval/` folder, not the working directory).
//
// The observations file is what `run_live_eval.mjs` writes (EVAL_OBSERVATIONS_OUT) or what the scheduled runner Lambda
// logs. Without `--judge` (or EVAL_JUDGE) it makes no AWS call, which is why CI can run it. With `--judge agentcore`
// it calls the 4 AgentCore built-in judges per answered case: Faithfulness decides the case, Correctness and relevance are
// reported, and the Refusal label is printed for information only.
//
// Exit codes: 0 every category with a pass mark meets it; 1 a category is below its pass mark (a measured result);
// 2 inconclusive (a case has no answer or no judge verdict), an unreadable input file or a usage error.
import { existsSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { evalSetFiles } from './live-runner.mjs';
import { scoreRun, type Judge, type ObservationEntry, type ScoredCase } from './scoring.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const JUDGES = ['agentcore'];

interface ScoreDeps {
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly out?: (line: string) => void;
  readonly err?: (line: string) => void;
  readonly judgeFactory?: (region: string) => Judge;
  /** the `eval/` folder that holds the sample files and `company/` */
  readonly evalDir?: string;
}

const round3 = (n: number): number => Math.round(n * 1000) / 1000;
const show = (n: number | null): string => (n === null ? 'null' : String(round3(n)));

class InputError extends Error {}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isObservationEntry = (value: unknown): value is ObservationEntry =>
  isRecord(value) && typeof value.id === 'string';

const isScoredCase = (value: unknown): value is ScoredCase =>
  isRecord(value) && typeof value.id === 'string' && typeof value.category === 'string';

const readJson = (path: string): unknown => {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (e) {
    throw new InputError(`cannot read ${path}: ${e instanceof Error ? e.message : String(e)}`);
  }
};

const readJsonObject = (path: string, label: string): Record<string, unknown> => {
  const value = readJson(path);
  if (!isRecord(value)) {
    throw new InputError(`${label} (${path}) must be a JSON object`);
  }
  return value;
};

const readObservations = (path: string): { cases?: readonly ObservationEntry[] } => {
  const data = readJsonObject(path, 'observations');
  if (data.cases === undefined) return {};
  if (!Array.isArray(data.cases)) {
    throw new InputError(`observations (${path}): "cases" must be an array`);
  }
  if (!data.cases.every(isObservationEntry)) {
    throw new InputError(`observations (${path}): every entry in "cases" must be an object with a string "id"`);
  }
  return { cases: data.cases };
};

const readEvaluationSet = (path: string): { cases: readonly ScoredCase[] } => {
  const data = readJsonObject(path, 'evaluation set');
  if (!Array.isArray(data.cases)) {
    throw new InputError(`evaluation set (${path}) must have a "cases" array`);
  }
  if (!data.cases.every(isScoredCase)) {
    throw new InputError(
      `evaluation set (${path}): every entry in "cases" must be an object with string "id" and "category"`,
    );
  }
  return { cases: data.cases };
};

const readPassMarks = (path: string): Readonly<Record<string, unknown>> => readJsonObject(path, 'pass marks');

export const main = async (argv: string[], deps: ScoreDeps = {}): Promise<number> => {
  const env = deps.env ?? process.env;
  const out = deps.out ?? console.log;
  const err = deps.err ?? console.error;
  const files = evalSetFiles(deps.evalDir ?? HERE, existsSync);

  const parseCli = () =>
    parseArgs({
      args: argv,
      options: {
        observations: { type: 'string' },
        set: { type: 'string', default: files.evaluationSet },
        'pass-marks': { type: 'string', default: files.passMarks },
        judge: { type: 'string' },
        region: { type: 'string', default: 'eu-west-1' },
      },
    });
  let values: ReturnType<typeof parseCli>['values'];
  try {
    ({ values } = parseCli());
  } catch (e) {
    err(`usage error: ${e instanceof Error ? e.message : String(e)}`);
    return 2;
  }
  if (!values.observations) {
    err('usage error: --observations <file> is required');
    return 2;
  }
  const judgeName = values.judge ?? (env.EVAL_JUDGE || undefined);
  let judge: Judge | null = null;
  if (judgeName !== undefined) {
    if (!JUDGES.includes(judgeName)) {
      err(`usage error: --judge must be one of: ${JUDGES.join(', ')} (got '${judgeName}')`);
      return 2;
    }
    const factory = deps.judgeFactory ?? (await import('./agentcore-judges.js')).bedrockAgentcoreJudge;
    judge = factory(values.region as string);
  }

  let report: Awaited<ReturnType<typeof scoreRun>>;
  try {
    report = await scoreRun(
      readObservations(values.observations),
      readEvaluationSet(values.set as string),
      readPassMarks(values['pass-marks'] as string),
      judge,
    );
  } catch (e) {
    if (!(e instanceof InputError)) throw e;
    err(`error: ${e.message}`);
    return 2;
  }

  for (const r of report.results) {
    out(`  [${r.passed ? 'PASS' : 'FAIL'}] ${r.caseId} (${r.category}): ${r.detail}`);
    if (r.judge) {
      const j = r.judge;
      out(
        `         faithfulness=${j.faithfulness}  correctness=${j.correctness}  relevance=${j.relevance}  refusal=${j.refusal}`,
      );
    }
  }
  out('\n=== per-category ===');
  for (const [cat, c] of Object.entries(report.categories)) {
    const judged =
      c.faithfulness === null
        ? ''
        : `  faithfulness=${show(c.faithfulness)}  correctness=${show(c.correctness)}  relevance=${show(c.relevance)}`;
    out(
      `  ${cat.padEnd(18)} ${c.passed}/${c.total}  acc=${show(c.accuracy)}  pass_mark=${c.passMark ?? '-'}${judged}  ${c.ok ? 'OK' : 'BELOW PASS MARK'}`,
    );
  }
  if (report.inconclusive.length > 0) {
    out(`\nINCONCLUSIVE: no scorable answer for ${report.inconclusive.join(', ')}.`);
    out('An HTTP error, a timeout, a missing case or no judge verdict is not answer quality.');
    return 2;
  }
  out(`\nGATE: ${report.passed ? 'PASSED' : 'FAILED'}`);
  return report.passed ? 0 : 1;
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2));
}
