// The notice colours: the refusal, index-warning and error boxes use the formula of Material UI
// v4's own Alert. The visual review found `warning.dark` text on `warning.light` at 1.56:1; WCAG AA
// needs 4.5:1 for body text.
import { createTheme } from '@material-ui/core';
import { getContrastRatio } from '@material-ui/core/styles';
import { describe, expect, it } from 'vitest';
import { noticeColors, type NoticeSeverity } from '../src/components/Notice/Notice.js';

const SEVERITIES: NoticeSeverity[] = ['warning', 'error'];

describe('noticeColors', () => {
  it.each(['light', 'dark'] as const)('keeps text readable in the %s theme', (type) => {
    const theme = createTheme({ palette: { type } });
    for (const severity of SEVERITIES) {
      const { text, background } = noticeColors(theme, severity);
      expect(getContrastRatio(text, background), `${severity} in ${type}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('draws the border in the theme colour of the severity', () => {
    const theme = createTheme({ palette: { warning: { main: '#aa5500' }, error: { main: '#bb0000' } } });
    expect(noticeColors(theme, 'warning').border).toBe('#aa5500');
    expect(noticeColors(theme, 'error').border).toBe('#bb0000');
  });

  it('differs between a warning and an error', () => {
    const theme = createTheme();
    expect(noticeColors(theme, 'warning').background).not.toBe(noticeColors(theme, 'error').background);
  });
});
