// The read result carries the blob id the adapter stores as the change token.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GitLabHttpSource } from './gitlab-client.js';
import type { GitLabFile } from '../core/gitlab-source.js';
import { noWaitRetry } from '../tests/support/fake-http.js';
import { GitLabApi } from '../tests/support/gitlab-api.js';

const PROJECT = 'team/repo';
afterEach(() => vi.unstubAllGlobals());

const sourceFor = (api: GitLabApi): GitLabHttpSource => {
  vi.stubGlobal('fetch', api.fetch);
  return new GitLabHttpSource({ baseUrl: 'https://gitlab.example.com', token: 't', retry: noWaitRetry() });
};

describe('GitLab readFile blob id', () => {
  it('returns the blob id of the bytes it read, not the listed one', async () => {
    const api = new GitLabApi({ [PROJECT]: { 'a.md': { blobId: 'read-id', raw: '# a' } } });
    const file: GitLabFile = { repo: PROJECT, path: 'a.md', blobId: 'listed-id', ref: 'main', webUrl: '', commit: 'c' };
    expect((await sourceFor(api).readFile(file))?.blobId).toBe('read-id');
  });

  it('a compare ref has no listed blob id: the read still returns one', async () => {
    const api = new GitLabApi({ [PROJECT]: { 'a.md': { blobId: 'read-id', raw: '# a' } } });
    const file: GitLabFile = { repo: PROJECT, path: 'a.md', blobId: '', ref: 'main', webUrl: '', commit: 'c' };
    expect((await sourceFor(api).readFile(file))?.blobId).toBe('read-id');
  });
});
