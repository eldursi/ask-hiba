// Deleted features stay deleted: re-adding one starts from a new ticket and decision. Each entry
// scans live code for the feature's identifiers. History (docs, ADRs) is not scanned. Where an entry skips `*.test.ts`,
// the tests next to the code in `infra/` may name the removed keys to prove them gone.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { repoPath, walkFiles } from './support/repo.js';

const SELF = repoPath('tests/removed-features.test.ts');
const REMOVED: { feature: string; roots: string[]; files: RegExp; pattern: RegExp }[] = [
  {
    // The Jira live tier. The `jira-key` identifier kind is not part of it and stays.
    feature: 'Jira live tier',
    roots: ['src', 'infra', 'tests', 'contracts', 'eval', 'scripts', 'frontend/packages'],
    files: /\.(ts|tsx|mjs|js|py|json|html|md)$/,
    pattern: /LiveDataPort|JiraLiveData|NoopLiveData|FakeLiveData|liveDegraded|['"`]live\/|JIRA_/,
  },
  {
    // Attachment capture and Bedrock Data Automation extraction. Confluence macros that
    // render as an `[attachment: name]` placeholder are not part of it.
    feature: 'attachment extraction',
    roots: ['src', 'infra', 'tests', 'ingestion', 'contracts', 'eval', 'scripts', 'deployment'],
    files: /\.(ts|tsx|mjs|js|py|json|txt|md|yml|yaml)$/,
    pattern: new RegExp([
      'attachment_extract', 'attachment-extract', 'AttachmentExtract', 'captureAttachments', 'capture_attachments',
      'CAPTURE_ATTACHMENTS', 'confluence-attachments', 'bda-output', 'bdaProfile', '\\bBDA_', '\\bBDA\\b',
      'ConfluenceAttachment', 'list_attachments', 'download_attachment', 'ATTACHMENT_PREFIX', 'CAPTURED_MEDIA_TYPES',
      'attachments_written', 'skipped_attachments',
    ].join('|')),
  },
  {
    // The IP allowlist: a context key nobody reads would let an Owner believe the API is gated.
    feature: 'IP allowlist',
    roots: ['infra', 'src', 'scripts', 'deployment'],
    files: /^(?!.*\.test\.ts$).*\.(ts|mjs|js|json|sh|html)$/,
    pattern: /allowedCidrs|ALLOWED_CIDRS|NotIpAddress|aws:SourceIp/,
  },
  {
    // The RetrieveAndGenerate rollback answer path, its switch, its prompt file and its query
    // decomposition. Converse is the 1 answer path. Tests may name the removed keys to prove them gone.
    feature: 'RetrieveAndGenerate rollback',
    roots: ['src', 'infra', 'contracts', 'scripts', 'deployment'],
    files: /^(?!.*\.test\.ts$).*\.(ts|mjs|js|json|sh|txt)$/,
    pattern: /RetrieveAndGenerate|S3VectorsRetrieval|s3-vectors-retrieval|GENERATION_PATH|generationPath|GenerationPath|QUERY_DECOMPOSITION|queryDecomposition|generation-prompt/,
  },
  {
    // The Lambda feedback notifier and its daily cap. An EventBridge Pipe sends the thumbs-down email.
    feature: 'feedback notifier Lambda and daily cap',
    roots: ['src', 'infra', 'contracts', 'scripts'],
    files: /^(?!.*\.test\.ts$).*\.(ts|mjs|js|json|sh)$/,
    pattern: /FeedbackNotifyFn|NotifyCap|notify-cap|NOTIFY_CAP|FEEDBACK_NOTIFY_DAILY_MAX|SnsOpsNotifier|notifyThumbsDown|@aws-sdk\/client-sns|MAX_ATTEMPTS_FOR_AUDIT_AND_NOTIFY/,
  },
];

describe('removed features stay removed', () => {
  it.each(REMOVED)('$feature: no identifier in live code', ({ roots, files, pattern }) => {
    const hits: string[] = [];
    for (const root of roots) {
      for (const file of walkFiles(repoPath(root), (name) => files.test(name))) {
        if (file === SELF) continue;
        readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
          if (pattern.test(line)) hits.push(`${file}:${i + 1}`);
        });
      }
    }
    expect(hits).toEqual([]);
  });
});
