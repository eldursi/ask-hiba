// Shared helpers for the chat UI tests: the Backstage fakes, canned answers and `mountChat`.
// Each test file keeps its own `vi.mock` of `@backstage/core-plugin-api` (vitest hoists it per file).
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { StrictMode } from 'react';
import { expect } from 'vitest';
import type { AskHibaAnswer } from '../../src/chat/types.js';
import { AskHibaChatWidget } from '../../src/components/AskHibaChatWidget.js';
import { json, renderInTheme, setUpBackstage, type FetchCall } from '../backstage-fakes.js';

export type Respond = (call: FetchCall) => Response | Promise<Response>;

export const groundedAnswer: AskHibaAnswer = {
  answer: 'The sky is blue because of **Rayleigh scattering**.',
  citations: [
    {
      title: 'Sky FAQ',
      sourceUri: 'https://docs.example.com/sky',
    },
  ],
  refused: false,
  traceId: 'trace-grounded-1',
};

export const refusalAnswer: AskHibaAnswer = {
  answer: '',
  citations: [],
  refused: true,
  traceId: 'trace-refused-1',
};

/** Answers `/query` with `body` and `/feedback` with ok; anything else is a 404. */
export const answering =
  (body: unknown = groundedAnswer): Respond =>
  (call) => {
    if (call.url.endsWith('/query')) return json(200, body);
    if (call.url.endsWith('/feedback')) return json(200, { ok: true });
    return json(404, {});
  };

/** A fetch that hangs until its signal fires, like a real request to a wedged backend. */
export const hanging = (): { respond: Respond; signals: AbortSignal[] } => {
  const signals: AbortSignal[] = [];
  const respond: Respond = ({ init }) => {
    const signal = init?.signal;
    if (signal) signals.push(signal);
    return new Promise<Response>((_resolve, reject) => {
      if (!signal) return;
      if (signal.aborted) {
        reject(signal.reason);
        return;
      }
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    });
  };
  return { respond, signals };
};

/** Mounts the widget and opens its panel. `thread` is the scrolling element that holds the turns. */
export const mountChat = async (respond: Respond, { strict = false } = {}) => {
  const backstage = setUpBackstage({ respond });
  const widget = <AskHibaChatWidget />;
  renderInTheme(strict ? <StrictMode>{widget}</StrictMode> : widget);
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: 'Search - Ask HIBA' }));
  const panel = await screen.findByRole('dialog', { name: 'Search - Ask HIBA' });
  const input = within(panel).getByRole('textbox', { name: /ask a question/i });
  // The panel moves focus to the box when its slide-in ends; wait for that, or it can land in
  // the middle of a test that has already moved focus elsewhere.
  await waitFor(() => expect(input).toHaveFocus());
  // The announcer is the only status region before the first answer; the thread follows it.
  const announcer = within(panel).getByRole('status');
  const thread = announcer.nextElementSibling as HTMLElement;
  return { ...backstage, user, panel, input, announcer, thread };
};

export const askQuestion = async (
  chat: { user: ReturnType<typeof userEvent.setup>; input: HTMLElement },
  question: string,
): Promise<void> => {
  await chat.user.type(chat.input, question);
  await chat.user.keyboard('{Enter}');
};

/** Types and submits without user-event, which fake timers would stall. */
export const typeAndSubmit = (input: HTMLElement, question: string): void => {
  fireEvent.change(input, { target: { value: question } });
  fireEvent.submit(input.closest('form') as HTMLFormElement);
};

export const feedbackBody = (calls: FetchCall[]) =>
  JSON.parse(String(calls.find((c) => c.url.endsWith('/feedback'))?.init?.body));

// The border colours of a notice in the default Material UI theme, as jsdom reports them.
export const NOTICE_BORDER = { warning: 'rgb(255, 152, 0)', error: 'rgb(244, 67, 54)' } as const;

/** The notice box around a text: the nearest ancestor with a coloured left border. */
export const noticeAround = (text: HTMLElement): HTMLElement => {
  for (let el = text.parentElement; el; el = el.parentElement) {
    if (getComputedStyle(el).borderLeftStyle === 'solid') return el;
  }
  throw new Error('no notice around the text');
};
