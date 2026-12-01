// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { expect, it, vi } from 'vitest';
import { get } from '../api';
import { t } from '../i18n';
import WorkSelect from './WorkSelect';

vi.mock('../api', async (original) => ({ ...await original<typeof import('../api')>(), get: vi.fn() }));

it('exposes separate focusable open and menu buttons for each work', async () => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  qc.setQueryData(['works'], { works: [{ id: 'W001', name: 'Demo', tags: [], items: 0, size: 0 }] });
  qc.setQueryData(['ui-state'], {});
  vi.mocked(get).mockResolvedValue({});
  const open = vi.fn();
  const noop = () => {};
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<QueryClientProvider client={qc}>
      <WorkSelect help={{ entries: [], updateAvailable: false, openUpdate: noop }} onOpen={open} onOpenTools={noop} onBack={noop} onLock={noop} />
    </QueryClientProvider>));
    const name = [...host.querySelectorAll('.work-card button')].find((button) => button.textContent?.trim() === 'Demo')!;
    expect(name).toBeInstanceOf(HTMLButtonElement);
    (name as HTMLButtonElement).focus();
    expect(document.activeElement).toBe(name);
    await act(async () => (name as HTMLButtonElement).click());
    expect(open.mock.calls).toEqual([['W001']]);
    const menu = host.querySelector<HTMLButtonElement>('.work-card button[aria-haspopup="menu"]')!;
    expect(menu.getAttribute('aria-label')).toBe(t('works.menu_for', { name: 'Demo' }));
    await act(async () => menu.click());
    expect(open).toHaveBeenCalledOnce();
  } finally {
    await act(async () => root.unmount());
    qc.clear();
    host.remove();
  }
});
