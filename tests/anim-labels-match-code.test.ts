// The animated docs images (docs/assets/slides/*.gif) are rendered from the Slidev animations in
// presentation/slidev/components/anim/*.vue. A name in their text (state, table, Lambda) must exist in the
// synthesized templates, and a value the deployment configures must not be drawn as a fixed number. A rename
// or a changed rule then fails here instead of living on inside a GIF. `presentation/` is not tracked in git,
// so the suite skips when the folder is absent (a clean checkout or CI).
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { definitions, type AslDefinition } from './support/asl-simulator.js';
import { repoPath } from './support/repo.js';
import { synthIngestion, synthRetrieval } from './support/synth.js';

const ANIM_DIR = 'presentation/slidev/components/anim';
const present = existsSync(repoPath(ANIM_DIR));
// The animations that a docs GIF is rendered from (presentation/slidev/scripts/docs-images.mjs).
const ANIMS = ['CoreMap', 'IndexWalk', 'RagFlow', 'ValidationFlow', 'FeedbackWalk'] as const;

/** The file without comments, imports, component tags and icon names: what a viewer sees plus the code that builds it. */
const shownText = (name: string): string =>
  readFileSync(repoPath(`${ANIM_DIR}/${name}.vue`), 'utf8')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '')
    .replace(/(?<=[,;)\s}\]])\s\/\/ .*$/gm, '')
    // Not labels: imports, component tags and the file names of AWS icons.
    .replace(/^import .*$/gm, '')
    .replace(/<\/?[A-Z]\w*/g, '')
    .replace(/\/aws-icons\/[\w.${}`.-]*|icon[:=] ?['"][\w]*['"]/g, '');

/** PascalCase words with 2 or more humps, the shape of a state, function, table or alarm name. */
const nameTokens = (text: string): Set<string> => new Set(text.match(/\b[A-Z][a-z0-9]+(?:[A-Z][a-z0-9]*)+\b/g) ?? []);

// Names an animation may show that are neither a state nor a construct id, each with its meaning.
const OTHER_NAMES = new Map<string, string>([
  ['GitLab', 'product name'],
  ['DynamoDB', 'AWS service name'],
  ['EventBridge', 'AWS service name'],
  ['CloudWatch', 'AWS service name'],
  ['OpenAPI', 'API description format'],
  ['StartExecution', 'Step Functions API call'],
  ['StartIngestionJob', 'Bedrock API call, also the name of the state'],
  ['PutItem', 'DynamoDB API call'],
  ['InvokeModel', 'Bedrock API call'],
  ['QueryVectors', 'S3 Vectors API call'],
  ['ApplyGuardrail', 'Bedrock API call'],
  ['GetIngestionJob', 'Bedrock API call'],
]);

// A stale phrase: text that was true once and that the code no longer supports.
const STALE: { file: (typeof ANIMS)[number]; pattern: RegExp; why: string }[] = [
  {
    file: 'ValidationFlow',
    pattern: /\b0\.\d+\b/,
    why: 'the grounding threshold is `groundingThreshold` (default in contracts/query-settings.ts, set per deployment), not a fixed number',
  },
  {
    file: 'RagFlow',
    pattern: /similarity search/i,
    why: 'retrieval is 1 hybrid QueryVectors call (vector + full-text), see src/implementations/s3vectors/hybrid-retrieval.ts',
  },
];

describe.skipIf(!present)(`the animated docs images match the code (skips without ${ANIM_DIR})`, () => {
  const ingestion = synthIngestion({ gitlabProjects: 'group/repo', confluenceSpaces: 'ENG' });
  const retrieval = synthRetrieval({ gitlabProjects: 'group/repo', confluenceSpaces: 'ENG', docsSite: 'true' });
  const stateNames = (def: AslDefinition): string[] =>
    Object.entries(def.States).flatMap(([name, state]) => [
      name.replace(/\?$/, ''),
      ...(state.ItemProcessor ? stateNames(state.ItemProcessor) : []),
    ]);
  const DEFINITIONS = Object.values(definitions(ingestion));
  const STATES = new Set(DEFINITIONS.flatMap(stateNames));
  const ASL_TEXT = JSON.stringify(DEFINITIONS);
  const RESOURCE_IDS = [...Object.keys(ingestion.toJSON().Resources), ...Object.keys(retrieval.toJSON().Resources)].map(
    (id) => id.replace(/[0-9A-F]{8}$/, ''),
  );
  // A name must end where a construct id ends, so a cut-off name does not match a longer one.
  const isResourceName = (token: string): boolean =>
    RESOURCE_IDS.some((id) => {
      for (let at = id.indexOf(token); at !== -1; at = id.indexOf(token, at + 1)) {
        const next = id[at + token.length];
        if (next === undefined || /[A-Z0-9]/.test(next)) return true;
      }
      return false;
    });

  it('reads non-empty lists of states, resource ids and animation names', () => {
    expect(STATES.size).toBeGreaterThan(20);
    expect(RESOURCE_IDS.length).toBeGreaterThan(100);
    for (const anim of ANIMS) expect(shownText(anim).length, anim).toBeGreaterThan(1000);
    expect(ANIMS.flatMap((a) => [...nameTokens(shownText(a))]).length).toBeGreaterThan(10);
  });

  it.each(ANIMS)('%s names only states, constructs or listed API terms', (anim) => {
    const unknown = [...nameTokens(shownText(anim))].filter(
      (t) => !STATES.has(t) && !ASL_TEXT.includes(`"${t}"`) && !isResourceName(t) && !OTHER_NAMES.has(t),
    );
    expect(unknown, `${anim}: names in no template`).toEqual([]);
  });

  it.each(STALE)('$file does not show: $why', ({ file, pattern }) => {
    expect(shownText(file).match(pattern)?.[0]).toBeUndefined();
  });
});
