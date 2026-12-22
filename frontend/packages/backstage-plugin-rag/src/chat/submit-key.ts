// The keyboard rule for the question box, written once. `<RagChat>` calls it. Must not touch the
// DOM or React.

/** The fields of a keydown event the rule reads. A React or DOM `KeyboardEvent` fits. */
interface SubmitKeyInput {
  key: string;
  shiftKey: boolean;
  metaKey: boolean;
  ctrlKey: boolean;
  /** From `nativeEvent.isComposing`: true while an IME confirms a candidate with Enter. */
  isComposing?: boolean;
}

/**
 * True when the keystroke submits the question: Enter, or Cmd/Ctrl+Enter. Shift+Enter adds a
 * line. An IME keystroke never submits, because a half-typed question still costs a daily-cap unit.
 */
export const isSubmitKey = (event: SubmitKeyInput): boolean => {
  if (event.isComposing || event.key !== 'Enter') return false;
  return event.metaKey || event.ctrlKey || !event.shiftKey;
};
