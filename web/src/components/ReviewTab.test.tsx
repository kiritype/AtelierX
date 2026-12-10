// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ApiError, get, post, put } from '../api';
import { UnsavedRegistry } from '../lib/unsaved';
import { TabScope } from './Unsaved';
import { t } from '../i18n';
import ReviewTab from './ReviewTab';

vi.mock('../api', async (original) => ({
  ...await original<typeof import('../api')>(),
  get: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
}));

const draft = {
  id: 'draft',
  kind: 'compression',
  status: 'pending',
  composition_revision: 'first',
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
let registry: UnsavedRegistry;
const onDone = vi.fn();

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  registry = new UnsavedRegistry();
  vi.mocked(put).mockResolvedValue({ composition_revision: 'saved' });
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
  vi.useRealTimers();
});

async function render(composition?: { choice: Record<number, number> }) {
  client.setQueryData(['draft', 'work', 'draft'], { ...draft, composition });
  await act(async () => root.render(
    <QueryClientProvider client={client}>
      <TabScope registry={registry} tab="review"><ReviewTab workId="work" draftId="draft" onDone={onDone} openItem={() => {}} /></TabScope>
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
    text: 'One\n\nTwo\n\nShort three\n', mode: 'overwrite', enable: 'new', composition_revision: 'saved',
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

async function editResult(text: string) {
  const input = host.querySelector('textarea')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(input, text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const advance = () => act(async () => { await vi.advanceTimersByTimeAsync(800); });
const action = (label: string) => Array.from(host.querySelectorAll('button')).find(button => button.textContent === t(label))!;

it('protects and saves the edited draft before debounce; the query cache reopens the same composition', async () => {
  await render();
  await advance();
  expect(put).not.toHaveBeenCalled();
  await editResult('Keep this');
  expect(registry.dirty('review')).toBe(true);
  expect(registry.canSave('review')).toBe(true);
  await act(async () => { expect(await registry.save('review')).toBe(true); });
  await advance();
  expect(put).toHaveBeenCalledTimes(1);
  expect(registry.dirty('review')).toBe(false);
  expect(client.getQueryData(['draft', 'work', 'draft'])).toMatchObject({ composition: { edits: { 1: 'Keep this' } } });
});

it('serializes delayed writes and never marks a later edit as saved by an earlier response', async () => {
  let release!: () => void;
  vi.mocked(put).mockReturnValueOnce(new Promise(resolve => { release = () => resolve({ composition_revision: 'saved' }); }));
  await render();
  await editResult('First');
  await advance();
  await editResult('Second');
  await advance();
  expect(put).toHaveBeenCalledTimes(1);
  expect(registry.dirty('review')).toBe(true);
  await act(async () => release());
  expect(put).toHaveBeenCalledTimes(2);
  expect(put).toHaveBeenLastCalledWith('/api/works/work/drafts/draft/composition', expect.objectContaining({ edits: { 1: 'Second' } }));
  expect(registry.dirty('review')).toBe(false);
});

it('keeps the failed save dirty, indicates the error and retries without losing text', async () => {
  vi.mocked(put).mockRejectedValueOnce(new Error('Save failed'));
  await render();
  await editResult('Retain after failure');
  await advance();
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('Save failed');
  expect(registry.dirty('review')).toBe(true);
  expect(preview()[0]).toBe('Retain after failure');
  await act(async () => action('common.retry').click());
  expect(host.querySelector('[role="alert"]')).toBeNull();
  expect(registry.dirty('review')).toBe(false);
});

it('waits for an ongoing write before discarding, without sending later pending edits', async () => {
  let release!: () => void;
  vi.mocked(put).mockReturnValueOnce(new Promise(resolve => { release = () => resolve({ composition_revision: 'saved' }); }));
  await render();
  await editResult('Saving');
  await advance();
  await editResult('Discard this');
  await act(async () => action('review.discard').click());
  expect(post).not.toHaveBeenCalled();
  await act(async () => release());
  await advance();
  expect(post).toHaveBeenCalledWith('/api/works/work/drafts/draft/discard', { composition_revision: 'saved' });
  expect(put).toHaveBeenCalledTimes(1);
  expect(onDone).toHaveBeenCalledOnce();
  expect(client.getQueryData(['draft', 'work', 'draft'])).toMatchObject({ status: 'discarded' });
});

it('restores pending edits when an explicit discard fails', async () => {
  vi.mocked(post).mockRejectedValueOnce(new Error('Discard failed'));
  await render();
  await editResult('Still needed');
  await act(async () => action('review.discard').click());
  expect(onDone).not.toHaveBeenCalled();
  expect(registry.dirty('review')).toBe(true);
  await advance();
  expect(put).toHaveBeenCalledWith('/api/works/work/drafts/draft/composition', expect.objectContaining({ edits: { 1: 'Still needed' } }));
});

it('keeps local text and its original revision after another window saves first', async () => {
  vi.mocked(get).mockResolvedValue({ ...draft, composition_revision: 'remote', composition: { edits: { 1: 'Other edit' } } });
  const stale = new ApiError(409, { key: 'server.save.stale', text: 'Conflict' });
  vi.mocked(put).mockRejectedValue(stale);
  await render();
  await editResult('My local edit');
  await advance();
  expect(put).toHaveBeenCalledWith('/api/works/work/drafts/draft/composition', expect.objectContaining({ composition_revision: 'first' }));
  expect(host.querySelector('[role="alert"]')?.textContent).toContain(t('save.conflict_preserved'));
  expect(registry.dirty('review')).toBe(true);
  expect(action('common.retry')).toBeUndefined();
  expect(preview()[0]).toBe('My local edit');
  await act(async () => { expect(await registry.save('review')).toBe(false); });
  expect(put).toHaveBeenLastCalledWith(expect.any(String), expect.objectContaining({ composition_revision: 'first' }));
  expect(client.getQueryData(['draft', 'work', 'draft'])).toMatchObject({ composition_revision: 'remote' });
});

it.each(['review.apply_overwrite', 'review.discard'])('refuses %s when the other window edits a clean draft', async label => {
  vi.mocked(get).mockResolvedValue({ ...draft, composition_revision: 'remote' });
  vi.mocked(post).mockRejectedValue(new ApiError(409, { key: 'server.save.stale', text: 'Conflict' }));
  await render();
  await act(async () => action(label).click());
  expect(post).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ composition_revision: 'first' }));
  expect(onDone).not.toHaveBeenCalled();
  expect(host.querySelector('[role="alert"]')?.textContent).toContain(t('save.conflict_preserved'));
  expect(client.getQueryData(['draft', 'work', 'draft'])).toMatchObject({ composition_revision: 'remote' });
});
