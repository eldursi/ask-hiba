// The submit-key rule of the question box: Enter or Cmd/Ctrl+Enter submits, Shift+Enter adds a line,
// and an IME confirming a candidate never submits.
import { describe, it, expect } from 'vitest';
import { isSubmitKey } from '../../src/chat/submit-key.js';

const key = (over: Partial<Parameters<typeof isSubmitKey>[0]> = {}) => ({
  key: 'Enter',
  shiftKey: false,
  metaKey: false,
  ctrlKey: false,
  isComposing: false,
  ...over,
});

describe('isSubmitKey', () => {
  it('submits on a plain Enter', () => {
    expect(isSubmitKey(key())).toBe(true);
  });

  it('submits on Cmd+Enter and Ctrl+Enter, even with Shift held', () => {
    expect(isSubmitKey(key({ metaKey: true, shiftKey: true }))).toBe(true);
    expect(isSubmitKey(key({ ctrlKey: true }))).toBe(true);
  });

  it('adds a new line on Shift+Enter instead of submitting', () => {
    expect(isSubmitKey(key({ shiftKey: true }))).toBe(false);
  });

  it('never submits while an IME is composing, so a half-typed question is not billed', () => {
    expect(isSubmitKey(key({ isComposing: true }))).toBe(false);
  });

  it('ignores every key other than Enter', () => {
    expect(isSubmitKey(key({ key: 'a' }))).toBe(false);
  });
});
