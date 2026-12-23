// The floating "HIBA" widget: a Fab fixed bottom-right that opens a right-hand, modal panel with
// the chat. The host mounts it once at the app root, next to `<SignalsDisplay />`, so it is on
// every page. The widget owns the client and the conversation; `Thread` and `Composer` draw them.
import { useId, useRef, useState } from 'react';
import { Drawer, Fab, IconButton, Tooltip, Typography, makeStyles } from '@material-ui/core';
import { AddBox as NewConversationIcon, Close as CloseIcon } from '@material-ui/icons';
import { WIDGET } from '../chat/answer-view-model.js';
import { useAskHibaConversation } from '../chat/hooks.js';
import { useAskHibaClient } from '../backstage/useAskHibaClient.js';
import { HibaMark, HibaWordmark, wordmarkColors } from './HibaLogo.js';
import { Composer } from './Composer.js';
import { Thread } from './Thread.js';

const useStyles = makeStyles(
  (theme) => ({
    fab: {
      position: 'fixed',
      right: 24,
      bottom: 24,
      zIndex: theme.zIndex.speedDial,
    },
    fabMark: {
      width: 26,
      height: 26,
      marginRight: theme.spacing(1),
    },
    wordmark: {
      display: 'block',
      height: 32,
      width: 'auto',
      color: wordmarkColors[theme.palette.type],
    },
    // The name stays for screen readers while the wordmark is drawn.
    visuallyHidden: {
      position: 'absolute',
      width: 1,
      height: 1,
      overflow: 'hidden',
      clip: 'rect(0 0 0 0)',
      whiteSpace: 'nowrap',
    },
    // The thread scrolls and the question box stays at the bottom of the panel.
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
      padding: theme.spacing(0.5, 2),
      borderBottom: `1px solid ${theme.palette.divider}`,
    },
  }),
  { name: 'AskHibaChatWidget' },
);

/**
 * Closed, only the Fab shows. Open, a temporary (modal) Drawer traps focus, closes on Esc, a
 * backdrop click or the close button, and returns focus to the Fab. `keepMounted`, so closing
 * keeps the answer and any request in flight. On a screen narrower than 600 px the panel is full
 * width.
 */
export const AskHibaChatWidget = (): React.JSX.Element => {
  const classes = useStyles();
  const client = useAskHibaClient();
  const { ask, cancel, reset, loading, conversation, pendingQuestion } = useAskHibaConversation(client);
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const titleId = useId();
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const hasTurns = conversation.turns.length > 0;

  // The question field, not the panel, gets focus: asking is the only thing to do here.
  const focusQuestion = (): void => inputRef.current?.focus();

  return (
    <>
      <Fab
        className={classes.fab}
        color="primary"
        variant="extended"
        aria-label={WIDGET.open}
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((wasOpen) => !wasOpen)}
      >
        <HibaMark className={classes.fabMark} />
        {WIDGET.title}
      </Fab>
      <Drawer
        anchor="right"
        variant="temporary"
        open={open}
        onClose={() => setOpen(false)}
        ModalProps={{ keepMounted: true }}
        SlideProps={{ onEntered: focusQuestion }}
        PaperProps={{
          id: panelId,
          role: 'dialog',
          'aria-modal': true,
          'aria-labelledby': titleId,
        }}
        classes={{ paper: classes.paper }}
      >
        <div className={classes.header}>
          <Typography id={titleId} component="h2" variant="h6">
            <HibaWordmark className={classes.wordmark} />
            <span className={classes.visuallyHidden}>{WIDGET.title}</span>
          </Typography>
          <div>
            {hasTurns && (
              <Tooltip title={WIDGET.newConversation}>
                <IconButton
                  aria-label={WIDGET.newConversation}
                  onClick={() => {
                    reset();
                    // The button disappears with the thread: focus goes to the question box.
                    focusQuestion();
                  }}
                >
                  <NewConversationIcon />
                </IconButton>
              </Tooltip>
            )}
            <IconButton edge="end" aria-label={WIDGET.close} onClick={() => setOpen(false)}>
              <CloseIcon />
            </IconButton>
          </div>
        </div>
        <Thread conversation={conversation} loading={loading} pendingQuestion={pendingQuestion} />
        <Composer onAsk={ask} onStop={cancel} loading={loading} hasTurns={hasTurns} inputRef={inputRef} />
      </Drawer>
    </>
  );
};
