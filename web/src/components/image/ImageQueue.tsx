import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { ApiError, get, post } from '../../api';
import { t, tm, msgText } from '../../i18n';
import type { ClearQueueRequest, ImageQueueJob as Job, ImageQueueResponse } from '../../imageTypes';
import { SERVICE_NAMES } from './serviceSettings';
import { useToast } from '../Toasts';
import { finished, unfinished } from '../../lib/lifecycle';
import { useReferenceNames } from './useReferenceNames';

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

const ORDER: Record<string, number> = { running: 0, cancelling: 0, queued: 1, failed: 2, interrupted: 2, cancelled: 3, done: 4 };

function JobTitle({ job, names }: { job: Job; names: ReturnType<typeof useReferenceNames> }) {
  const work = job.work_id ?? '';
  const character = job.character_id ?? '';
  const workName = names.workName(work);
  if (!job.kind || job.kind === 'image') {
    const identity = [workName, names.characterName(work, character)].filter(Boolean).join(' · ');
    const details = [
      job.outfit_name?.trim() || names.outfitName(work, character, job.outfit_id ?? ''),
      job.expression_name?.trim() || job.expression_id,
    ].filter(Boolean).join(' · ');
    return <>
      <strong title={[work, character].filter(Boolean).join(' · ')}>{identity || t('queue.kind.image')}</strong>
      {details && ' · ' + details}
    </>;
  }

  if (job.kind === 'post') {
    const op = `queue.post_op.${job.post_op}`;
    const label = t(op) === op ? t('queue.kind.post') : t(op);
    const tool = job.tool_name?.trim() || msgText(job.title).split(' · ').pop()?.trim();
    return <><strong>{label}</strong>{tool && ' · ' + tool}</>;
  }

  const kind = job.kind === 'single' && job.is_reference ? 'reference' : job.kind;
  const key = `queue.kind.${kind}`;
  const label = t(key) === key ? t(kind.startsWith('bulk_') ? 'bulk.title' : 'queue.kind.image') : t(key);
  // Single-image titles in older queue responses can contain the prompt itself.
  let title = label;
  if (kind === 'tag') title = msgText(job.title).trim() || label;
  if (kind === 'lab' && job.lab_index) title += ' #' + job.lab_index;
  const scene = kind === 'reference' && job.expression_name?.trim();
  return <strong>{[workName, title, scene].filter(Boolean).join(' · ')}</strong>;
}

// Image menu → Generation queue: order, pause, retry, cancel; finished images show as thumbnails.
export default function ImageQueue() {
  const qc = useQueryClient();
  const toast = useToast();
  const queue = useQuery<ImageQueueResponse>({ queryKey: ['image-queue'], queryFn: () => get('/api/image/queue'), refetchInterval: 1500 });
  const [show, setShow] = useState<'all' | 'active' | 'done'>('all');
  const [big, setBig] = useState<string | null>(null);
  const data = queue.data;
  const names = useReferenceNames(data?.jobs.map((job) => job.work_id ?? '') ?? []);
  const act = async (url: string, body?: ClearQueueRequest) => {
    try {
      if (body) await post(url, body);
      else await post(url);
    } catch (err) {
      toast({ text: err instanceof ApiError ? tm(err.msg) : String(err), tone: 'error' });
    } finally {
      qc.invalidateQueries({ queryKey: ['image-queue'] });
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
    .filter(j => show === 'all' || (show === 'active' ? unfinished(j.status) : finished(j.status)))
    .sort((a, b) => (ORDER[a.status] ?? 5) - (ORDER[b.status] ?? 5) || (a.status === 'queued' ? a.created_at.localeCompare(b.created_at) : b.created_at.localeCompare(a.created_at)));
  const counts = data.status_counts ?? data.jobs.reduce<Record<string, number>>((totals, job) => {
    totals[job.status] = (totals[job.status] ?? 0) + 1;
    return totals;
  }, {});
  const status = data.paused ? 'queue.paused' : counts.running ? 'queue.running' :
    counts.cancelling ? 'queue.status.cancelling' : counts.queued ? 'queue.status.queued' : 'queue.idle';
  const summary = Object.keys(ORDER).filter(key => counts[key])
    .map(key => t('queue.count', { state: t('queue.status.' + key), n: counts[key] })).join(' · ');
  const expected = { done: counts.done ?? 0, cancelled: counts.cancelled ?? 0 };
  const hidden = Object.values(counts).reduce((sum, n) => sum + n, 0) - data.jobs.length;
  function clearRecords() {
    if (confirm(t('queue.clear_confirm', expected))) void act('/api/image/queue/clear-finished', { expected });
  }

  return (
    <div className="pad col image-queue">
      {loadError}
      <div className="row wrap">
        <div role="status" className="queue-summary">
          <strong>{t(status)}</strong>
          {summary && <span className="faint">{summary}</span>}
        </div>
        {data.paused ? (
          <button className="primary" onClick={() => act('/api/image/queue/resume')}>
            {t('queue.resume')}
          </button>
        ) : (
          <button onClick={() => act('/api/image/queue/pause')}>{t('queue.pause')}</button>
        )}
        <button disabled={!counts.queued} onClick={() => confirm(t('queue.cancel_queued_confirm')) && act('/api/image/queue/cancel-queued')}>{t('queue.cancel_queued')}</button>
        <button disabled={!expected.done && !expected.cancelled} onClick={clearRecords}>{t('queue.clear_finished')}</button>
      </div>
      <div className="faint">
        GPU: {msgText(data.gpu.label)}
        {data.gpu.state_label ? ` · ${msgText(data.gpu.state_label)}` : ''}
        {data.gpu.waiting ? ` · ${msgText(data.gpu.waiting.reason)}` : ''}
      </div>
      <div className="seg" style={{ alignSelf: 'flex-start' }}>
        {(['all', 'active', 'done'] as const).map((s) => (
          <button key={s} aria-pressed={show === s} onClick={() => setShow(s)}>
            {t(`queue.show.${s}`)}
          </button>
        ))}
      </div>
      {hidden > 0 && <div className="faint">{t('queue.hidden_history', { n: hidden })}</div>}
      {jobs.length === 0 && <div className="empty">{t(data.jobs.length ? 'queue.empty_filter' : 'queue.empty')}</div>}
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
                <JobTitle job={job} names={names} />
                {job.service && job.service !== 'comfyui' && <span className="service-badge">{SERVICE_NAMES[job.service] ?? job.service}</span>}
                {job.kind === 'post' && job.post_op && <span className="chip">{t('queue.kind.post')}</span>}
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
                <button className="ghost" aria-label={t('queue.remove_record')} onClick={() => {
                  if (['failed', 'interrupted'].includes(job.status) && !confirm(t('queue.remove_error_confirm'))) return;
                  void act(`/api/image/jobs/${job.id}/remove`);
                }}>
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
