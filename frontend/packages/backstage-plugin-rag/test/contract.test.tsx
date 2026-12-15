// The plugin's half of the /query wire contract. `fixtures/query-response.json` is a full answer
// in the shape the backend sends, and its `index` keys come from
// `contracts/query-response.contract.json`. If an index field is renamed in the contract, a test
// here goes red. A renamed wire field is caught by `test/chat/client.test.ts`.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import fixture from './fixtures/query-response.json' with { type: 'json' };
import { json, renderInTheme, setUpBackstage } from './backstage-fakes.js';
import { RagChatWidget } from '../src/components/RagChatWidget/RagChatWidget.js';

vi.mock('@backstage/core-plugin-api', async (importOriginal) => {
  const { fakeUseApi } = await import('./backstage-fakes.js');
  return { ...(await importOriginal<object>()), useApi: fakeUseApi };
});

interface Contract {
  indexFields: string[];
  errorKinds: string[];
}

// A path, not `new URL(..., import.meta.url)`: Vite rewrites that pattern into an asset URL.
const contractPath = join(
  dirname(fileURLToPath(import.meta.url)),
  '../../../../contracts/query-response.contract.json'
);
const contract = JSON.parse(readFileSync(contractPath, 'utf8')) as Contract;

/** Renders the widget, asks once with `body` as the 200 response, and returns the open panel. */
async function renderAnswer(body: unknown): Promise<HTMLElement> {
  setUpBackstage({ respond: () => json(200, body) });
  renderInTheme(<RagChatWidget />);
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: 'Ask the docs' }));
  const panel = await screen.findByRole('dialog', { name: 'Ask the docs' });
  await user.type(within(panel).getByRole('textbox', { name: /ask a question/i }), 'q');
  await user.keyboard('{Enter}');
  await waitFor(() => expect(panel.querySelector('.rag-chat__answer')).not.toBeNull());
  return panel;
}

describe('query response contract (plugin half)', () => {
  it('the fixture carries exactly the contract index fields', () => {
    expect(Object.keys(fixture.index).sort()).toEqual([...contract.indexFields].sort());
  });

  it('the error kinds the widget words for cap and pause exist in the contract', () => {
    expect(contract.errorKinds).toEqual(expect.arrayContaining(['cost/over-cap', 'cost/spend-stop']));
  });

  it('draws the citation and the index line from a contract-shaped response', async () => {
    // `index` is rebuilt from the contract's field list: rename a field there and the client drops
    // the whole object (all-or-nothing), so the index line below disappears.
    const index = Object.fromEntries(
      contract.indexFields.map((field) => [field, (fixture.index as Record<string, unknown>)[field]])
    );
    const panel = await renderAnswer({ ...fixture, index });

    expect(within(panel).getByRole('link', { name: 'Release runbook' })).toBeTruthy();
    expect(within(panel).getByText(/^Docs last refreshed /)).toBeTruthy();
  });

  it('loses the index line when `index.updatedAt` is renamed', async () => {
    const { updatedAt, ...rest } = fixture.index;
    const panel = await renderAnswer({ ...fixture, index: { ...rest, refreshedAt: updatedAt } });

    expect(within(panel).queryByText(/^Docs last refreshed /)).toBeNull();
  });
});
