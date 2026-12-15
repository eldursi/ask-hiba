// The read result carries the blob id the adapter stores as the change token.
import { describe, expect, it } from 'vitest';
import { GitLabHttpSource } from '../sources/gitlab-client.js';
import type { GitLabFile } from '../core/gitlab-source.js';
import { noWaitRetry } from './support/fake-http.js';
import { GitLabApi } from './support/gitlab-api.js';

const PROJECT = 'team/repo';
const sourceFor = (api: GitLabApi): GitLabHttpSource =>
  new GitLabHttpSource({ baseUrl: 'https://gitlab.example.com', token: 't', allowedProjects: [PROJECT], retry: noWaitRetry(), fetch: api.fetch });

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
