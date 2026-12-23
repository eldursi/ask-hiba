// The Budget watcher's own behaviour: which SNS messages engage the Spend stop, what it writes, and what it logs
// when it declines. The stack side (topic policy, budgets, alarms) is in tests/architecture/cost-controls.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { BUDGET_WATCHER_UNRECOGNISED_LOG_EVENT } from '../../config.js';
import type { SendClient } from '../../../ingestion/aws/send-client.js';
import { handleBudgetEvent, identifyBudgetNotification } from './index.js';

const ACCOUNT = '123456789012';
const TOPIC_ARN = 'arn:aws:sns:eu-west-1:123456789012:AskHibaRetrievalStack-CostControlBudgetAlarmTopic';

// The text shape AWS Budgets actually delivers over SNS today.
const budgetMessage = (accountId = ACCOUNT, budgetName = 'AskHibaDailyBudget'): string => {
  return [
    'AWS Budget Notification September 23, 2026',
    `AWS Account ${accountId}`,
    '',
    `You have exceeded the budgeted amount for budget: ${budgetName}.`,
    'Budgeted Amount: $50.00',
    'Alert Amount: $50.00',
    'ACTUAL Amount: $61.24',
  ].join('\n');
};

const snsEvent = (overrides: { message?: string; topicArn?: string; eventSource?: string } = {}): unknown => {
  return {
    Records: [
      {
        EventSource: overrides.eventSource ?? 'aws:sns',
        Sns: { TopicArn: overrides.topicArn ?? TOPIC_ARN, Message: overrides.message ?? budgetMessage() },
      },
    ],
  };
};

const expected = { topicArn: TOPIC_ARN, accountId: ACCOUNT };

const fakeDoc = (): SendClient & { puts: unknown[] } => {
  const puts: unknown[] = [];
  return {
    puts,
    async send(command: unknown) {
      puts.push(command);
      return {};
    },
  };
};

const spendStop = { tableName: 't', nowIso: '2026-09-23T00:00:00.000Z' };

describe('Budget watcher: only a Budgets notification for this account engages the Spend stop', () => {
  afterEach(() => vi.restoreAllMocks());

  // A genuine Budgets notification for this account engages. If this fails, the Spend stop
  // never trips, and nothing else reports it.
  it('engages on a genuine Budgets notification for this account', async () => {
    const doc = fakeDoc();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const outcome = await handleBudgetEvent(doc, { spendStop, expected }, snsEvent());
    expect(outcome.engaged).toBe(true);
    expect(outcome).toEqual({ engaged: true, budgetName: 'AskHibaDailyBudget' });
    expect(doc.puts).toHaveLength(1);
    // The item DynamoCostGuard reads: a call is allowed only when `engaged` is absent or exactly false.
    const put = (doc.puts[0] as { input: { TableName: string; Item: Record<string, unknown> } }).input;
    expect(put.TableName).toBe(spendStop.tableName);
    expect(put.Item).toMatchObject({
      pk: 'spend-stop',
      engaged: true,
      engagedBy: 'budget-watcher',
      engagedAt: spendStop.nowIso,
    });
  });

  it('identifies the budget name after the colon rather than the notification heading', () => {
    expect(
      identifyBudgetNotification(snsEvent({ message: budgetMessage(ACCOUNT, 'AskHibaMonthlyBudget') }), expected),
    ).toEqual({
      ok: true,
      budgetName: 'AskHibaMonthlyBudget',
    });
  });

  // The wording of a published Budgets SNS delivery: https://dev.classmethod.jp/articles/aws-budgets-line
  it('engages on the "Budget Name:" wording that AWS Budgets delivers', async () => {
    const doc = fakeDoc();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const message = [
      'AWS Budget Notification May 12, 2021',
      `AWS Account ${ACCOUNT}`,
      '',
      'Dear AWS Customer,',
      '',
      'You requested that we alert you when the ACTUAL Cost associated with your ask-hiba.monthly budget is greater than $0.24 for the current month. The ACTUAL Cost associated with this budget is $1.65. You can find additional details below and by accessing the AWS Budgets dashboard [1].',
      '',
      'Budget Name: ask-hiba.monthly',
      'Budget Type: Cost',
      'Budgeted Amount: $0.30',
      'Alert Type: ACTUAL',
      'Alert Threshold: > $0.24',
      'ACTUAL Amount: $1.65',
      '',
      '[1] https://console.aws.amazon.com/billing/home#/budgets',
      '',
    ].join('\n');
    expect(await handleBudgetEvent(doc, { spendStop, expected }, snsEvent({ message }))).toEqual({
      engaged: true,
      budgetName: 'ask-hiba.monthly',
    });
    expect(doc.puts).toHaveLength(1);
  });

  it.each(['', 'You have exceeded the budgeted amount for budget:   .', 'Budget Name: \nBudget Type: Cost'])(
    'declines a notification without a budget name (%j)',
    async (line) => {
      const doc = fakeDoc();
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      const message = `AWS Budget Notification September 23, 2026\nAWS Account ${ACCOUNT}\n${line}`;
      expect((await handleBudgetEvent(doc, { spendStop, expected }, snsEvent({ message }))).engaged).toBe(false);
      expect(doc.puts).toHaveLength(0);
    },
  );

  // Receiving a message is not proof of an overspend: only a Budgets notification engages.
  it('does NOT engage on a message that is not a Budgets notification', async () => {
    const doc = fakeDoc();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const outcome = await handleBudgetEvent(doc, { spendStop, expected }, snsEvent({ message: 'hello there' }));
    expect(outcome.engaged).toBe(false);
    expect(doc.puts, 'a non-budget message engaged the Spend stop').toHaveLength(0);
  });

  // The account check is the half of the defence that survives a topic-policy mistake.
  it('does NOT engage on a Budgets notification for a DIFFERENT account', async () => {
    const doc = fakeDoc();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const outcome = await handleBudgetEvent(
      doc,
      { spendStop, expected },
      snsEvent({ message: budgetMessage('999988887777') }),
    );
    expect(outcome.engaged).toBe(false);
    expect(doc.puts).toHaveLength(0);
  });

  // Shape checks: wrong topic, wrong event source, empty/garbage payloads.
  it.each([
    ['a different topic', snsEvent({ topicArn: 'arn:aws:sns:eu-west-1:123456789012:SomeOtherTopic' })],
    ['a non-SNS event source', snsEvent({ eventSource: 'aws:s3' })],
    ['no Records at all', {}],
    ['an empty Records array', { Records: [] }],
    ['null', null],
    ['a bare string', 'over budget'],
  ])('does NOT engage on %s', async (_label, event) => {
    const doc = fakeDoc();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const outcome = await handleBudgetEvent(doc, { spendStop, expected }, event);
    expect(outcome.engaged).toBe(false);
    expect(doc.puts).toHaveLength(0);
  });

  // Fail safe and leave a trace: a message it cannot identify is logged once, with the
  // reason, so a missed trip can be debugged.
  it('logs 1 unrecognised line with the reason when it declines to engage', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const result = identifyBudgetNotification(snsEvent({ message: 'hello there' }), expected);
    expect(result.ok).toBe(false);
    await handleBudgetEvent(fakeDoc(), { spendStop, expected }, snsEvent({ message: 'hello there' }));
    const logged = warn.mock.calls
      .map((c) => String(c[0]))
      .filter((l) => l.includes(BUDGET_WATCHER_UNRECOGNISED_LOG_EVENT));
    expect(logged).toHaveLength(1);
    expect(logged[0]).toContain('not-engaged');
    expect(logged[0]).toContain('not an AWS Budgets notification');
  });
});
