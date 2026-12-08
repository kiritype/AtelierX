import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { ApiError, del, get, put } from '../../api';
import { t, tm } from '../../i18n';
import TagInput from '../TagInput';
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
import { sceneFraming, sceneMatches, useSceneFolders, type LibraryScope, type SceneFraming } from '../../lib/scenes';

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
  scene?: SceneFraming;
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
    <div className="image-lib">
      <div className="image-lib-kinds">
        {KINDS.map((k) => (
          <div key={k} className={`tree-row${kind === k ? ' sel' : ''}`} onClick={() => chooseKind(k)}>
            {t(`lib.kind.${k}`)}
          </div>
        ))}
      </div>
      {kind === 'targets' ? (
        <Targets onDirty={setDirty} />
      ) : (
        <Items key={kind} workId={workId} request={kind === 'expressions' ? requestedExpression : undefined} onRequestDone={() => setRequestedExpression(undefined)} kind={kind} onDirty={setDirty} service={service} onServiceChange={setService} />
      )}
    </div>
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
  const query = filter.toLowerCase();
  const visibleItems = allItems.filter((item) => !service || SERVICE_TARGETS[service].some((target) => fits(item, target)));
  const list = visibleItems.filter((item) => isScene
    ? (!folderId || (folderId === 'unfiled' ? !item.folder : item.folder === folderId)) && sceneMatches(item, filter, compositions.data)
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
    if (!draft || (draft.moss_layout && mossInvalid)) return;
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
    const name = prompt(t('lib.new_name'))?.trim();
    if (!name) return;
    const ident = crypto.randomUUID();
    const folder = folderList.find((entry) => entry.id === folderId);
    const blank: Item & { scope: 'global' | 'work' } = {
      id: ident,
      name,
      prompt: [],
      negative: [],
      scope: folder?.scope ?? 'work',
      ...(isScene ? { rating: rules.data?.ratings[0]?.id, scene: {}, folder: folder?.id } : {}),
      ...(kind === 'common' ? { target: 'positive' as const, default: true } : {}),
      ...(kind === 'outfits' ? { slot: rules.data?.slots[0]?.id } : {}),
    };
    setSelected(ident);
    setDraft(blank);
  }

  const framing: SceneFraming | null | undefined = draft && (isScene ? sceneFraming(draft, compositions.data) : draft);

  function updateFraming(changes: Partial<SceneFraming>) {
    if (!draft) return;
    if (isScene) setDraft({ ...draft, composition: undefined, scene: { ...framing, ...changes } });
    else setDraft({ ...draft, ...changes });
  }

  function duplicate() {
    if (!draft) return;
    const name = prompt(t('lib.new_name'), sceneName(draft.name))?.trim();
    if (!name) return;
    const id = crypto.randomUUID();
    setConflict(null);
    setSelected(id);
    setDraft({ ...draft, id, name, code: '', revision: undefined, overrides: false });
  }

  return (
    <>
      <div className="image-lib-list">
        {isScene && <SceneFolders
          workId={workId} folders={folderList} folderId={folderId} items={allItems} checked={checked}
          canDiscard={() => !dirty || !draft || !checked.includes(draft.id) || confirm(t('lib.discard_confirm'))}
          onFolder={(id) => { setFolderId(id); setChecked([]); }}
          onMove={(result: Record<string, Item>) => {
            qc.setQueryData(key, result);
            setDraft((current) => {
              if (current !== draft || !current || !checked.includes(current.id)) return current;
              const next = result[current.id];
              return next ? { ...next, scope: next.scope ?? 'global' } : null;
            });
            setChecked([]);
          }}
        />}
        <div className="row pad" style={{ paddingBottom: 4 }}>
          <input className="grow" aria-label={t(isScene ? 'scene.search' : 'lib.filter')} placeholder={t(isScene ? 'scene.search' : 'lib.filter')} value={filter} onChange={(e) => setFilter(e.target.value)} />
          <button onClick={create}>+</button>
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
          <a
            className={`button small${Object.keys(items.data ?? {}).length ? '' : ' disabled'}`}
            href={
              Object.keys(items.data ?? {}).length
                ? `/api/image/library-share/${kind}/export?work=${workId}${checked.length ? `&ids=${checked.join(',')}` : ''}`
                : undefined
            }
            title={t('lib.share.export_hint')}
          >
            {checked.length ? t('lib.share.export_checked', { n: checked.length }) : t('lib.share.export_all')}
          </a>
          <button className="small" onClick={() => fileInput.current?.click()}>
            {t('lib.share.import')}
          </button>
          {checked.length > 0 && (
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
        {byGroup(list).map(({ group, items: grouped }) => (
          <div key={group || '-'}>
            {(group || groups.length > 0) && <div className="lib-group-title">{group || t('lib.no_group')}</div>}
            {grouped.map((item) => (
              <div key={item.id} className={`list-row${selected === item.id ? ' sel' : ''}`} onClick={() => pick(item.id)}>
                <input
                  type="checkbox"
                  checked={checked.includes(item.id)}
                  onClick={(e) => e.stopPropagation()}
                  onChange={(e) => setChecked(e.target.checked ? [...checked, item.id] : checked.filter((i) => i !== item.id))}
                  aria-label={t('lib.share.check')}
                />
                <span className="grow">
                  <span title={isScene ? undefined : item.id} style={{ overflowWrap: 'anywhere' }}>{isScene ? sceneName(item.name) : displayName(item)}</span>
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
            onDone={(written, result) => {
              qc.setQueryData(key, result);
              setImporting(null);
              toast({ text: t('lib.share.imported', { n: written.length }) });
            }}
          />
        )}
      </div>
      <div className="image-lib-edit pad col">
        {!draft ? (
          <p className="faint">{t(`lib.about.${kind}`)}</p>
        ) : (
          <>
            <div className="row">
              <div className="col grow" style={{ minWidth: 0, gap: 2 }}>
                <strong title={isScene ? undefined : draft.id} style={{ overflowWrap: 'anywhere' }}>{isScene ? sceneName(draft.name) : displayName(draft)}</strong>
                <span className="faint small" style={{ overflowWrap: 'anywhere' }}>
                  {!isScene && nameIdHint(draft, allItems) && <span className="mono" title={draft.id}>{nameIdHint(draft, allItems)} · </span>}{t(`lib.scope.${draft.scope}`)}
                  {draft.overrides && <> · {t('lib.overrides')}</>}
                </span>
              </div>
              {isScene && <span className="faint" title={draft.id} aria-label={t('scene.id')}>ⓘ</span>}
              {isScene && <button onClick={duplicate}>{t('scene.duplicate')}</button>}
              <select value={draft.scope} onChange={(e) => setDraft({ ...draft, scope: e.target.value as LibraryScope, ...(isScene ? { folder: undefined } : {}) })}>
                <option value="work">{t('lib.scope.work')}</option>
                <option value="global">{t('lib.scope.global')}</option>
              </select>
            </div>
            {overridingGlobal && <span className="faint small">{t('lib.scope_override_hint')}</span>}
            {movingToGlobal && <span className="faint small">{t('lib.scope_move_hint')}</span>}
            <label className="col" style={{ gap: 2 }}>
              <span className="muted">{t('lib.name')}</span>
              <input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
            </label>
            <label className="col" style={{ gap: 2 }}>
              <span className="muted">{t(isScene ? 'scene.expression' : kind === 'common' && draft.target === 'negative' ? 'lib.negative_tags' : 'lib.prompt')}</span>
              <TagInput values={draft.prompt} onChange={(prompt) => setDraft({ ...draft, prompt })} placeholder={t('lib.tag_hint')} />
            </label>
            {kind !== 'common' && (
              <label className="col" style={{ gap: 2 }}>
                <span className="muted">{t('lib.negative')}</span>
                <TagInput values={draft.negative ?? []} onChange={(negative) => setDraft({ ...draft, negative })} />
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
              <div className="row">
                <label className="col" style={{ gap: 2 }}>
                  <span className="muted">{t('lib.rating')}</span>
                  <select value={draft.rating} onChange={(e) => setDraft({ ...draft, rating: e.target.value })}>
                    {rules.data?.ratings.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="col">{t('scene.folders')}
                  <select value={draft.folder ?? ''} onChange={(e) => setDraft({ ...draft, folder: e.target.value || undefined })}>
                    <option value="">{t('scene.unfiled')}</option>
                    {folderList.filter((folder) => folder.scope === draft.scope).map((folder) => (
                      <option key={folder.id} value={folder.id}>{folder.name}</option>
                    ))}
                  </select>
                </label>
              </div>
            )}
            {kind === 'compositions' && draft.moss_layout && <MossLayoutEditor key={draft.id} batch workId={workId} value={draft.moss_layout} onChange={moss_layout => setDraft({ ...draft, moss_layout })} onInvalid={setMossInvalid} />}
            {isScene && <div className="col">
              <label className="col">{t('scene.framing')}
                <TagInput values={framing?.prompt ?? []} onChange={(prompt) => updateFraming({ prompt })} placeholder={t('lib.tag_hint')} />
              </label>
              <label className="col">{t('scene.background')}
                <TagInput values={framing?.background ?? []} onChange={(background) => updateFraming({ background })} placeholder={t('lib.tag_hint')} />
              </label>
              <label className="col">{t('scene.framing_negative')}
                <TagInput values={framing?.negative ?? []} onChange={(negative) => updateFraming({ negative })} />
              </label>
            </div>}
            {(kind === 'compositions' || isScene) && (
              <div className="col" style={{ gap: 2 }}>
                <span className="muted">{t('lib.suggest_slots')}</span>
                <label className="row" style={{ gap: 4 }} title={t('lib.hide_outfit_hint')}>
                  <input type="checkbox" checked={!!framing?.hide_outfit} onChange={(e) => updateFraming({ hide_outfit: e.target.checked })} />
                  {t('lib.hide_outfit')}
                </label>
                {framing?.hide_outfit && <span className="faint small">{t('lib.hide_outfit_hint')}</span>}
                <div className="row" style={{ flexWrap: 'wrap' }}>
                  {rules.data?.slots.map((slot) => (
                    <label key={slot.id} className="row" style={{ gap: 4 }}>
                      <input
                        type="checkbox"
                        disabled={!!framing?.hide_outfit}
                        checked={(framing?.suggest_slots ?? []).includes(slot.id)}
                        onChange={(e) =>
                          updateFraming({
                            suggest_slots: e.target.checked ? [...(framing?.suggest_slots ?? []), slot.id] : (framing?.suggest_slots ?? []).filter((s) => s !== slot.id),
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
            <label className="col" style={{ gap: 2 }}>
              <span className="muted">{t('lib.group')}</span>
              <input list={`lib-groups-${kind}`} value={draft.group ?? ''} placeholder={t('lib.group_hint')} onChange={(e) => setDraft({ ...draft, group: e.target.value })} />
              <datalist id={`lib-groups-${kind}`}>
                {groups.map((g) => (
                  <option key={g} value={g} />
                ))}
              </datalist>
            </label>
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
            <div className="row">
              {conflict === draft.id && (
                <button onClick={reloadConflict}>{t('lib.reload_conflict')}</button>
              )}
              <button className="primary" disabled={!!draft.moss_layout && mossInvalid} onClick={save}>
                {t('common.save')}
              </button>
              {draft.scope && items.data?.[draft.id]?.scope === draft.scope && (
                <button
                  className="danger"
                  onClick={async () => {
                    if (!confirm(t('lib.delete_confirm', { id: isScene ? sceneName(draft.name) : draft.id }))) return;
                    try {
                      qc.setQueryData(key, await del(`/api/image/library/${kind}/${draft.id}?scope=${draft.scope}&work=${workId}&revision=${encodeURIComponent(draft.revision ?? "")}`));
                      setSelected(null);
                    } catch (err) {
                      fail(err);
                    }
                  }}
                >
                  {t('common.delete')}
                </button>
              )}
            </div>
          </>
        )}
      </div>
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
