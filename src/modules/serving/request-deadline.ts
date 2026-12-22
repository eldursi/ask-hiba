// The AWS-free half of the request deadline: an ambient AbortSignal that the serving module sets
// for the answer-producing work. It lives in `modules/` because the serving module owns the
// deadline (the audit write runs outside it), and modules must not import implementations.
// `src/implementations/request-deadline.ts` reads it to cancel SDK calls.
import { AsyncLocalStorage } from 'node:async_hooks';

const requestAbortSignals = new AsyncLocalStorage<AbortSignal>();

/** Runs only the answer-producing work under a request deadline. Audit writes run outside it. */
export const withRequestDeadline = <T>(signal: AbortSignal, work: () => Promise<T>): Promise<T> => {
  return requestAbortSignals.run(signal, work);
};

/**
 * The deadline signal of the in-flight request, or `undefined` outside one. Implementations use this to
 * inherit cancellation without the domain threading an AbortSignal through every interface.
 */
export const currentRequestAbortSignal = (): AbortSignal | undefined => {
  return requestAbortSignals.getStore();
};
