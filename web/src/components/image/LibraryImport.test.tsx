// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { expect, it, vi } from 'vitest';
import { post } from '../../api';
import { t } from '../../i18n';
import LibraryImport from './LibraryImport';

vi.mock('../../api', async original => ({ ...await original<typeof import('../../api')>(), post: vi.fn() }));
vi.mock('../Toasts', () => ({ useToast: () => vi.fn() }));

it.each(['work', 'global'] as const)('resets choices when leaving %s and uses only the new preview', async start => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const destination = start === 'work' ? 'global' : 'work';
  const preview = (scope: string) => ({
    items: ['existing', 'new'].map((id, index) => ({
      id, name: id, exists: index === 0, revision: index === 0 ? scope + '-rev' : null,
      scope, here_scope: scope, changes: [], unknown: [], includes_composition: index === 1,
    })),
  });
  let finishPreview!: (result: ReturnType<typeof preview>) => void;
  vi.mocked(post).mockReset().mockImplementation(async (url, body) => {
    if (url.endsWith('/import')) return { written: [], items: {} };
    const { scope } = body as { scope: string };
    if (scope === start) return preview(scope);
    return new Promise(resolve => { finishPreview = resolve; });
  });
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const file = { items: { existing: { scope: start } } };
  const settlePreview = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
  const selects = () => host.querySelectorAll('select');
  const apply = () => host.querySelector<HTMLButtonElement>('button.primary')!;
  const choose = async (select: HTMLSelectElement, value: string) => {
    await act(async () => {
      select.value = value;
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
  };
  try {
    await act(async () => root.render(<QueryClientProvider client={qc}>
      <LibraryImport kind="expressions" workId="w1" file={file} onClose={() => {}} onDone={() => {}} />
    </QueryClientProvider>));
    await settlePreview();
    expect(selects()).toHaveLength(3);
    expect(host.textContent).toContain(t('lib.share.includes_composition'));
    await choose(selects()[1], 'overwrite');
    await choose(selects()[2], 'skip');
    expect(host.textContent).not.toContain(t('lib.share.includes_composition'));
    await choose(selects()[0], destination);
    expect(apply().disabled).toBe(true);
    await act(async () => { finishPreview(preview(destination)); });
    await settlePreview();
    expect(selects()).toHaveLength(3);
    expect([selects()[1].value, selects()[2].value]).toEqual(['skip', 'add']);
    expect(host.textContent).toContain(t('lib.share.includes_composition'));
    expect(apply().textContent).toBe(t('lib.share.import_apply', { n: 1 }));
    await act(async () => apply().click());
    expect(post).toHaveBeenLastCalledWith(expect.stringMatching(/\/import$/), expect.objectContaining({
      scope: destination, choices: { existing: 'skip', new: 'add' }, revisions: { existing: destination + '-rev', new: null },
    }));
    await choose(selects()[1], 'overwrite');
    await act(async () => apply().click());
    expect(post).toHaveBeenLastCalledWith(expect.any(String), expect.objectContaining({
      scope: destination, choices: { existing: 'overwrite', new: 'add' },
    }));
  } finally {
    await act(async () => root.unmount());
    qc.clear();
    host.remove();
  }
});
