// Unit test for the Budget watcher (infra/lambdas/budget-watcher). Exercises the
// client-injected core (setSpendStop) with a fake doc client - zero live AWS.
import type { SendClient } from '../ingestion/aws/send-client.js';
import { describe, it, expect, vi } from 'vitest';
import { setSpendStop, handleBudgetEvent } from '../infra/lambdas/budget-watcher/index.js';
import { BUDGET_WATCHER_UNRECOGNISED_LOG_EVENT } from '../infra/config.js';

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
      partitionKeyName: 'pk',
      spendStopKey: 'spend-stop',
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

  it('honors a custom partition key / Spend stop key', async () => {
    const doc = fakeDoc();
    await setSpendStop(doc, { tableName: 't', partitionKeyName: 'id', spendStopKey: 'KILL', nowIso: 'x' });
    expect((doc.puts[0] as { Item: Record<string, unknown> }).Item).toMatchObject({ id: 'KILL', engaged: true });
  });
});

describe('Budget watcher handleBudgetEvent with an unrecognised message', () => {
  const config = {
    spendStop: { tableName: 't', partitionKeyName: 'pk', spendStopKey: 'spend-stop', nowIso: '2026-11-18T00:00:00.000Z' },
    expected: { topicArn: 'arn:aws:sns:eu-west-1:123456789012:budget-topic', accountId: '123456789012' },
  };
  const event = {
    Records: [
      { EventSource: 'aws:sns', Sns: { TopicArn: config.expected.topicArn, Message: 'Budgets changed its wording' } },
    ],
  };

  it('does not engage, and logs one RAG_BUDGET_WATCHER_UNRECOGNISED line with the reason', async () => {
    const doc = fakeDoc();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const outcome = await handleBudgetEvent(doc, config, event);
    const logged = warn.mock.calls.map((c) => String(c[0])).filter((l) => l.includes(BUDGET_WATCHER_UNRECOGNISED_LOG_EVENT));
    warn.mockRestore();
    expect(outcome.engaged).toBe(false);
    expect(doc.puts).toHaveLength(0);
    expect(logged).toHaveLength(1);
    expect(logged[0]).toContain('not an AWS Budgets notification');
  });
});
