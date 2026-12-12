// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { expect, it, vi } from 'vitest';
import { get } from '../api';
import { getLanguage, setLanguage, t } from '../i18n';
import WorkSelect from './WorkSelect';

vi.mock('../api', async (original) => ({ ...await original<typeof import('../api')>(), get: vi.fn() }));

it.each(['ko', 'en'])('distinguishes no matches from no works and resets search in %s', async language => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const previous = getLanguage();
  setLanguage(language);
  const qc = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } });
  qc.setQueryData(['ui-state'], { last_work: 'W002' });
  qc.setQueryData(['works'], { works: [
    { id: 'W001', name: 'Mountain', tags: ['Snow'], items: 2, size: 80 },
    { id: 'W002', name: 'Lake', tags: ['Water'], items: 3, size: 120 },
  ] });
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const names = () => [...host.querySelectorAll('.work-open')].map(button => button.textContent);
  try {
    await act(async () => root.render(<QueryClientProvider client={qc}>
      <WorkSelect help={{ entries: [], updateAvailable: false, openUpdate: vi.fn() }}
        onOpen={vi.fn()} onOpenTools={vi.fn()} onBack={vi.fn()} onLock={vi.fn()} />
    </QueryClientProvider>));
    const field = host.querySelector('input')!;
    const search = (text: string) => act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, text);
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(names()).toEqual(['Lake', 'Mountain']);
    for (const text of ['mount', 'w001', 'SNOW']) {
      await search(text);
      expect(names()).toEqual(['Mountain']);
      expect(host.textContent).not.toContain(t('works.no_results'));
    }
    await search('missing');
    expect(names()).toEqual([]);
    expect(host.textContent).not.toContain(t('works.empty'));
    expect(host.querySelector('[role="status"]')?.textContent).toBe(t('works.no_results'));
    const reset = [...host.querySelectorAll('button')].find(b => b.textContent === t('works.show_all'))!;
    reset.focus();
    expect(document.activeElement).toBe(reset);
    await act(async () => reset.click());
    expect(document.activeElement).toBe(field);
    expect(field.value).toBe('');
    expect(names()).toEqual(['Lake', 'Mountain']);
    await search('missing');
    await act(async () => {
      qc.setQueryData(['works'], { works: [] });
      await new Promise(resolve => setTimeout(resolve, 10));
    });
    expect(host.textContent).toContain(t('works.empty'));
    expect(host.textContent).not.toContain(t('works.no_results'));
  } finally {
    await act(async () => root.unmount());
    qc.clear();
    host.remove();
    setLanguage(previous);
    vi.unstubAllGlobals();
  }
});

it('keeps existing works visible when a refresh fails and can retry', async () => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  qc.setQueryData(['works'], { works: [{ id: 'W001', name: 'Existing work', tags: [], items: 0, size: 0 }] });
  let requests = 0;
  vi.mocked(get).mockImplementation(async (url) => {
    if (url === '/api/ui-state') return {};
    if (url !== '/api/works') throw new Error(`Unexpected request: ${url}`);
    if (++requests === 1) throw new Error('offline');
    return { works: [] };
  });
  const noop = () => {};
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const settle = async () => {
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)); });
  };
  try {
    await act(async () => root.render(<QueryClientProvider client={qc}>
      <WorkSelect help={{ entries: [], updateAvailable: false, openUpdate: noop }} onOpen={noop} onOpenTools={noop} onBack={noop} onLock={noop} />
    </QueryClientProvider>));
    await settle();
    expect(host.querySelector('[role="alert"]')?.textContent).toBe(t('works.load_failed'));
    expect(host.textContent).toContain('Existing work');
    const retry = [...host.querySelectorAll('button')].find((button) => button.textContent === t('common.retry'))!;
    await act(async () => retry.click());
    await settle();
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(host.textContent).toContain(t('works.empty'));
  } finally {
    await act(async () => root.unmount());
    qc.clear();
    host.remove();
  }
});
