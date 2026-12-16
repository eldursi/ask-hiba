// The importer allowlists ship as JSON files in the Lambda package, written at synth time:
// Lambda env vars are capped at 4 KB in total, and 960 GitLab project paths join to about 47 KB.
// A company-size list synthesizes, stays out of the environment, and lands in the bundle next to `index.js`
// (ADR-0025). These tests bundle for real (esbuild), so they set `aws:cdk:bundling-stacks`; the other
// synth tests skip bundling (tests/support/test-app.ts). The cleanup function's list: cleanup-source-construct.test.ts.
import { describe, it, expect } from 'vitest';
import { readdirSync } from 'node:fs';
import { Template } from 'aws-cdk-lib/assertions';
import { ALLOWED_PROJECTS_FILE, ALLOWED_SPACES_FILE } from '../../contracts/runtime-constants.js';
import jsonata from 'jsonata';
import { definitions, simulate, type TaskCall } from '../../tests/support/asl-simulator.js';
import { coldStart, IMPORT_ENV, projects, spaces, synth } from '../../tests/support/bundled-synth.js';

describe('importer allowlists are bundled files, not env vars (D-121)', () => {
  const { bySource, bundleDir, bundleFile } = synth({ gitlabProjects: projects.join(','), confluenceSpaces: spaces.join(',') });
  const gitlab = bySource('gitlab');
  const confluence = bySource('confluence');

  it('synthesises a 960-project list and a 127-space list', () => {
    expect(gitlab).toBeDefined();
    expect(confluence).toBeDefined();
  });

  it('keeps the lists out of the Lambda environment, which stays far below 4 KB', () => {
    for (const fn of [gitlab, confluence]) {
      const vars = fn.Properties.Environment.Variables as Record<string, unknown>;
      expect(Object.keys(vars)).not.toContain('ALLOWED_PROJECTS');
      expect(Object.keys(vars)).not.toContain('CONFLUENCE_SPACES');
      expect(JSON.stringify(vars)).not.toContain('project-0959');
      expect(JSON.stringify(vars)).not.toContain('~personal');
      expect(JSON.stringify(vars).length).toBeLessThan(4096);
    }
  });

  it('puts the exact project list in allowed-projects.json inside the GitLab bundle', () => {
    expect(JSON.parse(bundleFile(gitlab, 'allowed-projects.json')!)).toEqual(projects);
  });

  it('puts the exact space list in allowed-spaces.json inside the Confluence bundle', () => {
    expect(JSON.parse(bundleFile(confluence, 'allowed-spaces.json')!)).toEqual(spaces);
  });

  it('gives each importer only its own list', () => {
    expect(bundleFile(gitlab, 'allowed-spaces.json')).toBeUndefined();
    expect(bundleFile(confluence, 'allowed-projects.json')).toBeUndefined();
  });

  it('ships 1 bundled `index.js` next to the list, so the loader finds the file at LAMBDA_TASK_ROOT', () => {
    expect(readdirSync(bundleDir(gitlab)).sort()).toEqual(['allowed-projects.json', 'index.js']);
    expect(readdirSync(bundleDir(confluence)).sort()).toEqual(['allowed-spaces.json', 'index.js']);
    expect(bundleFile(gitlab, 'index.js')).toContain('is missing from the deployment package');
  });

  it('bundles with the AWS SDK and keeps names, so an ops email shows `LockLost` and not a minified name', () => {
    const code = bundleFile(gitlab, 'index.js')!;
    expect(code).toContain('@aws-sdk/client-s3'); // a bundled SDK keeps its package banner comments
    expect(code).toContain('__name('); // esbuild --keep-names
    expect(code).toContain('LockLost');
  });

  it('changes the bundle hash when the list changes, so a list change redeploys the function', () => {
    const other = synth({ gitlabProjects: [...projects, 'company/extra'].join(','), confluenceSpaces: spaces.join(',') });
    const changed = other.bySource('gitlab');
    expect(changed.Properties.Code.S3Key).not.toBe(gitlab.Properties.Code.S3Key);
  });

  it('ships no sync protocol contract: the scope worker reads no batch plan', () => {
    for (const fn of [gitlab, confluence]) expect(bundleFile(fn, 'sync-protocol.contract.json')).toBeUndefined();
  });

  it('uses the file names that the handler configs read', () => {
    expect(bundleFile(gitlab, ALLOWED_PROJECTS_FILE)).toBeDefined();
    expect(bundleFile(confluence, ALLOWED_SPACES_FILE)).toBeDefined();
  });

  // ADR-0010 trust boundary: no list, no import. The bundled code, run with its list removed or emptied, fails
  // on the first call with a `ConfigError` naming the file, before any AWS or HTTP call.
  describe('a missing or empty list fails at cold start', () => {
    it.each([
      ['gitlab', 'allowed-projects.json', null, 'is missing from the deployment package'],
      ['gitlab', 'allowed-projects.json', '[]', 'is empty'],
      ['gitlab', 'allowed-projects.json', '["a/b", ""]', 'must contain only non-empty strings'],
      ['confluence', 'allowed-spaces.json', null, 'is missing from the deployment package'],
      ['confluence', 'allowed-spaces.json', '[]', 'is empty'],
    ] as const)('%s importer, %s %j: %s', (source, file, listText, message) => {
      const fn = source === 'gitlab' ? gitlab : confluence;
      const run = coldStart(bundleDir(fn), file, listText, IMPORT_ENV);
      expect(run.out).toContain('ConfigError');
      expect(run.out).toContain(file);
      expect(run.out).toContain(message);
      expect(run.status).toBe(3);
    });
  });

  it('drops blank and repeated entries, keeping the first position', () => {
    const s = synth({ gitlabProjects: 'team/b, team/a ,team/b,,', confluenceSpaces: 'ENG' });
    expect(JSON.parse(s.bundleFile(s.bySource('gitlab'), 'allowed-projects.json')!)).toEqual(['team/b', 'team/a']);
  });
});

// 960 projects fit because each project is its own Standard child execution of a Distributed Map
// (its own history); the parent's history does not grow with the allowlist. Concurrency 5: Step Functions starts the
// next project whenever 1 of the 5 child executions ends. No batching and no custom scheduling in the definition.
describe('ImportSource with 960 projects at concurrency 5 (Distributed Map)', () => {
  const { template } = synth({
    gitlabProjects: projects.join(','), confluenceSpaces: spaces.join(','), sourceImport: JSON.stringify({ gitlab: { concurrency: 5, requestsPerMinute: 250 } }), // 2 requests per document
  });
  const def = Object.entries(definitions(Template.fromJSON(template))).find(([id]) => id.startsWith('ImportSource'))![1];

  // SelectSource holds each source's configuration in its Output expression; evaluate it per source.
  const select = (source: string) => {
    const output = String(def.States.SelectSource!.Output);
    return jsonata(output.slice(2, -2)).evaluate({}, { states: { input: { source } } }) as Record<string, unknown>;
  };

  it('configures 1 Map item per project, Standard child executions and MaxConcurrency 5 from the source configuration', () => {
    expect(select('gitlab')).toMatchObject({ concurrency: 5, projectsOrSpaces: projects });
    expect(select('confluence')).toMatchObject({ concurrency: 1, projectsOrSpaces: spaces });
    const map = def.States.ImportProjectsOrSpaces!;
    expect(map.ItemProcessor!.ProcessorConfig).toEqual({ Mode: 'DISTRIBUTED', ExecutionType: 'STANDARD' });
    expect(map.MaxConcurrency).toBe('{% $states.input.concurrency %}');
    expect(Object.keys(map)).not.toContain('ItemBatcher');
  });

  it('gives every project exactly 1 child execution and sends 1 indexing request', () => {
    const r = simulate(def, (call: TaskCall) => {
      if (call.state === 'AcquireImport') return { Payload: { acquired: true } };
      if (call.state === 'ImportBatch') return { Payload: { status: 'complete', partial: false } };
      if (call.state === 'CleanupRemovedContent') return { Payload: { status: 'done', deferred: 0 } };
      return {};
    }, { input: { source: 'gitlab' }, maxSteps: 100_000 });
    const items = r.calls.filter((c) => c.state === 'ImportBatch').map((c) => (c.input as { Payload: { projectOrSpace: string } }).Payload.projectOrSpace);
    expect(items).toHaveLength(960);
    expect(new Set(items)).toEqual(new Set(projects));
    expect(r.end.state).toBe('RequestSent');
    expect(r.calls.filter((c) => c.state === 'SendIndexRequest')).toHaveLength(1);
  });
});
