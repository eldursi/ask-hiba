// Architecture test: the 2 target stacks wire the corpus bucket to the native KB data sources and the
// importers. Budget wiring is pinned in architecture/cost-controls; the sync schedule in architecture/sync-cadence.
import { describe, it, expect } from 'vitest';
import type { Template } from 'aws-cdk-lib/assertions';
import { importerProperties, synthRetrieval, synthStacks } from '../support/synth.js';

function templates(context: Record<string, unknown> = {}): { ingestion: Template; retrieval: Template } {
  const { ingestionTemplate, retrievalTemplate } = synthStacks(context);
  return { ingestion: ingestionTemplate, retrieval: retrievalTemplate };
}

const dev = templates();
const configured = templates({ gitlabProjects: 'team/repo-a' });

describe('architecture: corpus → KB data source → ingestion wiring', () => {
  // AGENTS.md rule 12: the KB and its data sources are native CloudFormation resources.
  // No stack holds a Lambda-backed custom resource for a KB. Bedrock custom resources exist only where
  // CloudFormation has no property: the invocation-logging setting (only with `invocationLogging=on`)
  // and the grounding guardrail, whose Standard tier CloudFormation cannot set (ADR-0008 amendment, D-291).
  it('provisions the KB and one data source per indexed prefix natively, with no custom resource', () => {
    dev.ingestion.resourceCountIs('AWS::Bedrock::KnowledgeBase', 1);
    dev.ingestion.resourceCountIs('AWS::Bedrock::DataSource', 2); // gitlab/ + confluence/
    for (const t of [dev.ingestion, dev.retrieval]) t.resourceCountIs('AWS::CloudFormation::CustomResource', 0);
  });

  it('calls Bedrock from a custom resource only for the grounding guardrail, and for invocation logging when it is on', () => {
    const bedrockCalls = (t: Template) => Object.values(t.findResources('Custom::AWS'))
      .filter((r) => JSON.stringify(r).includes('Bedrock'));
    expect(bedrockCalls(dev.ingestion)).toHaveLength(0);
    const devCalls = bedrockCalls(dev.retrieval);
    expect(devCalls).toHaveLength(1);
    expect(JSON.stringify(devCalls[0])).toContain('createGuardrail');
    const logging = bedrockCalls(synthRetrieval({ invocationLogging: 'on' }));
    expect(logging).toHaveLength(2);
    expect(logging.filter((r) => JSON.stringify(r).includes('PutModelInvocationLoggingConfiguration'))).toHaveLength(1);
  });

  it('seeds the sample corpus in dev only while no GitLab projects are configured', () => {
    dev.ingestion.resourceCountIs('Custom::CDKBucketDeployment', 1);
    configured.ingestion.resourceCountIs('Custom::CDKBucketDeployment', 0);
  });

  // The machines invoke the importers synchronously, so an importer has no dead-letter queue.
  it('wires the text importers without a DLQ', () => {
    for (const source of ['gitlab', 'confluence']) {
      dev.ingestion.hasResourceProperties('AWS::Lambda::Function', importerProperties(source));
    }
    const sources = templates({ gitlabProjects: 'team/repo-a', confluenceSpaces: 'ENG' }).ingestion;
    const importers = Object.entries(sources.findResources('AWS::Lambda::Function'))
      .filter(([id]) => /^(GitLab|Confluence)Import(Cleanup)?Fn/.test(id));
    expect(importers).toHaveLength(4);
    for (const [id, fn] of importers) expect((fn.Properties as { DeadLetterConfig?: unknown }).DeadLetterConfig, id).toBeUndefined();
  });

  // No source (dev seed path): no schedule, so no scheduled run that is sure to fail.
  it('runs no scheduled sync with no source configured', () => {
    dev.ingestion.resourceCountIs('AWS::Scheduler::Schedule', 0);
    for (const t of [dev.ingestion, configured.ingestion]) t.resourceCountIs('AWS::Events::Rule', 0);
  });

  it('creates the GitLab and Confluence credential secrets for ingestion', () => {
    dev.ingestion.resourceCountIs('AWS::SecretsManager::Secret', 2);
  });
});
