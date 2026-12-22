// The MUI v4 theme bridge: the host theme becomes the `--rag-chat-*` custom properties on
// the `.rag-chat` root, so the chat looks like the Backstage app around it.
import { createTheme } from '@material-ui/core';
import { getContrastRatio } from '@material-ui/core/styles';
import { describe, expect, it, vi } from 'vitest';
import { json, renderInTheme, setUpBackstage } from './backstage-fakes.js';
import { ThemedRagChat, ragChatThemeVars } from '../src/components/ThemedRagChat/ThemedRagChat.js';

vi.mock('@backstage/core-plugin-api', async (importOriginal) => {
  const { fakeUseApi } = await import('./backstage-fakes.js');
  return { ...(await importOriginal<object>()), useApi: fakeUseApi };
});

const theme = createTheme({
  palette: {
    type: 'dark',
    primary: { main: '#9cc9ff', contrastText: '#000000' },
    background: { paper: '#424242', default: '#333333' },
  },
  shape: { borderRadius: 6 },
  typography: { fontFamily: 'Inter, sans-serif' },
});

describe('ragChatThemeVars', () => {
  it('maps the MUI palette, shape and font onto the chat CSS variables', () => {
    const vars = ragChatThemeVars(theme);

    expect(vars).toMatchObject({
      '--rag-chat-bg': '#424242',
      '--rag-chat-surface': '#333333',
      '--rag-chat-fg': theme.palette.text.primary,
      '--rag-chat-muted': theme.palette.text.secondary,
      '--rag-chat-border': theme.palette.divider,
      '--rag-chat-accent': '#9cc9ff',
      '--rag-chat-accent-fg': '#000000',
      '--rag-chat-focus-ring': '#9cc9ff',
      '--rag-chat-refusal-border': theme.palette.warning.main,
      '--rag-chat-error-border': theme.palette.error.main,
      '--rag-chat-radius': '6px',
      '--rag-chat-font': 'Inter, sans-serif',
    });
  });

  // The visual review found `warning.dark` text on `warning.light` at 1.56:1. The refusal and
  // error boxes now use MUI's own Alert formula; WCAG AA needs 4.5:1 for body text.
  it.each(['light', 'dark'] as const)('keeps refusal and error text readable in the %s theme', (type) => {
    const vars = ragChatThemeVars(createTheme({ palette: { type } }));

    expect(getContrastRatio(vars['--rag-chat-refusal-fg']!, vars['--rag-chat-refusal-bg']!)).toBeGreaterThanOrEqual(
      4.5,
    );
    expect(getContrastRatio(vars['--rag-chat-error-fg']!, vars['--rag-chat-error-bg']!)).toBeGreaterThanOrEqual(4.5);
  });
});

describe('<ThemedRagChat>', () => {
  it('sets the variables on the .rag-chat root and the theme type on its host element', () => {
    setUpBackstage({ respond: () => json(404, {}) });
    const { container } = renderInTheme(<ThemedRagChat />, theme);

    const root = container.querySelector<HTMLElement>('.rag-chat');
    expect(root?.style.getPropertyValue('--rag-chat-accent')).toBe('#9cc9ff');
    expect(root?.closest('[data-theme]')?.getAttribute('data-theme')).toBe('dark');
  });
});
