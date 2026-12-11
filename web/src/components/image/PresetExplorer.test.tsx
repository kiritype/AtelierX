// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { del, get, post, put } from '../../api';
import { t } from '../../i18n';
import PresetExplorer from './PresetExplorer';
import PresetImport from './PresetImport';
import { PRESET_HANDOFF, SINGLE_PRESET_HANDOFF } from '../../lib/presetHandoff';

vi.mock('../../api', () => ({ get: vi.fn(), post: vi.fn(), put: vi.fn(), del: vi.fn(), ApiError: class extends Error {} }));
const { toast } = vi.hoisted(() => ({ toast: vi.fn() }));
vi.mock('../Toasts', () => ({ useToast: () => toast }));
vi.mock('../Unsaved', () => ({ useUnsaved: vi.fn() }));
let host: HTMLDivElement, root: Root, qc: QueryClient;
let saved = 1234567;
const presets = ['one', 'two'].map(id => ({ id, name: id, service: 'comfyui', family: 'anima',
  tags: [], settings: {}, common: [], artist: { positive: '', negative: '' } }));
const input = () => host.querySelector('input[type="number"]') as HTMLInputElement;
async function edit(value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input(), value);
    input().dispatchEvent(new Event('input', { bubbles: true }));
  });
}
beforeEach(async () => {
  vi.useFakeTimers(); vi.clearAllMocks(); saved = 1234567;
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal('confirm', vi.fn(() => true));
  vi.mocked(get).mockImplementation(async url => url.includes('/settings/') ? { preview_seed: saved } : presets);
  vi.mocked(put).mockImplementation(async (_url, body) => { saved = (body as { preview_seed: number }).preview_seed; return { preview_seed: saved }; });
  vi.mocked(post).mockResolvedValue({ count: 1, seeds: [42] });
  qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  qc.setQueryData(['image-settings', 'presets'], { preview_seed: saved });
  qc.setQueryData(['image-presets'], presets);
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
  await act(async () => root.render(<QueryClientProvider client={qc}><PresetExplorer workId="w" openGenerate={() => {}} /></QueryClientProvider>));
});
afterEach(async () => { await act(async () => root.unmount()); qc.clear(); host.remove(); vi.unstubAllGlobals(); vi.useRealTimers(); });
it.each(['enter', 'blur'])('saves -1 with confirmation on %s', async trigger => {
  await edit('-1');
  await act(async () => input().dispatchEvent(trigger === 'enter'
    ? new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }) : new FocusEvent('focusout', { bubbles: true })));
  expect(confirm).toHaveBeenCalledWith(t('presets.seed_confirm'));
  expect(put).toHaveBeenCalledWith('/api/image/settings/presets', { preview_seed: -1 });
});
it.each([
  ['Saved style', 'Another', 'Saved style'],
  ['Shared', 'Shared', 'Shared (12345678a)'],
  [' ', 'Another', '12345678a'],
])('confirms deletion of the stored preset %s even after an unsaved rename', async (name, other, label) => {
  const first = { ...presets[0], name, id: '12345678a' };
  const second = { ...presets[1], name: other, id: '12345678b' };
  await act(async () => {
    qc.setQueryData(['image-presets'], [first, second]);
    await vi.advanceTimersByTimeAsync(1);
  });
  await act(async () => host.querySelector<HTMLElement>('.explorer-card')!.click());
  const field = host.querySelector<HTMLInputElement>('.explorer-detail input:not([type="number"])')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, 'Unsaved title');
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const remove = [...host.querySelectorAll<HTMLButtonElement>('.explorer-detail button')].find(b => b.textContent === t('common.delete'))!;
  vi.mocked(confirm).mockReturnValueOnce(false);
  await act(async () => remove.click());
  expect(confirm).toHaveBeenCalledWith(t('presets.delete_confirm', { name: label }));
  expect(del).not.toHaveBeenCalled();
  expect(field.value).toBe('Unsaved title');
  vi.mocked(del).mockResolvedValue([second]);
  await act(async () => remove.click());
  expect(del).toHaveBeenCalledExactlyOnceWith('/api/image/presets/' + first.id);
});

it('reports invalid seed instead of silently discarding it', async () => {
  await edit('-2');
  await act(async () => input().dispatchEvent(new FocusEvent('focusout', { bubbles: true })));
  expect(put).not.toHaveBeenCalled();
  expect(toast).toHaveBeenCalledWith({ text: t('presets.seed_invalid'), tone: 'error' });
});
it('distinguishes MOSS in cards, filters, comparison and the package preview', async () => {
  const targets = ['Anima', 'MOSS Beta', 'SDXL·IL', 'NovelAI', 'PixAI'];
  const samples = ['anima', 'moss', 'sdxl', 'novelai', 'pixai'].map((family, i) => ({
    ...presets[0], id: 'test-' + i, name: 'Preset ' + i, family, service: i < 3 ? 'comfyui' : family,
  }));
  await act(async () => {
    qc.setQueryData(['image-presets'], samples);
    await vi.advanceTimersByTimeAsync(1);
  });
  const cards = () => [...host.querySelectorAll('.explorer-card .chip:first-child')].map(el => el.textContent);
  expect(cards()).toEqual(targets);
  const select = host.querySelector<HTMLSelectElement>('.explorer-bar select')!;
  for (const value of ['Anima', 'MOSS Beta', '']) {
    await act(async () => { select.value = value; select.dispatchEvent(new Event('change', { bubbles: true })); });
    expect(cards()).toEqual(value ? [value] : targets);
  }
  for (const box of [...host.querySelectorAll<HTMLInputElement>('.explorer-check')].slice(0, 2)) {
    await act(async () => box.click());
  }
  await act(async () => host.querySelector<HTMLButtonElement>('.explorer-bar button')!.click());
  expect([...host.querySelectorAll('.preset-compare dl')].map(dl => dl.querySelector('dd')?.textContent)).toEqual(targets.slice(0, 2));
  const items = samples.map(p => ({ ...p, missing: [], preview: false, exists: false }));
  await act(async () => root.render(<PresetImport look={{ token: 'preview', checked: true, items }} onDone={() => {}} onClose={() => {}} />));
  expect([...host.querySelectorAll('.gen-patch .chip')].map(el => el.textContent)).toEqual(targets);
  expect(put).not.toHaveBeenCalled();
});

it('shares one concrete random seed across a preview batch', async () => {
  await act(async () => { qc.setQueryData(['image-settings', 'presets'], { preview_seed: -1 }); await vi.advanceTimersByTimeAsync(1); });
  const button = [...host.querySelectorAll('button')].find(b => b.textContent === t('presets.preview_all', { n: 2 }));
  await act(async () => button!.click());
  const calls = vi.mocked(post).mock.calls;
  expect(calls).toHaveLength(2);
  const seed = (calls[0][1] as { seed: number }).seed;
  expect(Number.isInteger(seed)).toBe(true); expect(seed).toBeGreaterThanOrEqual(0); expect(seed).toBeLessThanOrEqual(4294967295);
  expect(calls[1][1]).toEqual({ seed });
});

it('does not open another confirmation when Enter causes blur', async () => {
  await edit('-1');
  vi.mocked(confirm).mockImplementation(() => {
    input().dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    return true;
  });
  await act(async () => input().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(put).toHaveBeenCalledTimes(1);
});
it('keeps the saved seed when confirmation is cancelled', async () => {
  await edit('-1'); vi.mocked(confirm).mockReturnValue(false);
  await act(async () => input().dispatchEvent(new FocusEvent('focusout', { bubbles: true })));
  expect(put).not.toHaveBeenCalled(); expect(input().value).toBe('1234567');
});
it('routes single and batch application separately and allows standalone single generation', async () => {
  sessionStorage.clear();
  const openSingle = vi.fn(), openGenerate = vi.fn();
  const render = async (workId?: string) => act(async () => root.render(<QueryClientProvider client={qc}>
    <PresetExplorer workId={workId} openSingle={openSingle} openGenerate={openGenerate} />
  </QueryClientProvider>));
  await render('w');
  await act(async () => (host.querySelector('.explorer-card') as HTMLElement).click());
  const apply = (key: string) => [...host.querySelectorAll('button')].find(button => button.textContent === t(key))!;
  await act(async () => apply('presets.apply_single').click());
  expect(openSingle).toHaveBeenCalledOnce();
  expect(JSON.parse(sessionStorage.getItem(SINGLE_PRESET_HANDOFF)!)).toEqual({ workId: 'w', presetId: 'one' });
  expect(sessionStorage.getItem(PRESET_HANDOFF)).toBeNull();
  await act(async () => apply('presets.apply_batch').click());
  expect(openGenerate).toHaveBeenCalledOnce();
  expect(sessionStorage.getItem(PRESET_HANDOFF)).toBe('one');
  await render();
  expect(apply('presets.apply_single').disabled).toBe(false);
  await act(async () => apply('presets.apply_single').click());
  expect(openSingle).toHaveBeenCalledTimes(2);
  expect(JSON.parse(sessionStorage.getItem(SINGLE_PRESET_HANDOFF)!)).toEqual({ presetId: 'one' });
  expect(apply('presets.apply_batch').disabled).toBe(true);
});
it('shows names first with IDs to distinguish duplicates and falls back to IDs for blank names', async () => {
  await act(async () => qc.setQueryData(['image-presets'], [
    { ...presets[0], name: 'Shared' },
    { ...presets[1], name: 'Shared' },
    { ...presets[1], id: 'blank', name: ' ' },
  ]));
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  const cards = [...host.querySelectorAll('.explorer-card')];
  expect(cards.map((card) => card.textContent)).toEqual(expect.arrayContaining([
    expect.stringContaining('Sharedone'),
    expect.stringContaining('Sharedtwo'),
    expect.stringContaining('blank'),
  ]));
  await act(async () => (cards[1] as HTMLElement).click());
  expect(host.querySelector('.explorer-detail strong')?.textContent).toBe('Shared');
  expect(host.querySelector('.explorer-detail .faint.mono')?.textContent).toBe('two');
  const nameInput = host.querySelector('.explorer-detail input:not([type="number"])') as HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(nameInput, 'Renamed');
    nameInput.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(host.querySelector('.explorer-detail strong')?.textContent).toBe('Renamed');
  vi.mocked(put).mockImplementation(async (_url, body) => [{ ...body as typeof presets[number] }]);
  await act(async () => ([...host.querySelectorAll('.explorer-detail button')].find(b => b.textContent === t('common.save')) as HTMLButtonElement).click());
  expect(put).toHaveBeenCalledWith('/api/image/presets/two', expect.objectContaining({ id: 'two', name: 'Renamed' }));
});
