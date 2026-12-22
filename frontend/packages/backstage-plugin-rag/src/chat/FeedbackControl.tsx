// The thumbs-up / report-a-problem control under an answer, on `useRagFeedback`.
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { FEEDBACK, feedbackCategoryLabel } from './answer-view-model.js';
import type { RagClient } from './client.js';
import { useRagFeedback } from './hooks.js';
import { Icon } from './icons.js';
import { FEEDBACK_CATEGORIES, type FeedbackCategory } from './types.js';

/** Props of `<FeedbackControl>`: the client that posts `/feedback` and the answer's trace id. */
interface FeedbackControlProps {
  client: RagClient;
  traceId: string;
}

/**
 * The feedback control. Thumbs-up submits verdict 'up' at once; thumbs-down ("Report a problem")
 * opens 1-click category chips (optional; a 2nd click clears the choice) and a short comment,
 * and "Send report" posts verdict 'down' with both. Either path ends in "Thanks, reported.".
 */
export const FeedbackControl = ({ client, traceId }: FeedbackControlProps): React.JSX.Element => {
  const { submit, state } = useRagFeedback(client);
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
      <p className="rag-chat__feedback-confirmation" role="status" tabIndex={-1} ref={confirmationRef}>
        {FEEDBACK.sent}
      </p>
    );
  }

  return (
    <div className="rag-chat__feedback">
      <div className="rag-chat__feedback-buttons">
        <button
          type="button"
          className="rag-chat__icon-button"
          onClick={handleUp}
          disabled={reportOpen}
          aria-disabled={sending}
          aria-label={FEEDBACK.helpfulName}
          title={FEEDBACK.helpfulTitle}
        >
          <Icon name="up" />
        </button>
        <button
          type="button"
          className="rag-chat__icon-button"
          ref={reportButtonRef}
          onClick={() => {
            if (!sending) setReportOpen((open) => !open);
          }}
          aria-disabled={sending}
          aria-label={FEEDBACK.reportName}
          aria-expanded={reportOpen}
          title={FEEDBACK.reportTitle}
        >
          <Icon name="down" />
        </button>
      </div>
      {reportOpen && (
        <form className="rag-chat__feedback-report" ref={reportFormRef} onSubmit={handleReportSubmit}>
          <p className="rag-chat__feedback-heading" id={categoryLabelId}>
            {FEEDBACK.categoryHeading}
          </p>
          {/* biome-ignore lint/a11y/useSemanticElements: styled flex chip group with aria-labelledby */}
          <div className="rag-chat__feedback-chips" role="group" aria-labelledby={categoryLabelId}>
            {FEEDBACK_CATEGORIES.map((chip) => (
              <button
                key={chip}
                type="button"
                className="rag-chat__chip"
                aria-pressed={category === chip}
                aria-disabled={sending}
                onClick={() => {
                  if (!sending) setCategory(category === chip ? '' : chip);
                }}
              >
                {feedbackCategoryLabel(chip)}
              </button>
            ))}
          </div>
          <label className="rag-chat__sr-only" htmlFor={commentId}>
            {FEEDBACK.commentLabel}
          </label>
          <textarea
            id={commentId}
            className="rag-chat__feedback-textarea"
            value={comment}
            readOnly={sending}
            onChange={(event) => setComment(event.target.value)}
            rows={2}
            placeholder={FEEDBACK.commentPlaceholder}
          />
          <div className="rag-chat__feedback-report-actions">
            <button type="button" className="rag-chat__text-button" onClick={cancelReport} aria-disabled={sending}>
              {FEEDBACK.cancel}
            </button>
            <button type="submit" className="rag-chat__primary-button" aria-disabled={sending}>
              {FEEDBACK.send}
            </button>
          </div>
        </form>
      )}
      {state === 'error' && (
        <p className="rag-chat__feedback-error" role="alert">
          {FEEDBACK.failed}
        </p>
      )}
    </div>
  );
};
