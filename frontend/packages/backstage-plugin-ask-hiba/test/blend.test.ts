// `blend` gives the opaque colour that `alpha(colour, amount)` shows over a base.
import { describe, expect, it } from 'vitest';
import { blend } from '../src/components/blend.js';

describe('blend', () => {
  it('mixes a colour over a base by the amount', () => {
    expect(blend('#000000', '#ffffff', 0.25)).toBe('rgb(191, 191, 191)');
  });

  it('returns the base at 0 and the colour at 1', () => {
    expect(blend('#ff9800', '#424242', 0)).toBe('rgb(66, 66, 66)');
    expect(blend('#ff9800', '#424242', 1)).toBe('rgb(255, 152, 0)');
  });
});
