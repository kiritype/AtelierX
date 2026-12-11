// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { get, post } from '../../api';
import { t } from '../../i18n';
import { PRESET_HANDOFF } from '../../lib/presetHandoff';
import ImageGenerate, { sendToGenerate } from './ImageGenerate';
import { COMFY_PREVIEW_CATALOG, NOVELAI_PREVIEW_INFO, PIXAI_PREVIEW_INFO } from './singlePreviewSettings';

vi.mock('../../api', async original => ({ ...await original<typeof import('../../api')>(), get: vi.fn(), post: vi.fn() }));

const expressions = {
  shared: { id: 'shared', name: 'Shared smile', rating: 'general', targets: [] },
  anima: { id: 'anima', name: 'Anima smile', rating: 'general', targets: ['anima'] },
  sdxl: { id: 'sdxl', name: 'SDXL smile', rating: 'general', targets: ['sdxl'] },
  moss: { id: 'moss', name: 'MOSS smile', rating: 'general', targets: ['moss'] },
  nai: { id: 'nai', name: 'NAI smile', rating: 'general', targets: ['novelai'] },
  pixai: { id: 'pixai', name: 'PixAI smile', rating: 'general', targets: ['pixai'] },
  naiExtra: { id: 'naiExtra', name: 'NAI extra', rating: 'nai-only', targets: ['novelai'] },
};
const target = (expression_id: string) => ({ character_id: 'c1', outfit_id: 'o1', expression_id });
let host: HTMLDivElement;
let root: Root;
let qc: QueryClient;

beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  localStorage.clear();
  sessionStorage.clear();
  vi.clearAllMocks();
  vi.stubGlobal('confirm', vi.fn(() => true));
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  qc.setQueryData(['image-designs', 'work'], [{ id: 'c1', name: 'Character', path: 'c1.md', has_design: true, outfits: [{ id: 'o1', name: 'Suit' }] }]);
  qc.setQueryData(['image-lib', 'expressions', 'work'], expressions);
  qc.setQueryData(['image-lib', 'common', 'work'], {});
  qc.setQueryData(['image-lib', 'compositions', 'work'], {});
  qc.setQueryData(['scene-folders', 'work'], []);
  qc.setQueryData(['image-lib-rules'], { ratings: [{ id: 'general', name: 'General' }, { id: 'nai-only', name: 'NAI group' }], slots: [] });
  qc.setQueryData(['image-presets'], [{ id: 'nai-preset', name: 'NAI style', service: 'novelai', family: 'novelai', tags: [], settings: {}, common: [], artist: { positive: '', negative: '' } }]);
  qc.setQueryData(['review-settings'], { enabled: false });
  qc.setQueryData(['image-services'], { services: ['novelai', 'pixai'].map(id => ({ id, name: id === 'novelai' ? 'NovelAI' : 'PixAI', supported: true, connected: true })) });
  qc.setQueryData(['image-catalog'], COMFY_PREVIEW_CATALOG);
  qc.setQueryData(['image-service-info', 'novelai'], NOVELAI_PREVIEW_INFO);
  qc.setQueryData(['image-service-account', 'novelai'], { active: false, opus: false });
  qc.setQueryData(['image-service-info', 'pixai'], PIXAI_PREVIEW_INFO);
  vi.mocked(get).mockRejectedValue(new Error('Unexpected uncached request'));
  vi.mocked(post).mockImplementation(async (url, body) => url.endsWith('/compose') ? [] : { count: (body as { targets: unknown[] }).targets.length });
});

afterEach(async () => {
  await act(async () => root.unmount());
  qc.clear();
  host.remove();
  localStorage.clear();
  sessionStorage.clear();
  vi.unstubAllGlobals();
});

async function render() {
  await act(async () => root.render(<QueryClientProvider client={qc}><ImageGenerate workId="work" openQueue={() => {}} openItem={() => {}} /></QueryClientProvider>));
}
const button = (name: string) => [...host.querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent === name)!;
async function click(element: HTMLElement) {
  expect(element).toBeTruthy();
  await act(async () => element.click());
}
const shown = () => [...host.querySelectorAll('.image-gen-pick label')].filter(label => label.querySelector('input[type="checkbox"]')).map(label => label.textContent);
const box = (label: string) => [...host.querySelectorAll('label')].find(el => el.textContent === label)!.querySelector<HTMLInputElement>('input')!;
function expectTotal(n: number) {
  expect(host.querySelector('footer')!.textContent).toContain(t('gen.bar_total', { targets: n, count: 1, n }));
}
async function expectRequest(expressionIds: string[], action = 'gen.preview') {
  await click(button(t(action)));
  const request = vi.mocked(post).mock.lastCall?.[1] as { targets: ReturnType<typeof target>[] };
  expect(request.targets).toEqual(expressionIds.map(target));
}

it('counts selected scenes hidden by folder and search only when they are still submitted', async () => {
  qc.setQueryData(['scene-folders', 'work'], [{ id: 'cafe', name: 'Cafe', scope: 'work' }]);
  qc.setQueryData(['image-lib', 'expressions', 'work'], {
    ...expressions, shared: { ...expressions.shared, folder: 'cafe' }, nai: { ...expressions.nai, folder: 'cafe' },
  });
  await render();
  const folder = host.querySelector<HTMLOptionElement>('option[value="cafe"]')!.closest('select')!;
  const search = host.querySelector<HTMLInputElement>('.image-gen-pick input[type=search]')!;
  const chooseFolder = (id: string) => act(async () => {
    folder.value = id;
    folder.dispatchEvent(new Event('change', { bubbles: true }));
  });
  const query = (value: string) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, value);
    search.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const expectHidden = (n: number) => {
    const message = host.querySelector('.image-gen-pick p[role=status]');
    if (n) expect(message?.textContent).toBe(t('gen.hidden_scenes', { n }));
    else expect(message).toBeNull();
  };
  await click(host.querySelector<HTMLInputElement>(`input[aria-label="${t('gen.table.all')}"]`)!);
  await click(box(t('scene.select_shown')));
  expectHidden(0);
  await chooseFolder('cafe');
  expectHidden(1);
  expectTotal(2);
  await query('no matches');
  expectHidden(2);
  await expectRequest(['shared', 'anima']);
  await query('');
  await click(box(t('scene.select_folder')));
  expectHidden(1);
  expectTotal(1);
  await expectRequest(['anima'], 'gen.enqueue');
  await click(button('NovelAI'));
  expectHidden(0);
  expectTotal(0);
  await click(box(t('scene.select_folder')));
  await query('NAI');
  expectHidden(1);
  expectTotal(2);
  await click(box(t('scene.select_shown')));
  expectHidden(1);
  expectTotal(1);
  await expectRequest(['shared'], 'gen.enqueue');
  await chooseFolder('');
  await query('');
  expectHidden(0);
  await click(button('ComfyUI'));
  expectHidden(0);
  expectTotal(2);
  await expectRequest(['anima', 'shared']);
});

it('includes scenes pointing to a missing folder in the unfiled count and batch request', async () => {
  qc.setQueryData(['scene-folders', 'work'], [{ id: 'known', name: 'Known', scope: 'work' }]);
  qc.setQueryData(['image-lib', 'expressions', 'work'], {
    shared: { ...expressions.shared, folder: 'deleted-folder' },
    anima: { ...expressions.anima, folder: 'known' },
    loose: { ...expressions.shared, id: 'loose', name: 'Loose' },
  });
  await render();
  const option = host.querySelector<HTMLOptionElement>('option[value="unfiled"]')!;
  expect(option.textContent).toContain('(2)');
  const select = option.closest('select')!;
  await act(async () => {
    select.value = 'unfiled';
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  expect(shown()).toEqual([t('scene.select_folder'), 'Shared smile', 'Loose']);
  await click(host.querySelector<HTMLInputElement>(`input[aria-label="${t('gen.table.all')}"]`)!);
  await click(box(t('scene.select_folder')));
  await expectRequest(['shared', 'loose'], 'gen.enqueue');
});

async function changeNumber(input: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

it('rejects invalid counts before confirming an internet request and submits both boundaries', async () => {
  await render();
  await click(button('NovelAI'));
  await click(host.querySelector<HTMLInputElement>(`input[aria-label="${t('gen.table.all')}"]`)!);
  await click(box(t('scene.select_shown')));
  const count = box(t('gen.count'));
  const enqueue = button(t('gen.enqueue'));
  for (const value of ['', '0', '1.5', '51', '-1']) {
    await changeNumber(count, value);
    expect(count.value).toBe(value);
    expect(count.getAttribute('aria-invalid')).toBe('true');
    expect(host.querySelector('footer [role=alert]')?.textContent).toBe(t('gen.count_range'));
    expect(host.querySelector('footer strong')).toBeNull();
    expect(enqueue.disabled).toBe(true);
    await click(enqueue);
  }
  expect(confirm).not.toHaveBeenCalled();
  expect(post).not.toHaveBeenCalled();
  for (const value of [1, 50]) {
    await changeNumber(count, String(value));
    expect(enqueue.disabled).toBe(false);
    expect(host.querySelector('footer [role=alert]')).toBeNull();
    expect(host.textContent).toContain(t('gen.bar_total', { targets: 3, count: value, n: 3 * value }));
    await click(enqueue);
    expect(confirm).toHaveBeenLastCalledWith(t('gen.confirm_internet', { n: 3 * value, service: 'NovelAI' }));
    expect(post).toHaveBeenLastCalledWith('/api/works/work/image/jobs', expect.objectContaining({ count: value }));
  }
});

it('warns only when multiple copies use a fixed seed from the active service', async () => {
  sendToGenerate([target('shared')]);
  await render();
  const count = box(t('gen.count'));
  const warning = t('gen.fixed_seed_warning');
  await changeNumber(box(t('gen.seed')), '0');
  expect(host.textContent).not.toContain(warning);
  await changeNumber(count, '2');
  expect(host.textContent).toContain(warning);
  await click(button('NovelAI'));
  expect(host.textContent).not.toContain(warning);
  await changeNumber(box(t('nai.seed')), '42');
  expect(host.textContent).toContain(warning);
  await click(button('PixAI'));
  expect(host.textContent).not.toContain(warning);
  await click(button('ComfyUI'));
  expect(host.textContent).toContain(warning);
  await changeNumber(box(t('gen.seed')), '-1');
  expect(host.textContent).not.toContain(warning);
  await click(button('NovelAI'));
  await click(button(t('gen.enqueue')));
  expect(post).toHaveBeenLastCalledWith('/api/works/work/image/jobs', expect.objectContaining({
    count: 2, service: 'novelai', settings: expect.objectContaining({ seed: 42 }),
  }));
});

it('restores target defaults after switching from an explicit common preset to an empty one', async () => {
  const base = { service: 'novelai', family: 'novelai', tags: [], settings: {}, artist: { positive: '', negative: '' } };
  qc.setQueryData(['image-presets'], [
    { ...base, id: 'custom', name: 'Custom', common: ['special'] },
    { ...base, id: 'defaults', name: 'Defaults', common: [] },
  ]);
  qc.setQueryData(['image-lib', 'common', 'work'], {
    regular: { id: 'regular', name: 'Regular', targets: ['novelai'], default: true },
    special: { id: 'special', name: 'Special', targets: [], default: false },
    comfy: { id: 'comfy', name: 'Comfy only', targets: ['anima'], default: true },
  });
  sendToGenerate([target('shared')]);
  await render();
  const usePreset = (id: string) => act(async () => {
    window.dispatchEvent(new CustomEvent(PRESET_HANDOFF, { detail: id }));
  });
  const expectCommons = async (action: string, ids: string[]) => {
    await click(button(t(action)));
    expect(vi.mocked(post).mock.lastCall?.[1]).toMatchObject({ common_ids: ids });
  };
  await usePreset('custom');
  await expectCommons('gen.preview', ['special']);
  await usePreset('defaults');
  await expectCommons('gen.preview', ['regular']);
  await click(box('Regular'));
  await expectCommons('gen.preview', []);
  await click(box('Regular'));
  await expectCommons('gen.enqueue', ['regular']);
});

it('filters expressions and select-all by service, retaining shared and previous selections', async () => {
  await render();
  expect(shown()).toEqual([t('scene.select_shown'), 'Shared smile', 'Anima smile']);
  expect(host.textContent).not.toContain('General');
  expect(host.textContent).not.toContain('NAI group');
  await click(host.querySelector<HTMLInputElement>(`input[aria-label="${t('gen.table.all')}"]`)!);
  await click(box(t('scene.select_shown')));
  expectTotal(2);
  await expectRequest(['shared', 'anima'], 'gen.enqueue');

  await click(button('NovelAI'));
  expect(shown()).toEqual([t('scene.select_shown'), 'Shared smile', 'NAI smile', 'NAI extra']);
  expectTotal(1);
  await click(box(t('scene.select_shown')));
  expectTotal(3);
  await expectRequest(['shared', 'nai', 'naiExtra']);

  await click(button('PixAI'));
  expect(shown()).toEqual([t('scene.select_shown'), 'Shared smile', 'PixAI smile']);
  expectTotal(1);
  await expectRequest(['shared'], 'gen.enqueue');

  await click(button('ComfyUI'));
  expect(box('Anima smile').checked).toBe(true);
  expectTotal(2);
  await expectRequest(['shared', 'anima']);
});

it('updates expression visibility and requests when the ComfyUI model family changes', async () => {
  await render();
  await click(host.querySelector<HTMLInputElement>(`input[aria-label="${t('gen.table.all')}"]`)!);
  await click(box('Anima smile'));
  await click(button('SDXL·IL'));
  expect(shown()).toEqual([t('scene.select_shown'), 'Shared smile', 'SDXL smile']);
  expectTotal(0);
  expect(button(t('gen.preview')).disabled).toBe(true);
  expect(button(t('gen.enqueue')).disabled).toBe(true);
  await click(box('SDXL smile'));
  await expectRequest(['sdxl']);
  await click(button('MOSS Beta'));
  expect(shown()).toEqual([t('scene.select_shown'), 'Shared smile', 'MOSS smile']);
  expectTotal(0);
  await click(box('MOSS smile'));
  await expectRequest(['moss']);
});

it('summarizes only the board combinations in the preview and submission, then restores manual picks', async () => {
  await render();
  const expectSummary = (chars: number, outfits: number, exprs: number, total: number) => {
    expect(host.querySelector('footer')!.textContent).toContain(t('gen.bar_summary', { chars, outfits, exprs }));
    expectTotal(total);
  };
  const board = [
    target('shared'), target('anima'),
    { ...target('shared'), character_id: 'c2' },
    { ...target('anima'), character_id: 'c2', outfit_id: 'o2' },
    { ...target('nai'), character_id: 'c3' },
  ];
  await act(async () => sendToGenerate(board));
  expectSummary(2, 3, 2, 4);
  expect(host.textContent).toContain(t('gen.handed_expressions_excluded', { n: 1 }));
  await click(button(t('gen.preview')));
  expect(post).toHaveBeenLastCalledWith('/api/works/work/image/compose', expect.objectContaining({ targets: board.slice(0, 4) }));
  await click(button(t('gen.handed_clear')));
  expectSummary(0, 0, 0, 0);
  await click(host.querySelector<HTMLInputElement>(`input[aria-label="${t('gen.table.all')}"]`)!);
  await click(box('Shared smile'));
  expectSummary(1, 1, 1, 1);
  await act(async () => sendToGenerate(board));
  expectSummary(2, 3, 2, 4);
  await click(button('SDXL·IL'));
  expectSummary(2, 2, 1, 2);
  expect(host.textContent).toContain(t('gen.handed_expressions_excluded', { n: 3 }));
  await click(button('NovelAI'));
  expectSummary(3, 3, 2, 3);
  expect(host.textContent).toContain(t('gen.handed_expressions_excluded', { n: 2 }));
  const targets = [board[0], board[2], board[4]];
  await click(button(t('gen.preview')));
  expect(post).toHaveBeenLastCalledWith('/api/works/work/image/compose', expect.objectContaining({ targets }));
  await click(button(t('gen.enqueue')));
  expect(post).toHaveBeenLastCalledWith('/api/works/work/image/jobs', expect.objectContaining({ targets, count: 1 }));
  expectSummary(1, 1, 1, 1);
});

it('removes the manual scene controls in board mode and restores filtered selections on return', async () => {
  qc.setQueryData(['scene-folders', 'work'], [{ id: 'cafe', name: 'Cafe', scope: 'work' }]);
  qc.setQueryData(['image-lib', 'expressions', 'work'], {
    ...expressions, shared: { ...expressions.shared, folder: 'cafe' },
  });
  await render();
  await click(host.querySelector<HTMLInputElement>(`input[aria-label="${t('gen.table.all')}"]`)!);
  await click(box(t('scene.select_shown')));
  const folder = () => host.querySelector<HTMLOptionElement>('option[value="cafe"]')?.closest('select');
  const search = () => host.querySelector<HTMLInputElement>('.image-gen-pick input[type=search]');
  await act(async () => {
    folder()!.value = 'cafe';
    folder()!.dispatchEvent(new Event('change', { bubbles: true }));
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search(), 'Shared');
    search()!.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expectTotal(2);
  await act(async () => sendToGenerate([target('anima')]));
  expect(search()).toBeNull();
  expect(folder()).toBeUndefined();
  expect(shown()).toEqual([]);
  await expectRequest(['anima']);
  await click(button(t('gen.handed_clear')));
  expect(folder()?.value).toBe('cafe');
  expect(search()?.value).toBe('Shared');
  expect(box('Shared smile').checked).toBe(true);
  await expectRequest(['shared', 'anima']);
});

it('filters board combinations after library loading and after a preset changes the service', async () => {
  qc.removeQueries({ queryKey: ['image-lib', 'expressions', 'work'] });
  let resolveExpressions!: (value: typeof expressions) => void;
  vi.mocked(get).mockImplementation(() => new Promise(resolve => { resolveExpressions = resolve; }));
  sendToGenerate(['shared', 'nai', 'missing'].map(target));
  await render();
  expectTotal(0);
  expect(button(t('gen.enqueue')).disabled).toBe(true);
  await act(async () => { resolveExpressions(expressions); });
  await vi.waitFor(() => expect(button(t('gen.preview')).disabled).toBe(false));
  expect(host.querySelector('.handed-targets')!.textContent).toContain(t('gen.handed', { n: 1 }));
  expect(host.querySelector('.handed-targets')!.textContent).toContain(t('gen.handed_expressions_excluded', { n: 2 }));
  await expectRequest(['shared']);

  await act(async () => window.dispatchEvent(new CustomEvent(PRESET_HANDOFF, { detail: 'nai-preset' })));
  expect(host.querySelector('.handed-targets')!.textContent).toContain(t('gen.handed', { n: 2 }));
  expectTotal(2);
  await expectRequest(['shared', 'nai'], 'gen.enqueue');
});

it('rechecks selected expressions when their library targets change', async () => {
  await render();
  await click(host.querySelector<HTMLInputElement>(`input[aria-label="${t('gen.table.all')}"]`)!);
  await click(box(t('scene.select_shown')));
  await act(async () => {
    qc.setQueryData(['image-lib', 'expressions', 'work'], { ...expressions, anima: { ...expressions.anima, targets: ['novelai'] } });
  });
  await vi.waitFor(() => expect(shown()).not.toContain('Anima smile'));
  expectTotal(1);
  await expectRequest(['shared'], 'gen.enqueue');
});
