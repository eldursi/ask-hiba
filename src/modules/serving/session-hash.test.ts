import { describe, expect, it } from 'vitest';
import { sessionHash } from './session-hash.js';

describe('sessionHash', () => {
  it('hashes session IDs consistently for audit correlation', () => {
    expect(sessionHash('sess-1')).toBe('abe633f3a47a2758174eabe9160daf36c4b1a33e8642ebf96e8f91c3fcbd5f9c');
    expect(sessionHash('sess-2')).not.toBe(sessionHash('sess-1'));
  });
});
