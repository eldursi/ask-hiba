// Twin of test_metadata_identifiers.py. Front-matter identifiers as a filterable list attribute in the
// metadata file (D-166):
// - the attribute is `identifiers`, type `STRING_LIST`, and each element is `identifierKey`
//   (`kind#value`), from the same parser (`parseIdentifiers`);
// - a document without identifiers has no `identifiers` key: `stringListValue` needs 1 to 10 items;
// - at most 10 identifiers, the first 10 in front-matter order;
// - the metadata budget wins: the builder drops identifiers from the end until the file fits. A
//   document over the budget with no identifiers is held back as before.
import { describe, expect, it } from 'vitest';
import {
  MAX_METADATA_IDENTIFIERS, buildMetadata, identifierKey, parseIdentifiers, type SourceDoc,
} from '../core/gitlab-content.js';
import { METADATA_MAX_BYTES, METADATA_MAX_KEYS, METADATA_OVER_CAP, checkBudget } from '../core/metadata.js';

const SHA = 'a'.repeat(40);
// A realistic document near the budget before any identifier is added.
const REPO = 'company/platform/core-services/identity/auth-platform';
const PATH = 'documentation/operations/runbooks/incidents/authentication/token-audience-mismatch-auth-4031.md';
const TITLE = 'Token Audience Mismatch (AUTH-4031): Diagnosis, Mitigation and Escalation Runbook';

function doc(identifiers = '', { repo = 'g/r', path = 'docs/a.md', title = 'T' } = {}): SourceDoc {
  let front = `---\ntitle: ${title}\ndate: 2026-09-24\n`;
  if (identifiers) front += `identifiers: ${identifiers}\n`;
  return {
    path, repo, commitSha: SHA, content: `${front}---\nbody`,
    url: `https://gitlab.example.com/${repo}/-/blob/${SHA}/${path}`, title,
    // The production reader parses identifiers the same way.
    identifiers: identifiers ? parseIdentifiers(identifiers) : [],
  };
}

type Attrs = Record<string, { value: { type: string; stringListValue?: string[] } }>;
const attrs = (source: SourceDoc): Attrs =>
  (JSON.parse(buildMetadata(source, 1793491200)) as { metadataAttributes: Attrs }).metadataAttributes;

describe('IdentifiersAttribute', () => {
  it('declared identifiers become a string list of exact keys', () => {
    const source = doc('service-repo:payments/checkout-api, route:/api/payments, feature-flag:new_checkout_v2');
    expect(attrs(source).identifiers).toEqual({ value: {
      stringListValue: ['service-repo#payments/checkout-api', 'route#/api/payments', 'feature-flag#new_checkout_v2'],
      type: 'STRING_LIST',
    } });
    // One source of truth: the elements are exactly the identifier keys.
    expect(attrs(source).identifiers!.value.stringListValue).toEqual(source.identifiers!.map(identifierKey));
  });

  it('no identifiers means no key', () => {
    expect(attrs(doc())).not.toHaveProperty('identifiers');
  });

  it('more than 10 keeps the first 10 in declared order', () => {
    const source = doc(Array.from({ length: 12 }, (_, i) => `jira-key:ABC-${i + 1}`).join(', '));
    expect(source.identifiers).toHaveLength(12); // the source declares all 12; the metadata file keeps 10
    expect(MAX_METADATA_IDENTIFIERS).toBe(10);
    expect(attrs(source).identifiers!.value.stringListValue).toEqual(Array.from({ length: 10 }, (_, i) => `jira-key#ABC-${i + 1}`));
  });

  it('the attribute costs 1 key', () => {
    const source = doc(Array.from({ length: 10 }, (_, i) => `jira-key:ABC-${i + 1}`).join(', '));
    expect(Object.keys(attrs(source)).length).toBe(Object.keys(attrs(doc())).length + 1);
    expect(Object.keys(attrs(source)).length).toBeLessThanOrEqual(METADATA_MAX_KEYS);
  });
});

describe('IdentifiersFitTheBudget', () => {
  it('a near budget document drops identifiers from the end and is not held back', () => {
    const declared = Array.from({ length: 10 }, (_, n) => `service-repo:company/platform/core-services/svc-${String(n).padStart(2, '0')}`).join(', ');
    const source = doc(declared, { repo: REPO, path: PATH, title: TITLE });
    const metadataJson = buildMetadata(source, 1793491200);
    expect(Buffer.byteLength(metadataJson, 'utf8')).toBeLessThanOrEqual(METADATA_MAX_BYTES);
    const kept = attrs(source).identifiers!.value.stringListValue!;
    expect(kept.length).toBeGreaterThan(0);
    expect(kept.length).toBeLessThan(10);
    expect(kept).toEqual(source.identifiers!.slice(0, kept.length).map(identifierKey));
    expect(checkBudget(metadataJson)).toBeNull();
  });

  it('10 typical identifiers fit a typical document', () => {
    const source = doc(Array.from({ length: 10 }, (_, n) => `jira-key:PAY-${1000 + n}`).join(', '), { path: 'docs/runbooks/a.md' });
    expect(attrs(source).identifiers!.value.stringListValue).toHaveLength(10);
    expect(checkBudget(buildMetadata(source, 1793491200))).toBeNull();
  });

  it('a document over budget without identifiers is still held back', () => {
    const source = doc('jira-key:ABC-1', { title: 'T'.repeat(900) });
    expect(attrs(source)).not.toHaveProperty('identifiers');
    expect(checkBudget(buildMetadata(source, 1793491200))).toBe(METADATA_OVER_CAP);
  });
});
