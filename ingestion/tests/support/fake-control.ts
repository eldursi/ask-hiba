// Test doubles for the control path (the control table and the inspections). No AWS: each fake answers `send(command)` for the real SDK v3 command
// classes and throws the real SDK v3 error classes, built with their constructors.
import { readFileSync } from 'node:fs';
import { vi } from 'vitest';
import {
  BedrockAgentServiceException,
  GetIngestionJobCommand,
  ListIngestionJobsCommand,
  ResourceNotFoundException as BedrockResourceNotFound,
} from '@aws-sdk/client-bedrock-agent';
import { PutMetricDataCommand, type PutMetricDataCommandInput } from '@aws-sdk/client-cloudwatch';
import {
  ConditionalCheckFailedException,
  DynamoDBServiceException,
  TransactionCanceledException,
} from '@aws-sdk/client-dynamodb';
import { DeleteCommand, GetCommand, PutCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import {
  DescribeExecutionCommand,
  ExecutionAlreadyExists,
  ExecutionDoesNotExist,
  StartExecutionCommand,
  type StartExecutionCommandInput,
} from '@aws-sdk/client-sfn';
import type { SendClient } from '../../aws/send-client.js';

export type Item = Record<string, unknown>;
type Values = Record<string, unknown> | undefined;

/** Silence the control path's log lines in a test file; returns the spies so a test can read them. */
export const quietLogs = (): {
  info: ReturnType<typeof vi.spyOn>;
  warn: ReturnType<typeof vi.spyOn>;
  error: ReturnType<typeof vi.spyOn>;
} => {
  return {
    info: vi.spyOn(console, 'info').mockImplementation(() => {}),
    warn: vi.spyOn(console, 'warn').mockImplementation(() => {}),
    error: vi.spyOn(console, 'error').mockImplementation(() => {}),
  };
};

export const conditionalFailure = (): ConditionalCheckFailedException => {
  return new ConditionalCheckFailedException({ message: 'The conditional request failed', $metadata: {} });
};

export const cancelled = (reasons: readonly string[]): TransactionCanceledException => {
  return new TransactionCanceledException({
    message: `Transaction cancelled, please refer cancellation reasons for specific reasons [${reasons.join(', ')}]`,
    $metadata: {},
    CancellationReasons: reasons.map((Code) => ({ Code })),
  });
};

/** DynamoDB's answer to an empty ExpressionAttributeValues map ("must not be empty"). */
export const emptyValueMap = (): DynamoDBServiceException => {
  return new DynamoDBServiceException({
    name: 'ValidationException',
    $fault: 'client',
    $metadata: {},
    message: 'ExpressionAttributeValues must not be empty',
  });
};

/**
 * EVALUATES a condition expression against `item` (or no item), so the tests check the expression the
 * code really sends, not a copy of the lock rules. DynamoDB's rule for a missing attribute: a
 * comparison against an absent attribute is false. Supports `attribute_not_exists(x)`, `a op :v`,
 * `OR` and `AND` (AND binds the whole expression).
 */
export const evaluate = (item: Item | undefined, expression: string | undefined, values: Values): boolean => {
  if (expression === undefined) return true;
  if (expression.includes(' AND ')) return expression.split(' AND ').every((part) => evaluate(item, part, values));
  for (const clause of expression.split(' OR ').map((c) => c.trim())) {
    if (clause.startsWith('attribute_not_exists(')) {
      const attr = clause.slice('attribute_not_exists('.length, -1);
      if (!item || !(attr in item)) return true;
      continue;
    }
    const op = ['<=', '>=', '<', '>', '='].find((o) => clause.includes(` ${o} `));
    if (!op) throw new Error(`FakeControlTable cannot evaluate clause: ${clause}`);
    const [attr, placeholder] = clause.split(` ${op} `).map((p) => p.trim()) as [string, string];
    if (!item || !(attr in item)) continue; // DynamoDB: a comparison on an absent attribute is false
    if (!values || !(placeholder in values)) throw new Error(`no value for ${placeholder}`);
    const actual = item[attr] as string;
    const expected = values[placeholder] as string;
    const holds =
      op === '='
        ? actual === expected
        : op === '<='
          ? actual <= expected
          : op === '>='
            ? actual >= expected
            : op === '<'
              ? actual < expected
              : actual > expected;
    if (holds) return true;
  }
  return false;
};

type CommandKind = 'Get' | 'Put' | 'Delete' | 'TransactWrite';

/**
 * The control table, 1 item per `pk`, behind a document-client `send`. TransactWrite is all-or-nothing
 * and, like DynamoDB, refuses 2 actions on 1 item. `conditions` records every ConditionExpression sent
 * by a write (each transaction action too), in order.
 */
export class FakeControlTable implements SendClient {
  readonly name = 'control';
  readonly items = new Map<string, Item>();
  readonly conditions: string[] = [];
  readonly gets: Array<{ pk: string; consistent: boolean }> = [];
  transactions = 0;
  private readonly failures: Array<{ kind: CommandKind | undefined; error: Error }> = [];

  /** The next call of `kind` (or any call) throws `error` instead of running. */
  failNext(error: Error, kind?: CommandKind): void {
    this.failures.push({ kind, error });
  }

  /** The item of `pk` as a copy, or undefined. */
  get(pk: string): Item | undefined {
    const item = this.items.get(pk);
    return item ? { ...item } : undefined;
  }

  /** Every item, keyed by pk and sorted, for whole-table comparisons. */
  snapshot(): Record<string, Item> {
    return Object.fromEntries([...this.items.keys()].sort().map((pk) => [pk, { ...this.items.get(pk) }]));
  }

  async send(command: unknown): Promise<unknown> {
    const kind: CommandKind | undefined =
      command instanceof GetCommand
        ? 'Get'
        : command instanceof PutCommand
          ? 'Put'
          : command instanceof DeleteCommand
            ? 'Delete'
            : command instanceof TransactWriteCommand
              ? 'TransactWrite'
              : undefined;
    if (!kind) throw new Error(`FakeControlTable does not answer ${String((command as object)?.constructor?.name)}`);
    const failure = this.failures.findIndex((f) => f.kind === undefined || f.kind === kind);
    if (failure >= 0) throw this.failures.splice(failure, 1)[0]!.error;
    if (command instanceof GetCommand) {
      const pk = command.input.Key!.pk as string;
      this.gets.push({ pk, consistent: command.input.ConsistentRead === true });
      const item = this.get(pk);
      return item ? { Item: item, $metadata: {} } : { $metadata: {} };
    }
    if (command instanceof PutCommand) {
      const { Item: item, ConditionExpression, ExpressionAttributeValues } = command.input;
      this.check(item!.pk as string, ConditionExpression, ExpressionAttributeValues, true);
      this.items.set(item!.pk as string, { ...item });
      return { $metadata: {} };
    }
    if (command instanceof DeleteCommand) {
      const { Key, ConditionExpression, ExpressionAttributeValues } = command.input;
      this.check(Key!.pk as string, ConditionExpression, ExpressionAttributeValues, true);
      this.items.delete(Key!.pk as string);
      return { $metadata: {} };
    }
    return this.transact(command as TransactWriteCommand);
  }

  private check(pk: string, condition: string | undefined, values: Values, throwOnFail: boolean): boolean {
    if (values !== undefined && Object.keys(values).length === 0) throw emptyValueMap();
    if (condition !== undefined) this.conditions.push(condition);
    const ok = evaluate(this.items.get(pk), condition, values);
    if (!ok && throwOnFail) throw conditionalFailure();
    return ok;
  }

  private transact(command: TransactWriteCommand): unknown {
    this.transactions += 1;
    const actions = command.input.TransactItems ?? [];
    const pks: string[] = [];
    const reasons: string[] = [];
    for (const action of actions) {
      const body = action.Put ?? action.Delete;
      if (!body || Object.keys(action).length !== 1)
        throw new Error('FakeControlTable answers only Put and Delete actions');
      if (body.TableName !== this.name) throw new Error(`unexpected table ${body.TableName}`);
      const pk = ((action.Put?.Item ?? action.Delete?.Key) as Item | undefined)?.pk as string;
      pks.push(pk);
      reasons.push(
        this.check(pk, body.ConditionExpression, body.ExpressionAttributeValues, false)
          ? 'None'
          : 'ConditionalCheckFailed',
      );
    }
    if (new Set(pks).size !== pks.length) throw new Error('DynamoDB refuses two actions on one item in a transaction');
    if (reasons.includes('ConditionalCheckFailed')) throw cancelled(reasons);
    for (const action of actions) {
      if (action.Put) this.items.set(action.Put.Item!.pk as string, { ...action.Put.Item });
      else this.items.delete(action.Delete!.Key!.pk as string);
    }
    return { $metadata: {} };
  }
}

/** Step Functions: DescribeExecution answers `status` (or throws it), StartExecution records the call. */
export class FakeSfn implements SendClient {
  readonly starts: StartExecutionCommandInput[] = [];
  readonly describes: string[] = [];

  constructor(
    public describe: (arn: string) => string | Error = () => 'RUNNING',
    public startError?: Error,
    public existingInput = '{}',
  ) {}

  async send(command: unknown): Promise<unknown> {
    if (command instanceof DescribeExecutionCommand) {
      const arn = command.input.executionArn!;
      this.describes.push(arn);
      const answer = this.describe(arn);
      if (answer instanceof Error) throw answer;
      return { executionArn: arn, status: answer, input: this.existingInput, $metadata: {} };
    }
    if (command instanceof StartExecutionCommand) {
      this.starts.push(command.input);
      if (this.startError) throw this.startError;
      return { executionArn: 'arn', $metadata: {} };
    }
    throw new Error('FakeSfn answers DescribeExecution and StartExecution only');
  }
}

export const executionMissing = (): ExecutionDoesNotExist =>
  new ExecutionDoesNotExist({ message: 'Execution Does Not Exist', $metadata: {} });
export const executionExists = (): ExecutionAlreadyExists =>
  new ExecutionAlreadyExists({ message: 'Execution Already Exists', $metadata: {} });
export const bedrockNotFound = (): BedrockResourceNotFound =>
  new BedrockResourceNotFound({ message: 'not found', $metadata: {} });

/** An AWS error of the given name with no modelled class (e.g. a 5xx), on the Bedrock base class. */
export const bedrockError = (name: string): BedrockAgentServiceException => {
  return new BedrockAgentServiceException({ name, $fault: 'server', $metadata: {}, message: name });
};

/**
 * Bedrock agent: GetIngestionJob answers `job` (a status, or an error), ListIngestionJobs answers
 * `pages` (status lists, or an error), 1 page per call through `nextToken`.
 */
export class FakeBedrock implements SendClient {
  readonly calls: Array<{ op: 'get' | 'list'; input: Record<string, unknown> }> = [];

  constructor(
    public pages: Array<readonly string[] | Error> = [],
    public job?: string | Error,
  ) {}

  async send(command: unknown): Promise<unknown> {
    if (command instanceof GetIngestionJobCommand) {
      this.calls.push({ op: 'get', input: { ...command.input } });
      if (this.job === undefined) throw new Error('a job listing was expected, not GetIngestionJob');
      if (this.job instanceof Error) throw this.job;
      return { ingestionJob: { ingestionJobId: command.input.ingestionJobId, status: this.job }, $metadata: {} };
    }
    if (command instanceof ListIngestionJobsCommand) {
      const { nextToken, ...rest } = command.input;
      this.calls.push({ op: 'list', input: { ...rest } });
      const index = nextToken === undefined ? 0 : Number(nextToken);
      const page = this.pages[index];
      if (page instanceof Error) throw page;
      return {
        ingestionJobSummaries: (page ?? []).map((status) => ({ status })),
        ...(index + 1 < this.pages.length ? { nextToken: String(index + 1) } : {}),
        $metadata: {},
      };
    }
    throw new Error('FakeBedrock answers GetIngestionJob and ListIngestionJobs only');
  }
}

/** CloudWatch PutMetricData: records each input; throws `error` when set. */
export class FakeMetrics implements SendClient {
  readonly calls: PutMetricDataCommandInput[] = [];

  constructor(public error?: Error) {}

  async send(command: unknown): Promise<unknown> {
    if (!(command instanceof PutMetricDataCommand)) throw new Error('FakeMetrics answers PutMetricData only');
    this.calls.push(command.input);
    if (this.error) throw this.error;
    return { $metadata: {} };
  }
}

/**
 * Seed `source` as held by `owner`, for tests of the commit, release and owner checks. It writes through the table with the same condition, so it fails when another owner holds
 * it. The acquisition rules are tested through `DynamoSourceLock.acquireImport`.
 */
export const seedLock = async (
  table: FakeControlTable,
  source: string,
  owner: string,
  now = new Date(),
  seconds = 14400,
): Promise<void> => {
  const iso = (d: Date): string => `${d.toISOString().slice(0, 19)}Z`;
  await table.send(
    new PutCommand({
      TableName: table.name,
      Item: {
        pk: `lock#${source}`,
        lockOwner: owner,
        lockExpiresAt: iso(new Date(now.getTime() + seconds * 1000)),
        acquiredAt: iso(now),
      },
      ConditionExpression: 'attribute_not_exists(pk) OR lockOwner = :me',
      ExpressionAttributeValues: { ':me': owner },
    }),
  );
};

/** The contract files, parsed. */
export const SOURCE_RECORD = JSON.parse(
  readFileSync(new URL('../../../contracts/source-record.contract.json', import.meta.url), 'utf8'),
);
export const SYNC_PROTOCOL = JSON.parse(
  readFileSync(new URL('../../../contracts/sync-protocol.contract.json', import.meta.url), 'utf8'),
);
