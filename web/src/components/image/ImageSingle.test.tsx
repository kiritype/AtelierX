// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ApiError, get, post, put } from '../../api';
import { setLanguage, t } from '../../i18n';
import type { PromptSource, SingleRun } from '../../imageTypes';
import { takeToolHandoff } from '../../lib/toolHandoff';
import { SINGLE_PRESET_HANDOFF } from '../../lib/presetHandoff';
import { sendToLab } from './ImageLab';
import ImageSingle from './ImageSingle';
import GlobalToolsWindow from '../../screens/GlobalToolsWindow';
import { freshMoss, newMossItem } from '../../lib/mossLayout';

vi.mock('../../api', async original => ({ ...await original<typeof import('../../api')>(), get: vi.fn(), post: vi.fn(), put: vi.fn() }));
vi.mock('./ImageLab', () => ({ sendToLab: vi.fn() }));
vi.mock('../AppSettings', () => ({ default: ({ request }: { request?: { section: string } }) => <p data-settings-section={request?.section}>Connection settings</p> }));
let host: HTMLDivElement;
let root: Root;
let qc: QueryClient;
let rows: SingleRun[];
let savedDraft: Record<string, unknown> | null;
const openView = vi.fn();
const catalog = { connected: true, models: ['m.safetensors'], text_encoders: ['t.safetensors'], vaes: ['v.safetensors'],
  loras: [], samplers: ['euler'], schedulers: ['normal'], defaults: { family: 'anima', model: 'm.safetensors',
    text_encoder: 't.safetensors', vae: 'v.safetensors', sampler: 'euler', scheduler: 'normal', seed: -1 } };
const services = { max_images_per_run: 50, services: [
  { id: 'novelai', name: 'NovelAI', supported: true, connected: true, key: 'secret:n', interval: 3 },
  { id: 'pixai', name: 'PixAI', supported: true, connected: true, key: 'secret:p', interval: 3 },
] };
const positive = () => host.querySelector('textarea[id$="-positive"]') as HTMLTextAreaElement;
const negative = () => host.querySelector('textarea[id$="-negative"]') as HTMLTextAreaElement;
const button = (label: string) => {
  const found = [...host.querySelectorAll('button')].find(b => b.textContent?.trim() === label);
  expect(found, label).toBeTruthy();
  return found!;
};
const click = async (label: string) => act(async () => { button(label).click(); });
async function edit(element: HTMLTextAreaElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(element, value);
    element.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const publish = async () => act(async () => { await qc.invalidateQueries({ queryKey: ['image-single-runs', 'synthetic'] }); await new Promise(resolve => setTimeout(resolve, 0)); });

beforeEach(async () => {
  vi.clearAllMocks();
  takeToolHandoff();
  localStorage.clear();
  sessionStorage.removeItem(SINGLE_PRESET_HANDOFF);
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  rows = [];
  savedDraft = null;
  vi.mocked(put).mockImplementation(async (_url, body) => { savedDraft = (body as { draft: Record<string, unknown> }).draft; return { draft: savedDraft, revision: 'saved' }; });
  qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  qc.setQueryData(['image-catalog'], catalog);
  qc.setQueryData(['image-services'], services);
  qc.setQueryData(['image-presets'], [{ id: 'soft', name: 'Soft', service: 'comfyui', family: 'anima',
    settings: {}, artist: { positive: 'soft light', negative: '' } }]);
  qc.setQueryData(['image-single-runs', 'synthetic'], { runs: [] });
  vi.mocked(get).mockImplementation(async url => {
    if (url === '/api/image/catalog') return catalog;
    if (url === '/api/image/services') return services;
    if (url === '/api/image/queue?paused_only=true') return { paused: false };
    if (url === '/api/image/single/draft') return { draft: savedDraft, revision: 'initial' };
    if (url.endsWith('/single/runs')) return { runs: [...rows] };
    if (url.endsWith('/novelai/info')) return { models: [{ id: 'nai-test', name: 'Test' }], samplers: ['euler'], noise_schedules: ['karras'],
      defaults: { model: 'nai-test', width: 1024, height: 1024, seed: -1, steps: 20, scale: 5, sampler: 'euler', noise_schedule: 'karras' }, free: { pixels: 0, steps: 0 } };
    if (url.endsWith('/pixai/info')) return { models: [{ id: '123456', name: 'Test', type: 'sdxl' }], aspect_ratios: ['1:1'], sizes: ['1k'], modes: ['standard'], samplers: ['Euler'], max_loras: 5, loras: [],
      defaults: { model: '123456', aspect_ratio: '1:1', size: '1k', mode: 'standard', sampler: 'Euler', steps: 20, cfg_scale: 5, seed: -1, loras: [] } };
    return {};
  });
  vi.mocked(post).mockImplementation(async (url, body) => {
    if (url.endsWith('/single')) {
      const request = body as { positive: string; negative: string; service: 'comfyui' | 'novelai' | 'pixai'; settings: Record<string, unknown>; preset_id?: string };
      const id = `job-${rows.length + 1}`;
      rows.unshift({ id, status: 'queued', created_at: '2026-10-13', service: request.service, seed: 17,
        request: { positive: request.positive, negative: request.negative, service: request.service, settings: request.settings, preset_id: request.preset_id ?? '' },
        actual: { positive: request.positive, negative: request.negative, settings: { ...request.settings, seed: 17 } } });
      return { job_id: id };
    }
    if (url.endsWith('/cancel')) { rows[0] = { ...rows[0], status: 'cancelled' }; return { ok: true }; }
    if (url.endsWith('/retry')) { rows.unshift({ ...rows[0], id: `job-${rows.length + 1}`, status: 'queued' }); return { job_id: rows[0].id }; }
    if (url.endsWith('/tools/gallery')) return { items: [{ id: 'tool-1' }] };
    return { ok: true };
  });
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
  await act(async () => root.render(<QueryClientProvider client={qc}><ImageSingle workId="synthetic" openView={openView} /></QueryClientProvider>));
});
afterEach(async () => { vi.unstubAllGlobals(); await act(async () => root.unmount()); qc.clear(); host.remove(); });

it('preserves general and layout input independently and submits editable MOSS data', async () => {
  await act(async () => qc.setQueryData(['image-catalog'], { ...catalog, nodes: { moss: true, moss_slg: true } }));
  await edit(positive(), 'Keep general scene');
  await click('MOSS Beta');
  const doc = { ...freshMoss(), mode: 'layout' as const, scene: 'A cafe #1', items: [{ ...newMossItem('text'), caption: 'blue letters', text: '# OPEN' }] };
  const draft = JSON.parse(localStorage.getItem('atelierx-single-v2-synthetic')!);
  localStorage.setItem('atelierx-single-v2-synthetic', JSON.stringify({ ...draft, moss_layout: doc }));
  await act(async () => root.render(<QueryClientProvider client={qc}><ImageSingle key="moss-reopen" workId="synthetic" openView={openView} /></QueryClientProvider>));
  expect(host.querySelector('.moss-editor')).toBeTruthy();
  expect(positive()).toBeNull();
  await click(t('moss.mode.general'));
  expect(positive().value).toBe('Keep general scene');
  await click(t('moss.mode.layout'));
  expect((host.querySelector('.moss-editor textarea') as HTMLTextAreaElement).value).toBe('A cafe #1');
  expect(button(t('single.run')).disabled).toBe(false);
  await click(t('single.run'));
  expect(post).toHaveBeenCalledWith('/api/works/synthetic/image/single', expect.objectContaining({ positive: 'Keep general scene',
    moss_layout: doc, settings: expect.objectContaining({ family: 'moss', moss_slg: true }) }));
});

it.each(['comfyui', 'novelai', 'pixai'] as const)('generates a standalone %s image without touching work data', async service => {
  await edit(positive(), 'Keep work draft');
  vi.mocked(get).mockClear();
  await act(async () => root.render(<QueryClientProvider client={qc}><ImageSingle key="standalone" openView={openView} /></QueryClientProvider>));
  expect(positive().value).toBe('');
  await edit(positive(), 'Standalone lake');
  if (service !== 'comfyui') await click(service === 'novelai' ? 'NovelAI' : 'PixAI');
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
  await click(t('single.run'));
  expect(post).toHaveBeenCalledWith('/api/image/single', expect.objectContaining({ service, positive: 'Standalone lake' }));
  expect(get).toHaveBeenCalledWith('/api/image/single/runs');
  expect(vi.mocked(get).mock.calls.some(([url]) => url.includes('/works/') || url.includes('work='))).toBe(false);
  expect(host.textContent).not.toContain(t('materials.apply_character'));
  expect(host.textContent).not.toContain(t('single.multi'));
  expect(host.textContent).not.toContain(t('single.send_tools'));
  expect(host.textContent).not.toContain(t('image_menu.gallery'));
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 350)); });
  expect(JSON.parse(localStorage.getItem('atelierx-single-v2-synthetic')!).positive).toBe('Keep work draft');
  expect(JSON.parse(localStorage.getItem('atelierx-single-standalone-v1')!).positive).toBe('Standalone lake');
  localStorage.removeItem('atelierx-single-standalone-v1');
  await act(async () => root.render(<QueryClientProvider client={qc}><ImageSingle key="reopen" openView={openView} /></QueryClientProvider>));
  expect(positive().value).toBe('Standalone lake');
});

it('keeps the standalone form through settings, protects leaving or locking while busy, and restores the saved draft', async () => {
  const close = vi.fn();
  const lock = vi.fn();
  const confirm = vi.fn(() => false);
  const renderTools = (key: string) => act(async () => root.render(<QueryClientProvider client={qc}>
    <GlobalToolsWindow key={key} initialView="single" backLabel={t('start.back')} onClose={close} onLock={lock} />
  </QueryClientProvider>));
  vi.stubGlobal('confirm', confirm);
  try {
    await renderTools('before-lock');
    await edit(positive(), 'Keep through settings');
    await click(t('window.settings'));
    expect(positive().closest('[hidden]')).not.toBeNull();
    await click(t('image_menu.single'));
    expect(positive().value).toBe('Keep through settings');
    await click(t('single.run'));
    await click(t('common.lock'));
    await click(t('start.back'));
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(close).not.toHaveBeenCalled();
    expect(lock).not.toHaveBeenCalled();
    await click(t('common.cancel'));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 350)); });
    await click(t('common.lock'));
    expect(lock).toHaveBeenCalledOnce();
    await click(t('start.back'));
    expect(close).toHaveBeenCalledOnce();
    localStorage.removeItem('atelierx-single-standalone-v1');
    await renderTools('after-restart');
    expect(positive().value).toBe('Keep through settings');
  } finally { vi.unstubAllGlobals(); }
});

it('opens setup from standalone generation and rechecks the connection on return', async () => {
  await act(async () => qc.setQueryData(['image-catalog'], { ...catalog, connected: false }));
  await act(async () => root.render(<QueryClientProvider client={qc}><GlobalToolsWindow initialView="single" onClose={() => {}} /></QueryClientProvider>));
  await edit(positive(), 'Keep this scene');
  expect(host.textContent).toContain(t('gen.not_connected'));
  expect(button(t('single.run')).disabled).toBe(true);
  expect(post).not.toHaveBeenCalledWith('/api/image/single', expect.anything());
  await click(t('gen.open_settings'));
  expect(host.querySelector('[data-settings-section="image"]')).not.toBeNull();
  expect(positive().closest('[hidden]')).not.toBeNull();
  await click(t('image_menu.single'));
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
  expect(get).toHaveBeenCalledWith('/api/image/catalog');
  expect(positive().value).toBe('Keep this scene');
  expect(host.textContent).toContain(t('single.readiness_ready'));
  expect(button(t('single.run')).disabled).toBe(false);
});

it('offers image settings when a selected internet service has no key', async () => {
  const setup = vi.fn();
  await act(async () => root.render(<QueryClientProvider client={qc}><ImageSingle workId="synthetic" openView={openView} openSettings={setup} /></QueryClientProvider>));
  await act(async () => qc.setQueryData(['image-services'], { ...services, services: services.services.map(service => ({ ...service, connected: false })) }));
  await click('PixAI');
  expect(host.textContent).toContain(t('single.service_unavailable'));
  await click(t('gen.open_settings'));
  expect(setup).toHaveBeenCalledWith('image');
  expect(button(t('single.run')).disabled).toBe(true);
});

it('shows the existing required-model action when a selected style model is missing', async () => {
  await act(async () => qc.setQueryData(['image-presets'], [{ id: 'soft', name: 'Soft', service: 'comfyui', family: 'anima',
    settings: { model: 'missing.safetensors' }, artist: { positive: 'soft light', negative: '' } }]));
  await edit(positive(), 'The model must be present');
  const style = [...host.querySelectorAll('select')].find(select => [...select.options].some(option => option.value === 'soft'))!;
  await act(async () => { style.value = 'soft'; style.dispatchEvent(new Event('change', { bubbles: true })); });
  const notice = [...host.querySelectorAll('[role="status"]')].find(node => node.textContent === t('single.readiness_models'))!;
  expect(notice?.parentElement?.textContent).toContain(t('preset_models.title'));
  expect(button(t('single.run')).disabled).toBe(true);
});

it('keeps unsaved standalone input after a conflict until an explicit reload', async () => {
  vi.mocked(put).mockRejectedValue(new ApiError(409, { key: 'server.single.draft_stale', text: 'Changed elsewhere' }));
  await act(async () => root.render(<QueryClientProvider client={qc}><ImageSingle key="standalone" openView={openView} /></QueryClientProvider>));
  await edit(positive(), 'My unsaved scene');
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 350)); });
  expect(host.querySelector('[role="alert"]')?.textContent).toContain(t('server.single.draft_stale'));
  expect(positive().value).toBe('My unsaved scene');
  savedDraft = { ...JSON.parse(localStorage.getItem('atelierx-single-standalone-v1')!), positive: 'Saved elsewhere' };
  vi.stubGlobal('confirm', vi.fn(() => true));
  try {
    await click(t('single.reload_draft'));
    expect(positive().value).toBe('Saved elsewhere');
  } finally { vi.unstubAllGlobals(); }
});

it('receives a preset for another service without generating or losing the scene', async () => {
  await edit(positive(), 'Keep this scene');
  const settings = { model: '123456', loras: [{ id: '987654', weight: 0.37 }], steps: 31 };
  await act(async () => {
    qc.setQueryData(['image-presets'], [{ id: 'transferred', name: 'Transferred', service: 'pixai', family: 'pixai',
      settings, artist: { positive: 'fixed style', negative: 'fixed negative' }, common: [] }]);
    qc.setQueryData(['image-lib', 'common', 'synthetic'], {});
    await new Promise(resolve => setTimeout(resolve, 0));
  });
  sessionStorage.setItem(SINGLE_PRESET_HANDOFF, JSON.stringify({ workId: 'other', presetId: 'transferred' }));
  await act(async () => window.dispatchEvent(new Event(SINGLE_PRESET_HANDOFF)));
  expect(sessionStorage.getItem(SINGLE_PRESET_HANDOFF)).not.toBeNull();
  sessionStorage.setItem(SINGLE_PRESET_HANDOFF, JSON.stringify({ workId: 'synthetic', presetId: 'transferred' }));
  await act(async () => window.dispatchEvent(new Event(SINGLE_PRESET_HANDOFF)));
  expect(post).not.toHaveBeenCalled();
  expect(positive().value).toBe('Keep this scene');
  expect(sessionStorage.getItem(SINGLE_PRESET_HANDOFF)).toBeNull();
  await click(t('single.run'));
  expect(post).toHaveBeenCalledWith('/api/works/synthetic/image/single', expect.objectContaining({
    service: 'pixai', settings, preset_id: 'transferred', positive: 'Keep this scene',
    prompt_sources: expect.arrayContaining([expect.objectContaining({ kind: 'style', positive: 'fixed style', negative: 'fixed negative' })]),
  }));
});

it('applies a handoff to the next draft immediately while an existing job stays frozen', async () => {
  await edit(positive(), 'Existing job');
  await click(t('single.run'));
  const before = structuredClone(rows[0].request);
  await act(async () => { qc.setQueryData(['image-lib', 'common', 'synthetic'], {}); await new Promise(resolve => setTimeout(resolve, 0)); });
  sessionStorage.setItem(SINGLE_PRESET_HANDOFF, JSON.stringify({ workId: 'synthetic', presetId: 'soft' }));
  await act(async () => window.dispatchEvent(new Event(SINGLE_PRESET_HANDOFF)));
  expect(sessionStorage.getItem(SINGLE_PRESET_HANDOFF)).toBeNull();
  expect(JSON.parse(localStorage.getItem('atelierx-single-v2-synthetic')!).preset).toBe('soft');
  expect(rows[0].request).toEqual(before);
  expect(post).toHaveBeenCalledTimes(1);
});

it('consumes a stored handoff on mount after the preset and common library are available', async () => {
  await act(async () => root.unmount());
  sessionStorage.setItem(SINGLE_PRESET_HANDOFF, JSON.stringify({ workId: 'synthetic', presetId: 'soft' }));
  root = createRoot(host);
  await act(async () => root.render(<QueryClientProvider client={qc}><ImageSingle workId="synthetic" openView={openView} /></QueryClientProvider>));
  expect(sessionStorage.getItem(SINGLE_PRESET_HANDOFF)).toBeNull();
  expect(JSON.parse(localStorage.getItem('atelierx-single-v2-synthetic')!).preset).toBe('soft');
  expect(post).not.toHaveBeenCalled();
});

it('leaves a handoff for the destination tab while another single tab is hidden', async () => {
  const renderTabs = async (opened: boolean) => act(async () => root.render(<QueryClientProvider client={qc}>
    <section data-tab="hidden"><ImageSingle workId="synthetic" openView={openView} active={false} /></section>
    <section data-tab="destination"><ImageSingle workId="synthetic" openView={openView} active={opened} /></section>
  </QueryClientProvider>));
  await renderTabs(false);
  sessionStorage.setItem(SINGLE_PRESET_HANDOFF, JSON.stringify({ workId: 'synthetic', presetId: 'soft' }));
  await act(async () => window.dispatchEvent(new Event(SINGLE_PRESET_HANDOFF)));
  expect(sessionStorage.getItem(SINGLE_PRESET_HANDOFF)).not.toBeNull();
  await renderTabs(true);
  expect(sessionStorage.getItem(SINGLE_PRESET_HANDOFF)).toBeNull();
  expect(host.querySelector('[data-tab="destination"]')?.textContent).toContain('soft light');
  expect(host.querySelector('[data-tab="hidden"]')?.textContent).not.toContain('soft light');
  expect(post).not.toHaveBeenCalled();
});

it('keeps both prompts across services and submits a real queued request', async () => {
  await edit(positive(), 'Two people beside a lake'); await edit(negative(), 'blur');
  await click('NovelAI'); await click('PixAI'); await click('ComfyUI');
  expect(positive().value).toBe('Two people beside a lake');
  expect(negative().value).toBe('blur');
  await click(t('single.run'));
  expect(post).toHaveBeenCalledWith('/api/works/synthetic/image/single', expect.objectContaining({
    positive: 'Two people beside a lake', negative: 'blur', service: 'comfyui',
  }));
  expect([...host.querySelectorAll('[role="status"]')].map(node => node.textContent)).toContain(t('single.state.queued'));
  expect(button(t('single.multi')).hasAttribute('disabled')).toBe(true);
});

it('cancels, retries, restores and regenerates the saved request', async () => {
  await edit(positive(), 'Original'); await edit(negative(), 'No blur');
  await click(t('single.run'));
  await click(t('common.cancel'));
  expect(rows[0].status).toBe('cancelled');
  await edit(positive(), 'New draft');
  await act(async () => qc.setQueryData(['image-queue', 'pause-state'], { paused: true }));
  await click(t('single.retry'));
  expect(rows[0].request?.positive).toBe('Original');
  expect(post).not.toHaveBeenCalledWith('/api/image/queue/resume');
  await vi.waitFor(() => expect(host.textContent).toContain(t('queue.waiting_while_paused')));
  rows[0] = { ...rows[0], status: 'done', image_url: '/api/image/files/_single/synthetic/a.png', path: '_single/synthetic/a.png',
    actual: { positive: 'Preserved tag, Original', negative: 'No blur, preserved negative', settings: { ...rows[0].actual.settings, cfg: 6.5 } } };
  await publish();
  expect(button(t('single.restore')).hasAttribute('disabled')).toBe(false);
  const diff = host.querySelector('.single-result-diff');
  expect(diff?.textContent).toContain('New draft');
  expect(diff?.textContent).toContain('Preserved tag, Original');
  expect(diff?.textContent).toContain('6.5');
  const beforeRestore = vi.mocked(post).mock.calls.length;
  await click(t('single.restore'));
  expect(post).toHaveBeenCalledTimes(beforeRestore);
  expect(host.querySelector('.single-result-diff')).toBeNull();
  expect(positive().value).toBe('Preserved tag, Original'); expect(negative().value).toBe('No blur, preserved negative');
  await edit(positive(), 'Keep this draft');
  await click(t('single.regenerate'));
  expect(rows[0].request?.positive).toBe('Preserved tag, Original');
  expect(rows[0].request?.negative).toBe('No blur, preserved negative');
  expect(rows[0].request?.preset_id).toBe('');
  expect(rows[0].request?.settings.cfg).toBe(6.5);
  expect(rows[0].request?.settings.seed).toBe(17);
  expect(positive().value).toBe('Keep this draft');
  expect(button(t('single.result_new_seed')).disabled).toBe(true);
  rows[0].status = 'done';
  await publish();
  await click(t('single.result_new_seed'));
  expect(rows[0].request?.settings).toMatchObject({ cfg: 6.5, seed: -1 });
  expect(rows[0].request?.positive).toBe('Preserved tag, Original');
  expect(positive().value).toBe('Keep this draft');
});

it('preserves the entire draft on a current service re-click and clears style materials when switching services', async () => {
  qc.setQueryData(['image-lib', 'common', 'synthetic'], { glow: { prompt: ['warm daylight'], target: 'positive' } });
  qc.setQueryData(['image-presets'], [{ id: 'soft', name: 'Soft', service: 'comfyui', family: 'anima',
    common: ['glow'], settings: { steps: 23 }, artist: { positive: 'soft light', negative: 'hard shadows' } }]);
  await edit(positive(), 'forest');
  await edit(negative(), 'blur');
  await act(async () => {
    const select = host.querySelector<HTMLSelectElement>('.single-field select')!;
    select.value = 'soft';
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  const storedDraft = () => localStorage.getItem('atelierx-single-v2-synthetic')!;
  const before = storedDraft();
  expect(JSON.parse(before)).toMatchObject({ preset: 'soft', positive: 'forest', negative: 'blur',
    sources: [{ kind: 'common', positive: 'warm daylight' }, { kind: 'style', positive: 'soft light' }],
    settings: { comfyui: { steps: 23 } } });

  await click('ComfyUI');
  expect(storedDraft()).toBe(before);

  await click('NovelAI');
  expect(JSON.parse(storedDraft())).toMatchObject({ service: 'novelai', preset: '', sources: [], positive: 'forest', negative: 'blur',
    settings: { comfyui: { steps: 23 } } });
});

it('previews preset common tags and compares the saved final prompt', async () => {
  qc.setQueryData(['image-lib', 'common', 'synthetic'], { glow: { prompt: ['warm daylight # note'], target: 'positive' } });
  qc.setQueryData(['image-presets'], [{ id: 'soft', name: 'Soft', service: 'comfyui', family: 'anima',
    common: ['glow'], settings: {}, artist: { positive: 'soft light', negative: '' } }]);
  await edit(positive(), 'forest');
  await act(async () => { (host.querySelector('.single-field select') as HTMLSelectElement).value = 'soft';
    host.querySelector('.single-field select')!.dispatchEvent(new Event('change', { bubbles: true })); });
  expect(host.querySelector('.single-details pre')?.textContent).toContain('warm daylight, forest, soft light');
  rows.unshift({ id: 'saved', status: 'done', created_at: '2026-10-13', service: 'comfyui', seed: 42,
    request: { positive: 'forest', negative: '', service: 'comfyui', settings: {}, preset_id: 'soft' },
    actual: { positive: 'warm daylight, forest, soft light', negative: 'low quality', generation_preset: { name: 'Archived Soft' },
      settings: { family: 'anima', model: 'historical.safetensors', width: 768, height: 1024, steps: 24, cfg: 6.5, seed: 42 } },
    image_url: '/api/image/files/_single/synthetic/a.png', path: '_single/synthetic/a.png' });
  await publish();
  const summary = host.querySelector('.single-result-summary');
  expect(summary?.textContent).toContain('Archived Soft');
  expect(summary?.textContent).toContain('768 × 1024');
  expect(summary?.textContent).toContain('historical.safetensors');
  expect(summary?.textContent).toContain(t('single.result_missing'));
  expect(summary?.textContent).not.toContain('m.safetensors');
  await click(t('single.compare'));
  expect(sendToLab).toHaveBeenCalledWith(expect.objectContaining({ positive: 'warm daylight, forest, soft light', negative: 'low quality', source: '_single/synthetic/a.png' }));
});

it('keeps manual prompts when changing frozen styles and ignores later preset edits or deletion', async () => {
  qc.setQueryData(['image-presets'], [
    { id: 'soft', name: 'Soft', service: 'comfyui', family: 'anima', common: [], settings: {}, artist: { positive: 'soft light', negative: 'soft shadows' } },
    { id: 'crisp', name: 'Crisp', service: 'comfyui', family: 'anima', common: [], settings: {}, artist: { positive: 'crisp detail', negative: 'haze' } },
  ]);
  await edit(positive(), 'forest, (mist:1.2)'); await edit(negative(), 'blur, (noise:0.7)');
  const selectPreset = async (id: string) => act(async () => {
    const select = host.querySelector('.single-field select') as HTMLSelectElement;
    select.value = id; select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await selectPreset('soft');
  expect(positive().value).toBe('forest, (mist:1.2)');
  expect(negative().value).toBe('blur, (noise:0.7)');
  expect(host.querySelector('.single-details pre')?.textContent).toContain('forest, (mist:1.2), soft light');
  await selectPreset('crisp');
  expect(positive().value).toBe('forest, (mist:1.2)');
  expect(negative().value).toBe('blur, (noise:0.7)');
  expect(host.querySelector('.single-details pre')?.textContent).toContain('forest, (mist:1.2), crisp detail');

  qc.setQueryData(['image-presets'], [{ id: 'crisp', name: 'Crisp revised', service: 'comfyui', family: 'anima', common: [], settings: {}, artist: { positive: 'changed live text', negative: 'changed live negative' } }]);
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
  expect(host.querySelector('.single-details pre')?.textContent).toContain('crisp detail');
  expect(host.querySelector('.single-details pre')?.textContent).not.toContain('changed live text');
  qc.setQueryData(['image-presets'], []);
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
  expect(host.querySelector('.single-details pre')?.textContent).toContain('crisp detail');
  await click(t('single.run'));
  expect(post).toHaveBeenCalledWith('/api/works/synthetic/image/single', expect.objectContaining({
    positive: 'forest, (mist:1.2)', negative: 'blur, (noise:0.7)',
    prompt_sources: expect.arrayContaining([expect.objectContaining({ kind: 'style', id: 'crisp', positive: 'crisp detail' })]),
  }));
});

it('restores frozen source metadata and removes only the selected material', async () => {
  const sources: PromptSource[] = [
    { kind: 'direct', id: '', name: '', positive: 'forest, \\#literal', negative: 'blur' },
    { kind: 'common', id: 'old', name: 'Old common', positive: 'warm # frozen note', negative: '' },
    { kind: 'style', id: 'old-style', name: 'Old style', positive: '(soft light:1.1)', negative: 'haze' },
  ];
  rows.unshift({ id: 'frozen', status: 'done', created_at: '2026-10-13', service: 'comfyui', seed: 42,
    request: { positive: 'forest, \\#literal', negative: 'blur', service: 'comfyui', settings: {}, preset_id: '' },
    actual: { positive: 'warm # frozen note, forest, \\#literal, (soft light:1.1)', negative: 'blur, haze', settings: { seed: 42 }, prompt_sources: sources },
    image_url: '/api/image/files/_single/synthetic/a.png', path: '_single/synthetic/a.png' });
  await publish();
  await click(t('single.restore'));
  expect(positive().value).toBe('forest, \\\\#literal');
  expect(negative().value).toBe('blur');
  const sourceDetails = host.querySelector('.prompt-source-detail') as HTMLDetailsElement;
  const styleSelect = host.querySelector('.single-field select') as HTMLSelectElement;
  expect(styleSelect.selectedOptions[0].textContent).toBe(t('materials.applied_style', { name: 'Old style' }));
  sourceDetails.open = true;
  expect(sourceDetails.textContent).toContain('warm # frozen note');
  const remove = [...sourceDetails.querySelectorAll<HTMLButtonElement>('button')].find(item => item.getAttribute('aria-label') === t('materials.remove', { name: 'Old common' }))!;
  await act(async () => { remove.click(); });
  expect(sourceDetails.textContent).not.toContain('warm # frozen note');
  expect(sourceDetails.textContent).toContain('(soft light:1.1)');
  await click(t('single.run'));
  const submitted = vi.mocked(post).mock.calls.find(([url]) => url.endsWith('/single'))?.[1] as { prompt_sources: PromptSource[] };
  expect(submitted.prompt_sources.map(source => source.kind)).toEqual(['direct', 'style']);
  expect(submitted.prompt_sources[0].positive).toBe(sources[0].positive);
  expect(submitted.prompt_sources.find(source => source.kind === 'style')?.positive).toBe('(soft light:1.1)');
});

it('hands a saved image to tools and keeps unsupported comparison disabled', async () => {
  rows.unshift({ id: 'saved', status: 'done', created_at: '2026-10-13', service: 'novelai', seed: 42,
    request: { positive: 'scene', negative: '', service: 'novelai', settings: {}, preset_id: '' },
    actual: { positive: 'scene', negative: '', settings: { seed: 42 } },
    image_url: '/api/image/files/_single/synthetic/a.png', path: '_single/synthetic/a.png' });
  await publish();
  expect(button(t('single.compare')).hasAttribute('disabled')).toBe(true);
  expect(host.querySelector('.single-result-details')?.textContent).toContain(t('single.compare_comfy_only'));
  await click(t('single.send_tools'));
  expect(post).toHaveBeenCalledWith('/api/image/tools/gallery', { paths: ['_single/synthetic/a.png'] });
  expect(takeToolHandoff()).toBe('tool-1');
  expect(openView).toHaveBeenCalledWith('tools');
});

it('pages six recent results, preserves the draft on selection, and opens a detailed image dialog', async () => {
  await edit(positive(), 'Unchanged draft');
  rows = Array.from({ length: 7 }, (_, index): SingleRun => ({
    id: `saved-${index}`, status: 'done', created_at: `2026-10-${String(13 - index).padStart(2, '0')}T10:30:00`,
    service: 'comfyui', seed: index,
    request: { positive: `image ${index}`, negative: '', service: 'comfyui', settings: {}, preset_id: '' },
    actual: { positive: `final image ${index}`, negative: 'blur', settings: { seed: index } },
    image_url: `/api/image/files/_single/synthetic/file_${index}.png`, path: `_single/synthetic/file_${index}.png`,
  }));
  await publish();
  expect(host.querySelectorAll('.single-history-row')).toHaveLength(6);
  expect(host.querySelector('.single-history-thumb')?.getAttribute('src')).toContain('file_0.png');
  expect(host.querySelector('.single-history-name')?.getAttribute('title')).toBe('file_0.png');
  await click(t('single.next_page'));
  expect(host.querySelectorAll('.single-history-row')).toHaveLength(1);
  await act(async () => { (host.querySelector('.single-history-row') as HTMLButtonElement).click(); });
  expect(positive().value).toBe('Unchanged draft');
  expect(host.querySelector('.single-history-row')?.getAttribute('aria-pressed')).toBe('true');
  const preview = host.querySelector('button.single-canvas') as HTMLButtonElement;
  preview.focus();
  await act(async () => { preview.click(); });
  const dialog = host.querySelector('[role="dialog"]') as HTMLDivElement;
  expect(dialog?.getAttribute('aria-modal')).toBe('true');
  expect(dialog.querySelector('.gallery-detail-image img')?.getAttribute('src')).toContain('file_6.png');
  expect(dialog.textContent).toContain('final image 6');
  expect(dialog.textContent).toContain(t('single.regenerate'));
  expect(dialog.textContent).toContain(t('single.send_tools'));
  await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true })); });
  expect(dialog.contains(document.activeElement)).toBe(true);
  await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true })); });
  expect(document.activeElement).toBe([...dialog.querySelectorAll('summary')].at(-1));
  await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
  expect(host.querySelector('[role="dialog"]')).toBeNull();
  expect(document.activeElement).toBe(preview);
  await act(async () => { preview.click(); });
  const modalTools = [...host.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find(item => item.textContent === t('single.send_tools'))!;
  await act(async () => { modalTools.click(); });
  expect(host.querySelector('[role="dialog"]')).toBeNull();
  expect(openView).toHaveBeenCalledWith('tools');
});

it('replays literal hashes in the saved prompt and does not carry over the current style preset', async () => {
  await edit(positive(), 'Unsaved draft');
  await act(async () => {
    const preset = host.querySelector('.single-field select') as HTMLSelectElement;
    preset.value = 'soft';
    preset.dispatchEvent(new Event('change', { bubbles: true }));
  });
  rows.unshift({ id: 'past', status: 'done', created_at: '2026-10-13', service: 'comfyui', seed: 0,
    request: null, actual: { positive: '#compass, pose', negative: 'text, #caption', settings: { seed: 0 } } });
  await publish();
  await click(t('single.regenerate'));
  expect(rows[0].request).toMatchObject({
    positive: '\\#compass, pose', negative: 'text, \\#caption', preset_id: '', settings: { seed: 0 },
  });
  expect(positive().value).toBe('Unsaved draft');
  expect((host.querySelector('.single-field select') as HTMLSelectElement).selectedOptions[0].textContent)
    .toBe(t('materials.applied_style', { name: 'Soft' }));
});

it('replaces and clears a restored shot without changing direct input', async () => {
  const source = {
    kind: 'composition' as const, id: 'shot:face:side:high', name: 'Saved shot',
    positive: 'portrait, from side, from above', negative: '',
  };
  qc.setQueryData(['image-lib-rules'], { shot_choices: {
    framing: { face: { prompt: 'portrait' }, upper: { prompt: 'upper body' }, cowboy: { prompt: 'cowboy shot' }, full: { prompt: 'full body' } },
    direction: { front: 'straight-on', three_quarter: 'three-quarter view', side: 'from side', back: 'from behind' },
    height: { eye: 'eye level', high: 'from above', low: 'from below' },
  } });
  rows = [{
    id: 'shot-run', status: 'done', created_at: '2026-10-13', service: 'comfyui', seed: 17,
    request: { service: 'comfyui', positive: 'by a window', negative: 'blur', preset_id: '', settings: {}, prompt_sources: [source] },
    actual: { positive: 'by a window, portrait, from side, from above', negative: 'blur', settings: {},
      prompt_sources: [{ kind: 'direct', id: '', name: '', positive: 'by a window', negative: 'blur' }, source] },
  }];
  await publish();
  await click(t('single.restore'));
  expect(positive().value).toBe('by a window');
  const choose = async (key: string) => {
    const input = [...host.querySelectorAll('label')].find(label => label.textContent === t(key))?.querySelector('input');
    expect(input?.type).toBe('radio');
    await act(async () => input!.click());
  };
  expect(host.querySelector('.single-prompts')?.textContent).toContain(source.positive);
  await choose('shot.framing.full');
  expect(host.querySelector('.single-prompts')?.textContent).not.toContain(source.positive);
  expect(host.querySelector('.single-prompts')?.textContent).toContain('full body, from side, from above');
  expect(positive().value).toBe('by a window');
  await choose('shot.mode.auto');
  expect(host.querySelector('.single-prompts')?.textContent).not.toContain('full body, from side, from above');
  expect(positive().value).toBe('by a window');
  expect(negative().value).toBe('blur');
});


it('applies composition, expression and background from a scene without changing direct text', async () => {
  await act(async () => {
    qc.setQueryData(['image-lib', 'expressions', 'synthetic'], {
      cafe: { id: 'cafe', name: 'Cafe smile', folder: 'city', prompt: ['upper body', 'cafe', 'smile'], negative: ['angry', 'street'] },
    });
    qc.setQueryData(['scene-folders', 'synthetic'], [{ id: 'city', name: 'City scenes', scope: 'work' }]);
    await new Promise(resolve => setTimeout(resolve, 0));
  });
  await edit(positive(), 'film grain');
  const option = host.querySelector<HTMLOptionElement>('optgroup[label="City scenes"] option')!;
  expect(option.text).toBe('Cafe smile');
  const picker = option.closest('select')!;
  await act(async () => {
    picker.value = 'cafe';
    picker.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await click(t('materials.apply_expression'));
  expect(positive().value).toBe('film grain');
  await click(t('single.run'));
  expect(post).toHaveBeenCalledWith('/api/works/synthetic/image/single', expect.objectContaining({
    positive: 'film grain',
    prompt_sources: expect.arrayContaining([expect.objectContaining({
      kind: 'expression', id: 'cafe', positive: 'upper body, cafe, smile', negative: 'angry, street',
    })]),
  }));
});

it('filters single scenes by folder and tags and never drops scenes whose folder is unknown or unloaded', async () => {
  await act(async () => {
    qc.setQueryData(['image-lib', 'expressions', 'synthetic'], {
      cafe: { id: 'cafe', name: 'Cafe smile', folder: 'city', prompt: ['cafe', 'coffee'] },
      rain: { id: 'rain', name: 'Rain walk', folder: 'weather', prompt: ['rain', 'umbrella'], group: 'Outdoor' },
      orphan: { id: 'orphan', name: 'Orphan scene', folder: 'missing-folder', prompt: ['rooftop'] },
    });
    qc.setQueryData(['scene-folders', 'synthetic'], [
      { id: 'city', name: 'City scenes', scope: 'work', revision: 'r1' },
      { id: 'weather', name: 'Weather', scope: 'global', revision: 'r2' },
    ]);
    await new Promise(resolve => setTimeout(resolve, 0));
  });
  const materials = host.querySelector('.prompt-materials[aria-label="' + t('materials.title') + '"]')!;
  const sceneSelect = [...materials.querySelectorAll('label')].find(el => el.textContent?.startsWith(t('materials.expression')))!.querySelector('select')!;
  const folderSelect = [...materials.querySelectorAll('label')].find(el => el.textContent?.startsWith(t('scene.folders')))!.querySelector('select')!;
  const search = materials.querySelector<HTMLInputElement>(`input[aria-label="${t('scene.search')}"]`)!;
  const optionValues = () => [...sceneSelect.options].map(option => option.value).filter(Boolean);

  // Unknown folder scene falls back to unfiled instead of disappearing.
  expect(optionValues()).toEqual(['orphan', 'cafe', 'rain']);

  // Filter by unfiled includes the orphan scene.
  await act(async () => {
    folderSelect.value = 'unfiled';
    folderSelect.dispatchEvent(new Event('change', { bubbles: true }));
  });
  expect(optionValues()).toEqual(['orphan']);

  // Reset to all folders and search by legacy group/tag.
  await act(async () => {
    folderSelect.value = '';
    folderSelect.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, 'Outdoor');
    search.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(optionValues()).toEqual(['rain']);

  // Apply the searched scene.
  await act(async () => {
    sceneSelect.value = 'rain';
    sceneSelect.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await click(t('materials.apply_expression'));
  await click(t('single.run'));
  expect(post).toHaveBeenCalledWith('/api/works/synthetic/image/single', expect.objectContaining({
    prompt_sources: expect.arrayContaining([expect.objectContaining({ kind: 'expression', id: 'rain', positive: 'rain, umbrella' })]),
  }));
});

async function setField(input: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

it.each(['ko', 'en'])('matches the count and seed guidance in both single generation entry points in %s', async language => {
  setLanguage(language);
  try {
    for (const workId of ['synthetic', undefined]) {
      await act(async () => root.render(<QueryClientProvider client={qc}>
        <ImageSingle key={workId ?? 'standalone'} workId={workId} openView={openView} />
      </QueryClientProvider>));
      await vi.waitFor(() => expect(positive()).toBeTruthy());
      await edit(positive(), 'quiet lake');
      const subtitle = host.querySelector('.single-heading .faint')!.textContent;
      expect(subtitle).toBe(t(workId ? 'single.subtitle' : 'single.standalone_about'));
      expect(subtitle).toContain(language === 'ko' ? '1~50' : '1–50');
      const count = host.querySelector<HTMLInputElement>(`input[aria-label="${t('single.count')}"]`)!;
      expect([count.min, count.value, count.max]).toEqual(['1', '1', '50']);
      expect(button(t('single.run')).disabled).toBe(false);
      await setField(count, '51');
      expect(host.textContent).toContain(t('single.count_range'));
      await setField(count, '3');
      expect(button(t('single.run_count', { n: 3 })).disabled).toBe(false);
      await setField(host.querySelector<HTMLInputElement>('[data-setting="seed"] input')!, '42');
      expect(host.textContent).toContain(t('single.fixed_seed_warning'));
    }
  } finally {
    setLanguage('ko');
  }
});

it('queues multiple single images, warns on fixed seed, switches batch results, and cancels remaining jobs', async () => {
  await edit(positive(), 'misty harbor');
  const countField = host.querySelector<HTMLInputElement>(`input[aria-label="${t('single.count')}"]`)!;

  // Invalid count disables run and shows range warning.
  await setField(countField, '0');
  expect(host.textContent).toContain(t('single.count_range'));
  expect(button(t('single.run')).disabled).toBe(true);

  await setField(countField, '51');
  expect(host.textContent).toContain(t('single.count_range'));
  expect(button(t('single.run')).disabled).toBe(true);

  // Valid count=3 updates run label and warns when a fixed seed is set.
  await setField(countField, '3');
  expect(host.textContent).not.toContain(t('single.fixed_seed_warning'));
  const seedField = host.querySelector<HTMLInputElement>('[data-setting="seed"] input')!;
  await setField(seedField, '42');
  expect(host.textContent).toContain(t('single.fixed_seed_warning'));
  await setField(seedField, '-1');
  expect(host.textContent).not.toContain(t('single.fixed_seed_warning'));

  vi.mocked(post).mockImplementation(async (url, body) => {
    if (url === '/api/works/synthetic/image/single') {
      const n = (body as { count?: number }).count ?? 1;
      const ids = Array.from({ length: n }, (_, i) => `batch-${i + 1}`);
      const actual = { positive: 'misty harbor', negative: '', settings: { family: 'anima' } };
      const req = { ...actual, service: 'comfyui' as const, preset_id: '' };
      rows = [
        { id: ids[0], status: 'done', created_at: '2026-12-09', service: 'comfyui', seed: 11, path: '_single/synthetic/1.png', image_url: '/img/1.png', request: req, actual },
        { id: ids[1], status: 'running', created_at: '2026-12-09', service: 'comfyui', seed: 22, request: req, actual },
        { id: ids[2], status: 'queued', created_at: '2026-12-09', service: 'comfyui', seed: 33, request: req, actual },
      ];
      return { job_id: ids[0], job_ids: ids, count: n };
    }
    if (url.endsWith('/cancel')) return { ok: true };
    throw new Error('Unexpected POST ' + url);
  });

  await click(t('single.run_count', { n: 3 }));
  expect(post).toHaveBeenCalledWith('/api/works/synthetic/image/single', expect.objectContaining({ count: 3, positive: 'misty harbor' }));
  await vi.waitFor(() => expect(host.textContent).toContain(t('single.batch_progress', { done: 1, total: 3 })));

  // Switch to the second result via batch pill and cancel all remaining active jobs.
  const pills = [...host.querySelectorAll<HTMLButtonElement>('.single-batch-pill')];
  expect(pills).toHaveLength(3);
  await act(async () => pills[1].click());
  expect(pills[1].getAttribute('aria-pressed')).toBe('true');

  const cancelAll = host.querySelector<HTMLButtonElement>('.single-batch-head button')!;
  expect(cancelAll.textContent).toBe(t('single.cancel_all', { n: 2 }));
  await act(async () => cancelAll.click());
  expect(post).toHaveBeenCalledWith('/api/image/jobs/batch-2/cancel');
  expect(post).toHaveBeenCalledWith('/api/image/jobs/batch-3/cancel');
});

async function submitBatch(statuses: SingleRun['status'][], total = statuses.length) {
  await edit(positive(), 'winter lake');
  const field = host.querySelector<HTMLInputElement>(`input[aria-label="${t('single.count')}"]`)!;
  await setField(field, String(total));
  const ids = Array.from({ length: total }, (_, index) => 'batch-' + index);
  vi.mocked(post).mockImplementationOnce(async () => {
    rows = statuses.map((status, i) => ({
      id: ids[i], status, created_at: '2026-12-09', service: 'comfyui', seed: i, request: null,
      actual: { positive: 'winter lake', negative: '', settings: {} },
    }));
    return { job_id: ids[0], job_ids: ids, count: total };
  });
  await click(t('single.run_count', { n: total }));
  await vi.waitFor(() => expect(host.querySelectorAll('.single-batch-pill')).toHaveLength(total));
}

it.each([true, false])('separates finished work from successful results (standalone=%s)', async standalone => {
  if (standalone) await act(async () => root.render(<QueryClientProvider client={qc}><ImageSingle key="solo" openView={openView} /></QueryClientProvider>));
  await submitBatch(['done', 'done', 'done', 'done', 'done', 'done', 'done', 'failed', 'failed', 'cancelled']);
  const summary = () => host.querySelector('.single-batch-head [role="status"]')?.textContent;
  await vi.waitFor(() => expect(summary()).toContain(t('single.batch_finished', { total: 10 })));
  expect(summary()).toContain('성공 7 · 실패 2 · 취소됨 1');
  rows = rows.map(row => ({ ...row, status: 'done' }));
  await act(async () => { await qc.invalidateQueries({ queryKey: ['image-single-runs'] }); });
  await vi.waitFor(() => expect(summary()).toContain('성공 10'));
  expect(summary()).not.toContain('실패');
});

it('keeps unknown and cancelling jobs out of both the processed and cancellable counts', async () => {
  await submitBatch(['done', 'interrupted', 'cancelling', 'running', 'queued'], 6);
  const head = () => host.querySelector('.single-batch-head')!;
  await vi.waitFor(() => expect(head().textContent).toContain(t('single.batch_progress', { done: 2, total: 6 })));
  expect(head().textContent).toContain('성공 1 · 중단됨 1 · 대기 중 1 · 생성 중 1 · 취소 중 1 · 미확인 1');
  expect(head().textContent).toContain(t('single.cancel_all', { n: 2 }));
  expect(host.querySelectorAll('.single-batch-pill:disabled')).toHaveLength(1);
});

it('cycles through failures and retries only confirmed failures in the current batch once', async () => {
  await submitBatch(['done', 'failed', 'running', 'queued', 'interrupted', 'failed', 'cancelled', 'cancelling']);
  rows = rows.map(entry => ({ ...entry, error: entry.status === 'failed' ? 'Error ' + entry.id : undefined }));
  rows.push({ ...rows[1], id: 'unrelated' });
  await publish();
  const view = t('single.next_failure', { n: 2 });
  await click(view);
  expect(host.textContent).toContain('Error batch-1');
  await click(view);
  expect(host.textContent).toContain('Error batch-5');
  const confirmRetry = vi.fn().mockReturnValueOnce(false).mockReturnValue(true);
  vi.stubGlobal('confirm', confirmRetry);
  const retry = t('single.retry_failed', { n: 2 });
  vi.mocked(post).mockClear();
  await click(retry);
  expect(confirmRetry).toHaveBeenCalledWith(t('single.retry_failed_confirm', { n: 2, items: '#2, #6' }));
  expect(post).not.toHaveBeenCalled();
  vi.mocked(post).mockImplementation(async url => {
    const original = rows.find(row => url === `/api/image/jobs/${row.id}/retry`)!;
    const id = 'new-' + original.id;
    rows.unshift({ ...original, id, status: 'queued', error: undefined });
    return { job_id: id };
  });
  await act(async () => { const b = button(retry); b.click(); b.click(); });
  await vi.waitFor(() => expect(host.textContent).not.toContain(view));
  expect(post).toHaveBeenCalledTimes(2);
  expect(post).toHaveBeenCalledWith('/api/image/jobs/batch-1/retry');
  expect(post).toHaveBeenCalledWith('/api/image/jobs/batch-5/retry');
  await vi.waitFor(() => expect(host.querySelector('.single-batch-head')?.textContent).toContain('대기 중 3'));
});

it('preserves accepted retries and leaves unaccepted results available when the queue fills', async () => {
  await submitBatch(['failed', 'done', 'failed', 'failed']);
  vi.stubGlobal('confirm', () => true);
  vi.mocked(post).mockClear().mockImplementationOnce(async () => {
    rows.unshift({ ...rows[0], id: 'retry-one', status: 'queued' });
    return { job_id: 'retry-one' };
  }).mockRejectedValueOnce(new ApiError(400, { key: 'server.queue.too_many', text: 'Queue full', values: { waiting: 5000, adding: 1, limit: 5000 } }));
  await click(t('single.retry_failed', { n: 3 }));
  await vi.waitFor(() => expect(button(t('single.retry_failed', { n: 2 })).disabled).toBe(false));
  expect(post).toHaveBeenCalledTimes(2);
  expect(host.querySelector('.single-review')?.textContent).toContain('3장 중 1장');
  expect(host.querySelector('.single-review')?.textContent).toContain('5000');
  const pills = host.querySelectorAll('.single-batch-pill');
  expect(pills[0].textContent).toContain(t('single.state.queued'));
  expect(pills[2].getAttribute('aria-pressed')).toBe('true');
  expect(pills[3].textContent).toContain(t('single.state.failed'));
});

it('checks the current internet image limit against the failed results before retrying', async () => {
  await submitBatch(['failed', 'failed']);
  rows = rows.map(row => ({ ...row, service: 'novelai' }));
  await publish();
  vi.stubGlobal('confirm', () => true);
  vi.mocked(post).mockClear();
  vi.mocked(get).mockResolvedValueOnce({ ...services, max_images_per_run: 1 });
  await click(t('single.retry_failed', { n: 2 }));
  expect(post).not.toHaveBeenCalled();
  expect(host.textContent).toContain(t('server.image.services.over_limit', { n: 2, limit: 1 }));
});
