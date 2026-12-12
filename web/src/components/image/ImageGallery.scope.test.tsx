// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { get, post } from '../../api';
import { t } from '../../i18n';
import ImageGallery from './ImageGallery';

vi.mock('../../api', async (original) => ({ ...await original<typeof import('../../api')>(), get: vi.fn(), post: vi.fn() }));
vi.mock('../Toasts', () => ({ useToast: () => vi.fn() }));
vi.mock('./DeploymentExport', () => ({ DeploymentExport: ({ scope }: { scope: Record<string, string> }) => <div data-testid="export-scope">{JSON.stringify(scope)}</div> }));
vi.mock('./DeployUpload', () => ({ DeployUpload: ({ scope }: { scope: Record<string, string> }) => <div data-testid="upload-scope">{JSON.stringify(scope)}</div> }));

let host: HTMLDivElement;
let root: Root;
let qc: QueryClient;
const pause = async () => { await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); }); };
const settle = async () => { await act(async () => { await new Promise(resolve => setTimeout(resolve, 30)); }); };
const click = async (element: HTMLElement) => { await act(async () => element.click()); await pause(); };
const gallery = (workId: string) => <ImageGallery workId={workId} openLab={() => {}} openTools={() => {}} />;
const image = (path: string, workId: string, folder = '') => ({
  path, filename: path.split('/').at(-1), folder, kind: 'image', image_url: '/image', thumbnail_url: '/thumb',
  has_record: false, work_id: workId, character_id: '', outfit_id: '', expression_id: '', outfit_name: '',
  expression_name: '', rating: '', model_family: '', postprocessed: false, created_at: '', sha256: '',
  human_status: 'unreviewed', note: '', auto_status: 'pending', auto_reason: '', adopted: false,
});

beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
  qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  vi.mocked(get).mockImplementation(async (url) => {
    if (url.startsWith('/api/image/gallery/tree')) {
      const work = new URL(url, 'http://localhost').searchParams.get('library_work');
      return { works: work ? [{ id: work, count: 1, characters: [] }] : [{ id: 'w0', count: 1, characters: [] }, { id: 'w1', count: 1, characters: [] }],
        folders: work ? [{ path: `_single/${work}`, count: 1 }] : [], expressions: [], revision: 1 };
    }
    if (url.startsWith('/api/image/gallery?')) {
      const query = new URL(url, 'http://localhost').searchParams;
      const work = query.get('library_work') ?? 'global';
      const folder = query.get('folder');
      return { results: [image(folder ?? `${work}/image.png`, work, folder ?? '')],
        total: 1, page: Number(query.get('page') ?? 1), pages: 1, snapshot: `${work}-snapshot`, newer: 0 };
    }
    if (url === '/api/image/review/rounds') return { rounds: [], enabled: false };
    if (url.startsWith('/api/works/')) return [];
    return {};
  });
});

afterEach(async () => { await act(async () => root.unmount()); qc.clear(); host.remove(); vi.clearAllMocks(); });

it('starts work scoped, keeps the current work boundary for single images, and loads global data only on opt-in', async () => {
  await act(async () => root.render(<QueryClientProvider client={qc}>{gallery('w0')}</QueryClientProvider>));
  await pause();
  const initialTree = vi.mocked(get).mock.calls.find(([url]) => url.startsWith('/api/image/gallery/tree'))?.[0] as string;
  const initialList = vi.mocked(get).mock.calls.find(([url]) => url.startsWith('/api/image/gallery?'))?.[0] as string;
  expect(initialTree).toContain('library_work=w0');
  expect(new URL(initialList, 'http://localhost').searchParams.get('library_work')).toBe('w0');
  expect(new URL(initialList, 'http://localhost').searchParams.has('work')).toBe(false);

  await click([...host.querySelectorAll<HTMLButtonElement>('.gallery-toolbar button')]
    .find(button => button.textContent === t('gallery.export'))!);
  expect(host.querySelector('[data-testid="export-scope"]')?.textContent).toBe('{"work":"w0"}');
  await click([...host.querySelectorAll<HTMLButtonElement>('.gallery-toolbar button')]
    .find(button => button.textContent === t('deploy.upload_title'))!);
  expect(host.querySelector('[data-testid="upload-scope"]')?.textContent).toBe('{"work":"w0"}');

  const singleFolder = [...host.querySelectorAll<HTMLButtonElement>('.gallery-tree .tree-link')]
    .at(-1)!;
  expect(singleFolder.hasAttribute('aria-current')).toBe(false);
  await click(singleFolder);
  expect([...host.querySelectorAll('.gallery-tree [aria-current="location"]')]).toEqual([singleFolder]);
  const rounds = host.querySelector<HTMLButtonElement>('.gallery-toolbar button[aria-expanded]')!;
  expect(rounds.getAttribute('aria-expanded')).toBe('false');
  await click(rounds);
  expect(rounds.getAttribute('aria-expanded')).toBe('true');
  await click(rounds);
  const singleList = vi.mocked(get).mock.calls.map(([url]) => url as string)
    .find(url => url.startsWith('/api/image/gallery?') && new URL(url, 'http://localhost').searchParams.has('folder'))!;
  expect(new URL(singleList, 'http://localhost').searchParams.get('library_work')).toBe('w0');

  await click([...host.querySelectorAll<HTMLButtonElement>('.gallery-tree .tree-link')]
    .find(button => button.textContent === t('gallery.load_full_library'))!);
  await settle();
  const globalTree = vi.mocked(get).mock.calls.map(([url]) => url as string)
    .find(url => url.startsWith('/api/image/gallery/tree') && !url.includes('library_work='))!;
  const globalList = vi.mocked(get).mock.calls.map(([url]) => url as string)
    .find(url => url.startsWith('/api/image/gallery?') && !new URL(url, 'http://localhost').searchParams.has('library_work'))!;
  expect(globalTree).toBeTruthy();
  expect(globalList).toBeTruthy();
  expect(host.querySelector('.gallery-cell')?.getAttribute('data-gallery-path')).toContain('global/');

  await click([...host.querySelectorAll<HTMLButtonElement>('.gallery-tree .tree-link')]
    .find(button => button.textContent === t('gallery.return_to_work'))!);
  await settle();
  expect(host.querySelector('.gallery-cell')?.getAttribute('data-gallery-path')).toContain('w0/');
  expect(host.querySelector('.gallery-cell')?.getAttribute('data-gallery-path')).not.toContain('global/');
  expect(vi.mocked(get).mock.calls.some(([url]) => String(url).startsWith('/api/image/gallery?') && String(url).includes('library_work=w0'))).toBe(true);
});

it('does not show the previous work when the active work changes', async () => {
  function Work({ id }: { id: string }) { return <ImageGallery workId={id} openLab={() => {}} openTools={() => {}} />; }
  await act(async () => root.render(<QueryClientProvider client={qc}><Work id="w0" /></QueryClientProvider>));
  await pause();
  expect(host.querySelector('.gallery-cell')?.getAttribute('data-gallery-path')).toContain('w0/');
  await act(async () => root.render(<QueryClientProvider client={qc}><Work id="w1" /></QueryClientProvider>));
  await pause();
  expect(host.querySelector('.gallery-cell')?.getAttribute('data-gallery-path')).toContain('w1/');
  expect(host.querySelector('.gallery-cell')?.getAttribute('data-gallery-path')).not.toContain('w0/');
  expect(vi.mocked(get).mock.calls.some(([url]) => String(url).startsWith('/api/image/gallery?') && String(url).includes('library_work=w1'))).toBe(true);
});

it('can use exactly one checked image from the current work as a reference', async () => {
  const getFixture = vi.mocked(get).getMockImplementation()!;
  const first = image('w0/first.png', 'w0');
  const second = image('w0/second.png', 'w0');
  const other = image('w1/other.png', 'w1');
  vi.mocked(get).mockImplementation(async url => {
    if (!url.startsWith('/api/image/gallery?')) return getFixture(url);
    const scoped = new URL(url, 'http://localhost').searchParams.has('library_work');
    const results = scoped ? [first, second] : [first, other];
    return { results, total: results.length, page: 1, pages: 1, snapshot: scoped ? 'work' : 'global', newer: 0 };
  });
  const openReference = vi.fn();
  await act(async () => root.render(<QueryClientProvider client={qc}>
    <ImageGallery workId="w0" openLab={() => {}} openTools={() => {}} openReference={openReference} />
  </QueryClientProvider>));
  await settle();
  const action = () => [...host.querySelectorAll<HTMLButtonElement>('button')]
    .find(button => button.textContent === t('reference.use_selected'));
  const check = (path: string) => click(host.querySelector<HTMLInputElement>(`input.gallery-check[aria-label="${path}"]`)!);

  expect(action()).toBeUndefined();
  await check(first.path);
  expect(action()).toBeDefined();
  await check(second.path);
  expect(action()).toBeUndefined();
  await check(second.path);
  await click(action()!);
  expect(openReference).toHaveBeenCalledExactlyOnceWith(first.path);

  await click([...host.querySelectorAll<HTMLButtonElement>('.gallery-tree .tree-link')]
    .find(button => button.textContent === t('gallery.load_full_library'))!);
  await settle();
  await check(other.path);
  expect(host.querySelector<HTMLInputElement>(`input.gallery-check[aria-label="${other.path}"]`)?.checked).toBe(true);
  expect(action()).toBeUndefined();
  expect(openReference).toHaveBeenCalledTimes(1);
});

const pathsInGallery = () => [...host.querySelectorAll('[data-gallery-path]')]
  .map(cell => cell.getAttribute('data-gallery-path'));
const newImagesButton = () => [...host.querySelectorAll<HTMLButtonElement>('.gallery-toolbar button')]
  .find(button => button.textContent === t('gallery.new_images', { n: 2 }));

function mockGalleryRefresh(initialCount: number) {
  const getFixture = vi.mocked(get).getMockImplementation()!;
  const original = Array.from({ length: initialCount }, (_, index) => image('w0/old-' + index + '.png', 'w0'));
  const updated = [...original, image('w0/new-1.png', 'w0'), image('w0/new-2.png', 'w0')];
  let latest = original;
  let finishRefresh: () => void = () => {};
  const refreshResponse = new Promise<void>(resolve => { finishRefresh = resolve; });
  const requests: URLSearchParams[] = [];
  vi.mocked(get).mockImplementation(async url => {
    if (!url.startsWith('/api/image/gallery?')) return getFixture(url);
    const params = new URL(url, 'http://localhost').searchParams;
    const page = Number(params.get('page'));
    const snapshot = params.get('snapshot');
    requests.push(params);
    if (params.get('outfit') !== 'o0') {
      return { results: [image('w0/other-scope.png', 'w0')], total: 1, page, pages: 1, snapshot: 'other', newer: 0 };
    }
    if (!snapshot && latest === updated) await refreshResponse;
    const results = snapshot === 'before' ? original : latest;
    return { results: results.slice((page - 1) * 60, page * 60), total: results.length, page,
      page_size: 60, pages: Math.ceil(results.length / 60), snapshot: snapshot ?? (results === original ? 'before' : 'after'),
      newer: latest.length - results.length };
  });

  return {
    requests, finishRefresh,
    async notifyNewImages() {
      latest = updated;
      await act(async () => { await qc.invalidateQueries({ queryKey: ['gallery'] }); });
      await settle();
    },
  };
}

async function openOutfitGallery() {
  await act(async () => root.render(<QueryClientProvider client={qc}>
    <ImageGallery workId="w0" characterId="c0" outfitId="o0" openLab={() => {}} openTools={() => {}} />
  </QueryClientProvider>));
  await settle();
  const select = async (value: string) => {
    const dropdown = [...host.querySelectorAll<HTMLSelectElement>('.gallery-toolbar select')]
      .find(element => [...element.options].some(option => option.value === value))!;
    await act(async () => {
      dropdown.value = value;
      dropdown.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await settle();
  };
  await select('unreviewed');
  await select('oldest');
}

const action = (key: string) => [...host.querySelectorAll<HTMLButtonElement>('.gallery-toolbar button')]
  .find(button => button.textContent === t(key))!;
const verdictFilter = async (value: string) => {
  const dropdown = [...host.querySelectorAll<HTMLSelectElement>('.gallery-toolbar select')]
    .find(element => [...element.options].some(option => option.value === 'unreviewed'))!;
  await act(async () => {
    dropdown.value = value;
    dropdown.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await settle();
};

it('keeps review and regeneration first and returns focus to page selection after clearing', async () => {
  await act(async () => root.render(<QueryClientProvider client={qc}>{gallery('w0')}</QueryClientProvider>));
  await settle();
  expect(host.querySelector('.gallery-batch-actions')).toBeNull();
  await click(action('gallery.select_page'));
  const actions = host.querySelector('.gallery-batch-actions')!;
  expect([...actions.querySelectorAll('button')].map(button => button.textContent)).toEqual([
    'gallery.pass', 'gallery.fail', 'gallery.unreview', 'gallery.regenerate', 'gallery.send_to_tools', 'gallery.delete',
  ].map(key => t(key)));
  expect(actions.querySelector('.gallery-removal button')).toBe(action('gallery.delete'));
  action('gallery.clear_selection').focus();
  await click(action('gallery.clear_selection'));
  expect(host.querySelector('.gallery-batch-actions')).toBeNull();
  expect(document.activeElement).toBe(action('gallery.select_page'));
});

it('distinguishes filtered-out selections from other pages, confirms the scope and trims only on request', async () => {
  const getFixture = vi.mocked(get).getMockImplementation()!;
  const paths = Array.from({ length: 62 }, (_, index) => 'w0/' + index + '.png');
  vi.mocked(get).mockImplementation(async url => {
    if (!url.startsWith('/api/image/gallery?')) return getFixture(url);
    const query = new URL(url, 'http://localhost').searchParams;
    const matching = query.has('human_status') ? paths.slice(1) : paths;
    if (query.has('paths_only')) return { paths: matching };
    const page = Number(query.get('page'));
    return { results: matching.slice((page - 1) * 60, page * 60).map(path => image(path, 'w0')),
      total: matching.length, page, pages: 2, snapshot: 'filtered', newer: 0 };
  });
  vi.mocked(post).mockResolvedValue({ count: 2, updated: 2, accepted: 2, id: 'example' });
  await act(async () => root.render(<QueryClientProvider client={qc}>{gallery('w0')}</QueryClientProvider>));
  await settle();
  await click(host.querySelector<HTMLInputElement>('.gallery-check')!);
  await click([...host.querySelectorAll('button')].find(button => button.textContent === '›')!);
  await settle();
  await click(action('gallery.select_page'));
  await settle();
  expect(host.textContent).toContain(t('gallery.selected', { n: 3 }));
  expect(action('gallery.keep_matching')).toBeUndefined();
  await verdictFilter('unreviewed');
  await settle();
  const outside = t('gallery.selected_outside', { n: 1 });
  expect(host.textContent).toContain(outside);
  const confirm = vi.fn().mockReturnValue(false);
  vi.stubGlobal('confirm', confirm);
  try {
    for (const key of ['gallery.regenerate', 'gallery.delete', 'gallery.pass', 'gallery.send_to_tools']) {
      await click(action(key));
      expect(confirm).toHaveBeenLastCalledWith(expect.stringContaining(outside));
    }
    expect(confirm).toHaveBeenCalledTimes(4);
    expect(post).not.toHaveBeenCalled();
    confirm.mockReturnValue(true);
    await click(action('gallery.regenerate'));
    expect(post).toHaveBeenCalledWith('/api/image/gallery/regenerate', { items: [paths[0], ...paths.slice(60)] });
    await click(action('gallery.keep_matching'));
    expect(host.textContent).toContain(t('gallery.selected', { n: 2 }));
    expect(host.textContent).not.toContain(outside);
    await click(action('gallery.send_to_tools'));
    expect(post).toHaveBeenCalledWith('/api/image/tools/batches', expect.objectContaining({ paths: paths.slice(60) }));
    await click(action('gallery.pass'));
    expect(post).toHaveBeenCalledWith('/api/image/gallery/review', { verdict: 'pass', items: paths.slice(60).map(path => ({ path })) });
    expect(confirm).toHaveBeenCalledTimes(5);
    await click(action('gallery.clear_selection'));
    expect(action('gallery.regenerate')).toBeUndefined();
  } finally {
    vi.unstubAllGlobals();
  }
});

it.each(['filter', 'work', 'clear'])('ignores late select-all results after a %s change', async change => {
  const getFixture = vi.mocked(get).getMockImplementation()!;
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  vi.mocked(get).mockImplementation(async url => {
    if (!url.startsWith('/api/image/gallery?')) return getFixture(url);
    const query = new URL(url, 'http://localhost').searchParams;
    const path = query.has('human_status') ? 'w0/new.png' : 'w0/old.png';
    if (query.has('paths_only')) {
      if (path === 'w0/old.png') await pending;
      return { paths: [path] };
    }
    return { results: [image(path, 'w0')], total: 1, pages: 1, page: 1, snapshot: 'test', newer: 0 };
  });
  await act(async () => root.render(<QueryClientProvider client={qc}>{gallery('w0')}</QueryClientProvider>));
  await settle();
  await click(action('gallery.select_page'));
  await click(action('gallery.select_all'));
  expect(vi.mocked(get).mock.calls.some(([url]) => url.includes('paths_only=1'))).toBe(true);
  if (change === 'filter') {
    await verdictFilter('unreviewed');
    await click(action('gallery.select_all'));
  } else if (change === 'work') {
    await click(host.querySelector<HTMLButtonElement>('.gallery-tree .tree-link')!);
  } else {
    await click(action('gallery.clear_selection'));
  }
  await act(async () => release());
  await settle();
  expect(host.querySelector<HTMLInputElement>('.gallery-check')!.checked).toBe(change === 'filter');
  expect(!!action('gallery.clear_selection')).toBe(change === 'filter');
});

it('blocks actions while checking an off-page selection and retries a failed lookup', async () => {
  const getFixture = vi.mocked(get).getMockImplementation()!;
  let online = false;
  vi.mocked(get).mockImplementation(async url => {
    if (!url.startsWith('/api/image/gallery?')) return getFixture(url);
    const query = new URL(url, 'http://localhost').searchParams;
    if (query.has('paths_only')) {
      if (!online) throw new Error('offline');
      return { paths: ['w0/new.png'] };
    }
    const path = query.has('human_status') ? 'w0/new.png' : 'w0/old.png';
    return { results: [image(path, 'w0')], total: 61, pages: 2, page: 1, snapshot: 'test', newer: 0 };
  });
  await act(async () => root.render(<QueryClientProvider client={qc}>{gallery('w0')}</QueryClientProvider>));
  await settle();
  await click(action('gallery.select_page'));
  await verdictFilter('unreviewed');
  await settle();
  expect(host.textContent).toContain(t('gallery.selection_failed'));
  expect(action('gallery.regenerate').disabled).toBe(true);
  expect(action('gallery.delete').disabled).toBe(true);
  online = true;
  await click(action('common.retry'));
  await settle();
  expect(host.textContent).toContain(t('gallery.selected_outside', { n: 1 }));
  await click(action('gallery.keep_matching'));
  expect(action('gallery.regenerate')).toBeUndefined();
  expect(post).not.toHaveBeenCalled();
});

it.each([
  { count: 61, command: 'gallery.pass', expectedPage: 1, visible: 60 },
  { count: 121, command: 'gallery.delete', expectedPage: 2, visible: 60 },
  { count: 62, command: 'gallery.pass', expectedPage: 2, visible: 1 },
  { count: 1, command: 'gallery.delete', expectedPage: 1, visible: 0 },
])('keeps the last valid page after $command with $count results', async ({ count, command, expectedPage, visible }) => {
  const getFixture = vi.mocked(get).getMockImplementation()!;
  const remaining = Array.from({ length: count }, (_, i) => image('w0/' + i + '.png', 'w0'));
  const requests: number[] = [];
  vi.mocked(get).mockImplementation(async url => {
    if (!url.startsWith('/api/image/gallery?')) return getFixture(url);
    const query = new URL(url, 'http://localhost').searchParams;
    if (query.has('paths_only')) return { paths: remaining.map(item => item.path) };
    const page = Number(query.get('page'));
    requests.push(page);
    return { results: remaining.slice((page - 1) * 60, page * 60), total: remaining.length,
      page, pages: Math.ceil(remaining.length / 60), snapshot: 'test', newer: 0 };
  });
  vi.mocked(post).mockImplementation(async (_, body) => {
    const selection = body as { paths?: string[]; items?: { path: string }[] };
    const path = selection.paths?.[0] ?? selection.items![0].path;
    remaining.splice(remaining.findIndex(item => item.path === path), 1);
    return { updated: 1, deleted: 1 };
  });
  await act(async () => root.render(<QueryClientProvider client={qc}>{gallery('w0')}</QueryClientProvider>));
  await settle();
  await verdictFilter('unreviewed');
  const lastPage = Math.ceil(count / 60);
  for (let i = 1; i < lastPage; i++) {
    await click([...host.querySelectorAll('button')].find(button => button.textContent === '›')!);
    await settle();
  }
  await click(host.querySelector<HTMLInputElement>('.gallery-check')!);
  requests.length = 0;
  vi.stubGlobal('confirm', () => true);
  try {
    await click(action(command));
    await settle();
    await settle();
    expect(pathsInGallery()).toHaveLength(visible);
    expect(requests).toEqual(lastPage === expectedPage ? [lastPage] : [lastPage, expectedPage]);
    expect(host.textContent!.includes(t('gallery.empty'))).toBe(visible === 0);
    if (visible) expect(pathsInGallery()[0]).toBe(remaining[(expectedPage - 1) * 60].path);
    await verdictFilter('');
    await settle();
    expect(pathsInGallery()).toHaveLength(Math.min(60, remaining.length));
  } finally {
    vi.unstubAllGlobals();
  }
});

it.each([199, 200, 201])('never truncates %i matching paths when regenerating across pages', async count => {
  const getFixture = vi.mocked(get).getMockImplementation()!;
  const paths = Array.from({ length: count }, (_, index) => 'w0/' + index + '.png');
  vi.mocked(get).mockImplementation(async url => {
    if (!url.startsWith('/api/image/gallery?')) return getFixture(url);
    const query = new URL(url, 'http://localhost').searchParams;
    if (query.get('paths_only') === '1') return { paths };
    const page = Number(query.get('page'));
    return { results: paths.slice((page - 1) * 60, page * 60).map(path => image(path, 'w0')),
      total: count, page, pages: Math.ceil(count / 60), snapshot: 'filtered', newer: 0 };
  });
  vi.mocked(post).mockResolvedValue({ count: Math.min(count, 200) });
  await openOutfitGallery();
  const button = (key: string) => [...host.querySelectorAll<HTMLButtonElement>('.gallery-toolbar button')]
    .find(element => element.textContent === t(key))!;
  await click(button('gallery.select_all'));
  const all = vi.mocked(get).mock.calls.find(([url]) => url.includes('paths_only=1'))![0];
  expect(all).toContain('human_status=unreviewed');
  expect(all).toContain('outfit=o0');
  expect(host.textContent).toContain(t('gallery.selected', { n: count }));
  const warning = t('gallery.regenerate_limit', { n: count, limit: 200 });
  if (count === 201) {
    expect(host.textContent).toContain(warning);
    expect(button('gallery.regenerate').disabled).toBe(true);
    expect(document.getElementById(button('gallery.regenerate').getAttribute('aria-describedby')!)?.textContent).toBe(warning);
    await click(button('gallery.regenerate'));
    expect(post).not.toHaveBeenCalled();
    expect(host.querySelector<HTMLInputElement>('.gallery-check')!.checked).toBe(true);
    await click(host.querySelector<HTMLInputElement>('.gallery-check')!);
    expect(host.textContent).toContain(t('gallery.selected', { n: 200 }));
  }
  expect(host.textContent).not.toContain(warning);
  expect(post).not.toHaveBeenCalled();
  expect(button('gallery.regenerate').disabled).toBe(false);
  await click(button('gallery.regenerate'));
  expect(post).toHaveBeenCalledExactlyOnceWith('/api/image/gallery/regenerate', { items: count > 200 ? paths.slice(1) : paths });
});

it.each([1, 60])('adopts the refreshed snapshot and keeps the gallery controls (%s existing images)', async initialCount => {
  const { requests, finishRefresh, notifyNewImages } = mockGalleryRefresh(initialCount);
  await openOutfitGallery();
  expect(pathsInGallery()).toHaveLength(initialCount);

  await notifyNewImages();
  expect(newImagesButton()).toBeDefined();
  await click(newImagesButton()!);
  expect(pathsInGallery()).toHaveLength(initialCount);

  await act(async () => { finishRefresh(); });
  await settle();
  expect(newImagesButton()).toBeUndefined();
  expect(requests.some(params => params.get('snapshot') === 'after' && params.get('work') === 'w0' &&
    params.get('character') === 'c0' && params.get('outfit') === 'o0' &&
    params.get('human_status') === 'unreviewed' && params.get('sort') === 'oldest')).toBe(true);

  if (initialCount === 60) {
    const nextPage = [...host.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent === '›');
    expect(nextPage).toBeDefined();
    await click(nextPage!);
    await settle();
    expect(requests.some(params => params.get('snapshot') === 'after' && params.get('page') === '2')).toBe(true);
  }
  expect(pathsInGallery()).toEqual(initialCount === 60
    ? ['w0/new-1.png', 'w0/new-2.png']
    : ['w0/old-0.png', 'w0/new-1.png', 'w0/new-2.png']);
});

it('keeps the latest scope when an earlier refresh finishes', async () => {
  const { requests, finishRefresh, notifyNewImages } = mockGalleryRefresh(1);
  await openOutfitGallery();
  await notifyNewImages();
  await click(newImagesButton()!);
  expect(requests.at(-1)?.get('outfit')).toBe('o0');

  const thisWork = [...host.querySelectorAll<HTMLButtonElement>('.gallery-tree .tree-link')]
    .find(button => button.textContent === t('gallery.this_work_images'));
  await click(thisWork!);
  await settle();
  expect(pathsInGallery()).toEqual(['w0/other-scope.png']);

  await act(async () => { finishRefresh(); });
  await settle();
  expect(pathsInGallery()).toEqual(['w0/other-scope.png']);
  expect(requests.at(-1)?.get('snapshot')).toBe('other');
});

it('clears a private scene folder when the gallery tree switches to another work', async () => {
  qc.setQueryData(['scene-folders', 'w0'], [{ id: 'folder-a', name: 'Cafe', scope: 'work' }]);
  qc.setQueryData(['scene-folders', 'w1'], []);
  await act(async () => root.render(<QueryClientProvider client={qc}>{gallery('w0')}</QueryClientProvider>));
  await click([...host.querySelectorAll<HTMLButtonElement>('.gallery-tree button')].find(
    button => button.textContent === t('gallery.load_full_library'),
  )!);
  await settle();
  await click(host.querySelector<HTMLButtonElement>('button[title="w0"]')!);
  const folder = host.querySelector<HTMLSelectElement>('select[aria-label="' + t('scene.folders') + '"]')!;
  await act(async () => {
    folder.value = 'folder-a';
    folder.dispatchEvent(new Event('change', { bubbles: true }));
  });
  expect(vi.mocked(get).mock.calls.some(([url]) => url.includes('scene_folder=folder-a'))).toBe(true);
  await click([...host.querySelectorAll<HTMLButtonElement>('.gallery-toolbar button')]
    .find(button => button.textContent === t('gallery.export'))!);
  expect(JSON.parse(host.querySelector('[data-testid="export-scope"]')!.textContent!)).toMatchObject({ work: 'w0', scene_folder: 'folder-a' });
  await click(host.querySelector<HTMLButtonElement>('button[title="w1"]')!);
  await settle();
  const requests = vi.mocked(get).mock.calls.map(([url]) => new URL(url, 'http://localhost'))
    .filter(url => url.pathname === '/api/image/gallery' && url.searchParams.get('work') === 'w1');
  expect(requests.length).toBeGreaterThan(0);
  expect(requests.every(url => !url.searchParams.has('scene_folder'))).toBe(true);
});
