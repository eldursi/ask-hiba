// EvaluationScheduleConstruct: a scheduled evaluation run against the deployed /query API.
// EventBridge rule → runner Lambda (`infra/lambdas/eval-runner`) → /query, plus a read of each
// request's audit record by traceId. Opt-in with `--context evalSchedule=<rate or cron expression>`
// (dev): every run spends daily-cap units, one per evaluation case.
//
// No retries: a retried run spends the cap again and a partial run is already reported as
// INCONCLUSIVE by the runner. The Lambda timeout (15 minutes, the Lambda maximum) bounds the evaluation
// set at roughly 25 cases at the runner's 35-second per-request ceiling; a larger set needs a
// different runner.
import { Duration } from 'aws-cdk-lib';
import { Rule, Schedule } from 'aws-cdk-lib/aws-events';
import { LambdaFunction } from 'aws-cdk-lib/aws-events-targets';
import { Runtime } from 'aws-cdk-lib/aws-lambda';
import { NodejsFunction } from 'aws-cdk-lib/aws-lambda-nodejs';
import type { RestApi } from 'aws-cdk-lib/aws-apigateway';
import type { ILogGroup } from 'aws-cdk-lib/aws-logs';
import { Construct } from 'constructs';
import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { evalSetFiles } from '../../eval/live-runner.mjs';
import { opsLogGroup } from './log-retention.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const ENTRY = join(HERE, '..', 'lambdas', 'eval-runner', 'index.ts');
const EVAL_DIR = join(HERE, '..', '..', 'eval');

// The copy command for the bundle: the files `evalSetFiles` picks (company folder, else sample), placed
// next to the handler under their own names, which is where the runner reads them.
export const evalFilesCopyCommand = (evalDir: string, outputDir: string, exists: (path: string) => boolean): string => {
  const { evaluationSet, passMarks } = evalSetFiles(evalDir, exists);
  return `cp "${evaluationSet}" "${passMarks}" "${outputDir}/"`;
};

export interface EvaluationScheduleConstructProps {
  // A `rate(...)` or `cron(...)` EventBridge schedule expression.
  readonly scheduleExpression: string;
  readonly api: RestApi;
  readonly auditLogGroup: ILogGroup;
}

export class EvaluationScheduleConstruct extends Construct {
  constructor(scope: Construct, id: string, props: EvaluationScheduleConstructProps) {
    super(scope, id);
    if (!/^(rate|cron)\(.+\)$/.test(props.scheduleExpression)) {
      throw new Error(
        `evalSchedule must be a rate(...) or cron(...) expression (got ${JSON.stringify(props.scheduleExpression)})`,
      );
    }

    const runner = new NodejsFunction(this, 'Runner', {
      runtime: Runtime.NODEJS_24_X,
      entry: ENTRY,
      handler: 'handler',
      timeout: Duration.minutes(15),
      logGroup: opsLogGroup(this, 'RunnerLogs'),
      bundling: {
        externalModules: [], // bundle the pinned CloudWatch Logs SDK
        commandHooks: {
          beforeBundling: () => [],
          beforeInstall: () => [],
          // The evaluation set and pass marks are owner inputs: shipped as data, read at run time.
          afterBundling: (_inputDir: string, outputDir: string) => [
            evalFilesCopyCommand(EVAL_DIR, outputDir, existsSync),
          ],
        },
      },
      environment: {
        RAG_BASE_URL: props.api.url,
        AUDIT_LOG_GROUP: props.auditLogGroup.logGroupName,
      },
    });
    props.auditLogGroup.grant(runner, 'logs:FilterLogEvents');

    new Rule(this, 'Schedule', {
      description: 'Scheduled evaluation run through /query (D-83)',
      schedule: Schedule.expression(props.scheduleExpression),
      targets: [new LambdaFunction(runner, { retryAttempts: 0 })],
    });
  }
}
