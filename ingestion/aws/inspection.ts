// The inspections of ownership recovery and safe release: Step Functions DescribeExecution and
// Bedrock GetIngestionJob or ListIngestionJobs. Only service and connection errors become `InspectionFailed`;
// any other error is a coding error and propagates.
import {
  GetIngestionJobCommand,
  ListIngestionJobsCommand,
  type IngestionJobSummary,
} from '@aws-sdk/client-bedrock-agent';
import { DescribeExecutionCommand } from '@aws-sdk/client-sfn';
import { ENDED_JOB_STATUSES } from '../../contracts/runtime-constants.js';
import { errorMessage } from '../core/errors.js';
import { EXECUTION_MISSING, InspectionFailed } from '../core/source-record.js';
import type { SendClient } from './send-client.js';
import { isAwsCallError } from './transient.js';

const ACTIVE_JOB_STATUSES: ReadonlySet<string> = new Set(['STARTING', 'IN_PROGRESS', 'STOPPING']);
const ENDED_JOB_STATUS_SET: ReadonlySet<string> = new Set(ENDED_JOB_STATUSES);
export const isEndedJobStatus = (status: string): boolean => ENDED_JOB_STATUS_SET.has(status);

const nameOf = (error: unknown): unknown =>
  typeof error === 'object' && error !== null ? (error as { name?: unknown }).name : undefined;

/**
 * DescribeExecution's status, or `EXECUTION_MISSING`: the execution was deleted (90 days after it closed) or is
 * too new to read (eventual consistency); the lock decides which. Any other service or connection error is a
 * failed inspection.
 * https://docs.aws.amazon.com/step-functions/latest/dg/service-quotas.html (90-day retention),
 * https://docs.aws.amazon.com/step-functions/latest/apireference/API_DescribeExecution.html (eventually consistent)
 */
export const executionStatus = async (sfn: SendClient, arn: string): Promise<string> => {
  try {
    const response = (await sfn.send(new DescribeExecutionCommand({ executionArn: arn }))) as { status: string };
    return response.status;
  } catch (error) {
    if (nameOf(error) === 'ExecutionDoesNotExist') return EXECUTION_MISSING;
    if (isAwsCallError(error))
      throw new InspectionFailed(`DescribeExecution ${arn}: ${errorMessage(error)}`, { cause: error });
    throw error;
  }
};

/**
 * Whether `jobId` has not ended (GetIngestionJob; only COMPLETE, FAILED and STOPPED have), or, with no `jobId`
 * or when GetIngestionJob answers ResourceNotFoundException for it, whether 1 complete ListIngestionJobs
 * inspection of the data source finds an active job. Any other service or connection error is a failed
 * inspection, never "no active job".
 */
export const bedrockHasActiveJob = async (
  bedrock: SendClient,
  knowledgeBaseId: string,
  dataSourceId: string,
  jobId?: string,
): Promise<boolean> => {
  try {
    if (jobId) {
      try {
        const response = (await bedrock.send(
          new GetIngestionJobCommand({ knowledgeBaseId, dataSourceId, ingestionJobId: jobId }),
        )) as { ingestionJob: { status: string } };
        return !isEndedJobStatus(response.ingestionJob.status);
      } catch (error) {
        if (nameOf(error) !== 'ResourceNotFoundException') throw error;
      }
    }
    // Only the active jobs, not the whole history: 1 STATUS filter, EQ, up to 10 values
    // (https://docs.aws.amazon.com/bedrock/latest/APIReference/API_agent_IngestionJobFilter.html). The page does
    // not say how several values combine; a live read on dev returned COMPLETE jobs for
    // ["COMPLETE", "FAILED"] and none for ["FAILED"], so they are OR-ed. The status is checked again here.
    let nextToken: string | undefined;
    do {
      const page = (await bedrock.send(
        new ListIngestionJobsCommand({
          knowledgeBaseId,
          dataSourceId,
          ...(nextToken === undefined ? {} : { nextToken }),
          filters: [{ attribute: 'STATUS', operator: 'EQ', values: [...ACTIVE_JOB_STATUSES].sort() }],
        }),
      )) as { ingestionJobSummaries: IngestionJobSummary[]; nextToken?: string };
      if (page.ingestionJobSummaries.some((job) => ACTIVE_JOB_STATUSES.has(job.status as string))) return true;
      nextToken = page.nextToken;
    } while (nextToken !== undefined);
  } catch (error) {
    if (error instanceof InspectionFailed || !isAwsCallError(error)) throw error;
    throw new InspectionFailed(
      `Bedrock inspection of ${dataSourceId} ${jobId ?? '(all jobs)'}: ${errorMessage(error)}`,
      { cause: error },
    );
  }
  return false;
};
