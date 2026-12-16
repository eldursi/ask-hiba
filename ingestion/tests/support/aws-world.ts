// The AWS side of a handler test. A handler builds its own SDK clients, so a test replaces the client classes
// with `vi.mock` (see `import-handlers.test.ts`); each mocked client sends its commands to the fake that the test
// puts here. The command classes stay the real ones.
import type { FakeDynamo } from './fake-dynamo.js';
import type { FakeS3 } from './fake-s3.js';

export interface Sender {
  readonly send: (command: any) => Promise<any>;
}

export const aws: { s3?: FakeS3; dynamo?: FakeDynamo; secrets?: Sender } = {};

/** A client class whose `send` goes to the fake chosen at call time. */
export const clientTo = (pick: () => Sender | undefined) =>
  class {
    send(command: unknown): Promise<unknown> {
      return pick()!.send(command);
    }
  };
