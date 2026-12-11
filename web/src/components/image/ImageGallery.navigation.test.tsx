// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { get, post } from '../../api';
import { t } from '../../i18n';
import ImageGallery, { type GalleryItem } from './ImageGallery';

vi.mock('../../api', async (original) => ({ ...await original<typeof import('../../api')>(), get: vi.fn(), post: vi.fn() }));
vi.mock('../Toasts', () => ({ useToast: () => vi.fn() }));

let host: HTMLDivElement;
let root: Root;
let qc: QueryClient;
let statuses: Record<string, GalleryItem['human_status']>;
let delayNext: (() => Promise<void>) | null;
let failNext: boolean;
let notes: Record<string, string>;

const items = Array.from({ length: 61 }, (_, index): GalleryItem => ({
  path: `folder/${String(index).padStart(3, '0')}.png`, filename: `${index}.png`, folder: 'folder',
  kind: 'image', image_url: `/image/${index}`, thumbnail_url: `/thumb/${index}`, has_record: true,
  work_id: 'w0', character_id: 'c0', outfit_id: 'o0', expression_id: 'e0', outfit_name: 'Outfit',
  expression_name: 'Smile', rating: '', model_family: '', postprocessed: false, created_at: '', sha256: '',
  human_status: 'unreviewed', note: `note ${index}`, auto_status: 'pending', auto_reason: '', adopted: false,
}));
const annotated = (item: GalleryItem): GalleryItem => ({ ...item, note: notes[item.path] ?? item.note, human_status: statuses[item.path] ?? 'unreviewed' });
const pause = async () => { await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); }); };
const click = async (element: HTMLElement) => { await act(async () => element.click()); await pause(); };
const currentPath = () => host.querySelector('.gallery-detail-side > .mono')?.textContent;
const nav = (direction: 'prev' | 'next') => host.querySelector<HTMLButtonElement>(`.gallery-detail .nav.${direction}`)!;

beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
  qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  statuses = {}; notes = {}; delayNext = null; failNext = false;
  vi.mocked(get).mockImplementation(async (url) => {
    if (url.startsWith('/api/image/gallery/tree')) return { works: [], folders: [], expressions: [], revision: 1 };
    if (url === '/api/image/review/rounds') return { rounds: [], enabled: false };
    if (url === '/api/works/w0/image/designs') return [];
    if (url.startsWith('/api/image/gallery/detail?')) {
      const path = new URL(url, 'http://localhost').searchParams.get('path')!;
      const item = annotated(items.find(value => value.path === path)!);
      return { ...item, record: { positive: `prompt ${path}`, settings: { model: path } }, history: [], adopted_path: null };
    }
    if (url.startsWith('/api/image/gallery?')) {
      const query = new URL(url, 'http://localhost').searchParams;
      expect(query.get('work')).toBeNull();
      expect(query.get('library_work')).toBe('w0');
      expect(query.get('sort')).toBe('oldest');
      if (query.get('direction') === 'next' && delayNext) await delayNext();
      if (query.get('direction') && failNext) { failNext = false; throw new Error('load failed'); }
      const matched = items.filter(item => !query.get('human_status') || annotated(item).human_status === query.get('human_status'));
      const anchor = query.get('anchor');
      const rank = items.findIndex(item => item.path === anchor);
      const anchorIndex = rank < 0 ? null : matched.filter(item => items.indexOf(item) < rank).length;
      const included = anchorIndex !== null && matched[anchorIndex]?.path === anchor;
      const direction = query.get('direction');
      const candidate = anchorIndex === null ? null : direction === 'prev' ? anchorIndex - 1 : direction === 'next' ? anchorIndex + Number(included) : null;
      const targetIndex = candidate !== null && candidate >= 0 && candidate < matched.length ? candidate : null;
      const page = targetIndex !== null ? Math.floor(targetIndex / 60) + 1 : anchorIndex !== null
        ? Math.floor(Math.min(anchorIndex, Math.max(0, matched.length - 1)) / 60) + 1 : Number(query.get('page') ?? 1);
      return { results: matched.slice((page - 1) * 60, page * 60).map(annotated), total: matched.length,
        page, page_size: 60, pages: Math.ceil(matched.length / 60), snapshot: '1000', newer: 0,
        anchor_index: anchorIndex, anchor_in_results: included, target_index: targetIndex };
    }
    return {};
  });
  vi.mocked(post).mockImplementation(async (url, body) => {
    if (url === '/api/image/gallery/review') {
      const review = body as { verdict: GalleryItem['human_status']; items: { path: string }[]; note?: string };
      for (const item of review.items) {
        statuses[item.path] = review.verdict;
        if (review.note !== undefined) notes[item.path] = review.note;
      }
      return { ok: true };
    }
    return {};
  });
});
afterEach(async () => { await act(async () => root.unmount()); qc.clear(); host.remove(); vi.clearAllMocks(); });

async function renderOldestUnreviewed() {
  await act(async () => root.render(<QueryClientProvider client={qc}>
    <ImageGallery workId="w0" openLab={() => {}} openTools={() => {}} />
  </QueryClientProvider>));
  await pause();
  const selects = host.querySelectorAll<HTMLSelectElement>('.gallery-toolbar select');
  await act(async () => { selects[1].value = 'unreviewed'; selects[1].dispatchEvent(new Event('change', { bubbles: true })); });
  await act(async () => { selects[3].value = 'oldest'; selects[3].dispatchEvent(new Event('change', { bubbles: true })); });
  await pause();
}


const noteInput = () => host.querySelector<HTMLTextAreaElement>('.gallery-detail textarea')!;
const noteButton = (text: string) => [...host.querySelectorAll<HTMLButtonElement>('.gallery-detail button')]
  .find(button => button.textContent?.trim() === text);
const saveNote = () => noteButton(t('common.save'))!;
async function editNote(value: string) {
  const input = noteInput();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

it('keeps an oversized note and a failed save editable, then retries all 2000 Unicode characters', async () => {
  await renderOldestUnreviewed();
  await click(host.querySelector<HTMLButtonElement>('.gallery-open')!);
  const limit = '🙂'.repeat(2000);
  await editNote(limit + 'a');
  expect(host.textContent).toContain(t('gallery.note_limit', { limit: 2000 }));
  expect(saveNote().disabled).toBe(true);
  expect(noteInput().value).toBe(limit + 'a');
  expect(post).not.toHaveBeenCalled();
  await editNote(limit);
  vi.mocked(post).mockRejectedValueOnce(new Error('offline'));
  await click(saveNote());
  expect(noteInput().value).toBe(limit);
  expect(saveNote().disabled).toBe(false);
  await click(saveNote());
  expect(notes[items[0].path]).toBe(limit);
  expect(saveNote()).toBeUndefined();
});

it('saves the reason together with edited text and keeps both after another save and reopening', async () => {
  await renderOldestUnreviewed();
  await click(host.querySelector<HTMLButtonElement>('.gallery-open')!);
  const fail = [...host.querySelectorAll<HTMLButtonElement>('.gallery-detail button')]
    .find(button => button.textContent?.trim().startsWith(t('gallery.human.fail')))!;
  await click(fail);
  const reason = t('gallery.reason.hands');
  await editNote('draft');
  await click(noteButton(reason)!);
  const merged = 'draft, ' + reason;
  expect(noteInput().value).toBe(merged);
  expect(notes[items[0].path]).toBe(merged);
  expect(noteButton(reason)!.disabled).toBe(true);
  await editNote(merged + ', more');
  await click(saveNote());
  await click(host.querySelector<HTMLButtonElement>('.gallery-detail .ghost')!);
  const filter = host.querySelectorAll<HTMLSelectElement>('.gallery-toolbar select')[1];
  await act(async () => { filter.value = ''; filter.dispatchEvent(new Event('change', { bubbles: true })); });
  await pause();
  await click(host.querySelector<HTMLButtonElement>('.gallery-open')!);
  expect(noteInput().value).toBe(merged + ', more');
});

it.each([false, true])('keeps newer input when a save resolves late (navigate: %s)', async navigate => {
  await renderOldestUnreviewed();
  await click(host.querySelector<HTMLButtonElement>('.gallery-open')!);
  await editNote('submitted');
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  const persist = vi.mocked(post).getMockImplementation()!;
  vi.mocked(post).mockImplementationOnce(async (url, body) => {
    await pending;
    return persist(url, body);
  });
  await click(saveNote());
  if (navigate) await click(nav('next'));
  await editNote('later edit');
  await act(async () => release());
  await pause();
  expect(currentPath()).toBe(items[navigate ? 1 : 0].path);
  expect(noteInput().value).toBe('later edit');
  expect(saveNote().disabled).toBe(false);
  expect(notes[items[0].path]).toBe('submitted');
});

it('keeps oversized and failed drafts per path after navigating and closing the dialog', async () => {
  await renderOldestUnreviewed();
  await click(host.querySelector<HTMLButtonElement>('.gallery-open')!);
  await editNote('a'.repeat(2001));
  await click(nav('next'));
  expect(noteInput().value).toBe('note 1');
  await editNote('failed note');
  vi.mocked(post).mockRejectedValueOnce(new Error('offline'));
  await click(saveNote());
  await click(host.querySelector<HTMLButtonElement>('.gallery-detail .ghost')!);
  expect(host.querySelectorAll('.gallery-caption .badge')).toHaveLength(2);
  await click(host.querySelector<HTMLButtonElement>('.gallery-open')!);
  expect(noteInput().value).toBe('a'.repeat(2001));
  expect(saveNote().disabled).toBe(true);
  await click(nav('next'));
  expect(noteInput().value).toBe('failed note');
  await click(saveNote());
  expect(notes[items[1].path]).toBe('failed note');
  expect(host.querySelectorAll('.gallery-caption .badge')).toHaveLength(1);
});

it('retains edits made after submission if the dialog closes before the delayed response', async () => {
  await renderOldestUnreviewed();
  await click(host.querySelector<HTMLButtonElement>('.gallery-open')!);
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  const persist = vi.mocked(post).getMockImplementation()!;
  vi.mocked(post).mockImplementationOnce(async (url, body) => {
    await pending;
    return persist(url, body);
  });
  await editNote('sent');
  await click(saveNote());
  await editNote('typed while saving');
  await click(host.querySelector<HTMLButtonElement>('.gallery-detail .ghost')!);
  await act(async () => release());
  await pause();
  await click(host.querySelector<HTMLButtonElement>('.gallery-open')!);
  expect(notes[items[0].path]).toBe('sent');
  expect(noteInput().value).toBe('typed while saving');
  expect(saveNote().disabled).toBe(false);
});

it('requires the detail note before saving a reason and supports retry after a delayed read fails', async () => {
  await renderOldestUnreviewed();
  const filter = host.querySelectorAll<HTMLSelectElement>('.gallery-toolbar select')[1];
  statuses[items[0].path] = 'fail';
  await act(async () => { filter.value = 'fail'; filter.dispatchEvent(new Event('change', { bubbles: true })); });
  await pause();
  const read = vi.mocked(get).getMockImplementation()!;
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  let unavailable = true;
  vi.mocked(get).mockImplementation(async url => {
    if (url.startsWith('/api/image/gallery/detail?') && unavailable) {
      await pending;
      throw new Error('offline');
    }
    return read(url);
  });
  await click(host.querySelector<HTMLButtonElement>('.gallery-open')!);
  const reason = t('gallery.reason.face');
  expect(noteInput().disabled).toBe(true);
  expect(noteButton(reason)!.disabled).toBe(true);
  await act(async () => release());
  await pause();
  expect(host.textContent).toContain(t('gallery.note_load_failed'));
  expect(noteButton(reason)!.disabled).toBe(true);
  expect(post).not.toHaveBeenCalled();
  notes[items[0].path] = 'latest note';
  unavailable = false;
  await click(noteButton(t('common.retry'))!);
  expect(noteInput().value).toBe('latest note');
  await click(noteButton(reason)!);
  expect(notes[items[0].path]).toBe('latest note, ' + reason);
  await click(noteButton(t('gallery.reason.hands'))!);
  expect(notes[items[0].path]).toBe('latest note, ' + reason + ', ' + t('gallery.reason.hands'));
});

it('navigates both ways across 60/61 boundaries and keeps the current image after filtering it out', async () => {
  await renderOldestUnreviewed();
  expect(host.querySelectorAll('.gallery-open')).toHaveLength(60);
  await click(host.querySelectorAll<HTMLButtonElement>('.gallery-open')[59]);
  expect(currentPath()).toBe(items[59].path);
  await click(nav('next'));
  expect(currentPath()).toBe(items[60].path);
  expect(host.textContent).toContain(t('gallery.position', { current: 61, total: 61 }));
  await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })));
  await pause();
  expect(currentPath()).toBe(items[59].path);
  const note = host.querySelector<HTMLTextAreaElement>('.gallery-detail textarea')!;
  await act(async () => note.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })));
  expect(currentPath()).toBe(items[59].path);

  const pass = [...host.querySelectorAll<HTMLButtonElement>('.gallery-detail button')]
    .find(button => button.textContent?.trim().startsWith(t('gallery.human.pass')))!;
  await click(pass);
  expect(currentPath()).toBe(items[59].path);
  expect(host.textContent).toContain(t('gallery.outside_filter'));
  expect(host.querySelector<HTMLTextAreaElement>('.gallery-detail textarea')?.value).toBe('note 59');
  expect(host.querySelector('.gallery-detail .prompt-box')?.textContent).toBe(`prompt ${items[59].path}`);
  await click(nav('next'));
  expect(currentPath()).toBe(items[60].path);
  await click(nav('prev'));
  expect(currentPath()).toBe(items[58].path);
  await click(host.querySelector<HTMLButtonElement>('.gallery-detail .ghost')!);
  expect(host.querySelector('.gallery-detail')).toBeNull();
  expect(host.querySelectorAll('.gallery-open')).toHaveLength(60);
});

it('ignores rapid navigation while loading, preserves selection on failure, and ignores a stale response after close', async () => {
  await renderOldestUnreviewed();
  await click(host.querySelectorAll<HTMLButtonElement>('.gallery-open')[59]);
  let release!: () => void;
  delayNext = () => new Promise<void>(resolve => { release = resolve; });
  await act(async () => nav('next').click());
  expect(nav('next').disabled).toBe(true);
  await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })));
  expect(vi.mocked(get).mock.calls.filter(([url]) => url.includes('direction=next'))).toHaveLength(1);
  await act(async () => release()); await pause();
  expect(currentPath()).toBe(items[60].path);

  failNext = true;
  await click(nav('prev'));
  expect(currentPath()).toBe(items[60].path);
  await click(nav('prev'));
  expect(currentPath()).toBe(items[59].path);

  await act(async () => nav('next').click());
  await click(host.querySelector<HTMLButtonElement>('.gallery-detail .ghost')!);
  await act(async () => release()); await pause();
  expect(host.querySelector('.gallery-detail')).toBeNull();
});

it('keeps the last-page image open when its verdict removes the last page, then closes on page one', async () => {
  await renderOldestUnreviewed();
  const nextPage = [...host.querySelectorAll<HTMLButtonElement>('.gallery-scroll button')]
    .find(button => button.textContent?.trim() === '›')!;
  await click(nextPage);
  expect(host.querySelectorAll('.gallery-open')).toHaveLength(1);
  await click(host.querySelector<HTMLButtonElement>('.gallery-open')!);
  expect(currentPath()).toBe(items[60].path);
  await click(nav('prev'));
  expect(currentPath()).toBe(items[59].path);
  await click(nav('next'));
  expect(currentPath()).toBe(items[60].path);
  const pass = [...host.querySelectorAll<HTMLButtonElement>('.gallery-detail button')]
    .find(button => button.textContent?.trim().startsWith(t('gallery.human.pass')))!;
  await click(pass);
  expect(currentPath()).toBe(items[60].path);
  expect(host.textContent).toContain(t('gallery.outside_filter'));
  expect(nav('next')).toBeNull();
  await click(host.querySelector<HTMLButtonElement>('.gallery-detail .ghost')!);
  expect(host.querySelectorAll('.gallery-open')).toHaveLength(60);
});

it('keeps the reviewed path when an earlier navigation response arrives afterward', async () => {
  await renderOldestUnreviewed();
  await click(host.querySelectorAll<HTMLButtonElement>('.gallery-open')[59]);
  let release!: () => void;
  delayNext = () => new Promise<void>(resolve => { release = resolve; });
  await act(async () => nav('next').click());
  const pass = [...host.querySelectorAll<HTMLButtonElement>('.gallery-detail button')]
    .find(button => button.textContent?.trim().startsWith(t('gallery.human.pass')))!;
  await click(pass);
  expect(currentPath()).toBe(items[59].path);
  expect(host.textContent).toContain(t('gallery.outside_filter'));
  delayNext = null;
  await act(async () => release()); await pause();
  expect(currentPath()).toBe(items[59].path);
  await click(nav('next'));
  expect(currentPath()).toBe(items[60].path);
});
