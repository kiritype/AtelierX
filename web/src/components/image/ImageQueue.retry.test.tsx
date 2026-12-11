// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { expect, it, vi } from 'vitest';
import { get, post } from '../../api';
import { setLanguage, t } from '../../i18n';
import ImageQueue from './ImageQueue';

vi.mock('../../api', async original => ({ ...await original<typeof import('../../api')>(), get: vi.fn(), post: vi.fn() }));

it.each(['ko', 'en'])('offers only retries accepted by the general queue in %s', async language => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  setLanguage(language);
  const types = [
    { kind: 'single' }, { kind: 'single', is_reference: true }, { kind: 'image', batch_id: 'ordinary' },
    { kind: 'lab' }, { kind: 'tag' }, { kind: 'post', post_op: 'upscale' },
    { kind: 'style_explorer' }, { kind: 'tag', bulk_id: 'bulk-1' },
    { kind: 'post', post_op: 'upscale', bulk_id: 'bulk-2' },
  ];
  const statuses = ['failed', 'cancelled', 'interrupted', 'done', 'running', 'queued', 'cancelling'];
  const jobs = statuses.flatMap(status => types.map((job, n) => ({
    ...job, id: status + n, status, created_at: '2026-10-18',
  })));
  const queue = { paused: false, gpu: { label: '' }, jobs };
  const qc = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  qc.setQueryData(['works'], { works: [] });
  qc.setQueryData(['image-queue'], queue);
  vi.mocked(get).mockResolvedValue(queue);
  vi.mocked(post).mockReset().mockResolvedValue({});
  const host = document.createElement('div');
  const root = createRoot(host);
  try {
    await act(async () => root.render(<QueryClientProvider client={qc}><ImageQueue /></QueryClientProvider>));
    for (const status of statuses) {
      const rows = [...host.querySelectorAll('.queue-row.status-' + status)];
      expect(rows).toHaveLength(types.length);
      for (const [index, row] of rows.entries()) {
        const job = types[index];
        const retry = [...row.querySelectorAll('button')].find(button => button.textContent === t('queue.retry'));
        const eligible = ['failed', 'cancelled', 'interrupted'].includes(status);
        const destination = job.kind === 'style_explorer' ? t('image_menu.explorer')
          : job.bulk_id ? t('image_menu.tools') + ' → ' + t('bulk.title') : '';
        expect(Boolean(retry)).toBe(eligible && !destination);
        if (destination) expect(row.textContent?.includes(t('queue.retry_in', { destination }))).toBe(eligible);
        if (retry) {
          await act(async () => retry.click());
          expect(post).toHaveBeenLastCalledWith('/api/image/jobs/' + status + index + '/retry');
        }
      }
    }
    expect(post).toHaveBeenCalledTimes(18);
  } finally {
    await act(async () => root.unmount());
    qc.clear();
    setLanguage('ko');
  }
});
