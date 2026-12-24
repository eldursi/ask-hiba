// The sync, question and ops players (docs/javascripts/players.js) show state names, key names and conditions as
// code. Each must exist in the synthesized templates or in the code constants, so a rename fails here.
// The player is a browser script with no exports, so the test runs it with a stub window and reads the
// scenario data it registers; the data itself is not text-matched.
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import syncProtocol from '../contracts/sync-protocol.contract.json' with { type: 'json' };
import { LOCK_PK_PREFIX, SPEND_STOP_KEY } from '../contracts/runtime-constants.js';
import { IMPORT_PREFIX, INDEX_PREFIX, OWNER_ATTR, TAKEOVER_CONDITION } from '../ingestion/core/source-record.js';
import { IMPORT_LOCK, INDEX_LOCK, SYNC_TIMING } from '../infra/constructs/sync-timing.js';
import { definitions, type AslDefinition } from './support/asl-simulator.js';
import { repoPath, walkFiles } from './support/repo.js';
import { synthIngestion, synthRetrieval } from './support/synth.js';

type Json = unknown;
interface PlayerStep {
  id?: string;
  title?: string;
  what?: string;
  data?: string;
  stops?: string;
  code?: string;
  n?: string[];
  e?: string[];
}
interface Scenario {
  steps: PlayerStep[];
  intro?: string;
}
interface Player {
  def: { nodes: { id: string; t?: string; s?: string; s2?: string }[]; edges: { f: string; t: string }[] };
  scenarios: Scenario[];
}

const loadPlayers = (): Record<string, Player> => {
  const window: Record<string, unknown> = {};
  const document = { readyState: 'complete', querySelectorAll: () => [] };
  runInNewContext(readFileSync(repoPath('docs/javascripts/players.js'), 'utf8'), { window, document });
  return (window.HibaPlayers as { players: Record<string, Player> }).players;
};
const PLAYERS = loadPlayers();

/** Every distinct step object of a player, with the text fields the reader sees. */
const steps = (player: Player): PlayerStep[] => [...new Set(player.scenarios.flatMap((s) => s.steps))];
const texts = (player: Player, fields: (keyof PlayerStep)[]): string[] =>
  steps(player).flatMap((s) => fields.map((f) => s[f]).filter((v): v is string => typeof v === 'string'));

const template: Template = synthIngestion({ gitlabProjects: 'group/repo', confluenceSpaces: 'ENG' });
const machines = definitions(template);
const machineNamed = (suffix: string): AslDefinition => {
  const found = Object.entries(template.findResources('AWS::StepFunctions::StateMachine')).filter(([, r]) =>
    JSON.stringify((r.Properties as { StateMachineName?: Json }).StateMachineName).includes(`-${suffix}"`),
  );
  expect(found, `exactly 1 ${suffix} machine`).toHaveLength(1);
  return machines[found[0]![0]]!;
};
const stateNames = (def: AslDefinition): string[] =>
  Object.entries(def.States).flatMap(([name, state]) => [
    name,
    ...(state.ItemProcessor ? stateNames(state.ItemProcessor) : []),
  ]);
const IMPORT_STATES = stateNames(machineNamed('import-source'));
const INDEX_STATES = stateNames(machineNamed('index-source'));

describe('the sync player matches the synthesized sync machines', () => {
  const sync = PLAYERS.sync!;
  const exportedClasses = new Set(
    walkFiles(repoPath('ingestion'), (n) => n.endsWith('.ts') && !n.endsWith('.test.ts')).flatMap((file) =>
      [...readFileSync(file, 'utf8').matchAll(/export class (\w+)/g)].map((m) => m[1]!),
    ),
  );
  // Backticked PascalCase words that name neither a state nor an error class, each with its meaning.
  const OTHER_TERMS = new Set(['ImportSource', 'IndexSource']); // the 2 machines, named by construct id

  it('names only states, error classes or machines in backticked PascalCase words', () => {
    const known = new Set<string>([
      ...IMPORT_STATES,
      ...INDEX_STATES,
      ...syncProtocol.importerAnswer.failureErrors,
      ...exportedClasses,
      ...OTHER_TERMS,
    ]);
    const used = texts(sync, ['title', 'what', 'data', 'stops']).flatMap((t) =>
      [...t.matchAll(/`([A-Z][a-z]+(?:[A-Z][A-Za-z]*)+)`/g)].map((m) => m[1]!),
    );
    expect(used.length, 'the player names at least 1 state').toBeGreaterThan(0);
    expect(used.filter((w) => !known.has(w))).toEqual([]);
  });

  it('names each state of the machine it says it runs in', () => {
    for (const word of ['SelectSource', 'ImportProjectsOrSpaces', 'MarkLockDraining', 'SendIndexRequest'])
      expect(IMPORT_STATES, word).toContain(word);
    for (const word of ['AcceptIndexRequest', 'SaveJobIdOnLock', 'FinaliseResult', 'IndexFailed'])
      expect(INDEX_STATES, word).toContain(word);
  });

  // A step describes 1 machine: the one whose node (imp or child for ImportSource, idx for IndexSource) it lights.
  it('names each state under the machine that owns it', () => {
    const machineOf = (s: PlayerStep): 'import' | 'index' | undefined =>
      s.n?.includes('idx') ? 'index' : s.n?.some((n) => n === 'imp' || n === 'child') ? 'import' : undefined;
    const owned = { import: new Set(IMPORT_STATES), index: new Set(INDEX_STATES) };
    const allStates = new Set([...IMPORT_STATES, ...INDEX_STATES]);
    const wrong: string[] = [];
    const checked = { import: 0, index: 0 };
    for (const step of steps(sync)) {
      const machine = machineOf(step);
      if (!machine) continue;
      const words = [step.title, step.what, step.data, step.stops]
        .filter((v): v is string => typeof v === 'string')
        .flatMap((t) => [...t.matchAll(/`([A-Z][a-z]+(?:[A-Z][A-Za-z]*)+)`/g)].map((m) => m[1]!))
        .filter((w) => allStates.has(w));
      for (const w of words) {
        checked[machine] += 1;
        if (!owned[machine].has(w)) wrong.push(`${step.id}: ${w} is not a state of the ${machine} machine`);
      }
    }
    expect(checked.import, 'import steps name at least 1 state').toBeGreaterThan(0);
    expect(checked.index, 'index steps name at least 1 state').toBeGreaterThan(0);
    expect(wrong).toEqual([]);
  });

  it('shows the acceptance Lambda and the SaveJobIdOnLock step of the index machine', () => {
    expect(
      sync.def.nodes.map((n) => n.id),
      'the acceptance node',
    ).toContain('acc');
    const edges = sync.def.edges.map((e) => `${e.f}>${e.t}`);
    for (const e of ['imp>acc', 'idx>acc', 'acc>lock']) expect(edges, e).toContain(e);
    const byId = new Map(steps(sync).map((st) => [st.id, st]));
    expect(byId.get('takeover')?.what, 'takeover names its state').toContain('`AcceptIndexRequest`');
    expect(byId.get('savejob')?.what, 'savejob names its state').toContain('`SaveJobIdOnLock`');
    expect(byId.get('savejob')?.n, 'savejob lights the index workflow').toContain('idx');
  });

  it('has the AcceptIndexRequest state of the index machine invoke the acceptance Lambda', () => {
    const [, indexMachine] = Object.entries(template.findResources('AWS::StepFunctions::StateMachine')).find(([, r]) =>
      JSON.stringify((r.Properties as { StateMachineName?: Json }).StateMachineName).includes('-index-source"'),
    )!;
    const join = (indexMachine.Properties as { DefinitionString: { 'Fn::Join': [string, unknown[]] } })
      .DefinitionString['Fn::Join'][1];
    const text = join.map((p) => (typeof p === 'string' ? p : `{{${JSON.stringify(p)}}}`)).join('');
    const state = text.slice(text.indexOf('"AcceptIndexRequest":{'));
    const functionName = /"FunctionName":"(\{\{.*?\}\})"/.exec(state)?.[1] ?? '';
    const acceptFns = Object.keys(template.findResources('AWS::Lambda::Function')).filter((id) =>
      id.startsWith('IndexSourceAcceptFn'),
    );
    expect(acceptFns, 'exactly 1 acceptance Lambda in the index machine construct').toHaveLength(1);
    expect(functionName, 'AcceptIndexRequest invokes the acceptance Lambda').toContain(`"${acceptFns[0]}"`);
  });

  it('names the state machines by their synthesized names', () => {
    const names = Object.values(template.findResources('AWS::StepFunctions::StateMachine')).map((r) =>
      JSON.stringify((r.Properties as { StateMachineName?: Json }).StateMachineName),
    );
    const used = texts(sync, ['what']).flatMap((t) =>
      [...t.matchAll(/`(AskHibaIngestionStack-[a-z-]+)`/g)].map((m) => m[1]!),
    );
    expect(used.length).toBeGreaterThan(0);
    for (const name of used)
      expect(
        names.some((n) => n.includes(name)),
        name,
      ).toBe(true);
  });

  it('draws only edges between nodes it defines, and every step edge exists', () => {
    const ids = new Set(sync.def.nodes.map((n) => n.id));
    const edges = new Set(sync.def.edges.map((e) => `${e.f}>${e.t}`));
    expect(sync.def.nodes.length, 'the player defines nodes').toBeGreaterThan(0);
    expect(sync.def.edges.length, 'the player defines edges').toBeGreaterThan(0);
    expect(steps(sync).flatMap((s) => s.n ?? []).length, 'steps reference nodes').toBeGreaterThan(0);
    expect(steps(sync).flatMap((s) => s.e ?? []).length, 'steps reference edges').toBeGreaterThan(0);
    for (const e of sync.def.edges) expect([ids.has(e.f), ids.has(e.t)], `${e.f}>${e.t}`).toEqual([true, true]);
    for (const s of steps(sync)) {
      for (const n of s.n ?? []) expect(ids.has(n), `${s.id} node ${n}`).toBe(true);
      for (const e of s.e ?? []) expect(edges.has(e), `${s.id} edge ${e}`).toBe(true);
    }
  });

  it('names the data source as <knowledge base name>-<source>-sem', () => {
    const kb = Object.values(template.findResources('AWS::Bedrock::KnowledgeBase'))[0]!.Properties.Name as string;
    const dataSources = Object.values(template.findResources('AWS::Bedrock::DataSource')).map(
      (r) => r.Properties.Name as string,
    );
    const pattern = dataSources.map((n) => n.replace(kb, '<kb name>'));
    expect(pattern).toContain('<kb name>-gitlab-sem');
    const shown = texts(sync, ['data']).flatMap((t) => [...t.matchAll(/<kb name>-[a-z-]+/g)].map((m) => m[0]));
    expect(shown.length).toBeGreaterThan(0);
    for (const name of shown) expect(pattern, name).toContain(name);
  });

  it('shows the lock keys, prefixes and the takeover condition of the code', () => {
    const data = texts(sync, ['data']).join('\n');
    expect(data).toContain(`pk=${LOCK_PK_PREFIX}gitlab`);
    expect(data).toContain(`${OWNER_ATTR}=${INDEX_PREFIX}gitlab-<importId>`);
    expect(data).toContain(`${OWNER_ATTR}=${IMPORT_PREFIX}<execution>`);
    const condition = TAKEOVER_CONDITION.replace(':import', `${IMPORT_PREFIX}<importId>`).replace(
      ':me',
      `${INDEX_PREFIX}gitlab-<importId>`,
    );
    expect(data).toContain(condition);
  });

  it('shows the lock times and the drain wait of the sync timing', () => {
    const all = texts(sync, ['what', 'data', 'stops']).join('\n');
    expect(all).toContain(`lockExpiresAt=start + ${IMPORT_LOCK.toSeconds().toLocaleString('en-US')} s`);
    expect(all).toContain(`lockExpiresAt=start + ${INDEX_LOCK.toSeconds().toLocaleString('en-US')} s`);
    expect(all).toContain(`${SYNC_TIMING.drainWait.toSeconds()} s`);
    expect(all).toContain(`${SYNC_TIMING.maxReceiveCount} failed tries`);
  });

  it('shows every index request with exactly the contract keys, in order', () => {
    const bodies = texts(sync, ['data']).flatMap((t) =>
      t.split('\n').filter((l) => l.startsWith('{"source":"gitlab","importId"')),
    );
    expect(bodies.length, 'the player shows at least 2 index requests').toBeGreaterThanOrEqual(2);
    for (const body of bodies)
      expect(Object.keys(JSON.parse(body) as object), body).toEqual(syncProtocol.indexRequest.keys);
    const sendRequest = machineNamed('import-source').States.SendIndexRequest!;
    const messageBody = JSON.stringify(sendRequest.Arguments ?? sendRequest.Parameters ?? sendRequest);
    for (const key of syncProtocol.indexRequest.keys) expect(messageBody, key).toContain(`"${key}"`);
  });

  it('shows the FreshnessTable key as pk', () => {
    const keys = Object.values(template.findResources('AWS::DynamoDB::Table')).flatMap(
      (r) => r.Properties.KeySchema as { AttributeName: string }[],
    );
    expect(keys.map((k) => k.AttributeName)).toEqual(['pk']);
    expect(texts(sync, ['data']).join('\n')).toMatch(/pk=lock#gitlab/);
  });
});

describe('the question player matches the conversation table', () => {
  it('shows the conversation key as sessionId', () => {
    const retrieval = synthRetrieval();
    const table = Object.values(retrieval.findResources('AWS::DynamoDB::Table')).find((r) =>
      JSON.stringify(r.Properties).includes('sessionId'),
    );
    expect(table, 'a table keyed by sessionId').toBeDefined();
    expect(table!.Properties.KeySchema).toEqual([{ AttributeName: 'sessionId', KeyType: 'HASH' }]);
    const data = texts(PLAYERS.question!, ['data']).join('\n');
    expect(data).toContain('ConversationTable sessionId=<sessionId>');
    expect(data).not.toContain('pk=<sessionId>');
  });
});

describe('the ops player matches the cost, alarm and feedback constructs', () => {
  const ops = PLAYERS.ops!;
  const retrieval = synthRetrieval();

  it('draws only edges between nodes it defines, and every edge and step reference is used', () => {
    const ids = new Set(ops.def.nodes.map((n) => n.id));
    const edges = new Set(ops.def.edges.map((e) => `${e.f}>${e.t}`));
    const stepEdges = new Set(steps(ops).flatMap((s) => s.e ?? []));
    expect(ops.def.nodes.length, 'the player defines nodes').toBeGreaterThan(0);
    expect(ops.def.edges.length, 'the player defines edges').toBeGreaterThan(0);
    expect(steps(ops).flatMap((s) => s.n ?? []).length, 'steps reference nodes').toBeGreaterThan(0);
    expect(stepEdges.size, 'steps reference edges').toBeGreaterThan(0);
    for (const e of ops.def.edges) expect([ids.has(e.f), ids.has(e.t)], `${e.f}>${e.t}`).toEqual([true, true]);
    for (const s of steps(ops)) {
      for (const n of s.n ?? []) expect(ids.has(n), `${s.id} node ${n}`).toBe(true);
      for (const e of s.e ?? []) expect(edges.has(e), `${s.id} edge ${e}`).toBe(true);
    }
    expect(
      [...edges].filter((e) => !stepEdges.has(e)),
      'edges that no step uses',
    ).toEqual([]);
  });

  it('draws the evaluation and the feedback paths through the API and the Backstage backend', () => {
    const edges = ops.def.edges.map((e) => `${e.f}>${e.t}`);
    for (const e of ['eval>api', 'api>cg', 'be>ft']) expect(edges, e).toContain(e);
    expect(edges, 'no direct runner to cost guard arrow').not.toContain('eval>cg');
  });

  it('names the Spend stop alarm and key of the cost-control construct', () => {
    const shown = texts(ops, ['what', 'data']).join('\n');
    const alarms = Object.keys(retrieval.findResources('AWS::CloudWatch::Alarm')).concat(
      Object.keys(template.findResources('AWS::CloudWatch::Alarm')),
    );
    const named = [...shown.matchAll(/`(CostControl\w+Alarm)`/g)].map((m) => m[1]!);
    expect(named.length, 'the player names at least 1 alarm').toBeGreaterThan(0);
    for (const name of named)
      expect(
        alarms.some((id) => id.startsWith(name.replace(/Alarm$/, ''))),
        name,
      ).toBe(true);
  });

  it('shows the Spend stop item exactly as the cost guard reads it and the budget watcher writes it', () => {
    // Source text is read because the item shape has no runtime link to the player text.
    const guard = readFileSync(repoPath('src/implementations/dynamo/dynamo-cost-guard.ts'), 'utf8');
    const watcher = readFileSync(repoPath('infra/lambdas/budget-watcher/index.ts'), 'utf8');
    expect(guard).toContain('Key: { pk: SPEND_STOP_KEY }, ConsistentRead: true');
    expect(guard).toContain('out?.Item?.engaged');
    expect(watcher).toMatch(/pk: SPEND_STOP_KEY,\s+engaged: true,/);
    // The table is FreshnessTable, keyed by the string attribute `pk`.
    const freshness = Object.values(template.findResources('AWS::DynamoDB::Table')).find((r) =>
      JSON.stringify(r.Properties).includes('"pk"'),
    );
    expect(freshness, 'the FreshnessTable keyed by pk').toBeDefined();
    expect(freshness!.Properties.KeySchema).toEqual([{ AttributeName: 'pk', KeyType: 'HASH' }]);

    const lines = texts(ops, ['data'])
      .flatMap((t) => t.split('\n'))
      .filter((l) => l.includes(SPEND_STOP_KEY));
    const read = new RegExp(
      `^GetItem pk=${SPEND_STOP_KEY}, ConsistentRead → (absent|\\{"pk":"${SPEND_STOP_KEY}","engaged":true\\})$`,
    );
    const write = `PutItem pk=${SPEND_STOP_KEY} engaged=true`;
    for (const l of lines) expect(read.test(l) || l === write, `Spend stop line: ${l}`).toBe(true);
    expect(
      lines.some((l) => l === write),
      'a PutItem line',
    ).toBe(true);
    expect(
      lines.some((l) => read.test(l)),
      'a GetItem line',
    ).toBe(true);
    const prose = texts(ops, ['what']).join('\n');
    expect(prose).toContain('Spend stop item to FreshnessTable');
    expect(prose).toContain('Spend stop item in FreshnessTable');
  });
});
