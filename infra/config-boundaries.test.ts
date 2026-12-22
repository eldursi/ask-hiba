// Bundle inputs expose transitive runtime imports; source text cannot establish this boundary.
import { build } from 'esbuild';
import { describe, expect, it } from 'vitest';

const inputsOf = async (entry: string): Promise<string[]> => {
  const result = await build({
    entryPoints: [entry],
    bundle: true,
    platform: 'node',
    format: 'esm',
    write: false,
    metafile: true,
  });
  return Object.keys(result.metafile!.inputs);
};

describe('configuration runtime dependencies', () => {
  it('validates production configuration without loading CDK', async () => {
    const inputs = await inputsOf('infra/deployment-config.ts');
    expect(inputs.filter((path) => path.includes('aws-cdk-lib/'))).toEqual([]);
  });

  it('bundles the Budget watcher without deployment configuration or CLI tools', async () => {
    const inputs = await inputsOf('infra/lambdas/budget-watcher/index.ts');
    expect(inputs.filter((path) => path === 'infra/config.ts' || path === 'infra/model-region-check.ts')).toEqual([]);
  });
});
