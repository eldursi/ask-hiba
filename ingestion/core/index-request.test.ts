// `contracts/sync-protocol.contract.json`: the TypeScript side agrees with the shared
// protocol (D-265). ImportSource builds the indexing request natively; the infra tests check that side.
import { describe, expect, it } from 'vitest';
import { NAME_LIMIT } from './index-request.js';
import { IMPORT_PREFIX, INDEX_PREFIX } from './source-record.js';
import { SYNC_PROTOCOL as PROTOCOL } from '../tests/support/fake-control.js';

describe('contract', () => {
  it('the owner prefixes are the contract ones', () => {
    const { owners } = PROTOCOL;
    expect([IMPORT_PREFIX, INDEX_PREFIX]).toEqual([owners.importPrefix, owners.indexPrefix]);
    expect(IMPORT_PREFIX.length + NAME_LIMIT).toBeLessThanOrEqual(owners.maxLength);
  });
});
