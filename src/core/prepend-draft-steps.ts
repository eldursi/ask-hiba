import type { Draft, Step } from './entities/entities.js';

// Prefix steps go first; every step is renumbered from 0. An empty prefix keeps the Draft as is.
export const prependDraftSteps = (draft: Draft, prefix: readonly Step[]): Draft => {
  if (prefix.length === 0) return draft;
  const steps = [...prefix, ...(draft.evidence.steps ?? [])].map((event, step) => ({ ...event, step }));
  return { ...draft, evidence: { ...draft.evidence, steps } };
};
