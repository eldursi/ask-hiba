// Whole listings for client tests only. Production adapters save each page's cursor in the state file.
import type { ConfluenceSource, ListedPage, PageSummary } from '../../core/confluence-source.js';
import type { GitLabFile, GitLabSource, ProjectHead } from '../../core/gitlab-source.js';

export const gitlabFiles = async (source: GitLabSource, project: string, head: ProjectHead): Promise<GitLabFile[]> => {
  const files: GitLabFile[] = [];
  let next = '1';
  do {
    const [batch, following] = await source.listTreePage(project, head.sha, next);
    files.push(
      ...batch.map(({ path, blobId }) => ({
        repo: project,
        path,
        blobId,
        ref: head.branch,
        webUrl: head.webUrl,
        commit: head.sha,
      })),
    );
    next = following;
  } while (next);
  return files;
};

export const confluencePages = async (
  source: ConfluenceSource,
  space: string,
  spaceId: string,
): Promise<PageSummary[]> => {
  const pages: ListedPage[] = [];
  let next: string | null = null;
  do {
    const [batch, following] = await source.listSpacePage(space, spaceId, next);
    pages.push(...batch);
    next = following;
  } while (next !== null);
  const labels: string[] = [];
  do {
    const batch = await source.findDeprecatedLabel(space, spaceId, next);
    labels.push(...batch.labelIds);
    next = batch.next;
  } while (next !== null);
  const deprecated = new Set<string>();
  for (const label of labels) {
    do {
      const batch = await source.labelPagesPage(label, spaceId, next);
      for (const id of batch.pageIds) deprecated.add(id);
      next = batch.next;
    } while (next !== null);
  }
  return pages.map((page) => ({ ...page, deprecated: deprecated.has(page.pageId) }));
};
