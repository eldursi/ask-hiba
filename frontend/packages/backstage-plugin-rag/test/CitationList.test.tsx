// The citation number: text on its disc must stay readable. The default Avatar (grey 600 on grey
// 400) measured 3.30:1 in the light theme and 3.49:1 in the dark one; WCAG AA needs 4.5:1.
import { createTheme } from '@material-ui/core';
import { getContrastRatio } from '@material-ui/core/styles';
import { describe, expect, it } from 'vitest';
import { citationNumberColors } from '../src/components/CitationList.js';

describe('citationNumberColors', () => {
  it.each(['light', 'dark'] as const)('keeps the number readable in the %s theme', (type) => {
    const { text, background } = citationNumberColors(createTheme({ palette: { type } }));
    expect(getContrastRatio(text, background)).toBeGreaterThanOrEqual(4.5);
  });
});
