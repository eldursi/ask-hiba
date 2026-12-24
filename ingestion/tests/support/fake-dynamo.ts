// A Freshness table that answers the strongly consistent reads of the import path (`GetCommand`). The
// writers of the lock record are outside this suite; the import path only reads it.
import { GetCommand } from '@aws-sdk/lib-dynamodb';
import type { SendClient } from '../../aws/send-client.js';

export class FakeDynamo {
  readonly items: Record<string, Record<string, unknown>> = {};
  readonly reads: { TableName?: string; Key?: Record<string, unknown>; ConsistentRead?: boolean }[] = [];

  constructor(readonly table = 'control') {}

  readonly send = (async (command: unknown): Promise<unknown> => {
    if (!(command instanceof GetCommand))
      throw new Error(`FakeDynamo does not answer ${(command as object).constructor.name}`);
    const { TableName, Key, ConsistentRead } = command.input;
    this.reads.push({ TableName, Key, ConsistentRead });
    if (TableName !== this.table) throw new Error(`unknown table ${TableName}`);
    return { Item: this.items[String(Key!.pk)] };
  }) satisfies SendClient['send'];
}
