// SQS consumer of indexing requests (ADR-0022, D-265).
//
// 1 message is 1 indexing request (`indexRequest` in contracts/sync-protocol.contract.json), sent by
// ImportSource after a usable import. The consumer reads only `source` and `importId` and starts 1 IndexSource
// run named `<source>-<import id>` with input `{"request": <request>}`; IndexSource's acceptance checks the
// whole request (the 1 trust boundary, also for a replay). A duplicate message cannot start a second run:
// Step Functions accepts the same name and input while that run is open, and refuses a reused name after it
// closed or with another input (`ExecutionAlreadyExists`). The consumer then compares the stored input: the
// same request is a duplicate; a different one fails the message. Any other error fails the message, so SQS
// retries it and then moves it to the DLQ.
import { DescribeExecutionCommand, StartExecutionCommand } from '@aws-sdk/client-sfn';
import { stepFunctionsClient } from '../aws/clients.js';
import type { SendClient } from '../aws/send-client.js';
import { stableJson } from '../core/formats.js';
import { RequestRejected, executionName } from '../core/index-request.js';
import { INGESTION_ENV } from '../../contracts/ingestion-env.js';
import { required } from '../core/env.js';

export interface SqsEvent {
  readonly Records: ReadonlyArray<{ readonly messageId?: string; readonly body: string }>;
}

/** A run of that name exists with another request. The message fails, so it reaches the DLQ and its alarm. */
export class RunConflict extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RunConflict';
  }
}

const nonEmptyString = (value: unknown): value is string => typeof value === 'string' && value.length > 0;

const parseBody = (body: string): { source: string; importId: string } & Record<string, unknown> => {
  let request: unknown;
  try {
    request = JSON.parse(body);
  } catch (error) {
    throw new RequestRejected(`the message body is not JSON: ${(error as Error).message}`);
  }
  // Only what the run name needs; IndexSource's acceptance checks the whole request.
  if (
    typeof request !== 'object' ||
    request === null ||
    Array.isArray(request) ||
    !nonEmptyString((request as Record<string, unknown>).source) ||
    !nonEmptyString((request as Record<string, unknown>).importId)
  ) {
    throw new RequestRejected('an indexing request needs a source and an importId');
  }
  return request as { source: string; importId: string };
};

export const handle = async (event: SqsEvent, sfn: SendClient, stateMachineArn: string): Promise<void> => {
  for (const record of event.Records) {
    const request = parseBody(record.body);
    const name = executionName(request.source, request.importId);
    const input = stableJson({ request });
    try {
      await sfn.send(new StartExecutionCommand({ stateMachineArn, name, input }));
      console.info(`started indexing ${name}`);
    } catch (error) {
      if ((error as { name?: unknown } | null)?.name !== 'ExecutionAlreadyExists') throw error;
      // The name exists. Only the same input makes this a duplicate; a different request under the same name
      // fails the message, so it reaches the DLQ and its alarm.
      const arn = `${stateMachineArn.replace(':stateMachine:', ':execution:')}:${name}`;
      const existing = (await sfn.send(new DescribeExecutionCommand({ executionArn: arn }))) as { input: string };
      if (stableJson(JSON.parse(existing.input)) !== input)
        throw new RunConflict(`run ${name} exists with a different request`);
      console.info(`indexing ${name} already exists; duplicate request`);
    }
  }
};

let sfnClient: SendClient | undefined;

export const handler = (event: SqsEvent): Promise<void> => {
  sfnClient ??= stepFunctionsClient();
  return handle(event, sfnClient, required(INGESTION_ENV.STATE_MACHINE_ARN, process.env));
};
