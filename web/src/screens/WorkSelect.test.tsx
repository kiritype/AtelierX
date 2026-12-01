// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { expect, it, vi } from 'vitest';
import { get } from '../api';
import { t } from '../i18n';
import WorkSelect from './WorkSelect';

vi.mock('../api', async (original) => ({ ...await original<typeof import('../api')>(), get: vi.fn() }));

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
