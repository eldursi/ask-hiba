// CloudWatchAuditLog tests: exercise the PutLogEvents path + lazy stream creation against a MOCK
// client so the audit write + request-refused mapping are proven with ZERO live AWS calls.
import { describe, it, expect } from 'vitest';
import { CloudWatchAuditLog } from './cloudwatch-audit-log.js';
import type { AwsSendClient as LogsClient } from '../aws-send-client.js';
import type { QueryAuditEvent } from '../../modules/interfaces/audit-log.js';

const CFG = { logGroupName: '/ask-hiba/audit', logStreamName: 'stream-1' };

const EVENT: QueryAuditEvent = {
  timestamp: '2026-06-22T10:00:00.000Z',
  queryText: 'how does billing work?',
  outcome: 'answered',
  status: 200,
};

// Records sent commands by class name so tests can assert PutLogEvents vs CreateLogStream order.
const mockClient = (handlers: {
  put?: (i: any) => unknown;
  create?: (i: any) => unknown;
}): LogsClient & { calls: string[] } => {
  const calls: string[] = [];
  return {
    calls,
    async send(command: any) {
      const name = command.constructor.name;
      calls.push(name);
      if (name === 'CreateLogStreamCommand') return handlers.create ? handlers.create(command.input) : {};
      return handlers.put ? handlers.put(command.input) : {};
    },
  };
};

describe('CloudWatchAuditLog (mock client, no AWS calls)', () => {
  // Happy path: one PutLogEvents with the event serialised as the message + parsed timestamp.
  it('writes the audit event as a log event', async () => {
    let captured: any;
    const client = mockClient({
      put: (i) => {
        captured = i;
        return {};
      },
    });
    const res = await new CloudWatchAuditLog(client, CFG).recordQuery(EVENT);
    expect(res.ok).toBe(true);
    expect(client.calls).toEqual(['PutLogEventsCommand']);
    expect(captured.logGroupName).toBe('/ask-hiba/audit');
    expect(captured.logEvents[0].timestamp).toBe(Date.parse(EVENT.timestamp));
    expect(JSON.parse(captured.logEvents[0].message).queryText).toBe(EVENT.queryText);
  });

  // Missing stream: first Put throws ResourceNotFoundException => CreateLogStream then retry Put.
  it('lazily creates the stream and retries on ResourceNotFoundException', async () => {
    let putCalls = 0;
    const client = mockClient({
      put: () => {
        putCalls += 1;
        if (putCalls === 1) throw Object.assign(new Error('no stream'), { name: 'ResourceNotFoundException' });
        return {};
      },
    });
    const res = await new CloudWatchAuditLog(client, CFG).recordQuery(EVENT);
    expect(res.ok).toBe(true);
    expect(client.calls).toEqual(['PutLogEventsCommand', 'CreateLogStreamCommand', 'PutLogEventsCommand']);
  });

  // CreateLogStream race: a concurrent writer already created the stream => treat as success and
  // still retry the put.
  it('treats ResourceAlreadyExistsException on create as success and retries the put', async () => {
    let putCalls = 0;
    const client = mockClient({
      put: () => {
        putCalls += 1;
        if (putCalls === 1) throw Object.assign(new Error('no stream'), { name: 'ResourceNotFoundException' });
        return {};
      },
      create: () => {
        throw Object.assign(new Error('exists'), { name: 'ResourceAlreadyExistsException' });
      },
    });
    const res = await new CloudWatchAuditLog(client, CFG).recordQuery(EVENT);
    expect(res.ok).toBe(true);
    expect(client.calls).toEqual(['PutLogEventsCommand', 'CreateLogStreamCommand', 'PutLogEventsCommand']);
  });

  // Refuse the request when PutLogEvents accepts the request but REJECTS our single event.
  it('refuses the request when the log event is rejected', async () => {
    const client = mockClient({ put: () => ({ rejectedLogEventsInfo: { tooOldLogEventEndIndex: 0 } }) });
    const res = await new CloudWatchAuditLog(client, CFG).recordQuery(EVENT);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.kind).toBe('audit/backend-unavailable');
  });

  // Invariant #4, request-refused support: a failure becomes a typed AuditLogError, no throw.
  it('maps a failure to audit/backend-unavailable without throwing', async () => {
    const client: LogsClient = {
      async send() {
        throw Object.assign(new Error('denied'), { name: 'AccessDeniedException' });
      },
    };
    const res = await new CloudWatchAuditLog(client, CFG).recordQuery(EVENT);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.kind).toBe('audit/backend-unavailable');
  });
});
