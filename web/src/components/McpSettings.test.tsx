// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { del, get, post, put } from '../api';
import { t } from '../i18n';
import type { McpConfig, McpSettingsState } from '../types';
import McpSettings from './McpSettings';

vi.mock('../api', async (original) => ({
  ...await original<typeof import('../api')>(),
  get: vi.fn(),
  put: vi.fn(),
  post: vi.fn(),
  del: vi.fn(),
}));

it('grants read access to the selected work and revokes only that connection', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const button = (text: string) => [...host.querySelectorAll('button')]
    .find((item) => item.textContent === text)!;
  const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 15)); });
  const another = { id: 'first', work_id: 'W001', work_name: 'Harbor', client_name: 'ChatGPT' };
  const added = { id: 'second', work_id: 'W002', work_name: 'Forest', client_name: 'Claude' };
  let settings: McpSettingsState = {
    enabled: false,
    public_url: 'https://mcp.example.com/mcp',
    local_origin: 'http://127.0.0.1:8765',
    access: [another],
  };
  vi.mocked(get).mockImplementation(async (url) => {
    if (url === '/api/mcp') return settings;
    if (url === '/api/works') return { works: [{ id: 'W001', name: 'Harbor' }, { id: 'W002', name: 'Forest' }] };
    throw new Error(url);
  });
  vi.mocked(put).mockImplementation(async (_, changes) => {
    settings = { ...settings, ...changes as McpConfig };
    return settings;
  });
  vi.mocked(post).mockImplementation(async () => {
    settings = { ...settings, access: [another, added] };
    return { id: added.id, code: 'one-time-example' };
  });
  vi.mocked(del).mockImplementation(async () => {
    settings = { ...settings, access: [another] };
    return { ok: true };
  });
  try {
    await act(async () => root.render(<QueryClientProvider client={client}><McpSettings /></QueryClientProvider>));
    await settle();
    expect(button(t('mcp.issue_code'))).toBeUndefined();

    await act(async () => host.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
    await act(async () => button(t('common.save')).click());
    await settle();
    expect(put).toHaveBeenCalledWith('/api/mcp', { enabled: true, public_url: settings.public_url });
    expect(button(t('mcp.issue_code')).disabled).toBe(true);

    const [service, work] = host.querySelectorAll('select');
    await act(async () => {
      service.value = 'Claude';
      service.dispatchEvent(new Event('change', { bubbles: true }));
      work.value = 'W002';
      work.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await act(async () => button(t('mcp.issue_code')).click());
    await settle();
    expect(post).toHaveBeenCalledWith('/api/mcp/access', { work_id: 'W002', client_name: 'Claude' });
    expect(host.querySelector<HTMLInputElement>('.notice input')?.value).toBe('one-time-example');

    const approval = host.querySelectorAll('.list-row button')[1] as HTMLButtonElement;
    await act(async () => approval.click());
    await settle();
    expect(del).toHaveBeenCalledWith('/api/mcp/access/second');
    expect(host.querySelector('.notice')).toBeNull();
    expect(host.querySelector('.list-row')?.textContent).toContain('ChatGPT · Harbor');
    expect(host.querySelectorAll('.list-row')).toHaveLength(1);
  } finally {
    await act(async () => root.unmount());
    client.clear();
    host.remove();
    vi.resetAllMocks();
    vi.unstubAllGlobals();
  }
});
