// The thumbs-up and report-a-problem control, through `AskHibaChatWidget`.
import { act, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { json } from '../backstage-fakes.js';
import { type Respond, groundedAnswer, answering, mountChat, askQuestion, feedbackBody } from './helpers.js';

vi.mock('@backstage/core-plugin-api', async (importOriginal) => {
  const { fakeUseApi } = await import('../backstage-fakes.js');
  return { ...(await importOriginal<object>()), useApi: fakeUseApi };
});

describe('chat: feedback', () => {
  const askAndWait = async (respond: Respond = answering()) => {
    const chat = await mountChat(respond);
    await askQuestion(chat, 'why is the sky blue?');
    await screen.findByText(/Rayleigh scattering/);
    return chat;
  };

  it('labels the category chips with a plain label, not a heading, and the form has no heading', async () => {
    const { user } = await askAndWait();

    await user.click(screen.getByRole('button', { name: /report a problem/i }));

    expect(screen.getByRole('group', { name: 'Category (optional)' })).toBeInTheDocument();
    const form = screen.getByRole('button', { name: 'Send report' }).closest('form');
    expect(form).not.toBeNull();
    if (form) expect(within(form).queryByRole('heading')).not.toBeInTheDocument();
  });

  it('says in the comment label that the field is optional and has no placeholder', async () => {
    const { user } = await askAndWait();

    await user.click(screen.getByRole('button', { name: /report a problem/i }));

    const field = screen.getByRole('textbox', { name: 'What went wrong? (optional)' });
    expect(field).not.toHaveAttribute('placeholder');
  });

  it('reports a problem: down-vote with a comment posts the right payload', async () => {
    const { user, calls } = await askAndWait();

    await user.click(screen.getByRole('button', { name: /report a problem/i }));
    await user.type(screen.getByLabelText(/what went wrong/i), 'wrong citation');
    await user.click(screen.getByRole('button', { name: 'Send report' }));

    expect(await screen.findByText(/thanks.+reported/i)).toBeInTheDocument();
    expect(feedbackBody(calls)).toEqual({ traceId: 'trace-grounded-1', verdict: 'down', comment: 'wrong citation' });
  });

  it('toggles the report form closed and reopens it with its draft unchanged', async () => {
    const { user } = await askAndWait();
    const report = screen.getByRole('button', { name: /report a problem/i });
    await user.click(report);
    await user.type(screen.getByLabelText(/what went wrong/i), 'Draft report');
    await user.click(report);
    expect(report).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByLabelText(/what went wrong/i)).not.toBeInTheDocument();
    expect(report).toHaveFocus();
    await user.click(report);
    expect(screen.getByLabelText(/what went wrong/i)).toHaveValue('Draft report');
  });

  it('blocks feedback edits while sending and allows them again after a failed send', async () => {
    let finish: (response: Response) => void = () => undefined;
    const { user } = await askAndWait((call) => {
      if (call.url.endsWith('/query')) return json(200, groundedAnswer);
      return new Promise<Response>((resolve) => {
        finish = resolve;
      });
    });
    const report = screen.getByRole('button', { name: /report a problem/i });
    await user.click(report);
    const comment = screen.getByLabelText(/what went wrong/i);
    const outdated = screen.getByRole('button', { name: 'Outdated' });
    const other = screen.getByRole('button', { name: 'Other' });
    await user.type(comment, 'Original comment');
    await user.click(outdated);
    const send = screen.getByRole('button', { name: 'Send report' });
    await user.click(send);
    expect(send).toHaveAttribute('aria-disabled', 'true');
    expect(send).toHaveFocus();
    expect(comment).toHaveAttribute('readonly');
    for (const chip of within(screen.getByRole('group', { name: /category/i })).getAllByRole('button')) {
      expect(chip).toHaveAttribute('aria-disabled', 'true');
    }
    await user.type(comment, ' edit');
    await user.click(other);
    await user.click(report);
    expect(comment).toHaveValue('Original comment');
    expect(outdated).toHaveAttribute('aria-pressed', 'true');
    expect(other).toHaveAttribute('aria-pressed', 'false');
    expect(report).toHaveAttribute('aria-expanded', 'true');
    await act(async () => finish(json(500, { error: 'down', kind: 'serving/unexpected' })));
    expect(await screen.findByText("Couldn't submit feedback. Please try again.")).toHaveAttribute('role', 'alert');
    expect(comment).not.toHaveAttribute('readonly');
    expect(other).toHaveAttribute('aria-disabled', 'false');
    await user.type(comment, ' edit');
    await user.click(other);
    expect(comment).toHaveValue('Original comment edit');
    expect(other).toHaveAttribute('aria-pressed', 'true');
  });

  it('reports a problem: the category is optional and lists the 4 owner labels', async () => {
    const { user } = await askAndWait();
    await user.click(screen.getByRole('button', { name: /report a problem/i }));

    // 1-click category chips: toggle buttons in a labelled group, none chosen at first.
    const group = screen.getByRole('group', { name: /category/i });
    const chips = within(group).getAllByRole('button');
    expect(chips.map((c) => c.textContent)).toEqual(['Not factually correct', 'Outdated', 'Missing source', 'Other']);
    expect(chips.every((c) => c.getAttribute('aria-pressed') === 'false')).toBe(true);
    // A 2nd click on the chosen chip clears the choice: the category stays optional.
    await user.click(chips[1]!);
    expect(chips[1]).toHaveAttribute('aria-pressed', 'true');
    await user.click(chips[1]!);
    expect(chips[1]).toHaveAttribute('aria-pressed', 'false');
  });

  it('reports a problem: a chosen category goes into the feedback payload', async () => {
    const { user, calls } = await askAndWait();

    await user.click(screen.getByRole('button', { name: /report a problem/i }));
    await user.click(
      within(screen.getByRole('group', { name: /category/i })).getByRole('button', { name: 'Outdated' }),
    );
    await user.click(screen.getByRole('button', { name: 'Send report' }));

    expect(await screen.findByText(/thanks.+reported/i)).toBeInTheDocument();
    expect(feedbackBody(calls)).toEqual({ traceId: 'trace-grounded-1', verdict: 'down', category: 'outdated' });
  });

  it('reports a problem from the keyboard: Space picks a chip, focus is never lost after the confirmation', async () => {
    const { user, calls } = await askAndWait();

    screen.getByRole('button', { name: /report a problem/i }).focus();
    await user.keyboard('{Enter}');
    within(screen.getByRole('group', { name: /category/i }))
      .getByRole('button', { name: 'Outdated' })
      .focus();
    await user.keyboard(' ');
    expect(screen.getByRole('button', { name: 'Outdated' })).toHaveAttribute('aria-pressed', 'true');
    screen.getByRole('button', { name: 'Send report' }).focus();
    await user.keyboard('{Enter}');

    const thanks = await screen.findByText(/thanks.+reported/i);
    // The focused button is gone; focus moves to the confirmation, not to the page body.
    expect(document.activeElement).toBe(thanks);
    expect(feedbackBody(calls)).toEqual({ traceId: 'trace-grounded-1', verdict: 'down', category: 'outdated' });
  });

  // Cancel unmounts the focused button: focus goes back to the button that opened the form.
  it('reports a problem from the keyboard: Cancel puts focus on the report button', async () => {
    const { user } = await askAndWait();

    const reportButton = screen.getByRole('button', { name: 'Report a problem with this answer' });
    reportButton.focus();
    await user.keyboard('{Enter}');
    screen.getByRole('button', { name: 'Cancel' }).focus();
    await user.keyboard('{Enter}');

    expect(screen.queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument();
    expect(document.activeElement).toBe(reportButton);
  });

  it('disables thumbs-up while the report form is open', async () => {
    const { user } = await askAndWait();
    await user.click(screen.getByRole('button', { name: /report a problem/i }));
    expect(screen.getByRole('button', { name: 'This answer was helpful' })).toBeDisabled();
  });

  // On a narrow panel the form can open below the visible part of the thread (seen at 360 px).
  it('scrolls the report form into view when it opens', async () => {
    const scrolled: Element[] = [];
    const scrollIntoView = vi.fn(function (this: Element) {
      scrolled.push(this);
    });
    Element.prototype.scrollIntoView = scrollIntoView;
    try {
      const { user } = await askAndWait();
      scrolled.length = 0;

      await user.click(screen.getByRole('button', { name: 'Report a problem with this answer' }));

      const form = screen.getByRole('button', { name: 'Send report' }).closest('form');
      expect(scrolled).toContain(form);
      expect(scrollIntoView).toHaveBeenLastCalledWith({ block: 'nearest' });
    } finally {
      delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
    }
  });

  // A `disabled` button drops focus to the page body in a browser; `aria-disabled` keeps it, so a
  // failed send leaves focus on "Send report", ready for a retry, while the alert reads the error.
  it('keeps focus on "Send report" while sending and after a failed send', async () => {
    let failFeedback: (response: Response) => void = () => undefined;
    const { user } = await askAndWait((call) => {
      if (call.url.endsWith('/query')) return json(200, groundedAnswer);
      return new Promise<Response>((resolve) => {
        failFeedback = resolve;
      });
    });

    screen.getByRole('button', { name: 'Report a problem with this answer' }).focus();
    await user.keyboard('{Enter}');
    const send = screen.getByRole('button', { name: 'Send report' });
    send.focus();
    await user.keyboard('{Enter}');

    expect(send).not.toBeDisabled();
    expect(send).toHaveAttribute('aria-disabled', 'true');
    expect(document.activeElement).toBe(send);

    await act(async () => failFeedback(json(500, { error: 'down', kind: 'serving/unexpected' })));
    expect(await screen.findByText("Couldn't submit feedback. Please try again.")).toHaveAttribute('role', 'alert');
    expect(document.activeElement).toBe(send);
    expect(send).toHaveAttribute('aria-disabled', 'false');
  });

  it('thumbs-up submits verdict "up" immediately', async () => {
    const { user, calls } = await askAndWait();

    await user.click(screen.getByRole('button', { name: /this answer was helpful/i }));

    expect(await screen.findByText(/thanks.+reported/i)).toBeInTheDocument();
    expect(feedbackBody(calls)).toEqual({ traceId: 'trace-grounded-1', verdict: 'up' });
  });

  // The confirmation takes focus once, when it appears; typing later must not pull focus back to it.
  it('keeps focus in the question box while typing after a feedback is sent', async () => {
    const { user, input } = await askAndWait();
    await user.click(screen.getByRole('button', { name: /this answer was helpful/i }));
    await screen.findByText(/thanks.+reported/i);

    await user.click(input);
    await user.type(input, 'ab');
    expect(input).toHaveValue('ab');
    expect(document.activeElement).toBe(input);
  });
});
