// Production must not delete its own evidence: every stateful resource (found by type, so a new one
// is covered) is Retain on delete and on replacement, and both stacks have termination protection.
// A replacement after a change that cannot be made in place is the realistic path to data loss. Dev stays
// disposable, which proves the isProd flag drives the setting.
import { describe, it, expect } from 'vitest';
import type { Stack } from 'aws-cdk-lib';
import { synthIngestion, synthStacks } from './support/synth.js';

/** Resource types that hold data whose loss cannot be undone by redeploying. */
const STATEFUL = [
  'AWS::S3::Bucket',
  // The source tokens are set by hand from a source owner, so losing one costs more than a re-sync.
  'AWS::SecretsManager::Secret',
  'AWS::DynamoDB::Table',
  'AWS::S3Vectors::VectorBucket',
  'AWS::S3Vectors::Index',
  'AWS::Bedrock::KnowledgeBase',
];

type Res = { Type: string; DeletionPolicy?: string; UpdateReplacePolicy?: string };
const SOURCES = { gitlabProjects: 'group/repo', confluenceSpaces: 'ENG' };

const statefulResources = (isProd: boolean): { stacks: Stack[]; entries: [string, Res][] } => {
  const { ingestion, retrieval, ingestionTemplate, retrievalTemplate } = synthStacks(SOURCES, isProd);
  const entries: [string, Res][] = [];
  for (const [stack, template] of [
    [ingestion, ingestionTemplate],
    [retrieval, retrievalTemplate],
  ] as const) {
    const resources = (template.toJSON() as { Resources: Record<string, Res> }).Resources;
    for (const [id, r] of Object.entries(resources)) {
      if (STATEFUL.includes(r.Type)) entries.push([`${stack.stackName}/${id}`, r]);
    }
  }
  return { stacks: [ingestion, retrieval], entries };
};

describe('production retains its data; dev stays disposable', () => {
  it('retains every stateful resource in production, on delete AND on replacement', () => {
    const { entries } = statefulResources(true);
    // Without this floor the filter below would pass on an empty set.
    expect(entries.length).toBeGreaterThanOrEqual(8);
    expect(new Set(entries.map(([, r]) => r.Type)).size).toBeGreaterThanOrEqual(4);
    const unprotected = entries.filter(([, r]) => r.DeletionPolicy !== 'Retain' || r.UpdateReplacePolicy !== 'Retain');
    expect(
      unprotected.map(
        ([id, r]) => `${id} (${r.Type}) Deletion=${r.DeletionPolicy} UpdateReplace=${r.UpdateReplacePolicy}`,
      ),
      'A stateful resource without Retain can be destroyed by a stack replacement, not just by ' +
        'cdk destroy: an immutable index change REPLACES the knowledge base.',
    ).toEqual([]);
  });

  it('enables termination protection on both production stacks', () => {
    const { stacks } = statefulResources(true);
    expect(stacks.map((s) => `${s.stackName}=${s.terminationProtection}`)).toEqual([
      'AskHibaIngestionStack=true',
      'AskHibaRetrievalStack=true',
    ]);
  });

  it('leaves dev disposable, so the protection is driven by the flag and not hardcoded', () => {
    const { stacks, entries } = statefulResources(false);
    expect(entries.every(([, r]) => r.DeletionPolicy === 'Delete')).toBe(true);
    expect(stacks.every((s) => s.terminationProtection !== true)).toBe(true);
  });
});

// The sync state under ingestion-state/ is the only record of what the corpus holds; a lost or
// overwritten state leaves documents that are never marked removed. Versioning keeps the previous
// state; old versions expire, so rewrites do not grow cost forever.
describe('the corpus bucket keeps prior versions of the sync state', () => {
  it('versions the corpus bucket and expires noncurrent versions', () => {
    const template = synthIngestion(SOURCES);
    const buckets = Object.values(template.findResources('AWS::S3::Bucket')) as { Properties?: Record<string, any> }[];
    const versioned = buckets.filter((b) => b.Properties?.VersioningConfiguration?.Status === 'Enabled');
    expect(versioned).toHaveLength(1);
    const rules = versioned[0]!.Properties!.LifecycleConfiguration?.Rules ?? [];
    expect(rules.some((r: any) => r.Status === 'Enabled' && r.NoncurrentVersionExpiration?.NoncurrentDays > 0)).toBe(
      true,
    );
  });
});

// Point-in-time recovery (PITR: DynamoDB keeps a continuous backup for 35 days, so a table
// can be restored to any second in that window) is on in production for the 2 tables whose rows
// cannot be rebuilt: FeedbackTable (user verdicts) and FreshnessTable (sync
// last complete syncs, locks, the Spend stop and the counters: the system state table).
// ConversationTable (24 h follow-up windows) stays without it. These 3 are the only tables.
describe('point-in-time recovery on the tables that cannot be rebuilt', () => {
  const TABLES = ['FeedbackTable', 'FreshnessTable', 'ConversationTable'];

  const pitrByTable = (isProd: boolean): Record<string, boolean> => {
    const { ingestionTemplate, retrievalTemplate } = synthStacks(SOURCES, isProd);
    const out: Record<string, boolean> = {};
    for (const template of [ingestionTemplate, retrievalTemplate]) {
      const tables = template.findResources('AWS::DynamoDB::Table') as Record<
        string,
        { Properties?: Record<string, any> }
      >;
      for (const [id, t] of Object.entries(tables)) {
        const name = TABLES.find((n) => id.startsWith(n));
        if (name) out[name] = t.Properties?.PointInTimeRecoverySpecification?.PointInTimeRecoveryEnabled === true;
      }
    }
    return out;
  };

  it('turns PITR on for FeedbackTable and FreshnessTable in production only', () => {
    expect(pitrByTable(true)).toEqual({
      FeedbackTable: true,
      FreshnessTable: true,
      ConversationTable: false,
    });
  });

  it('leaves PITR off in dev, so the setting is driven by the production flag', () => {
    expect(pitrByTable(false)).toEqual({
      FeedbackTable: false,
      FreshnessTable: false,
      ConversationTable: false,
    });
  });
});
