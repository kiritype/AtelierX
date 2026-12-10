// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { expect, it, vi } from 'vitest';
import { get, post } from '../api';
import { t } from '../i18n';
import WorkWindow from './WorkWindow';

vi.mock('./TestScreen', () => ({ default: () => null }));
vi.mock('../components/AppSettings', () => ({ default: () => <input aria-label="new edit" /> }));
vi.mock('../events', () => ({ useServerEvents: vi.fn() }));
vi.mock('../api', async original => ({ ...await original<typeof import('../api')>(), get: vi.fn(), post: vi.fn(), patch: vi.fn() }));

it('keeps a newly opened active tab when an earlier review finishes closing', async () => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  vi.mocked(get).mockImplementation(async url => {
    if (url === '/api/works/demo') return { name: 'Demo', doc: {}, effective: { linked: [], values: {} }, presets: [] };
    if (url === '/api/ui-state') return { works: { demo: { tabs: [{ type: 'review', draft: 'r1' }], active: 'review:r1' } } };
    if (url.endsWith('/drafts/r1')) return { id: 'r1', kind: 'compression', status: 'pending', target: { path: 'main.md' }, blocks: [], candidates: [] };
    return [];
  });
  let finish!: () => void;
  vi.mocked(post).mockReturnValue(new Promise(resolve => { finish = () => resolve({}); }));
  try {
    const help = { entries: [], openUpdate: vi.fn(), updateAvailable: false };
    await act(async () => root.render(<QueryClientProvider client={qc}><WorkWindow workId="demo" help={help} onLeave={vi.fn()} onLock={vi.fn()} /></QueryClientProvider>));
    const discard = () => [...host.querySelectorAll('button')].find(button => button.textContent === t('review.discard'));
    for (let attempt = 0; attempt < 50 && !discard(); attempt++) await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)); });
    await act(async () => discard()!.click());
    expect(post).toHaveBeenCalledTimes(1);
    await act(async () => host.querySelector<HTMLButtonElement>(`button[aria-label="${t('window.settings')}"]`)!.click());
    const input = host.querySelector<HTMLInputElement>('[aria-label="new edit"]')!;
    input.value = 'Keep this input';
    await act(async () => finish());
    expect(host.querySelector('[aria-label="new edit"]')).toBe(input);
    expect(input.value).toBe('Keep this input');
    expect(host.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toContain(t('window.settings'));
    expect(host.querySelectorAll('[role="tab"]')).toHaveLength(1);
  } finally {
    await act(async () => root.unmount());
    qc.clear();
    host.remove();
  }
});
