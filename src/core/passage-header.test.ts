import { describe, it, expect } from 'vitest';
import { passageHeader } from './passage-header.js';

describe('passageHeader', () => {
  it('gives the title and the UTC edit day with an English month name', () => {
    expect(passageHeader({ text: 't', title: 'Runbook', modifiedAt: Date.UTC(2026, 2, 14, 10) / 1000 })).toBe(
      'Runbook (last updated: 14 March 2026)',
    );
  });
  it('leaves out the date part when modifiedAt is absent', () => {
    expect(passageHeader({ text: 't', title: 'Runbook' })).toBe('Runbook');
  });
  it.each([8.64e12 + 1, -8.64e12 - 1, Infinity, NaN])('leaves out an invalid edit date (%s)', (modifiedAt) => {
    expect(passageHeader({ text: 't', title: 'Runbook', modifiedAt })).toBe('Runbook');
  });
  it('gives only the date part when the title is absent', () => {
    expect(passageHeader({ text: 't', modifiedAt: Date.UTC(2026, 0, 5) / 1000 })).toBe(
      '(last updated: 5 January 2026)',
    );
  });
  it('gives an empty header with no title and no date', () => {
    expect(passageHeader({ text: 't' })).toBe('');
  });
  it('uses the UTC day at the day boundary', () => {
    expect(passageHeader({ text: 't', title: 'A', modifiedAt: Date.UTC(2026, 2, 14, 23, 59, 59) / 1000 })).toBe(
      'A (last updated: 14 March 2026)',
    );
    expect(passageHeader({ text: 't', title: 'A', modifiedAt: Date.UTC(2026, 2, 15, 0, 0, 0) / 1000 })).toBe(
      'A (last updated: 15 March 2026)',
    );
  });
});
