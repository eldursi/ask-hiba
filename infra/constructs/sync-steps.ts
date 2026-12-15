// The shared parts of ImportSource and IndexSource: the indexing request contract,
// the freshness metric, the 1 email both machines send, and the JSONata expressions both use.
// Both machines are JSONata state machines. Rules: every email holds only the source, the error name
// and the execution ARN; the `error` variable is assigned on every path into the email.
import { CustomState, QueryLanguage, TaskInput } from 'aws-cdk-lib/aws-stepfunctions';
import { SnsPublish } from 'aws-cdk-lib/aws-stepfunctions-tasks';
import type { ITopic } from 'aws-cdk-lib/aws-sns';
import type { Construct } from 'constructs';
import syncProtocol from '../../contracts/sync-protocol.contract.json' with { type: 'json' };
import { SEND_RETRY } from './sync-timing.js';

// The freshness heartbeat: FinaliseResult publishes it after a commit; the freshness alarm watches its silence.
export const SYNC_METRIC_NAMESPACE = 'RagIngestion/Sync';
export const LAST_COMPLETE_SYNC_METRIC_NAME = 'LastCompleteSyncUpdated';
export interface SyncBranch { readonly name: string; readonly dataSourceId: string }
export const INDEX_REQUEST = syncProtocol.indexRequest;
export const OWNERS = syncProtocol.owners;

/** The format of `utcIso` (ingestion/core/formats.ts): UTC, whole seconds. */
export const ISO_SECONDS = "'[Y0001]-[M01]-[D01]T[H01]:[m01]:[s01]Z'";
/** The 3 context keys the ingestion handlers read (`execution`), never the whole context object. */
export const EXECUTION_EXPR = '{"Id": $states.context.Execution.Id, "Name": $states.context.Execution.Name, '
  + '"StartTime": $states.context.Execution.StartTime}';
export const EXECUTION = `{% ${EXECUTION_EXPR} %}`;
/** The import owner: 1 per ImportSource execution. */
export const IMPORT_OWNER = `{% '${OWNERS.importPrefix}' & $states.context.Execution.Name %}`;

export interface NotifyProps {
  readonly topic: ITopic;
  /** Fixed per machine, for example `RAG sync: import failed`. */
  readonly subject: string;
  /** A JSONata expression that names the source. */
  readonly source: string;
}

/** 1 OpsAlerts email (`opsAlertMessage`): `{source, error, execution}`. It reads the `$error` variable. */
export function notify(scope: Construct, id: string, props: NotifyProps): SnsPublish {
  const task = SnsPublish.jsonata(scope, id, {
    topic: props.topic,
    subject: props.subject,
    message: TaskInput.fromObject({
      source: props.source,
      error: '{% $error %}',
      execution: '{% $states.context.Execution.Id %}',
    }),
    outputs: '{% $states.input %}',
  });
  task.addRetry(SEND_RETRY);
  return task;
}
if (syncProtocol.opsAlertMessage.keys.join() !== 'source,error,execution') throw new Error('notify() does not match opsAlertMessage');

/**
 * A raw JSONata state. CDK renders a CustomState's Catch from the state's own query language only, so
 * without it the Catch would lose `Output` and `Assign`.
 */
export function jsonataState(scope: Construct, id: string, stateJson: Record<string, unknown>): CustomState {
  const state = new CustomState(scope, id, { stateJson });
  (state as unknown as { queryLanguage: QueryLanguage }).queryLanguage = QueryLanguage.JSONATA;
  return state;
}
