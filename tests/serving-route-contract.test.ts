// src/implementations/serving/entry.ts dispatches on `event.resource === '/feedback'`; the path is created in
// query-api-construct.ts. If they drift, every feedback POST falls through to the query handler with
// no error. The literal is read from entry.ts, not copied. Also pins the /query CORS OPTIONS headers.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { SESSION_HEADER } from '../contracts/http-headers.js';
import { PRODUCTION_CONTEXT, synthRetrieval } from './support/synth.js';

/** The resource path `entry.ts` treats as feedback, read from the entrypoint's own source. */
function feedbackPathFromEntrypoint(): string {
  const entry = readFileSync(new URL('../src/implementations/serving/entry.ts', import.meta.url), 'utf8');
  const m = entry.match(/event\.resource\s*===\s*'([^']+)'/);
  expect(m, 'entry.ts does not dispatch on event.resource: the route moved').not.toBeNull();
  return m![1]!;
}

/** Path parts of every API Gateway resource in the synthesized retrieval stack. */
function synthesizedResourcePaths(): string[] {
  return Object.values(synthRetrieval(PRODUCTION_CONTEXT).findResources('AWS::ApiGateway::Resource')).map(
    (r) => `/${(r as { Properties: { PathPart: string } }).Properties.PathPart}`,
  );
}

const ENTRY_FEEDBACK_PATH = feedbackPathFromEntrypoint();
const PATHS = synthesizedResourcePaths();

describe('the Lambda dispatches on a path the API actually serves', () => {
  it('the path entry.ts routes to the feedback handler exists on the API', () => {
    // No separate emptiness check: `toContain` on an empty path list fails here anyway, and the
    // query path is asserted alongside it.
    expect(
      PATHS,
      `entry.ts dispatches feedback on "${ENTRY_FEEDBACK_PATH}", which the API does not serve. ` +
        'Every feedback POST would fall through to the query handler, silently.',
    ).toContain(ENTRY_FEEDBACK_PATH);
    expect(PATHS).toContain('/query');
  });

  it('feedback and query are different paths, so the fall-through branch means something', () => {
    // If these ever collapsed to one path the ternary would be decorative, and one of the two
    // handlers would become unreachable.
    expect(ENTRY_FEEDBACK_PATH).not.toBe('/query');
  });
});

// A trusted browser page sends the conversation header. Without it in the /query pre-deploy checks,
// the browser blocks every follow-up before it leaves.
describe('the /query CORS OPTIONS route allows the headers the client sends', () => {
  it('allows the conversation header x-rag-session-id', () => {
    const template = synthRetrieval(PRODUCTION_CONTEXT);
    const options = Object.values(template.findResources('AWS::ApiGateway::Method', { Properties: { HttpMethod: 'OPTIONS' } }));
    const allowed = JSON.stringify(options.map((m) => (m as { Properties: { Integration: unknown } }).Properties.Integration));
    expect(options.length, 'no OPTIONS method: the OPTIONS route is missing').toBeGreaterThan(0);
    expect(allowed).toContain(SESSION_HEADER);
  });
});
