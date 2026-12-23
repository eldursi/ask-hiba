// The question box pinned under the thread: the text field, Ask or Stop, and the hint line.
// It owns the text the reader is typing. It decides no wording: that is `answer-view-model.ts`.
import { useId, useState, type FormEvent, type KeyboardEvent, type RefObject } from 'react';
import { IconButton, InputBase, Typography, makeStyles } from '@material-ui/core';
import { Send as SendIcon, Stop as StopIcon } from '@material-ui/icons';
import { COMPOSER, COMPOSER_HINT } from '../chat/answer-view-model.js';
import type { AskHibaResult } from '../chat/types.js';
import { isSubmitKey } from '../chat/submit-key.js';
import { visuallyHidden } from './visuallyHidden.js';

const useStyles = makeStyles(
  (theme) => ({
    form: {
      flex: 'none',
      padding: theme.spacing(1.5, 2, 1),
      borderTop: `1px solid ${theme.palette.divider}`,
    },
    hidden: visuallyHidden,
    box: {
      display: 'flex',
      alignItems: 'center',
      gap: theme.spacing(0.5),
      padding: theme.spacing(0.25, 0.5, 0.25, 1.5),
      border: `1px solid ${theme.palette.divider}`,
      borderRadius: theme.shape.borderRadius * 3,
      '&:focus-within': {
        borderColor: theme.palette.primary.main,
        boxShadow: `0 0 0 1px ${theme.palette.primary.main}`,
      },
    },
    // The button stays at the bottom edge when the box grows to several rows.
    button: { alignSelf: 'flex-end' },
    input: { flex: 1, minWidth: 0, padding: theme.spacing(0.75, 0) },
    hint: {
      display: 'flex',
      flexWrap: 'wrap',
      justifyContent: 'space-between',
      gap: theme.spacing(0.25, 1.5),
      marginTop: theme.spacing(0.75),
      color: theme.palette.text.secondary,
    },
  }),
  { name: 'AskHibaComposer' },
);

interface ComposerProps {
  /** Asks the question. Resolves to the stored result, or null when it was dropped. */
  onAsk: (text: string) => Promise<AskHibaResult | null>;
  /** Stops the request in flight. */
  onStop: () => void;
  loading: boolean;
  /** Picks the placeholder: a follow-up once the thread has a turn. */
  hasTurns: boolean;
  /** The text area, owned by the caller so it can move focus here. */
  inputRef: RefObject<HTMLTextAreaElement>;
}

/** The question box: type, then Enter or Ask to send; Stop replaces Ask while a request runs. */
export const Composer = ({ onAsk, onStop, loading, hasTurns, inputRef }: ComposerProps): React.JSX.Element => {
  const classes = useStyles();
  const [text, setText] = useState('');
  const inputId = useId();
  const hintId = useId();

  const submit = (): void => {
    const trimmed = text.trim();
    if (!trimmed || loading) return;
    // The field empties at once (the question shows as the pending bubble); after an error, a
    // timeout or a Stop the question comes back, so the reader can send it again with one press.
    setText('');
    // Send and Stop replace each other, so a focused send button unmounts: keep focus in the box.
    inputRef.current?.focus();
    void onAsk(trimmed).then((result) => {
      // Null means this question was dropped (a reset, or a newer question): nothing to restore.
      if (result && !result.ok) setText(trimmed);
    });
  };

  const stop = (): void => {
    inputRef.current?.focus();
    onStop();
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    submit();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>): void => {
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
  };

  return (
    <form className={classes.form} onSubmit={handleSubmit}>
      <label className={classes.hidden} htmlFor={inputId}>
        {COMPOSER.label}
      </label>
      <div className={classes.box}>
        {/*
          `readOnly`, not `disabled`, while a request is in flight: a disabled field loses focus,
          while `readOnly` blocks edits, keeps focus and selection, and stays in the tab order.
        */}
        <InputBase
          id={inputId}
          inputRef={inputRef}
          className={classes.input}
          multiline
          maxRows={6}
          value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={hasTurns ? COMPOSER.followUpPlaceholder : COMPOSER.firstPlaceholder}
          readOnly={loading}
          inputProps={{ 'aria-describedby': hintId }}
        />
        {/* 1 button: Ask, or Stop while a request is in flight, the only time Stop can do something. */}
        {loading ? (
          <IconButton key="stop" className={classes.button} onClick={stop} aria-label={COMPOSER.stop}>
            <StopIcon />
          </IconButton>
        ) : (
          <IconButton
            key="send"
            className={classes.button}
            type="submit"
            color="primary"
            disabled={!text.trim()}
            aria-label={COMPOSER.send}
          >
            <SendIcon />
          </IconButton>
        )}
      </div>
      <div className={classes.hint} id={hintId}>
        <Typography variant="caption">{COMPOSER.keyboardHint}</Typography>
        <Typography variant="caption">{COMPOSER_HINT}</Typography>
      </div>
    </form>
  );
};
