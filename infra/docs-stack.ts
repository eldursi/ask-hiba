// The docs stack: RagDocsStack publishes the built docs site (zensical). A thin wrapper over
// StaticSiteConstruct (private S3 + CloudFront/OAC). It is added only by `--context docsStack=true`
//; a flag with no `site/` build fails synth, and a build folder alone changes nothing.
// Region eu-west-1 (AGENTS.md rule 1) - CloudFront itself is global-edge, the stack resources are regional.
import { App, Stack, RemovalPolicy, type StackProps } from 'aws-cdk-lib';
import type { Construct } from 'constructs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { StaticSiteConstruct } from './constructs/static-site-construct.js';
import { ENV } from './config.js';
import { assertEuWest1 } from './region.js';
import { scopedName } from './deployment-name.js';

const HERE = dirname(fileURLToPath(import.meta.url));
export const DOCS_SITE_PATH = join(HERE, '..', 'site'); // zensical build output (`zensical build`)

interface DocsStackProps extends StackProps {
  readonly sourcePath: string;
  readonly isProd: boolean;
}

class DocsStack extends Stack {
  constructor(scope: Construct, id: string, props: DocsStackProps) {
    super(scope, id, props);
    assertEuWest1(this);
    new StaticSiteConstruct(this, 'Site', {
      sourcePath: props.sourcePath,
      removalPolicy: props.isProd ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY,
    });
  }
}

// Publish the documentation site (multi-page HTML). Build it first: `zensical build`.
export const buildDocsStack = (app: App, isProd: boolean): DocsStack => {
  return new DocsStack(app, scopedName(app, 'RagDocsStack'), {
    env: ENV,
    terminationProtection: isProd,
    sourcePath: DOCS_SITE_PATH,
    isProd,
  });
};
