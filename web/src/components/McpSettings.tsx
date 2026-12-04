import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { ApiError, del, get, post, put, q } from '../api';
import { t, tm } from '../i18n';
import type { McpApproval, McpConfig, McpSettingsState, WorkList } from '../types';
import { useToast } from './Toasts';
import { useUnsaved } from './Unsaved';

const SETTINGS_QUERY = ['mcp-settings'];
const CLIENTS = ['ChatGPT', 'Claude'] as const;

function errorText(error: unknown) {
  return error instanceof ApiError ? tm(error.msg) : String(error);
}

export default function McpSettings() {
  const qc = useQueryClient();
  const toast = useToast();
  const settings = useQuery({
    queryKey: SETTINGS_QUERY,
    queryFn: () => get<McpSettingsState>('/api/mcp'),
  });
  const works = useQuery({
    queryKey: ['works'],
    queryFn: () => get<WorkList>('/api/works'),
    enabled: settings.data?.enabled === true,
  });
  const [draft, setDraft] = useState<McpConfig | null>(null);
  const [workId, setWorkId] = useState('');
  const [clientName, setClientName] = useState<(typeof CLIENTS)[number]>('ChatGPT');
  const [issued, setIssued] = useState<(McpApproval & { clientName: string; workName: string }) | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const saved = settings.data;
  const config = draft ?? saved;
  const dirty = !!draft && (draft.public_url !== saved?.public_url || draft.enabled !== saved?.enabled);
  const work = works.data?.works.find((item) => item.id === workId);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError('');
    try {
      await action();
      return true;
    } catch (err) {
      setError(errorText(err));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    if (!draft || !dirty) return true;
    return run(async () => {
      const updated = await put<McpSettingsState>('/api/mcp', {
        public_url: draft.public_url.trim(),
        enabled: draft.enabled,
      });
      qc.setQueryData(SETTINGS_QUERY, updated);
      setDraft(null);
      setIssued(null);
      toast({ text: t('common.saved') });
    });
  }

  useUnsaved('mcp-settings', dirty, save);

  if (!config || !saved) return settings.isError
    ? <div className="col">
      <p className="error-text" role="alert">{errorText(settings.error)}</p>
      <button type="button" onClick={() => void settings.refetch()}>{t('common.retry')}</button>
    </div>
    : <p>{t('common.loading')}</p>;

  function change(changes: Partial<McpConfig>) {
    if (config) setDraft({ public_url: config.public_url, enabled: config.enabled, ...changes });
  }

  function issueApproval() {
    if (!work) return;
    void run(async () => {
      const approval = await post<McpApproval>('/api/mcp/access', { work_id: work.id, client_name: clientName });
      setIssued({ ...approval, clientName, workName: work.name });
      await qc.invalidateQueries({ queryKey: SETTINGS_QUERY });
    });
  }

  function revoke(id: string) {
    void run(async () => {
      await del<unknown>(`/api/mcp/access/${q(id)}`);
      setIssued((approval) => approval?.id === id ? null : approval);
      await qc.invalidateQueries({ queryKey: SETTINGS_QUERY });
    });
  }

  async function copyCode(code: string) {
    try {
      await navigator.clipboard.writeText(code);
      setError('');
      toast({ text: t('mcp.code_copied') });
    } catch {
      setError(t('mcp.copy_failed'));
    }
  }

  return (
    <section className="col" style={{ maxWidth: 680, gap: 12 }}>
      <p>{t('mcp.description')}</p>
      <form className="col" onSubmit={(event) => { event.preventDefault(); void save(); }}>
        <label className="control-field">
          <span className="control-label">{t('mcp.public_url')}</span>
          <input className="mono" type="url" value={config.public_url} placeholder="https://mcp.example.com/mcp"
            spellCheck={false} disabled={busy} required={config.enabled}
            onChange={(event) => change({ public_url: event.target.value })} />
        </label>
        <label className="control-field">
          <span className="control-label">{t('mcp.local_origin')}</span>
          <input className="mono" value={saved.local_origin} readOnly />
        </label>
        <label className="row">
          <input type="checkbox" checked={config.enabled} disabled={busy}
            onChange={(event) => change({ enabled: event.target.checked })} />
          {t('mcp.enable')}
        </label>
        <div className="row">
          <button className="primary" type="submit" disabled={!dirty || busy}>{t('common.save')}</button>
        </div>
      </form>

      <h3 className="section-title">{t('mcp.connections')}</h3>
      {saved.access.length === 0 && <p className="faint">{t('mcp.no_connections')}</p>}
      {saved.access.map((access) => (
        <div className="list-row" key={access.id}>
          <span className="grow" style={{ overflowWrap: 'anywhere' }}>{access.client_name} · {access.work_name || access.work_id}</span>
          <button type="button" disabled={busy}
            aria-label={t('mcp.revoke_connection', { client: access.client_name, work: access.work_name || access.work_id })}
            onClick={() => revoke(access.id)}>{t('mcp.revoke')}</button>
        </div>
      ))}
      {saved.enabled && (
        <form className="col" onSubmit={(event) => { event.preventDefault(); issueApproval(); }}>
          <p className="faint">{t('mcp.connection_help')}</p>
          <div className="row wrap">
            <label className="control-field">
              <span className="control-label">{t('mcp.client')}</span>
              <select value={clientName} disabled={busy} onChange={(event) => {
                setClientName(event.target.value === 'Claude' ? 'Claude' : 'ChatGPT');
              }}>
                {CLIENTS.map((client) => <option key={client}>{client}</option>)}
              </select>
            </label>
            <label className="control-field">
              <span className="control-label">{t('mcp.work')}</span>
              <select value={workId} disabled={busy || works.isPending} onChange={(event) => setWorkId(event.target.value)}>
                <option value="">{t('mcp.choose_work')}</option>
                {works.data?.works.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
              </select>
            </label>
          </div>
          {works.isError && <div className="row wrap" role="alert">
            <span className="error-text">{errorText(works.error)}</span>
            <button type="button" disabled={works.isFetching} onClick={() => void works.refetch()}>{t('common.retry')}</button>
          </div>}
          <div className="row">
            <button type="submit" disabled={!work || dirty || busy}>{t('mcp.issue_code')}</button>
          </div>
        </form>
      )}
      {issued && (
        <div className="notice col">
          <p role="status">{t('mcp.code_help', { client: issued.clientName, work: issued.workName })}</p>
          <label className="control-field">
            <span className="control-label">{t('mcp.code')}</span>
            <input className="mono" readOnly value={issued.code} onFocus={(event) => event.currentTarget.select()} />
          </label>
          <div className="row wrap">
            <button type="button" onClick={() => void copyCode(issued.code)}>{t('mcp.copy_code')}</button>
            <button type="button" onClick={() => setIssued(null)}>{t('common.close')}</button>
          </div>
        </div>
      )}
      {error && <p className="error-text" role="alert">{error}</p>}
    </section>
  );
}
