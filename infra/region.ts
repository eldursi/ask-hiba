// assertEuWest1: the one stack-level region check (AGENTS.md rule 1). Each stack calls it in its
// constructor, so a stack built outside buildApp() still fails fast in another region. A token
// region means an env-agnostic synth, which is skipped. Kept out of config.ts because that file is
// bundled into the Budget watcher Lambda and must not import aws-cdk-lib.
import { Token, type Stack } from 'aws-cdk-lib';

export const assertEuWest1 = (stack: Stack): void => {
  if (!Token.isUnresolved(stack.region) && stack.region !== 'eu-west-1') {
    throw new Error(`${stack.node.id} must deploy to eu-west-1 (AGENTS.md rule 1); got ${stack.region}`);
  }
};
