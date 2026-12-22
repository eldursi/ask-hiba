// Draws one answer from `toAnswerView`.
// Must not decide wording; that is `answer-view-model.ts`.
import { useEffect, useRef, useState } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import {
  CITATIONS_LABEL,
  COPY_BUTTON,
  MARKER_ATTRIBUTE,
  citationLinker,
  isWebLink,
  toAnswerView,
  type IndexView,
} from './answer-view-model.js';
import type { RagClient } from './client.js';
import type { RagAnswer } from './types.js';
import { CitationCard } from './CitationCard.js';
import { FeedbackControl } from './FeedbackControl.js';
import { Icon } from './icons.js';

/** Props of `<AnswerView>`. */
interface AnswerViewProps {
  answer: RagAnswer;
  client: RagClient;
}

/** The index warnings: visible, never only a muted line. */
const IndexWarnings = ({ index }: { index?: IndexView }): React.JSX.Element | null => {
  if (!index?.warnings.length) return null;
  return (
    <>
      {index.warnings.map((warning) => (
        <p key={warning} className="rag-chat__index-warning" role="status">
          <Icon name="warn" />
          {warning}
        </p>
      ))}
    </>
  );
};

/**
 * The index age: a green dot, amber when `index.warn`. A `span` at the end of the action row, a
 * `p` on its own line under an error.
 */
const IndexAge = ({ index, as: Tag = 'span' }: { index?: IndexView; as?: 'span' | 'p' }): React.JSX.Element | null => {
  if (!index) return null;
  return <Tag className={`rag-chat__index-age${index.warn ? ' rag-chat__index-age--warn' : ''}`}>{index.age}</Tag>;
};

/** The index age with its warnings, under an error. */
export const IndexNotice = ({ index }: { index?: IndexView }): React.JSX.Element | null => {
  if (!index) return null;
  return (
    <div className="rag-chat__index">
      <IndexWarnings index={index} />
      <IndexAge index={index} as="p" />
    </div>
  );
};

// Every web link in an answer opens in a new tab; any other link is drawn as plain text. A `[n]`
// marker link (tagged by `citationLinker`, not by its title) is drawn as a small numbered pill,
// and its title is its screen-reader name.
const MARKDOWN_COMPONENTS: Components = {
  a: (props) => {
    const { href, title, children } = props;
    if (!isWebLink(href)) return <span>{children}</span>;
    const marker = (props as Record<string, unknown>)[MARKER_ATTRIBUTE] === 'true';
    return (
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        className={marker ? 'rag-chat__marker' : undefined}
        aria-label={marker ? title : undefined}
        title={title}
      >
        {children}
      </a>
    );
  },
};

/** How long the button says "Copied" or "Copy failed" before it goes back to "Copy answer". */
const COPY_RESULT_MS = 2000;
const COPY_ICONS = { idle: 'copy', copied: 'check', failed: 'warn' } as const;

/**
 * Copies the answer text; says "Copied", or "Copy failed" if the browser refuses, for 2 s.
 * Absent without the clipboard API (plain http).
 */
const CopyButton = ({ text }: { text: string }): React.JSX.Element | null => {
  const [copyState, setCopyState] = useState<keyof typeof COPY_BUTTON>('idle');
  const resetTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      clearTimeout(resetTimer.current);
    };
  }, []);

  if (typeof navigator.clipboard?.writeText !== 'function') return null;

  const showResult = (state: 'copied' | 'failed'): void => {
    // The copy can finish after the answer is gone: set no state and start no timer then.
    if (!mounted.current) return;
    setCopyState(state);
    clearTimeout(resetTimer.current);
    resetTimer.current = setTimeout(() => setCopyState('idle'), COPY_RESULT_MS);
  };
  const copy = (): void => {
    void navigator.clipboard.writeText(text).then(
      () => showResult('copied'),
      () => showResult('failed'),
    );
  };
  const name = COPY_BUTTON[copyState];
  return (
    <>
      <button type="button" className="rag-chat__icon-button" onClick={copy} aria-label={name} title={name}>
        <Icon name={COPY_ICONS[copyState]} />
      </button>
      {/* A changed button name is not read out: this status line says the result. */}
      <span className="rag-chat__sr-only rag-chat__copy-status" role="status">
        {copyState === 'idle' ? '' : name}
      </span>
    </>
  );
};

/**
 * Draws a single `/query` answer from the `answer-view-model.ts` view-model. A refused answer gets a
 * visually and structurally distinct block - never the normal answer with citations.
 * What to show is decided in `toAnswerView`, not here.
 */
export const AnswerView = ({ answer, client }: AnswerViewProps): React.JSX.Element => {
  const view = toAnswerView(answer);

  if (view.kind === 'refusal') {
    return (
      <div className="rag-chat__bot">
        {/* No `role="status"`: the chat's status line already says "No answer found". */}
        <div className="rag-chat__refusal">
          <p className="rag-chat__refusal-title">{view.title}</p>
          <p className="rag-chat__refusal-body">{view.body}</p>
          {view.hint && <p className="rag-chat__refusal-hint">{view.hint}</p>}
        </div>
        <IndexWarnings index={view.index} />
        <div className="rag-chat__answer-foot">
          <FeedbackControl key={view.traceId} client={client} traceId={view.traceId} />
          <IndexAge index={view.index} />
        </div>
      </div>
    );
  }

  return (
    <div className="rag-chat__bot rag-chat__answer">
      <div className="rag-chat__answer-body">
        {/* No images: an image loads with no click, so a planted passage could send data to another host. */}
        <ReactMarkdown
          components={MARKDOWN_COMPONENTS}
          remarkPlugins={[citationLinker(view.citations)]}
          disallowedElements={['img']}
        >
          {view.body}
        </ReactMarkdown>
      </div>

      {view.citations.length > 0 && (
        <ol className="rag-chat__citations" aria-label={CITATIONS_LABEL}>
          {view.citations.map((citation) => (
            <CitationCard key={`${view.traceId}-${citation.index}`} citation={citation} />
          ))}
        </ol>
      )}

      <IndexWarnings index={view.index} />

      <div className="rag-chat__answer-foot">
        <CopyButton text={view.body} />
        <FeedbackControl key={view.traceId} client={client} traceId={view.traceId} />
        <IndexAge index={view.index} />
      </div>
    </div>
  );
};
