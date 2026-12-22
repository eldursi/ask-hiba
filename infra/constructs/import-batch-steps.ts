// The project-or-space child: 1 Standard child execution of ImportSource's Distributed Map
// imports 1 GitLab project or Confluence space. 5 states: ImportBatch, ImportComplete?, WaitForRetryAfter,
// ReturnImportResult, ReturnUnsafeWrites. No batch count, no busy branch, no wait cap here: the worker decides
// `more`, `retry` (Retry-After, 3,600 s at most; a longer one is `failed`), `complete` or `failed` (`contracts/sync-protocol.contract.json` `worker`).
// The child never fails on a worker error: an error or an unknown answer returns `unsafe`, because that
// call may have left a torn write; the parent then drains before it releases ownership. A refused call
// (reserved concurrency) never ran, so only it is retried. Tests: infra/constructs/import-batch-steps.test.ts.
import { Choice, Condition, type IChainable, Succeed, Wait, WaitTime } from 'aws-cdk-lib/aws-stepfunctions';
import type { Construct } from 'constructs';
import syncProtocol from '../../contracts/sync-protocol.contract.json' with { type: 'json' };
import { jsonataState } from './sync-steps.js';
import { IMPORT_THROTTLE_RETRY, SYNC_TIMING } from './sync-timing.js';

const WORKER = syncProtocol.worker;
const errors = JSON.stringify(WORKER.failureErrors);

export const buildImportProcessor = (scope: Construct): IChainable => {
  const returnUnsafe = Succeed.jsonata(scope, 'ReturnUnsafeWrites', {
    outputs: {
      projectOrSpace: '{% $states.input.projectOrSpace %}',
      status: 'unsafe',
      error: "{% $exists($states.input.error) ? $states.input.error : 'InvalidImportResult' %}",
    },
  });
  const returnResult = Succeed.jsonata(scope, 'ReturnImportResult', {
    outputs: '{% $merge([{"projectOrSpace": $states.input.projectOrSpace}, $states.input.worker]) %}',
  });
  const batch = jsonataState(scope, 'ImportBatch', {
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
    Output: '{% $merge([$states.input, {"worker": $states.result.Payload}]) %}',
  });
  batch.addRetry(IMPORT_THROTTLE_RETRY);
  batch.addCatch(returnUnsafe, { outputs: '{% $merge([$states.input, {"error": $states.errorOutput.Error}]) %}' });
  const wait = Wait.jsonata(scope, 'WaitForRetryAfter', {
    time: WaitTime.seconds('{% $states.input.worker.retryAfterSeconds %}'),
  });
  const w = '$states.input.worker';
  const decide = Choice.jsonata(scope, 'ImportComplete?')
    .when(Condition.jsonata(`{% ${w}.status = "more" %}`), batch)
    .when(
      Condition.jsonata(
        `{% ${w}.status = "retry" and $type(${w}.retryAfterSeconds) = "number" and ${w}.retryAfterSeconds > 0 and ${w}.retryAfterSeconds = $floor(${w}.retryAfterSeconds) %}`,
      ),
      wait,
    )
    .when(
      Condition.jsonata(
        `{% (${w}.status = "complete" and $type(${w}.partial) = "boolean") or (${w}.status = "failed" and ${w}.error in ${errors}) %}`,
      ),
      returnResult,
    )
    .otherwise(returnUnsafe);
  wait.next(batch);
  batch.next(decide);
  return batch;
};
