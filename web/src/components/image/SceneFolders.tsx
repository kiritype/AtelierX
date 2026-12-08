import { useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { ApiError, del, put } from '../../api';
import { t, tm } from '../../i18n';
import type { LibraryScope, SceneFolder } from '../../lib/scenes';
import { useToast } from '../Toasts';
import { Dialog } from '../ui';

type Entry = { id: string; folder?: string; scope?: LibraryScope; revision?: string };

export function SceneFolderSelect({ folders, items, value, onChange }: {
  folders: SceneFolder[];
  items: { folder?: string }[];
  value: string;
  onChange: (id: string) => void;
}) {
  const counts = new Map<string, number>();
  for (const item of items) counts.set(item.folder ?? '', (counts.get(item.folder ?? '') ?? 0) + 1);
  return <label className="col">{t('scene.folders')}
    <select value={value} onChange={(event) => onChange(event.target.value)}>
      <option value="">{t('scene.all')} ({items.length})</option>
      <option value="unfiled">{t('scene.unfiled')} ({counts.get('') ?? 0})</option>
      {folders.map((folder) => <option key={folder.id} value={folder.id}>
        {folder.name} · {t('lib.scope.' + folder.scope)} ({counts.get(folder.id) ?? 0})
      </option>)}
    </select>
  </label>;
}

const UNFILED = 'unfiled';

export default function SceneFolders<T extends Entry>({
  workId, folders, folderId, items, checked, visibleIds, exportUrl, clearSelection, canDiscard, onFolder, onMove,
}: {
  workId: string;
  folders: SceneFolder[];
  folderId: string;
  items: T[];
  checked: string[];
  visibleIds: ReadonlySet<string>;
  exportUrl?: string;
  clearSelection: () => void;
  canDiscard: () => boolean;
  onFolder: (id: string, resetFilters?: boolean) => void;
  onMove: (items: Record<string, T>) => void;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const formId = useId();
  const [busy, setBusy] = useState(false);
  const [destination, setDestination] = useState('');
  const [folderDraft, setFolderDraft] = useState<{ name: string; scope: LibraryScope; original?: SceneFolder }>();
  const [removing, setRemoving] = useState<SceneFolder>();
  const checkedIds = new Set(checked);
  const checkedItems = items.filter((item) => checkedIds.has(item.id));
  const hiddenCount = checkedItems.filter((item) => !visibleIds.has(item.id)).length;
  const scope = checkedItems[0]?.scope;
  const canMove = scope && checkedItems.every((item) => item.scope === scope);
  const destinations = folders.filter((folder) => folder.scope === scope && folder.id !== folderId);
  const canMoveToUnfiled = folderId !== UNFILED;
  const validDestination = (destination === UNFILED && canMoveToUnfiled) || destinations.some((folder) => folder.id === destination);
  const active = folders.find((folder) => folder.id === folderId);
  const folderIsEmpty = active && (active.entry_count ?? items.filter((item) => item.folder === active.id).length) === 0;
  const queryKey = ['scene-folders', workId];

  function fail(error: unknown) {
    toast({ text: error instanceof ApiError ? tm(error.msg) : String(error), tone: 'error' });
  }

  function chooseFolder(id: string, resetFilters = false) {
    setDestination('');
    onFolder(id, resetFilters);
  }

  async function saveFolder() {
    if (!folderDraft || busy) return;
    const { name, scope, original } = folderDraft;
    if (!name.trim()) return;
    setBusy(true);
    try {
      const result = await put<{ id: string; folders: SceneFolder[] }>('/api/image/scene-folders', {
        work: workId, scope, name: name.trim(), id: original?.id, revision: original?.revision,
      });
      qc.setQueryData(queryKey, result.folders);
      if (!original) chooseFolder(result.id);
      setFolderDraft(undefined);
    } catch (error) {
      fail(error);
      await qc.invalidateQueries({ queryKey });
    } finally {
      setBusy(false);
    }
  }

  async function removeFolder() {
    if (!removing || busy) return;
    const { id, scope, revision } = removing;
    const params = new URLSearchParams({ work: workId, scope, revision });
    setBusy(true);
    try {
      qc.setQueryData(queryKey, await del<SceneFolder[]>('/api/image/scene-folders/' + id + '?' + params));
      if (folderId === id) chooseFolder('');
      setRemoving(undefined);
    } catch (error) {
      fail(error);
      await qc.invalidateQueries({ queryKey });
    } finally {
      setBusy(false);
    }
  }

  async function move() {
    if (!canMove || !validDestination || !canDiscard()) return;
    const name = destinations.find((folder) => folder.id === destination)?.name ?? t('scene.unfiled');
    setBusy(true);
    try {
      onMove(await put<Record<string, T>>('/api/image/scene-folders/move', {
        work: workId, scope, folder: destination === UNFILED ? '' : destination,
        revisions: Object.fromEntries(checkedItems.map((item) => [item.id, item.revision])),
      }));
      setDestination('');
      toast({ text: t('scene.moved', { n: checkedItems.length, name }),
        action: { label: t('scene.open_folder'), run: () => chooseFolder(destination, true) } });
    } catch (error) {
      fail(error);
      await qc.invalidateQueries({ queryKey: ['image-lib', 'expressions', workId] });
    } finally {
      setBusy(false);
    }
  }

  return <div className="col pad scene-folder-controls">
    <SceneFolderSelect folders={folders} items={items} value={folderId} onChange={chooseFolder} />
    <div className="row scene-folder-actions">
      <button disabled={busy} onClick={() => setFolderDraft({ name: '', scope: active?.scope ?? 'work' })}>{t('scene.new_folder')}</button>
      {active && <>
        <button disabled={busy} onClick={() => setFolderDraft({ name: active.name, scope: active.scope, original: active })}>{t('scene.rename_folder')}</button>
        <button disabled={busy || !folderIsEmpty} title={!folderIsEmpty ? t('server.image.scene.folder_not_empty') : undefined} onClick={() => setRemoving(active)}>{t('scene.delete_folder')}</button>
      </>}
    </div>
    {checkedItems.length > 0 && <section className="scene-selection col" aria-label={t('scene.selection_actions')}>
      <div className="row scene-folder-actions">
        <div className="grow" role="status">
          <strong>{t('scene.selected', { n: checkedItems.length })}</strong>
          {hiddenCount > 0 && <div className="warn-text small">{t('scene.selected_hidden', { n: hiddenCount })}</div>}
        </div>
        <button className="small" onClick={() => { setDestination(''); clearSelection(); }}>{t('lib.share.uncheck')}</button>
      </div>
      <div className="row scene-folder-actions">
        <select className="grow" aria-label={t('scene.move_destination')} value={validDestination ? destination : ''} disabled={!canMove || busy} onChange={(event) => setDestination(event.target.value)}>
          <option value="">{t('scene.move_destination')}</option>
          {canMoveToUnfiled && <option value={UNFILED}>{t('scene.unfiled')}</option>}
          {destinations.map((folder) => <option key={folder.id} value={folder.id}>{folder.name}</option>)}
        </select>
        <button disabled={!canMove || !validDestination || busy} onClick={move}>{t('scene.move', { n: checkedItems.length })}</button>
      </div>
      {!canMove && <span className="faint small">{t('scene.move_scope')}</span>}
      <div><a className="button small" href={exportUrl}>{t('lib.share.export_checked', { n: checkedItems.length })}</a></div>
    </section>}
    {folderDraft && <Dialog title={t(folderDraft.original ? 'scene.rename_folder' : 'scene.new_folder')} onClose={() => { if (!busy) setFolderDraft(undefined); }}
      actions={<button className="primary" disabled={busy || !folderDraft.name.trim()} form={formId} type="submit">{t('common.save')}</button>}>
      <form id={formId} className="col" onSubmit={(e) => { e.preventDefault(); void saveFolder(); }}>
        <label className="col">{t('scene.folder_name')}
          <input autoFocus value={folderDraft.name} maxLength={200} onChange={(e) => setFolderDraft({ ...folderDraft, name: e.target.value })} />
        </label>
        {!folderDraft.original && <label className="col">{t('lib.share.scope')}
          <select value={folderDraft.scope} onChange={(e) => setFolderDraft({ ...folderDraft, scope: e.target.value as LibraryScope })}>
            <option value="work">{t('lib.scope.work')}</option><option value="global">{t('lib.scope.global')}</option>
          </select>
        </label>}
      </form>
    </Dialog>}
    {removing && <Dialog title={t('scene.delete_folder')} onClose={() => { if (!busy) setRemoving(undefined); }}
      actions={<button className="danger" disabled={busy} onClick={removeFolder}>{t('common.delete')}</button>}>
      <p>{t('scene.delete_folder_confirm', { name: removing.name })}</p>
    </Dialog>}
  </div>;
}
