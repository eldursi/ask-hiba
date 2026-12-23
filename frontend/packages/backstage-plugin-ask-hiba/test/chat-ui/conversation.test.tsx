// The thread: announcements, copy, scrolling, follow-ups and New conversation, through `AskHibaChatWidget`.
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { json, type FetchCall } from '../backstage-fakes.js';
import { groundedAnswer, refusalAnswer, answering, mountChat, askQuestion, noticeAround } from './helpers.js';

vi.mock('@backstage/core-plugin-api', async (importOriginal) => {
  const { fakeUseApi } = await import('../backstage-fakes.js');
  return { ...(await importOriginal<object>()), useApi: fakeUseApi };
});

describe('chat: React.StrictMode', () => {
  // StrictMode runs effects twice on mount; the chat must still send 1 request and show 1 answer.
  it('answers a question once when mounted under StrictMode', async () => {
    const chat = await mountChat(answering(), { strict: true });

    await askQuestion(chat, 'why is the sky blue?');

    expect(await screen.findByText(/Rayleigh scattering/)).toBeInTheDocument();
    expect(chat.calls.filter((c) => c.url.endsWith('/query'))).toHaveLength(1);
  });
});

describe('chat: layout and announcements', () => {
  // The thread holds its own status and alert regions; a live thread around them reads each twice.
  // A new turn is announced instead by 1 short line in a status region outside the thread.
  it('announces a new answer once, in 1 status line outside the thread, not a live thread', async () => {
    const chat = await mountChat(answering());
    expect(chat.thread).not.toHaveAttribute('aria-live');

    await askQuestion(chat, 'why is the sky blue?');
    await screen.findByText(/Rayleigh scattering/);

    expect(chat.announcer).toHaveAttribute('role', 'status');
    expect(chat.thread.contains(chat.announcer)).toBe(false);
    expect(chat.announcer).toHaveTextContent(/^Answer ready$/);
  });

  it('announces a refusal as "No answer found", and the refusal box is not a second status region', async () => {
    const chat = await mountChat(answering(refusalAnswer));
    await askQuestion(chat, 'something totally ungrounded');
    const notice = noticeAround(await screen.findByText(/couldn.t find an answer/i));

    expect(chat.announcer).toHaveTextContent(/^No answer found$/);
    expect(notice).not.toHaveAttribute('role');
  });

  it('shows an empty state with no example questions before the first question', async () => {
    const { thread } = await mountChat(answering());
    expect(within(thread).getByText('Ask a question about the internal docs')).toBeInTheDocument();
    expect(within(thread).queryAllByRole('button')).toHaveLength(0);
  });

  it('puts the thread above the question box and the question in the thread', async () => {
    const chat = await mountChat(answering());
    await askQuestion(chat, 'why is the sky blue?');
    await screen.findByText(/Rayleigh scattering/);
    expect(screen.queryByText('Ask a question about the internal docs')).not.toBeInTheDocument();
    expect(chat.thread.compareDocumentPosition(chat.input) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(chat.thread).getByText('why is the sky blue?')).toBeInTheDocument();
  });

  it('copies the answer text', async () => {
    const chat = await mountChat(answering());
    await askQuestion(chat, 'why is the sky blue?');
    await screen.findByText(/Rayleigh scattering/);
    // user-event puts a clipboard stub on navigator; read it back.
    await chat.user.click(screen.getByRole('button', { name: 'Copy answer' }));
    expect(await navigator.clipboard.readText()).toBe(groundedAnswer.answer);
    expect(await screen.findByRole('button', { name: 'Copied' })).toBeInTheDocument();
    // A changed button name is not read out by itself: a status line says it.
    expect(screen.getByText('Copied', { selector: '[role="status"]' })).toBeInTheDocument();
  });

  // On plain http there is no `navigator.clipboard`: a copy button there would do nothing.
  it('shows no copy button when the clipboard API is missing', async () => {
    const chat = await mountChat(answering());
    // user-event installs its clipboard stub in setup(); remove it after that.
    const original = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
    try {
      await askQuestion(chat, 'why is the sky blue?');
      await screen.findByText(/Rayleigh scattering/);
      expect(screen.queryByRole('button', { name: 'Copy answer' })).not.toBeInTheDocument();
    } finally {
      if (original) Object.defineProperty(navigator, 'clipboard', original);
      else delete (navigator as { clipboard?: unknown }).clipboard;
    }
  });

  it('says "Copy failed" when the clipboard refuses', async () => {
    const chat = await mountChat(answering());
    const original = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    const writeText = vi.fn().mockRejectedValue(new Error('denied'));
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    try {
      await askQuestion(chat, 'why is the sky blue?');
      await screen.findByText(/Rayleigh scattering/);
      fireEvent.click(screen.getByRole('button', { name: 'Copy answer' }));
      expect(await screen.findByRole('button', { name: 'Copy failed' })).toBeInTheDocument();
      expect(screen.getByText('Copy failed', { selector: '[role="status"]' })).toBeInTheDocument();
    } finally {
      if (original) Object.defineProperty(navigator, 'clipboard', original);
      else delete (navigator as { clipboard?: unknown }).clipboard;
    }
  });

  // While loading, the pending bubble at the bottom stays in view. A long answer is read from its
  // start, so a new turn scrolls its top, not its end, to the top of the thread.
  it('keeps the pending question in view, then scrolls the top of the new turn to the top of the thread', async () => {
    let respond: (response: Response) => void = () => undefined;
    const chat = await mountChat(
      () =>
        new Promise<Response>((resolve) => {
          respond = resolve;
        }),
    );
    const { thread } = chat;
    Object.defineProperty(thread, 'scrollHeight', { configurable: true, value: 640 });
    // Layout jsdom lacks: the thread starts 100 px down the page; the newest turn starts 250 px into
    // the thread's content, so on screen it moves up as the thread scrolls down.
    const TURN_OFFSET = 250;
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const top = this === thread ? 100 : 100 + TURN_OFFSET - thread.scrollTop;
      return { top, bottom: top, left: 0, right: 0, width: 0, height: 0, x: 0, y: top, toJSON: () => ({}) };
    });

    try {
      await askQuestion(chat, 'why is the sky blue?');
      await screen.findByRole('button', { name: 'Stop' });
      expect(thread.scrollTop).toBe(640);

      await act(async () => respond(json(200, groundedAnswer)));
      await screen.findByText(/Rayleigh scattering/);
      expect(thread.scrollTop).toBe(TURN_OFFSET);
    } finally {
      vi.restoreAllMocks();
    }
  });
});

// Continuing a conversation. The thread keeps every turn; a follow-up sends back the session.
// "New conversation" is in the widget header: `AskHibaChatWidget.test.tsx`.
describe('chat: conversation thread', () => {
  const sessionHeader = (call: FetchCall | undefined) =>
    (call?.init?.headers as Record<string, string> | undefined)?.['x-ask-hiba-session-id'];

  it('keeps earlier turns on screen and continues the session with a follow-up', async () => {
    let queries = 0;
    const chat = await mountChat((call) => {
      if (!call.url.endsWith('/query')) return json(404, {});
      queries += 1;
      return json(200, { ...groundedAnswer, sessionId: 'sess-1', traceId: `trace-${queries}` });
    });

    await askQuestion(chat, 'why is the sky blue?');
    // Wait for answer 1 to be in the thread.
    await waitFor(() => expect(screen.getAllByText(/Rayleigh scattering/)).toHaveLength(1));
    await askQuestion(chat, 'and at sunset?');
    // Wait for answer 2 to be in the thread.
    await waitFor(() => expect(screen.getAllByText(/Rayleigh scattering/)).toHaveLength(2));

    // Both questions and both answers stay in the thread, in order.
    const questions = within(chat.thread)
      .getAllByText(/^(why is the sky blue\?|and at sunset\?)$/)
      .map((q) => q.textContent);
    expect(questions).toEqual(['why is the sky blue?', 'and at sunset?']);
    expect(chat.calls.map(sessionHeader)).toEqual([undefined, 'sess-1']);
  });

  it('clears the pending question and the loading state on New conversation, and the late answer does not appear', async () => {
    let release: (r: Response) => void = () => {};
    let queries = 0;
    const chat = await mountChat((call) => {
      if (!call.url.endsWith('/query')) return json(404, {});
      queries += 1;
      if (queries === 1) return json(200, groundedAnswer);
      return new Promise<Response>((resolve) => {
        release = resolve;
      });
    });

    await askQuestion(chat, 'first question');
    await screen.findByText(/Rayleigh scattering/);
    await askQuestion(chat, 'second question');
    expect(await screen.findByRole('button', { name: 'Stop' })).toBeInTheDocument();
    expect(screen.getAllByText('second question')).toHaveLength(1);

    await chat.user.click(screen.getByRole('button', { name: 'New conversation' }));

    expect(screen.queryByRole('button', { name: 'Stop' })).not.toBeInTheDocument();
    expect(screen.queryByText('second question')).not.toBeInTheDocument();
    await act(async () => {
      release(json(200, { ...groundedAnswer, answer: 'LATE ANSWER' }));
    });
    expect(screen.queryByText(/LATE ANSWER/)).not.toBeInTheDocument();
    expect(screen.queryByText('first question')).not.toBeInTheDocument();
    // The late answer did not put the question back either.
    expect(chat.input).toHaveValue('');
  });
});
