// The one failure classification every retrieval and generation path shares. `toRetrievalError` and
// `toGenerationError` are pure classifications; the split names the failure for the audit record and the Owner.
import { describe, it, expect } from 'vitest';
import { toGenerationError, toRetrievalError } from './sdk-error-map.js';
import type { RetrievalError } from '../core/errors/errors.js';
import { namedError } from './test-support/clients.js';

const awsError = (name: string, message = 'boom'): Error => namedError(name, message);

describe('the individual mappings', () => {
  it.each([
    ['ValidationException', 'retrieval/invalid-input'],
    ['AccessDeniedException', 'retrieval/permanent'],
    ['ResourceNotFoundException', 'retrieval/permanent'],
    ['NotFoundException', 'retrieval/permanent'],
    ['ServiceQuotaExceededException', 'retrieval/permanent'],
    ['TimeoutError', 'retrieval/backend-unavailable'],
    ['RequestTimeout', 'retrieval/backend-unavailable'],
    ['ThrottlingException', 'retrieval/backend-unavailable'],
    ['InternalServerException', 'retrieval/backend-unavailable'],
    ['DependencyFailedException', 'retrieval/backend-unavailable'],
    ['BadGatewayException', 'retrieval/backend-unavailable'],
  ] as [string, RetrievalError['kind']][])('%s -> %s', (name, kind) => {
    expect(toRetrievalError(awsError(name)).kind).toBe(kind);
  });

  it('treats an SDK timeout as transient: only the answer deadline has its own kind', () => {
    for (const n of ['TimeoutError', 'RequestTimeoutException', 'ConnectionTimeoutError']) {
      expect(toRetrievalError(awsError(n)).kind).toBe('retrieval/backend-unavailable');
    }
  });

  it('gives a model-call failure a generation kind with the same classes', () => {
    expect(toGenerationError(awsError('ThrottlingException')).kind).toBe('generation/backend-unavailable');
    expect(toGenerationError(awsError('ValidationException')).kind).toBe('generation/invalid-input');
    expect(toGenerationError(awsError('AccessDeniedException')).kind).toBe('generation/permanent');
  });

  it('classifies by name and does not read the message', () => {
    // A message that mentions a different failure must not move the classification: message text
    // is Owner-facing detail. The one exception is the provider-refusal test below.
    expect(toRetrievalError(awsError('ThrottlingException', 'AccessDenied for role X')).kind).toBe(
      'retrieval/backend-unavailable',
    );
  });
});

describe('a provider access or Legacy-model refusal', () => {
  // RetrieveAndGenerate reported a 404 "Access denied. This Model is marked by provider as Legacy"
  // under a ValidationException name, and the map called it our request bug. It is config: the
  // model ARN must change, so it is permanent.
  const legacy =
    'Access denied. This Model is marked by provider as Legacy and you have not been actively using the model in the last 30 days.';

  it('maps a ValidationException carrying the Legacy refusal to permanent', () => {
    expect(toRetrievalError(awsError('ValidationException', legacy)).kind).toBe('retrieval/permanent');
  });

  it('matches the refusal by message pattern, whatever its exact wording around it', () => {
    expect(
      toRetrievalError(awsError('ValidationException', 'x: This model is MARKED BY PROVIDER AS LEGACY.')).kind,
    ).toBe('retrieval/permanent');
  });

  it('matches an access-denied error by name shape', () => {
    for (const n of ['AccessDeniedException', 'AccessDenied', 'ModelAccessDeniedException']) {
      expect(toRetrievalError(awsError(n, legacy)).kind).toBe('retrieval/permanent');
    }
  });

  it('keeps a plain ValidationException as our request bug', () => {
    expect(toRetrievalError(awsError('ValidationException', 'input too long')).kind).toBe(
      'retrieval/invalid-input',
    );
  });
});

describe('what happens to an error the map has never seen', () => {
  // A DELIBERATE default, pinned so changing it is a decision rather than an accident: an
  // unrecognised failure is treated as transient. That is survivable: no path degrades, and an
  // unknown failure is a 502 with the detail in the audit record.
  it.each([
    ['an unrecognised service error', awsError('SomeNewException')],
    ['a plain Error with no AWS name', new Error('socket hang up')],
    ['a thrown string', 'not an error object' as unknown],
    ['null', null as unknown],
    ['undefined', undefined as unknown],
  ])('%s is treated as transient', (_label, thrown) => {
    expect(toRetrievalError(thrown).kind).toBe('retrieval/backend-unavailable');
  });

  it('never throws, whatever it is handed (AGENTS.md rule 4)', () => {
    // The implementations call this inside a catch. If it threw, the typed Result contract would be
    // broken at the one point that exists to uphold it.
    for (const thrown of [null, undefined, 0, '', {}, [], Symbol('s'), new Error('x')]) {
      expect(() => toRetrievalError(thrown)).not.toThrow();
    }
  });
});

describe('the message survives for the audit record', () => {
  it('carries the original text through, for every kind', () => {
    // The serving boundary gives the caller safe copy only, so the audit record must keep the
    // detail. If the map dropped the message, the traceId would lead to a record with nothing in it.
    for (const name of ['ValidationException', 'AccessDeniedException', 'ThrottlingException']) {
      expect(toRetrievalError(awsError(name, 'region eu-west-1, kb-abc123')).message).toContain(
        'kb-abc123',
      );
    }
  });
});
