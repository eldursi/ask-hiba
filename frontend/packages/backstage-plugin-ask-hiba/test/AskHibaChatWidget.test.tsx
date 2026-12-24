// The floating "HIBA" widget: a Fab that opens a right-hand panel with the chat.
// Everything below the Backstage API fakes is real: the widget, `useAskHibaClient`, `AskHibaClient`,
// `Thread` and `Composer`. Chat behaviour (answers, refusals, errors, the thread) is pinned
// once, in `test/chat-ui/`; this file pins what the panel adds.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createTheme } from '@material-ui/core';
import { getContrastRatio } from '@material-ui/core/styles';
import { render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import fixture from './fixtures/query-response.json' with { type: 'json' };
import { json, renderInTheme, setUpBackstage, type FetchCall } from './backstage-fakes.js';
import { HibaWordmark, wordmarkColors } from '../src/components/HibaLogo.js';
import { AskHibaChatWidget } from '../src/components/AskHibaChatWidget.js';

vi.mock('@backstage/core-plugin-api', async (importOriginal) => {
  const { fakeUseApi } = await import('./backstage-fakes.js');
  return { ...(await importOriginal<object>()), useApi: fakeUseApi };
});

const mountWidget = (respond: (call: FetchCall) => Response | Promise<Response>) => {
  const backstage = setUpBackstage({ respond });
  renderInTheme(<AskHibaChatWidget />);
  return backstage;
};

const openPanel = async () => {
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: 'Search - Ask HIBA' }));
  return { user, panel: await screen.findByRole('dialog', { name: 'Search - Ask HIBA' }) };
};

/** Opens the panel, asks a question and waits for the answer area to settle. */
const ask = async (respond: (call: FetchCall) => Response | Promise<Response>) => {
  const backstage = mountWidget(respond);
  const { user, panel } = await openPanel();
  await user.type(within(panel).getByRole('textbox', { name: /ask a question/i }), 'how do I roll back?');
  await user.keyboard('{Enter}');
  await waitFor(() => expect(within(panel).queryByText(/Thinking/)).toBeNull());
  return { ...backstage, user, panel };
};

describe('AskHibaChatWidget: logo', () => {
  it('shows the visible text HIBA on the open button, which keeps its accessible name', () => {
    mountWidget(() => json(404, {}));
    const fab = screen.getByRole('button', { name: 'Search - Ask HIBA' });
    expect(fab.textContent).toBe('Search - Ask HIBA');
    expect(fab.querySelector('svg[aria-hidden="true"]')).toBeTruthy();
  });

  it('draws the wordmark in the panel header, hidden from assistive technology, and still names the dialog HIBA', async () => {
    mountWidget(() => json(404, {}));
    const { panel } = await openPanel();
    const heading = within(panel).getByRole('heading', { name: 'Search - Ask HIBA' });
    expect(heading.querySelector('svg[aria-hidden="true"]')).toBeTruthy();
    expect(panel.getAttribute('aria-labelledby')).toBe(heading.id);
  });

  it('keeps the wordmark paths equal to docs/assets/wordmark.svg', () => {
    const file = join(dirname(fileURLToPath(import.meta.url)), '../../../../docs/assets/wordmark.svg');
    const fromFile = [...readFileSync(file, 'utf8').matchAll(/ d="([^"]+)"/g)].map((m) => m[1]);
    const { container } = render(<HibaWordmark />);
    const fromComponent = [...container.querySelectorAll('path')].map((p) => p.getAttribute('d'));
    expect(fromFile).toHaveLength(4);
    expect(fromComponent).toEqual(fromFile);
  });
});

describe('AskHibaChatWidget: wordmark colours', () => {
  it.each(['light', 'dark'] as const)('the %s wordmark green has at least 3:1 contrast on the panel', (type) => {
    const paper = createTheme({ palette: { type } }).palette.background.paper;
    const ratio = getContrastRatio(wordmarkColors[type], paper);
    expect(ratio).toBeGreaterThanOrEqual(3);
  });
});

describe('AskHibaChatWidget: open and close', () => {
  it('shows a closed Fab that names its panel and opens it on click', async () => {
    mountWidget(() => json(404, {}));
    const fab = screen.getByRole('button', { name: 'Search - Ask HIBA' });
    expect(fab.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('dialog')).toBeNull();

    const { panel } = await openPanel();

    expect(fab.getAttribute('aria-expanded')).toBe('true');
    expect(fab.getAttribute('aria-controls')).toBe(panel.id);
    expect(within(panel).getByRole('heading', { name: 'Search - Ask HIBA' })).toBeTruthy();
  });

  it('moves focus to the question field when the panel opens', async () => {
    mountWidget(() => json(404, {}));
    const { panel } = await openPanel();
    const field = within(panel).getByRole('textbox', { name: /ask a question/i });
    await waitFor(() => expect(document.activeElement).toBe(field));
  });

  it('closes on Esc and gives focus back to the Fab', async () => {
    mountWidget(() => json(404, {}));
    const { user } = await openPanel();

    await user.keyboard('{Escape}');

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const fab = screen.getByRole('button', { name: 'Search - Ask HIBA' });
    expect(fab.getAttribute('aria-expanded')).toBe('false');
    await waitFor(() => expect(document.activeElement).toBe(fab));
  });

  it('closes from the close button and keeps the answer for the next open', async () => {
    const { user, panel } = await ask(() => json(200, fixture));
    expect(within(panel).getByText('Release runbook')).toBeTruthy();

    await user.click(within(panel).getByRole('button', { name: 'Close Ask HIBA' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    const reopened = (await openPanel()).panel;
    expect(within(reopened).getByText('Release runbook')).toBeTruthy();
  });

  it('focuses the question input, not an open feedback textarea, when reopened', async () => {
    const { user, panel } = await ask(() => json(200, fixture));
    await user.click(within(panel).getByRole('button', { name: 'Report a problem with this answer' }));
    const feedbackField = within(panel).getByRole('textbox', { name: 'What went wrong? (optional)' });
    const questionField = within(panel).getByRole('textbox', { name: /ask a question/i });
    expect(feedbackField.tagName).toBe('TEXTAREA');
    expect(questionField).not.toBe(feedbackField);

    await user.click(within(panel).getByRole('button', { name: 'Close Ask HIBA' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    const reopened = (await openPanel()).panel;
    const reopenedQuestionField = within(reopened).getByRole('textbox', { name: /ask a question/i });
    await waitFor(() => expect(document.activeElement).toBe(reopenedQuestionField));
  });
});

describe('AskHibaChatWidget: Backstage refusals', () => {
  // Backstage's own 401/403 body is `{ error: { name, message } }`: `error` is an object, so the
  // client treats it as bodiless and the view-model words it.
  it.each([
    [401, { error: { name: 'AuthenticationError', message: 'Missing credentials' } }],
    [403, { error: { name: 'NotAllowedError', message: 'Forbidden' } }],
  ])('shows a refused %i as "Access refused" with sign-in advice', async (status, body) => {
    const { panel } = await ask(() => json(status, body));

    const alert = within(panel).getByRole('alert');
    expect(within(alert).getByText('Access refused')).toBeTruthy();
    // The owner-approved text.
    expect(alert.textContent).toContain('Your sign-in has expired. Sign in to Backstage again.');
  });
});

// "New conversation" is an icon button in the panel header (owner decision, mock-up A).
describe('AskHibaChatWidget: New conversation', () => {
  const sessionHeader = (call: FetchCall | undefined) =>
    (call?.init?.headers as Record<string, string> | undefined)?.['x-ask-hiba-session-id'];

  it('shows New conversation in the header once there is a turn; it clears the thread and the session', async () => {
    const { calls } = mountWidget(() => json(200, { ...fixture, sessionId: 'sess-1' }));
    const { user, panel } = await openPanel();
    expect(within(panel).queryByRole('button', { name: 'New conversation' })).toBeNull();

    const field = within(panel).getByRole('textbox', { name: /ask a question/i });
    await user.type(field, 'how do I roll back?');
    await user.keyboard('{Enter}');
    await within(panel).findByText('Release runbook');

    // 1 button, in the header before the close button (the thread has no text button).
    const [newConversation, ...others] = within(panel).getAllByRole('button', { name: 'New conversation' });
    expect(others).toHaveLength(0);
    const close = within(panel).getByRole('button', { name: 'Close Ask HIBA' });
    expect(newConversation!.compareDocumentPosition(close) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(newConversation!.compareDocumentPosition(field) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    await user.click(newConversation!);

    expect(within(panel).queryByText('Release runbook')).toBeNull();
    expect(within(panel).queryByText('how do I roll back?')).toBeNull();
    expect(within(panel).queryByRole('button', { name: 'New conversation' })).toBeNull();
    // The button is gone, so focus goes back to the question box.
    expect(document.activeElement).toBe(field);

    await user.type(field, 'something else');
    await user.keyboard('{Enter}');
    await within(panel).findByText('Release runbook');
    const queries = calls.filter((c) => c.url.endsWith('/query'));
    expect(sessionHeader(queries[0])).toBeUndefined();
    expect(sessionHeader(queries[1])).toBeUndefined();
  });
});
