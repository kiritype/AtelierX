// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { expect, it, vi } from 'vitest';
import { get, post } from '../api';
import { t } from '../i18n';
import ExportDialog from './ExportDialog';

vi.mock('../api', async (original) => ({ ...await original<typeof import('../api')>(), get: vi.fn(), post: vi.fn() }));

it('checks the newly chosen folder before export and suppresses duplicate clicks', async () => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const remembered = 'D:/old';
  const chosen = 'D:/new';
  let finishPreview: (value: { target: { files: number } }) => void = () => {};
  vi.mocked(get).mockImplementation(async (url) => {
    if (url === '/api/ui-state') return { works: { work: { last_export_target: remembered } } };
    if (url.endsWith('/check')) return [];
    if (url.endsWith(encodeURIComponent(chosen))) return new Promise((resolve) => { finishPreview = resolve; });
    return { target: { files: 0 } };
  });
  let finishExport: (value: object) => void = () => {};
  vi.mocked(post).mockImplementation(() => new Promise((resolve) => { finishExport = resolve; }));
  const pick = vi.fn().mockResolvedValue(chosen);
  Object.defineProperty(window, 'pywebview', { configurable: true, value: { api: { pick_export_folder: pick } } });
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const close = vi.fn();
  const button = (key: string) => [...host.querySelectorAll('button')].find((entry) => entry.textContent?.trim() === t(key))!;
  const wait = async (ms: number) => {
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); });
  };
  try {
    await act(async () => root.render(<QueryClientProvider client={client}><ExportDialog workId="work" onClose={close} /></QueryClientProvider>));
    await wait(20);
    await wait(550);
    await wait(20);
    expect(host.querySelector('input')?.value).toBe(remembered);
    expect(button('export.run').disabled).toBe(false);
    await act(async () => button('export.pick_folder').click());
    expect(host.querySelector('input')?.value).toBe(chosen);
    expect(button('export.run').disabled).toBe(true);
    await wait(550);
    expect(button('export.run').disabled).toBe(true);
    await act(async () => finishPreview({ target: { files: 0 } }));
    await wait(20);
    const run = button('export.run');
    expect(run.disabled).toBe(false);
    await act(async () => { run.click(); run.click(); });
    expect(post).toHaveBeenCalledTimes(1);
    expect(post).toHaveBeenCalledWith('/api/works/work/export', { target: chosen, overwrite: false, snapshot: true, release: null });
    await act(async () => finishExport({}));
    expect(close).toHaveBeenCalledOnce();
  } finally {
    await act(async () => root.unmount());
    client.clear();
    host.remove();
    Reflect.deleteProperty(window, 'pywebview');
  }
});
