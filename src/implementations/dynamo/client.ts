// DynamoDB document-client factories (region and retry budgets from aws-client-config.ts).
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import {
  AWS_REGION,
  MAX_ATTEMPTS_FOR_DYNAMO_READS,
  MAX_ATTEMPTS_PER_APPLICATION_EXECUTION,
} from '../aws-client-config.js';

// The document client marshals plain JS objects, so implementations never touch raw AttributeValue
// shapes. 1 SDK attempt: it sends the cost-guard counter update.
export const makeDynamoDocumentClient = (): DynamoDBDocumentClient => {
  return DynamoDBDocumentClient.from(
    new DynamoDBClient({
      region: AWS_REGION,
      maxAttempts: MAX_ATTEMPTS_PER_APPLICATION_EXECUTION,
    }),
  );
};

// The read client: the Spend stop GetItem and the freshness BatchGetItem. A read is safe to
// retry, so it makes 3 SDK attempts. Send no write through it.
export const makeDynamoReadClient = (): DynamoDBDocumentClient => {
  return DynamoDBDocumentClient.from(
    new DynamoDBClient({
      region: AWS_REGION,
      maxAttempts: MAX_ATTEMPTS_FOR_DYNAMO_READS,
    }),
  );
};
