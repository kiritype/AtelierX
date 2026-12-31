// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import App from './App';
import { AppThemeProvider } from './AppTheme';
import { get, patch } from './api';
import AppSettings from './components/AppSettings';
import { useHelp } from './components/Help';
import { ToastProvider, Toasts } from './components/Toasts';
import JsxWorkbench from './components/JsxWorkbench';
import { t } from './i18n';
import type { WorkInfo } from './types';
import { createSaver } from './lib/exampleSaver';

vi.mock('./api', async (original) => ({ ...await original<typeof import('./api')>(), get: vi.fn(), patch: vi.fn() }));
vi.mock('./screens/Lock', () => ({ default: () => <div>Locked</div> }));
vi.mock('./components/JsxPreview', () => ({
  default: ({ theme }: { theme: string }) => <div data-preview-theme={theme} />,
}));

let root: Root;
let host: HTMLDivElement;
let client: QueryClient;
let systemDark: boolean;
let media: EventTarget;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  systemDark = false;
  media = new EventTarget();
  Object.defineProperty(media, 'matches', { get: () => systemDark });
  vi.stubGlobal('matchMedia', () => media);
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  client.clear();
  host.remove();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

async function setSystemDark(dark: boolean) {
  systemDark = dark;
  await act(async () => { media.dispatchEvent(new Event('change')); });
}

it('applies the saved theme when the lock screen first appears', async () => {
  vi.mocked(get).mockResolvedValue({ initialized: true, unlocked: false, language: 'ko', theme: 'dark', wait: 0 });
  await act(async () => root.render(<QueryClientProvider client={client}><App /></QueryClientProvider>));
  expect(host.textContent).toContain('Locked');
  expect(document.documentElement.dataset.theme).toBe('dark');
  expect(document.documentElement.dataset.designStyle).toBe('echo-coral');
  expect(get).toHaveBeenCalledExactlyOnceWith('/api/auth/status');
});

it('shows the saved design on the lock screen and keeps it when the system brightness changes', async () => {
  vi.mocked(get).mockResolvedValue({
    initialized: true, unlocked: false, language: 'ko', theme: 'system', design_style: 'blue-studio', wait: 0,
  });
  await act(async () => root.render(<QueryClientProvider client={client}><App /></QueryClientProvider>));
  const { dataset } = document.documentElement;
  expect([dataset.designStyle, dataset.theme]).toEqual(['blue-studio', 'light']);
  await setSystemDark(true);
  expect([dataset.designStyle, dataset.theme]).toEqual(['blue-studio', 'dark']);
});

it('saves just the design choice and keeps the saved selection if a later change fails', async () => {
  let saved: Record<string, unknown> = {
    theme: 'dark', language: 'ko', autosave: { enabled: true }, snapshot_interval_minutes: 10,
  };
  client.setQueryData(['settings'], saved);
  vi.mocked(get).mockImplementation(async url => url === '/api/settings' ? saved : []);
  vi.mocked(patch).mockImplementationOnce(async () => {
    saved = { ...saved, design_style: 'blue-studio' };
    return saved;
  });
  await act(async () => root.render(
    <QueryClientProvider client={client}><ToastProvider><AppSettings /><Toasts /></ToastProvider></QueryClientProvider>,
  ));
  const coral = host.querySelector<HTMLInputElement>('input[value="echo-coral"]')!;
  const blue = host.querySelector<HTMLInputElement>('input[value="blue-studio"]')!;
  expect(coral.checked).toBe(true);
  await act(async () => {
    blue.click();
    await new Promise(resolve => setTimeout(resolve, 0));
  });
  expect(patch).toHaveBeenCalledExactlyOnceWith('/api/settings', { design_style: 'blue-studio' });
  expect(blue.checked).toBe(true);
  expect(host.querySelector<HTMLOptionElement>('option[value="dark"]')!.selected).toBe(true);

  vi.mocked(patch).mockRejectedValueOnce(new Error('Cannot save preferences'));
  await act(async () => coral.click());
  expect(host.textContent).toContain('Cannot save preferences');
  expect(blue.checked).toBe(true);
});

it('opens both manuals in the active design without changing the default URLs', async () => {
  const about = { offline_manual: true, links: { manual: 'https://manual.example/' } };
  client.setQueryData(['about'], about);
  const open = vi.spyOn(window, 'open').mockReturnValue(null);
  function ManualLinks() {
    const { entries } = useHelp();
    return entries.slice(0, 2).map(entry => entry && 'run' in entry
      ? <button key={entry.label} onClick={entry.run}>{entry.label}</button> : null);
  }
  try {
    for (const designStyle of ['echo-coral', 'blue-studio'] as const) {
      await act(async () => root.render(
        <QueryClientProvider client={client}>
          <AppThemeProvider preference="light" designStyle={designStyle}><ManualLinks /></AppThemeProvider>
        </QueryClientProvider>,
      ));
      open.mockClear();
      host.querySelectorAll('button').forEach(button => button.click());
      const suffix = designStyle === 'blue-studio' ? '#blue-studio' : '';
      expect(open.mock.calls.map(([url]) => url)).toEqual([about.links.manual + suffix, '/manual/index.html' + suffix]);
    }
  } finally {
    open.mockRestore();
  }
});

it('follows the OS in system mode and lets the JSX preview override the app', async () => {
  vi.mocked(get).mockResolvedValue([]);
  const saver = createSaver<{ jsx: string; name: string }>(async () => {});
  const info = { effective: { values: {} } } as WorkInfo;
  const render = (preference: 'light' | 'dark' | 'system') => act(async () => root.render(
    <QueryClientProvider client={client}>
      <AppThemeProvider preference={preference}>
        <JsxWorkbench workId="work" jsxId="J001" name="Card" source="" defaultProps={undefined} info={info} setDefault={() => {}} saver={saver} />
      </AppThemeProvider>
    </QueryClientProvider>,
  ));
  const app = () => document.documentElement.dataset.theme;
  const preview = () => host.querySelector<HTMLElement>('[data-preview-theme]')?.dataset.previewTheme;
  const choose = async (label: string) => {
    const button = [...host.querySelectorAll('button')].find((entry) => entry.textContent === label)!;
    await act(async () => button.click());
    expect(button.getAttribute('aria-pressed')).toBe('true');
  };

  await render('system');
  expect([app(), preview()]).toEqual(['light', 'light']);
  await setSystemDark(true);
  expect([app(), preview()]).toEqual(['dark', 'dark']);
  await choose(t('jsx.light'));
  expect([app(), preview()]).toEqual(['dark', 'light']);

  await render('light');
  await setSystemDark(false);
  await setSystemDark(true);
  expect([app(), preview()]).toEqual(['light', 'light']);
  await choose(t('jsx.dark'));
  expect([app(), preview()]).toEqual(['light', 'dark']);
  await choose(t('jsx.app'));
  expect([app(), preview()]).toEqual(['light', 'light']);

  await render('system');
  expect([app(), preview()]).toEqual(['dark', 'dark']);
});
