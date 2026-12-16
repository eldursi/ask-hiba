import { describe, expect, it } from 'vitest';
import { isProductionContext } from '../infra/production-deploy-guard.js';

describe('production CDK context guard', () => {
  it('allows a normal local dev context', () => {
    expect(isProductionContext(undefined, undefined)).toBe(false);
  });

  it('refuses a raw production context outside GitLab CI', () => {
    expect(() => isProductionContext('prod', undefined)).toThrow('GitLab CI only');
  });

  it('allows the protected GitLab production context', () => {
    expect(isProductionContext('prod', 'true')).toBe(true);
  });
});
