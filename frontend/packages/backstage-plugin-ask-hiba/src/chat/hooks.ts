/** React hooks on top of `AskHibaClient`: request state, the conversation thread and feedback. */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { AskHibaClient } from './client.js';
import { ASK_HIBA_CANCEL_ABORT_REASON, ASK_HIBA_QUERY_TIMEOUT_MS, ASK_HIBA_TIMEOUT_ABORT_REASON } from './errors.js';
import { NEW_CONVERSATION, addTurn, type AskHibaConversation } from './conversation.js';
import type { AskHibaFeedbackInput, AskHibaResult } from './types.js';

/** What `useAskHibaQuery` returns. */
interface UseAskHibaQueryResult {
  /**
   * Asks one question. Resolves to the result it stored, or null when the result was dropped (a
   * newer question overtook it, or the tree unmounted).
   */
  ask: (text: string, sessionId?: string) => Promise<AskHibaResult | null>;
  /** Stops the in-flight request, if any. The result comes back as `kind: 'cancelled'`. */
  cancel: () => void;
  /**
   * Drops the in-flight request at once: aborts it, ignores its result and clears `loading`, without
   * waiting for the client to settle.
   */
  dropInFlight: () => void;
  loading: boolean;
}

/**
 * Drives a single `AskHibaClient.query()` call and tracks its loading state.
 *
 * This hook is the only loading-state owner for the chat, so the
 * three things that can go wrong with an in-flight request are handled once, here:
 *
 * 1. **It never comes back.** Every call carries the `ASK_HIBA_QUERY_TIMEOUT_MS` deadline, after which the request
 *    is aborted and reported as `kind: 'timeout'`, so a wedged backend cannot leave the UI
 *    in the loading state.
 * 2. **The tree unmounts while it is in flight.** The request is aborted on unmount, so the
 *    browser does not hold a socket for a page nobody is looking at, and its response is dropped.
 * 3. **A newer question supersedes it.** Two Enter presses in the same frame both observe
 *    `loading === false` (`setLoading(true)` has not flushed yet), so the component-level guard
 *    cannot stop the second. A monotonic request id decides which response is allowed to land.
 */
export const useAskHibaQuery = (client: AskHibaClient): UseAskHibaQueryResult => {
  const [loading, setLoading] = useState(false);

  /** Monotonic: only the response whose id is still the latest may write state. */
  const latestRequestId = useRef(0);
  const inFlight = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      // Bumping the id drops the in-flight response, so `ask` resolves to null after unmount.
      latestRequestId.current += 1;
      inFlight.current?.abort(ASK_HIBA_CANCEL_ABORT_REASON);
      inFlight.current = null;
    };
  }, []);

  const cancel = useCallback(() => {
    inFlight.current?.abort(ASK_HIBA_CANCEL_ABORT_REASON);
  }, []);

  const dropInFlight = useCallback(() => {
    latestRequestId.current += 1;
    inFlight.current?.abort(ASK_HIBA_CANCEL_ABORT_REASON);
    inFlight.current = null;
    setLoading(false);
  }, []);

  const ask = useCallback(
    async (text: string, sessionId?: string) => {
      const requestId = latestRequestId.current + 1;
      latestRequestId.current = requestId;

      // A newer question cancels the older one rather than racing it: the answer is already
      // unwanted, and the socket is better released than left to finish into a void.
      inFlight.current?.abort(ASK_HIBA_CANCEL_ABORT_REASON);

      const controller = new AbortController();
      inFlight.current = controller;

      // Not `AbortSignal.any([controller.signal, AbortSignal.timeout(ms)])`: a composed signal does
      // not say which input fired, so a timeout and a Stop could not get different copy. It also
      // needs Safari 17.4+, and the Backstage host's browser floor is not ours to choose.
      const timer = setTimeout(() => controller.abort(ASK_HIBA_TIMEOUT_ABORT_REASON), ASK_HIBA_QUERY_TIMEOUT_MS);

      setLoading(true);
      try {
        const next = await client.query(text, { sessionId, signal: controller.signal });
        // Drop the response if the tree is gone or a newer ask() has overtaken this one. The id
        // check matters even though the superseded request was aborted above: a host `fetchImpl`
        // need not honour abort, and then a stale answer would land on a fresh one.
        if (requestId !== latestRequestId.current) return null;
        return next;
      } finally {
        clearTimeout(timer);
        if (inFlight.current === controller) inFlight.current = null;
        // Only the newest request may clear `loading` - otherwise a superseded one finishing
        // first would show an idle form while a real request is still running.
        if (requestId === latestRequestId.current) setLoading(false);
      }
    },
    [client],
  );

  return { ask, cancel, dropInFlight, loading };
};

/** What `useAskHibaConversation` returns. */
interface UseAskHibaConversationResult {
  /**
   * Asks a question in this conversation: it sends back the session the last answer ended in.
   * Resolves to the result added to the thread, or null when it was dropped (overtaken or reset).
   */
  ask: (text: string) => Promise<AskHibaResult | null>;
  /** Stops the in-flight request, if any; it shows as a cancelled turn. */
  cancel: () => void;
  /** "New conversation": stops any request and forgets the turns and the session. */
  reset: () => void;
  loading: boolean;
  conversation: AskHibaConversation;
  /** The question in flight, drawn as a bubble until its turn joins the thread; else null. */
  pendingQuestion: string | null;
}

/**
 * The thread the chat shows, on top of `useAskHibaQuery`, which keeps the deadline, cancel and
 * unmount rules. The backend keeps the conversation's memory; this hook keeps the session id and
 * the turns, in memory only (`conversation.ts` says why).
 *
 * A reset bumps a generation counter, so an answer still in flight when the reader starts a new
 * conversation is dropped instead of landing in the new, empty thread.
 *
 * The pending question is tracked by request id, never by its text: the same text can be asked
 * twice. Only the request that still owns the pending question clears it, so a dropped result
 * (overtaken or reset) never clears a newer question's bubble.
 */
export const useAskHibaConversation = (client: AskHibaClient): UseAskHibaConversationResult => {
  const { ask: askOnce, cancel, dropInFlight, loading } = useAskHibaQuery(client);
  const [conversation, setConversation] = useState<AskHibaConversation>(NEW_CONVERSATION);
  /** The latest conversation, read at ask time: a quick second question still sees the newest session. */
  const latest = useRef<AskHibaConversation>(NEW_CONVERSATION);
  const generation = useRef(0);
  const [pending, setPending] = useState<{ id: number; text: string } | null>(null);
  const lastPendingId = useRef(0);

  const ask = useCallback(
    async (text: string) => {
      const started = generation.current;
      const { sessionId } = latest.current;
      lastPendingId.current += 1;
      const id = lastPendingId.current;
      setPending({ id, text });
      const next = await askOnce(text, sessionId);
      if (!next || started !== generation.current) return null;
      latest.current = addTurn(latest.current, text, next);
      setConversation(latest.current);
      setPending((current) => (current?.id === id ? null : current));
      return next;
    },
    [askOnce],
  );

  const reset = useCallback(() => {
    generation.current += 1;
    latest.current = NEW_CONVERSATION;
    dropInFlight();
    setConversation(NEW_CONVERSATION);
    setPending(null);
  }, [dropInFlight]);

  return { ask, cancel, reset, loading, conversation, pendingQuestion: pending?.text ?? null };
};

/** Where a feedback post is: not sent, in flight, sent or failed. */
type UseAskHibaFeedbackState = 'idle' | 'sending' | 'sent' | 'error';

/** What `useAskHibaFeedback` returns: `submit` posts 1 feedback, `state` says where it is. */
interface UseAskHibaFeedbackResult {
  submit: (input: AskHibaFeedbackInput) => Promise<void>;
  state: UseAskHibaFeedbackState;
}

/**
 * Drives a single `AskHibaClient.submitFeedback()` call and tracks its lifecycle state.
 *
 * Feedback gets the unmount half of the same treatment as `useAskHibaQuery` (abort the post, set no
 * state afterwards) but no deadline: a report that takes a while is still worth landing, and
 * there is no spinner blocking the user on it.
 */
export const useAskHibaFeedback = (client: AskHibaClient): UseAskHibaFeedbackResult => {
  const [state, setState] = useState<UseAskHibaFeedbackState>('idle');
  const inFlight = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      inFlight.current?.abort(ASK_HIBA_CANCEL_ABORT_REASON);
      inFlight.current = null;
    };
  }, []);

  const submit = useCallback(
    async (input: AskHibaFeedbackInput) => {
      inFlight.current?.abort(ASK_HIBA_CANCEL_ABORT_REASON);
      const controller = new AbortController();
      inFlight.current = controller;

      setState('sending');
      try {
        const { ok } = await client.submitFeedback(input, { signal: controller.signal });
        // Unmount and a newer submit both abort this controller.
        if (controller.signal.aborted) return;
        setState(ok ? 'sent' : 'error');
      } finally {
        if (inFlight.current === controller) inFlight.current = null;
      }
    },
    [client],
  );

  return { submit, state };
};
