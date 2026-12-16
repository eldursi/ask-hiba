// Unit test for the Budget watcher (infra/lambdas/budget-watcher). Exercises the
// client-injected core (setSpendStop) with a fake doc client - zero live AWS.
import type { SendClient } from '../ingestion/aws/send-client.js';
import { describe, it, expect } from 'vitest';
import { setSpendStop } from '../infra/lambdas/budget-watcher/index.js';

function fakeDoc(): SendClient & { puts: Record<string, unknown>[] } {
  const puts: Record<string, unknown>[] = [];
  return {
    puts,
    async send(command: unknown) {
      puts.push((command as { input: Record<string, unknown> }).input);
      return {};
    },
  };
}

describe('Budget watcher setSpendStop', () => {
  it('writes the Spend stop item the cost guard checks (pk=spend-stop, engaged=true)', async () => {
    const doc = fakeDoc();
    await setSpendStop(doc, {
      tableName: 'cost-table',
      nowIso: '2026-06-22T03:00:00.000Z',
    });
    expect(doc.puts).toHaveLength(1);
    const put = doc.puts[0] as { TableName: string; Item: Record<string, unknown> };
    expect(put.TableName).toBe('cost-table');
    // Must match what DynamoCostGuard reads: pk='spend-stop', engaged=true (its strongly consistent
    // GetItem allows a call only when `engaged` is absent or exactly false).
    expect(put.Item).toMatchObject({ pk: 'spend-stop', engaged: true, engagedBy: 'budget-watcher' });
    expect(put.Item.engagedAt).toBe('2026-06-22T03:00:00.000Z');
  });
});
