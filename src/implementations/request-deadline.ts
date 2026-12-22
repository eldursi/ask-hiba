// Lets one Lambda request cancel every SDK call it starts, without threading an AbortSignal
// through the interfaces. The signal comes from `src/modules/serving/request-deadline.ts`.
import type { AwsSendClient } from './aws-send-client.js';
import { currentRequestAbortSignal } from '../modules/serving/request-deadline.js';

export const deadlineAwareClient = (client: AwsSendClient): AwsSendClient => {
  return {
    send(command: unknown, options) {
      const abortSignal = options?.abortSignal ?? currentRequestAbortSignal();
      return client.send(command, abortSignal ? { abortSignal } : undefined);
    },
  };
};
