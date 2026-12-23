// The thumbs-up / report-a-problem control under an answer, on `useAskHibaFeedback`.
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { Button, Chip, IconButton, TextField, Tooltip, Typography, makeStyles } from '@material-ui/core';
import { ThumbDownOutlined as ThumbDownIcon, ThumbUpOutlined as ThumbUpIcon } from '@material-ui/icons';
import { FEEDBACK, feedbackCategoryLabel } from '../chat/answer-view-model.js';
import { useAskHibaFeedback } from '../chat/hooks.js';
import { FEEDBACK_CATEGORIES, type FeedbackCategory } from '../chat/types.js';
import { useAskHibaClient } from '../backstage/useAskHibaClient.js';

const useStyles = makeStyles(
  (theme) => ({
    // The buttons sit in the answer's action row; the report form and the error line take the
    // full row below it, so the control itself adds no box.
    root: { display: 'contents' },
    // `marginLeft` undoes the foot row's negative left margin, so the form starts at the text edge.
    report: {
      order: 10,
      flexBasis: '100%',
      marginLeft: theme.spacing(0.75),
      display: 'flex',
      flexDirection: 'column',
      gap: theme.spacing(1.5),
      padding: theme.spacing(1.5),
      border: `1px solid ${theme.palette.divider}`,
      borderRadius: theme.shape.borderRadius,
    },
    chips: { display: 'flex', flexWrap: 'wrap', gap: theme.spacing(0.5) },
    actions: { display: 'flex', justifyContent: 'flex-end', gap: theme.spacing(1) },
    failure: { order: 10, flexBasis: '100%', marginLeft: theme.spacing(0.75) },
    // The foot row is pulled left to line the icons up; the text starts at the text edge again.
    confirmation: { marginLeft: theme.spacing(0.75), '&:focus': { outline: 'none' } },
    // Buttons in the form keep sentence case, as in the rest of the panel.
    button: { textTransform: 'none' },
  }),
  { name: 'AskHibaFeedbackControl' },
);

/**
 * The feedback control. Thumbs-up submits verdict 'up' at once; thumbs-down ("Report a problem")
 * opens 1-click category chips (optional; a 2nd click clears the choice) and a short comment,
 * and "Send report" posts verdict 'down' with both. Either path ends in "Thanks, reported.".
 */
export const FeedbackControl = ({ traceId }: { traceId: string }): React.JSX.Element => {
  const classes = useStyles();
  const { submit, state } = useAskHibaFeedback(useAskHibaClient());
  const [reportOpen, setReportOpen] = useState(false);
  const [category, setCategory] = useState<FeedbackCategory | ''>('');
  const [comment, setComment] = useState('');
  const categoryLabelId = useId();
  const commentId = useId();
  const confirmationRef = useRef<HTMLParagraphElement>(null);
  const reportButtonRef = useRef<HTMLButtonElement>(null);
  const reportFormRef = useRef<HTMLFormElement>(null);
  // While sending, buttons are `aria-disabled` and ignore clicks: a `disabled` button drops focus
  // to the page body. So after a failed send, focus is still on the button that sent it, ready
  // for a retry, and the error's `role="alert"` reads the failure.
  const sending = state === 'sending';

  // The button that sent it is gone: focus moves to the confirmation, so a keyboard user is not
  // dropped to the page body. Once, when it appears: later re-renders must not pull focus back.
  useEffect(() => {
    if (state === 'sent') confirmationRef.current?.focus();
  }, [state]);

  // On a narrow panel the form can open below the visible part of the thread: bring it into view.
  // `nearest` scrolls only as far as needed. Guarded: jsdom has no `scrollIntoView`.
  useEffect(() => {
    if (reportOpen) reportFormRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [reportOpen]);

  const handleUp = (): void => {
    if (sending) return;
    void submit({ traceId, verdict: 'up' });
  };

  const handleReportSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (sending) return;
    void submit({
      traceId,
      verdict: 'down',
      category: category || undefined,
      comment: comment.trim() || undefined,
    });
  };

  // Cancel removes the focused button: focus goes back to the button that opened the form.
  const cancelReport = (): void => {
    if (sending) return;
    setReportOpen(false);
    reportButtonRef.current?.focus();
  };

  if (state === 'sent') {
    return (
      <Typography
        variant="body2"
        color="textSecondary"
        role="status"
        tabIndex={-1}
        ref={confirmationRef}
        className={classes.confirmation}
      >
        {FEEDBACK.sent}
      </Typography>
    );
  }

  return (
    <div className={classes.root}>
      {/* The `span` lets the tooltip hear the pointer while the button is disabled (the report form is open). */}
      <Tooltip title={FEEDBACK.helpfulTitle}>
        <span>
          <IconButton
            size="small"
            onClick={handleUp}
            disabled={reportOpen}
            aria-disabled={sending}
            aria-label={FEEDBACK.helpfulName}
          >
            <ThumbUpIcon fontSize="small" />
          </IconButton>
        </span>
      </Tooltip>
      <Tooltip title={FEEDBACK.reportTitle}>
        <IconButton
          size="small"
          ref={reportButtonRef}
          color={reportOpen ? 'primary' : 'default'}
          onClick={() => {
            if (!sending) setReportOpen((open) => !open);
          }}
          aria-disabled={sending}
          aria-label={FEEDBACK.reportName}
          aria-expanded={reportOpen}
        >
          <ThumbDownIcon fontSize="small" />
        </IconButton>
      </Tooltip>
      {reportOpen && (
        <form className={classes.report} ref={reportFormRef} onSubmit={handleReportSubmit}>
          <Typography variant="subtitle2" component="span" id={categoryLabelId}>
            {FEEDBACK.categoryHeading}
          </Typography>
          {/* biome-ignore lint/a11y/useSemanticElements: styled flex chip group with aria-labelledby */}
          <div className={classes.chips} role="group" aria-labelledby={categoryLabelId}>
            {FEEDBACK_CATEGORIES.map((chip) => {
              const selected = category === chip;
              return (
                <Chip
                  key={chip}
                  clickable
                  size="small"
                  label={feedbackCategoryLabel(chip)}
                  color={selected ? 'primary' : 'default'}
                  variant={selected ? 'default' : 'outlined'}
                  aria-pressed={selected}
                  aria-disabled={sending}
                  onClick={() => {
                    if (!sending) setCategory(selected ? '' : chip);
                  }}
                />
              );
            })}
          </div>
          <TextField
            id={commentId}
            multiline
            minRows={2}
            fullWidth
            variant="outlined"
            size="small"
            label={FEEDBACK.commentLabel}
            InputLabelProps={{ shrink: true }}
            inputProps={{ readOnly: sending }}
            value={comment}
            onChange={(event) => setComment(event.target.value)}
          />
          <div className={classes.actions}>
            <Button className={classes.button} onClick={cancelReport} aria-disabled={sending}>
              {FEEDBACK.cancel}
            </Button>
            <Button
              className={classes.button}
              variant="contained"
              color="primary"
              type="submit"
              aria-disabled={sending}
            >
              {FEEDBACK.send}
            </Button>
          </div>
        </form>
      )}
      {state === 'error' && (
        <Typography variant="body2" color="error" role="alert" className={classes.failure}>
          {FEEDBACK.failed}
        </Typography>
      )}
    </div>
  );
};
