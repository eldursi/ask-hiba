/**
 * Keeps the production lifecycle boundary at the CDK entry point as well as
 * in scripts/deploy-production.ts. A raw `cdk deploy --context env=prod`
 * must not be able to bypass GitLab's reviewed-artifact and manual-approval
 * flow from a developer laptop.
 */
export const isProductionContext = (
  environment: unknown,
  gitlabCi: string | undefined = process.env.GITLAB_CI,
): boolean => {
  const isProduction = environment === 'prod';
  if (isProduction && gitlabCi !== 'true') {
    throw new Error('CDK production context is GitLab CI only; use the protected deployment:production job');
  }
  return isProduction;
};
