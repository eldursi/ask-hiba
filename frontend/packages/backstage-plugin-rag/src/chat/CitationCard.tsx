// Draws one numbered source card from a `CitationView`.
// Must not decide the label or link; that is `answer-view-model.ts`.
import type { CitationView } from './answer-view-model.js';

/** Props of `<CitationCard>`. */
interface CitationCardProps {
  citation: CitationView;
}

/**
 * A single numbered citation card. The number is announced, not `aria-hidden`: the answer text
 * refers to sources as [1], [2], so a screen-reader user needs it to map a claim to its source.
 */
export function CitationCard({ citation }: CitationCardProps): React.JSX.Element {
  return (
    <li className="rag-chat__citation">
      <span className="rag-chat__citation-marker">{citation.index}</span>
      <div className="rag-chat__citation-body">
        {citation.href ? (
          <a
            className="rag-chat__citation-title"
            href={citation.href}
            target="_blank"
            rel="noopener noreferrer"
          >
            {citation.label}
          </a>
        ) : (
          <span className="rag-chat__citation-title">{citation.label}</span>
        )}
        {citation.updated && <span className="rag-chat__citation-date">{citation.updated}</span>}
      </div>
    </li>
  );
}
