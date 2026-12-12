// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { get, put } from '../api';
import { t } from '../i18n';
import WorkWindow from './WorkWindow';

vi.mock('../events', () => ({ useServerEvents: vi.fn() }));
vi.mock('./TestScreen', () => ({ default: () => null }));
vi.mock('../api', async (original) => ({ ...await original<typeof import('../api')>(), get: vi.fn(), put: vi.fn(), patch: vi.fn() }));
vi.mock('../components/LazyCodeEditor', () => ({
  default: ({ value, onChange, onSave }: { value: string; onChange: (value: string) => void; onSave: () => void }) =>
    <><textarea aria-label="manuscript" value={value} onChange={(e) => onChange(e.target.value)} />
      <button className="manual-save" onClick={() => onSave()}>Save</button></>,
}));

let root: Root;
let host: HTMLDivElement;
let client: QueryClient;
const confirm = vi.fn();
const paths = ['main.md', 'other.md'];
const input = () => host.querySelector<HTMLTextAreaElement>('[role="tabpanel"]:not([hidden]) textarea[aria-label="manuscript"]')!;
const leavePage = () => {
  const event = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
};
const click = (selector: string) => act(async () => host.querySelector<HTMLElement>(selector)!.click());
const edit = (text: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(input(), text);
  input().dispatchEvent(new Event('input', { bubbles: true }));
});
const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const item = (path: string, body: string) => ({ path, name: path, meta: { kind: 'main' }, kind: 'main', body, hash: body });
async function openWork(autosave = false) {
  client.setQueryData(['settings'], { autosave: { enabled: autosave, delay_ms: 1000 } });
  client.setQueryData(['work', 'demo'], { name: 'Demo', doc: {}, effective: { linked: [], values: {} }, presets: [] });
  for (const path of paths) client.setQueryData(['item', 'demo', path], item(path, 'original'));
  vi.mocked(get).mockImplementation(async (url) => url === '/api/ui-state' ?
    { works: { demo: { tabs: paths.map((path) => ({ type: 'item', path })), active: 'item:main.md' } } } : []);
  vi.mocked(put).mockImplementation(async (url, data) => item(url.split('path=')[1], (data as { body: string }).body));
  const help = { entries: [], openUpdate: vi.fn(), updateAvailable: false };
  await act(async () => root.render(<QueryClientProvider client={client}>
    <WorkWindow workId="demo" help={help} onLeave={vi.fn()} onLock={vi.fn()} />
  </QueryClientProvider>));
  await advance(10);
  expect(input().value).toBe('original');
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('confirm', confirm.mockReturnValue(true));
  client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  client.clear();
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('protects hidden drafts until the last one is saved or explicitly discarded', async () => {
  await openWork();
  expect(leavePage()).toBe(false);
  await edit('first draft');
  expect(leavePage()).toBe(true);
  expect(input().value).toBe('first draft');
  await click('[role="tab"][aria-selected="false"]');
  expect(leavePage()).toBe(true);
  await edit('second draft');
  await click('[role="tabpanel"]:not([hidden]) .manual-save');
  expect(leavePage()).toBe(true);
  await click('[role="tab"][aria-selected="false"]');
  expect(input().value).toBe('first draft');
  confirm.mockReturnValueOnce(false);
  await click('.tab.on .x');
  expect(leavePage()).toBe(true);
  await click('.tab.on .x');
  expect(confirm).toHaveBeenCalledTimes(2);
  expect(leavePage()).toBe(false);
});

it('guards pending and failed autosaves and releases the guard after a successful retry', async () => {
  await openWork(true);
  vi.mocked(put).mockRejectedValueOnce(new Error('failed'));
  await edit('keep this');
  await advance(999);
  expect(put).not.toHaveBeenCalled();
  expect(leavePage()).toBe(true);
  await advance(1);
  expect(put).toHaveBeenCalledTimes(1);
  expect(input().value).toBe('keep this');
  expect(leavePage()).toBe(true);
  await click('.manual-save');
  expect(leavePage()).toBe(false);
  await edit('autosave this');
  expect(leavePage()).toBe(true);
  await advance(1000);
  expect(leavePage()).toBe(false);
});

it('keeps F5 and the work exit dialog independent, and leaves desktop prompts to the host', async () => {
  await openWork();
  await edit('pending');
  const f5 = new KeyboardEvent('keydown', { key: 'F5', bubbles: true, cancelable: true });
  await act(async () => { window.dispatchEvent(f5); });
  expect(f5.defaultPrevented).toBe(true);
  expect(host.querySelector('.test-button')?.textContent).toContain(t('test.back'));
  expect(leavePage()).toBe(true);
  await click('.test-button');
  await click('.topbar .title');
  expect(host.querySelector('.dialog')?.textContent).toContain(t('leave.title'));
  for (const key of ['F5', 'p', 'w', 'f']) {
    const event = new KeyboardEvent('keydown', { key, ctrlKey: key !== 'F5', shiftKey: key === 'f', bubbles: true, cancelable: true });
    await act(async () => { document.activeElement!.dispatchEvent(event); });
    expect(event.defaultPrevented).toBe(true);
    expect(host.querySelector('.test-button')?.textContent).not.toContain(t('test.back'));
    expect(host.querySelectorAll('.overlay')).toHaveLength(1);
    expect(host.querySelectorAll('[role="tab"]')).toHaveLength(2);
  }
  expect(confirm).not.toHaveBeenCalled();
  // The native bridge can arrive after the page and the first edit.
  vi.stubGlobal('pywebview', { api: { update_restart_token: vi.fn() } });
  expect(leavePage()).toBe(false);
  expect(input().value).toBe('pending');
});

it('removes the guard when the work closes', async () => {
  await openWork();
  await edit('pending');
  expect(leavePage()).toBe(true);
  await act(async () => root.render(null));
  expect(leavePage()).toBe(false);
});
