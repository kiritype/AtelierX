// @vitest-environment happy-dom
import { redo, redoDepth, undo, undoDepth } from '@codemirror/commands';
import { EditorView } from '@codemirror/view';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { get, put } from '../api';
import { t } from '../i18n';
import { UnsavedRegistry } from '../lib/unsaved';
import type { Item, WorkInfo } from '../types';
import ItemEditor from './ItemEditor';
import { TabScope } from './Unsaved';

vi.mock('../api', async (original) => ({ ...await original<typeof import('../api')>(), get: vi.fn(), put: vi.fn() }));
vi.mock('./LazyCodeEditor', () => import('./CodeEditor'));

const main: Item = { path: 'main.md', name: 'main', meta: { kind: 'main', id: 'M001' }, kind: 'main',
  body: '원고 본문\n'.repeat(250), hash: 'original', meta_error: null, size: 0 };
const other = { ...main, path: 'other.md', body: '다른 원고' };
const info: WorkInfo = { name: 'Test', doc: { id: 'W001' }, presets: [], effective: { linked: [], sources: {}, values: { count: 'chars' } } };
let root: Root;
let host: HTMLDivElement;
let client: QueryClient;
let registry: UnsavedRegistry;
const current = () => EditorView.findFromDOM(host.querySelector('section:not([hidden]) .cm-content')!)!;
const render = (active: Item) => act(async () => {
  root.render(<QueryClientProvider client={client}>
    {[main, other].map(({ path }) => <section key={path} hidden={active.path !== path}>
      <TabScope registry={registry} tab={path}>
        <ItemEditor workId="work" path={path} info={info} onStatus={() => {}} onReview={() => {}} />
      </TabScope>
    </section>)}
  </QueryClientProvider>);
});
const switchTo = async (key: string) => {
  const button = [...host.querySelectorAll<HTMLButtonElement>('section:not([hidden]) .inner-tabs button')]
    .find((button) => button.textContent === t('inner.' + key))!;
  await act(async () => button.click());
};
const edit = () => act(async () => current().dispatch({ changes: { from: 0, insert: '수정 ' } }));
// happy-dom delivers selectionchange synchronously inside CodeMirror updates.
const ignoreSyncSelection = (event: Event) => event.stopImmediatePropagation();
beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  document.addEventListener('selectionchange', ignoreSyncSelection, true);
  vi.clearAllMocks();
  registry = new UnsavedRegistry();
  client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  for (const item of [main, other]) client.setQueryData(['item', 'work', item.path], item);
  client.setQueryData(['settings'], { autosave: { enabled: false } });
  vi.mocked(get).mockImplementation(async (url) => url.includes('/file?') ? main : {});
  vi.mocked(put).mockResolvedValue({ ...main, body: '수정 ' + main.body, hash: 'saved' });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await render(main);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  client.clear();
  document.removeEventListener('selectionchange', ignoreSyncSelection, true);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('preserves selection, scroll, undo and redo on repeated preview and outer tab changes', async () => {
  await switchTo('preview');
  await switchTo('body');
  expect(registry.dirty(main.path)).toBe(false);
  await edit();
  const editor = current();
  editor.dispatch({ selection: { anchor: 507, head: 502 } });
  editor.scrollDOM.scrollTop = 740;
  for (let i = 0; i < 2; i++) {
    await switchTo('preview');
    expect(host.querySelector('.preview')?.textContent).toContain('수정');
    await render(other);
    expect(current().state.doc.toString()).toBe(other.body);
    expect(undoDepth(current().state)).toBe(0);
    await render(main);
    await switchTo('body');
    expect(current().state.selection.main).toMatchObject({ anchor: 507, head: 502 });
    expect(current().scrollDOM.scrollTop).toBe(740);
  }
  await act(async () => { expect(undo(current())).toBe(true); });
  expect(current().state.doc.toString()).toBe(main.body);
  await switchTo('preview');
  await switchTo('body');
  expect(redoDepth(current().state)).toBe(1);
  await act(async () => { expect(redo(current())).toBe(true); });
  expect(current().state.doc.toString()).toBe('수정 ' + main.body);
  expect(put).not.toHaveBeenCalled();
});

it('continues autosave in preview and starts fresh history for a new disk version only', async () => {
  await act(async () => {
    client.setQueryData(['settings'], { autosave: { enabled: true, delay_ms: 30 } });
    await new Promise((resolve) => setTimeout(resolve, 10));
  });
  await edit();
  await switchTo('preview');
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 80)); });
  expect(put).toHaveBeenCalledTimes(1);
  expect(registry.dirty(main.path)).toBe(false);
  await switchTo('body');
  expect(undoDepth(current().state)).toBe(1);
  await switchTo('preview');
  await act(async () => {
    client.setQueryData(['item', 'work', main.path], { ...main, hash: 'new', body: '새로 읽은 원고' });
    await new Promise((resolve) => setTimeout(resolve, 10));
  });
  await switchTo('body');
  expect(current().state.doc.toString()).toBe('새로 읽은 원고');
  expect(undoDepth(current().state)).toBe(0);
  expect(registry.dirty(main.path)).toBe(false);
});

it.each(['body', 'metadata', 'edit and undo'])('protects the draft and history across a delayed reload (%s)', async (change) => {
  vi.mocked(put).mockRejectedValueOnce(new Error('failed'));
  vi.stubGlobal('confirm', () => true);
  await edit();
  await act(async () => { expect(await registry.save(main.path)).toBe(false); });
  let finishRead!: (item: Item) => void;
  vi.mocked(get).mockImplementationOnce(() => new Promise<Item>((resolve) => { finishRead = resolve; }));
  const reload = [...host.querySelectorAll<HTMLButtonElement>('.banner button')].find((b) => b.textContent === t('editor.reload'))!;
  await act(async () => reload.click());
  const editor = current();
  const id = () => host.querySelector<HTMLInputElement>('section:not([hidden]) .meta-bar input')!;
  await act(async () => {
    if (change === 'metadata') {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(id(), 'M002');
      id().dispatchEvent(new Event('input', { bubbles: true }));
    } else {
      editor.dispatch({ changes: { from: editor.state.doc.length, insert: '추가 편집' } });
      if (change === 'edit and undo') expect(undo(editor)).toBe(true);
    }
  });
  const before = editor.state;
  await act(async () => {
    finishRead({ ...main, hash: 'different', body: '바뀐 디스크 원고' });
    await new Promise((resolve) => setTimeout(resolve, 10));
  });
  expect(current() === editor).toBe(true);
  expect(current().state.doc.toString()).toBe('수정 ' + main.body + (change === 'body' ? '추가 편집' : ''));
  expect(id().value).toBe(change === 'metadata' ? 'M002' : 'M001');
  expect(undoDepth(current().state)).toBe(undoDepth(before));
  expect(redoDepth(current().state)).toBe(redoDepth(before));
  expect(registry.dirty(main.path)).toBe(true);
  await act(async () => { await registry.save(main.path); });
  expect(put).toHaveBeenLastCalledWith(expect.any(String), expect.objectContaining({ base_hash: main.hash }));
});

it('clears undo and redo when the user reloads the original disk version after a failed save', async () => {
  vi.mocked(put).mockRejectedValueOnce(new Error('failed'));
  vi.stubGlobal('confirm', () => true);
  await edit();
  await act(async () => { expect(await registry.save(main.path)).toBe(false); });
  const reload = [...host.querySelectorAll<HTMLButtonElement>('.banner button')].find((b) => b.textContent === t('editor.reload'))!;
  await act(async () => reload.click());
  expect(current().state.doc.toString()).toBe(main.body);
  expect(undoDepth(current().state)).toBe(0);
  expect(redoDepth(current().state)).toBe(0);
  expect(registry.dirty(main.path)).toBe(false);
});
