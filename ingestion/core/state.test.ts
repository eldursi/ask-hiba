// The state file and the 1 home of its key rules. Pure functions, no fakes.
// The contract example (contracts/ingestion-state.contract.json) is the good input of every case below.
import { describe, expect, it } from 'vitest';
import contract from '../../contracts/ingestion-state.contract.json' with { type: 'json' };
import { ListingUnavailable, PermanentDocumentError, StateCorruptError } from './errors.js';
import { stableJson } from './formats.js';
import {
  HELD_BACK_REASONS,
  STATE_FIELDS,
  documentKey,
  emptyState,
  parseState,
  scopePrefix,
  serializeState,
  stateKey,
} from './state.js';
import type { SyncSource } from '../../contracts/runtime-constants.js';

type Json = Record<string, any>;
const GITLAB_SCOPE = 'meridian/handbook';
const clone = (value: unknown): Json => JSON.parse(JSON.stringify(value)) as Json;
const gitlab = (): Json => clone(contract.example);
const confluence = (): Json => clone(contract.confluenceExample);
const parseGitlab = (o: unknown) => parseState('gitlab', GITLAB_SCOPE, typeof o === 'string' ? o : JSON.stringify(o));
const parseConfluence = (o: unknown) => parseState('confluence', 'ENG', typeof o === 'string' ? o : JSON.stringify(o));

/** A GitLab state with `mutate` applied; the parser must refuse it with `StateCorruptError`. */
const corruptGitlab = (mutate: (s: Json) => void): void => {
  const s = gitlab();
  mutate(s);
  expect(() => parseGitlab(s)).toThrow(StateCorruptError);
};
const corruptConfluence = (mutate: (s: Json) => void): void => {
  const s = confluence();
  mutate(s);
  expect(() => parseConfluence(s)).toThrow(StateCorruptError);
};
const labelPages = (s: Json): Json => s.listing as Json;

describe('state file: contract and round trip', () => {
  it('the GitLab example of the contract parses and serialises byte for byte', () => {
    const text = stableJson(contract.example);
    expect(serializeState(parseGitlab(text))).toBe(text);
  });

  it('the Confluence example (saved labelPages listing) parses and serialises byte for byte', () => {
    const text = stableJson(contract.confluenceExample);
    expect(serializeState(parseConfluence(text))).toBe(text);
  });

  it('the contract field list and held-back reasons are those of state.ts, and both examples have every field', () => {
    expect(contract.fields).toEqual([...STATE_FIELDS]);
    expect(contract.heldBackReasons).toEqual([...HELD_BACK_REASONS]);
    expect(Object.keys(contract.example).sort()).toEqual([...contract.fields].sort());
    expect(Object.keys(contract.confluenceExample).sort()).toEqual([...contract.fields].sort());
  });

  it('equal states give equal bytes, whatever the key order of the input text', () => {
    const reordered = gitlab();
    const entries = Object.entries(reordered).reverse();
    const text = JSON.stringify(Object.fromEntries(entries));
    expect(serializeState(parseGitlab(text))).toBe(serializeState(parseGitlab(contract.example)));
  });

  it.each<[SyncSource, string]>([
    ['gitlab', GITLAB_SCOPE],
    ['confluence', 'ENG'],
  ])('the empty state of %s round-trips and has no owner mark, cursor, record or saved listing', (source, scope) => {
    const empty = emptyState(source, scope);
    expect(empty).toEqual({
      source,
      scope,
      ownerMark: null,
      cursor: null,
      docs: {},
      heldBack: {},
      failures: {},
      unreadable: null,
      refetch: [],
      inFlight: [],
      listing: null,
    });
    expect(parseState(source, scope, serializeState(empty))).toEqual(empty);
  });

  it('a saved Confluence listing in phase labelPages round-trips with its labelIds and labelled', () => {
    const state = parseConfluence(contract.confluenceExample);
    expect(state.listing).toMatchObject({
      stage: 'listing',
      phase: 'labelPages',
      labelIds: ['55', '56'],
      labelled: ['98002'],
    });
  });

  it.each([
    [
      'a saved GitLab tree walk',
      (s: Json) => {
        s.listing = {
          stage: 'listing',
          kind: 'inventory',
          target: s.cursor,
          phase: 'tree',
          next: 'p2',
          found: [['a.md', 'b1']],
        };
      },
    ],
    [
      'a saved GitLab tree walk at its first page',
      (s: Json) => {
        s.listing = { stage: 'listing', kind: 'inventory', target: s.cursor, phase: 'tree', next: null, found: [] };
      },
    ],
    [
      'no saved listing',
      (s: Json) => {
        s.listing = null;
      },
    ],
    [
      'a held-back record at a real version, a commit: version and a pending ref with a blob id',
      (s: Json) => {
        s.listing.pending = [
          { key: 'a.md', path: 'a.md', v: 'abc' },
          { key: 'b.md', path: 'b.md', v: null },
        ];
      },
    ],
    [
      'an unreadable record with no last good sync',
      (s: Json) => {
        s.unreadable = { reason: 'down', since: '2026-12-03T03:04:11Z', lastGoodSync: null };
      },
    ],
  ])('GitLab: %s round-trips', (_name, mutate) => {
    const s = gitlab();
    mutate(s);
    const text = stableJson(s);
    expect(serializeState(parseGitlab(text))).toBe(text);
  });

  it.each([
    ['pages', {}],
    ['label', { labelIds: ['55'] }],
  ])('Confluence: a saved listing in phase %s round-trips', (phase, extra) => {
    const s = confluence();
    s.listing = {
      stage: 'listing',
      kind: 'inventory',
      target: { spaceId: '12345' },
      phase,
      next: 'https://x/next',
      found: [['1', 2, 'T']],
      ...extra,
    };
    const text = stableJson(s);
    expect(serializeState(parseConfluence(text))).toBe(text);
  });

  it('Confluence: a fetching stage round-trips', () => {
    const s = confluence();
    s.listing = {
      stage: 'fetching',
      kind: 'inventory',
      target: { spaceId: '12345' },
      pending: [{ key: '98001.html', pageId: '98001', title: 'Onboarding', v: '4:0:1a2b3c4d' }],
    };
    const text = stableJson(s);
    expect(serializeState(parseConfluence(text))).toBe(text);
  });
});

describe('state file: the parser is strict', () => {
  it.each(['', 'not json', '{', '[]', 'null', '"text"', '42'])('garbage text %j is StateCorruptError', (text) => {
    expect(() => parseGitlab(text)).toThrow(StateCorruptError);
  });

  it.each([...STATE_FIELDS])('a missing field %s is StateCorruptError', (field) => {
    corruptGitlab((s) => {
      delete s[field];
    });
  });

  it('an extra field is StateCorruptError, at the top and in every nested record', () => {
    corruptGitlab((s) => {
      s.version = 1;
    });
    corruptGitlab((s) => {
      s.ownerMark.owner = 'x';
    });
    corruptGitlab((s) => {
      s.cursor.extra = 'x';
    });
    corruptGitlab((s) => {
      s.docs['README.md'].extra = 1;
    });
    corruptGitlab((s) => {
      s.docs['README.md'].body.extra = 1;
    });
    corruptGitlab((s) => {
      s.docs['README.md'].meta.extra = 1;
    });
    corruptGitlab((s) => {
      s.heldBack['notes/latin1.md'].extra = 1;
    });
    corruptGitlab((s) => {
      s.failures['docs/other.md'].extra = 1;
    });
    corruptGitlab((s) => {
      s.listing.extra = 1;
    });
    corruptGitlab((s) => {
      s.listing.target.extra = 1;
    });
    corruptGitlab((s) => {
      s.listing.pending[0].extra = 1;
    });
    corruptConfluence((s) => {
      s.unreadable.extra = 1;
    });
    corruptConfluence((s) => {
      labelPages(s).extra = 1;
    });
  });

  it('an absolute key, a key with .. or a malformed key is StateCorruptError in every key position (keys)', () => {
    for (const [field, key] of [
      ['docs', 'README.md'],
      ['heldBack', 'notes/latin1.md'],
      ['failures', 'docs/other.md'],
    ] as const) {
      for (const bad of ['/etc/passwd', '../other/a.md', 'a/../../b.md', 'a/./b.md', 'a//b.md', '', 'a/', '.', '..']) {
        corruptGitlab((s) => {
          const rec = s[field][key];
          delete s[field][key];
          s[field][bad] = rec;
        });
      }
    }
    corruptGitlab((s) => {
      s.refetch = ['/a.md'];
    });
    corruptGitlab((s) => {
      s.refetch = ['x/../../a.md'];
    });
    corruptGitlab((s) => {
      s.inFlight = ['/a.md'];
    });
    corruptGitlab((s) => {
      s.listing.pending[0].key = '/docs/new.md';
    });
    corruptGitlab((s) => {
      s.listing.pending[0].path = '/docs/new.md';
    });
    corruptGitlab((s) => {
      s.listing = {
        stage: 'listing',
        kind: 'inventory',
        target: s.cursor,
        phase: 'tree',
        next: null,
        found: [['/a.md', 'b1']],
      };
    });
    corruptGitlab((s) => {
      s.listing = {
        stage: 'listing',
        kind: 'inventory',
        target: s.cursor,
        phase: 'tree',
        next: null,
        found: [['../a.md', 'b1']],
      };
    });
  });

  it('a parse failure, a scope or source that differs from the arguments, and an invalid scope name', () => {
    // sets the error name and keeps the parse failure as the cause
    {
      try {
        parseGitlab('{');
        expect.unreachable();
      } catch (e) {
        expect((e as Error).name).toBe('StateCorruptError');
        expect((e as Error).cause).toBeInstanceOf(SyntaxError);
      }
    }
    // a scope or source that differs from the arguments is StateCorruptError
    {
      expect(() => parseState('gitlab', 'other/project', JSON.stringify(gitlab()))).toThrow(StateCorruptError);
      expect(() => parseState('confluence', GITLAB_SCOPE, JSON.stringify(gitlab()))).toThrow(StateCorruptError);
      corruptGitlab((s) => {
        s.scope = 'other/project';
      });
      corruptGitlab((s) => {
        s.source = 'confluence';
      });
    }
    // a scope that is not a valid scope name is refused with a RangeError
    {
      for (const bad of ['', '/a', 'a/', 'a/../b', 'a//b']) {
        expect(() => parseState('gitlab', bad, '{}')).toThrow(RangeError);
      }
    }
  });

  it('a wrong type, shape or source form is StateCorruptError (types)', () => {
    // a wrong type is StateCorruptError
    {
      corruptGitlab((s) => {
        s.scope = 7;
      });
      corruptGitlab((s) => {
        s.ownerMark = 'x';
      });
      corruptGitlab((s) => {
        s.ownerMark = [];
      });
      corruptGitlab((s) => {
        s.ownerMark.invocation = 7;
      });
      corruptGitlab((s) => {
        s.cursor = 'main';
      });
      corruptGitlab((s) => {
        s.docs = [];
      });
      corruptGitlab((s) => {
        s.docs = null;
      });
      corruptGitlab((s) => {
        s.docs['README.md'] = 'x';
      });
      corruptGitlab((s) => {
        s.docs['README.md'].body = 'x';
      });
      corruptGitlab((s) => {
        s.docs['README.md'].body.sha = 7;
      });
      corruptGitlab((s) => {
        s.docs['README.md'].body.etag = '';
      });
      corruptGitlab((s) => {
        s.docs['README.md'].meta.sha = '';
      });
      corruptGitlab((s) => {
        s.docs['README.md'].meta.etag = null;
      });
      corruptGitlab((s) => {
        s.refetch = 'a.md';
      });
      corruptGitlab((s) => {
        s.refetch = [1];
      });
      corruptGitlab((s) => {
        s.inFlight = {};
      });
      corruptGitlab((s) => {
        s.inFlight = [null];
      });
      corruptGitlab((s) => {
        s.listing = [];
      });
      corruptGitlab((s) => {
        s.listing.pending = {};
      });
      corruptGitlab((s) => {
        s.listing.pending = ['a.md'];
      });
      corruptGitlab((s) => {
        s.listing.pending[0].v = 7;
      });
      corruptGitlab((s) => {
        s.listing.kind = 'both';
      });
      corruptGitlab((s) => {
        s.listing.stage = 'done';
      });
      corruptConfluence((s) => {
        s.unreadable = 'x';
      });
      corruptConfluence((s) => {
        s.unreadable.reason = '';
      });
    }
    // an unknown held-back reason, a bad failure count and a bad time are StateCorruptError
    {
      corruptGitlab((s) => {
        s.heldBack['notes/latin1.md'].reason = 'over 1 MB';
      });
      for (const bad of [0, -1, 1.5, '2', null])
        corruptGitlab((s) => {
          s.failures['docs/other.md'].count = bad;
        });
      corruptGitlab((s) => {
        s.failures['docs/other.md'].run = '';
      });
      corruptGitlab((s) => {
        s.heldBack['notes/latin1.md'].run = '';
      });
      for (const bad of [
        '2026-12-03',
        '2026-12-03T03:21:12',
        '2026-12-03T03:21:12.500Z',
        '2026-12-03 03:21:12Z',
        7,
        null,
      ]) {
        corruptGitlab((s) => {
          s.ownerMark.expiresAt = bad;
        });
        corruptGitlab((s) => {
          s.heldBack['notes/latin1.md'].at = bad;
        });
      }
      corruptGitlab((s) => {
        s.ownerMark.invocation = '';
      });
      corruptConfluence((s) => {
        s.unreadable.since = 'yesterday';
      });
      corruptConfluence((s) => {
        s.unreadable.lastGoodSync = 'yesterday';
      });
      corruptConfluence((s) => {
        s.unreadable.lastGoodSync = '';
      });
    }
    // a cursor or a listing target of the other source form is StateCorruptError
    {
      corruptGitlab((s) => {
        s.cursor = { spaceId: '1' };
      });
      corruptGitlab((s) => {
        s.cursor.sha = '';
      });
      corruptGitlab((s) => {
        s.cursor.branch = '';
      });
      corruptGitlab((s) => {
        s.listing.target = { spaceId: '1' };
      });
      corruptConfluence((s) => {
        s.cursor = { branch: 'main', sha: 'abc' };
      });
      corruptConfluence((s) => {
        s.cursor.spaceId = '';
      });
      corruptConfluence((s) => {
        labelPages(s).target = { branch: 'main', sha: 'abc' };
      });
    }
    // a saved labelPages listing without label ids is StateCorruptError (the state saved after the labels were found)
    {
      corruptConfluence((s) => {
        delete labelPages(s).labelIds;
      });
      corruptConfluence((s) => {
        labelPages(s).labelIds = [];
      });
      corruptConfluence((s) => {
        labelPages(s).labelIds = [''];
      });
      corruptConfluence((s) => {
        labelPages(s).labelIds = null;
      });
      corruptConfluence((s) => {
        labelPages(s).labelIds = '55';
      });
      corruptConfluence((s) => {
        labelPages(s).labelIds = [55];
      });
      corruptConfluence((s) => {
        labelPages(s).labelId = '55';
      });
    }
    // a saved label phase holds the label ids found so far, possibly none
    {
      const label = (extra: Json) => (s: Json) => {
        s.listing = {
          stage: 'listing',
          kind: 'inventory',
          target: { spaceId: '1' },
          phase: 'label',
          next: null,
          found: [],
          ...extra,
        };
      };
      for (const labelIds of [[], ['55']]) {
        const s = confluence();
        label({ labelIds })(s);
        expect(parseConfluence(s).listing).toMatchObject({ phase: 'label', labelIds });
      }
      corruptConfluence(label({}));
      corruptConfluence(label({ labelIds: [''] }));
      corruptConfluence(label({ labelIds: [], labelled: [] }));
    }
    // a labelPages listing without labelled, or with a bad one, is StateCorruptError
    {
      corruptConfluence((s) => {
        delete labelPages(s).labelled;
      });
      corruptConfluence((s) => {
        labelPages(s).labelled = 'x';
      });
      corruptConfluence((s) => {
        labelPages(s).labelled = [''];
      });
    }
    // a Confluence listing field that does not belong to its phase is StateCorruptError
    {
      corruptConfluence((s) => {
        labelPages(s).phase = 'label';
      });
      corruptConfluence((s) => {
        labelPages(s).phase = 'tree';
      });
      corruptConfluence((s) => {
        labelPages(s).phase = 'other';
      });
      corruptConfluence((s) => {
        s.listing = { ...labelPages(s), phase: 'pages' };
      });
      corruptConfluence((s) => {
        delete labelPages(s).phase;
      });
      corruptConfluence((s) => {
        s.listing = {
          stage: 'listing',
          kind: 'inventory',
          target: { spaceId: '1' },
          phase: 'other',
          next: null,
          found: [],
        };
      });
    }
    // a Confluence found page or a listing cursor of the wrong form is StateCorruptError
    {
      corruptConfluence((s) => {
        labelPages(s).found = [['1', '4', 'T']];
      });
      corruptConfluence((s) => {
        labelPages(s).found = [['1', 1.5, 'T']];
      });
      corruptConfluence((s) => {
        labelPages(s).found = [['', 1, 'T']];
      });
      corruptConfluence((s) => {
        labelPages(s).found = [['1', 1, 7]];
      });
      corruptConfluence((s) => {
        labelPages(s).found = [['1', 1]];
      });
      corruptConfluence((s) => {
        labelPages(s).found = [['1', 1, 'T', 'extra']];
      });
      corruptConfluence((s) => {
        labelPages(s).found = 'x';
      });
      corruptConfluence((s) => {
        labelPages(s).next = '';
      });
      corruptConfluence((s) => {
        labelPages(s).next = 7;
      });
    }
    // a GitLab listing with a Confluence phase, or a tree entry of the wrong form, is StateCorruptError
    {
      const listing = (extra: Json) => (s: Json) => {
        s.listing = {
          stage: 'listing',
          kind: 'inventory',
          target: s.cursor,
          phase: 'tree',
          next: null,
          found: [],
          ...extra,
        };
      };
      corruptGitlab(listing({ phase: 'pages' }));
      corruptGitlab(listing({ found: [['a.md']] }));
      corruptGitlab(listing({ found: [['a.md', 'b1', 'c']] }));
      corruptGitlab(listing({ found: [[1, 'b1']] }));
      corruptGitlab(listing({ found: 'x' }));
      corruptGitlab(listing({ labelIds: ['55'] }));
    }
    // a pending ref of the other source form is StateCorruptError
    {
      corruptGitlab((s) => {
        s.listing.pending = [{ key: 'a.md', pageId: '1', v: null }];
      });
      corruptConfluence((s) => {
        s.listing = {
          stage: 'fetching',
          kind: 'inventory',
          target: { spaceId: '1' },
          pending: [{ key: '1.html', path: '1.html', v: 'x' }],
        };
      });
      corruptConfluence((s) => {
        s.listing = {
          stage: 'fetching',
          kind: 'inventory',
          target: { spaceId: '1' },
          pending: [{ key: '1.html', pageId: '', title: 'T', v: 'x' }],
        };
      });
    }
  });

  it('a missing, empty, null or malformed v is StateCorruptError, except a null v in a pending ref (versions)', () => {
    // an empty v is StateCorruptError in docs, heldBack, failures, a pending ref and the tree entries
    {
      corruptGitlab((s) => {
        s.docs['README.md'].v = '';
      });
      corruptGitlab((s) => {
        s.heldBack['notes/latin1.md'].v = '';
      });
      corruptGitlab((s) => {
        s.failures['docs/other.md'].v = '';
      });
      corruptGitlab((s) => {
        s.listing.pending[0].v = '';
      });
      corruptGitlab((s) => {
        s.listing = {
          stage: 'listing',
          kind: 'inventory',
          target: s.cursor,
          phase: 'tree',
          next: null,
          found: [['a.md', '']],
        };
      });
      corruptConfluence((s) => {
        s.docs['98001.html'].v = '';
      });
    }
    // a null v is StateCorruptError everywhere except in a pending ref
    {
      corruptGitlab((s) => {
        s.docs['README.md'].v = null;
      });
      corruptGitlab((s) => {
        s.heldBack['notes/latin1.md'].v = null;
      });
      corruptGitlab((s) => {
        s.failures['docs/other.md'].v = null;
      });
      expect(parseGitlab(contract.example).listing).toMatchObject({ pending: [{ v: null }] });
    }
    // a missing v is StateCorruptError
    {
      corruptGitlab((s) => {
        delete s.docs['README.md'].v;
      });
      corruptGitlab((s) => {
        delete s.heldBack['notes/latin1.md'].v;
      });
      corruptGitlab((s) => {
        delete s.failures['docs/other.md'].v;
      });
      corruptGitlab((s) => {
        delete s.listing.pending[0].v;
      });
    }
    // a commit: value with no sha is StateCorruptError
    {
      corruptGitlab((s) => {
        s.failures['docs/other.md'].v = 'commit:';
      });
    }
    // a pending Confluence ref holds the listed title, so a read without a title falls back to it
    {
      const fetching = (ref: Json) => (st: Json) => {
        st.listing = { stage: 'fetching', kind: 'inventory', target: { spaceId: '1' }, pending: [ref] };
      };
      const s = confluence();
      fetching({ key: '1.html', pageId: '1', title: '', v: '1:0:abcd' })(s);
      expect(parseConfluence(s).listing).toMatchObject({ pending: [{ title: '' }] });
      corruptConfluence(fetching({ key: '1.html', pageId: '1', v: '1:0:abcd' }));
      corruptConfluence(fetching({ key: '1.html', pageId: '1', title: 7, v: '1:0:abcd' }));
    }
  });
});

describe('state file: keys', () => {
  it('the state key URL-encodes the scope and sits outside every indexed prefix', () => {
    expect(stateKey('gitlab', GITLAB_SCOPE)).toBe('ingestion-state/gitlab/meridian%2Fhandbook.json');
    expect(stateKey('confluence', 'ENG')).toBe('ingestion-state/confluence/ENG.json');
    expect(stateKey('confluence', '~jdoe')).toBe('ingestion-state/confluence/~jdoe.json');
  });

  it('the scope prefix is source/scope/', () => {
    expect(scopePrefix('gitlab', GITLAB_SCOPE)).toBe('gitlab/meridian/handbook/');
    expect(scopePrefix('gitlab', 'a/b/c')).toBe('gitlab/a/b/c/');
    expect(scopePrefix('confluence', 'ENG')).toBe('confluence/ENG/');
  });

  it.each<[SyncSource, string, string, string]>([
    ['gitlab', GITLAB_SCOPE, 'README.md', 'gitlab/meridian/handbook/README.md'],
    ['gitlab', GITLAB_SCOPE, 'docs/deep/guide.md', 'gitlab/meridian/handbook/docs/deep/guide.md'],
    ['gitlab', 'a/b/c', 'x.md', 'gitlab/a/b/c/x.md'],
    ['confluence', 'ENG', '98001.html', 'confluence/ENG/98001.html'],
    ['confluence', '~jdoe', '5.html', 'confluence/~jdoe/5.html'],
  ])('documentKey: %s %s %s', (source, scope, relative, object) => {
    expect(documentKey(source, scope, relative)).toBe(object);
  });

  it('documentKey refuses a relative key that leaves the scope', () => {
    expect(() => documentKey('gitlab', GITLAB_SCOPE, '/x.md')).toThrow(RangeError);
    expect(() => documentKey('gitlab', GITLAB_SCOPE, '../x.md')).toThrow(RangeError);
  });

  it('an invalid scope name is a RangeError in every key function', () => {
    for (const bad of ['', '/a', 'a/', 'a/../b', 'a//b', '.']) {
      expect(() => stateKey('gitlab', bad)).toThrow(RangeError);
      expect(() => scopePrefix('gitlab', bad)).toThrow(RangeError);
      expect(() => emptyState('gitlab', bad)).toThrow(RangeError);
    }
  });
});

describe('errors of the scope state design', () => {
  it('each class sets its name', () => {
    expect(new StateCorruptError('x').name).toBe('StateCorruptError');
    expect(new ListingUnavailable('down').name).toBe('ListingUnavailable');
    expect(new ListingUnavailable('down').reason).toBe('down');
    const permanent = new PermanentDocumentError('a/b', 'x.md', 'blob1');
    expect(permanent.name).toBe('PermanentDocumentError');
    expect([permanent.version, permanent.message]).toEqual(['blob1', 'a/b/x.md: not UTF-8']);
  });
});
