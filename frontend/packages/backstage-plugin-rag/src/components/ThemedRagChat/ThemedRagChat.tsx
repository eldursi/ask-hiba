// The Material-UI v4 theme bridge: `<RagChat>`, themed by the host app. The widget renders it.
// It decides no wording: that is `src/chat/answer-view-model.ts`.
import { useMemo, type CSSProperties } from 'react';
import { darken, lighten, useTheme, type Theme } from '@material-ui/core';
import { RagChat, type RagChatProps } from '../../chat/RagChat.js';
import { useRagClient } from '../../hooks/useRagClient.js';

// The refusal and error boxes use the formula of MUI v4's own Alert ("standard" variant), which
// keeps their text above 8:1 in the default light and dark themes.
const alertBackground = (type: Theme['palette']['type'], color: string) =>
  type === 'light' ? lighten(color, 0.9) : darken(color, 0.9);
const alertText = (type: Theme['palette']['type'], color: string) =>
  type === 'light' ? darken(color, 0.6) : lighten(color, 0.6);

/**
 * The `--rag-chat-*` custom properties (see `src/chat/styles.css`) for a Material-UI theme.
 * Inline values on the `.rag-chat` root win over the stylesheet's light and dark defaults.
 */
export const ragChatThemeVars = (theme: Theme): Record<`--rag-chat-${string}`, string> => {
  const { palette } = theme;
  return {
    '--rag-chat-bg': palette.background.paper,
    '--rag-chat-fg': palette.text.primary,
    '--rag-chat-muted': palette.text.secondary,
    '--rag-chat-border': palette.divider,
    '--rag-chat-surface': palette.background.default,
    '--rag-chat-accent': palette.primary.main,
    '--rag-chat-accent-fg': palette.primary.contrastText,
    '--rag-chat-refusal-bg': alertBackground(palette.type, palette.warning.main),
    '--rag-chat-refusal-border': palette.warning.main,
    '--rag-chat-refusal-fg': alertText(palette.type, palette.warning.main),
    '--rag-chat-error-bg': alertBackground(palette.type, palette.error.main),
    '--rag-chat-error-border': palette.error.main,
    '--rag-chat-error-fg': alertText(palette.type, palette.error.main),
    '--rag-chat-focus-ring': palette.primary.main,
    '--rag-chat-radius': `${theme.shape.borderRadius}px`,
    '--rag-chat-font': theme.typography.fontFamily ?? 'inherit',
  };
};

/**
 * `<RagChat>` with a client from Backstage's APIs and colours from the host theme. The wrapper
 * carries `data-theme` (`light` or `dark`) from `theme.palette.type`, for host CSS and tests.
 */
export const ThemedRagChat = ({
  onNewConversationChange,
}: Pick<RagChatProps, 'onNewConversationChange'>): React.JSX.Element => {
  const theme = useTheme<Theme>();
  const client = useRagClient();
  const style = useMemo(() => ragChatThemeVars(theme) as CSSProperties, [theme]);

  return (
    <div data-theme={theme.palette.type} style={{ height: '100%' }}>
      <RagChat client={client} style={style} onNewConversationChange={onNewConversationChange} />
    </div>
  );
};
