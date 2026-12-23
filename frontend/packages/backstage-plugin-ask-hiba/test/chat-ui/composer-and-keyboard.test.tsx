// The question box and its keyboard rules, through `AskHibaChatWidget`.
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { ASK_HIBA_QUERY_TIMEOUT_MS } from '../../src/chat/errors.js';
import { json } from '../backstage-fakes.js';
import { groundedAnswer, answering, hanging, mountChat, askQuestion, typeAndSubmit } from './helpers.js';

vi.mock('@backstage/core-plugin-api', async (importOriginal) => {
  const { fakeUseApi } = await import('../backstage-fakes.js');
  return { ...(await importOriginal<object>()), useApi: fakeUseApi };
});

// Input properties a keyboard or screen-reader user can feel.
describe('chat: question box', () => {
  it('does not submit when Enter confirms an IME candidate', async () => {
    const { input, calls } = await mountChat(answering());

    await userEvent.type(input, 'ログイン');
    // The IME's own Enter. Without `isComposing` it would submit a half-typed question and spend
    // a daily-cap unit.
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
    // Flush microtasks first. `ask()` reaches fetch asynchronously, so asserting the absence of a
    // call synchronously here passes whether or not the guard exists.
    await act(async () => {
      await Promise.resolve();
    });
    expect(
      calls.filter((c) => c.url.endsWith('/query')),
      'an IME confirmation is not a question',
    ).toHaveLength(0);

    // The same key, once composition has ended, must still submit - so the guard cannot be
    // "fixed" by simply never submitting on Enter.
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(calls.filter((c) => c.url.endsWith('/query'))).toHaveLength(1));
  });

  it('adds a line on Shift+Enter instead of sending', async () => {
    const { user, input, calls } = await mountChat(answering());
    await user.type(input, 'line one{Shift>}{Enter}{/Shift}line two');
    expect(input).toHaveValue('line one\nline two');
    expect(calls.filter((c) => c.url.endsWith('/query'))).toHaveLength(0);
  });

  it('describes the box with the keyboard hint, and disables Ask for an empty box', async () => {
    const { input } = await mountChat(answering());
    expect(input).toHaveAccessibleDescription(/Enter to send.*Answers can be wrong/);
    expect(screen.getByRole('button', { name: 'Ask' })).toBeDisabled();
  });

  // Owner decision: the box empties on send and the question shows as the pending bubble; after a
  // failure (error, timeout, Stop) the question comes back, so 1 press sends it again.
  it('empties the question box on send, keeps focus in it, and gives the question back after a Stop', async () => {
    const chat = await mountChat(hanging().respond);
    const { user, input, thread } = chat;

    await askQuestion(chat, 'how do I roll back a deploy?');

    // `disabled` would drop focus to <body> while the request runs; `readOnly` keeps it.
    await waitFor(() => expect(input).toHaveAttribute('readonly'));
    expect(input, 'a disabled field cannot hold focus').not.toBeDisabled();
    expect(document.activeElement).toBe(input);
    expect(input).toHaveValue('');
    expect(within(thread).getByText('how do I roll back a deploy?')).toBeInTheDocument();
    expect(within(thread).getByText('Thinking…')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Stop' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/cancel/i);
    expect(input).toHaveValue('how do I roll back a deploy?');
  });

  it('gives the question back after a timeout', async () => {
    const { input } = await mountChat(hanging().respond);
    vi.useFakeTimers();
    try {
      act(() => typeAndSubmit(input, 'how do I roll back a deploy?'));
      expect(input).toHaveValue('');

      await act(async () => {
        await vi.advanceTimersByTimeAsync(ASK_HIBA_QUERY_TIMEOUT_MS);
        for (let i = 0; i < 20; i += 1) await Promise.resolve();
      });

      expect(screen.getByRole('alert')).toHaveTextContent(/no response after/i);
      expect(input).toHaveValue('how do I roll back a deploy?');
    } finally {
      vi.useRealTimers();
    }
  });

  it('gives the question back after an error, and sends it again with 1 press', async () => {
    let calls = 0;
    const chat = await mountChat((call) => {
      if (!call.url.endsWith('/query')) return json(404, {});
      calls += 1;
      return calls === 1
        ? json(500, { error: 'Something broke.', kind: 'serving/unexpected' })
        : json(200, groundedAnswer);
    });

    await askQuestion(chat, 'why is the sky blue?');
    await screen.findByRole('alert');
    expect(chat.input).toHaveValue('why is the sky blue?');

    await chat.user.keyboard('{Enter}');
    expect(await screen.findByText(/Rayleigh scattering/)).toBeInTheDocument();
    expect(chat.input).toHaveValue('');
  });

  it('keeps the question box empty after an answer', async () => {
    const chat = await mountChat(answering());
    await askQuestion(chat, 'why is the sky blue?');
    await screen.findByText(/Rayleigh scattering/);
    expect(chat.input).toHaveValue('');
  });

  // Send and Stop replace each other, so the focused button unmounts; focus must go back to the box.
  it('keeps focus in the question box after a click on send and a click on Stop', async () => {
    const { user, input } = await mountChat(hanging().respond);

    await user.type(input, 'why is the sky blue?');
    await user.click(screen.getByRole('button', { name: 'Ask' }));
    await screen.findByRole('button', { name: 'Stop' });
    expect(document.activeElement).toBe(input);

    await user.click(screen.getByRole('button', { name: 'Stop' }));
    await screen.findByRole('alert');
    expect(document.activeElement).toBe(input);
  });

  it('keeps focus in the question box when send and Stop are activated from the keyboard', async () => {
    const { user, input } = await mountChat(hanging().respond);

    await user.type(input, 'why is the sky blue?');
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Ask' }));
    await user.keyboard('{Enter}');
    await screen.findByRole('button', { name: 'Stop' });
    expect(document.activeElement).toBe(input);

    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Stop' }));
    await user.keyboard('{Enter}');
    await screen.findByRole('alert');
    expect(document.activeElement).toBe(input);
  });
});
