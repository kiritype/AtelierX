import { useQuery } from '@tanstack/react-query';
import { useId, useMemo, useRef, useState } from 'react';
import { get, q } from '../api';
import { t } from '../i18n';
import { diffLines } from '../lib/diff';
import type { Item } from '../types';
import { Dialog } from './ui';

type Meta = Record<string, unknown>;
type Choice = 'local' | 'disk';
export type SaveResolution = { body: string; hash: string; metaChanges: Meta };

function sameValue(left: unknown, right: unknown) {
  const sortedJson = (value: unknown) => JSON.stringify(value ?? null, (_, current) =>
    current && typeof current === 'object' && !Array.isArray(current)
      ? Object.fromEntries(Object.keys(current).sort().map((key) => [key, current[key]]))
      : current);
  return sortedJson(left) === sortedJson(right);
}

function compareMetadata(base: Meta, local: Meta, disk: Meta) {
  const keys = new Set([...Object.keys(base), ...Object.keys(local)]);
  const changes: [string, unknown][] = [];
  const conflicts: { key: string; local: unknown; disk: unknown }[] = [];
  for (const key of keys) {
    if (sameValue(base[key], local[key]) || sameValue(disk[key], local[key])) continue;
    if (sameValue(base[key], disk[key])) changes.push([key, local[key] ?? null]);
    else conflicts.push({ key, local: local[key], disk: disk[key] });
  }
  return { changes, conflicts };
}

function displayValue(value: unknown) {
  return value == null ? t('editor.conflict_no_value') : JSON.stringify(value, null, 2);
}

export default function SaveConflictDialog({ workId, path, body, meta, baseMeta, error, onSave, onClose }: {
  workId: string;
  path: string;
  body: string;
  meta: Meta;
  baseMeta: Meta;
  error: string;
  onSave: (result: SaveResolution) => Promise<boolean>;
  onClose: () => void;
}) {
  const latest = useQuery<Item>({
    queryKey: ['save-conflict', workId, path],
    queryFn: () => get(`/api/works/${workId}/file?path=${q(path)}`),
    retry: false,
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
  const [draft, setDraft] = useState(body);
  const [choices, setChoices] = useState<{ hash: string; values: Record<string, Choice> }>();
  const [showDiff, setShowDiff] = useState(false);
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const group = useId();
  const disk = latest.data;
  const metadata = useMemo(() => compareMetadata(baseMeta, meta, disk?.meta ?? {}), [baseMeta, meta, disk]);
  const picked = choices?.hash === disk?.hash ? choices?.values : undefined;
  const lines = useMemo(() => showDiff && disk ? diffLines(disk.body.split('\n'), draft.split('\n')) : [], [showDiff, disk, draft]);
  const ready = disk && !disk.meta_error && latest.isSuccess && !latest.isFetching &&
    metadata.conflicts.every(({ key }) => picked?.[key]);

  async function save() {
    if (!disk || !ready || sending.current) return;
    sending.current = true;
    setBusy(true);
    const metaChanges = Object.fromEntries([
      ...metadata.changes,
      ...metadata.conflicts.filter(({ key }) => picked?.[key] === 'local').map(({ key, local }) => [key, local ?? null]),
    ]);
    try {
      await onSave({ body: draft, hash: disk.hash, metaChanges });
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  return <Dialog className="wide" title={t('editor.conflict_title')} onClose={() => { if (!busy) onClose(); }} actions={
    <button type="button" className="primary" disabled={!ready || busy} onClick={() => void save()}>{t('editor.conflict_save')}</button>
  }>
    <p>{t('editor.conflict_help')}</p>
    {latest.isFetching && <p role="status">{t('common.loading')}</p>}
    {latest.isError && <div className="row">
      <p className="error-text" role="alert">{t('editor.reload_failed')}</p>
      <button type="button" onClick={() => void latest.refetch()}>{t('common.retry')}</button>
    </div>}
    {error && <p className="error-text" role="alert">{error}</p>}
    {disk?.meta_error && <p className="error-text" role="alert">{t('editor.conflict_bad_metadata')}</p>}
    {disk && <>
      <div className="row wrap">
        <label className="col grow">{t('editor.conflict_disk')}
          <textarea readOnly className="mono" rows={10} value={disk.body} />
        </label>
        <label className="col grow">{t('editor.conflict_result')}
          <textarea className="mono" rows={10} value={draft} disabled={busy} onChange={(event) => setDraft(event.target.value)} />
        </label>
      </div>
      <label className="row">
        <input type="checkbox" checked={showDiff} onChange={(event) => setShowDiff(event.target.checked)} />
        {t('history.show_diff')}
      </label>
      {showDiff && <pre className="mono" style={{ maxHeight: 180, overflow: 'auto', whiteSpace: 'pre-wrap' }}>
        {lines.map(({ op, text }, index) => <div key={index} style={{ background: op === '-' ? 'var(--danger-bg)' : op === '+' ? 'var(--success-bg)' : undefined }}>
          {op} {text}
        </div>)}
      </pre>}
      {metadata.conflicts.map(({ key, local, disk: diskValue }) =>
        <fieldset key={key} disabled={busy || latest.isFetching}>
          <legend>{key}</legend>
          {(['disk', 'local'] as const).map((choice) => <label key={choice}>
            <input type="radio" name={`${group}-${key}`} checked={picked?.[key] === choice}
              onChange={() => setChoices({ hash: disk.hash, values: { ...picked, [key]: choice } })} />
            {t(choice === 'disk' ? 'editor.conflict_disk' : 'editor.conflict_local')}
            <pre className="mono" style={{ whiteSpace: 'pre-wrap' }}>{displayValue(choice === 'disk' ? diskValue : local)}</pre>
          </label>)}
        </fieldset>)}
    </>}
  </Dialog>;
}
