// The 4 built poster diagrams (docs/assets/diagrams/*.svg, built by build_*.py) show state names, Lambda
// names and table names as labels. Each must exist in the synthesized templates, so a rename or a typo
// fails here. The labels are read from the text nodes of the built SVGs; the templates come from an
// in-process synth (no cdk.out).
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LAST_COMPLETE_SYNC_METRIC_NAME } from '../infra/constructs/sync-steps.js';
import { definitions, type AslDefinition } from './support/asl-simulator.js';
import { repoPath } from './support/repo.js';
import { synthIngestion, synthRetrieval } from './support/synth.js';

const POSTERS = ['sync-architecture', 'sync-import', 'sync-index', 'answer-generation'] as const;

/** The text of every <text> node of 1 SVG, with XML entities decoded. */
const svgTexts = (name: string): string[] =>
  [...readFileSync(repoPath(`docs/assets/diagrams/${name}.svg`), 'utf8').matchAll(/<text[^>]*>(.*?)<\/text>/g)].map(
    (m) => m[1]!.replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&quot;', '"').replaceAll('&amp;', '&'),
  );

/** PascalCase words with 2 or more humps, the shape of a state, function, table or alarm name. */
const nameTokens = (texts: string[]): Set<string> =>
  new Set(texts.flatMap((t) => t.match(/\b[A-Z][a-z0-9]+(?:[A-Z][a-z0-9]*)+\b/g) ?? []));

const ingestion = synthIngestion({ gitlabProjects: 'group/repo', confluenceSpaces: 'ENG' });
const retrieval = synthRetrieval({ gitlabProjects: 'group/repo', confluenceSpaces: 'ENG', docsSite: 'true' });

const stateNames = (def: AslDefinition): string[] =>
  Object.entries(def.States).flatMap(([name, state]) => [
    name.replace(/\?$/, ''),
    ...(state.ItemProcessor ? stateNames(state.ItemProcessor) : []),
  ]);
const DEFINITIONS = Object.values(definitions(ingestion));
const STATES = new Set(DEFINITIONS.flatMap(stateNames));
/** The states of the one machine whose StateMachineName ends in `-<suffix>` (a Distributed Map child included). */
const machineNamed = (suffix: string) => {
  const found = Object.entries(ingestion.findResources('AWS::StepFunctions::StateMachine')).filter(([, r]) =>
    JSON.stringify((r.Properties as { StateMachineName?: unknown }).StateMachineName).includes(`-${suffix}"`),
  );
  expect(found, `exactly 1 ${suffix} machine`).toHaveLength(1);
  return definitions(ingestion)[found[0]![0]]!;
};
// A sync poster draws 1 machine: its labels may name only the states of that machine.
const POSTER_MACHINE: Record<string, AslDefinition> = {
  'sync-import': machineNamed('import-source'),
  'sync-index': machineNamed('index-source'),
};
// ImportSource states that the sync-index poster names on purpose, each with the label that does so.
const FOREIGN_STATES: Record<string, Record<string, string>> = {
  'sync-index': {
    SendIndexRequest: 'the ImportSource box that feeds the queue',
    AcquireSourceLock: 'the note that the next import recovers a lock held after a failed job',
  },
};
const POSTER_STATES = Object.fromEntries(
  Object.entries(POSTER_MACHINE).map(([poster, def]) => [
    poster,
    new Set([...stateNames(def), ...Object.keys(FOREIGN_STATES[poster] ?? {})]),
  ]),
);
// An error name the ImportSource machine assigns (CleanupDeferred) is a quoted string in its definition.
const ASL_TEXT = JSON.stringify(DEFINITIONS);
const isAslString = (token: string, poster: string): boolean =>
  (POSTER_MACHINE[poster] ? JSON.stringify(POSTER_MACHINE[poster]) : ASL_TEXT).includes(`"${token}"`);

// Construct ids: a logical id is the construct path plus an 8-character hash, so the label is a
// substring of the logical id without the hash.
const RESOURCE_IDS = [...Object.keys(ingestion.toJSON().Resources), ...Object.keys(retrieval.toJSON().Resources)].map(
  (id) => id.replace(/[0-9A-F]{8}$/, ''),
);
// A label must end where a construct id ends: at the end of the logical id or before the next
// capitalised part, so a cut-off name such as `FeedbackNotifyDl` does not match `FeedbackNotifyDlq`.
const isResourceName = (token: string): boolean =>
  RESOURCE_IDS.some((id) => {
    for (let at = id.indexOf(token); at !== -1; at = id.indexOf(token, at + 1)) {
      const next = id[at + token.length];
      if (next === undefined || /[A-Z0-9]/.test(next)) return true;
    }
    return false;
  });

// Names a label may show that are neither a state nor a construct id, each with its meaning.
const OTHER_NAMES = new Map<string, string>([
  ['GitLab', 'product name'],
  ['SourceFreshnessAlarm', 'construct id prefix: 1 alarm per source, SourceFreshnessAlarm-<source> (index-machine.ts)'],
  ['CloudWatch', 'AWS service name'],
  ['DynamoDB', 'AWS service name'],
  ['EventBridge', 'AWS service name'],
  ['StartExecution', 'Step Functions API call of the consumer Lambda'],
  ['GetItem', 'DynamoDB API call of the importers and cleanup'],
  ['InvokeModel', 'Bedrock API call'],
  ['QueryVectors', 'S3 Vectors API call'],
  ['ApplyGuardrail', 'Bedrock API call'],
  ['GetIngestionJob', 'Bedrock API call of the GetJob state'],
  ['AnswerPolicy', 'class in src/modules/answering/answer-policy.ts'],
  ['ConverseGeneration', 'class in src/implementations/bedrock/converse-generation.ts'],
  [LAST_COMPLETE_SYNC_METRIC_NAME, 'metric name constant in infra/constructs/sync-steps.ts'],
]);

describe('the poster diagram labels match the synthesized templates', () => {
  it('reads non-empty lists of labels, states and resource ids', () => {
    expect(STATES.size).toBeGreaterThan(20);
    expect(RESOURCE_IDS.length).toBeGreaterThan(100);
    for (const poster of POSTERS) expect(svgTexts(poster).length, poster).toBeGreaterThan(50);
  });

  it.each(POSTERS)('%s names only states, constructs or listed API terms', (poster) => {
    const tokens = nameTokens(svgTexts(poster));
    expect(tokens.size, `${poster} shows names`).toBeGreaterThan(5);
    const unknown = [...tokens].filter(
      (t) =>
        !(POSTER_STATES[poster] ?? STATES).has(t) &&
        !isAslString(t, poster) &&
        !isResourceName(t) &&
        !OTHER_NAMES.has(t),
    );
    expect(unknown, `${poster}: names in no template`).toEqual([]);
  });

  it('names each class label in the file that exports it', () => {
    const CLASS_FILES: Record<string, string> = {
      AnswerPolicy: 'src/modules/answering/answer-policy.ts',
      ConverseGeneration: 'src/implementations/bedrock/converse-generation.ts',
    };
    for (const [name, file] of Object.entries(CLASS_FILES)) {
      expect(OTHER_NAMES.has(name), `${name} is allowlisted`).toBe(true);
      expect(readFileSync(repoPath(file), 'utf8'), `${file} exports ${name}`).toMatch(
        new RegExp(`export class ${name}\\b`),
      );
    }
  });

  it('shows the state names of both machines', () => {
    const shown = (poster: string) => [...nameTokens(svgTexts(poster))].filter((t) => STATES.has(t));
    expect(shown('sync-import').length).toBeGreaterThan(12);
    expect(shown('sync-index').length).toBeGreaterThan(8);
  });

  it('shows the Lambda and table names it draws', () => {
    const arch = nameTokens(svgTexts('sync-architecture'));
    expect(arch.has('IndexSourceAcceptFn')).toBe(true);
    expect(arch.has('FreshnessTable')).toBe(true);
    const answer = nameTokens(svgTexts('answer-generation'));
    for (const name of ['QueryFn', 'FreshnessTable', 'ConversationTable', 'FeedbackTable', 'FeedbackNotifyDlq'])
      expect(answer.has(name), name).toBe(true);
  });
});
