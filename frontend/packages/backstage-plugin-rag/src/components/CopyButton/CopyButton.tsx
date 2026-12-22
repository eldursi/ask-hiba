// Copies the answer text to the clipboard and says whether it worked.
import { useEffect, useRef, useState } from 'react';
import { IconButton, Tooltip, makeStyles } from '@material-ui/core';
import {
  Check as CopiedIcon,
  FileCopyOutlined as CopyIcon,
  ReportProblemOutlined as FailedIcon,
} from '@material-ui/icons';
import { COPY_BUTTON } from '../../chat/answer-view-model.js';
import { visuallyHidden } from '../visuallyHidden.js';

/** How long the button says "Copied" or "Copy failed" before it goes back to "Copy answer". */
const COPY_RESULT_MS = 2000;
const COPY_ICONS = {
  idle: <CopyIcon fontSize="small" />,
  copied: <CopiedIcon fontSize="small" />,
  failed: <FailedIcon fontSize="small" />,
} as const;

const useStyles = makeStyles({ hidden: visuallyHidden }, { name: 'RagCopyButton' });

/**
 * Copies the answer text; says "Copied", or "Copy failed" if the browser refuses, for 2 s.
 * Absent without the clipboard API (plain http).
 */
export const CopyButton = ({ text }: { text: string }): React.JSX.Element | null => {
  const classes = useStyles();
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
      <Tooltip title={name}>
        <IconButton size="small" onClick={copy} aria-label={name}>
          {COPY_ICONS[copyState]}
        </IconButton>
      </Tooltip>
      {/* A changed button name is not read out: this status line says the result. */}
      <span className={classes.hidden} role="status">
        {copyState === 'idle' ? '' : name}
      </span>
    </>
  );
};
