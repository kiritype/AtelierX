import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { ApiError, post } from '../../api';
import { t, tm } from '../../i18n';
import { useToast } from '../Toasts';

type Scope = { work?: string; character?: string; outfit?: string; scene_folder?: string };

export function DeploymentExport({ scope, close, fail }: { scope: Scope; close: () => void; fail: (err: unknown) => void }) {
  const toast = useToast();
  const filters = { work: scope.work, character: scope.character, outfit: scope.outfit, scene_folder: scope.scene_folder };
  const plan = useQuery<{ count: number; files: Record<string, string>; missing: string[]; collisions: string[] }>({
    queryKey: ['gallery-export', filters],
    queryFn: () => post('/api/image/gallery/export/plan', { filters }),
  });
  const preview = plan.isSuccess && !plan.isFetching ? plan.data : undefined;
  const [busy, setBusy] = useState(false);
  const [strip, setStrip] = useState(false);
  const download = async () => {
    setBusy(true);
    try {
      const response = await fetch('/api/image/gallery/export', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filters, allow_partial: true, strip_metadata: strip }), credentials: 'same-origin',
      });
      if (!response.ok) {
        const data = await response.json().catch(() => null);
        throw new ApiError(response.status, data?.error ?? { key: 'error.unknown', text: response.statusText });
      }
      const name = /filename="?([^";]+)"?/.exec(response.headers.get('content-disposition') ?? '')?.[1] ?? 'adopted.zip';
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement('a'); link.href = url; link.download = name; link.click();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      toast({ text: t('gallery.exported', { n: preview?.count ?? 0 }) }); close();
    } catch (err) { fail(err); } finally { setBusy(false); }
  };
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="dialog col" style={{ width: 520 }}>
        <h3>{t('gallery.export')}</h3><p className="faint">{t('gallery.export_about')}</p>
        <label className="row" style={{ gap: 4, flexDirection: 'row' }}>
          <input type="checkbox" checked={strip} onChange={(e) => setStrip(e.target.checked)} />{t('gallery.strip_metadata')}
        </label>
        {(plan.isPending || plan.isFetching) && <p role="status">{t('common.loading')}</p>}
        {plan.isError && !plan.isFetching && <div className="col">
          <p className="warn-text" role="alert">{t('gallery.export_plan_error', {
            error: plan.error instanceof ApiError ? tm(plan.error.msg) : plan.error.message,
          })}</p>
          <button onClick={() => void plan.refetch()}>{t('common.retry')}</button>
        </div>}
        {preview && <>
          <div>{t('gallery.export_count', { n: preview.count })}</div>
          <details>
            <summary>{t('gallery.export_mapping', { n: Object.keys(preview.files).length })}</summary>
            <div
              className="mono small faint col"
              style={{ maxHeight: 180, overflow: 'auto', gap: 4, padding: '6px 0 6px 12px' }}
            >
              {Object.entries(preview.files).map(([destination, source]) => (
                <div key={`${source}\0${destination}`} style={{ overflowWrap: 'anywhere' }}>
                  {source} → {destination}
                </div>
              ))}
            </div>
          </details>
          {preview.missing.length > 0 && <div className="warn-text">
            {t('gallery.export_missing', { n: preview.missing.length })}
            <div className="mono small faint" style={{ maxHeight: 140, overflow: 'auto', whiteSpace: 'pre-line' }}>
              {preview.missing.join('\n')}
            </div>
          </div>}
          {preview.collisions.length > 0 && <div className="warn-text">{t('gallery.export_collision', { paths: preview.collisions.join(', ') })}</div>}
        </>}
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button onClick={close}>{t('common.cancel')}</button>
          <button className="primary" disabled={busy || !preview?.count || !!preview?.collisions.length} onClick={download}>{t('gallery.download_zip')}</button>
        </div>
      </div>
    </div>
  );
}
