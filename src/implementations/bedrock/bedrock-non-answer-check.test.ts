// BedrockNonAnswerCheck implementation tests: verdict parsing + the request continuing unchecked, with a mocked Converse client
// (no AWS). Proves the narrow check maps the model's sentinel word to answerable, defaults toward
// ANSWERED on ambiguity (never over-refuses), and returns a typed error on backend failure.
import { describe, it, expect } from 'vitest';
import { BedrockNonAnswerCheck } from './bedrock-non-answer-check.js';
import type { AwsSendClient } from '../aws-send-client.js';

function clientReturning(text: string): AwsSendClient {
  return { send: async () => ({ output: { message: { content: [{ text }] } } }) };
}
const config = { modelArn: 'arn:aws:bedrock:eu-west-1:111122223333:inference-profile/eu.test' };

describe('BedrockNonAnswerCheck', () => {
  it('maps NO_ANSWER to answerable=false', async () => {
    const res = await new BedrockNonAnswerCheck(clientReturning('NO_ANSWER'), config).assess('q', 'I could not find it.');
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.value.answerable).toBe(false);
  });

  it('maps ANSWERED to answerable=true', async () => {
    const res = await new BedrockNonAnswerCheck(clientReturning('ANSWERED'), config).assess('q', 'Retention is 90 days.');
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.value.answerable).toBe(true);
  });

  it('defaults to answerable=true on an ambiguous verdict (never over-refuses)', async () => {
    const res = await new BedrockNonAnswerCheck(clientReturning('maybe?'), config).assess('q', 'a');
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.value.answerable).toBe(true);
  });

  it('is case-insensitive to the sentinel', async () => {
    const res = await new BedrockNonAnswerCheck(clientReturning('no_answer'), config).assess('q', 'a');
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.value.answerable).toBe(false);
  });

  it('returns a typed backend-unavailable error when the model call throws (the request continues unchecked upstream)', async () => {
    const client: AwsSendClient = {
      send: async () => {
        throw new Error('throttled');
      },
    };
    const res = await new BedrockNonAnswerCheck(client, config).assess('q', 'a');
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.kind).toBe('non-answer-check/backend-unavailable');
  });
});
