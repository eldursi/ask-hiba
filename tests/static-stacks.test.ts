// The optional docs stack (RagDocsStack) is added only by an explicit context flag,
// never by the presence of a build folder. A stray `site/` must not change what
// `cdk synth` produces. No synth contains a CloudFront chat stack (RagWebStack).
import { describe, it, expect, afterEach } from 'vitest';
import { Stack } from 'aws-cdk-lib';
import { mkdirSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { buildApp } from '../infra/app.js';
import { NO_BUNDLING, TEST_EMBEDDING_MODEL_ARN, testOutdir } from './support/test-app.js';
import { DOCS_SITE_PATH } from '../infra/docs-stack.js';

const names = (context?: Record<string, unknown>) =>
  buildApp({ ...NO_BUNDLING, embeddingModelArn: TEST_EMBEDDING_MODEL_ARN, ...context }, testOutdir())
    .node.children.filter((c): c is Stack => Stack.isStack(c))
    .map((s) => s.stackName)
    .sort();

const created: string[] = [];
const fakeBuild = (dir: string) => {
  if (existsSync(dir)) return; // never touch a real build folder
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'index.html'), '<html></html>');
  created.push(dir);
};
afterEach(() => {
  while (created.length) rmSync(created.pop()!, { recursive: true, force: true });
});

describe('the optional docs stack needs an explicit context flag', () => {
  it('synth is identical whether or not the build folders exist', () => {
    const without = names();
    fakeBuild(DOCS_SITE_PATH);
    expect(names()).toEqual(without);
    expect(without).not.toContain('RagDocsStack');
    expect(without).not.toContain('RagWebStack');
  });

  it('docsStack=true adds RagDocsStack only', () => {
    fakeBuild(DOCS_SITE_PATH);
    const n = names({ docsStack: 'true' });
    expect(n).toContain('RagDocsStack');
    expect(n).not.toContain('RagWebStack');
  });

  it('a flag with no build folder fails with a clear message, not a silent skip', () => {
    if (existsSync(DOCS_SITE_PATH)) return; // a real build exists here; nothing to prove
    expect(() => names({ docsStack: 'true' })).toThrow(/docsStack.*site/);
  });
});

// The app builds the 2 target stacks, plus RagDocsStack with `--context docsStack=true`.
describe('only the target stacks synthesize', () => {
  it('a plain synth has only the 2 target stacks', () => {
    expect(names()).toEqual(['RagIngestionStack', 'RagRetrievalStack']);
  });

  it('docsStack=true adds exactly RagDocsStack', () => {
    fakeBuild(DOCS_SITE_PATH);
    expect(names({ docsStack: 'true' })).toEqual(['RagDocsStack', 'RagIngestionStack', 'RagRetrievalStack']);
  });
});
