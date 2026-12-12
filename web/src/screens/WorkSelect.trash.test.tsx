// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { get, post } from '../api';
import { t } from '../i18n';
import WorkSelect from './WorkSelect';

vi.mock('../api', async (original) => ({ ...await original<typeof import('../api')>(), get: vi.fn(), post: vi.fn() }));

const host = document.createElement('div');
const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
const entry = { id: 'one', paths: ['My story'], deleted_at: '2026-01-01T00:00' };
const dialog = () => host.querySelector('.dialog')!;
const button = (text: string) => [...host.querySelectorAll('button')].find(b => b.textContent?.trim() === text)!;
const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 10)); });
let root: ReturnType<typeof createRoot>;

async function openTrash() {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  document.body.append(host);
  root = createRoot(host);
  qc.setQueryData(['works'], { works: [] });
  qc.setQueryData(['ui-state'], {});
  await act(async () => root.render(<QueryClientProvider client={qc}>
    <WorkSelect help={{ entries: [], updateAvailable: false, openUpdate: vi.fn() }}
      onOpen={vi.fn()} onOpenTools={vi.fn()} onBack={vi.fn()} onLock={vi.fn()} />
  </QueryClientProvider>));
  await act(async () => button(t('works.trash')).click());
  await settle();
}

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  qc.clear();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

it('distinguishes loading, failed, restored and genuinely empty trash without closing', async () => {
  let reject!: (reason: Error) => void;
  vi.mocked(get).mockImplementationOnce(() => new Promise((_, fail) => { reject = fail; }))
    .mockResolvedValueOnce([entry])
    .mockImplementation(async url => url === '/api/trash' ? [] : { works: [] });
  await openTrash();
  expect(dialog().textContent).toContain(t('common.loading'));
  expect(dialog().textContent).not.toContain(t('trash.empty'));
  await act(async () => reject(new Error('503')));
  await settle();
  expect(dialog().textContent).toContain(t('trash.load_failed'));
  expect(dialog().textContent).not.toContain(t('trash.empty'));
  await act(async () => button(t('common.retry')).click());
  await settle();
  expect(dialog().textContent).toContain('My story');
  await act(async () => button(t('trash.restore')).click());
  await settle();
  expect(post).toHaveBeenCalledWith('/api/trash/one/restore');
  expect(dialog().textContent).toContain(t('trash.empty'));
  expect(dialog().textContent).not.toContain('My story');
});

it('retains a failed refresh as a read-only list until retry succeeds', async () => {
  qc.setQueryData(['data-trash'], [entry]);
  vi.mocked(get).mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce([entry]);
  await openTrash();
  await act(async () => { await qc.invalidateQueries({ queryKey: ['data-trash'] }); });
  await settle();
  expect(dialog().textContent).toContain(t('trash.refresh_failed'));
  expect(dialog().textContent).toContain('My story');
  expect(button(t('trash.restore')).disabled).toBe(true);
  expect(button(t('trash.purge')).disabled).toBe(true);
  await act(async () => button(t('common.retry')).click());
  await settle();
  expect(dialog().querySelector('[role="alert"]')).toBeNull();
  expect(button(t('trash.restore')).disabled).toBe(false);
});
