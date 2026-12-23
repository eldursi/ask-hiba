// The HIBA roof logo as inline SVG. The wordmark paths are copied from docs/assets/wordmark.svg
// (the colours become currentColor); test/AskHibaChatWidget.test.tsx checks the 2 copies stay equal.
// Both drawings are decorative: the caller supplies the accessible name.

/** The brand green of the wordmark per theme type; test/AskHibaChatWidget.test.tsx checks its contrast. */
export const wordmarkColors = { light: '#3f9e46', dark: '#5cbf63' } as const;

export const HibaWordmark = ({ className }: { className?: string }): React.JSX.Element => (
  <svg className={className} viewBox="0 0 180 88" aria-hidden="true" focusable="false">
    <g fill="currentColor">
      <path d="M6 32h12v15h17V32h12v42H35V58H18v16H6zM54 32h12v42H54z" />
      <path
        fillRule="evenodd"
        d="M74 32h22c12 0 18 4 18 11 0 5-3 8-7 10 6 1 9 4 9 9 0 8-6 12-19 12H74zm12 9v8h9c5 0 7-1 7-4s-2-4-7-4zm0 17v7h10c5 0 7-1 7-4 0-2-2-3-7-3z"
      />
      <path fillRule="evenodd" d="m137 32-20 42h13l3-8h19l3 8h13l-20-42zm5.5 12 6 13h-12z" />
    </g>
    <path
      d="m77 26 47-21 50 23v54H5"
      fill="none"
      stroke="currentColor"
      strokeWidth="5"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

/** The small roof-over-H mark for the floating button. */
export const HibaMark = ({ className }: { className?: string }): React.JSX.Element => (
  <svg className={className} viewBox="0 0 48 48" aria-hidden="true" focusable="false">
    <path
      d="M6 20 24 8l18 12"
      fill="none"
      stroke="currentColor"
      strokeWidth="4"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <path d="M13 22h6v7h10v-7h6v19h-6v-7H19v7h-6z" fill="currentColor" />
  </svg>
);
