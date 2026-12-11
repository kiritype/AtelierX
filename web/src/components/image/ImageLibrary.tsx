import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ApiError, del, get, put } from '../../api';
import { t, tm } from '../../i18n';
import TagInput from '../TagInput';
import { Dialog } from '../ui';
import { useToast } from '../Toasts';
import { byGroup, fits, targetNames, type Target } from '../../lib/fragments';
import { useUnsaved } from '../Unsaved';
import { afterRevisionSave, followSelection } from '../../lib/libraryDraft';
import { displayName, nameIdHint } from '../../lib/nameLabels';
import type { MossDocument } from '../../imageTypes';
import MossLayoutEditor, { MossBadge } from './MossLayoutEditor';
import LibraryImport from './LibraryImport';
import { SERVICE_NAMES } from './serviceSettings';
import SceneFolders from './SceneFolders';
import { createSceneFolderResolver, legacySceneComposition, sceneMatches, scenePrompt, useSceneFolders, type LibraryScope } from '../../lib/scenes';

const sceneName = (name: string) => name.trim() || t('scene.unnamed');

type Kind = 'expressions' | 'compositions' | 'common' | 'outfits' | 'targets';
const KINDS: Kind[] = ['expressions', 'compositions', 'common', 'outfits', 'targets'];
const SERVICE_TARGETS = { comfyui: ['anima', 'sdxl', 'moss'], novelai: ['novelai'], pixai: ['pixai'] };
type ServiceFilter = '' | keyof typeof SERVICE_TARGETS;
type Item = {
  moss_layout?: MossDocument;
  id: string;
  revision?: string;
  name: string;
  prompt: string[];
  negative?: string[];
  scope?: 'global' | 'work';
  overrides?: boolean;
  rating?: string;
  code?: string;
  composition?: string;
  folder?: string;
  suggest_slots?: string[];
  hide_outfit?: boolean;
  target?: 'positive' | 'negative';
  default?: boolean;
  slot?: string;
  group?: string;
  targets?: string[];
};
type Rules = { slots: { id: string; name: string }[]; ratings: { id: string; name: string }[]; targets: Target[] };
// Image menu → Prompt library: global items and this work's own (a work item with the same id overrides).
export default function ImageLibrary({ workId, expressionRequest }: { workId: string; expressionRequest?: { id: string } }) {
  const [kind, setKind] = useState<Kind>('expressions');
  const [service, setService] = useState<ServiceFilter>('');
  // Whether the open editor has unsaved changes: switching the kind would drop them (#167).
  const [dirty, setDirty] = useState(false);
  const [requestedExpression, setRequestedExpression] = useState<{ id: string }>();
  const handled = useRef<{ id: string } | null>(null);
  useEffect(() => {
    if (!expressionRequest || handled.current === expressionRequest) return;
    handled.current = expressionRequest;
    if (kind !== 'expressions' && dirty && !confirm(t('lib.discard_confirm'))) return;
    if (kind !== 'expressions') {
      setDirty(false);
      setKind('expressions');
    }
    setService('');
    setRequestedExpression(expressionRequest);
  }, [expressionRequest, kind, dirty]);

  function chooseKind(next: Kind) {
    if (next === kind || (dirty && !confirm(t('lib.discard_confirm')))) return;
    setDirty(false);
    setKind(next);
  }
  return (
    <div className="image-lib-frame"><div className={kind === 'expressions' ? 'image-lib image-lib--scenes' : 'image-lib'}>
      <div className="image-lib-kinds">
        {KINDS.map((k) => (
          <button type="button" key={k} className="tree-row" aria-current={kind === k ? 'location' : undefined} onClick={() => chooseKind(k)}>
            {t(`lib.kind.${k}`)}
          </button>
        ))}
      </div>
      {kind === 'targets' ? (
        <Targets onDirty={setDirty} />
      ) : (
        <Items key={kind} workId={workId} request={kind === 'expressions' ? requestedExpression : undefined} onRequestDone={() => setRequestedExpression(undefined)} kind={kind} onDirty={setDirty} service={service} onServiceChange={setService} />
      )}
    </div></div>
  );
}

function useFail() {
  const toast = useToast();
  return (err: unknown) => toast({ text: err instanceof ApiError ? tm(err.msg) : String(err), tone: 'error' });
}

function Items({ workId, kind, onDirty, service, onServiceChange, request, onRequestDone }: {
  workId: string;
  request?: { id: string };
  onRequestDone: () => void;
  kind: Exclude<Kind, 'targets'>;
  onDirty: (dirty: boolean) => void;
  service: ServiceFilter;
  onServiceChange: (service: ServiceFilter) => void;
}) {
  const qc = useQueryClient();
  const fail = useFail();
  const toast = useToast();
  const key = ['image-lib', kind, workId];
  const items = useQuery<Record<string, Item>>({ queryKey: key, queryFn: () => get(`/api/image/library/${kind}?work=${workId}`) });
  const rules = useQuery<Rules>({ queryKey: ['image-lib-rules'], queryFn: () => get('/api/image/library/rules') });
  const compositions = useQuery<Record<string, Item>>({
    queryKey: ['image-lib', 'compositions', workId],
    queryFn: () => get(`/api/image/library/compositions?work=${workId}`),
    enabled: kind === 'expressions',
  });
  const [selected, setSelected] = useState<string | null>(null);
  const [draft, setDraft] = useState<(Item & { scope: 'global' | 'work' }) | null>(null);
  const [conflict, setConflict] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<Item>();
  const [deletingBusy, setDeletingBusy] = useState(false);
  const nameInput = useRef<HTMLInputElement>(null);
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const [mossInvalid, setMossInvalid] = useState(false);
  const [filter, setFilter] = useState('');
  const isScene = kind === 'expressions';
  const folders = useSceneFolders(workId, isScene);
  const folderList = folders.data ?? [];
  const [folderId, setFolderId] = useState('');
  // Items checked for export (#154); none checked exports the whole list.
  const [checked, setChecked] = useState<string[]>([]);
  const [importing, setImporting] = useState<unknown>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const allItems = Object.values(items.data ?? {});
  const galleryWork = deleting?.scope === 'work' ? workId : '';
  const usage = useQuery<{ expressions?: { id: string; count: number }[] }>({
    queryKey: ['scene-delete-usage', galleryWork, deleting?.id],
    queryFn: () => get('/api/image/gallery/tree' + (galleryWork ? '?library_work=' + encodeURIComponent(galleryWork) : '')),
    enabled: Boolean(deleting),
  });
  const references = usage.data?.expressions?.find((entry) => entry.id === deleting?.id)?.count ?? 0;
  const folderOf = createSceneFolderResolver(folderList);
  const isInFolder = (item: Item) => !folderId || folderOf(item) === folderId;
  const query = filter.toLowerCase();
  const visibleItems = allItems.filter((item) => !service || SERVICE_TARGETS[service].some((target) => fits(item, target)));
  const list = visibleItems.filter((item) => isScene
    ? isInFolder(item) && sceneMatches(item, filter, compositions.data)
    : !query || (item.id + ' ' + item.name + ' ' + (item.group ?? '')).toLowerCase().includes(query));
  const groups = [...new Set(allItems.map((item) => item.group ?? '').filter(Boolean))];
  const targets = rules.data?.targets ?? [];

  // The draft follows the selection. A list fetched again (focus, another save) does not replace an edit in progress;
  // only the first load of the selected item fills an empty editor (#167).
  useEffect(() => {
    const item = selected ? items.data?.[selected] : null;
    setDraft((current) => followSelection(current, selected, item ? { ...item, scope: item.scope ?? 'global' } : null));
  }, [selected, items.data]);
  // The item being edited differs from what is stored (a new one always does) until it is saved.
  const stored = draft ? items.data?.[draft.id] : undefined;
  const draftIsNew = !!draft && !stored;
  useEffect(() => {
    if (isScene && draftIsNew) nameInput.current?.focus();
  }, [isScene, draftIsNew, draft?.id]);
  // Deployment codes may repeat (decision 0023); the editor names the other expressions with the same code.
  const sameCode =
    kind === 'expressions' && draft?.code?.trim()
      ? Object.values(items.data ?? {})
          .filter((i) => i.id !== draft.id && (i.code ?? '').trim() === draft.code!.trim())
          .map((i) => sceneName(i.name))
      : [];
  const dirty = !!draft && (!stored || JSON.stringify({ ...stored, scope: stored.scope ?? 'global' }) !== JSON.stringify(draft));
  useUnsaved(`library-${kind}`, dirty);
  useEffect(() => onDirty(dirty), [dirty, onDirty]);
  // A work item saved as global moves there (the work copy is removed, #147); global saved as work overrides it here.
  const movingToGlobal = stored?.scope === 'work' && draft?.scope === 'global';
  const overridingGlobal = stored?.scope === 'global' && draft?.scope === 'work';

  function pick(id: string) {
    if (id === selected && draft?.id === id && conflict !== id) return;
    if (dirty && !confirm(t('lib.discard_confirm'))) return;
    const item = items.data?.[id];
    setSelected(id);
    setConflict(null);
    setDraft(item ? { ...item, scope: item.scope ?? 'global' } : null);
  }

  const lastRequest = useRef<{ id: string } | null>(null);
  useEffect(() => {
    if (!request || lastRequest.current === request || !items.data) return;
    lastRequest.current = request;
    onRequestDone();
    if (!items.data[request.id]) {
      toast({ text: t('deploy.expression_not_found', { id: request.id }), tone: 'error' });
      return;
    }
    setFilter('');
    setFolderId('');
    pick(request.id);
  }, [request, items.data]);

  async function save() {
    if (!draft || waitingForLinked || (isScene && !draft.name.trim()) || (draft.moss_layout && mossInvalid)) return;
    const sent = draft;
    const sentSelection = selected;
    const { id, scope, ...item } = sent;
    if (movingToGlobal && stored?.overrides && !confirm(t('lib.replace_global_confirm', { id: isScene ? sceneName(sent.name) : id }))) return;
    try {
      const result = await put<Record<string, Item>>(`/api/image/library/${kind}/${id}`, {
        scope,
        revision: sent.revision,
        work: workId,
        item,
        ...(movingToGlobal ? { from_scope: 'work' } : {}),
      });
      qc.setQueryData(key, result);
      setConflict((current) => current === id ? null : current);
      const saved = result[id];
      if (isScene && saved) toast({ text: t('scene.saved', { name: sceneName(saved.name) }) });
      // Typing on, or opening another item, while the save was on its way wins over the answer.
      setSelected((current) => (current === sentSelection ? id : current));
      setDraft((current) => afterRevisionSave(current, sent, saved ? { ...saved, scope: saved.scope ?? 'global' } : null));
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        // Refresh the list, but keep both the local text and its old base revision.
        // Only an explicit discard/reopen may advance the base after a rejected save.
        setConflict(sent.id);
        await items.refetch();
        toast({ text: t('lib.conflict_preserved'), tone: 'error' });
        return;
      }
      fail(err);
    }
  }

  async function reloadConflict() {
    if (!draft || !confirm(t('lib.discard_confirm'))) return;
    const sent = draft;
    const fresh = await items.refetch();
    if (fresh.error) { fail(fresh.error); return; }
    const latest = fresh.data?.[sent.id];
    setDraft((current) => current === sent ? (latest ? { ...latest, scope: latest.scope ?? 'global' } : null) : current);
    setConflict((current) => current === sent.id ? null : current);
  }

  function create() {
    if (dirty && !confirm(t('lib.discard_confirm'))) return;
    const name = isScene ? '' : prompt(t('lib.new_name'))?.trim();
    if (name === undefined || (!isScene && !name)) return;
    const ident = crypto.randomUUID();
    const folder = folderList.find((entry) => entry.id === folderId);
    const blank: Item & { scope: 'global' | 'work' } = {
      id: ident,
      name,
      prompt: [],
      negative: [],
      scope: folder?.scope ?? 'work',
      ...(isScene ? { folder: folder?.id } : {}),
      ...(kind === 'common' ? { target: 'positive' as const, default: true } : {}),
      ...(kind === 'outfits' ? { slot: rules.data?.slots[0]?.id } : {}),
    };
    setSelected(ident);
    setDraft(blank);
  }

  const linked = isScene && draft ? legacySceneComposition(draft, compositions.data) : undefined;
  const loadingLinked = compositions.isPending || compositions.isFetching;
  const waitingForLinked = Boolean(isScene && draft?.composition && (loadingLinked || compositions.isError || !linked));
  const tags = draft && scenePrompt(draft, linked);
  const visibility = draft && {
    hide_outfit: draft.hide_outfit ?? linked?.hide_outfit,
    suggest_slots: draft.suggest_slots ?? linked?.suggest_slots,
  };

  function updateTags(changes: Partial<Pick<Item, 'prompt' | 'negative'>>) {
    if (!draft || waitingForLinked) return;
    setDraft({ ...draft, ...(isScene ? { ...visibility, ...tags, composition: undefined } : {}), ...changes });
  }

  function duplicate() {
    if (!draft || waitingForLinked) return;
    const name = t('scene.copy_name', { name: sceneName(draft.name) });
    const id = crypto.randomUUID();
    setConflict(null);
    setSelected(id);
    setDraft({ ...draft, ...visibility, ...tags, id, name, composition: undefined, code: '', revision: undefined, overrides: false });
  }

  function closeEditor() {
    if (dirty && !confirm(t('lib.discard_confirm'))) return;
    setSelected(null);
    setDraft(null);
    setConflict(null);
  }

  async function remove(item: Item, original?: Item) {
    if (deletingBusy) return;
    setDeletingBusy(true);
    const url = '/api/image/library/' + kind + '/' + item.id;
    const params = new URLSearchParams({ work: workId, scope: item.scope ?? 'global', revision: item.revision ?? '' });
    try {
      const result = await del<Record<string, Item>>(url + '?' + params);
      qc.setQueryData(key, result);
      setChecked((ids) => ids.filter((id) => id !== item.id));
      setSelected((id) => id === item.id ? null : id);
      setDraft((current) => current?.id === item.id ? null : current);
      setDeleting(undefined);
      if (original) {
        toast({ text: t('scene.deleted', { name: sceneName(original.name) }), action: {
          label: t('scene.undo_delete'),
          run: async () => {
            try {
              const restored = await put<Record<string, Item>>(url, {
                work: workId, scope: original.scope ?? 'global', item: original, revision: result[item.id]?.revision,
              });
              qc.setQueryData(key, restored);
              toast({ text: t('scene.restored', { name: sceneName(original.name) }) });
            } catch (err) { fail(err); }
          },
        } });
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setDeleting(undefined);
        setConflict(item.id);
        await items.refetch();
      }
      fail(err);
    } finally { setDeletingBusy(false); }
  }

  const visibleIds = new Set(list.map((item) => item.id));
  const exportAll = allItems.length ? '/api/image/library-share/' + kind + '/export?work=' + encodeURIComponent(workId) : undefined;
  const exportSelected = checked.length && exportAll ? exportAll + '&ids=' + checked.join(',') : exportAll;

  const renderList = (selectionTools?: ReactNode) => (
      <div className="image-lib-list">
        <div className="row pad" style={{ paddingBottom: 4 }}>
          <input className="grow" aria-label={t(isScene ? 'scene.search' : 'lib.filter')} placeholder={t(isScene ? 'scene.search' : 'lib.filter')} value={filter} onChange={(e) => setFilter(e.target.value)} />
          <button className={isScene ? 'primary' : undefined} onClick={create}>{isScene ? t('scene.new') : '+'}</button>
        </div>
        <label className="row pad small" style={{ paddingTop: 0, paddingBottom: 4 }}>
          <span className="muted">{t('lib.filter_service')}</span>
          <select className="grow" value={service} onChange={(e) => onServiceChange(e.target.value as ServiceFilter)}>
            <option value="">{t('lib.filter_service_all')}</option>
            {Object.keys(SERVICE_TARGETS).map((service) => (
              <option key={service} value={service}>{SERVICE_NAMES[service]}</option>
            ))}
          </select>
        </label>
        <div className="row pad small" style={{ paddingTop: 0, paddingBottom: 4, gap: 6 }}>
          {(!isScene || checked.length === 0) && <a
            className={exportAll ? 'button small' : 'button small disabled'}
            href={exportSelected}
            title={t('lib.share.export_hint')}
          >
            {checked.length ? t('lib.share.export_checked', { n: checked.length }) : t('lib.share.export_all')}
          </a>}
          <button className="small" onClick={() => fileInput.current?.click()}>
            {t('lib.share.import')}
          </button>
          {!isScene && checked.length > 0 && (
            <button className="small" onClick={() => setChecked([])}>
              {t('lib.share.uncheck')}
            </button>
          )}
          <input
            ref={fileInput}
            type="file"
            accept=".json,application/json"
            hidden
            onChange={async (e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (!file) return;
              try {
                setImporting(JSON.parse(await file.text()));
              } catch {
                toast({ text: t('lib.share.not_json'), tone: 'error' });
              }
            }}
          />
        </div>
        {selectionTools && <div className="scene-selection-wrap">{selectionTools}</div>}
        {(isScene ? [{ group: '', items: list }] : byGroup(list)).map(({ group, items: grouped }) => (
          <div key={group || '-'}>
            {!isScene && (group || groups.length > 0) && <div className="lib-group-title">{group || t('lib.no_group')}</div>}
            {grouped.map((item) => (
              <div key={item.id} className={`list-row${selected === item.id ? ' sel' : ''}`} onClick={() => pick(item.id)}>
                <input
                  type="checkbox"
                  checked={checked.includes(item.id)}
                  onClick={(e) => e.stopPropagation()}
                  onChange={(e) => setChecked(e.target.checked ? [...checked, item.id] : checked.filter((i) => i !== item.id))}
                  aria-label={isScene ? t('scene.select', { name: sceneName(item.name) }) : t('lib.share.check')}
                />
                <span className="grow">
                  <button className="scene-item-name" type="button" aria-current={selected === item.id || undefined}
                    onClick={(e) => { e.stopPropagation(); pick(item.id); }}>
                    {isScene ? <span>{sceneName(item.name)}</span> : <span title={item.id}>{displayName(item)}</span>}
                  </button>
                  {isScene && <span className="faint small" title={item.id} aria-label={t('scene.id')}> ⓘ</span>}
                  {!isScene && nameIdHint(item, allItems) && <span className="faint mono small" title={item.id}> ({nameIdHint(item, allItems)})</span>}
                  {kind === 'expressions' && item.code && <span className="chip small mono" title={t('lib.code')}>{item.code}</span>}
                  {item.moss_layout && <MossBadge />}
                  {kind === 'compositions' && item.hide_outfit && <span className="chip small" title={t('lib.hide_outfit_hint')}>{t('lib.hide_outfit')}</span>}
                  <span className="faint small"> · {item.targets?.length ? targetNames(item.targets, targets) : t('lib.all_services')}</span>
                </span>
                <span className={`chip scope-${item.scope}`}>{t(`lib.scope.${item.scope}`)}</span>
              </div>
            ))}
          </div>
        ))}
        {list.length === 0 && <div className="empty">{t('lib.empty')}</div>}
        {importing !== null && (
          <LibraryImport
            kind={kind}
            workId={workId}
            file={importing}
            onClose={() => setImporting(null)}
            onDone={(written, result, scope) => {
              if (isScene && written.length) {
                // A shared scene can install a composition. Discard even an initial fetch started before import.
                const queryKey = scope === 'global' ? ['image-lib', 'compositions'] : ['image-lib', 'compositions', workId];
                void qc.cancelQueries({ queryKey });
                void qc.invalidateQueries({ queryKey });
                if (draft && !dirty && written.includes(draft.id)) {
                  const updated = (result as Record<string, Item>)[draft.id];
                  if (updated) setDraft(current => current === draft ? { ...updated, scope: updated.scope ?? 'global' } : current);
                }
              }
              qc.setQueryData(key, result);
              setImporting(null);
              toast({ text: t('lib.share.imported', { n: written.length }) });
            }}
          />
        )}
      </div>
  );

  return (
    <>
        {isScene ? <SceneFolders
          workId={workId} folders={folderList} folderId={folderId} items={allItems} checked={checked}
          visibleIds={visibleIds} exportUrl={exportSelected} clearSelection={() => setChecked([])}
          canDiscard={() => !dirty || !draft || !checked.includes(draft.id) || confirm(t('lib.discard_confirm'))}
          onFolder={(id, resetFilters) => {
            setFolderId(id);
            setChecked([]);
            if (resetFilters) { setFilter(''); onServiceChange(''); }
          }}
          onMove={(result: Record<string, Item>) => {
            qc.setQueryData(key, result);
            if (draft && checked.includes(draft.id) && draftRef.current === draft) {
              const next = result[draft.id];
              if (next && isInFolder(next)) setDraft({ ...next, scope: next.scope ?? 'global' });
              else { setSelected(null); setDraft(null); }
            }
            setChecked([]);
          }}
        >
          {renderList}
        </SceneFolders> : renderList()}
      <div className={'image-lib-edit pad col' + (isScene && draft ? ' scene-editor--open' : '')}>
        {!draft ? (
          <p className="faint">{t(`lib.about.${kind}`)}</p>
        ) : (
          <>
            {isScene && <button className="scene-editor-back" onClick={closeEditor}>{t('scene.back_to_list')}</button>}
            <div className="row scene-editor-header">
              <div className="col grow" style={{ minWidth: 0, gap: 2 }}>
                <strong title={isScene ? undefined : draft.id} style={{ overflowWrap: 'anywhere' }}>{isScene ? (draftIsNew && !draft.name ? t('scene.new') : sceneName(draft.name)) : displayName(draft)}</strong>
                <span className="faint small" style={{ overflowWrap: 'anywhere' }}>
                  {!isScene && nameIdHint(draft, allItems) && <span className="mono" title={draft.id}>{nameIdHint(draft, allItems)} · </span>}{t(`lib.scope.${draft.scope}`)}
                  {draft.overrides && <> · {t('lib.overrides')}</>}
                </span>
              </div>
              {isScene && <span className="faint" title={draft.id} aria-label={t('scene.id')}>ⓘ</span>}
              {isScene && <button onClick={duplicate} disabled={waitingForLinked}>{t('scene.duplicate')}</button>}
              <select value={draft.scope} onChange={(e) => setDraft({ ...draft, scope: e.target.value as LibraryScope, ...(isScene ? { folder: undefined } : {}) })}>
                <option value="work">{t('lib.scope.work')}</option>
                <option value="global">{t('lib.scope.global')}</option>
              </select>
            </div>
            {waitingForLinked && (loadingLinked
              ? <p role="status">{t('scene.loading_composition')}</p>
              : <div role="alert" className="warn-text small">
                {t(compositions.isError ? 'scene.composition_load_failed' : 'scene.composition_missing')}{' '}
                <button type="button" onClick={() => void compositions.refetch()}>{t('common.retry')}</button>
              </div>)}
            {overridingGlobal && <span className="faint small">{t('lib.scope_override_hint')}</span>}
            {movingToGlobal && <span className="faint small">{t('lib.scope_move_hint')}</span>}
            <label className="col" style={{ gap: 2 }}>
              <span className="muted">{t('lib.name')}</span>
              <input ref={nameInput} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
            </label>
            <label className="col" style={{ gap: 2 }}>
              <span className="muted">{t(isScene ? 'scene.prompt' : kind === 'common' && draft.target === 'negative' ? 'lib.negative_tags' : 'lib.prompt')}</span>
              <TagInput values={tags?.prompt ?? []} onChange={(prompt) => updateTags({ prompt })} disabled={waitingForLinked} placeholder={t('lib.tag_hint')} />
            </label>
            {kind !== 'common' && (
              <label className="col" style={{ gap: 2 }}>
                <span className="muted">{t('lib.negative')}</span>
                <TagInput values={tags?.negative ?? []} onChange={(negative) => updateTags({ negative })} disabled={waitingForLinked} />
              </label>
            )}
            {kind === 'expressions' && (
              <label className="col" style={{ gap: 2 }}>
                <span className="muted">{t('lib.code')}</span>
                <input className="mono" style={{ width: 160 }} value={draft.code ?? ''} onChange={(e) => setDraft({ ...draft, code: e.target.value })} />
                <span className="faint small">{t('lib.code_hint')}</span>
                {sameCode.length > 0 && <span className="warn-text small">{t('lib.code_same', { names: sameCode.join(', ') })}</span>}
              </label>
            )}
            {kind === 'expressions' && (
              <label className="col">{t('scene.folders')}
                <select value={draft.folder ?? ''} onChange={(e) => setDraft({ ...draft, folder: e.target.value || undefined })}>
                  <option value="">{t('scene.unfiled')}</option>
                  {folderList.filter((folder) => folder.scope === draft.scope).map((folder) => (
                    <option key={folder.id} value={folder.id}>{folder.name}</option>
                  ))}
                </select>
              </label>
            )}
            {kind === 'compositions' && draft.moss_layout && <MossLayoutEditor key={draft.id} batch workId={workId} value={draft.moss_layout} onChange={moss_layout => setDraft({ ...draft, moss_layout })} onInvalid={setMossInvalid} />}
            {(kind === 'compositions' || isScene) && (
              <div className="col" style={{ gap: 2 }}>
                <span className="muted">{t('lib.suggest_slots')}</span>
                <label className="row" style={{ gap: 4 }} title={t('lib.hide_outfit_hint')}>
                  <input type="checkbox" disabled={waitingForLinked} checked={!!visibility?.hide_outfit} onChange={(e) => setDraft({ ...draft, hide_outfit: e.target.checked })} />
                  {t('lib.hide_outfit')}
                </label>
                {visibility?.hide_outfit && <span className="faint small">{t('lib.hide_outfit_hint')}</span>}
                <div className="row" style={{ flexWrap: 'wrap' }}>
                  {rules.data?.slots.map((slot) => (
                    <label key={slot.id} className="row" style={{ gap: 4 }}>
                      <input
                        type="checkbox"
                        disabled={waitingForLinked || !!visibility?.hide_outfit}
                        checked={(visibility?.suggest_slots ?? []).includes(slot.id)}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            suggest_slots: e.target.checked ? [...(visibility?.suggest_slots ?? []), slot.id] : (visibility?.suggest_slots ?? []).filter((s) => s !== slot.id),
                          })
                        }
                      />
                      {slot.name}
                    </label>
                  ))}
                </div>
              </div>
            )}
            {kind === 'common' && (
              <div className="row">
                <select value={draft.target} onChange={(e) => setDraft({ ...draft, target: e.target.value as 'positive' | 'negative' })}>
                  <option value="positive">{t('lib.target.positive')}</option>
                  <option value="negative">{t('lib.target.negative')}</option>
                </select>
                <label className="row" style={{ gap: 4 }}>
                  <input type="checkbox" checked={draft.default !== false} onChange={(e) => setDraft({ ...draft, default: e.target.checked })} />
                  {t('lib.default_on')}
                </label>
              </div>
            )}
            {kind === 'outfits' && (
              <label className="col" style={{ gap: 2 }}>
                <span className="muted">{t('lib.slot')}</span>
                <select value={draft.slot} onChange={(e) => setDraft({ ...draft, slot: e.target.value })}>
                  {rules.data?.slots.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {!isScene && <label className="col" style={{ gap: 2 }}>
              <span className="muted">{t('lib.group')}</span>
              <input list={`lib-groups-${kind}`} value={draft.group ?? ''} placeholder={t('lib.group_hint')} onChange={(e) => setDraft({ ...draft, group: e.target.value })} />
              <datalist id={`lib-groups-${kind}`}>
                {groups.map((g) => (
                  <option key={g} value={g} />
                ))}
              </datalist>
            </label>}
            <div className="col" style={{ gap: 2 }}>
              <span className="muted">{t('lib.targets')}</span>
              <div className="row" style={{ flexWrap: 'wrap' }}>
                {targets.map((target) => (
                  <label key={target.id} className="row" style={{ gap: 4 }}>
                    <input
                      type="checkbox"
                      checked={(draft.targets ?? []).includes(target.id)}
                      onChange={(e) =>
                        setDraft({ ...draft, targets: e.target.checked ? [...(draft.targets ?? []), target.id] : (draft.targets ?? []).filter((x) => x !== target.id) })
                      }
                    />
                    {target.name}
                  </label>
                ))}
              </div>
              <span className="faint small">{t('lib.targets_all')}</span>
            </div>
            <div className={'row' + (isScene ? ' scene-editor-actions' : '')}>
              {conflict === draft.id && (
                <button onClick={reloadConflict}>{t('lib.reload_conflict')}</button>
              )}
              <button className="primary" disabled={waitingForLinked || (isScene && !draft.name.trim()) || (!!draft.moss_layout && mossInvalid)} onClick={save}>
                {t('common.save')}
              </button>
              {isScene && draftIsNew && <button onClick={closeEditor}>{t('common.cancel')}</button>}
              {stored?.scope === draft.scope && (
                <button className="danger" onClick={() => {
                  if (isScene) setDeleting(draft);
                  else if (confirm(t('lib.delete_confirm', { id: draft.id }))) void remove(draft);
                }}>{t('common.delete')}</button>
              )}
            </div>
          </>
        )}
      </div>
      {deleting && <Dialog title={t('scene.delete_title', { name: sceneName(deleting.name) })}
        onClose={() => { if (!deletingBusy) setDeleting(undefined); }}
        actions={<button className="danger" disabled={deletingBusy || usage.isPending}
          onClick={() => remove(deleting, items.data?.[deleting.id])}>{t('common.delete')}</button>}>
        <p>{t('scene.delete_hint')}</p>
        {usage.isPending && <p>{t('scene.checking_links')}</p>}
        {usage.isError && <p className="warn-text">{t('scene.links_unavailable')}</p>}
        {references > 0 && <p className="warn-text">{t('scene.linked_images', { n: references })}</p>}
        {deleting.code && <p>{t('scene.linked_code', { code: deleting.code })}</p>}
      </Dialog>}
    </>
  );
}

// Image menu → Prompt library → Targets (#80): the model families and image services fragments are written for.
function Targets({ onDirty }: { onDirty: (dirty: boolean) => void }) {
  const qc = useQueryClient();
  const fail = useFail();
  const rules = useQuery<Rules>({ queryKey: ['image-lib-rules'], queryFn: () => get('/api/image/library/rules') });
  const [list, setList] = useState<Target[] | null>(null);
  useEffect(() => setList(rules.data?.targets ?? null), [rules.data]);
  const changed = !!list && JSON.stringify(list) !== JSON.stringify(rules.data?.targets);
  useUnsaved('library-targets', changed);
  useEffect(() => onDirty(changed), [changed, onDirty]);
  if (!list) return null;

  async function save() {
    try {
      qc.setQueryData(['image-lib-rules'], await put('/api/image/library/rules/targets', { targets: list }));
      qc.invalidateQueries({ queryKey: ['image-lib'] });
    } catch (err) {
      fail(err);
    }
  }

  return (
    <div className="image-lib-edit pad col" style={{ gridColumn: 'span 2', maxWidth: 560 }}>
      <p className="faint">{t('lib.targets_about')}</p>
      {list.map((target, n) => (
        <div key={n} className="row">
          <input className="mono" style={{ width: 120 }} placeholder={t('lib.target_id')} value={target.id} onChange={(e) => setList(list.map((x, i) => (i === n ? { ...x, id: e.target.value } : x)))} />
          <input className="grow" placeholder={t('lib.target_name')} value={target.name} onChange={(e) => setList(list.map((x, i) => (i === n ? { ...x, name: e.target.value } : x)))} />
          <button className="ghost" title={t('common.delete')} disabled={list.length <= 1} onClick={() => setList(list.filter((_, i) => i !== n))}>
            ×
          </button>
        </div>
      ))}
      <div className="row">
        <button onClick={() => setList([...list, { id: '', name: '' }])}>{t('lib.target_add')}</button>
        <span className="grow" />
        <button className="primary" disabled={!changed} onClick={save}>
          {t('common.save')}
        </button>
      </div>
    </div>
  );
}
