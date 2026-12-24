// Draws one answer from `toAnswerView`.
// Must not decide wording; that is `answer-view-model.ts`.
import ReactMarkdown, { type Components } from 'react-markdown';
import { Link, Typography, alpha, makeStyles } from '@material-ui/core';
import { isWebLink, toAnswerView } from '../chat/answer-view-model.js';
import { MARKER_ATTRIBUTE, citationLinker } from '../chat/citation-linker.js';
import type { AskHibaAnswer } from '../chat/types.js';
import { CitationList, citationNumberColors } from './CitationList.js';
import { CopyButton } from './CopyButton.js';
import { FeedbackControl } from './FeedbackControl.js';
import { IndexAge, IndexWarnings } from './IndexStatus.js';
import { Notice, NoticeTitle } from './Notice.js';

const useStyles = makeStyles(
  (theme) => {
    const codeBackground = alpha(theme.palette.text.primary, 0.08);
    const numberColors = citationNumberColors(theme);
    return {
      root: { display: 'flex', flexDirection: 'column', gap: theme.spacing(1.5) },
      markdown: {
        overflowWrap: 'anywhere',
        '& > :first-child': { marginTop: 0 },
        '& > :last-child': { marginBottom: 0 },
        lineHeight: 1.5,
        '& p': { margin: theme.spacing(0, 0, 1.5) },
        '& ul, & ol': { margin: theme.spacing(0, 0, 1.5), paddingLeft: theme.spacing(3) },
        '& li': { margin: theme.spacing(0.25, 0) },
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
          minWidth: '1.4em',
          height: '1.4em',
          margin: '0 1px',
          padding: theme.spacing(0, 0.5),
          fontSize: '0.75em',
          fontWeight: 'bold',
          verticalAlign: 'baseline',
          position: 'relative',
          top: '-0.05em',
          textDecoration: 'none',
          color: numberColors.text,
          backgroundColor: numberColors.background,
          borderRadius: 999,
          '&:hover': { backgroundColor: alpha(theme.palette.primary.main, 0.24) },
        },
      },
      heading: { margin: theme.spacing(1.5, 0, 0.75), fontWeight: 'bold' },
      // The negative left margin lines the icon glyphs up with the text edge; the right edge stays.
      foot: {
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        gap: theme.spacing(0.5),
        margin: theme.spacing(0.5, 0, 0, -0.75),
      },
      notices: { display: 'flex', flexDirection: 'column', gap: theme.spacing(1) },
      hint: { marginTop: theme.spacing(0.5) },
    };
  },
  { name: 'AskHibaAnswerView' },
);

// A heading from the model is drawn at body size, so a `# Title` does not become a page heading in the chat.
const Heading = ({ children }: { children?: React.ReactNode }): React.JSX.Element => {
  const classes = useStyles();
  return (
    <Typography component="h3" variant="subtitle2" className={classes.heading}>
      {children}
    </Typography>
  );
};

// Every web link in an answer opens in a new tab; any other link is drawn as plain text. A `[n]`
// marker link (tagged by `citationLinker`, not by its title) is drawn as a small numbered pill,
// and its title is its screen-reader name. The tag is read from the parsed node, where text
// written in an answer cannot set it.
const MARKDOWN_COMPONENTS: Components = {
  h1: Heading,
  h2: Heading,
  h3: Heading,
  h4: Heading,
  h5: Heading,
  h6: Heading,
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
export const AnswerView = ({ answer }: { answer: AskHibaAnswer }): React.JSX.Element => {
  const classes = useStyles();
  const view = toAnswerView(answer);

  if (view.kind === 'refusal') {
    return (
      <div className={classes.root}>
        {/* No live role: the chat's status line already says "No answer found". */}
        <div className={classes.notices}>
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
        </div>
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
