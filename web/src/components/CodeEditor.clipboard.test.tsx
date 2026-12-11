// @vitest-environment happy-dom
import { undo, undoDepth } from '@codemirror/commands';
import { EditorView } from '@codemirror/view';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { t } from '../i18n';
import CodeEditor from './CodeEditor';
import { ToastProvider, Toasts } from './Toasts';

let host: HTMLDivElement;
let root: Root;
let view: EditorView;
const changed = vi.fn();
const source = '앞 선택 뒤';
const render = (id: string) => act(async () => {
  root.render(<ToastProvider>
    <CodeEditor key={id} language="markdown" value={source} onChange={changed} onAttach={() => {}} />
    <Toasts />
  </ToastProvider>);
});

async function menu(action: 'cut' | 'copy' = 'cut') {
  await act(async () => { view.dom.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })); });
  const button = [...host.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')]
    .find((item) => item.firstElementChild?.textContent === t('editor.menu.' + action));
  expect(button?.disabled).toBe(false);
  await act(async () => button!.click());
}

// happy-dom fires selectionchange synchronously during CodeMirror's own DOM update.
const ignoreSyncSelection = (event: Event) => event.stopImmediatePropagation();
beforeEach(async () => {
  document.addEventListener('selectionchange', ignoreSyncSelection, true);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  changed.mockClear();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await render('first');
  view = EditorView.findFromDOM(host.querySelector('.cm-content')!)!;
  view.focus();
  view.dispatch({ selection: { anchor: 2, head: 4 } });
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.removeEventListener('selectionchange', ignoreSyncSelection, true);
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('only cuts after writing the selection and restores it in one undo', async () => {
  let finish!: () => void;
  const write = vi.spyOn(navigator.clipboard, 'writeText').mockReturnValue(new Promise<void>((resolve) => { finish = resolve; }));
  await menu();
  expect(write).toHaveBeenCalledExactlyOnceWith('선택');
  expect(changed).not.toHaveBeenCalled();
  await act(async () => finish());
  expect(changed).toHaveBeenCalledExactlyOnceWith('앞  뒤');
  expect(undoDepth(view.state)).toBe(1);
  expect(undo(view)).toBe(true);
  expect(view.state.doc.toString()).toBe(source);
});

it.each(['cut', 'copy'] as const)('keeps the text and reports rejected clipboard access on %s', async (action) => {
  vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('denied'));
  await menu(action);
  expect(host.querySelector('.toast')?.textContent).toContain(t('editor.menu.clipboard_failed'));
  expect(changed).not.toHaveBeenCalled();
  expect(undoDepth(view.state)).toBe(0);
});

it('keeps the original text if clipboard access is unavailable', async () => {
  vi.spyOn(navigator, 'clipboard', 'get').mockReturnValue(undefined as unknown as Clipboard);
  await menu();
  expect(host.querySelector('.toast')?.textContent).toContain(t('editor.menu.clipboard_failed'));
  expect(changed).not.toHaveBeenCalled();
});

it.each(['selection', 'edit', 'tab', 'replacement'])('does not delete after a delayed write and a change of %s', async (change) => {
  let finish!: () => void;
  vi.spyOn(navigator.clipboard, 'writeText').mockReturnValue(new Promise<void>((resolve) => { finish = resolve; }));
  await menu();
  if (change === 'selection') view.dispatch({ selection: { anchor: 0, head: 1 } });
  if (change === 'edit') view.dispatch({ changes: { from: 2, to: 4, insert: '수정' } });
  if (change === 'tab') host.hidden = true;
  if (change === 'replacement') await render('second');
  changed.mockClear();
  await act(async () => finish());
  expect(changed).not.toHaveBeenCalled();
  expect(host.querySelector('.cm-content')?.textContent).toBe(change === 'edit' ? '앞 수정 뒤' : source);
});

it('keeps native keyboard cut on CodeMirror’s clipboard event path', () => {
  const write = vi.spyOn(navigator.clipboard, 'writeText');
  const data = new DataTransfer();
  const event = new ClipboardEvent('cut', { bubbles: true, cancelable: true, clipboardData: data });
  view.contentDOM.dispatchEvent(event);
  expect(data.getData('text/plain')).toBe('선택');
  expect(changed).toHaveBeenCalledExactlyOnceWith('앞  뒤');
  expect(write).not.toHaveBeenCalled();
});
