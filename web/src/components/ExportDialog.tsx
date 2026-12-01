import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { ApiError, get, post } from '../api';
import { t, tm } from '../i18n';
import { useToast } from './Toasts';
import { Dialog } from './ui';

type ExportUiState = { works?: Record<string, { last_export_target?: string }> };
type DesktopWindow = Window & { pywebview?: { api?: { pick_export_folder?: () => Promise<string | null> } } };
const folderPicker = () => (window as DesktopWindow).pywebview?.api?.pick_export_folder;

export default function ExportDialog({ workId, onClose, openItem }: { workId: string; onClose: () => void; openItem?: (path: string) => void }) {
  const toast = useToast();
  const ui = useQuery<ExportUiState>({
    queryKey: ['export-ui-state', workId],
    queryFn: () => get('/api/ui-state'),
    refetchOnMount: 'always',
    staleTime: 0,
  });
  const [editedTarget, setTarget] = useState<string | null>(null);
  const target = editedTarget ?? ui.data?.works?.[workId]?.last_export_target ?? '';
  const [checkedTarget, setCheckedTarget] = useState('');
  const [canPick, setCanPick] = useState(() => !!folderPicker());
  const [picking, setPicking] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  useEffect(() => {
    const update = () => setCanPick(!!folderPicker());
    window.addEventListener('pywebviewready', update);
    update();
    return () => window.removeEventListener('pywebviewready', update);
  }, []);
  useEffect(() => {
    const timer = setTimeout(() => setCheckedTarget(target.trim()), 500);
    return () => clearTimeout(timer);
  }, [target]);
  const preview = useQuery({
    queryKey: ['export-preview', workId, checkedTarget],
    queryFn: () => get(`/api/works/${workId}/export/preview${checkedTarget ? `?target=${encodeURIComponent(checkedTarget)}` : ''}`),
  });
  const previewReady = target.trim() === checkedTarget && preview.isSuccess && !preview.isFetching;
  const state = previewReady ? preview.data?.target : undefined;
  const checks = useQuery({ queryKey: ['check', workId], queryFn: () => get(`/api/works/${workId}/check`) });
  const [snapshot, setSnapshot] = useState(true);
  const [release, setRelease] = useState('');
  const [overwrite, setOverwrite] = useState(false);
  const [error, setError] = useState('');
  const errors = (checks.data ?? []).filter((i: any) => i.level === 'error');
  const warnings = (checks.data ?? []).filter((i: any) => i.level === 'warning');

  async function pickFolder() {
    const pick = folderPicker();
    if (!pick || picking || submittingRef.current) return;
    setPicking(true);
    setError('');
    try {
      const folder = await pick();
      if (folder) setTarget(folder);
    } catch {
      setError(t('export.pick_failed'));
    } finally {
      setPicking(false);
    }
  }

  return (
    <Dialog
      title={t('export.title')}
      onClose={onClose}
      actions={
        <button
          className="primary"
          disabled={!checkedTarget || !previewReady || picking || submitting || !!preview.data?.clash || !!preview.data?.blocked || (!!state?.files && !overwrite)}
          onClick={async () => {
            if (!previewReady || submittingRef.current) return;
            // Errors left in the work (checks panel) are shown above; exporting anyway is the user's call.
            if (errors.length && !confirm(t('export.errors_confirm', { n: errors.length }))) return;
            submittingRef.current = true;
            setSubmitting(true);
            setError('');
            try {
              await post(`/api/works/${workId}/export`, { target: checkedTarget, overwrite, snapshot, release: release || null });
              toast({ text: t('export.started') });
              onClose();
            } catch (err) {
              setError(err instanceof ApiError ? tm(err.msg) : String(err));
            } finally {
              submittingRef.current = false;
              setSubmitting(false);
            }
          }}
        >
          {t('export.run')}
        </button>
      }
    >
      <div className="row">
        <label className="grow">
          {t('export.target')}
          <input autoFocus value={target} placeholder="C:\\…\\export" disabled={picking || submitting}
            onChange={(e) => { setTarget(e.target.value); setError(''); }} />
          <span className="faint">{t('export.target_note')}</span>
        </label>
        {canPick && <button type="button" disabled={picking || submitting} onClick={() => void pickFolder()}>{t('export.pick_folder')}</button>}
      </div>
      {preview.isError && target.trim() === checkedTarget && <div>
        <span className="error-text" role="alert">{t('export.preview_failed')}</span>
        <button type="button" disabled={preview.isFetching} onClick={() => void preview.refetch()}>{t('common.retry')}</button>
      </div>}
      {target.trim() && !previewReady && (target.trim() !== checkedTarget || preview.isFetching) &&
        <span className="faint" role="status">{t('common.loading')}</span>}
      <div style={{ maxHeight: 200, overflow: 'auto', border: '1px solid var(--border)', borderRadius: 6, padding: 6 }}>
        {(preview.data?.include ?? []).map((p: string) => (
          <div key={p}>✓ {p}</div>
        ))}
        {preview.data?.keywords_file && <div>✓ {preview.data.keywords_file}</div>}
        {(preview.data?.skip ?? []).map((s: any) => (
          <div key={s.path} className="faint">
            − {s.path} ({t(`export.skip.${s.reason}`)})
          </div>
        ))}
      </div>
      {previewReady && preview.data?.blocked && <div className="error-text">{tm(preview.data.blocked)}</div>}
      {preview.data?.clash && <div className="error-text">{t('export.name_clash', { path: preview.data.clash })}</div>}
      {!preview.data?.blocked && state?.exists && state.files > 0 && (
        <div className="warn-text">
          {t('export.not_empty', { n: state.files })}
          {state.leftovers.length > 0 && (
            <>
              {' '}
              {t('export.leftovers', { n: state.leftovers.length })}
              <div className="mono faint" style={{ maxHeight: 100, overflow: 'auto' }}>
                {state.leftovers.map((f: string) => (
                  <div key={f}>{f}</div>
                ))}
              </div>
            </>
          )}
        </div>
      )}
      {checks.data && (
        <div className={errors.length ? 'error-text' : warnings.length ? 'warn-text' : 'faint'}>
          {errors.length || warnings.length ? t('export.check_counts', { errors: errors.length, warnings: warnings.length }) : t('export.check_clean')}
        </div>
      )}
      {errors.length > 0 && (
        <div className="col" style={{ gap: 2, maxHeight: 120, overflow: 'auto' }}>
          {errors.slice(0, 20).map((issue: any, n: number) => (
            <div key={n} className="small">
              {issue.path && openItem ? (
                <a
                  href="#"
                  onClick={(e) => {
                    e.preventDefault();
                    onClose();
                    openItem(issue.path);
                  }}
                >
                  {issue.path}
                </a>
              ) : (
                <span className="faint">{issue.path ?? t('export.check_work')}</span>
              )}{' '}
              — {tm(issue.message)}
            </div>
          ))}
        </div>
      )}
      <label className="row" style={{ flexDirection: 'row' }}>
        <input type="checkbox" checked={overwrite} onChange={(e) => setOverwrite(e.target.checked)} /> {t('export.overwrite')}
      </label>
      <label className="row" style={{ flexDirection: 'row' }}>
        <input type="checkbox" checked={snapshot} onChange={(e) => setSnapshot(e.target.checked)} /> {t('export.snapshot')}
      </label>
      {snapshot && <input placeholder={t('export.release_hint')} value={release} onChange={(e) => setRelease(e.target.value)} />}
      {error && <div className="error-text">{error}</div>}
    </Dialog>
  );
}
