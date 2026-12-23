// The temp folder that `ingestionFunction` stages the bundled files in (infra/constructs/ingestion-function.ts).
import { describe, it, expect, vi } from 'vitest';
import { mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { App } from 'aws-cdk-lib';
import { Code } from 'aws-cdk-lib/aws-lambda';
import { buildIngestionStack } from '../ingestion-stack.js';
import { TEST_EMBEDDING_MODEL_ARN } from '../../tests/support/test-app.js';
import { outdirs, synth } from '../../tests/support/bundled-synth.js';

// The bundled files go through a temp folder (`ingestionFunction`), and `afterBundling` copies them. CDK bundles
// inside the Lambda constructor, so the folder is dead after that call and must be removed, also when the bundling fails.
describe('the temp folder of the bundled files does not outlive the synth', () => {
  const staged = (root: string) => readdirSync(root).filter((n) => n.startsWith('ask-hiba-ingestion-bundle-')).length;

  it('leaves no ask-hiba-ingestion-bundle folder after a synth', () => {
    const root = mkdtempSync(join(tmpdir(), 'ask-hiba-m2-'));
    outdirs.push(root);
    const previous = process.env.TMPDIR;
    process.env.TMPDIR = root; // os.tmpdir() reads TMPDIR on each call
    try {
      synth({ gitlabProjects: 'team/a', confluenceSpaces: 'ENG' });
      expect(staged(root)).toBe(0);
    } finally {
      if (previous === undefined) delete process.env.TMPDIR;
      else process.env.TMPDIR = previous;
    }
  });

  it('removes the folder when the Lambda constructor throws', () => {
    const root = mkdtempSync(join(tmpdir(), 'ask-hiba-m2-'));
    outdirs.push(root);
    const previous = process.env.TMPDIR;
    process.env.TMPDIR = root;
    try {
      // Code.fromAsset runs while the Lambda is built, after the folder is written.
      const spy = vi.spyOn(Code, 'fromAsset').mockImplementation(() => {
        throw new Error('staging failed');
      });
      try {
        const app = new App({
          outdir: mkdtempSync(join(root, 'out-')),
          context: { embeddingModelArn: TEST_EMBEDDING_MODEL_ARN, gitlabProjects: 'team/a', confluenceSpaces: 'ENG' },
        });
        expect(() => buildIngestionStack(app, false)).toThrow('staging failed');
      } finally {
        spy.mockRestore();
      }
      expect(staged(root)).toBe(0);
    } finally {
      if (previous === undefined) delete process.env.TMPDIR;
      else process.env.TMPDIR = previous;
    }
  });
});
