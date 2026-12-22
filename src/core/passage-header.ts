// The header line of a passage: its title and the day its page was last edited, with no number.
// The answer prompt puts `[n] ` in front of it; the grounding source uses it as it is.
import type { Passage } from './entities/entities.js';

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

export const passageHeader = (p: Passage): string => {
  const parts: string[] = [];
  if (p.title) parts.push(p.title);
  if (p.modifiedAt !== undefined) {
    const d = new Date(p.modifiedAt * 1000);
    if (Number.isFinite(d.getTime()))
      parts.push(`(last updated: ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()})`);
  }
  return parts.join(' ');
};
