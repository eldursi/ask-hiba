// CloudWatch Logs client factory (region and retry budget from aws-client-config.ts).
import { CloudWatchLogsClient } from '@aws-sdk/client-cloudwatch-logs';
import { AWS_REGION, MAX_ATTEMPTS_FOR_AUDIT } from '../aws-client-config.js';

export const makeCloudWatchLogsClient = (): CloudWatchLogsClient => {
  return new CloudWatchLogsClient({ region: AWS_REGION, maxAttempts: MAX_ATTEMPTS_FOR_AUDIT });
};
