// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { get, post } from '../api';
import { t } from '../i18n';
import CompareTab from './CompareTab';

vi.mock('../api', async (original) => ({ ...await original<typeof import('../api')>(), get: vi.fn(), post: vi.fn() }));

const host = document.createElement('div');
const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
let root: ReturnType<typeof createRoot>;
const button = (label: string) => [...host.querySelectorAll('button')].find(b => b.textContent?.includes(label));
const lines = () => [...host.querySelectorAll('pre div')].map(line => line.textContent);

async function render(parent: string | null = 'previous') {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  root = createRoot(host);
  qc.setQueryData(['snapshots', 'demo'], [{ id: 'chosen', reason: 'manual', parent }]);
  qc.setQueryData(['diff', 'demo', 'chosen', 'current'], [{ path: 'one.md', change: 'modified' }, { path: 'new.md', change: 'added' }]);
  qc.setQueryData(['diff', 'demo', 'chosen', 'parent'], [{ path: 'one.md', change: 'modified' }, { path: 'covers.zip', change: 'modified' }]);
  await act(async () => root.render(<QueryClientProvider client={qc}>
    <CompareTab workId="demo" snapshot="chosen" />
  </QueryClientProvider>));
}

async function showParent() {
  await act(async () => {
    const select = host.querySelector('select')!;
    select.value = 'parent';
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

async function click(label: string) {
  await act(async () => button(label)!.click());
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)); });
}

afterEach(async () => {
  await act(async () => root.unmount());
  qc.clear();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

it('shows chronological changes for both comparisons and restores only the chosen snapshot', async () => {
  vi.mocked(get).mockImplementation(async url => url.endsWith('against=parent')
    ? { parent: 'first', snapshot: 'second' } : { snapshot: 'second', current: 'third' });
  const confirm = vi.fn(() => false);
  vi.stubGlobal('confirm', confirm);
  await render();
  await click('one.md');
  expect(lines()).toEqual(['- second', '+ third']);
  await showParent();
  expect(host.querySelector('pre')).toBeNull();
  expect(button(t('history.restore_file'))).toBeUndefined();
  expect(host.textContent).toContain('previous → chosen');
  await click('one.md');
  expect(lines()).toEqual(['- first', '+ second']);
  await act(async () => host.querySelector('input')!.click());
  expect(host.querySelector('pre')?.textContent).toBe('second');
  await click(t('history.restore_file'));
  expect(confirm.mock.calls[0]).toEqual([expect.stringContaining('chosen\none.md')]);
  expect(post).not.toHaveBeenCalled();
});

it('clears a missing file on mode change, describes the initial state and skips binary diffs', async () => {
  vi.mocked(get).mockResolvedValueOnce({ snapshot: null, current: 'new' }).mockResolvedValueOnce({ binary: true, snapshot: null });
  await render(null);
  await click('new.md');
  expect(lines()).toEqual(['+ new']);
  expect(host.textContent).toContain(t('history.absent'));
  await showParent();
  expect(host.textContent).not.toContain('new.md');
  expect(host.textContent).toContain(t('history.initial'));
  expect(button(t('history.restore_file'))).toBeUndefined();
  await click('covers.zip');
  expect(host.textContent).toContain(t('history.cover_archive'));
  expect(host.querySelector('input')).toBeNull();
});

it('offers retry instead of restoring from a failed comparison', async () => {
  vi.mocked(get).mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ parent: 'old', snapshot: null });
  await render();
  await showParent();
  await click('one.md');
  expect(host.querySelector('[role="alert"]')?.textContent).toBe(t('history.compare_failed'));
  expect(button(t('history.restore_file'))).toBeUndefined();
  await click(t('common.retry'));
  expect(lines()).toEqual(['- old']);
});
