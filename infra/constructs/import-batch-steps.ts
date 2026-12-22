// The project-or-space child: 1 Standard child execution of ImportSource's Distributed Map
// imports 1 GitLab project or Confluence space. 5 states: CallImporter, ImporterAnswer?, WaitForRetryAfter,
// ReturnImportResult, ReturnUnsafeWrites. No batch count, no busy branch, no wait cap here: the importer decides
// `more`, `retry` (Retry-After, 3,600 s at most; a longer one is `failed`), `complete` or `failed` (`contracts/sync-protocol.contract.json` `importerAnswer`).
// The importer's answer is kept in the state field `importerAnswer`.
// ImporterAnswer? has 4 branches: `more` calls again, `retry` with a positive whole `retryAfterSeconds` waits,
// `complete` with a boolean `partial` or `failed` with 1 of the 2 `failureErrors` is final, and anything else
// is `unsafe`.
// The child never fails on an importer error: an error or an unknown answer returns `unsafe`, because that
// call may have left a torn write; the parent then drains before it releases ownership. A refused call
// (reserved concurrency) never ran, so only it is retried. Tests: infra/constructs/import-batch-steps.test.ts.
import { Choice, Condition, type IChainable, Succeed, Wait, WaitTime } from 'aws-cdk-lib/aws-stepfunctions';
import type { Construct } from 'constructs';
import { contractWord, IMPORTER_ANSWER, jsonataState } from './sync-steps.js';
import { IMPORT_THROTTLE_RETRY, SYNC_TIMING } from './sync-timing.js';

const errors = JSON.stringify(IMPORTER_ANSWER.failureErrors);
const [MORE, RETRY, COMPLETE, FAILED] = ['more', 'retry', 'complete', 'failed'].map((w) =>
  contractWord(IMPORTER_ANSWER.statuses, w),
);

export const buildImportProcessor = (scope: Construct): IChainable => {
  const returnUnsafe = Succeed.jsonata(scope, 'ReturnUnsafeWrites', {
    outputs: {
      projectOrSpace: '{% $states.input.projectOrSpace %}',
      status: 'unsafe',
      error: "{% $exists($states.input.error) ? $states.input.error : 'InvalidImportResult' %}",
    },
  });
  const returnResult = Succeed.jsonata(scope, 'ReturnImportResult', {
    outputs: '{% $merge([{"projectOrSpace": $states.input.projectOrSpace}, $states.input.importerAnswer]) %}',
  });
  const batch = jsonataState(scope, 'CallImporter', {
    Type: 'Task',
    Resource: 'arn:aws:states:::lambda:invoke',
    Arguments: {
      FunctionName: '{% $states.input.functionArn %}',
      Payload: {
        source: '{% $states.input.source %}',
        projectOrSpace: '{% $states.input.projectOrSpace %}',
        owner: '{% $states.input.owner %}',
      },
    },
    TimeoutSeconds: SYNC_TIMING.importBatchTaskTimeout.toSeconds(),
    Output: '{% $merge([$states.input, {"importerAnswer": $states.result.Payload}]) %}',
  });
  batch.addRetry(IMPORT_THROTTLE_RETRY);
  batch.addCatch(returnUnsafe, { outputs: '{% $merge([$states.input, {"error": $states.errorOutput.Error}]) %}' });
  const wait = Wait.jsonata(scope, 'WaitForRetryAfter', {
    time: WaitTime.seconds('{% $states.input.importerAnswer.retryAfterSeconds %}'),
  });
  const w = '$states.input.importerAnswer';
  const decide = Choice.jsonata(scope, 'ImporterAnswer?')
    .when(Condition.jsonata(`{% ${w}.status = "${MORE}" %}`), batch)
    .when(
      Condition.jsonata(
        `{% ${w}.status = "${RETRY}" and $type(${w}.retryAfterSeconds) = "number" and ${w}.retryAfterSeconds > 0 and ${w}.retryAfterSeconds = $floor(${w}.retryAfterSeconds) %}`,
      ),
      wait,
    )
    .when(
      Condition.jsonata(
        `{% (${w}.status = "${COMPLETE}" and $type(${w}.partial) = "boolean") or (${w}.status = "${FAILED}" and ${w}.error in ${errors}) %}`,
      ),
      returnResult,
    )
    .otherwise(returnUnsafe);
  wait.next(batch);
  batch.next(decide);
  return batch;
};
