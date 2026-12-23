// The citation number: text on its disc must stay readable. The default Avatar (grey 600 on grey
// 400) measured 3.30:1 in the light theme and 3.49:1 in the dark one; WCAG AA needs 4.5:1.
import { createTheme, ThemeProvider } from '@material-ui/core';
import { getContrastRatio } from '@material-ui/core/styles';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { CitationList, citationNumberColors } from '../src/components/CitationList.js';

describe('citationNumberColors', () => {
  it.each(['light', 'dark'] as const)('keeps the number readable in the %s theme', (type) => {
    const { text, background } = citationNumberColors(createTheme({ palette: { type } }));
    expect(getContrastRatio(text, background)).toBeGreaterThanOrEqual(4.5);
  });
});

// Material UI's `.MuiAvatar-colorDefault` (1 class) and `.MuiChip-root .MuiChip-avatar` (2
// classes) rules set a grey `color`, and their sheets are injected after ours. jsdom's getComputedStyle applies rules in sheet
// order and ignores specificity, so it cannot show the browser's result. Instead this reads the
// CSS rules that style the number and checks that ours carries the theme pair and has more
// classes in its selector than any Material UI rule that sets a colour on the same element.
describe('CitationList number colours', () => {
  const classCount = (selector: string): number => selector.split('.').length - 1;
  const rulesFor = (element: Element): CSSStyleRule[] =>
    [...document.styleSheets]
      .flatMap((sheet) => [...sheet.cssRules])
      .filter((rule): rule is CSSStyleRule => rule instanceof CSSStyleRule && element.matches(rule.selectorText));

  it.each(['light', 'dark'] as const)('outranks the Material UI avatar colours in the %s theme', (type) => {
    const theme = createTheme({ palette: { type } });
    render(
      <ThemeProvider theme={theme}>
        <CitationList citations={[{ index: 1, label: 'Guide', href: null }]} />
      </ThemeProvider>,
    );
    const rules = rulesFor(screen.getByText('1')).filter((rule) => rule.style.color !== '');
    const ours = rules.find((rule) => rule.selectorText.includes('AskHibaCitationList'));
    const muiSpecificity = Math.max(
      ...rules.filter((rule) => rule.selectorText.includes('Mui')).map((rule) => classCount(rule.selectorText)),
    );
    const { text, background } = citationNumberColors(theme);
    expect(ours?.style.color).toBe(text);
    expect(ours?.style.getPropertyValue('background-color')).toBe(background);
    expect(classCount(ours?.selectorText ?? '')).toBeGreaterThan(muiSpecificity);
  });
});
