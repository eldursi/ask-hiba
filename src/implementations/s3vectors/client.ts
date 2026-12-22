// S3 Vectors client factory (region and retry budget from aws-client-config.ts).
import { S3VectorsClient } from '@aws-sdk/client-s3vectors';
import { AWS_REGION, MAX_ATTEMPTS_PER_APPLICATION_EXECUTION } from '../aws-client-config.js';

export const makeS3VectorsClient = (): S3VectorsClient => {
  return new S3VectorsClient({ region: AWS_REGION, maxAttempts: MAX_ATTEMPTS_PER_APPLICATION_EXECUTION });
};
