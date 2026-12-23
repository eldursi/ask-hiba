// The shared parts of ImportSource and IndexSource: the indexing request contract,
// the freshness metric, the 1 email both machines send, the JSONata expressions both use, and each machine's
// fixed name and execution role.
// Both machines are JSONata state machines. Rules: every email holds only the source, the error name
// and the execution ARN; the `error` variable is assigned on every path into the email.
import { ArnFormat, Stack } from 'aws-cdk-lib';
import { Role, ServicePrincipal } from 'aws-cdk-lib/aws-iam';
import { CustomState, QueryLanguage, TaskInput } from 'aws-cdk-lib/aws-stepfunctions';
import { SnsPublish } from 'aws-cdk-lib/aws-stepfunctions-tasks';
import type { ITopic } from 'aws-cdk-lib/aws-sns';
import type { Construct } from 'constructs';
import syncProtocol from '../../contracts/sync-protocol.contract.json' with { type: 'json' };
import { SEND_RETRY } from './sync-timing.js';

// The freshness heartbeat: FinaliseResult publishes it after a commit; the freshness alarm watches its silence.
export const SYNC_METRIC_NAMESPACE = 'AskHiba/Ingestion/Sync';
export const LAST_COMPLETE_SYNC_METRIC_NAME = 'LastCompleteSyncUpdated';
export interface SyncBranch {
  readonly name: string;
  readonly dataSourceId: string;
}
export const INDEX_REQUEST = syncProtocol.indexRequest;
export const OWNERS = syncProtocol.owners;
export const IMPORTER_ANSWER = syncProtocol.importerAnswer;
export const CLEANUP_ANSWER = syncProtocol.cleanupAnswer;
export const ACCEPTANCE_ANSWERS = syncProtocol.acceptanceAnswers;
export const INDEX_OUTCOME = syncProtocol.indexOutcome;

/**
 * A word that a machine condition compares with, taken from the contract list that owns it. The build
 * fails when the contract no longer holds the word, so a condition cannot read a value no Lambda answers.
 */
export const contractWord = (list: readonly string[], word: string): string => {
  if (!list.includes(word)) throw new Error(`the sync protocol contract has no "${word}" in ${list.join(', ')}`);
  return word;
};

/** The format of `utcIso` (ingestion/core/formats.ts): UTC, whole seconds. */
export const ISO_SECONDS = "'[Y0001]-[M01]-[D01]T[H01]:[m01]:[s01]Z'";
/** The 3 context keys the ingestion handlers read (`execution`), never the whole context object. */
export const EXECUTION_EXPR =
  '{"Id": $states.context.Execution.Id, "Name": $states.context.Execution.Name, ' +
  '"StartTime": $states.context.Execution.StartTime}';
export const EXECUTION = `{% ${EXECUTION_EXPR} %}`;
/** The import owner: 1 per ImportSource execution. */
export const IMPORT_OWNER = `{% '${OWNERS.importPrefix}' & $states.context.Execution.Name %}`;

export interface NotifyProps {
  readonly topic: ITopic;
  /** Fixed per machine, for example `ask-hiba sync: import failed`. */
  readonly subject: string;
  /** A JSONata expression that names the source. */
  readonly source: string;
}

/** 1 OpsAlerts email (`opsAlertMessage`): `{source, error, execution}`. It reads the `$error` variable. */
export const notify = (scope: Construct, id: string, props: NotifyProps): SnsPublish => {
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
};
if (syncProtocol.opsAlertMessage.keys.join() !== 'source,error,execution')
  throw new Error('notify() does not match opsAlertMessage');

/**
 * A raw JSONata state. CDK renders a CustomState's Catch from the state's own query language only, so
 * without it the Catch would lose `Output` and `Assign`.
 */
export const jsonataState = (scope: Construct, id: string, stateJson: Record<string, unknown>): CustomState => {
  const state = new CustomState(scope, id, { stateJson });
  (state as unknown as { queryLanguage: QueryLanguage }).queryLanguage = QueryLanguage.JSONATA;
  return state;
};

/**
 * The fixed name of a sync machine, `<stack name>-<suffix>`, unique per account and Region like the stack name.
 * Its execution role trusts Step Functions only for this 1 machine of this account (confused-deputy guard,
 * `aws:SourceArn` and `aws:SourceAccount`, AWS Step Functions Developer Guide, "Creating an IAM role for your
 * state machine"). The ARN is built from the name, so the role does not depend on the machine.
 */
export const syncMachineIdentity = (scope: Construct, suffix: string): { stateMachineName: string; role: Role } => {
  const stack = Stack.of(scope);
  const stateMachineName = `${stack.stackName}-${suffix}`;
  const machineArn = stack.formatArn({
    service: 'states',
    resource: 'stateMachine',
    resourceName: stateMachineName,
    arnFormat: ArnFormat.COLON_RESOURCE_NAME,
  });
  const role = new Role(scope, 'MachineRole', {
    assumedBy: new ServicePrincipal('states.amazonaws.com', {
      conditions: { ArnLike: { 'aws:SourceArn': machineArn }, StringEquals: { 'aws:SourceAccount': stack.account } },
    }),
  });
  return { stateMachineName, role };
};
