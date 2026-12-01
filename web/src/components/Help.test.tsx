// @vitest-environment happy-dom
import { UnsavedRegistry } from '../lib/unsaved';
import { TabScope, UpdateDraftProvider } from './Unsaved';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, createElement, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../api';
import { t } from '../i18n';
import { useHelp, useStartupUpdateCheck } from './Help';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { get, post, toast } = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), toast: vi.fn() }));
let pendingNotice: { current: string; latest: string; newer: boolean } | null = null;
let serverChecked = false;
let serverAvailable: string | null = null;
let serverNotified: string | null = null;
const openUpdate = () => {};
const localStorageDescriptor = Object.getOwnPropertyDescriptor(window, 'localStorage') ?? {
  configurable: true, enumerable: true, writable: true, value: window.localStorage,
};
vi.mock('../api', async (original) => ({ ...await original<typeof import('../api')>(), get, post }));
vi.mock('./Toasts', () => ({ useToast: () => toast }));

function Harness({ enabled = true }: { enabled?: boolean }) {
  const [available, setAvailable] = useState(false);
  useStartupUpdateCheck(enabled, setAvailable, openUpdate);
  return createElement('main', null, 'work screen', available ? createElement('button', { className: 'update' }, 'Update') : null);
}

describe('startup update notice', () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    get.mockReset();
    post.mockReset();
    pendingNotice = null;
    serverChecked = false;
    serverAvailable = null;
    serverNotified = null;
    post.mockImplementation(async (url: string, body?: { latest?: string; current?: string; newer?: boolean }) => {
      if (url.endsWith('/begin')) {
        const should_check = !serverChecked;
        serverChecked = true;
        return { should_check, available_version: serverAvailable, current_version: '8.8.1' };
      }
      if (url.endsWith('/result')) {
        serverAvailable = body?.newer ? body.latest ?? null : null;
        pendingNotice = body?.newer && body.current && body.latest && body.latest !== serverNotified
          ? { current: body.current, latest: body.latest, newer: true }
          : null;
        return { available_version: body?.newer ? body.latest : null };
      }
      if (url.endsWith('/consume')) {
        const notice = pendingNotice;
        pendingNotice = null;
        if (notice) serverNotified = notice.latest;
        return { notice };
      }
      return { claimed: true };
    });
    get.mockImplementation(async () => ({ available_version: serverAvailable, notice_pending: !!pendingNotice }));
    toast.mockReset();
  });

  afterEach(async () => {
    if (root) await act(async () => root.unmount());
    host?.remove();
    if (localStorageDescriptor) Object.defineProperty(window, 'localStorage', localStorageDescriptor);
    window.localStorage.clear();
    vi.restoreAllMocks();
  });

  async function mount(enabled = true) {
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    await act(async () => root.render(createElement(Harness, { enabled })));
  }

  it('renders immediately while the release request is pending, then shows one badge and notice for a version', async () => {
    let resolve!: (result: unknown) => void;
    get.mockReturnValue(new Promise((done) => { resolve = done; }));
    await mount();
    await act(async () => Promise.resolve());
    expect(host.textContent).toContain('work screen');
    expect(host.querySelector('.update')).toBeNull();

    await act(async () => { pendingNotice = { current: '8.8.0', latest: '8.8.1', newer: true }; serverAvailable = '8.8.1'; resolve({ available_version: '8.8.1', notice_pending: true }); await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });
    expect(host.querySelector('.update')).not.toBeNull();
    expect(toast).toHaveBeenCalledTimes(1);

    await act(async () => root.unmount());
    root = createRoot(host);
    get.mockClear();
    await act(async () => root.render(createElement(Harness)));
    expect(host.querySelector('.update')).not.toBeNull();
    expect(get.mock.calls.every(([url]) => url === '/api/update/check-status')).toBe(true);
    expect(toast).toHaveBeenCalledTimes(1);
  });

  it('restores the badge from app-root state without another release request', async () => {
    serverAvailable = '8.8.1';
    post.mockImplementation(async (url: string) => url.endsWith('/begin')
      ? { should_check: false, available_version: '8.8.1', current_version: '8.8.1' }
      : { notice: null });
    await mount();
    expect(host.querySelector('.update')).not.toBeNull();
    expect(get.mock.calls.every(([url]) => url === '/api/update/check-status')).toBe(true);
    expect(toast).not.toHaveBeenCalled();
  });

  it('keeps the screen usable and silent when the release service is offline', async () => {
    get.mockRejectedValue(new Error('offline'));
    await mount();
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(host.textContent).toContain('work screen');
    expect(toast).not.toHaveBeenCalled();
  });

  it('does not request releases when startup checking is disabled', async () => {
    await mount(false);
    expect(host.textContent).toContain('work screen');
    expect(get.mock.calls.every(([url]) => url === '/api/update/check-status')).toBe(true);
  });

  it('delivers a pending result to the next screen after the first screen unmounts', async () => {
    let resolve!: (result: unknown) => void;
    get.mockReturnValue(new Promise((done) => { resolve = done; }));
    await mount();
    await act(async () => Promise.resolve());
    expect(get).toHaveBeenCalledTimes(1);

    await act(async () => root.unmount());
    root = createRoot(host);
    await act(async () => root.render(createElement(Harness)));
    await act(async () => { pendingNotice = { current: '8.8.0', latest: '8.8.1', newer: true }; serverAvailable = '8.8.1'; resolve({ available_version: '8.8.1', notice_pending: true }); await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });

    expect(host.querySelector('.update')).not.toBeNull();
    expect(get).toHaveBeenCalledTimes(2);
    expect(toast).toHaveBeenCalledTimes(1);
  });

  it('does not depend on browser storage to persist notice state', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(2_000_000_000_000);
    Object.defineProperty(window, 'localStorage', { configurable: true, get: () => { throw new Error('blocked'); } });
    pendingNotice = { current: '8.8.1', latest: '8.8.2', newer: true };
    get.mockResolvedValue({ available_version: '8.8.2', notice_pending: true });
    await mount();
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(host.querySelector('.update')).not.toBeNull();
    expect(toast).toHaveBeenCalledTimes(1);

    await act(async () => root.unmount());
    root = createRoot(host);
    get.mockClear();
    await act(async () => root.render(createElement(Harness)));
    expect(host.querySelector('.update')).not.toBeNull();
    expect(post).toHaveBeenCalledWith('/api/update/notice/consume');
    expect(toast).toHaveBeenCalledTimes(1);
  });
});

function UpdateDialogHarness() {
  const help = useHelp();
  return <main>
    <button type="button" onClick={help.openUpdate}>{t('help.check_update')}</button>
    {help.element}
  </main>;
}

describe('update dialog', () => {
  const current = '8.8.0';
  const latest = '8.8.1';
  const backupName = 'backup-example.zip';
  const desktopToken = { desktop_token: 'test-only-desktop-token' };
  let host: HTMLDivElement;
  let root: Root;
  let client: QueryClient;
  let registry: UnsavedRegistry;
  let toolsRegistry: UnsavedRegistry;
  let packaged: boolean;
  let state: 'idle' | 'ready' | 'downloading';
  let progress: { received?: number; total?: number };
  let backup: string | undefined;

  const checkbox = () => host.querySelector<HTMLInputElement>('.dialog input[type="checkbox"]');
  const action = (key: string) => Array.from(host.querySelectorAll<HTMLButtonElement>('.dialog button'))
    .find(button => button.textContent === t(key));
  const click = async (element: HTMLElement) => act(async () => {
    element.click();
    await new Promise(resolve => setTimeout(resolve, 0));
  });
  const open = async () => {
    await click(host.querySelector('main > button')!);
    await vi.waitFor(() => expect(action(packaged ? 'update.start' : 'help.open_release')).toBeDefined());
  };

  beforeEach(async () => {
    vi.stubGlobal('pywebview', { api: { update_restart_token: async () => desktopToken.desktop_token } });
    packaged = true;
    state = 'idle';
    progress = {};
    backup = undefined;
    get.mockReset();
    post.mockReset();
    toast.mockReset();
    get.mockImplementation(async (url: string) => {
      if (url === '/api/about') return null;
      if (url === '/api/update-check') return { current, latest, newer: true, notes: '', url: '/release' };
      if (url === '/api/update/status') return { state, packaged, current, version: latest, ...progress, ...(backup ? { backup } : {}) };
      throw new Error('Unexpected update query ' + url);
    });
    post.mockImplementation(async (url: string, body?: { backup: boolean }) => {
      if (url === '/api/update/start') {
        state = 'ready';
        backup = body?.backup ? backupName : undefined;
      }
      return { ok: true };
    });
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    registry = new UnsavedRegistry();
    toolsRegistry = new UnsavedRegistry();
    await act(async () => root.render(<QueryClientProvider client={client}>
      <UpdateDraftProvider>
        <TabScope registry={registry} tab="draft" label="Draft.md">{null}</TabScope>
        <TabScope registry={toolsRegistry} tab="tools" label="Tool draft">{null}</TabScope>
        <UpdateDialogHarness />
      </UpdateDraftProvider>
    </QueryClientProvider>));
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    client.clear();
    host.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it.each([false, true])('sends the explicit backup choice %s and displays the matching ready message', async backupSelected => {
    await open();
    expect(checkbox()?.checked).toBe(false);
    expect(host.textContent).toContain(t('update.backup_note'));
    if (backupSelected) await click(checkbox()!);
    await click(action('update.start')!);

    await vi.waitFor(() => expect(action('update.restart')).toBeDefined());
    expect(post).toHaveBeenCalledWith('/api/update/start', { backup: backupSelected });
    expect(checkbox()).toBeNull();

    const ready = backupSelected
      ? t('update.ready', { version: latest, backup: backupName })
      : t('update.ready_without_backup', { version: latest });
    expect(host.textContent).toContain(ready);
    if (!backupSelected) expect(host.textContent).not.toContain('state/update/');

    vi.stubGlobal('confirm', vi.fn(() => true));
    await click(action('update.restart')!);
    expect(post).toHaveBeenCalledWith('/api/update/apply', desktopToken);
  });

  it('lets the system browser prepare but not restart the desktop app', async () => {
    vi.stubGlobal('pywebview', undefined);
    await open();
    await click(action('update.start')!);
    await vi.waitFor(() => expect(host.textContent).toContain(t('server.update.desktop_required')));
    expect(action('update.restart')).toBeUndefined();
    expect(post.mock.calls.some(([url]) => url === '/api/update/apply')).toBe(false);
  });

  it('lists drafts and waits for all saves before it restarts', async () => {
    let finishSave!: (value: boolean) => void;
    const save = vi.fn(() => new Promise<boolean>((resolve) => { finishSave = resolve; }));
    const saveTool = vi.fn(async () => true);
    registry.set('draft', 'body', { dirty: true, save });
    toolsRegistry.set('tools', 'prompt', { dirty: true, save: saveTool });
    await open();
    await click(action('update.start')!);
    await vi.waitFor(() => expect(action('update.restart')).toBeDefined());
    await click(action('update.restart')!);
    expect(host.textContent).toContain('Draft.md');
    expect(host.textContent).toContain('Tool draft');
    await click(action('update.save_and_restart')!);
    expect(post).not.toHaveBeenCalledWith('/api/update/apply', desktopToken);
    await act(async () => finishSave(true));
    expect(saveTool).toHaveBeenCalledOnce();
    expect(post).toHaveBeenCalledWith('/api/update/apply', desktopToken);
  });

  it('retries a transient active request after saving a draft', async () => {
    const save = vi.fn(async () => true);
    registry.set('draft', 'body', { dirty: true, save });
    await open();
    await click(action('update.start')!);
    await vi.waitFor(() => expect(action('update.restart')).toBeDefined());
    post.mockRejectedValueOnce(new ApiError(409, { key: 'server.update.active_requests', text: 'Active requests' }));
    await click(action('update.restart')!);
    await click(action('update.save_and_restart')!);
    await vi.waitFor(() => expect(post.mock.calls.filter(([url]) => url === '/api/update/apply')).toHaveLength(2));
    expect(save).toHaveBeenCalledOnce();
  });

  it('blocks on a manual draft or a failed save and lets the user cancel', async () => {
    const save = vi.fn(async () => false);
    registry.set('draft', 'body', { dirty: true, save });
    toolsRegistry.set('tools', 'prompt', { dirty: true });
    await open();
    await click(action('update.start')!);
    await vi.waitFor(() => expect(action('update.restart')).toBeDefined());
    await click(action('update.restart')!);
    expect(action('update.save_and_restart')?.disabled).toBe(true);
    await click(action('common.cancel')!);
    expect(action('update.restart')).toBeDefined();
    toolsRegistry.set('tools', 'prompt', null);
    await click(action('update.restart')!);
    await click(action('update.save_and_restart')!);
    expect(save).toHaveBeenCalledOnce();
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({
      text: t('leave.save_failed', { name: 'Draft.md' }),
    }));
    expect(post).not.toHaveBeenCalledWith('/api/update/apply', desktopToken);
  });

  it('shows the current failure and labels a previous latest result with its successful check time', async () => {
    const usual = get.getMockImplementation()!;
    const result = { current, latest: current, newer: false, notes: '', url: '/release' };
    const lastSuccess = Date.now() - 5000;
    let requests = 0;
    get.mockImplementation(async (url: string) => {
      if (url === '/api/update/check-status') return {
        status: requests > 1 ? 'failed' : 'latest', last_success: lastSuccess, result,
      };
      if (url !== '/api/update-check') return usual(url);
      if (requests++) throw new ApiError(502, { key: 'test.offline', text: 'Connection failed' });
      return result;
    });
    await click(host.querySelector('main > button')!);
    await vi.waitFor(() => expect(host.textContent).toContain(t('help.up_to_date', { current })));
    await click(action('help.check_again')!);
    await vi.waitFor(() => expect(host.textContent).toContain('Connection failed'));
    expect(host.textContent).toContain(t('help.check_status.failed'));
    expect(host.textContent).toContain(new Date(lastSuccess).toLocaleString());
    expect(host.textContent).toContain(t('help.last_known_latest', { version: current }));
    expect(host.textContent).not.toContain(t('help.up_to_date', { current }));
  });

  it('preserves a prepared update after the release check fails', async () => {
    state = 'ready';
    const usual = get.getMockImplementation()!;
    get.mockImplementation(async (url: string) => {
      if (url !== '/api/update-check') return usual(url);
      throw new ApiError(502, { key: 'test.offline', text: 'Connection failed' });
    });
    await click(host.querySelector('main > button')!);
    await vi.waitFor(() => expect(action('update.restart')).toBeDefined());
    expect(host.textContent).toContain(t('update.ready_without_backup', { version: latest }));
    vi.stubGlobal('confirm', vi.fn(() => true));
    await click(action('update.restart')!);
    expect(post).toHaveBeenCalledWith('/api/update/apply', desktopToken);
  });

  it('can check again in the same dialog after a failure', async () => {
    let checks = 0;
    const regular = get.getMockImplementation()!;
    get.mockImplementation(async (url: string) => {
      if (url !== '/api/update-check') return regular(url);
      if (++checks === 1) throw new ApiError(502, { key: 'test.offline', text: 'Connection failed' });
      return { current, latest, newer: true, notes: '', url: '/release' };
    });
    await click(host.querySelector('main > button')!);
    await vi.waitFor(() => expect(host.textContent).toContain('Connection failed'));
    await click(action('help.check_again')!);
    await vi.waitFor(() => expect(action('update.start')).toBeDefined());
    expect(checks).toBe(2);
  });

  it('defaults to unchecked each time the update dialog opens', async () => {
    await open();
    await click(checkbox()!);
    expect(checkbox()?.checked).toBe(true);
    await click(action('common.close')!);
    await open();
    expect(checkbox()?.checked).toBe(false);
  });

  it('leaves the release link in unpackaged builds without a backup choice', async () => {
    packaged = false;
    await open();
    expect(checkbox()).toBeNull();
    expect(action('update.start')).toBeUndefined();
    expect(post).not.toHaveBeenCalled();
  });

  it.each([
    [77_000_000, '62% · 48 / 77 MB'],
    [0, '48 MB'],
  ])('shows download progress when the total is %s bytes', async (total, size) => {
    state = 'downloading';
    progress = { received: 48_000_000, total };
    await open();
    expect(host.textContent).toContain(`${t('update.state.downloading')} ${size}`);
  });
});
