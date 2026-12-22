// API protection modes for the /query REST API. A mode is named in API_PROTECTION_MODES
// (contracts/query-settings.ts, which parses context `apiProtection` for synth, cold start and the
// production config) and gets its resources here; the type check makes both lists agree. Two modes exist:
//   - `none` (default): the public API, by owner decision;
//   - `secret-header`: the query Lambda accepts a request only when `x-rag-shared-secret` equals a
//     Secrets Manager secret this mode creates; the Owner sets the value in AWS and in the
//     Backstage backend plugin (`rag.sharedSecret`). It is the control for anonymous cap exhaustion.
import { Secret, type ISecret } from 'aws-cdk-lib/aws-secretsmanager';
import type { Construct } from 'constructs';
import type { ApiProtectionMode } from '../contracts/query-settings.js';

// What a mode contributes. `sharedSecret`: a secret the query Lambda must find in `x-rag-shared-secret`; the
// construct wires its ARN, the read grant and the secrets extension (given the construct scope).
export interface ApiProtection {
  readonly sharedSecret?: ISecret;
}

const MODES = {
  none: () => ({}), // no policy, no authorizer: public by owner decision
  'secret-header': (scope: Construct) => ({
    // Logical id `ProxySecret`. CDK fills it with a random value; the Owner may keep that value
    // or replace it with put-secret-value, then sets the same value as `rag.sharedSecret` in Backstage.
    sharedSecret: new Secret(scope, 'ProxySecret', {
      description:
        'RAG API shared secret: the x-rag-shared-secret header value (apiProtection secret-header, ADR-0020)',
    }),
  }),
} as const satisfies Record<ApiProtectionMode, (scope: Construct) => ApiProtection>;

export const apiProtection = (mode: ApiProtectionMode, scope: Construct): ApiProtection => {
  return (MODES as Record<ApiProtectionMode, (scope: Construct) => ApiProtection>)[mode](scope);
};
