import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { ApiError, get, post } from '../api';
import { t, tm } from '../i18n';
import { useToast } from './Toasts';
import { diffLines } from '../lib/diff';
import { snapshotTime, type SnapshotChange, type SnapshotFile, type SnapshotSummary } from '../types';

const split = (text?: string | null) => text == null ? [] : text.split(/\r?\n/);

function CompareError({ retry }: { retry: () => void }) {
  return (
    <div className="pad">
      <p className="error-text" role="alert">{t('history.compare_failed')}</p>
      <button onClick={retry}>{t('common.retry')}</button>
    </div>
  );
}

export default function CompareTab({ workId, snapshot }: { workId: string; snapshot: string }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [against, setAgainst] = useState('current');
  const [selected, setSelected] = useState<string | null>(null);
  const [showDiff, setShowDiff] = useState(true);
  const snaps = useQuery<SnapshotSummary[]>({ queryKey: ['snapshots', workId], queryFn: () => get(`/api/works/${workId}/snapshots`) });
  const info = snaps.data?.find(s => s.id === snapshot);
  const changes = useQuery<SnapshotChange[]>({
    queryKey: ['diff', workId, snapshot, against],
    queryFn: () => get(`/api/works/${workId}/snapshots/${snapshot}/diff?against=${against}`),
  });
  const path = info && snaps.isSuccess && changes.isSuccess && changes.data.some(c => c.path === selected) ? selected : null;
  const file = useQuery<SnapshotFile>({
    queryKey: ['snapfile', workId, snapshot, path, against],
    queryFn: () => get(`/api/works/${workId}/snapshots/${snapshot}/file?path=${encodeURIComponent(path!)}&against=${against}`),
    enabled: !!path,
  });

  const [restoring, setRestoring] = useState(false);
  const point = (id: string) => {
    const record = snaps.data?.find(s => s.id === id);
    const time = record?.created_at?.slice(0, 19).replace('T', ' ');
    const fraction = /^\d{8}T\d{6}(\d{3})-/.exec(id)?.[1];
    const when = time ? time + (fraction ? `.${fraction}` : '') : snapshotTime(id);
    return record?.label ? `${when} · ${record.label}` : when;
  };
  const target = t('history.target', { point: point(snapshot) });
  const absent = file.data?.snapshot === null && !file.data.binary;

  async function restore(paths?: string[]) {
    const prompt = paths ? t(absent ? 'history.absent' : 'history.restore_file_confirm') : t('history.restore_all_confirm');
    if (restoring || !confirm([target, ...(paths ?? []), prompt].join('\n'))) return;
    setRestoring(true);
    try {
      const changed = await post<string[]>(`/api/works/${workId}/snapshots/${snapshot}/restore`, { paths });
      for (const key of ['tree', 'snapshots', 'check', 'item', 'diff', 'snapfile', 'work-covers']) qc.invalidateQueries({ queryKey: [key, workId] });
      if (changed.length) qc.invalidateQueries({ queryKey: ['works'] });
      toast({ text: changed.length ? t('history.restored_n', { n: changed.length }) : t('history.nothing_to_restore') });
    } catch (err) {
      toast({ text: err instanceof ApiError ? tm(err.msg) : String(err), tone: 'error' });
    } finally {
      setRestoring(false);
    }
  }

  const lines =
    file.isSuccess && !file.data.binary && showDiff
      ? against === 'current'
        ? diffLines(split(file.data.snapshot), split(file.data.current))
        : diffLines(split(file.data.parent), split(file.data.snapshot))
      : null;

  return (
    <div style={{ display: 'grid', gridTemplateColumns: '240px 1fr', height: '100%' }}>
      <div style={{ borderRight: '1px solid var(--border)', overflow: 'auto' }}>
        <div className="pad col" style={{ gap: 6 }}>
          <strong title={snapshot} style={{ overflowWrap: 'anywhere' }}>
            {target}
            {info && ` · ${t(`reason.${info.reason}`)}`}
          </strong>
          <select aria-label={t('history.compare_tab')} value={against} onChange={(e) => {
            setSelected(null);
            setAgainst(e.target.value);
          }}>
            <option value="current">{t('history.vs_current')}</option>
            <option value="parent">{t('history.vs_parent')}</option>
          </select>
          {info && <div className="muted small" style={{ overflowWrap: 'anywhere' }}>
            {against === 'current' ? point(snapshot) : info.parent ? point(info.parent) : t('history.initial')}
            {' → '}{against === 'current' ? t('history.current') : point(snapshot)}
          </div>}
          <button disabled={!info || !snaps.isSuccess || !changes.isSuccess || restoring} onClick={() => restore()}>{t('history.restore_all')}</button>
        </div>
        {snaps.isError || changes.isError || (snaps.isSuccess && !info) ? (
          <CompareError retry={() => { void snaps.refetch(); void changes.refetch(); }} />
        ) : snaps.isPending || changes.isPending ? (
          <div className="empty" role="status">{t('common.loading')}</div>
        ) : changes.data.length === 0 ? (
          <div className="empty">{t('history.no_changes')}</div>
        ) : changes.data.map(c => (
          <button key={c.path} className={`tree-row${c.path === path ? ' sel' : ''}`} style={{ width: '100%', textAlign: 'left' }}
            aria-pressed={c.path === path} onClick={() => setSelected(c.path)}>
            <span style={{ width: 14 }}>{{ added: '+', deleted: '−', modified: '~' }[c.change]}</span>
            <span className="grow" style={{ whiteSpace: 'normal', overflowWrap: 'anywhere' }}>{c.path}</span>
          </button>
        ))}
      </div>
      <div style={{ overflow: 'auto' }}>
        {path && (
          <div className="row wrap pad" style={{ borderBottom: '1px solid var(--border)' }}>
            <strong className="grow" style={{ overflowWrap: 'anywhere' }}>{path}</strong>
            {file.isSuccess && !file.data.binary && (
              <label className="row faint">
                <input type="checkbox" checked={showDiff} onChange={(e) => setShowDiff(e.target.checked)} /> {t('history.show_diff')}
              </label>
            )}
            {file.isSuccess && <button disabled={restoring} onClick={() => restore([path])}>{t('history.restore_file')}</button>}
          </div>
        )}
        {path && file.isError && <CompareError retry={() => void file.refetch()} />}
        {path && file.isPending && <div className="pad" role="status">{t('common.loading')}</div>}
        {path && file.isSuccess && absent && <p className="pad warn-text">{t('history.absent')}</p>}
        {path && file.isSuccess && (file.data.binary ? <p className="pad faint">{t('history.cover_archive')}</p> : (
          <pre className="mono" style={{ margin: 0, padding: 12, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
            {lines
              ? lines.map((l, i) => (
                  <div key={i} style={{ background: l.op === '-' ? 'var(--danger-bg)' : l.op === '+' ? 'var(--success-bg)' : undefined }}>
                    {l.op} {l.text}
                  </div>
                ))
              : file.data?.snapshot}
          </pre>
        ))}
      </div>
    </div>
  );
}
