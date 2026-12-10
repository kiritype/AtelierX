// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ApiError, post } from '../../api';
import { t } from '../../i18n';
import { DeploymentExport } from './DeploymentExport';

vi.mock('../../api', async original => ({ ...await original<typeof import('../../api')>(), post: vi.fn() }));
vi.mock('../Toasts', () => ({ useToast: () => vi.fn() }));

const range = { work: 'work', character: 'char', outfit: 'suit' };
const plan = { count: 1, files: { 'suit/a.png': 'work/a.png' }, missing: [], collisions: [] };
let host: HTMLDivElement;
let root: Root;
let client: QueryClient;
const download = () => host.querySelector<HTMLButtonElement>('button.primary')!;
const close = vi.fn();
const fail = vi.fn();

beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement('div');
  root = createRoot(host);
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:zip');
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(new Blob(['zip']))));
});
afterEach(async () => {
  await act(async () => root.unmount());
  client.clear();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});
async function open(folder?: string) {
  const scope = { ...range, scene_folder: folder };
  await act(async () => root.render(<QueryClientProvider client={client}>
    <DeploymentExport scope={scope} close={close} fail={fail} />
  </QueryClientProvider>));
}
const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 5)); });

it.each([undefined, 'indoor', 'unfiled'])('uses the same scene folder %s for the plan and ZIP', async folder => {
  vi.mocked(post).mockResolvedValue(plan);
  await open(folder);
  await settle();
  const filters = folder ? { ...range, scene_folder: folder } : range;
  expect(post).toHaveBeenCalledWith('/api/image/gallery/export/plan', { filters });
  expect(download().disabled).toBe(false);
  await act(async () => download().click());
  const [url, request] = vi.mocked(fetch).mock.calls[0];
  expect(url).toBe('/api/image/gallery/export');
  expect(JSON.parse(String(request?.body))).toMatchObject({ filters });
  expect(close).toHaveBeenCalledOnce();
  expect(fail).not.toHaveBeenCalled();
});

it('withholds a cached plan during refresh and after failure until retry succeeds', async () => {
  client.setQueryData(['gallery-export', range], plan);
  let reject!: (reason: unknown) => void;
  vi.mocked(post).mockReturnValueOnce(new Promise((_, no) => { reject = no; }));
  await open();
  expect(host.querySelector('[role="status"]')?.textContent).toBe(t('common.loading'));
  expect(download().disabled).toBe(true);
  await act(async () => reject(new ApiError(503, { key: 'test.unavailable', text: 'Try later' })));
  await settle();
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('Try later');
  expect(download().disabled).toBe(true);
  vi.mocked(post).mockResolvedValueOnce(plan);
  const retry = [...host.querySelectorAll('button')].find(button => button.textContent === t('common.retry'));
  expect(retry).toBeDefined();
  await act(async () => retry!.click());
  await settle();
  expect(host.querySelector('[role="alert"]')).toBeNull();
  expect(download().disabled).toBe(false);
});
