// Twin of test_contract.py. `contracts/sync-protocol.contract.json`: the TypeScript side agrees with the shared
// protocol (D-265). ImportSource builds the indexing request natively; the infra tests check that side.
import { describe, expect, it } from 'vitest';
import { NAME_LIMIT, REQUEST_KEYS, parseIndexRequest } from '../core/index-request.js';
import { IMPORT_PREFIX, INDEX_PREFIX } from '../core/source-record.js';
import { SYNC_PROTOCOL as PROTOCOL } from './support/fake-control.js';

describe('contract', () => {
  it('the indexing request has exactly the contract keys', () => {
    const request = PROTOCOL.indexRequest;
    expect(Object.keys(request.example).sort()).toEqual([...request.keys].sort());
    expect([...REQUEST_KEYS].sort()).toEqual([...request.keys].sort());
    expect(parseIndexRequest(request.example)).toEqual(request.example);
  });

  it('the owner prefixes are the contract ones', () => {
    const { owners } = PROTOCOL;
    expect([IMPORT_PREFIX, INDEX_PREFIX]).toEqual([owners.importPrefix, owners.indexPrefix]);
    expect(IMPORT_PREFIX.length + NAME_LIMIT).toBeLessThanOrEqual(owners.maxLength);
  });

  it('no batch plan remains', () => {
    const removed = ['plan', 'actions', 'batchResultMaxBytes', 'completion'];
    expect(removed.filter((key) => key in PROTOCOL)).toEqual([]);
  });
});
