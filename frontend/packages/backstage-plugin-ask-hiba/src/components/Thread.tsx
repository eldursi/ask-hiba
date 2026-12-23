// The scrolling list of turns: each question with its answer, refusal or error, the pending
// question while a request is in flight, and the line that tells a screen reader a turn arrived.
// It only draws what `answer-view-model.ts` decides; the thread state lives in `useAskHibaConversation`.
import { useEffect, useRef, type Ref } from 'react';
import { CircularProgress, Typography, alpha, makeStyles } from '@material-ui/core';
import { ChatBubbleOutline as EmptyIcon } from '@material-ui/icons';
import { EMPTY_STATE, THINKING, toErrorView, turnAnnouncement, type ErrorView } from '../chat/answer-view-model.js';
import type { AskHibaConversation, AskHibaTurn } from '../chat/conversation.js';
import { AnswerView } from './AnswerView.js';
import { IndexAge, IndexWarnings } from './IndexStatus.js';
import { Notice, NoticeTitle } from './Notice.js';
import { visuallyHidden } from './visuallyHidden.js';

const useStyles = makeStyles(
  (theme) => ({
    // The announcer sits beside the scrolling thread, so the thread itself is not a live region.
    root: { flex: '1 1 auto', minHeight: 0, display: 'flex', flexDirection: 'column' },
    hidden: visuallyHidden,
    thread: { flex: '1 1 auto', minHeight: 0, overflowY: 'auto', padding: theme.spacing(2, 2, 3) },
    turn: { display: 'flex', flexDirection: 'column', gap: theme.spacing(1.5) },
    errorBox: { display: 'flex', flexDirection: 'column', gap: theme.spacing(1) },
    turnGap: { marginTop: theme.spacing(3) },
    questionRow: { display: 'flex', justifyContent: 'flex-end' },
    question: {
      maxWidth: '85%',
      padding: theme.spacing(0.75, 1.5),
      whiteSpace: 'pre-wrap',
      overflowWrap: 'anywhere',
      backgroundColor: alpha(theme.palette.primary.main, 0.12),
      borderRadius: theme.shape.borderRadius * 3,
      borderBottomRightRadius: theme.shape.borderRadius,
    },
    empty: {
      display: 'flex',
      flexDirection: 'column',
      alignItems: 'center',
      gap: theme.spacing(1),
      padding: theme.spacing(6, 2),
      textAlign: 'center',
    },
    emptyIcon: { fontSize: 40, color: theme.palette.text.secondary },
    emptyTitle: { fontWeight: 500 },
    thinking: { display: 'flex', alignItems: 'center', gap: theme.spacing(1) },
  }),
  { name: 'AskHibaThread' },
);

/** Scrolls `thread` so that the top of `turn` is at the top of the thread. */
const scrollTurnToTop = (thread: HTMLElement, turn: HTMLElement): void => {
  thread.scrollTop += turn.getBoundingClientRect().top - thread.getBoundingClientRect().top;
};

/** The reader's question, as a bubble on the right. */
const QuestionBubble = ({ text }: { text: string }): React.JSX.Element => {
  const classes = useStyles();
  return (
    <div className={classes.questionRow}>
      <Typography variant="body2" className={classes.question}>
        {text}
      </Typography>
    </div>
  );
};

/** Draws an `ErrorView`; the title, severity and sentence are decided in `answer-view-model.ts`. */
const ErrorBox = ({ error }: { error: ErrorView }): React.JSX.Element => {
  const classes = useStyles();
  return (
    <div className={classes.errorBox}>
      <Notice severity={error.severity} role="alert">
        <NoticeTitle>{error.title}</NoticeTitle>
        <Typography variant="body2">{error.message}</Typography>
      </Notice>
      <IndexWarnings index={error.index} />
      <div>
        <IndexAge index={error.index} />
      </div>
    </div>
  );
};

/** One turn of the thread: the question as asked, then its answer, refusal or error. */
const Turn = ({
  turn,
  position,
  turnRef,
}: {
  turn: AskHibaTurn;
  position: number;
  turnRef?: Ref<HTMLDivElement>;
}): React.JSX.Element => {
  const classes = useStyles();
  const { question, result } = turn;
  return (
    <div className={`${classes.turn} ${position > 0 ? classes.turnGap : ''}`} ref={turnRef}>
      <QuestionBubble text={question} />
      {result.ok ? <AnswerView answer={result.answer} /> : <ErrorBox error={toErrorView(result.error)} />}
    </div>
  );
};

/** Before the first question: what the chat answers from. No example questions (owner decision). */
const EmptyState = (): React.JSX.Element => {
  const classes = useStyles();
  return (
    <div className={classes.empty}>
      <EmptyIcon className={classes.emptyIcon} />
      <Typography variant="subtitle1" component="p" className={classes.emptyTitle}>
        {EMPTY_STATE.title}
      </Typography>
      <Typography variant="body2" color="textSecondary">
        {EMPTY_STATE.body}
      </Typography>
    </div>
  );
};

interface ThreadProps {
  conversation: AskHibaConversation;
  loading: boolean;
  /** The question in flight, drawn as a bubble until its turn joins the thread; else null. */
  pendingQuestion: string | null;
}

/** The thread of turns, with the pending question and a "Thinking…" row while a request runs. */
export const Thread = ({ conversation, loading, pendingQuestion }: ThreadProps): React.JSX.Element => {
  const classes = useStyles();
  const threadRef = useRef<HTMLDivElement>(null);
  const newestTurnRef = useRef<HTMLDivElement>(null);
  const turnCount = conversation.turns.length;
  const newestTurn = conversation.turns[turnCount - 1];
  // Empty while loading, so the same line twice in a row ("Answer ready") is read again.
  const announcement = newestTurn && !loading ? turnAnnouncement(newestTurn.result) : '';

  // While a question is in flight, keep its pending bubble, at the bottom, in view.
  useEffect(() => {
    const thread = threadRef.current;
    if (loading && thread) thread.scrollTop = thread.scrollHeight;
  }, [loading]);

  // A new turn shows from its start, so a long answer is read from the top, not from its end.
  useEffect(() => {
    const thread = threadRef.current;
    const newest = newestTurnRef.current;
    if (turnCount > 0 && thread && newest) scrollTurnToTop(thread, newest);
  }, [turnCount]);

  return (
    <div className={classes.root}>
      {/*
        Not `aria-live`: the thread holds its own status and alert regions, which a live thread
        would read twice. This 1 line outside it announces each new turn.
      */}
      <p className={classes.hidden} role="status">
        {announcement}
      </p>
      <div className={classes.thread} ref={threadRef}>
        {turnCount === 0 && !loading && <EmptyState />}
        {conversation.turns.map((turn, position) => (
          <Turn
            // biome-ignore lint/suspicious/noArrayIndexKey: turns are only ever appended or all cleared
            key={position}
            turn={turn}
            position={position}
            turnRef={position === turnCount - 1 ? newestTurnRef : undefined}
          />
        ))}
        {loading && (
          <div className={`${classes.turn} ${turnCount > 0 ? classes.turnGap : ''}`}>
            {pendingQuestion && <QuestionBubble text={pendingQuestion} />}
            <div className={classes.thinking} role="status">
              <CircularProgress size={16} aria-hidden="true" />
              <Typography variant="body2" color="textSecondary">
                {THINKING}
              </Typography>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
