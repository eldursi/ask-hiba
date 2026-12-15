// The 1 owner check of the importer and the cleanup. A review found
// that the shared check took the time before the lock read; the 2 old copies took it after.
import { describe, expect, it } from 'vitest';
import { assertOwner } from '../core/source-lock-port.js';

const OWNER = 'import#2026-12-03T03:00:00Z-aaaa';

describe('assertOwner', () => {
  it('checks the expiry against the time after the lock read, so a lock that expires during the read is lost', async () => {
    let now = new Date('2026-12-03T02:59:59Z');
    const lock = {
      holder: async () => {
        now = new Date('2026-12-03T03:00:01Z'); // the read takes 2 s and ends after the expiry
        return { lockOwner: OWNER, lockExpiresAt: '2026-12-03T03:00:00Z' };
      },
    };
    await expect(assertOwner(lock, 'gitlab', OWNER, () => now)).rejects.toMatchObject({ name: 'LockLost' });
  });

  it('accepts a held lock that is still valid after the read', async () => {
    const lock = { holder: async () => ({ lockOwner: OWNER, lockExpiresAt: '2026-12-03T03:00:00Z' }) };
    await expect(assertOwner(lock, 'gitlab', OWNER, () => new Date('2026-12-03T02:59:59Z'))).resolves.toBeUndefined();
  });
});
