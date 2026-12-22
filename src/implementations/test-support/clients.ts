// Shared test helpers for implementation tests: mock SDK clients and SDK-shaped errors. Test code only.
import type { AwsSendClient } from '../aws-send-client.js';

export const TEST_MODEL_ARN = 'arn:aws:bedrock:eu-west-1:111122223333:inference-profile/eu.test-model';

// An SDK-shaped error: the AWS SDK v3 signals the failure class through `name`.
export const namedError = (name: string, message = `${name} boom`): Error => {
  return Object.assign(new Error(message), { name });
};

// A client that records each command and each command's input, and answers with `reply`.
// A thrown reply is a failed call.
export const recordingClient = (
  reply: (input: any, command: unknown) => unknown = () => ({}),
): AwsSendClient & { inputs: any[]; commands: unknown[] } => {
  const inputs: any[] = [];
  const commands: unknown[] = [];
  return {
    inputs,
    commands,
    async send(command: unknown) {
      const input = (command as { input?: unknown }).input;
      inputs.push(input);
      commands.push(command);
      return reply(input, command);
    },
  };
};

// A client that returns `response` to every call, or throws it when it is an Error. Sent commands
// go into `sent`.
export const clientReturning = (response: unknown, sent: unknown[] = []): AwsSendClient & { sent: unknown[] } => {
  return {
    sent,
    async send(command: unknown): Promise<unknown> {
      sent.push(command);
      if (response instanceof Error) throw response;
      return response;
    },
  };
};

// A client whose every call fails with an SDK-shaped error.
export const failingClient = (name = 'Error', message = 'DynamoDB unavailable'): AwsSendClient => {
  return {
    async send() {
      throw namedError(name, message);
    },
  };
};
