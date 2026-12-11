// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ApiError, del, get, post, put } from '../../api';
import { t } from '../../i18n';
import { UnsavedRegistry } from '../../lib/unsaved';
import { TabScope } from '../Unsaved';
import ImageLibrary from './ImageLibrary';

vi.mock('../../api', async (original) => ({ ...await original<typeof import('../../api')>(), get: vi.fn(), post: vi.fn(), put: vi.fn(), del: vi.fn() }));
vi.mock('../TagInput', () => ({
  default: ({ values, onChange, disabled }: { values: string[]; onChange: (tags: string[]) => void; disabled?: boolean }) => (
    <div data-tag-values={values.join(', ')}><button type="button" disabled={disabled} onClick={() => onChange([...values, 'new detail'])}>Add tag</button></div>
  ),
}));
const { pushToast } = vi.hoisted(() => ({ pushToast: vi.fn() }));
vi.mock('../Toasts', () => ({ useToast: () => pushToast }));

let host: HTMLDivElement;
let root: Root;
let qc: QueryClient;
let registry: UnsavedRegistry;
const initial = { id: 'one', name: 'Original', prompt: [], negative: [], scope: 'work', revision: 'old' };
const latest = { ...initial, name: 'Remote change', revision: 'new' };
const key = ['image-lib', 'expressions', 'work'];
const advance = () => act(async () => { await vi.advanceTimersByTimeAsync(1); });
const name = () => host.querySelector('.image-lib-edit label input') as HTMLInputElement;
const serviceSelect = () => host.querySelector<HTMLSelectElement>('.image-lib-list select.grow')!;
const libraryRows = () => [...host.querySelectorAll<HTMLElement>('.image-lib-list .list-row')];
const rowIds = () => libraryRows().map((row) => row.querySelector<HTMLElement>('span[title]')!.title).sort();
async function click(label: string) {
  const button = [...host.querySelectorAll('button')].find((el) => el.textContent?.trim() === label);
  expect(button).toBeTruthy();
  await act(async () => button!.click());
  await advance();
}
async function changeInput(input: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const edit = (value: string) => changeInput(name(), value);
const chooseService = (service: string) => act(async () => {
  const select = serviceSelect();
  select.value = service;
  select.dispatchEvent(new Event('change', { bubbles: true }));
});

beforeEach(async () => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  qc.setQueryData(key, { one: initial });
  qc.setQueryData(['scene-folders', 'work'], []);
  qc.setQueryData(['image-lib-rules'], { slots: [], ratings: [], targets: [] });
  qc.setQueryData(['image-lib', 'compositions', 'work'], {});
  vi.mocked(get).mockResolvedValue({ one: latest });
  vi.mocked(put).mockRejectedValue(new ApiError(409, { key: 'server.save.stale', text: 'Stale' }));
  registry = new UnsavedRegistry();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(
    <QueryClientProvider client={qc}>
      <TabScope registry={registry} tab="library"><ImageLibrary workId="work" /></TabScope>
    </QueryClientProvider>,
  ));
  await act(async () => (host.querySelector('.list-row') as HTMLElement).click());
});

afterEach(async () => {
  await act(async () => root.unmount());
  qc.clear();
  host.remove();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('shows names first and keeps the UUID in the hover hint and uses names in the list', async () => {
  await act(async () => qc.setQueryData(key, {
    one: initial,
    two: { ...initial, id: 'two', scope: 'global' },
    three: { ...initial, id: 'three', name: ' ', scope: 'work' },
  }));
  await advance();
  const rows = [...host.querySelectorAll('.image-lib-list .list-row')];
  expect(rows).toHaveLength(3);
  expect(rows[0].textContent).toContain('Original');
  expect(rows[0].querySelector('button[aria-current="true"]')).toBeTruthy();
  expect(host.querySelector('.image-lib-kinds button[aria-current="location"]')?.textContent).toBe(t('lib.kind.expressions'));
  expect(rows[0].textContent).not.toContain('one');
  expect(rows[0].querySelector('[title=one]')).toBeTruthy();
  expect(rows[1].textContent).not.toContain('two');
  expect(rows[1].querySelector('[title=two]')).toBeTruthy();
  expect(rows[1].textContent).toContain(t('lib.scope.global'));
  expect(rows[2].textContent).not.toContain('three');
  expect(rows[2].querySelector('[title=three]')).toBeTruthy();
  await act(async () => rows[1].querySelector('button')!.click());
  expect(rows[0].querySelector('button[aria-current]')).toBeNull();
  expect(rows[1].querySelector('button[aria-current="true"]')).toBeTruthy();
  expect(host.querySelector('.image-lib-edit strong')?.textContent).toBe('Original');
  expect(host.querySelector('.image-lib-edit [title=two]')).toBeTruthy();
  expect(name().value).toBe('Original');
});

it('combines service and text filters across shared, multi-target, global and work items', async () => {
  const item = (id: string, targets: string[], scope = 'work', group = '') => ({
    ...initial, id, name: id, targets, scope, group,
  });
  await act(async () => qc.setQueryData(key, {
    one: initial,
    shared: item('shared', [], 'global'),
    anima: item('anima', ['anima']),
    sdxl: item('sdxl', ['sdxl'], 'global'),
    moss: item('moss', ['moss'], 'work', 'Portraits'),
    novelai: item('novelai', ['novelai'], 'global', 'Portraits'),
    pixai: item('pixai', ['pixai']),
    both: item('both', ['novelai', 'sdxl']),
    custom: item('custom', ['other']),
  }));
  await advance();
  expect(serviceSelect().value).toBe('');
  expect(rowIds()).toEqual(['anima', 'both', 'custom', 'moss', 'novelai', 'one', 'pixai', 'sdxl', 'shared']);
  await chooseService('novelai');
  expect(rowIds()).toEqual(['both', 'novelai', 'one', 'shared']);
  expect(libraryRows().find((row) => row.textContent?.includes('shared'))?.textContent).toContain(t('lib.all_services'));
  expect(libraryRows().find((row) => row.textContent?.includes('shared'))?.textContent).toContain(t('lib.scope.global'));
  await chooseService('comfyui');
  expect(rowIds()).toEqual(['anima', 'both', 'moss', 'one', 'sdxl', 'shared']);
  await chooseService('pixai');
  expect(rowIds()).toEqual(['one', 'pixai', 'shared']);

  const search = host.querySelector<HTMLInputElement>('.image-lib-list input.grow')!;
  await changeInput(search, 'PORTRAITS');
  expect(rowIds()).toEqual([]);
  await chooseService('comfyui');
  expect(rowIds()).toEqual(['moss']);
  await chooseService('novelai');
  expect(rowIds()).toEqual(['novelai']);
  await chooseService('');
  expect(rowIds()).toEqual(['moss', 'novelai']);
  await changeInput(search, 'custom');
  expect(rowIds()).toEqual(['custom']);
});

it('keeps a hidden editor dirty and uses the existing discard confirmation when changing items or kinds', async () => {
  const scoped = { ...initial, id: 'scoped', name: 'For NovelAI', targets: ['novelai'] };
  const comp = { ...initial, id: 'composition', name: 'Comfy composition', targets: ['sdxl'] };
  await act(async () => {
    qc.setQueryData(key, { one: initial, scoped });
    qc.setQueryData(['image-lib', 'compositions', 'work'], { composition: comp, scoped });
  });
  await advance();
  await act(async () => libraryRows().find((row) => row.textContent?.includes(scoped.name))!.click());
  await edit('Still editing');
  const confirm = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true);
  vi.stubGlobal('confirm', confirm);
  await chooseService('comfyui');
  expect(rowIds()).toEqual(['one']);
  expect(confirm).not.toHaveBeenCalled();
  expect(registry.dirty('library')).toBe(true);
  expect(name().value).toBe('Still editing');
  expect(put).not.toHaveBeenCalled();

  await act(async () => libraryRows()[0].click());
  expect(confirm).toHaveBeenLastCalledWith(t('lib.discard_confirm'));
  expect(name().value).toBe('Still editing');
  const kind = [...host.querySelectorAll<HTMLElement>('.image-lib-kinds .tree-row')]
    .find((row) => row.textContent?.trim() === t('lib.kind.compositions'))!;
  await act(async () => kind.click());
  expect(confirm).toHaveBeenCalledTimes(2);
  expect(serviceSelect().value).toBe('comfyui');
  expect(rowIds()).toEqual(['composition']);
  expect(registry.dirty('library')).toBe(false);
});

it('preserves actual editor input, dirty state and stale revision after a rejected save', async () => {
  await edit('My unsaved input');
  await click(t('common.save'));
  expect(qc.getQueryData(key)).toEqual({ one: latest });
  expect(name().value).toBe('My unsaved input');
  expect(registry.dirty('library')).toBe(true);
  await click(t('common.save'));
  expect(put).toHaveBeenLastCalledWith(expect.any(String), expect.objectContaining({ revision: 'old', item: expect.objectContaining({ name: 'My unsaved input' }) }));
  expect(name().value).toBe('My unsaved input');
});

it('requires explicit discard approval before reopening the latest version', async () => {
  await edit('My unsaved input');
  await click(t('common.save'));
  const confirm = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true);
  vi.stubGlobal('confirm', confirm);
  await click(t('lib.reload_conflict'));
  expect(confirm).toHaveBeenCalledWith(t('lib.discard_confirm'));
  expect(name().value).toBe('My unsaved input');
  expect(registry.dirty('library')).toBe(true);
  await click(t('lib.reload_conflict'));
  expect(name().value).toBe('Remote change');
  expect(registry.dirty('library')).toBe(false);
  await edit('New edit');
  await click(t('common.save'));
  expect(put).toHaveBeenLastCalledWith(expect.any(String), expect.objectContaining({ revision: 'new' }));
});


it('selects a requested expression without discarding an unsaved edit automatically', async () => {
  const target = { ...initial, id: 'two', name: 'Target' };
  await act(async () => qc.setQueryData(key, { one: initial, two: target }));
  await advance();
  await edit('My local change');
  const confirm = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true);
  vi.stubGlobal('confirm', confirm);
  const openExpression = async () => {
    await act(async () => root.render(<QueryClientProvider client={qc}>
      <TabScope registry={registry} tab="library"><ImageLibrary workId="work" expressionRequest={{ id: 'two' }} /></TabScope>
    </QueryClientProvider>));
    await advance();
  };
  await openExpression();
  expect(name().value).toBe('My local change');
  await openExpression();
  expect(name().value).toBe('Target');
  expect(confirm).toHaveBeenCalledTimes(2);
});

it('lists both missing folder references and unassigned scenes under the unfiled count', async () => {
  await act(async () => {
    qc.setQueryData(['scene-folders', 'work'], [{ id: 'known', name: 'Known', scope: 'work' }]);
    qc.setQueryData(key, {
      one: initial,
      orphan: { ...initial, id: 'orphan', folder: 'deleted-folder' },
      filed: { ...initial, id: 'filed', folder: 'known' },
    });
  });
  await advance();
  const unfiled = [...host.querySelectorAll<HTMLButtonElement>('.scene-tree-panel .scene-folder-row')]
    .find((row) => row.textContent?.startsWith(t('scene.unfiled')))!;
  expect(unfiled.textContent).toContain('2');
  await act(async () => unfiled.click());
  expect(rowIds()).toEqual(['one', 'orphan']);
});

it('finds scenes by background tag and moves checked scenes between populated folders', async () => {
  const folders = [
    { id: 'first', name: 'My collection 1', scope: 'work', revision: 'first-revision' },
    { id: 'second', name: 'My collection 2', scope: 'work', revision: 'second-revision' },
  ];
  const scenes = Object.fromEntries(Array.from({ length: 150 }, (_, i) => {
    const id = 'scene-' + i;
    return [id, { ...initial, id, name: 'Scene ' + i, folder: i < 100 ? 'first' : 'second',
      prompt: i < 2 ? ['rooftop'] : ['cafe'] }];
  }));
  const result = { one: initial, ...scenes, 'scene-0': { ...scenes['scene-0'], folder: 'second' },
    'scene-1': { ...scenes['scene-1'], folder: 'second' } };
  await act(async () => {
    qc.setQueryData(key, { one: initial, ...scenes });
    qc.setQueryData(['scene-folders', 'work'], folders);
  });
  await advance();
  const folderButtons = () => [...host.querySelectorAll<HTMLButtonElement>('.scene-tree-panel .scene-folder-row')];
  const folderButton = (label: string) => folderButtons().find((button) => button.textContent?.startsWith(label))!;
  expect(folderButton('My collection 1').textContent).toContain('100');
  expect(folderButton('My collection 2').textContent).toContain('50');
  const toggleWork = () => [...host.querySelectorAll<HTMLButtonElement>('.scene-tree-scope')]
    .find((button) => button.textContent?.endsWith(t('scene.scope_work')))!;
  await act(async () => toggleWork().click());
  expect(folderButton('My collection 1')).toBeUndefined();
  await act(async () => toggleWork().click());
  await act(async () => folderButton('My collection 1').click());
  expect(folderButton('My collection 1').getAttribute('aria-current')).toBe('location');
  expect(host.querySelectorAll('.image-lib-list .list-row')).toHaveLength(100);
  await act(async () => libraryRows()[0].click());
  expect(name().value).toBe('Scene 0');
  const search = host.querySelector<HTMLInputElement>('.image-lib-list input[placeholder]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, 'rooftop');
    search.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const checks = host.querySelectorAll<HTMLInputElement>('.image-lib-list .list-row input');
  expect(checks).toHaveLength(2);
  for (const check of checks) await act(async () => check.click());
  await changeInput(search, 'Scene 0');
  expect(libraryRows()).toHaveLength(1);
  expect(host.querySelector('.scene-selection')?.textContent).toContain(t('scene.selected_hidden', { n: 1 }));
  const destination = host.querySelectorAll<HTMLSelectElement>('.image-lib-list select')[1];
  await act(async () => {
    destination.value = 'second';
    destination.dispatchEvent(new Event('change', { bubbles: true }));
  });
  vi.mocked(put).mockResolvedValueOnce(result);
  await click(t('scene.move', { n: 2 }));
  expect(put).toHaveBeenLastCalledWith('/api/image/scene-folders/move', {
    work: 'work', scope: 'work', folder: 'second', revisions: { 'scene-0': 'old', 'scene-1': 'old' },
  });
  expect(folderButton('My collection 1').textContent).toContain('98');
  expect(folderButton('My collection 2').textContent).toContain('52');
  expect(host.querySelector('.image-lib-edit strong')).toBeNull();
});


it('shows existing scene tags in one field and saves one prompt without a composition reference', async () => {
  const legacy = { ...initial, id: 'legacy', name: 'Cafe', composition: 'cafe', prompt: ['smile'], negative: ['tears'], code: '001' };
  await act(async () => {
    qc.setQueryData(key, { one: initial, legacy });
    qc.setQueryData(['image-lib', 'compositions', 'work'], {
      cafe: { id: 'cafe', prompt: ['upper body', 'cafe'], negative: ['outdoors'], suggest_slots: ['top'] },
    });
  });
  await advance();
  await act(async () => libraryRows().find((row) => row.textContent?.includes('Cafe'))!.click());
  const inputs = [...host.querySelectorAll<HTMLElement>('.image-lib-edit [data-tag-values]')];
  expect(inputs.map((el) => el.dataset.tagValues)).toEqual(['upper body, cafe, smile', 'tears, outdoors']);
  await act(async () => inputs[0].querySelector('button')!.click());
  vi.mocked(put).mockResolvedValueOnce({ legacy });
  await click(t('common.save'));
  expect(put).toHaveBeenLastCalledWith('/api/image/library/expressions/legacy', expect.objectContaining({
    item: expect.objectContaining({
      prompt: ['upper body', 'cafe', 'smile', 'new detail'], negative: ['tears', 'outdoors'],
      composition: undefined, code: '001', suggest_slots: ['top'],
    }),
  }));
});


it('opens a new scene directly in the editor and requires an inline name', async () => {
  await click(t('scene.new'));
  const save = [...host.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent === t('common.save'))!;
  expect(save.disabled).toBe(true);
  expect(document.activeElement).toBe(name());
  await edit('New scene');
  expect(save.disabled).toBe(false);
});


it('reports linked assets before deletion and restores the original UUID and code on undo', async () => {
  const scene = { ...initial, id: 'cafe', name: 'Cafe', code: '420' };
  await act(async () => {
    qc.setQueryData(key, { one: initial, cafe: scene });
    qc.setQueryData(['scene-delete-usage', 'work', 'cafe'], { expressions: [{ id: 'cafe', count: 2 }] });
  });
  await advance();
  await act(async () => libraryRows().find((row) => row.textContent?.includes('Cafe'))!.click());
  await click(t('common.delete'));
  expect(host.querySelector('.dialog')?.textContent).toContain(t('scene.linked_images', { n: 2 }));
  expect(host.querySelector('.dialog')?.textContent).toContain(t('scene.linked_code', { code: '420' }));
  vi.mocked(del).mockResolvedValueOnce({ one: initial });
  await act(async () => host.querySelector<HTMLButtonElement>('.dialog .danger')!.click());
  await advance();
  expect(qc.getQueryData(key)).toEqual({ one: initial });
  const undo = pushToast.mock.calls.at(-1)?.[0].action;
  expect(undo.label).toBe(t('scene.undo_delete'));
  vi.mocked(put).mockResolvedValueOnce({ one: initial, cafe: scene });
  await act(async () => undo.run());
  expect(put).toHaveBeenLastCalledWith('/api/image/library/expressions/cafe', {
    work: 'work', scope: 'work', item: scene, revision: undefined,
  });
  expect(qc.getQueryData(key)).toEqual({ one: initial, cafe: scene });
});


it('matches old scene group names in search and leaves the common prompt group editable', async () => {
  const scene = { ...initial, id: 'cafe', name: 'Cafe', group: 'Indoor scenes' };
  const common = { ...initial, id: 'quality', name: 'Quality', group: 'Lighting' };
  await act(async () => {
    qc.setQueryData(key, { one: initial, cafe: scene });
    qc.setQueryData(['image-lib', 'common', 'work'], { quality: common });
  });
  await advance();
  const search = host.querySelector<HTMLInputElement>('.image-lib-list input.grow')!;
  await changeInput(search, 'Indoor scenes');
  expect(libraryRows()).toHaveLength(1);
  await act(async () => libraryRows()[0].click());
  expect(name().value).toBe('Cafe');
  expect(host.querySelector('.lib-group-title')).toBeNull();
  expect(host.querySelector('.image-lib-edit input[list]')).toBeNull();

  const commonKind = [...host.querySelectorAll<HTMLElement>('.image-lib-kinds .tree-row')]
    .find((row) => row.textContent?.trim() === t('lib.kind.common'))!;
  await act(async () => commonKind.click());
  await act(async () => libraryRows()[0].click());
  expect(host.querySelector('.lib-group-title')?.textContent).toBe('Lighting');
  expect(host.querySelector<HTMLInputElement>('.image-lib-edit input[list]')?.value).toBe('Lighting');
});

it('omits rating input in the scene editor and saves new scenes without a rating field', async () => {
  await act(async () => {
    qc.setQueryData(['image-lib-rules'], { slots: [], ratings: [{ id: 'general', name: 'SFW' }, { id: 'explicit', name: 'NSFW' }], targets: [] });
    qc.setQueryData(['scene-folders', 'work'], [{ id: 'f1', name: 'Indoor', scope: 'work', revision: 'r1' }]);
  });
  await advance();
  await click(t('scene.new'));
  expect(host.querySelector('.image-lib-edit')?.textContent).not.toContain(t('lib.rating'));
  await edit('Quiet cafe');
  vi.mocked(put).mockResolvedValueOnce({ one: initial });
  await click(t('common.save'));
  const sent = vi.mocked(put).mock.lastCall?.[1] as { item: Record<string, unknown> };
  expect(sent.item.name).toBe('Quiet cafe');
  expect(sent.item.rating).toBeUndefined();
});

const scene = { ...initial, id: 'linked', name: 'Cafe', composition: 'cafe', prompt: ['smile'], negative: ['tears'] };
const compositions = { cafe: { id: 'cafe', prompt: ['indoors'], negative: ['rain'], hide_outfit: true, suggest_slots: ['top'] } };
const editorButton = (key: string) => [...host.querySelectorAll<HTMLButtonElement>('.image-lib-edit button')].find(b => b.textContent === t(key))!;
const editorTags = () => [...host.querySelectorAll<HTMLElement>('.image-lib-edit [data-tag-values]')].map(el => el.dataset.tagValues);

async function importScene(scope: 'work' | 'global', overwrite = false) {
  const imported = { ...scene, id: overwrite ? initial.id : scene.id, scope, revision: 'import' };
  const file = { items: { [imported.id]: imported }, dependencies: { compositions } };
  vi.mocked(post).mockResolvedValueOnce({ items: [{ ...imported, exists: overwrite, changes: [], unknown: [] }] })
    .mockResolvedValueOnce({ written: [imported.id], items: { one: initial, [imported.id]: imported } });
  const input = host.querySelector<HTMLInputElement>('input[type=file]')!;
  Object.defineProperty(input, 'files', { value: [{ text: async () => JSON.stringify(file) }], configurable: true });
  await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
  await advance();
  if (overwrite) {
    const choice = host.querySelector<HTMLSelectElement>('.gen-patch select')!;
    await act(async () => {
      choice.value = 'overwrite';
      choice.dispatchEvent(new Event('change', { bubbles: true }));
    });
  }
  await click(t('lib.share.import_apply', { n: 1 }));
  expect(post).toHaveBeenLastCalledWith('/api/image/library-share/expressions/import', expect.objectContaining({ scope }));
  if (!overwrite) await click('Cafe');
}

it.each(['global', 'work'] as const)('refreshes %s composition data and keeps inherited tags and slots after editing or copying', async scope => {
  const other = ['image-lib', 'compositions', 'another-work'];
  qc.setQueryData(other, {});
  let finish!: (value: typeof compositions) => void;
  vi.mocked(get).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await importScene(scope);
  expect(get).toHaveBeenCalledWith('/api/image/library/compositions?work=work');
  expect(qc.getQueryState(other)?.isInvalidated).toBe(scope === 'global');
  expect(host.textContent).toContain(t('scene.loading_composition'));
  for (const action of ['scene.duplicate', 'common.save']) expect(editorButton(action).disabled).toBe(true);
  expect(host.querySelector<HTMLButtonElement>('[data-tag-values] button')!.disabled).toBe(true);
  expect(host.querySelector<HTMLInputElement>('.image-lib-edit input[type=checkbox]')!.disabled).toBe(true);
  await act(async () => finish(compositions));
  await advance();
  expect(editorTags()).toEqual(['indoors, smile', 'tears, rain']);
  expect(host.querySelector<HTMLInputElement>('.image-lib-edit input[type=checkbox]')!.checked).toBe(true);
  if (scope === 'global') await click(t('scene.duplicate'));
  else await click('Add tag');
  const prompt = scope === 'global' ? ['indoors', 'smile'] : ['indoors', 'smile', 'new detail'];
  const savedName = name().value;
  vi.mocked(put).mockImplementationOnce(async (url, body) => {
    const id = url.split('/').pop()!;
    const { item } = body as { item: typeof scene };
    return { one: initial, [id]: { ...item, id, scope, revision: 'saved' } };
  });
  await click(t('common.save'));
  const sent = vi.mocked(put).mock.lastCall![1] as { item: typeof scene };
  expect(sent.item).toMatchObject({ prompt, negative: ['tears', 'rain'], hide_outfit: true, suggest_slots: ['top'] });
  expect(sent.item.composition).toBeUndefined();
  await click('Original');
  await click(savedName);
  expect(editorTags()).toEqual([prompt.join(', '), 'tears, rain']);
  expect(host.querySelector<HTMLInputElement>('.image-lib-edit input[type=checkbox]')!.checked).toBe(true);
});

it('keeps a freshly overwritten scene linked through a failed lookup and a missing dependency, then retries in place', async () => {
  vi.mocked(get).mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({}).mockResolvedValueOnce(compositions);
  await importScene('work', true);
  expect(name().value).toBe('Cafe');
  expect(host.textContent).toContain(t('scene.composition_load_failed'));
  expect(editorButton('scene.duplicate').disabled).toBe(true);
  await click(t('common.retry'));
  expect(host.textContent).toContain(t('scene.composition_missing'));
  expect(editorButton('common.save').disabled).toBe(true);
  expect(put).not.toHaveBeenCalled();
  await click(t('common.retry'));
  expect(editorTags()).toEqual(['indoors, smile', 'tears, rain']);
  expect(editorButton('scene.duplicate').disabled).toBe(false);
});

it('keeps unlinked scenes editable when loading compositions fails', async () => {
  vi.mocked(get).mockRejectedValueOnce(new Error('offline'));
  await act(async () => qc.invalidateQueries({ queryKey: ['image-lib', 'compositions'] }));
  await advance();
  await click('Add tag');
  expect(editorTags()).toEqual(['new detail', '']);
  expect(editorButton('common.save').disabled).toBe(false);
  expect(editorButton('scene.duplicate').disabled).toBe(false);
});
