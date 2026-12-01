// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { expect, it, vi } from 'vitest';
import { get } from '../api';
import { t } from '../i18n';
import RunLlmSelector from './RunLlmSelector';

vi.mock('../api', async (original) => ({ ...await original<typeof import('../api')>(), get: vi.fn() }));

it('loads models on demand for the effective provider and preserves the override', async () => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  client.setQueryData(['providers'], {
    providers: { local: { name: 'Local' }, remote: { name: 'Remote' } },
    tasks: { compression: { provider: 'local' } },
  });
  vi.mocked(get).mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ models: ['remote-model'] });
  const onChange = vi.fn();
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const settle = async () => {
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)); });
  };
  try {
    await act(async () => root.render(<QueryClientProvider client={client}>
      <RunLlmSelector task="compression" value={{ provider: 'remote', model: 'manual' }} onChange={onChange} />
    </QueryClientProvider>));
    expect(get).not.toHaveBeenCalled();
    const button = host.querySelector('button')!;
    await act(async () => button.click());
    await settle();
    expect(host.querySelector('[role="alert"]')?.textContent).toBe(t('run_llm.models_error'));
    await act(async () => button.click());
    await settle();
    expect(vi.mocked(get).mock.calls).toEqual([['/api/providers/remote/models'], ['/api/providers/remote/models']]);
    const input = host.querySelector('input')!;
    const list = host.querySelector('datalist')!;
    expect(input.getAttribute('list')).toBe(list.id);
    expect(list.querySelector('option')?.value).toBe('remote-model');
    expect(input.value).toBe('manual');
    expect(onChange).not.toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
    client.clear();
    host.remove();
  }
});
