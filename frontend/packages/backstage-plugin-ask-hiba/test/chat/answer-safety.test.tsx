import { act, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { askHibaErrorMessage, toErrorView } from '../../src/chat/answer-view-model.js';
import { ASK_HIBA_ERROR_KIND } from '../../src/chat/errors.js';
import type { AskHibaAnswer } from '../../src/chat/types.js';
import { AnswerView } from '../../src/components/AnswerView.js';
import { json, renderInTheme, setUpBackstage } from '../backstage-fakes.js';

vi.mock('@backstage/core-plugin-api', async (importOriginal) => {
  const { fakeUseApi } = await import('../backstage-fakes.js');
  return { ...(await importOriginal<object>()), useApi: fakeUseApi };
});

/**
 * Text in an answer must not pass for a citation marker, a link must be a web link, and an
 * internal error text must not reach the reader.
 */

const answerWith = (text: string, sourceUri = 'https://docs.example.com/sky'): AskHibaAnswer => {
  return {
    answer: text,
    citations: [{ title: 'Sky FAQ', sourceUri }],
    refused: false,
    traceId: 't-1',
  };
};

const renderAnswer = (answer: AskHibaAnswer) => {
  setUpBackstage({ respond: () => json(200, { ok: true }) });
  return renderInTheme(<AnswerView answer={answer} />);
};

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('AnswerView links', () => {
  it('does not mark a written link titled "Source 1" as a citation marker', () => {
    renderAnswer(answerWith('See [1](https://evil.example "Source 1") now.'));
    const spoof = screen.getByRole('link', { name: '1' });
    expect(spoof).toHaveAttribute('href', 'https://evil.example');
    expect(spoof).not.toHaveAttribute('data-ask-hiba-marker');
    expect(spoof).not.toHaveAttribute('aria-label');
  });

  it('still marks the real marker for source 1', () => {
    renderAnswer(answerWith('Blue [1].'));
    const marker = screen.getByRole('link', { name: 'Source 1' });
    expect(marker).toHaveAttribute('data-ask-hiba-marker', 'true');
    expect(marker).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it.each(['javascript:alert(1)', 'mailto:a@example.com', 'data:text/html,x', 'ftp://example.com/x'])(
    'draws a %s link as plain text, not a link',
    (url) => {
      renderAnswer(answerWith(`Click [here](${url}) please.`));
      expect(screen.queryByRole('link', { name: 'here' })).not.toBeInTheDocument();
      expect(screen.getByText('here')).toBeInTheDocument();
    },
  );
});

describe('AnswerView headings', () => {
  it.each(['#', '##', '######'])('draws a "%s" heading from the model as text, not a page heading', (hashes) => {
    renderAnswer(answerWith(`${hashes} Title\n\nBlue.`));
    expect(screen.getByText('Title')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { level: 1 })).not.toBeInTheDocument();
  });
});

describe('AnswerView citations', () => {
  it.each(['https://docs.example.com/sky', 'http://docs.example.com/sky'])(
    'draws a source with a %s address as a link that opens in a new tab',
    (sourceUri) => {
      renderAnswer(answerWith('Blue.', sourceUri));
      const link = screen.getByRole('link', { name: 'Sky FAQ' });
      expect(link).toHaveAttribute('href', sourceUri);
      expect(link).toHaveAttribute('target', '_blank');
      expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    },
  );

  it('draws a source with an s3:// address as text, not a link', () => {
    renderAnswer(answerWith('Blue.', 's3://bucket/docs/sky.md'));
    expect(screen.getByText('Sky FAQ')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Sky FAQ' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });

  it('keeps the number of a source without a link readable', () => {
    renderAnswer(answerWith('Blue.', 's3://bucket/docs/sky.md'));
    expect(screen.getByRole('listitem')).toHaveTextContent('1Sky FAQ');
  });
});

describe('askHibaErrorMessage for a network failure', () => {
  it.each(['Unexpected token < in JSON at position 0', '<!DOCTYPE html><html>502</html>', 'Failed to fetch'])(
    'does not show the raw text %s',
    (raw) => {
      const message = askHibaErrorMessage({ error: raw, kind: ASK_HIBA_ERROR_KIND.network });
      expect(message).not.toContain(raw);
      expect(message).toMatch(/connect|network/i);
      expect(toErrorView({ error: raw, kind: ASK_HIBA_ERROR_KIND.network }).message).toBe(message);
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
    const { unmount } = renderAnswer(answerWith('Blue.'));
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

  it('clears the "Copied" timer when the answer unmounts', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn().mockResolvedValue(undefined) } });
    const { unmount } = renderAnswer(answerWith('Blue.'));
    act(() => {
      screen.getByRole('button', { name: 'Copy answer' }).click();
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByRole('button', { name: 'Copied' })).toBeInTheDocument();
    expect(vi.getTimerCount()).toBe(1);

    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
