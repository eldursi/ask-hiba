// The weekly "unanswered questions" report is a saved Logs Insights query on the
// audit log group. The template pins the log group, the filter and the output fields. The query
// shows the question text, so it has no dashboard widget, export or schedule (1-month retention).
import { describe, it, expect } from 'vitest';
import { CloudWatchAuditLog } from '../src/implementations/cloudwatch/cloudwatch-audit-log.js';
import type { Step } from '../src/core/entities/entities.js';
import { synthRetrieval } from './support/synth.js';

describe('unanswered-questions saved query', () => {
  const t = synthRetrieval();
  const defs = Object.values(t.findResources('AWS::Logs::QueryDefinition'));

  it('creates exactly 1 query definition, named with its 7-day range', () => {
    expect(defs).toHaveLength(1);
    expect(defs[0]!.Properties.Name).toMatch(/7 days/);
  });

  it('reads the audit log group (by reference, not by string)', () => {
    const groups = t.findResources('AWS::Logs::LogGroup', {
      Properties: { LogGroupName: '/ask-hiba/audit-retrieval' },
    });
    const [auditId] = Object.keys(groups);
    expect(auditId).toBeDefined();
    expect(defs[0]!.Properties.LogGroupNames).toEqual([{ Ref: auditId }]);
  });

  // The refusal reason can follow session, rewrite or guardrail steps, so the filter matches a step at any position.
  it('keeps refusals with a no-evidence or non-answer check step and no guardrail step, grouped by question', () => {
    const q = String(defs[0]!.Properties.QueryString);
    expect(q).toContain("filter outcome = 'refused'");
    expect(q).toContain('@message like /"type":"(no-evidence|non-answer-check)"/');
    expect(q).toContain('@message not like /"type":"guardrail-intervened/');
    expect(q).not.toContain('steps.0');
    expect(q).toContain('by tolower(trim(queryText)) as question');
  });

  // The audit record comes from the real audit writer; the filter regexes come from the synthesized query.
  it('matches a refusal reason after earlier steps, and skips a guardrail intervention', async () => {
    const q = String(defs[0]!.Properties.QueryString);
    const reason = new RegExp(/@message like \/([^/]+)\//.exec(q)![1]!);
    const guard = new RegExp(/@message not like \/([^/]+)\//.exec(q)![1]!);
    const written = async (steps: Step[]): Promise<string> => {
      const messages: string[] = [];
      const client = {
        send: async (cmd: { input: { logEvents?: { message: string }[] } }) => {
          messages.push(...(cmd.input.logEvents ?? []).map((e) => e.message));
          return {};
        },
      };
      await new CloudWatchAuditLog(client as never, { logGroupName: 'g', logStreamName: 's' }).recordQuery({
        timestamp: '2026-12-16T00:00:00.000Z',
        queryText: 'q "type":"no-evidence"',
        outcome: 'refused',
        status: 200,
        steps,
      });
      return messages[0]!;
    };
    const late = await written([
      { step: 0, type: 'session-read-failed' },
      { step: 1, type: 'non-answer-check', detail: 'NO_ANSWER' },
    ]);
    expect(reason.test(late) && !guard.test(late)).toBe(true);
    const masked = await written([
      { step: 0, type: 'guardrail-intervened/output', detail: 'INTERVENED' },
      { step: 1, type: 'no-evidence' },
    ]);
    expect(guard.test(masked)).toBe(true);
    // The question text itself contains the reason string; only a step may satisfy the filter.
    expect(reason.test(await written([{ step: 0, type: 'grounding-block' }]))).toBe(false);
  });
});
