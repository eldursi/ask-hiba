// Bedrock client factories (region and retry budget from aws-client-config.ts).
import { BedrockAgentRuntimeClient } from '@aws-sdk/client-bedrock-agent-runtime';
import { BedrockRuntimeClient } from '@aws-sdk/client-bedrock-runtime';
import { AWS_REGION, MAX_ATTEMPTS_PER_APPLICATION_EXECUTION } from '../aws-client-config.js';
import { RERANK_REGION } from '../../../contracts/runtime-constants.js';

export const makeBedrockRerankClient = (): BedrockAgentRuntimeClient => {
  return new BedrockAgentRuntimeClient({
    region: RERANK_REGION,
    maxAttempts: MAX_ATTEMPTS_PER_APPLICATION_EXECUTION,
  });
};

// Runtime client: Converse, the hybrid embedding, ApplyGuardrail and the non-answer check.
export const makeBedrockRuntimeClient = (): BedrockRuntimeClient => {
  return new BedrockRuntimeClient({
    region: AWS_REGION,
    maxAttempts: MAX_ATTEMPTS_PER_APPLICATION_EXECUTION,
  });
};
