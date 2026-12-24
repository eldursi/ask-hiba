// The live evaluation runner: the ONLY evaluation path. It sends each evaluation case to the
// deployed /query API (answer path + the configured generation + Answer policy - what a user gets), then reads
// that request's audit record by traceId from CloudWatch Logs with IAM credentials. The
// retrieved-sources list lives only in the audit record; the public API never returns it.
//
// Per case it scores Citation recall (the expected source is cited) or Refusal correctness, and
// reports both per category against the pass marks. It also returns an observations document, which the
// offline scorer (`score-cli.ts`) re-scores, optionally adds the AgentCore judges to, and the CI scoring job reads.
//
// The pass rule (Refusal correctness, Citation recall, the pass marks) is written twice: here, in plain
// JavaScript, because `node eval/run_live_eval.mjs` and the scheduled runner Lambda run it without a TypeScript
// step, and in `scoring.ts` (`scoreCase`, `aggregate`), which also applies the AgentCore judges. Change both
// together; `citesSource` is the 1 shared copy of the citation rule.
//
// No file system, no process exit and no AWS SDK here: the CLI (`run_live_eval.mjs`) and the
// scheduled runner Lambda (`infra/lambdas/eval-runner`) supply those.
//
// It also holds the 1 copy of the helpers that `scripts/quick-check.mjs`
// imports: `parseBaseUrl`, `REQUEST_TIMEOUT_MS`, `diagnose` and `citesSource`.

import { join } from 'node:path';

// Validate the RAW value, then parse: `''.replace(/\/?$/, '/')` is '/', which is truthy, so a guard
// on the normalised value could never fire. Returns `{ baseUrl }` (ends with 1 slash) or `{ error }`.
export const parseBaseUrl = (raw) => {
  const value = (raw ?? '').trim();
  if (!value) {
    return {
      error:
        'ASK_HIBA_BASE_URL is required (the /query REST API base, e.g. https://xxxx.execute-api.eu-west-1.amazonaws.com/prod/)',
    };
  }
  try {
    return { baseUrl: new URL(value).toString().replace(/\/?$/, '/') };
  } catch {
    return { error: `ASK_HIBA_BASE_URL is not a valid URL: ${value}` };
  }
};

// The files a run uses: the deployer's company file in `<evalDir>/company/` when it exists,
// else the sample file in `evalDir`. `exists` is the caller's file check: this module reads no files.
export const evalSetFiles = (evalDir, exists) => {
  const pick = (name) =>
    exists(join(evalDir, 'company', name)) ? join(evalDir, 'company', name) : join(evalDir, name);
  return { evaluationSet: pick('evaluation_set.json'), passMarks: pick('pass_marks.json') };
};

// An evaluation run that can hang is not a regression signal. The server's own budget is 25s
// (Lambda) behind a 29s API Gateway cap, so 35s means "the server has definitively stopped".
export const REQUEST_TIMEOUT_MS = 35_000;

// A transport/authorisation/budget failure is NOT an answer-quality result. Scoring a 403 or a 429
// as "expected source not cited" would record an outage as a retrieval regression - a number that
// then gets believed. `kind` is the error body's `kind`, when the API sent one. Returns '' for a
// status that needs no explanation (a 2xx, or a 4xx the caller checks itself).
export const diagnose = (status, kind) => {
  if (status === 0) return 'no response - network, DNS, or the request timed out';
  if (status === 403) return 'the API refused the request (access denied)';
  if (status === 429) {
    if (kind === 'cost/over-cap') return 'the org-wide DAILY CAP is exhausted (cost/over-cap)';
    if (kind === 'cost/spend-stop') return 'the Spend stop is engaged (cost/spend-stop)';
    // The API Gateway stage throttle answers 429 before the Lambda runs.
    if (kind === 'request/rate-limited')
      return 'the API stage throttle limited the request (request/rate-limited) - slow down and retry';
    return 'the org-wide DAILY CAP is exhausted, the Spend stop is engaged, or the API stage throttle limited the request';
  }
  if (status === 503) return 'service unavailable: try again shortly';
  if (status >= 500) return 'a backend failure - check the query Lambda logs and the traceId';
  return '';
};

// Citation match: the cited URI ends with the expected source (a path suffix) on a path boundary,
// so `a/b.md` matches `.../a/b.md` but not `.../xa/b.md`. A trailing slash on the URI is ignored.
// `eval/scoring.ts` calls this function, so the rule exists once.
export const citesSource = (uri, expectSource) => {
  if (!uri || !expectSource) return false;
  const u = uri.replace(/\/$/, '');
  return u === expectSource || u.endsWith(`/${expectSource}`);
};

/**
 * Reads one audit record by traceId through a CloudWatch Logs `FilterLogEvents` call supplied by
 * the caller (`filterLogEvents(params) -> { events, nextToken }`). Records land a few seconds after
 * the response, so a miss is retried before it is reported as missing. Within 1 attempt it follows
 * `nextToken`: CloudWatch Logs can return an empty page with a token while a later page holds the event.
 */
export const cloudWatchAuditReader = (
  filterLogEvents,
  logGroupName,
  { startTime, attempts = 4, delayMs = 2_000 } = {},
) => {
  return async (traceId) => {
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      let nextToken;
      do {
        const out = await filterLogEvents({
          logGroupName,
          startTime,
          filterPattern: `{ $.traceId = "${traceId}" }`,
          limit: 1,
          ...(nextToken ? { nextToken } : {}),
        });
        const message = out?.events?.[0]?.message;
        if (message) return JSON.parse(message);
        nextToken = out?.nextToken;
      } while (nextToken);
      if (attempt < attempts) await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
    return null;
  };
};

const CATEGORIES = ['factual', 'exact-identifier', 'multi-hop', 'refusal'];

// Stops a run on a set the runner and the scorer cannot read, before any request spends the daily
// cap. The company set lives only in the company copy, so this is the only place its shape is checked.
const assertEvaluationSet = (cases) => {
  const problems = [];
  if (!Array.isArray(cases) || cases.length === 0) {
    problems.push('the set has no "cases" list, or it is empty');
  } else {
    const ids = new Set();
    cases.forEach((c, i) => {
      const id = typeof c?.id === 'string' && c.id ? c.id : `case ${i}`;
      if (typeof c?.id !== 'string' || !c.id) problems.push(`${id}: no id`);
      else if (ids.has(c.id)) problems.push(`${id}: the id is used twice`);
      else ids.add(c.id);
      if (!CATEGORIES.includes(c?.category)) problems.push(`${id}: category must be 1 of ${CATEGORIES.join(', ')}`);
      if (typeof c?.query !== 'string' || !c.query.trim()) problems.push(`${id}: no query`);
      if (c?.category === 'refusal') {
        if (c.shouldRefuse !== true) problems.push(`${id}: a refusal case needs "shouldRefuse": true`);
        if (c.expectSource !== undefined) problems.push(`${id}: a refusal case cites no source`);
      } else if (typeof c?.expectSource !== 'string' || !c.expectSource) {
        problems.push(`${id}: an answered case needs an expectSource`);
      }
    });
  }
  if (problems.length > 0) throw new Error(`The evaluation set is not valid:\n- ${problems.join('\n- ')}`);
};

/**
 * Runs the evaluation cases through /query. `passMarks` maps category -> minimum pass rate; a category
 * without a numeric pass mark is reported but does not fail the run. Returns the exit code the CLI uses:
 * 0 every category with a pass mark meets it, 1 below its pass mark (measured), 2 inconclusive (not measured).
 */
export const runLiveEval = async ({
  baseUrl,
  cases,
  passMarks,
  readAuditRecord,
  fetchImpl = fetch,
  log = console.log,
  timeoutMs = REQUEST_TIMEOUT_MS,
}) => {
  assertEvaluationSet(cases);
  const observations = [];
  const byCat = {};
  let inconclusive = 0;
  for (const c of cases) {
    let res;
    try {
      res = await fetchImpl(baseUrl + 'query', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: c.query }),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      inconclusive += 1;
      observations.push({ id: c.id, httpStatus: 0 });
      log(`SKIP  [${c.category}] ${c.id}: ${diagnose(0)} (${err?.name ?? 'error'})`);
      continue;
    }
    if (!res.ok) {
      // Not a quality result. Counted as inconclusive so it can never look like a passing or a
      // failing ANSWER - the run reports it separately and refuses to publish a rate.
      inconclusive += 1;
      observations.push({ id: c.id, httpStatus: res.status });
      const kind = (await res.json().catch(() => null))?.kind;
      log(`SKIP  [${c.category}] ${c.id}: HTTP ${res.status} - ${diagnose(res.status, kind) || 'unexpected status'}`);
      continue;
    }
    const b = await res.json().catch(() => null);
    if (
      !b ||
      typeof b.answer !== 'string' ||
      typeof b.refused !== 'boolean' ||
      !Array.isArray(b.citations) ||
      !b.citations.every((x) => x && typeof x.sourceUri === 'string')
    ) {
      inconclusive += 1;
      observations.push({ id: c.id, httpStatus: res.status });
      log(`SKIP  [${c.category}] ${c.id}: HTTP ${res.status} - unreadable or invalid answer body`);
      continue;
    }
    let why;
    if (c.shouldRefuse) {
      why = b.refused === true ? '' : 'expected refusal, got an answer';
    } else if (b.refused) {
      why = 'refused an answerable question';
    } else {
      why = b.citations.some((x) => citesSource(x.sourceUri, c.expectSource))
        ? ''
        : `expected source ${c.expectSource} not cited`;
    }
    observations.push({
      id: c.id,
      httpStatus: res.status,
      traceId: b.traceId ?? null,
      refused: b.refused === true,
      answer: b.answer,
      citations: b.citations.map((x) => ({ sourceUri: x.sourceUri, snippet: x.snippet ?? '' })),
      auditRecord: null,
    });
    const ok = why === '';
    byCat[c.category] ??= { p: 0, t: 0 };
    byCat[c.category].t += 1;
    if (ok) byCat[c.category].p += 1;
    log(`${ok ? 'PASS' : 'FAIL'}  [${c.category}] ${c.id}: ${c.query.slice(0, 55)}${ok ? '' : '  <- ' + why}`);
  }

  if (readAuditRecord) {
    let missing = 0;
    for (const o of observations) {
      if (!o.traceId) continue;
      o.auditRecord = await readAuditRecord(o.traceId);
      if (!o.auditRecord) missing += 1;
    }
    log(`\nAUDIT RECORDS: read ${observations.filter((o) => o.auditRecord).length}, not found ${missing}`);
  } else {
    log('\nAUDIT RECORDS: not read (no audit log group configured) - the retrieved-sources list is unavailable');
  }

  log('\nBY CATEGORY (Citation recall for answerable cases, Refusal correctness for refusal cases):');
  let belowPassMark = false;
  for (const [k, v] of Object.entries(byCat)) {
    const passMark = typeof passMarks?.[k] === 'number' ? passMarks[k] : undefined;
    const below = passMark !== undefined && v.p / v.t < passMark;
    if (below) belowPassMark = true;
    log(`  ${k}: ${v.p}/${v.t}  pass_mark=${passMark ?? '-'}${below ? '  BELOW PASS MARK' : ''}`);
  }

  // An inconclusive run publishes no rate at all: dividing by the full case count would let an
  // outage read as a low score; dividing by the scored count would let ONE answered case read as 100%.
  const document = { version: 1, cases: observations };
  if (inconclusive > 0) {
    log(`\nINCONCLUSIVE: ${inconclusive}/${cases.length} case(s) never produced an answer.`);
    log(
      'A 403/429/503/timeout or an unreadable or invalid answer body is an access, budget, service or transport result - not answer quality.',
    );
    log(`Scored ${cases.length - inconclusive}/${cases.length}; no overall rate is published for a partial run.`);
    return { exitCode: 2, observations: document };
  }
  const pass = Object.values(byCat).reduce((n, v) => n + v.p, 0);
  log(
    `\nOVERALL: ${pass}/${cases.length}  GATE: ${belowPassMark ? 'FAILED (a category is below its pass mark)' : 'PASSED'}`,
  );
  return { exitCode: belowPassMark ? 1 : 0, observations: document };
};
