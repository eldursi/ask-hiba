import type { CSSProperties } from 'react';

/**
 * Text for screen readers only: out of the visual layout but still in the accessibility tree.
 * One definition for the status announcer, the question box label and the copy result line.
 */
export const visuallyHidden = {
  position: 'absolute',
  width: 1,
  height: 1,
  margin: -1,
  padding: 0,
  overflow: 'hidden',
  clip: 'rect(0 0 0 0)',
  whiteSpace: 'nowrap',
  border: 0,
} satisfies CSSProperties;
