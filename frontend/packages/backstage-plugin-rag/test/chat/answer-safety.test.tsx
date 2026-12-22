import { act, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AnswerView } from '../../src/chat/AnswerView.js';
import { ragErrorMessage, toErrorView } from '../../src/chat/answer-view-model.js';
import { RagClient } from '../../src/chat/client.js';
import { RAG_ERROR_KIND } from '../../src/chat/errors.js';
import type { RagAnswer } from '../../src/chat/types.js';

/**
 * Text in an answer must not pass for a citation marker, a link must be a web link, and an
 * internal error text must not reach the reader.
 */

const client = new RagClient({
  apiBaseUrl: () => 'https://api.example.com',
  fetchImpl: (async () => new Response('{}')) as typeof fetch,
});

const answerWith = (text: string): RagAnswer => {
  return {
    answer: text,
    citations: [{ title: 'Sky FAQ', sourceUri: 'https://docs.example.com/sky' }],
    refused: false,
    traceId: 't-1',
  };
};

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('AnswerView links', () => {
  it('does not style a written link titled "Source 1" as a citation marker', () => {
    render(<AnswerView answer={answerWith('See [1](https://evil.example "Source 1") now.')} client={client} />);
    const spoof = screen.getByRole('link', { name: '1' });
    expect(spoof).toHaveAttribute('href', 'https://evil.example');
    expect(spoof).not.toHaveClass('rag-chat__marker');
    expect(spoof).not.toHaveAttribute('aria-label');
  });

  it('still styles the real marker for source 1', () => {
    render(<AnswerView answer={answerWith('Blue [1].')} client={client} />);
    expect(screen.getByRole('link', { name: 'Source 1' })).toHaveClass('rag-chat__marker');
  });

  it.each(['javascript:alert(1)', 'mailto:a@example.com', 'data:text/html,x', 'ftp://example.com/x'])(
    'draws a %s link as plain text, not a link',
    (url) => {
      render(<AnswerView answer={answerWith(`Click [here](${url}) please.`)} client={client} />);
      expect(screen.queryByRole('link', { name: 'here' })).not.toBeInTheDocument();
      expect(screen.getByText('here')).toBeInTheDocument();
    },
  );
});

describe('ragErrorMessage for a network failure', () => {
  it.each(['Unexpected token < in JSON at position 0', '<!DOCTYPE html><html>502</html>', 'Failed to fetch'])(
    'does not show the raw text %s',
    (raw) => {
      const message = ragErrorMessage({ error: raw, kind: RAG_ERROR_KIND.network });
      expect(message).not.toContain(raw);
      expect(message).toMatch(/connect|network/i);
      expect(toErrorView({ error: raw, kind: RAG_ERROR_KIND.network }).message).toBe(message);
    },
  );
});

describe('Copy answer button', () => {
  it('sets no timer when the copy finishes after the answer is gone', async () => {
    vi.useFakeTimers();
    let finish: () => void = () => {};
    vi.stubGlobal('navigator', {
      clipboard: {
        writeText: () =>
          new Promise<void>((resolve) => {
            finish = resolve;
          }),
      },
    });
    const { unmount } = render(<AnswerView answer={answerWith('Blue.')} client={client} />);
    act(() => {
      screen.getByRole('button', { name: 'Copy answer' }).click();
    });
    unmount();
    await act(async () => {
      finish();
      await Promise.resolve();
    });
    expect(vi.getTimerCount()).toBe(0);
  });
});
