// The floating "HIBA" widget: a Fab fixed bottom-right that opens a right-hand,
// modal panel with the themed `<RagChat>`. The host mounts it once at the app root, next to
// `<SignalsDisplay />`, so it is on every page.
import { useCallback, useId, useRef, useState } from 'react';
import { Drawer, Fab, IconButton, Typography, makeStyles } from '@material-ui/core';
import { AddBox as NewConversationIcon, Close as CloseIcon, QuestionAnswer as AskIcon } from '@material-ui/icons';
import { WIDGET } from '../../chat/answer-view-model.js';
import { ThemedRagChat } from '../ThemedRagChat/ThemedRagChat.js';

const useStyles = makeStyles(
  (theme) => ({
    fab: {
      position: 'fixed',
      right: 24,
      bottom: 24,
      zIndex: theme.zIndex.speedDial,
    },
    paper: {
      width: 420,
      maxWidth: '100vw',
      display: 'flex',
      flexDirection: 'column',
      [theme.breakpoints.down('xs')]: {
        width: '100vw',
      },
    },
    header: {
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: theme.spacing(1),
      padding: theme.spacing(1, 1, 1, 2),
      borderBottom: `1px solid ${theme.palette.divider}`,
    },
    // The chat fills the panel: its thread scrolls and its question box stays at the bottom.
    body: {
      flex: 1,
      minHeight: 0,
      overflow: 'hidden',
    },
  }),
  { name: 'RagChatWidget' },
);

/**
 * Closed, only the Fab shows. Open, a temporary (modal) Drawer traps focus, closes on Esc, a
 * backdrop click or the close button, and returns focus to the Fab. `keepMounted`, so closing
 * keeps the answer and any request in flight. On a screen narrower than 600 px the panel is full
 * width.
 */
export const RagChatWidget = (): React.JSX.Element => {
  const classes = useStyles();
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const titleId = useId();
  const paperRef = useRef<HTMLDivElement>(null);
  // `<RagChat>` hands over its `reset` once there is a turn (a callback, not a remount, so the
  // chat core keeps its own reset and stays free of Material UI); null hides the button.
  const [newConversation, setNewConversation] = useState<(() => void) | null>(null);
  const offerNewConversation = useCallback((reset: (() => void) | null) => setNewConversation(() => reset), []);

  const close = useCallback(() => setOpen(false), []);
  // The question field, not the panel, gets focus: asking is the only thing to do here.
  const focusQuestion = useCallback(() => {
    paperRef.current?.querySelector<HTMLTextAreaElement>('textarea.rag-chat__input')?.focus();
  }, []);

  return (
    <>
      <Fab
        className={classes.fab}
        color="primary"
        aria-label={WIDGET.open}
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((wasOpen) => !wasOpen)}
      >
        <AskIcon />
      </Fab>
      <Drawer
        anchor="right"
        variant="temporary"
        open={open}
        onClose={close}
        ModalProps={{ keepMounted: true }}
        SlideProps={{ onEntered: focusQuestion }}
        PaperProps={{
          id: panelId,
          ref: paperRef,
          role: 'dialog',
          'aria-modal': true,
          'aria-labelledby': titleId,
        }}
        classes={{ paper: classes.paper }}
      >
        <div className={classes.header}>
          <Typography id={titleId} component="h2" variant="h6">
            {WIDGET.title}
          </Typography>
          <div>
            {newConversation && (
              <IconButton
                aria-label={WIDGET.newConversation}
                title={WIDGET.newConversation}
                onClick={() => {
                  newConversation();
                  // The button disappears with the thread: focus goes to the question box.
                  focusQuestion();
                }}
              >
                <NewConversationIcon />
              </IconButton>
            )}
            <IconButton aria-label={WIDGET.close} onClick={close}>
              <CloseIcon />
            </IconButton>
          </div>
        </div>
        <div className={classes.body}>
          <ThemedRagChat onNewConversationChange={offerNewConversation} />
        </div>
      </Drawer>
    </>
  );
};
