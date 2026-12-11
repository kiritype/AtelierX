import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { ApiError, get, post } from '../../api';
import { t, tm, msgText, type ServerMsg } from '../../i18n';
import { SERVICE_NAMES } from './serviceSettings';
import { useToast } from '../Toasts';
import { finished } from '../../lib/lifecycle';
import { useReferenceNames } from './useReferenceNames';

type Job = {
  id: string;
  bulk_id?: string;
  status: string;
  kind?: string;
  service?: string;
  work_id: string;
  character_id: string;
  outfit_name?: string;
  outfit_id: string;
  expression_name?: string;
  expression_id: string;
  seed: number | null;
  title?: string;
  post_op?: string;
  tool_name?: string;
  progress?: ServerMsg | string | null;
  error?: ServerMsg | string | null;
  image_url?: string;
  created_at: string;
  finished_at?: string;
};
function RetryAction({ job, retry }: { job: Job; retry: () => void }) {
  if (!['failed', 'cancelled', 'interrupted'].includes(job.status)) return null;
  if (job.kind === 'style_explorer' || job.bulk_id) {
    const destination = job.kind === 'style_explorer'
      ? t('image_menu.explorer')
      : t('image_menu.tools') + ' → ' + t('bulk.title');
    return <span className="muted small">{t('queue.retry_in', { destination })}</span>;
  }
  return <button onClick={retry}>{t('queue.retry')}</button>;
}

type Queue = { paused: boolean; jobs: Job[]; gpu: { holder: string | null; label: ServerMsg | string; state_label: ServerMsg | string | null; waiting: { reason: ServerMsg | string } | null } };

const ORDER: Record<string, number> = { running: 0, cancelling: 0, queued: 1, failed: 2, interrupted: 2, cancelled: 3, done: 4 };

// Image menu → Generation queue: order, pause, retry, cancel; finished images show as thumbnails.
export default function ImageQueue() {
  const qc = useQueryClient();
  const toast = useToast();
  const queue = useQuery<Queue>({ queryKey: ['image-queue'], queryFn: () => get('/api/image/queue'), refetchInterval: 1500 });
  const [show, setShow] = useState<'all' | 'active' | 'done'>('all');
  const [big, setBig] = useState<string | null>(null);
  const data = queue.data;
  const names = useReferenceNames(data?.jobs.map((job) => job.work_id) ?? []);
  const act = async (url: string) => {
    try {
      await post(url);
      qc.invalidateQueries({ queryKey: ['image-queue'] });
    } catch (err) {
      toast({ text: err instanceof ApiError ? tm(err.msg) : String(err), tone: 'error' });
    }
  };
  const loadError = queue.isError && <div>
    <p className="error-text" role="alert">{t('queue.load_failed')}</p>
    <button type="button" disabled={queue.isFetching} onClick={() => void queue.refetch()}>{t('common.retry')}</button>
  </div>;
  if (!data) return <div className="pad image-queue">
    {loadError || <p role="status">{t('common.loading')}</p>}
  </div>;
  const jobs = [...data.jobs]
    .filter((j) => show === 'all' || (show === 'active' ? ['running', 'cancelling', 'queued'].includes(j.status) : !['running', 'cancelling', 'queued'].includes(j.status)))
    .sort((a, b) => (ORDER[a.status] ?? 5) - (ORDER[b.status] ?? 5) || (a.status === 'queued' ? a.created_at.localeCompare(b.created_at) : b.created_at.localeCompare(a.created_at)));
  const counts = data.jobs.reduce<Record<string, number>>((all, j) => ({ ...all, [j.status]: (all[j.status] ?? 0) + 1 }), {});

  return (
    <div className="pad col image-queue">
      {loadError}
      <div className="row">
        <strong>{data.paused ? t('queue.paused') : t('queue.running')}</strong>
        <span className="faint">
          {t('queue.counts', { running: (counts.running ?? 0) + (counts.cancelling ?? 0), queued: counts.queued ?? 0, done: counts.done ?? 0, failed: (counts.failed ?? 0) + (counts.interrupted ?? 0) })}
        </span>
        <span className="grow" />
        {data.paused ? (
          <button className="primary" onClick={() => act('/api/image/queue/resume')}>
            {t('queue.resume')}
          </button>
        ) : (
          <button onClick={() => act('/api/image/queue/pause')}>{t('queue.pause')}</button>
        )}
        <button onClick={() => confirm(t('queue.cancel_queued_confirm')) && act('/api/image/queue/cancel-queued')}>{t('queue.cancel_queued')}</button>
        <button onClick={() => act('/api/image/queue/clear-finished')}>{t('queue.clear_finished')}</button>
      </div>
      <div className="faint">
        GPU: {msgText(data.gpu.label)}
        {data.gpu.state_label ? ` · ${msgText(data.gpu.state_label)}` : ''}
        {data.gpu.waiting ? ` · ${msgText(data.gpu.waiting.reason)}` : ''}
      </div>
      <div className="seg" style={{ alignSelf: 'flex-start' }}>
        {(['all', 'active', 'done'] as const).map((s) => (
          <button key={s} className={show === s ? 'on' : ''} onClick={() => setShow(s)}>
            {t(`queue.show.${s}`)}
          </button>
        ))}
      </div>
      {jobs.length === 0 && <div className="empty">{t('queue.empty')}</div>}
      <div className="queue-list">
        {jobs.map((job) => (
          <div key={job.id} className={`queue-row status-${job.status}`}>
            {job.image_url ? (
              <img src={job.image_url} alt="" onClick={() => setBig(job.image_url!)} />
            ) : (
              <div className="queue-thumb">{t(`queue.status.${job.status}`)}</div>
            )}
            <div className="col grow" style={{ gap: 2 }}>
              <div>
                {job.kind === 'post' ? (
                  // Post-processing works on a tool-workspace image, not on a character combination.
                  <>
                    <strong>{t(`queue.post_op.${job.post_op}`)}</strong> · {job.tool_name ?? job.title?.split(' · ').pop()}
                  </>
                ) : (
                  <>
                    <strong title={`${job.work_id} · ${job.character_id}`}>{names.workName(job.work_id)} · {names.characterName(job.work_id, job.character_id)}</strong> · {job.outfit_name?.trim() || names.outfitName(job.work_id, job.character_id, job.outfit_id)} · {job.expression_name?.trim() || job.expression_id}
                  </>
                )}
                {job.service && job.service !== 'comfyui' && <span className="service-badge">{SERVICE_NAMES[job.service] ?? job.service}</span>}
                {job.kind && job.kind !== 'image' && <span className="chip">{t(`queue.kind.${job.kind}`) === `queue.kind.${job.kind}` ? job.kind : t(`queue.kind.${job.kind}`)}</span>}
              </div>
              <div className="faint">
                {t(`queue.status.${job.status}`)}
                {job.progress && ['running', 'cancelling'].includes(job.status) ? ` · ${msgText(job.progress)}` : ''}
                {job.seed != null ? ` · seed ${job.seed}` : ''}
              </div>
              {job.error && <div className="error-text">{msgText(job.error)}</div>}
            </div>
            <div className="row">
              {['queued', 'running'].includes(job.status) && <button onClick={() => act(`/api/image/jobs/${job.id}/cancel`)}>{t('common.cancel')}</button>}
              <RetryAction job={job} retry={() => act(`/api/image/jobs/${job.id}/retry`)} />
              {finished(job.status) && (
                <button className="ghost" onClick={() => act(`/api/image/jobs/${job.id}/remove`)}>
                  ×
                </button>
              )}
            </div>
          </div>
        ))}
      </div>
      {big && (
        <div className="overlay" onMouseDown={() => setBig(null)}>
          <img src={big} alt="" style={{ maxWidth: '92vw', maxHeight: '92vh', borderRadius: 6 }} />
        </div>
      )}
    </div>
  );
}
