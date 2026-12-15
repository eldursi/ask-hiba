// The 1 method the control path needs from an AWS SDK v3 client (`DynamoDBDocumentClient`, `SFNClient`,
// `BedrockAgentClient`, `CloudWatchClient`). Tests pass a hand-written fake that answers `send` and throws the
// real SDK error classes. There is no `aws-sdk-client-mock`.
export interface SendClient {
  send(command: unknown): Promise<unknown>;
}
