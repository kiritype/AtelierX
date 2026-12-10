// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { expect, it, vi } from 'vitest';
import { t } from '../../i18n';
import ImageBoard from './ImageBoard';

vi.mock('../../api', async original => ({ ...await original<typeof import('../../api')>(), get: vi.fn(), put: vi.fn() }));

it.each(['', 'deleted-folder'])('filters board progress and missing targets for unfiled scenes with folder %j', async (folder) => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  sessionStorage.clear();
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  qc.setQueryData(['image-board', 'W001'], {
    expressions: [
      { id: 'e1', name: 'Cafe smile', rating: 'general', folder: 'f1' },
      { id: 'e2', name: 'Rain cry', rating: 'general', folder },
    ],
    characters: [{
      id: 'C001',
      name: 'Alice',
      outfits: [{ id: 'o01', name: 'Uniform' }],
      cells: {
        'o01/e1': { state: 'adopted', images: 1, queued: 0 },
        'o01/e2': { state: 'missing', images: 0, queued: 0 },
      },
      required: 2,
      adopted: 1,
    }],
    required: 2,
    adopted: 1,
  });
  qc.setQueryData(['scene-folders', 'W001'], [{ id: 'f1', name: 'Indoor', scope: 'work', revision: 'r1' }]);

  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const openGenerate = vi.fn();
  try {
    await act(async () => root.render(
      <QueryClientProvider client={qc}>
        <ImageBoard workId="W001" openGenerate={openGenerate} openGallery={() => {}} />
      </QueryClientProvider>
    ));
    expect(host.textContent).toContain('Cafe smile');
    expect(host.textContent).toContain('Rain cry');
    expect(host.textContent).toContain(t('board.progress', { adopted: 1, required: 2, percent: 50 }));

    const select = host.querySelector('select') as HTMLSelectElement;
    expect(select.querySelector('option[value="unfiled"]')?.textContent).toContain('(1)');
    await act(async () => {
      select.value = 'f1';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(host.textContent).toContain('Cafe smile');
    expect(host.textContent).not.toContain('Rain cry');
    expect(host.textContent).toContain(t('board.progress', { adopted: 1, required: 1, percent: 100 }));
    const missingBtn = [...host.querySelectorAll('button')].find((b) => b.textContent === t('board.generate_missing', { n: 0 })) as HTMLButtonElement;
    expect(missingBtn.disabled).toBe(true);

    await act(async () => {
      select.value = 'unfiled';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(host.textContent).not.toContain('Cafe smile');
    expect(host.textContent).toContain('Rain cry');
    const unfiledMissing = [...host.querySelectorAll('button')].find((b) => b.textContent === t('board.generate_missing', { n: 1 })) as HTMLButtonElement;
    await act(async () => unfiledMissing.click());
    expect(openGenerate).toHaveBeenCalledOnce();
  } finally {
    await act(async () => root.unmount());
    qc.clear();
    host.remove();
    sessionStorage.clear();
  }
});
