// Shared log-retention helper: explicit retention on every Lambda and state-machine log group. Lambda's auto-created /aws/lambda/<fn> group defaults to NEVER-EXPIRE, so logs (and
// their storage cost) grow unbounded. We attach an explicit, retention-bounded group instead.
//
// Deliberately uses an explicit LogGroup (passed to the function via `logGroup`), NOT the
// deprecated `logRetention` prop - the latter provisions a custom-resource Lambda per function,
// which both adds cost and would perturb the custom-resource counts in the architecture tests.
import { RemovalPolicy } from 'aws-cdk-lib';
import { LogGroup, RetentionDays } from 'aws-cdk-lib/aws-logs';
import type { Construct } from 'constructs';

// Operational (non-audit) logs: a month is plenty for incident response; audit logs share the
// confirmed one-month policy in their owning stack. DESTROY so a dev `cdk destroy` leaves nothing behind (prod stacks set
// termination protection at the stack level; operational logs are not the audit record).
export const opsLogGroup = (scope: Construct, id: string): LogGroup => {
  return new LogGroup(scope, id, { retention: RetentionDays.ONE_MONTH, removalPolicy: RemovalPolicy.DESTROY });
};
