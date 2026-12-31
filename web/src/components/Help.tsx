import { useUpdateDrafts, type UpdateDraft } from './Unsaved';
import { useQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { ApiError, get, post } from '../api';
import { t, tm } from '../i18n';
import {
  updateResultKey,
  type UpdateSummary,
} from '../lib/updateNotice';
import type { MenuEntry } from './MenuBar';
import { useToast } from './Toasts';
import { Dialog } from './ui';

// Help menu: manual, shortcuts, update check, about.

type About = {
  version: string;
  packaged: boolean;
  built_at: string | null;
  commit: string | null;
  copyright: string;
  license: string;
  links: { repository: string; manual: string; releases: string; bug_report: string; feature_request: string; questions: string };
  notices: boolean;
  offline_manual: boolean;
  desktop: boolean;
};
type Update = { current: string; latest: string; newer: boolean; url: string; published_at: string | null; notes: string };
type CheckStatus = { status: 'unchecked' | 'checking' | 'latest' | 'available' | 'failed'; enabled: boolean; last_attempt?: number; last_success?: number; next_retry?: number; notice_pending?: boolean; manual_not_before?: number; error?: { key: string; text: string; values?: Record<string, unknown> }; result?: Update; available_version?: string };
type HelpDialog = 'about' | 'shortcuts' | 'update' | 'notices' | null;
type UpdateState = {
  state: 'idle' | 'checking' | 'downloading' | 'verifying' | 'extracting' | 'backing_up' | 'ready' | 'failed' | 'restarting';
  packaged: boolean;
  current: string;
  version?: string;
  received?: number;
  total?: number;
  backup?: string;
  error?: { key: string; text: string; values?: Record<string, unknown> };
  last_result?: { state: 'ok' | 'failed'; detail?: string; version?: string; from?: string };
  cleanup?: { state: 'queued' | 'running' | 'failed' | 'done' };
};
const PREPARING = ['checking', 'downloading', 'verifying', 'extracting', 'backing_up'];

const DOWNLOAD_UNITS = [[1_000_000_000, 'GB'], [1_000_000, 'MB'], [1000, 'KB']] as const;

function downloadProgress(received = 0, total = 0) {
  const largest = Math.max(received, total);
  const [divisor, unit] = DOWNLOAD_UNITS.find(([bytes]) => largest >= bytes) ?? [1, 'B'];
  const format = (bytes: number) => (bytes / divisor).toLocaleString(undefined, { maximumFractionDigits: 1 });
  if (!total) return `${format(received)} ${unit}`;
  const percent = Math.min(100, Math.floor((received / total) * 100));
  return `${percent}% · ${format(received)} / ${format(total)} ${unit}`;
}

const open = (url: string) => window.open(url, '_blank', 'noopener,noreferrer');
// Pass just the palette in the fragment so it stays local to the manual tab.
function openManual(url: string) {
  const studio = document.documentElement.dataset.designStyle === 'blue-studio';
  open(studio ? url + '#blue-studio' : url);
}

export function useHelp() {
  const [dialog, setDialog] = useState<HelpDialog>(null);
  const [updateAvailable, setUpdateAvailable] = useState(false);
  const toast = useToast();
  const openUpdate = useCallback(() => setDialog('update'), []);
  const about = useQuery<About>({ queryKey: ['about'], queryFn: () => get('/api/about'), staleTime: Infinity });
  const entries: MenuEntry[] = [
    { label: t('help.manual'), run: () => openManual(about.data?.links.manual ?? 'https://atelierx.cftm.net/') },
    ...(about.data?.offline_manual ? [{ label: t('help.manual_offline'), run: () => openManual('/manual/index.html') }] : []),
    { label: t('help.shortcuts'), run: () => setDialog('shortcuts') },
    ...(about.data?.desktop
      ? [{
          label: t('help.open_in_browser'),
          run: () => {
            post('/api/open-in-browser', {})
              .then(() => toast({ text: t('help.open_in_browser_done') }))
              .catch((e) => toast({ text: e instanceof ApiError ? tm(e.msg) : String(e), tone: 'error' }));
          },
        }]
      : []),
    null,
    { label: t('help.check_update'), run: openUpdate },
    { label: t('help.releases'), run: () => open(about.data?.links.releases ?? 'https://github.com/kiritype/AtelierX/releases') },
    null,
    // Opened in Discussions; nothing is sent from the app.
    ...(about.data
      ? [
          { label: t('help.bug_report'), run: () => open(about.data!.links.bug_report) },
          { label: t('help.feature_request'), run: () => open(about.data!.links.feature_request) },
          { label: t('help.questions'), run: () => open(about.data!.links.questions) },
          null,
        ]
      : []),
    { label: t('help.about'), run: () => setDialog('about') },
  ];
  const close = () => setDialog(null);
  const element = (
    <>
      {dialog === 'about' && about.data && <AboutDialog about={about.data} onNotices={() => setDialog('notices')} onClose={close} />}
      {dialog === 'shortcuts' && <ShortcutsDialog onClose={close} />}
      {dialog === 'update' && <UpdateDialog onClose={close} />}
      {dialog === 'notices' && <NoticesDialog onClose={close} />}
    </>
  );
  return { entries, element, openUpdate, updateAvailable, setUpdateAvailable };
}

export type HelpNavigation = Pick<ReturnType<typeof useHelp>, 'entries' | 'openUpdate' | 'updateAvailable'>;

export function AboutContent({ about, onNotices }: { about: About; onNotices?: () => void }) {
  return (
    <div className="col about">
      <strong className="about-name">AtelierX {about.version}</strong>
      <span className="faint">{t('help.tagline')}</span>
      <dl className="kv">
        <dt>{t('help.build')}</dt>
        <dd>
          {about.packaged
            ? `${about.built_at?.slice(0, 16).replace('T', ' ') ?? '—'}${about.commit ? ` · ${about.commit.slice(0, 7)}` : ''}`
            : t('help.dev_build')}
        </dd>
        <dt>{t('help.license')}</dt>
        <dd>
          {about.copyright} · {about.license} License
        </dd>
      </dl>
      <div className="row wrap">
        <button onClick={() => open(about.links.repository)}>GitHub</button>
        <button onClick={() => openManual(about.links.manual)}>{t('help.manual')}</button>
        {about.notices && onNotices && <button onClick={onNotices}>{t('help.notices')}</button>}
      </div>
    </div>
  );
}

function AboutDialog({ about, onNotices, onClose }: { about: About; onNotices: () => void; onClose: () => void }) {
  return (
    <Dialog title={t('help.about')} onClose={onClose} closeLabel={t('common.close')}>
      <AboutContent about={about} onNotices={onNotices} />
    </Dialog>
  );
}

const SHORTCUTS: [string, string][] = [
  ['Ctrl+S', 'help.key.save'],
  ['Ctrl+P', 'editor.quick_open'],
  ['Ctrl+Shift+F', 'panel.search'],
  ['Ctrl+W', 'tabs.close'],
  ['Ctrl+Shift+L', 'common.lock'],
  ['F5', 'help.key.test'],
  ['Ctrl+Z / Ctrl+Y', 'help.key.undo'],
];

function ShortcutsDialog({ onClose }: { onClose: () => void }) {
  return (
    <Dialog title={t('help.shortcuts')} onClose={onClose} closeLabel={t('common.close')}>
      <table className="plain">
        <tbody>
          {SHORTCUTS.map(([keys, label]) => (
            <tr key={keys}>
              <td className="mono">{keys}</td>
              <td>{t(label)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Dialog>
  );
}

type UpdateBridge = { update_restart_token?: () => Promise<string> };

function desktopRestart() {
  return (window as Window & { pywebview?: { api?: UpdateBridge } }).pywebview?.api?.update_restart_token;
}

function UpdateDialog({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const backupNote = useId();
  const [backup, setBackup] = useState(false);
  const [starting, setStarting] = useState(false);
  const readDrafts = useUpdateDrafts();
  const [drafts, setDrafts] = useState<UpdateDraft[] | null>(null);
  const [restarting, setRestarting] = useState(false);
  const restartInFlight = useRef(false);
  const [canRestartHere, setCanRestartHere] = useState(() => !!desktopRestart());
  useEffect(() => {
    const syncBridge = () => setCanRestartHere(!!desktopRestart());
    window.addEventListener('pywebviewready', syncBridge);
    syncBridge();
    return () => window.removeEventListener('pywebviewready', syncBridge);
  }, []);
  const check = useQuery<Update>({ queryKey: ['update-check'], queryFn: () => get('/api/update-check'), retry: false, staleTime: 0, gcTime: 0, refetchOnWindowFocus: false, refetchOnReconnect: false });
  const update = useQuery<UpdateState>({
    queryKey: ['update-status'],
    queryFn: () => get('/api/update/status'),
    refetchInterval: (q) => (PREPARING.includes(q.state.data?.state ?? '') || ['queued', 'running'].includes(q.state.data?.cleanup?.state ?? '') ? 700 : false),
  });
  const fail = (err: unknown) => toast({ text: err instanceof ApiError ? tm(err.msg) : String(err), tone: 'error' });
  const status = useQuery<CheckStatus>({ queryKey: ['update-check-state'], queryFn: () => get('/api/update/check-status'), refetchInterval: 2000 });
  const u = update.data;
  async function start() {
    setStarting(true);
    try {
      await post('/api/update/start', { backup });
      setBackup(false);
      await update.refetch();
    } catch (err) {
      fail(err);
    } finally {
      setStarting(false);
    }
  }
  async function apply(saveDrafts: boolean) {
    const authorization = desktopRestart();
    if (restartInFlight.current || !authorization) return;
    const current = readDrafts();
    if (current.length && !saveDrafts) {
      setDrafts(current);
      return;
    }
    if (current.some((draft) => !draft.save)) {
      setDrafts(current);
      return;
    }
    restartInFlight.current = true;
    setRestarting(true);
    let applied = false;
    try {
      for (const draft of current) {
        let saved = false;
        try {
          saved = !!draft.save && await draft.save();
        } catch {
          // An editor may reject its save. Leave the update ready so it can be tried again.
        }
        if (!saved) {
          setDrafts(readDrafts());
          toast({ text: t('leave.save_failed', { name: draft.name }), tone: 'error' });
          return;
        }
      }
      const token = await authorization();
      for (let attempt = 0; ; attempt++) {
        try {
          await post('/api/update/apply', { desktop_token: token });
          break;
        } catch (error) {
          // A save can trigger background reads before the server is ready to restart.
          if (!saveDrafts || attempt >= 4 || !(error instanceof ApiError) || error.status !== 409 ||
            error.msg.key !== 'server.update.active_requests') throw error;
          await new Promise((resolve) => setTimeout(resolve, 250));
        }
      }
      applied = true;
      setDrafts(null);
      void update.refetch();
    } catch (err) {
      if (saveDrafts) {
        const remaining = readDrafts();
        setDrafts(remaining.length ? remaining : null);
      }
      fail(err);
    } finally {
      if (!applied) {
        restartInFlight.current = false;
        setRestarting(false);
      }
    }
  }

  function restart() {
    if (!desktopRestart()) return;
    const current = readDrafts();
    if (current.length) {
      setDrafts(current);
    } else if (confirm(t('update.restart_confirm'))) {
      void apply(false);
    }
  }
  const checkOnServer = status.data;
  const lastSuccess = checkOnServer?.last_success ?? 0;
  const failedHere = check.isError && lastSuccess <= check.errorUpdatedAt;
  const manualResult = check.isSuccess && check.dataUpdatedAt >= (checkOnServer?.last_attempt ?? 0) ? check.data : undefined;
  const newest = manualResult ?? checkOnServer?.result;
  const checking = check.isFetching || checkOnServer?.status === 'checking';
  const checkState = checking ? 'checking' :
    failedHere || (checkOnServer?.status === 'failed' && !manualResult) ? 'failed' :
    newest ? (newest.newer ? 'available' : 'latest') : 'unchecked';
  const release = checkState === 'latest' || checkState === 'available' ? newest : undefined;
  const previous = checkState === 'failed' ? status.data?.result : undefined;
  const error = checkState === 'failed' ? (failedHere ? check.error : status.data?.error) : undefined;
  const ready = u?.state === 'ready';
  const canStart = !!release?.newer && !!u?.packaged && (u.state === 'idle' || u.state === 'failed');
  const actions = ready ? (
    canRestartHere ? <button className="primary" disabled={restarting} onClick={restart}>{t('update.restart')}</button> : undefined
  ) : release?.newer && (
    u?.packaged
      ? <button className="primary" disabled={!canStart || starting} onClick={start}>{t('update.start')}</button>
      : <button className="primary" onClick={() => open(release.url)}>{t('help.open_release')}</button>
  );
  if (drafts) return (
    <Dialog title={t('update.unsaved_title')} onClose={() => { if (!restarting) setDrafts(null); }} actions={
      <button className="primary" disabled={restarting || drafts.some((draft) => !draft.save)} onClick={() => void apply(true)}>
        {t('update.save_and_restart')}
      </button>
    }>
      <p>{t('update.unsaved_body')}</p>
      <ul>
        {drafts.map((draft, index) => <li key={index}>
          {draft.name}{!draft.save && <span className="faint"> — {t('leave.save_there')}</span>}
        </li>)}
      </ul>
    </Dialog>
  );
  return (
    <Dialog title={t('help.check_update')} onClose={() => { if (!restarting) onClose(); }} closeLabel={t('common.close')} actions={actions}>
      <p>{t('help.auto_check')}: {t(status.data?.enabled ? 'help.auto_on' : 'help.auto_off')}</p>
      <p role="status">{t(`help.check_status.${checkState}`)}</p>
      {status.data?.last_success && <p>{t('help.last_success')}: {new Date(status.data.last_success).toLocaleString()}</p>}
      {status.data?.next_retry && <p>{t('help.next_retry')}: {new Date(status.data.next_retry).toLocaleString()}</p>}
      {error && <p className="error-text" role="alert">{error instanceof ApiError ? tm(error.msg) : error instanceof Error ? error.message : tm(error)}</p>}
      {previous && status.data?.last_success && <p>
        {previous.newer
          ? t('help.last_known_update', { version: previous.latest })
          : t('help.last_known_latest', { version: previous.latest })}
      </p>}
      {status.data?.manual_not_before && status.data.manual_not_before > Date.now() &&
        <p>{t('help.manual_not_before', { time: new Date(status.data.manual_not_before).toLocaleString() })}</p>}
      <button type="button" disabled={checking || (status.data?.manual_not_before ?? 0) > Date.now()}
        onClick={async () => { await check.refetch(); void status.refetch(); }}>{t('help.check_again')}</button>
      {ready && !canRestartHere && <p>{t('server.update.desktop_required')}</p>}
      {u?.cleanup && u.cleanup.state !== 'done' && <p className="faint small">{t(`update.cleanup.${u.cleanup.state}`)}</p>}
      <div className="col">
        {release && (
          <>
            <p>
              {release.newer
                ? t('help.update_available', { latest: release.latest, current: release.current })
                : t('help.up_to_date', { current: release.current })}
            </p>
            {release.notes && (
              <>
                <h4>{t('help.release_notes', { version: release.latest })}</h4>
                <pre className="update-notes">{release.notes}</pre>
              </>
            )}
            {release.newer && !u?.packaged && <p className="faint small">{t('help.update_how')}</p>}
          </>
        )}
        {canStart && (
          <>
            <p className="faint small">{t('update.about')}</p>
            <label className="row" style={{ flexDirection: 'row' }}>
              <input type="checkbox" checked={backup} disabled={starting} aria-describedby={backupNote}
                onChange={event => setBackup(event.target.checked)} />
              {t('update.backup')}
            </label>
            <p id={backupNote} className="faint small">{t('update.backup_note')}</p>
          </>
        )}
        {u && PREPARING.includes(u.state) && (
          <p className="faint">
            {t(`update.state.${u.state}`)}
            {u.state === 'downloading' && ` ${downloadProgress(u.received, u.total)}`}
          </p>
        )}
        {u?.state === 'ready' && (
          <p>{u.backup
            ? t('update.ready', { version: u.version ?? '', backup: u.backup })
            : t('update.ready_without_backup', { version: u.version ?? '' })}</p>
        )}
        {u?.state === 'restarting' && <p>{t('update.restarting')}</p>}
        {u?.state === 'failed' && u.error && <p className="error-text">{tm(u.error)}</p>}
      </div>
    </Dialog>
  );
}

// After an update the new version says how it went, once.
export function useUpdateResult(openUpdate: () => void) {
  const toast = useToast();
  useEffect(() => {
    get<UpdateState>('/api/update/status')
      .then(async (status) => {
        const result = status.last_result;
        if (!result) return;
        const claim = await post<{ claimed: boolean }>('/api/update/notice/claim-result', { key: updateResultKey(result) });
        if (!claim.claimed) {
          post('/api/update/forget').catch(() => undefined);
          return;
        }
        toast(
          result.state === 'ok'
            ? { text: t('update.done', { version: result.version ?? status.current }), action: { label: t('update.view_changes'), run: openUpdate } }
            : { text: t('update.rolled_back', { detail: result.detail ?? '' }), tone: 'error' },
        );
        post('/api/update/forget').catch(() => undefined);
      })
      .catch(() => undefined);
  }, [openUpdate, toast]);
}

function NoticesDialog({ onClose }: { onClose: () => void }) {
  const notices = useQuery<string>({
    queryKey: ['about-notices'],
    queryFn: async () => (await fetch('/api/about/notices')).text(),
  });
  return (
    <Dialog title={t('help.notices')} onClose={onClose} closeLabel={t('common.close')}>
      <pre className="update-notes">{notices.data ?? '…'}</pre>
    </Dialog>
  );
}

// The server owns checks and retry scheduling; all screens observe the same persistent state.
export function useStartupUpdateCheck(enabled: boolean, onAvailable: (available: boolean) => void, onOpenUpdate: () => void) {
  const toast = useToast();
  useEffect(() => {
    let active = true;
    const refresh = async () => {
      try {
        const status = await get<CheckStatus>('/api/update/check-status');
        if (!active) return;
        onAvailable(!!status.available_version);
        if (!enabled || !status.notice_pending) return;
        const { notice } = await post<{ notice: UpdateSummary | null }>('/api/update/notice/consume');
        if (active && notice?.newer) toast({ text: t('help.update_available', { latest: notice.latest, current: notice.current }), action: { label: t('help.check_update'), run: onOpenUpdate } });
      } catch { /* Network failures remain in the server-owned status. */ }
    };
    void refresh();
    const timer = window.setInterval(() => { void refresh(); }, 5000);
    return () => { active = false; window.clearInterval(timer); };
  }, [enabled, onAvailable, onOpenUpdate, toast]);
}
