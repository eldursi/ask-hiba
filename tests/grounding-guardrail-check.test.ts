// The post-deploy read-back of the grounding guardrail (D-291): CloudFormation cannot see the Standard
// tier, so the deploy script reads the published version and checks it. The verdict tests are pure; the
// runtime tests mock the AWS CLI (execFileSync) and the Bedrock client, so no AWS call is made.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const mocks = vi.hoisted(() => ({
  execFileSync: vi.fn(),
  send: vi.fn(),
  commands: [] as { guardrailIdentifier: string; guardrailVersion?: string }[],
  clientRegions: [] as (string | undefined)[],
}));
vi.mock('node:child_process', () => ({ execFileSync: mocks.execFileSync }));
vi.mock('@aws-sdk/client-bedrock', () => ({
  BedrockClient: class {
    constructor(config: { region?: string }) {
      mocks.clientRegions.push(config.region);
    }
    send = mocks.send;
  },
  GetGuardrailCommand: class {
    constructor(public input: { guardrailIdentifier: string; guardrailVersion?: string }) {
      mocks.commands.push(input);
    }
  },
}));

import {
  groundingGuardrailProblems,
  readBackProblems,
  queryLambdaGuardrail,
  assertGroundingGuardrail,
} from '../scripts/grounding-guardrail-check.js';
import { deployAndReadBack, reportGroundingGuardrail } from '../scripts/deploy-production.js';
import { readDeploymentConfig } from '../infra/deployment-config.js';
import { writeConfig } from './support/deployment-fixture.js';
import { EU_GUARDRAIL_PROFILE_ID } from '../infra/model-region-check.js';

const good = (threshold = 0.7) => ({
  version: '3',
  status: 'READY',
  contextualGroundingPolicy: {
    tier: { tierName: 'STANDARD' },
    filters: [{ type: 'GROUNDING', threshold, action: 'BLOCK', enabled: true }],
  },
  crossRegionDetails: { guardrailProfileId: EU_GUARDRAIL_PROFILE_ID },
});

describe('groundingGuardrailProblems', () => {
  it('passes a valid published Standard grounding guardrail', () => {
    expect(groundingGuardrailProblems(good() as never, 0.7)).toEqual([]);
  });

  const cases: [string, (r: ReturnType<typeof good>) => unknown, RegExp][] = [
    [
      'tier CLASSIC',
      (r) => {
        r.contextualGroundingPolicy.tier.tierName = 'CLASSIC';
        return r;
      },
      /tier is CLASSIC, not STANDARD/,
    ],
    [
      'tier missing',
      (r) => {
        delete (r.contextualGroundingPolicy as { tier?: unknown }).tier;
        return r;
      },
      /tier is missing/,
    ],
    [
      'version DRAFT',
      (r) => {
        r.version = 'DRAFT';
        return r;
      },
      /version is DRAFT/,
    ],
    [
      'status not READY',
      (r) => {
        r.status = 'FAILED';
        return r;
      },
      /status is FAILED, not READY/,
    ],
    [
      'wrong profile',
      (r) => {
        r.crossRegionDetails.guardrailProfileId = 'us.guardrail.v1:0';
        return r;
      },
      /profile is us\.guardrail\.v1:0/,
    ],
    [
      'wrong threshold',
      (r) => {
        r.contextualGroundingPolicy.filters[0].threshold = 0.5;
        return r;
      },
      /threshold is 0\.5, expected 0\.7/,
    ],
    [
      'filter disabled',
      (r) => {
        r.contextualGroundingPolicy.filters[0].enabled = false;
        return r;
      },
      /not enabled/,
    ],
    [
      'action not BLOCK',
      (r) => {
        r.contextualGroundingPolicy.filters[0].action = 'NONE';
        return r;
      },
      /action is NONE, not BLOCK/,
    ],
    [
      '2 filters',
      (r) => {
        r.contextualGroundingPolicy.filters.push({ type: 'RELEVANCE', threshold: 0.7, action: 'BLOCK', enabled: true });
        return r;
      },
      /exactly 1 filter.*found 2/,
    ],
    [
      'no filters',
      (r) => {
        r.contextualGroundingPolicy.filters = [];
        return r;
      },
      /exactly 1 filter.*found 0/,
    ],
  ];
  for (const [name, mutate, message] of cases) {
    it(`fails on ${name}`, () => {
      const problems = groundingGuardrailProblems(mutate(good()) as never, 0.7);
      expect(problems.length).toBeGreaterThan(0);
      expect(problems.join('\n')).toMatch(message);
    });
  }

  it('fails on a missing response', () => {
    expect(groundingGuardrailProblems(undefined, 0.7).join('\n')).toMatch(/no guardrail/);
  });
});

describe('readBackProblems', () => {
  it('reports an unreadable guardrail as a problem', async () => {
    const problems = await readBackProblems(async () => {
      throw new Error('AccessDenied');
    }, 0.7);
    expect(problems.join('\n')).toMatch(/could not be read: AccessDenied/);
  });
  it('passes through the verdict of a readable guardrail', async () => {
    expect(await readBackProblems(async () => good() as never, 0.7)).toEqual([]);
  });
});

// Runtime tests. `events` records the order of the CDK deploy and the guardrail read.
const { config } = readDeploymentConfig(writeConfig());
const THRESHOLD = config.context.groundingThreshold;
const REGION = config.region;
let events: string[];

const fakeAws = (): void => {
  mocks.execFileSync.mockImplementation((command: string, args: string[]) => {
    const line = `${command} ${args.join(' ')}`;
    if (line.includes('list-stack-resources')) return JSON.stringify(['other-fn', 'query-fn']);
    if (line.includes('get-function-configuration')) {
      return JSON.stringify(
        args.includes('query-fn')
          ? { CONVERSATION_TABLE_NAME: 't', GUARDRAIL_ID: 'gr-123', GUARDRAIL_VERSION: '7' }
          : { SOMETHING: 'x', GUARDRAIL_ID: 'wrong', GUARDRAIL_VERSION: '1' },
      );
    }
    if (line.includes('describe-stacks')) return 'UPDATE_COMPLETE\n';
    if (command === 'pnpm' && args.includes('cdk') && args.includes('deploy')) {
      events.push('cdk-deploy');
      return '';
    }
    throw new Error(`unexpected command: ${line}`);
  });
};

const logged = (): string =>
  vi
    .mocked(console.log)
    .mock.calls.map((c) => String(c[0]))
    .join('\n');

beforeEach(() => {
  events = [];
  mocks.execFileSync.mockReset();
  mocks.send.mockReset();
  mocks.commands.length = 0;
  mocks.clientRegions.length = 0;
  mocks.send.mockImplementation(async () => {
    events.push('get-guardrail');
    return good(THRESHOLD);
  });
  fakeAws();
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

describe('queryLambdaGuardrail', () => {
  it('picks the function with CONVERSATION_TABLE_NAME among several', () => {
    expect(queryLambdaGuardrail(REGION)).toEqual({ id: 'gr-123', version: '7' });
  });
  it('fails when no function has CONVERSATION_TABLE_NAME', () => {
    mocks.execFileSync.mockImplementation((_c: string, args: string[]) =>
      args.includes('list-stack-resources') ? JSON.stringify(['a']) : JSON.stringify({ X: '1' }),
    );
    expect(() => queryLambdaGuardrail(REGION)).toThrow(/no query Lambda/);
  });
});

describe('the GetGuardrail call', () => {
  it('uses the Lambda guardrail id, the explicit version and the configured Region', async () => {
    await assertGroundingGuardrail(REGION, THRESHOLD);
    expect(mocks.commands).toEqual([{ guardrailIdentifier: 'gr-123', guardrailVersion: '7' }]);
    expect(mocks.clientRegions).toEqual([REGION]);
  });
});

describe('review path: reportGroundingGuardrail', () => {
  it('warns and does not throw on a problem', async () => {
    mocks.send.mockImplementation(async () => ({ ...good(THRESHOLD), status: 'FAILED' }));
    await expect(reportGroundingGuardrail(config)).resolves.toBeUndefined();
    expect(logged()).toMatch(/WARN grounding guardrail of the live stack: .*status is FAILED/);
  });
  it('passes on a good guardrail', async () => {
    await reportGroundingGuardrail(config);
    expect(logged()).toMatch(/PASS grounding guardrail/);
  });
});

describe('deploy path: deployAndReadBack', () => {
  it('runs the CDK deploy first, then reads the guardrail back', async () => {
    await deployAndReadBack(config);
    expect(events).toEqual(['cdk-deploy', 'get-guardrail']);
  });
  it('throws "grounding guardrail read-back failed" on a problem, after the CDK deploy ran', async () => {
    mocks.send.mockImplementation(async () => {
      events.push('get-guardrail');
      return { ...good(THRESHOLD), version: 'DRAFT' };
    });
    await expect(deployAndReadBack(config)).rejects.toThrow(/grounding guardrail read-back failed.*version is DRAFT/);
    expect(events).toEqual(['cdk-deploy', 'get-guardrail']);
  });
  it('does not read the guardrail when the CDK deploy fails', async () => {
    mocks.execFileSync.mockImplementation(() => {
      throw new Error('cdk failed');
    });
    await expect(deployAndReadBack(config)).rejects.toThrow(/cdk failed/);
    expect(mocks.send).not.toHaveBeenCalled();
  });
});
