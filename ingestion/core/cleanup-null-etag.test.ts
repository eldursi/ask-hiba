// A cleanup that does not know the ETag of the state file writes or deletes nothing unconditionally. An owner mark
// write that answers with no ETag leaves the scope deferred: its corpus objects stay and its state file stays,
// so another run's state is never overwritten or deleted without its `If-Match`.
import { describe, expect, it } from 'vitest';
import { CorpusStore } from '../aws/corpus-store.js';
import { StateStore } from '../aws/state-store.js';
import { cleanupByPrefix, type CleanupStatePort } from './cleanup-by-prefix.js';
import { emptyState, serializeState, stateKey } from './state.js';
import { FakeS3, md5Etag } from '../tests/support/fake-s3.js';
import type { SyncSource } from '../../contracts/runtime-constants.js';

const NOW = new Date('2026-12-03T03:00:00Z');

describe('cleanup with an unknown ETag', () => {
  it.each([[null], [undefined]])(
    'a write answered with ETag %s: the scope is deferred, nothing is deleted, the state file stays',
    async (missing) => {
      const s3 = new FakeS3();
      const stateBody = new TextEncoder().encode(serializeState(emptyState('gitlab', 'g/removed')));
      s3.objects.set(stateKey('gitlab', 'g/removed'), { body: stateBody, etag: md5Etag(stateBody) });
      s3.objects.set('gitlab/g/removed/a.md', { body: new Uint8Array([1]), etag: '"x"' });
      const real = new StateStore(s3, 'corpus');
      const deleteCalls: (string | null)[] = [];
      const states: CleanupStatePort = {
        read: (source: SyncSource, scope: string) => real.read(source, scope),
        write: async (source: SyncSource, scope: string, body: string, etag: string | null) => {
          await real.write(source, scope, body, etag);
          return missing as unknown as string; // the write landed, but its answer has no ETag
        },
        listStateFiles: (source: SyncSource) => real.listStateFiles(source),
        deleteIfMatch: async (source: SyncSource, scope: string, etag: string) => {
          deleteCalls.push(etag);
          return real.deleteIfMatch(source, scope, etag);
        },
      };
      const result = await cleanupByPrefix({
        source: 'gitlab',
        owner: 'import#run-1',
        allowlist: ['g/kept'],
        states,
        corpus: new CorpusStore(s3, 'corpus'),
        assertOwner: async () => {},
        clock: () => NOW,
        remainingMs: () => 120_000,
        shouldStop: () => false,
        log: { info: () => {}, error: () => {} },
      });
      expect(result).toEqual({ status: 'done', deferred: 1 });
      expect(deleteCalls).toEqual([]);
      expect(s3.deletes.filter((d) => d.IfMatch === undefined)).toEqual([]);
      expect(s3.deleteBatches).toEqual([]);
      expect(s3.objects.has('gitlab/g/removed/a.md')).toBe(true);
      expect(s3.objects.has(stateKey('gitlab', 'g/removed'))).toBe(true);
    },
  );
});
