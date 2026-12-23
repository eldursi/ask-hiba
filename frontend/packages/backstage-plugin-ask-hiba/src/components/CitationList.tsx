// Draws the numbered sources under an answer from `CitationView`s.
// Must not decide the label or link; that is `answer-view-model.ts`.
import { Avatar, Chip, Link, lighten, makeStyles, type Theme } from '@material-ui/core';
import { CITATIONS_LABEL, type CitationView } from '../chat/answer-view-model.js';
import { blend } from './blend.js';

/**
 * The colours of the citation number, also used by the `[n]` marker in the answer text: the
 * primary colour (lightened in a dark theme) on a 12% tint of the primary colour over the paper
 * colour. The default Avatar (grey on grey) was 3.30:1 in the light theme; this pair is above
 * 4.5:1 in both default themes, which `test/CitationList.test.tsx` checks.
 */
export const citationNumberColors = (theme: Theme): { text: string; background: string } => ({
  text: theme.palette.type === 'light' ? theme.palette.primary.main : lighten(theme.palette.primary.main, 0.6),
  background: blend(theme.palette.primary.main, theme.palette.background.paper, 0.12),
});

const useStyles = makeStyles(
  (theme) => ({
    list: {
      display: 'flex',
      flexWrap: 'wrap',
      gap: theme.spacing(1),
      margin: 0,
      padding: 0,
      listStyle: 'none',
    },
    // A long title wraps instead of being cut: the reader needs the whole name of a source.
    // `.chip.chip .number` has 3 classes. Material UI's `.MuiChip-root .MuiChip-avatar` colour has
    // 2, so ours wins whatever order the sheets are injected in.
    chip: {
      height: 'auto',
      minHeight: 32,
      maxWidth: '100%',
      '&& $number': {
        color: citationNumberColors(theme).text,
        backgroundColor: citationNumberColors(theme).background,
      },
    },
    label: { whiteSpace: 'normal', overflowWrap: 'anywhere', paddingTop: 4, paddingBottom: 4 },
    number: {},
    // The date sits on its own line under the title, so a long title and a date never run together.
    date: { display: 'block', color: theme.palette.text.secondary },
  }),
  { name: 'AskHibaCitationList' },
);

/**
 * The sources of an answer. The number is announced, not `aria-hidden`: the answer text refers to
 * sources as [1], [2], so a screen-reader user needs it to map a claim to its source. The chip
 * is not clickable itself; only the title is a link, and only when the source has a web link.
 */
export const CitationList = ({ citations }: { citations: CitationView[] }): React.JSX.Element | null => {
  const classes = useStyles();
  if (citations.length === 0) return null;
  return (
    <ol className={classes.list} aria-label={CITATIONS_LABEL}>
      {citations.map((citation) => (
        <li key={citation.index}>
          <Chip
            variant="outlined"
            classes={{ root: classes.chip, label: classes.label }}
            avatar={<Avatar className={classes.number}>{citation.index}</Avatar>}
            label={
              <>
                {citation.href ? (
                  <Link href={citation.href} target="_blank" rel="noopener noreferrer" underline="hover">
                    {citation.label}
                  </Link>
                ) : (
                  citation.label
                )}
                {citation.updated && <span className={classes.date}>{citation.updated}</span>}
              </>
            }
          />
        </li>
      ))}
    </ol>
  );
};
