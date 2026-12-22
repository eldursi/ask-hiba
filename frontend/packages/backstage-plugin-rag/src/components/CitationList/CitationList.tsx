// Draws the numbered sources under an answer from `CitationView`s.
// Must not decide the label or link; that is `answer-view-model.ts`.
import { Avatar, Chip, Link, makeStyles } from '@material-ui/core';
import { CITATIONS_LABEL, type CitationView } from '../../chat/answer-view-model.js';

const useStyles = makeStyles(
  (theme) => ({
    list: {
      display: 'flex',
      flexWrap: 'wrap',
      gap: theme.spacing(0.5),
      margin: 0,
      padding: 0,
      listStyle: 'none',
    },
    // A long title wraps instead of being cut: the reader needs the whole name of a source.
    chip: { height: 'auto', minHeight: 32, maxWidth: '100%' },
    label: { whiteSpace: 'normal', overflowWrap: 'anywhere', paddingTop: 4, paddingBottom: 4 },
    date: { marginLeft: theme.spacing(0.75), color: theme.palette.text.secondary },
  }),
  { name: 'RagCitationList' },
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
            avatar={<Avatar>{citation.index}</Avatar>}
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
