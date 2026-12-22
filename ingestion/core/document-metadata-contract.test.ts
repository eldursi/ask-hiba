// The writer half of contracts/document-metadata.contract.json.
// Both importers write the metadata keys the query Lambda reads, with the contract's typed attribute
// type. The reader half is tests/document-metadata-contract.test.ts.
import { describe, expect, it } from 'vitest';
import contract from '../../contracts/document-metadata.contract.json' with { type: 'json' };
import { buildPageMetadata } from './confluence-content.js';
import { IDENTIFIER_KINDS, buildMetadata } from './gitlab-content.js';

type Attrs = Record<string, { value: { type: string } }>;
const attributes = (metadataJson: string): Attrs =>
  (JSON.parse(metadataJson) as { metadataAttributes: Attrs }).metadataAttributes;

const GITLAB = attributes(
  buildMetadata(
    {
      path: 'p.md',
      repo: 'group/repo',
      commitSha: 'sha',
      content: '---\nupdated: 2026-11-01\n---\nbody',
      url: 'https://gitlab.example/p.md',
      title: 'Title',
    },
    1793491200,
  ),
);
const CONFLUENCE = attributes(
  buildPageMetadata({
    space: 'ENG',
    pageId: '1',
    title: 'Page',
    version: 3,
    url: 'https://wiki.example/pages/1',
    bodyHtml: '<p>x</p>',
    updatedAt: '2026-11-01T10:00:00.000Z',
  }),
);
const WRITERS = [
  ['gitlab', GITLAB],
  ['confluence', CONFLUENCE],
] as const;

describe('document metadata contract', () => {
  it('both importers write every always written key', () => {
    for (const [name, written] of WRITERS) {
      for (const key of contract.alwaysWritten) expect(written, `${name} ${key}`).toHaveProperty(key);
    }
  });

  it('written keys have the contract type', () => {
    for (const [name, written] of WRITERS) {
      for (const [key, kind] of Object.entries(contract.keys)) {
        if (key in written) expect(written[key]!.value.type, `${name} ${key}`).toBe(kind);
      }
    }
  });

  it('both importers write modified at when the source has a date', () => {
    expect(GITLAB).toHaveProperty('modified_at');
    expect(CONFLUENCE).toHaveProperty('modified_at');
  });

  it('identifier kinds match', () => {
    expect(new Set(IDENTIFIER_KINDS)).toEqual(new Set(contract.identifierKinds));
  });
});
