// The wiring file of the query Lambda (AGENTS.md rule 3). `createProductionApp` wires production from env.
import { AnswerPath } from './modules/answer-path/answer-path.js';
import { AnswerPolicy } from './modules/answering/answer-policy.js';
import { Conversation } from './modules/conversation/conversation.js';
import type { AuditLog } from './modules/interfaces/audit-log.js';
import { GuardrailsGrounding } from './implementations/bedrock/guardrails-grounding.js';
import { BedrockNonAnswerCheck } from './implementations/bedrock/bedrock-non-answer-check.js';
import { ConverseGeneration } from './implementations/bedrock/converse-generation.js';
import { makeBedrockRerankClient, makeBedrockRuntimeClient } from './implementations/bedrock/client.js';
import { hybridRetriever } from './implementations/s3vectors/hybrid-retrieval.js';
import { makeS3VectorsClient } from './implementations/s3vectors/client.js';
import { DynamoCostGuard } from './implementations/dynamo/dynamo-cost-guard.js';
import { DynamoFreshnessCheck } from './implementations/dynamo/dynamo-freshness-check.js';
import { makeDynamoDocumentClient, makeDynamoReadClient } from './implementations/dynamo/client.js';
import { DynamoFeedback } from './implementations/dynamo/dynamo-feedback.js';
import { DynamoConversationStore } from './implementations/dynamo/dynamo-conversation-store.js';
import type { Feedback } from './modules/interfaces/feedback.js';
import { CloudWatchAuditLog } from './implementations/cloudwatch/cloudwatch-audit-log.js';
import { makeCloudWatchLogsClient } from './implementations/cloudwatch/client.js';
import { deadlineAwareClient } from './implementations/request-deadline.js';
import { extensionSecret } from './implementations/secrets/extension-secret.js';
import { readQuerySettings } from '../contracts/query-settings.js';

// The production app. Building the SDK clients makes no network call; calls happen only when a
// request arrives.
interface ProductionApp {
  readonly answerPath: AnswerPath;
  readonly auditLog: AuditLog;
  readonly feedback: Feedback; // the /feedback store
  // secret-header mode only: the expected x-rag-shared-secret value, read once per cold start.
  // Undefined in mode `none`, where the edge checks no header.
  readonly sharedSecret?: () => Promise<string>;
  // The browser origins the API entry admits (context allowedOrigins); empty = no browser access.
  readonly trustedOrigins: readonly string[];
}

export const createProductionApp = (env: NodeJS.ProcessEnv = process.env): ProductionApp => {
  // The one read of the environment (contracts/query-settings.ts): a missing required variable or a
  // bad value fails here, at cold start, with the same message as at synth.
  const settings = readQuerySettings(env);

  // The ARN of the tagged application inference profile that the stack creates.
  const modelArn = settings.modelArn;

  const docClient = deadlineAwareClient(makeDynamoDocumentClient());
  // Reads that spend no model tokens get their own client with 3 SDK attempts: the Spend stop
  // GetItem and the freshness BatchGetItem.
  const dynamoReadClient = deadlineAwareClient(makeDynamoReadClient());

  // The 1 answer path: hybrid retrieve (S3 Vectors QueryVectors, with the query embedded
  // by the Knowledge Base's own model), optional Rerank (RERANKER_MODEL_ARN set), Converse.
  const rerankerModelArn = settings.rerankerModelArn;
  // 1 Bedrock runtime client: Converse, the hybrid embedding, grounding and the non-answer check.
  // `deadlineAwareClient` keeps no state (it reads the current request's signal per call), so 1 wrapper serves all.
  const bedrockRuntime = deadlineAwareClient(makeBedrockRuntimeClient());
  const generation = new ConverseGeneration(
    bedrockRuntime,
    {
      modelArn,
      generationTemperature: settings.generationTemperature,
      generationMaxTokens: settings.generationMaxTokens,
      passagesToModel: settings.passagesToModel,
      retriever: hybridRetriever(bedrockRuntime, deadlineAwareClient(makeS3VectorsClient()), {
        indexArn: settings.vectorIndexArn,
        embeddingModelArn: settings.embeddingModelArn,
        // With a reranker, fetch the candidates; Rerank then keeps passagesToModel of them.
        numberOfResults: rerankerModelArn ? settings.rerankCandidates : settings.numberOfResults,
        suppressDeprecated: settings.suppressDeprecated,
      }),
      // The standalone-question rewrite of a follow-up runs on the non-answer check model when one
      // is set (usually cheaper), else on MODEL_ARN.
      rewriteModelArn: settings.nonAnswerCheckModelArn,
      inputOutputGuardrail: { guardrailId: settings.ioGuardrailId, guardrailVersion: settings.ioGuardrailVersion },
    },
    rerankerModelArn
      ? { client: deadlineAwareClient(makeBedrockRerankClient()), modelArn: rerankerModelArn }
      : undefined,
  );

  const answerPath = new AnswerPath({
    generation,
    // Follow-up conversations, saved after the Answer policy.
    conversation: new Conversation(
      new DynamoConversationStore(docClient, {
        tableName: settings.conversationTableName,
        windowTurns: settings.conversationWindowTurns,
      }),
      settings.conversationWindowTurns,
    ),
    costGuard: new DynamoCostGuard(
      docClient,
      { tableName: settings.systemStateTableName, dailyCap: settings.dailyCap },
      dynamoReadClient,
    ),
    // The sources whose index age each response reports. None (the dev default) leaves the age
    // unknown: every response says `updatedAt: null` and `stale: true`.
    freshnessCheck: new DynamoFreshnessCheck(dynamoReadClient, {
      tableName: settings.systemStateTableName,
      requiredSources: settings.freshnessRequiredSources,
      indexWarnAfterHours: settings.indexWarnAfterHours,
    }),
    answerPolicy: new AnswerPolicy(
      // The grounding guardrail serves only the post-answer Grounding (ApplyGuardrail): one
      // grounding check per answer, in AnswerPolicy. The generation implementation attaches only the separate
      // input-output guardrail (IO_GUARDRAIL_*) in-call.
      new GuardrailsGrounding(bedrockRuntime, {
        guardrailIdentifier: settings.guardrailId,
        guardrailVersion: settings.guardrailVersion,
      }),
      // The non-answer check, on unless NON_ANSWER_CHECK='off': it turns a grounded
      // non-answer into a refusal. It lets the request continue unchecked, so a non-answer check outage never refuses a good answer.
      settings.nonAnswerCheck
        ? new BedrockNonAnswerCheck(bedrockRuntime, { modelArn: settings.nonAnswerCheckModelArn ?? modelArn })
        : undefined,
    ),
  });

  const feedback = new DynamoFeedback(docClient, { tableName: settings.feedbackTableName });

  // Not deadline-aware: the audit write runs after the answer deadline, outside `withRequestDeadline`,
  // so there is no request signal for a wrapper to read.
  const auditLog = new CloudWatchAuditLog(makeCloudWatchLogsClient(), {
    logGroupName: settings.auditLogGroup,
    logStreamName: settings.auditLogStream,
  });

  // API protection mode. Unset is `none`; an unknown value failed above, not open.
  let sharedSecret: (() => Promise<string>) | undefined;
  if (settings.apiProtection === 'secret-header') {
    if (!settings.apiProtectionSecretArn) throw new Error('missing required env var: API_PROTECTION_SECRET_ARN');
    sharedSecret = extensionSecret(settings.apiProtectionSecretArn, env);
  }

  return {
    answerPath,
    auditLog,
    feedback,
    trustedOrigins: settings.allowedOrigins,
    ...(sharedSecret ? { sharedSecret } : {}),
  };
};
