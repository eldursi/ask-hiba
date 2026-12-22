// The cleanup checks the source lock again after the last batch, before it deletes the state file: a lock lost
// after the objects went leaves the state file (with the cleanup's owner mark) in place, so the next call finishes.
import { describe, expect, it } from 'vitest';
import { CorpusStore } from '../aws/corpus-store.js';
import { StateStore } from '../aws/state-store.js';
import { cleanupByPrefix } from './cleanup-by-prefix.js';
import { LockLost } from './source-record.js';
import { emptyState, serializeState, stateKey } from './state.js';
import { FakeS3, md5Etag } from '../tests/support/fake-s3.js';

describe('cleanup: the lock check before the state file delete', () => {
  it('a lock lost after the objects are deleted: LockLost, no state file delete, the owner mark stays', async () => {
    const s3 = new FakeS3();
    const stateBody = new TextEncoder().encode(serializeState(emptyState('gitlab', 'g/removed')));
    s3.objects.set(stateKey('gitlab', 'g/removed'), { body: stateBody, etag: md5Etag(stateBody) });
    for (const name of ['a.md', 'b.md'])
      s3.objects.set(`gitlab/g/removed/${name}`, { body: new Uint8Array([1]), etag: '"x"' });
    let checks = 0;
    const lostAfterObjects = async (): Promise<void> => {
      checks += 1;
      // 1: owner mark write, 2: the batch delete, 3: before the state file delete.
      if (checks === 3) throw new LockLost('lock#gitlab changed hands');
    };
    await expect(
      cleanupByPrefix({
        source: 'gitlab',
        owner: 'import#run-1',
        allowlist: ['g/kept'],
        states: new StateStore(s3, 'corpus'),
        corpus: new CorpusStore(s3, 'corpus'),
        assertOwner: lostAfterObjects,
        clock: () => new Date('2026-12-03T03:00:00Z'),
        remainingMs: () => 120_000,
        shouldStop: () => false,
        log: { info: () => {}, error: () => {} },
      }),
    ).rejects.toBeInstanceOf(LockLost);
    expect(checks).toBe(3);
    expect([...s3.objects.keys()].filter((k) => k.startsWith('gitlab/g/removed/'))).toEqual([]);
    expect(s3.deletes).toEqual([]);
    expect(s3.objects.has(stateKey('gitlab', 'g/removed'))).toBe(true);
    expect(
      JSON.parse(new TextDecoder().decode(s3.objects.get(stateKey('gitlab', 'g/removed'))!.body)).ownerMark,
    ).toMatchObject({ invocation: 'cleanup:import#run-1' });
  });
});
