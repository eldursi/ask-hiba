// The 1 box for a refusal, an index warning and an error. It draws a severity and sets no live
// role of its own: the caller says whether the box is an alert, a status or neither.
import type { ReactNode } from 'react';
import { Typography, darken, lighten, makeStyles, type Theme } from '@material-ui/core';

/** How the box looks: a warning for a limit, a refusal or a stale index; an error for a fault. */
export type NoticeSeverity = 'warning' | 'error';

/** The colours of a notice: the formula of Material UI v4's own Alert ("standard" variant). */
interface NoticeColors {
  background: string;
  text: string;
  border: string;
}

/**
 * Colours for a severity in the current theme. The text is at least 4.5:1 on the background in
 * the default light and dark themes, which `test/Notice.test.tsx` checks.
 */
export const noticeColors = (theme: Theme, severity: NoticeSeverity): NoticeColors => {
  const color = theme.palette[severity].main;
  const light = theme.palette.type === 'light';
  return {
    background: light ? lighten(color, 0.9) : darken(color, 0.9),
    text: light ? darken(color, 0.6) : lighten(color, 0.6),
    border: color,
  };
};

const boxStyle = (theme: Theme, severity: NoticeSeverity) => {
  const colors = noticeColors(theme, severity);
  return {
    color: colors.text,
    backgroundColor: colors.background,
    borderLeft: `${theme.spacing(0.5)}px solid ${colors.border}`,
  };
};

const useStyles = makeStyles(
  (theme) => ({
    root: {
      display: 'flex',
      gap: theme.spacing(1),
      padding: theme.spacing(1, 1.5),
      borderRadius: theme.shape.borderRadius,
    },
    warning: boxStyle(theme, 'warning'),
    error: boxStyle(theme, 'error'),
    icon: { flex: 'none', display: 'flex', paddingTop: 1 },
    content: { minWidth: 0, overflowWrap: 'anywhere' },
    title: { fontWeight: 'bold' },
  }),
  { name: 'RagNotice' },
);

interface NoticeProps {
  severity: NoticeSeverity;
  role?: 'alert' | 'status';
  icon?: ReactNode;
  children: ReactNode;
}

/** A coloured box with an optional icon. `data-severity` names the colours for tests and host CSS. */
export const Notice = ({ severity, role, icon, children }: NoticeProps): React.JSX.Element => {
  const classes = useStyles();
  return (
    <div className={`${classes.root} ${classes[severity]}`} role={role} data-severity={severity}>
      {icon && <span className={classes.icon}>{icon}</span>}
      <div className={classes.content}>{children}</div>
    </div>
  );
};

/** The bold first line of a notice. */
export const NoticeTitle = ({ children }: { children: ReactNode }): React.JSX.Element => {
  const classes = useStyles();
  return (
    <Typography component="p" variant="body2" className={classes.title}>
      {children}
    </Typography>
  );
};
