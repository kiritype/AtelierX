// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { expect, it, vi } from 'vitest';
import { get, post } from '../../api';
import { setLanguage, t } from '../../i18n';
import ImageQueue from './ImageQueue';

vi.mock('../../api', async original => ({ ...await original<typeof import('../../api')>(), get: vi.fn(), post: vi.fn() }));

it.each(['ko', 'en'])('keeps the queue status and actions independent of the list filter in %s', async language => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  setLanguage(language);
  vi.mocked(post).mockReset();
  const qc = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  qc.setQueryData(['works'], { works: [] });
  const host = document.createElement('div');
  const root = createRoot(host);
  const setQueue = (statuses: string[], paused = false) => qc.setQueryData(['image-queue'], {
    paused, gpu: { label: '' }, jobs: statuses.map((status, i) => ({ status, id: String(i), created_at: '2026-12-10' })),
  });
  const update = async (statuses: string[], state: string, paused = false) => {
    await act(async () => { setQueue(statuses, paused); await new Promise(resolve => setTimeout(resolve, 0)); });
    expect(host.querySelector('.queue-summary strong')?.textContent).toBe(t(state));
  };
  const button = (key: string) => [...host.querySelectorAll('button')].find(b => b.textContent === t(key))!;
  try {
    setQueue([]);
    await act(async () => root.render(<QueryClientProvider client={qc}><ImageQueue /></QueryClientProvider>));
    expect(host.textContent).toContain(t('queue.idle'));
    expect(button('queue.cancel_queued').disabled).toBe(true);
    expect(button('queue.clear_finished').disabled).toBe(true);
    button('queue.cancel_queued').click();
    button('queue.clear_finished').click();
    expect(post).not.toHaveBeenCalled();
    await update(['done'], 'queue.idle');
    expect(button('queue.clear_finished').disabled).toBe(false);
    await act(async () => button('queue.show.done').click());
    await update(['running', 'queued'], 'queue.running');
    expect(button('queue.cancel_queued').disabled).toBe(false);
    expect(button('queue.clear_finished').disabled).toBe(true);
    expect(host.querySelector('.empty')?.textContent).toBe(t('queue.empty_filter'));
    await update(['queued'], 'queue.status.queued');
    await update(['cancelling'], 'queue.status.cancelling');
    expect(button('queue.cancel_queued').disabled).toBe(true);
    await update(['running', 'queued'], 'queue.paused', true);
    expect(button('queue.resume')).toBeTruthy();
  } finally {
    await act(async () => root.unmount());
    qc.clear();
    setLanguage('ko');
  }
});

it.each(['ko', 'en'])('confirms all cleanable counts and keeps failure removal explicit in %s', async language => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  setLanguage(language);
  const confirm = vi.fn().mockReturnValueOnce(false).mockReturnValue(true);
  vi.stubGlobal('confirm', confirm);
  vi.mocked(post).mockReset().mockResolvedValue({});
  const qc = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  const jobs = ['failed', 'interrupted'].map(status => ({ id: 'job-' + status, status, created_at: '2026-12-10' }));
  const data = { paused: false, gpu: { label: '' }, jobs };
  qc.setQueryData(['works'], { works: [] });
  qc.setQueryData(['image-queue'], { ...data, status_counts: { done: 11, cancelled: 2, failed: 1, interrupted: 1 } });
  vi.mocked(get).mockResolvedValue(data);
  const host = document.createElement('div');
  const root = createRoot(host);
  try {
    await act(async () => root.render(<QueryClientProvider client={qc}><ImageQueue /></QueryClientProvider>));
    const clear = [...host.querySelectorAll('button')].find(b => b.textContent === t('queue.clear_finished'))!;
    expect(host.textContent).toContain(t('queue.hidden_history', { n: 13 }));
    await act(async () => clear.click());
    expect(confirm).toHaveBeenCalledWith(t('queue.clear_confirm', { done: 11, cancelled: 2 }));
    expect(post).not.toHaveBeenCalled();
    await act(async () => clear.click());
    expect(post).toHaveBeenCalledWith('/api/image/queue/clear-finished', { expected: { done: 11, cancelled: 2 } });
    await vi.waitFor(() => expect(clear.disabled).toBe(true));
    expect(host.querySelectorAll('.queue-row')).toHaveLength(2);
    const remove = host.querySelector<HTMLButtonElement>(`.status-failed button[aria-label="${t('queue.remove_record')}"]`)!;
    await act(async () => remove.click());
    expect(confirm).toHaveBeenLastCalledWith(t('queue.remove_error_confirm'));
    expect(post).toHaveBeenLastCalledWith('/api/image/jobs/job-failed/remove');
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
    qc.clear();
    setLanguage('ko');
  }
});

it('shows resolved names and keeps job IDs for queue actions', async () => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.mocked(get).mockImplementation(async url => {
    if (url === '/api/image/queue') return { paused: false, gpu: { label: '', state_label: null, waiting: null }, jobs: [
      { id: 'job-one', status: 'queued', work_id: 'W001', character_id: 'C001', outfit_id: 'o01', expression_id: 'e01', created_at: '2026-10-18', seed: null },
      { id: 'job-two', status: 'queued', work_id: 'W001', character_id: 'C999', outfit_id: 'o01', expression_id: 'e01', created_at: '2026-10-18', seed: null },
    ] };
    if (url === '/api/works') return { works: [{ id: 'W001', name: 'Demo work' }] };
    if (url === '/api/works/W001/image/designs') return [{ id: 'C001', name: 'Mira', outfits: [{ id: 'o01', name: 'Uniform' }] }];
    throw new Error(`Unexpected request: ${url}`);
  });
  vi.mocked(post).mockResolvedValue({});
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const host = document.createElement('div'); document.body.append(host); const root = createRoot(host);
  try {
    await act(async () => { root.render(<QueryClientProvider client={qc}><ImageQueue /></QueryClientProvider>); });
    for (let attempt = 0; attempt < 10 && !host.textContent?.includes('Demo work · Mira'); attempt++) {
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)); });
    }
    expect(host.textContent).toContain('Demo work · Mira');
    expect(host.textContent).toContain('Demo work · C999');
    expect(host.querySelector('[title="W001 · C001"]')).not.toBeNull();
    await act(async () => (host.querySelector('.queue-row button') as HTMLButtonElement).click());
    expect(post).toHaveBeenCalledWith('/api/image/jobs/job-one/cancel');
  } finally {
    await act(async () => root.unmount()); qc.clear(); host.remove();
  }
});


it.each(['ko', 'en'])('labels mixed jobs without prompt excerpts, empty separators or raw kinds in %s', async language => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  setLanguage(language);
  const tagTitle = { key: 'server.tagger.tagging', text: 'Tagging · cat.png', values: { name: 'cat.png' } };
  const kinds = [
    { kind: 'single', title: 'private prompt' },
    { kind: 'single', is_reference: true, expression_name: 'Smile', title: 'private prompt' },
    { kind: 'tag', title: tagTitle },
    { kind: 'lab', lab_index: 2, lab_variant: 'private prompt' },
    { kind: 'style_explorer' },
  ];
  const jobs = [
    ...kinds,
    ...kinds.map(job => ({ ...job, work_id: 'W001' })),
    { kind: 'post', post_op: 'upscale', tool_name: 'cat.png' },
    { kind: 'tag' },
    { kind: 'other_queue_job' },
    { kind: 'image', work_id: 'W001', expression_name: 'Smile' },
  ].map((job, i) => ({ ...job, id: String(i), status: 'queued', created_at: '2026-10-18' }));
  const qc = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  qc.setQueryData(['image-queue'], { paused: false, gpu: { label: '' }, jobs });
  qc.setQueryData(['works'], { works: [{ id: 'W001', name: 'Demo work' }] });
  qc.setQueryData(['image-designs', 'W001'], []);
  const host = document.createElement('div');
  const root = createRoot(host);
  try {
    await act(async () => root.render(<QueryClientProvider client={qc}><ImageQueue /></QueryClientProvider>));
    const titles = [...host.querySelectorAll('.queue-row strong')].map(el => el.textContent);
    const expected = [
      t('queue.kind.single'), t('queue.kind.reference') + ' · Smile',
      t('server.tagger.tagging', { name: 'cat.png' }), t('queue.kind.lab') + ' #2', t('queue.kind.style_explorer'),
    ];
    expect(titles.slice(0, 10)).toEqual([...expected, ...expected.map(title => 'Demo work · ' + title)]);
    expect(titles.slice(10)).toEqual([t('queue.post_op.upscale'), t('queue.kind.tag'), t('queue.kind.image'), 'Demo work']);
    expect(host.textContent).toContain(t('queue.post_op.upscale') + ' · cat.png');
    expect(host.textContent).toContain('Demo work · Smile');
    expect(host.textContent).not.toMatch(/private prompt|style_explorer|other_queue_job|queue\.kind|·\s*·|undefined|null/);
  } finally {
    await act(async () => root.unmount());
    qc.clear();
    setLanguage('ko');
  }
});

it('shows a first-load error and can retry to the normal empty state', async () => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  let requests = 0;
  vi.mocked(get).mockReset().mockImplementation(async (url) => {
    if (url === '/api/works') return { works: [] };
    if (url !== '/api/image/queue') throw new Error(`Unexpected request: ${url}`);
    if (++requests === 1) throw new Error('offline');
    return { paused: false, gpu: { label: '', state_label: null, waiting: null }, jobs: [] };
  });
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const settle = async () => {
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)); });
  };
  try {
    await act(async () => root.render(<QueryClientProvider client={qc}><ImageQueue /></QueryClientProvider>));
    await settle();
    expect(host.querySelector('[role="alert"]')?.textContent).toBe(t('queue.load_failed'));
    await act(async () => host.querySelector('button')!.click());
    await settle();
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(host.textContent).toContain(t('queue.empty'));
  } finally {
    await act(async () => root.unmount());
    qc.clear();
    host.remove();
  }
});
