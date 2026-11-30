// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { post } from '../api';
import { t } from '../i18n';
import ReviewTab from './ReviewTab';

vi.mock('../api', async (original) => ({
  ...await original<typeof import('../api')>(),
  post: vi.fn(),
}));

const draft = {
  id: 'draft',
  kind: 'compression',
  status: 'pending',
  target: { path: 'main.md' },
  blocks: [{ n: 1, text: 'One' }, { n: 2, text: 'Two' }, { n: 3, text: 'Three' }],
  candidates: [
    { blocks: [{ from: 1, to: 2, text: 'One and two' }, { from: 3, to: 3, text: 'Short three' }] },
    { blocks: [{ from: 1, to: 1, text: 'Short one' }, { from: 2, to: 3, text: 'Two and three' }] },
  ],
};
let host: HTMLDivElement;
let root: Root;
let client: QueryClient;

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(post).mockResolvedValue({ path: 'main.md' });
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  client.clear();
  host.remove();
});

async function render(composition?: { choice: Record<number, number> }) {
  client.setQueryData(['draft', 'work', 'draft'], { ...draft, composition });
  await act(async () => root.render(
    <QueryClientProvider client={client}>
      <ReviewTab workId="work" draftId="draft" onDone={() => {}} openItem={() => {}} />
    </QueryClientProvider>
  ));
}

function preview() {
  return Array.from(host.querySelectorAll('textarea'), input => input.value);
}

async function pick(row: number, column: number) {
  const blocks = host.querySelectorAll('.review-row:not(.review-head)');
  const cell = blocks[row].querySelectorAll<HTMLElement>('.pick')[column];
  await act(async () => cell.click());
}

it.each([0, 1])('restores both original blocks when the original in merged row %i is selected', async (row) => {
  await render();
  expect(preview()).toEqual(['One and two', 'Short three']);
  await pick(row, 0);
  expect(preview()).toEqual(['One', 'Two', 'Short three']);
  const apply = Array.from(host.querySelectorAll('button')).find(button => button.textContent === t('review.apply_overwrite'));
  await act(async () => apply!.click());
  expect(post).toHaveBeenCalledWith('/api/works/work/drafts/draft/apply', {
    text: 'One\n\nTwo\n\nShort three\n', mode: 'overwrite', enable: 'new',
  });
});

it('replaces overlapping ranges and still allows single-block candidates', async () => {
  await render();
  await pick(2, 2);
  expect(preview()).toEqual(['One', 'Two and three']);
  await pick(0, 2);
  expect(preview()).toEqual(['Short one', 'Two and three']);
  await pick(0, 1);
  expect(preview()).toEqual(['One and two', 'Three']);
});

it('restores the covered block when opening an older mixed selection', async () => {
  await render({ choice: { 1: -1, 2: 0, 3: 0 } });
  expect(preview()).toEqual(['One', 'Two', 'Short three']);
});
