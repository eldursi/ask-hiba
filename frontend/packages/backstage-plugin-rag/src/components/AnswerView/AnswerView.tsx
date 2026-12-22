// Draws one answer from `toAnswerView`.
// Must not decide wording; that is `answer-view-model.ts`.
import ReactMarkdown, { type Components } from 'react-markdown';
import { Link, Typography, alpha, makeStyles } from '@material-ui/core';
import { MARKER_ATTRIBUTE, citationLinker, isWebLink, toAnswerView } from '../../chat/answer-view-model.js';
import type { RagAnswer } from '../../chat/types.js';
import { CitationList } from '../CitationList/CitationList.js';
import { CopyButton } from '../CopyButton/CopyButton.js';
import { FeedbackControl } from '../FeedbackControl/FeedbackControl.js';
import { IndexAge, IndexWarnings } from '../IndexStatus/IndexStatus.js';
import { Notice, NoticeTitle } from '../Notice/Notice.js';

const useStyles = makeStyles(
  (theme) => {
    const codeBackground = alpha(theme.palette.text.primary, 0.08);
    return {
      root: { display: 'flex', flexDirection: 'column', gap: theme.spacing(1.5) },
      markdown: {
        overflowWrap: 'anywhere',
        '& > :first-child': { marginTop: 0 },
        '& > :last-child': { marginBottom: 0 },
        '& p': { margin: theme.spacing(0, 0, 1.25) },
        '& ul, & ol': { margin: theme.spacing(0, 0, 1.25), paddingLeft: theme.spacing(3) },
        '& li': { margin: theme.spacing(0.5, 0) },
        '& code': {
          fontFamily: 'ui-monospace, Menlo, Consolas, monospace',
          fontSize: '0.88em',
          padding: theme.spacing(0, 0.5),
          backgroundColor: codeBackground,
          borderRadius: theme.shape.borderRadius,
        },
        '& pre': {
          overflowX: 'auto',
          padding: theme.spacing(1, 1.5),
          backgroundColor: codeBackground,
          borderRadius: theme.shape.borderRadius,
        },
        '& pre code': { padding: 0, backgroundColor: 'transparent' },
        // A [n] marker in the text: a small numbered pill that opens source n.
        [`& a[${MARKER_ATTRIBUTE}]`]: {
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          minWidth: '1.6em',
          height: '1.6em',
          margin: '0 1px',
          padding: theme.spacing(0, 0.5),
          fontSize: '0.75em',
          fontWeight: 'bold',
          verticalAlign: '0.1em',
          textDecoration: 'none',
          color: theme.palette.primary.main,
          backgroundColor: alpha(theme.palette.primary.main, 0.12),
          borderRadius: 999,
          '&:hover': { backgroundColor: alpha(theme.palette.primary.main, 0.24) },
        },
      },
      foot: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: theme.spacing(0.5) },
      hint: { marginTop: theme.spacing(0.5) },
    };
  },
  { name: 'RagAnswerView' },
);

// Every web link in an answer opens in a new tab; any other link is drawn as plain text. A `[n]`
// marker link (tagged by `citationLinker`, not by its title) is drawn as a small numbered pill,
// and its title is its screen-reader name. The tag is read from the parsed node, where text
// written in an answer cannot set it.
const MARKDOWN_COMPONENTS: Components = {
  a: ({ node, href, title, children }) => {
    if (!isWebLink(href)) return <span>{children}</span>;
    const marker = node?.properties?.[MARKER_ATTRIBUTE] === 'true';
    return (
      <Link
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        title={title}
        aria-label={marker ? title : undefined}
        {...(marker ? { [MARKER_ATTRIBUTE]: 'true' } : {})}
      >
        {children}
      </Link>
    );
  },
};

/**
 * Draws a single `/query` answer from the `answer-view-model.ts` view-model. A refused answer gets a
 * visually and structurally distinct block - never the normal answer with citations.
 * What to show is decided in `toAnswerView`, not here.
 */
export const AnswerView = ({ answer }: { answer: RagAnswer }): React.JSX.Element => {
  const classes = useStyles();
  const view = toAnswerView(answer);

  if (view.kind === 'refusal') {
    return (
      <div className={classes.root}>
        {/* No live role: the chat's status line already says "No answer found". */}
        <Notice severity="warning">
          <NoticeTitle>{view.title}</NoticeTitle>
          <Typography variant="body2">{view.body}</Typography>
          {view.hint && (
            <Typography variant="body2" className={classes.hint}>
              {view.hint}
            </Typography>
          )}
        </Notice>
        <IndexWarnings index={view.index} />
        <div className={classes.foot}>
          <FeedbackControl key={view.traceId} traceId={view.traceId} />
          <IndexAge index={view.index} />
        </div>
      </div>
    );
  }

  return (
    <div className={classes.root}>
      {/* No images: an image loads with no click, so a planted passage could send data to another host. */}
      <Typography component="div" variant="body2" className={classes.markdown}>
        <ReactMarkdown
          components={MARKDOWN_COMPONENTS}
          remarkPlugins={[citationLinker(view.citations)]}
          disallowedElements={['img']}
        >
          {view.body}
        </ReactMarkdown>
      </Typography>
      <CitationList citations={view.citations} />
      <IndexWarnings index={view.index} />
      <div className={classes.foot}>
        <CopyButton text={view.body} />
        <FeedbackControl key={view.traceId} traceId={view.traceId} />
        <IndexAge index={view.index} />
      </div>
    </div>
  );
};
