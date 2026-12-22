// `<RagChat>`: the conversation thread with the question box pinned under it (a chat layout). It
// only draws what `answer-view-model.ts` decides; request and thread state live in `useRagConversation`.
// The widget renders it through `ThemedRagChat`, which themes it through `style`.
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
  type KeyboardEvent,
  type Ref,
} from 'react';
import {
  COMPOSER,
  COMPOSER_HINT,
  EMPTY_STATE,
  THINKING,
  toErrorView,
  turnAnnouncement,
  type ErrorView,
} from './answer-view-model.js';
import type { RagClient } from './client.js';
import type { RagTurn } from './conversation.js';
import { useRagConversation } from './hooks.js';
import { isSubmitKey } from './submit-key.js';
import { AnswerView, IndexNotice } from './AnswerView.js';
import { Icon } from './icons.js';
import './styles.css';

/** Props of `<RagChat>`. */
export interface RagChatProps {
  client: RagClient;
  className?: string;
  /**
   * Inline style for the `.rag-chat` root. A host themes the component by setting the
   * `--rag-chat-*` custom properties from `styles.css` here; inline values win over the defaults.
   */
  style?: CSSProperties;
  /**
   * Lets the host draw "New conversation" (the widget puts it in its header, with Material UI,
   * which the chat core must not import). Called with `reset` once the thread has a turn, and
   * with null when it has none. `reset` clears the thread and the session and stops a request.
   */
  onNewConversationChange?: (reset: (() => void) | null) => void;
}

/** Draws an `ErrorView`; the title, tone and sentence are decided in `answer-view-model.ts`. */
const ErrorBox = ({ error }: { error: ErrorView }): React.JSX.Element => {
  return (
    <div className="rag-chat__error" role="alert">
      <p className="rag-chat__error-title">{error.title}</p>
      <p>{error.message}</p>
      <IndexNotice index={error.index} />
    </div>
  );
};

/** One turn of the thread: the question as asked, then its answer, refusal or error. */
const Turn = ({
  turn,
  client,
  turnRef,
}: {
  turn: RagTurn;
  client: RagClient;
  turnRef?: Ref<HTMLDivElement>;
}): React.JSX.Element => {
  const { question, result } = turn;
  return (
    <div className="rag-chat__turn" ref={turnRef}>
      <QuestionBubble text={question} />
      {result.ok ? (
        <AnswerView answer={result.answer} client={client} />
      ) : (
        <ErrorBox error={toErrorView(result.error)} />
      )}
    </div>
  );
};

/** The reader's question, as a bubble on the right. */
const QuestionBubble = ({ text }: { text: string }): React.JSX.Element => {
  return (
    <div className="rag-chat__question-row">
      <p className="rag-chat__question">{text}</p>
    </div>
  );
};

/** Before the first question: what the chat answers from. No example questions (owner decision). */
const EmptyState = (): React.JSX.Element => {
  return (
    <div className="rag-chat__empty">
      <span className="rag-chat__empty-icon">
        <Icon name="chat" />
      </span>
      <p className="rag-chat__empty-title">{EMPTY_STATE.title}</p>
      <p className="rag-chat__empty-body">{EMPTY_STATE.body}</p>
    </div>
  );
};

/** True when the browser sizes the question box to its text itself (CSS `field-sizing: content`). */
const CSS_SIZES_INPUT =
  typeof CSS !== 'undefined' && typeof CSS.supports === 'function' && CSS.supports('field-sizing', 'content');

/** Without `field-sizing`, sets the box height to its text; the CSS `max-height` still caps it. */
const fitToText = (textarea: HTMLTextAreaElement): void => {
  textarea.style.height = 'auto';
  textarea.style.height = `${textarea.scrollHeight}px`;
};

/** Scrolls `thread` so that the top of `turn` is at the top of the thread. */
const scrollTurnToTop = (thread: HTMLElement, turn: HTMLElement): void => {
  thread.scrollTop += turn.getBoundingClientRect().top - thread.getBoundingClientRect().top;
};

/** The chat: question box, loading state and one turn per question. */
export const RagChat = (props: RagChatProps): React.JSX.Element => {
  const { client, onNewConversationChange } = props;
  const { ask, cancel, reset, loading, conversation } = useRagConversation(client);
  const [text, setText] = useState('');
  // The question in flight, drawn as a bubble until its turn joins the thread.
  const [pending, setPending] = useState<string | null>(null);
  const inputId = useId();
  const hintId = useId();
  const threadRef = useRef<HTMLDivElement>(null);
  const newestTurnRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const turnCount = conversation.turns.length;
  const hasTurns = turnCount > 0;
  const newestTurn = conversation.turns[turnCount - 1];
  // Empty while loading, so the same line twice in a row ("Answer ready") is read again.
  const announcement = newestTurn && !loading ? turnAnnouncement(newestTurn.result) : '';

  // "New conversation" also drops the pending question: its answer is dropped and never clears it.
  const newConversation = useCallback(() => {
    setPending(null);
    reset();
  }, [reset]);

  useEffect(() => {
    onNewConversationChange?.(hasTurns ? newConversation : null);
  }, [hasTurns, newConversation, onNewConversationChange]);

  // While a question is in flight, keep its pending bubble, at the bottom, in view.
  useEffect(() => {
    const thread = threadRef.current;
    if (loading && thread) thread.scrollTop = thread.scrollHeight;
  }, [loading]);

  // A new turn shows from its start, so a long answer is read from the top, not from its end.
  useEffect(() => {
    const thread = threadRef.current;
    const newestTurn = newestTurnRef.current;
    if (turnCount > 0 && thread && newestTurn) scrollTurnToTop(thread, newestTurn);
  }, [turnCount]);

  // On every text change, typed or set (a send empties the box), so it also shrinks back.
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-measure textarea height whenever text changes
  useLayoutEffect(() => {
    if (!CSS_SIZES_INPUT && inputRef.current) fitToText(inputRef.current);
  }, [text]);

  const submit = useCallback(() => {
    const trimmed = text.trim();
    if (!trimmed || loading) return;
    setPending(trimmed);
    // The field empties at once (the question shows as the pending bubble); after an error, a
    // timeout or a Stop the question comes back, so the reader can send it again with one press.
    setText('');
    // Send and Stop replace each other, so a focused send button unmounts: keep focus in the box.
    inputRef.current?.focus();
    void ask(trimmed).then((result) => {
      // Null means this question was dropped (a reset, or a newer question): the pending bubble
      // may already be a newer question's, so only a question that got its turn clears it.
      if (!result) return;
      setPending(null);
      if (!result.ok) setText(trimmed);
    });
  }, [ask, loading, text]);

  const stop = useCallback(() => {
    inputRef.current?.focus();
    cancel();
  }, [cancel]);

  const handleFormSubmit = useCallback(
    (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      submit();
    },
    [submit],
  );

  const handleKeyDown = useCallback(
    (event: KeyboardEvent<HTMLTextAreaElement>) => {
      if (
        isSubmitKey({
          key: event.key,
          shiftKey: event.shiftKey,
          metaKey: event.metaKey,
          ctrlKey: event.ctrlKey,
          isComposing: event.nativeEvent.isComposing,
        })
      ) {
        event.preventDefault();
        submit();
      }
    },
    [submit],
  );

  const rootClassName = ['rag-chat', props.className].filter(Boolean).join(' ');

  return (
    <div className={rootClassName} style={props.style}>
      {/*
        Not `aria-live`: the thread holds its own status and alert regions, which a live thread
        would read twice. This 1 line outside it announces each new turn.
      */}
      <p className="rag-chat__sr-only rag-chat__announcer" role="status">
        {announcement}
      </p>
      <div className="rag-chat__result" ref={threadRef}>
        {!hasTurns && !loading && <EmptyState />}
        {conversation.turns.map((turn, position) => (
          <Turn
            // biome-ignore lint/suspicious/noArrayIndexKey: turns are only ever appended or all cleared
            key={position}
            turn={turn}
            client={client}
            turnRef={position === turnCount - 1 ? newestTurnRef : undefined}
          />
        ))}
        {loading && (
          <div className="rag-chat__turn">
            {pending && <QuestionBubble text={pending} />}
            <div className="rag-chat__status" role="status">
              <span className="rag-chat__dots" aria-hidden="true">
                <i />
                <i />
                <i />
              </span>
              <span className="rag-chat__sr-only">{THINKING}</span>
            </div>
          </div>
        )}
      </div>

      <form className="rag-chat__form" onSubmit={handleFormSubmit}>
        <label className="rag-chat__sr-only" htmlFor={inputId}>
          {COMPOSER.label}
        </label>
        <div className="rag-chat__composer">
          {/*
            `readOnly`, not `disabled`, while a request is in flight: a disabled field loses focus,
            while `readOnly` blocks edits, keeps focus and selection, and stays in the tab order.
          */}
          <textarea
            id={inputId}
            ref={inputRef}
            className="rag-chat__input"
            value={text}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={hasTurns ? COMPOSER.followUpPlaceholder : COMPOSER.firstPlaceholder}
            rows={1}
            readOnly={loading}
            aria-describedby={hintId}
          />
          {/* 1 button: Ask, or Stop while a request is in flight, the only time Stop can do something. */}
          {loading ? (
            <button
              className="rag-chat__send rag-chat__send--stop"
              type="button"
              onClick={stop}
              aria-label={COMPOSER.stop}
            >
              <span className="rag-chat__stop-square" aria-hidden="true" />
            </button>
          ) : (
            <button className="rag-chat__send" type="submit" disabled={!text.trim()} aria-label={COMPOSER.send}>
              <Icon name="send" />
            </button>
          )}
        </div>
        <p className="rag-chat__hint" id={hintId}>
          <span>{COMPOSER.keyboardHint}</span>
          <span>{COMPOSER_HINT}</span>
        </p>
      </form>
    </div>
  );
};
