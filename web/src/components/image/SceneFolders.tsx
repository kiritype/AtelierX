import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { ApiError, put } from '../../api';
import { t, tm } from '../../i18n';
import type { LibraryScope, SceneFolder } from '../../lib/scenes';
import { useToast } from '../Toasts';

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

export default function SceneFolders<T extends Entry>({ workId, folders, folderId, items, checked, canDiscard, onFolder, onMove }: {
  workId: string;
  folders: SceneFolder[];
  folderId: string;
  items: T[];
  checked: string[];
  canDiscard: () => boolean;
  onFolder: (id: string) => void;
  onMove: (items: Record<string, T>) => void;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [destination, setDestination] = useState('');
  const checkedItems = items.filter((item) => checked.includes(item.id));
  const scope = checkedItems[0]?.scope;
  const canMove = scope && checkedItems.every((item) => item.scope === scope);
  const destinations = folders.filter((folder) => folder.scope === scope && folder.id !== folderId);
  const active = folders.find((folder) => folder.id === folderId);

  function fail(error: unknown) {
    toast({ text: error instanceof ApiError ? tm(error.msg) : String(error), tone: 'error' });
  }

  async function saveFolder(scope: LibraryScope, folder?: SceneFolder) {
    const name = prompt(t('scene.folder_name'), folder?.name ?? '')?.trim();
    if (!name) return;
    setBusy(true);
    try {
      const result = await put<{ id: string; folders: SceneFolder[] }>('/api/image/scene-folders', {
        work: workId, scope, name, id: folder?.id, revision: folder?.revision,
      });
      qc.setQueryData(['scene-folders', workId], result.folders);
      onFolder(result.id);
      setDestination('');
    } catch (error) {
      fail(error);
      await qc.invalidateQueries({ queryKey: ['scene-folders', workId] });
    } finally {
      setBusy(false);
    }
  }

  async function move() {
    if (!canMove || !destination || !canDiscard()) return;
    setBusy(true);
    try {
      onMove(await put<Record<string, T>>('/api/image/scene-folders/move', {
        work: workId, scope, folder: destination === 'unfiled' ? '' : destination,
        revisions: Object.fromEntries(checkedItems.map((item) => [item.id, item.revision])),
      }));
      setDestination('');
    } catch (error) {
      fail(error);
      await qc.invalidateQueries({ queryKey: ['image-lib', 'expressions', workId] });
    } finally {
      setBusy(false);
    }
  }

  return <div className="col pad">
    <SceneFolderSelect folders={folders} items={items} value={folderId} onChange={(id) => { setDestination(''); onFolder(id); }} />
    <div className="row" style={{ flexWrap: 'wrap' }}>
      <button disabled={busy} onClick={() => saveFolder('work')}>{t('scene.new_work_folder')}</button>
      <button disabled={busy} onClick={() => saveFolder('global')}>{t('scene.new_global_folder')}</button>
      {active && <button disabled={busy} onClick={() => saveFolder(active.scope, active)}>{t('scene.rename_folder')}</button>}
    </div>
    {checkedItems.length > 0 && <div className="row" style={{ flexWrap: 'wrap' }}>
      <select aria-label={t('scene.move_destination')} value={destination} disabled={!canMove || busy} onChange={(event) => setDestination(event.target.value)}>
        <option value="">{t('scene.move_destination')}</option>
        <option value="unfiled">{t('scene.unfiled')}</option>
        {destinations.map((folder) => <option key={folder.id} value={folder.id}>{folder.name}</option>)}
      </select>
      <button disabled={!canMove || !destination || busy} onClick={move}>{t('scene.move', { n: checkedItems.length })}</button>
      {!canMove && <span className="faint small">{t('scene.move_scope')}</span>}
    </div>}
  </div>;
}
