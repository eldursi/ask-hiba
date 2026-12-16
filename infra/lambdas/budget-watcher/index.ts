// Budget watcher Lambda (cost layer 3). Subscribed to the AWS Budgets SNS topic; when the
// MONTHLY cost budget reaches 100% ACTUAL it engages the Spend stop by writing the Spend stop item
// in the system state table (pk=SPEND_STOP_KEY, engaged=true). DynamoCostGuard's strongly consistent GetItem
// on that item then blocks every later answer.
//
// It validates the message before it engages. The topic policy narrows who can deliver; this check
// decides whether to engage, and it still holds if the topic policy is ever loosened. Engaging is a
// full outage with a manual reset, so it fails safe: a message that is not clearly an AWS Budgets
// notification for this account is logged and does not engage.
//
// The core logic takes the client as a parameter (setSpendStop, handleBudgetEvent), so it is
// unit-testable without AWS; the Lambda export is a thin wrapper.
import type { SendClient } from '../../../ingestion/aws/send-client.js';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, PutCommand } from '@aws-sdk/lib-dynamodb';
import { ACCOUNT_ID, BUDGET_WATCHER_UNRECOGNISED_LOG_EVENT, SPEND_STOP_SET_LOG_EVENT } from '../../config.js';
import { SPEND_STOP_KEY } from '../../../contracts/runtime-constants.js';

export interface SpendStopConfig {
  readonly tableName: string;
  readonly partitionKeyName: string;
  readonly spendStopKey: string;
  readonly nowIso: string; // injected for deterministic tests
}

// What a delivery must prove it is before it is allowed to engage anything.
export interface BudgetNotificationExpectation {
  readonly topicArn: string; // the Budgets topic THIS construct created
  readonly accountId: string; // the 12-digit account this stack is deployed into
}

export type BudgetNotificationCheck =
  | { readonly ok: true; readonly budgetName: string }
  | { readonly ok: false; readonly reason: string };

export interface BudgetWatcherConfig {
  readonly spendStop: SpendStopConfig;
  readonly expected: BudgetNotificationExpectation;
}

export type BudgetWatcherOutcome =
  | { readonly engaged: true; readonly budgetName: string }
  | { readonly engaged: false; readonly reason: string };

// Idempotent: engaging an already-engaged switch is a harmless overwrite. Records who/when for the
// audit trail and the Spend stop runbook (manual reset clears `engaged`).
export async function setSpendStop(client: SendClient, config: SpendStopConfig): Promise<void> {
  await client.send(
    new PutCommand({
      TableName: config.tableName,
      Item: {
        [config.partitionKeyName]: config.spendStopKey,
        engaged: true,
        engagedAt: config.nowIso,
        engagedBy: 'budget-watcher',
      },
    }),
  );
}

function asObject(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

// Identifies the budget a Budgets notification refers to, or undefined if the body is not
// recognisably a Budgets notification for `accountId`.
//
// Two accepted shapes, in order:
//   * JSON - some Budgets/EventBridge-forwarded payloads carry `budgetName` + an account field.
//   * TEXT - what AWS Budgets delivers over SNS today:
//         AWS Budget Notification <date>
//         AWS Account 123456789012
//         You have exceeded the budgeted amount for budget: <name>.
//
// The text form is NOT a documented, versioned contract, which is exactly why the account id is
// matched as a substring rather than by pinning the surrounding wording. If AWS ever changes the
// wording, this returns undefined and the Budget watcher declines to engage (see the fail-safe note at the
// top of the file) - a missed trip is recoverable from the cost dashboards; a spurious trip is an
// outage. The budget's own CloudWatch/Budgets alerting remains the backstop's backstop.
function identifyBudgetMessage(message: string, accountId: string): string | undefined {
  const json = ((): Record<string, unknown> | undefined => {
    try {
      return asObject(JSON.parse(message));
    } catch {
      return undefined;
    }
  })();
  if (json) {
    const account = asString(json.account) ?? asString(json.accountId) ?? asString(json.awsAccountId);
    const name = asString(json.budgetName);
    return name && account === accountId ? name : undefined;
  }
  if (!/AWS\s+Budget\s+Notification/i.test(message)) return undefined;
  if (!message.includes(accountId)) return undefined;
  const named = /budget:?\s+([^\n.]+)/i.exec(message);
  return (named?.[1] ?? 'unnamed').trim();
}

// Returns ok:true ONLY when every record in the event is an SNS delivery from the expected topic
// carrying a Budgets notification for the expected account. Anything else - a different topic, a
// different account, a non-SNS invoke, a hand-rolled test publish, an unset expectation - is
// ok:false with a reason for the logs.
export function identifyBudgetNotification(
  event: unknown,
  expected: BudgetNotificationExpectation,
): BudgetNotificationCheck {
  // Misconfiguration must not turn into "engage on anything": that is the behaviour being removed.
  if (!ACCOUNT_ID.test(expected.accountId)) return { ok: false, reason: 'expected account id is not configured' };
  if (!expected.topicArn.startsWith('arn:aws:sns:')) return { ok: false, reason: 'expected topic ARN is not configured' };

  const records = asObject(event)?.Records;
  if (!Array.isArray(records) || records.length === 0) return { ok: false, reason: 'event carries no SNS Records' };

  let budgetName: string | undefined;
  for (const raw of records) {
    const record = asObject(raw);
    if (record?.EventSource !== 'aws:sns') return { ok: false, reason: 'record is not an aws:sns delivery' };
    const sns = asObject(record.Sns);
    const topicArn = asString(sns?.TopicArn);
    if (topicArn !== expected.topicArn) return { ok: false, reason: 'delivery came from an unexpected topic' };
    const message = asString(sns?.Message);
    if (message === undefined) return { ok: false, reason: 'SNS record has no string Message' };
    const name = identifyBudgetMessage(message, expected.accountId);
    if (name === undefined) {
      return { ok: false, reason: 'message is not an AWS Budgets notification for this account' };
    }
    budgetName ??= name;
  }
  return { ok: true, budgetName: budgetName ?? 'unnamed' };
}

// Validate-then-engage. Exported (client-injected) so the decision is unit-testable without AWS.
// The engage path logs SPEND_STOP_SET_LOG_EVENT: CostControlConstruct alarms on that term, so a
// trip is never silent.
export async function handleBudgetEvent(
  client: SendClient,
  config: BudgetWatcherConfig,
  event: unknown,
): Promise<BudgetWatcherOutcome> {
  const check = identifyBudgetNotification(event, config.expected);
  if (!check.ok) {
    console.warn(`${BUDGET_WATCHER_UNRECOGNISED_LOG_EVENT} ${JSON.stringify({ event: 'budget-notification-not-engaged', reason: check.reason })}`);
    return { engaged: false, reason: check.reason };
  }
  await setSpendStop(client, config.spendStop);
  console.warn(
    `${SPEND_STOP_SET_LOG_EVENT} ${JSON.stringify({
      budgetName: check.budgetName,
      accountId: config.expected.accountId,
      engagedAt: config.spendStop.nowIso,
      note: 'all questions are now refused until the Spend stop item is manually reset',
    })}`,
  );
  return { engaged: true, budgetName: check.budgetName };
}

const TABLE = process.env.SYSTEM_STATE_TABLE_NAME ?? '';
const PK = 'pk'; // the system state table's partition key, as in DynamoCostGuard
const BUDGET_TOPIC_ARN = process.env.BUDGET_TOPIC_ARN ?? '';
const EXPECTED_ACCOUNT_ID = process.env.EXPECTED_ACCOUNT_ID ?? '';
const doc = DynamoDBDocumentClient.from(new DynamoDBClient({}));

// SNS-triggered entry point. Thin wrapper: read env, delegate to the injectable core.
export async function handler(event: unknown): Promise<void> {
  if (!TABLE) throw new Error('SYSTEM_STATE_TABLE_NAME not set');
  await handleBudgetEvent(
    doc,
    {
      spendStop: {
        tableName: TABLE,
        partitionKeyName: PK,
        spendStopKey: SPEND_STOP_KEY,
        nowIso: new Date().toISOString(),
      },
      expected: { topicArn: BUDGET_TOPIC_ARN, accountId: EXPECTED_ACCOUNT_ID },
    },
    event,
  );
}
