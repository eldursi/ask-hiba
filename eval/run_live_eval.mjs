// LIVE end-to-end evaluation CLI: runs the evaluation set against a DEPLOYED /query endpoint (the
// real user path - answer path + the configured generation + Answer policy). The runner itself is
// `live-runner.mjs`; the scheduled runner Lambda uses the same module.
//
// Reports Citation recall and Refusal correctness per category against `pass_marks.json` and exits
// 0 (at its pass marks), 1 (a category below its pass mark) or 2 (inconclusive or usage). With
// RAG_AUDIT_LOG_GROUP set it reads each request's audit record by traceId from CloudWatch Logs with
// the caller's IAM credentials (`logs:FilterLogEvents`). With EVAL_OBSERVATIONS_OUT set it writes
// the observations document for the offline scorer and the AgentCore judges (`pnpm run eval:score`).
//
// API mode: this runner works against mode `none` only; in `secret-header` it gets 403.
//
// COST: every case is a real /query and counts against the org-wide daily cap (default 40), so a
// run can consume most of the day; once the cap is gone the remaining cases come back 429, which
// is reported as INCONCLUSIVE, never as a retrieval regression.
//
// Usage:  RAG_BASE_URL=".../prod/" [RAG_AUDIT_LOG_GROUP=/rag/audit-retrieval] \
//         [EVAL_OBSERVATIONS_OUT=run.json] node eval/run_live_eval.mjs
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { cloudWatchAuditReader, evalSetFiles, parseBaseUrl, runLiveEval } from './live-runner.mjs';

const { baseUrl, error } = parseBaseUrl(process.env.RAG_BASE_URL);
if (error) {
  console.error(error);
  process.exit(2);
}

const HERE = fileURLToPath(new URL('.', import.meta.url));
// The company set in eval/company/ when it exists, else the sample set.
const files = evalSetFiles(HERE, existsSync);
const evaluationSet = JSON.parse(readFileSync(files.evaluationSet, 'utf8'));
const passMarks = JSON.parse(readFileSync(files.passMarks, 'utf8'));

let readAuditRecord;
const auditLogGroup = (process.env.RAG_AUDIT_LOG_GROUP ?? '').trim();
if (auditLogGroup) {
  const { CloudWatchLogsClient, FilterLogEventsCommand } = await import('@aws-sdk/client-cloudwatch-logs');
  const client = new CloudWatchLogsClient({ region: process.env.AWS_REGION ?? 'eu-west-1' });
  readAuditRecord = cloudWatchAuditReader((params) => client.send(new FilterLogEventsCommand(params)), auditLogGroup, {
    startTime: Date.now() - 60_000,
  });
}

const { exitCode, observations } = await runLiveEval({
  baseUrl,
  cases: evaluationSet.cases,
  passMarks,
  readAuditRecord,
});
const out = (process.env.EVAL_OBSERVATIONS_OUT ?? '').trim();
if (out) {
  writeFileSync(out, JSON.stringify(observations, null, 2));
  console.log(`observations written to ${out} - score them with: pnpm run eval:score --observations ${out}`);
}
process.exit(exitCode);
