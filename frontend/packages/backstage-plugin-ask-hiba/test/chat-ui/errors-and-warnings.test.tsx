// Failed requests, index warnings and error severity in the chat, through `AskHibaChatWidget`.
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ASK_HIBA_QUERY_TIMEOUT_MS } from '../../src/chat/errors.js';
import { json } from '../backstage-fakes.js';
import {
  groundedAnswer,
  refusalAnswer,
  answering,
  hanging,
  mountChat,
  askQuestion,
  typeAndSubmit,
  NOTICE_BORDER,
} from './helpers.js';

vi.mock('@backstage/core-plugin-api', async (importOriginal) => {
  const { fakeUseApi } = await import('../backstage-fakes.js');
  return { ...(await importOriginal<object>()), useApi: fakeUseApi };
});

describe('chat: a request that does not come back', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('gives up at the deadline and explains that it timed out', async () => {
    const { input } = await mountChat(hanging().respond);
    vi.useFakeTimers();

    act(() => typeAndSubmit(input, 'why is the sky blue?'));
    // While a question is in flight, the send button is the Stop button.
    expect(screen.getByRole('button', { name: 'Stop' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Ask' })).not.toBeInTheDocument();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(ASK_HIBA_QUERY_TIMEOUT_MS);
      // Let the aborted request walk the rest of its promise chain into React state.
      for (let i = 0; i < 20; i += 1) await Promise.resolve();
    });

    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent(/no response after/i);
    expect(alert).toHaveTextContent(/35 seconds/);
    // The form is usable again, rather than stuck read-only.
    expect(input).not.toHaveAttribute('readonly');
    expect(screen.getByRole('button', { name: 'Ask' })).toBeEnabled();
  });

  it('offers a stop control while loading and reports a cancellation as a cancellation', async () => {
    const { respond, signals } = hanging();
    const { input } = await mountChat(respond);

    act(() => typeAndSubmit(input, 'why is the sky blue?'));
    await waitFor(() => expect(signals).toHaveLength(1));

    fireEvent.click(screen.getByRole('button', { name: /stop/i }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/cancel/i);
    expect(alert).not.toHaveTextContent(/no response after/i);
    expect(screen.getByRole('button', { name: 'Ask' })).toBeEnabled();
  });

  it('shows no stop control when nothing is in flight', async () => {
    await mountChat(answering());
    expect(screen.queryByRole('button', { name: /stop/i })).not.toBeInTheDocument();
  });

  it('aborts the in-flight request when the page navigates away mid-query', async () => {
    const { respond, signals } = hanging();
    const { input } = await mountChat(respond);
    act(() => typeAndSubmit(input, 'why is the sky blue?'));
    await waitFor(() => expect(signals).toHaveLength(1));
    expect(signals[0]?.aborted).toBe(false);

    // The Testing Library cleanup unmounts the widget.
    cleanup();

    expect(signals[0]?.aborted).toBe(true);
  });
});

describe('chat: index age', () => {
  const index = (over = {}) => ({
    updatedAt: new Date(Date.now() - 3 * 3_600_000).toISOString(),
    stale: false,
    partial: false,
    ...over,
  });
  /** The colour a browser would store for `color`, so a computed style compares with a theme value. */
  const normalised = (color: string): string => {
    const probe = document.createElement('div');
    probe.style.backgroundColor = color;
    return probe.style.backgroundColor;
  };
  const dotColor = (age: HTMLElement): string => {
    const dot = age.firstElementChild;
    if (!dot) throw new Error('the index age has no dot');
    return getComputedStyle(dot).backgroundColor;
  };

  it.each([
    ['an answer', groundedAnswer],
    ['a refusal', refusalAnswer],
  ])('marks the age line as a warning (amber dot) for a stale index, on %s', async (_name, base) => {
    const chat = await mountChat(answering({ ...base, index: index({ stale: true }) }));
    await askQuestion(chat, 'why is the sky blue?');

    const age = await screen.findByText('Docs last refreshed 3 hours ago');

    expect(dotColor(age)).toBe(normalised('#ff9800'));
    expect(screen.getByText('These docs may be out of date. Recent edits could be missing.')).toBeInTheDocument();
  });

  it('draws the age line with a green dot for a fresh index', async () => {
    const chat = await mountChat(answering({ ...groundedAnswer, index: index() }));
    await askQuestion(chat, 'why is the sky blue?');

    const age = await screen.findByText('Docs last refreshed 3 hours ago');

    expect(dotColor(age)).toBe(normalised('#4caf50'));
  });

  it('shows the age under a paused error', async () => {
    const chat = await mountChat((call) =>
      call.url.endsWith('/query')
        ? json(429, { error: 'Answering is paused.', kind: 'cost/spend-stop', index: index() })
        : json(404, {}),
    );
    await askQuestion(chat, 'why is the sky blue?');
    expect(await screen.findByText('Answering is paused.')).toBeTruthy();
    expect(screen.getByText('Docs last refreshed 3 hours ago')).toBeTruthy();
  });
});

describe('chat: error severity', () => {
  // Both are alerts; only the colours differ, and the border colour shows which.
  it.each([
    { status: 429, kind: 'cost/over-cap', text: 'Daily limit hit.', severity: 'warning' },
    { status: 500, kind: 'serving/unexpected', text: 'Something broke.', severity: 'error' },
  ])('draws $kind as an alert with severity $severity', async ({ status, kind, text, severity }) => {
    const chat = await mountChat(() => json(status, { error: text, kind }));

    await askQuestion(chat, 'why is the sky blue?');

    const alert = (await screen.findByText(text)).closest('[role="alert"]');
    expect(alert).toHaveAttribute('role', 'alert');
    expect(alert).toHaveStyle({ borderLeftColor: NOTICE_BORDER[severity as 'warning' | 'error'] });
  });
});
