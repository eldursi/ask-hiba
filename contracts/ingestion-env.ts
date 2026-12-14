// Environment variable names of the ingestion Lambdas. The infra constructs write them and the handlers
// in ingestion/handlers read them, so each name has 1 home here (tests/one-home-constants.test.ts).
// Platform variables (AWS_REGION, LAMBDA_TASK_ROOT) are not ours and stay out. Pure: no AWS SDK, no CDK.
export const INGESTION_ENV = {
  // Every importer and the cleanup Lambda.
  SOURCE_NAME: 'SOURCE_NAME',
  S3_BUCKET: 'S3_BUCKET',
  SYSTEM_STATE_TABLE_NAME: 'SYSTEM_STATE_TABLE_NAME',
  // Importers.
  REQUESTS_PER_MINUTE: 'REQUESTS_PER_MINUTE',
  CONCURRENCY: 'CONCURRENCY',
  GITLAB_BASE_URL: 'GITLAB_BASE_URL',
  GITLAB_TOKEN_SECRET_ARN: 'GITLAB_TOKEN_SECRET_ARN',
  CONFLUENCE_BASE_URL: 'CONFLUENCE_BASE_URL',
  CONFLUENCE_SECRET_ARN: 'CONFLUENCE_SECRET_ARN',
  // The accept and finalise steps of the index state machine.
  DATA_SOURCES: 'DATA_SOURCES',
  KNOWLEDGE_BASE_ID: 'KNOWLEDGE_BASE_ID',
  IMPORT_OWNERSHIP_SECONDS: 'IMPORT_OWNERSHIP_SECONDS',
  INDEX_OWNERSHIP_SECONDS: 'INDEX_OWNERSHIP_SECONDS',
  DRAIN_SECONDS: 'DRAIN_SECONDS',
  METRIC_NAMESPACE: 'METRIC_NAMESPACE',
  METRIC_NAME: 'METRIC_NAME',
  // The queue consumer.
  STATE_MACHINE_ARN: 'STATE_MACHINE_ARN',
} as const;
