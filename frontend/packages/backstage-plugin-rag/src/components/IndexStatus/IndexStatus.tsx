// Draws the index age and the index warnings from an `IndexView`.
// Must not decide wording; that is `answer-view-model.ts`.
import { Typography, makeStyles } from '@material-ui/core';
import { ReportProblemOutlined as WarningIcon } from '@material-ui/icons';
import type { IndexView } from '../../chat/answer-view-model.js';
import { Notice } from '../Notice/Notice.js';

const useStyles = makeStyles(
  (theme) => {
    const dot = (color: string) => ({
      flex: 'none',
      width: 7,
      height: 7,
      borderRadius: '50%',
      backgroundColor: color,
    });
    return {
      // `marginLeft: auto` pushes the age to the right of the answer's action row; in a block it has no effect.
      age: { display: 'inline-flex', alignItems: 'center', gap: theme.spacing(0.75), marginLeft: 'auto' },
      dot: dot(theme.palette.success.main),
      dotWarn: dot(theme.palette.warning.main),
    };
  },
  { name: 'RagIndexStatus' },
);

/** The index warnings, each in a warning notice that a screen reader reads as a status. */
export const IndexWarnings = ({ index }: { index?: IndexView }): React.JSX.Element | null => {
  if (!index?.warnings.length) return null;
  return (
    <>
      {index.warnings.map((warning) => (
        <Notice key={warning} severity="warning" role="status" icon={<WarningIcon fontSize="small" />}>
          <Typography variant="body2">{warning}</Typography>
        </Notice>
      ))}
    </>
  );
};

/** The index age: a green dot, amber when `index.warn`. */
export const IndexAge = ({ index }: { index?: IndexView }): React.JSX.Element | null => {
  const classes = useStyles();
  if (!index) return null;
  return (
    <Typography variant="caption" color="textSecondary" className={classes.age}>
      <span className={index.warn ? classes.dotWarn : classes.dot} aria-hidden="true" />
      {index.age}
    </Typography>
  );
};
