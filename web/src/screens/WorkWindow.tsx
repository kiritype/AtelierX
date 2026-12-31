import { useQuery, useQueryClient } from '@tanstack/react-query';
import { lazy, Suspense, useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { ApiError, get, post } from '../api';
import AuxPanel, { type AuxTab } from '../components/AuxPanel';
import type { Attachment } from '../components/AgentPanel';
import { PackageExportDialog } from '../components/Packages';
import ExportDialog from '../components/ExportDialog';
import AuthoringDialog from '../components/AuthoringDialog';
import MenuBar, { type Menu, type MenuEntry } from '../components/MenuBar';
import RenameDialog from '../components/RenameDialog';
import ItemEditor, { type EditorStatus } from '../components/ItemEditor';
import JobsPopover, { useActivity } from '../components/JobsPopover';
import Panels, { type PanelKey } from '../components/Panels';
import QuickOpen from '../components/QuickOpen';
import { useToast } from '../components/Toasts';
import { activeDialog, ContextMenu, Dialog, ErrorBoundary, formatBytes, Loading, type MenuItem } from '../components/ui';
import { AppMark } from '../components/AppMark';
import { Icon, type IconName } from '../components/icons';
import type { HelpNavigation } from '../components/Help';
import WorkSettings from '../components/WorkSettings';
import RunLlmSelector, { type LlmOverride } from '../components/RunLlmSelector';
import { bulkCloseKeys, nextActiveKey, openQueueKey } from './tabActions';
import { useServerEvents } from '../events';
import { t, tm } from '../i18n';
import { snapshotTime, tabKey, type ImageView, type Job, type Tab, type TreeEntry, type WorkInfo } from '../types';
import { unfinished } from '../lib/lifecycle';
import { saveWorkUiState } from '../lib/uiState';
import { TabScope } from '../components/Unsaved';
import { UnsavedRegistry } from '../lib/unsaved';
import { imageNavigation } from '../lib/imageNavigation';
import type { DeployCodeTarget } from '../imageTypes';

// Screens read the first time they open (#83).
const AppSettings = lazy(() => import('../components/AppSettings'));
const CompareTab = lazy(() => import('../components/CompareTab'));
const GlossaryTab = lazy(() => import('../components/GlossaryTab'));
const RelationsTab = lazy(() => import('../components/RelationsTab'));
const ReviewTab = lazy(() => import('../components/ReviewTab'));
const ImageScreen = lazy(() => import('./ImageScreen'));
const TestScreen = lazy(() => import('./TestScreen'));

// Side panels: one is selected at a time. Below a divider, relations and glossary are launchers that open their editor
// tab; they never show a selected state, so the activity bar always marks exactly the panel that is open.
const PANELS: { key: PanelKey; icon: IconName }[] = [
  { key: 'files', icon: 'files' },
  { key: 'search', icon: 'search' },
  { key: 'image', icon: 'image' },
  { key: 'drafts', icon: 'drafts' },
  { key: 'history', icon: 'history' },
  { key: 'trash', icon: 'trash' },
];
const LAUNCHERS: { tab: 'relations' | 'glossary'; icon: IconName }[] = [
  { tab: 'relations', icon: 'relations' },
  { tab: 'glossary', icon: 'glossary' },
];

export default function WorkWindow({ workId, help, initialDeployCode, onOpenWork, active: windowActive = true, onOpenTools, onLeave, onLock }: {
  workId: string;
  help: HelpNavigation;
  initialDeployCode?: DeployCodeTarget;
  onOpenWork?: (workId: string, target: DeployCodeTarget) => Promise<void>;
  active?: boolean;
  onOpenTools?: () => void;
  onLeave: () => void;
  onLock: () => void;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const info = useQuery<WorkInfo>({ queryKey: ['work', workId], queryFn: () => get(`/api/works/${workId}`) });
  const drafts = useQuery({ queryKey: ['drafts', workId], queryFn: () => get(`/api/works/${workId}/drafts?status=pending`) });
  const [llmJob, setLlmJob] = useState<{ url: string; message: string } | null>(null);
  const [llm, setLlm] = useState<LlmOverride | undefined>();
  const [llmBusy, setLlmBusy] = useState(false);
  const jobs = useQuery<Job[]>({ queryKey: ['jobs'], queryFn: () => get('/api/jobs') });
  const [tabs, setTabs] = useState<Tab[]>([]);
  const latestTabs = useRef(tabs);
  latestTabs.current = tabs;
  const tabsId = useId();
  const [pinned, setPinned] = useState<string[]>([]);
  // Unsaved changes of every tab (#88): each screen registers its own; closing, leaving and locking ask here.
  const [unsaved] = useState(() => new UnsavedRegistry());
  useSyncExternalStore(unsaved.subscribe, unsaved.snapshot);
  const [tabMenu, setTabMenu] = useState<{ key: string; x: number; y: number } | null>(null);
  const [active, setActive] = useState<string | null>(null);
  const [outfitRequest, setOutfitRequest] = useState<{ path: string; id: string }>();
  const [expressionRequest, setExpressionRequest] = useState<{ id: string }>();
  const initialCodeOpened = useRef(false);
  const [panel, setPanel] = useState<PanelKey | null>('files');
  const [imageFocus, setImageFocus] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [sidebarWidth, setSidebarWidth] = useState(240);
  const [folderCollapsed, setFolderCollapsed] = useState<Record<string, boolean>>({});
  const sidebarFocusTarget = useRef<'expand' | 'collapse' | null>(null);
  const [aux, setAux] = useState<AuxTab | null>('check');
  const [agentAttach, setAgentAttach] = useState<Attachment | null>(null);
  useEffect(() => {
    const onAttach = (event: Event) => {
      setAgentAttach((event as CustomEvent<Attachment>).detail);
      setAux('agent');
    };
    window.addEventListener('atelierx:agent-attach', onAttach);
    return () => window.removeEventListener('atelierx:agent-attach', onAttach);
  }, []);
  const [testing, setTesting] = useState(false);
  const [status, setStatus] = useState<Record<string, EditorStatus>>({});
  const [showJobs, setShowJobs] = useState(false);
  const activity = useActivity(5000);
  const [quickOpen, setQuickOpen] = useState(false);
  const [packing, setPacking] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [authoring, setAuthoring] = useState(false);
  const [restored, setRestored] = useState(false);
  // Leaving the work or locking waits here while tabs have unsaved changes (the server cannot keep what only the page has).
  const [pending, setPending] = useState<{ run: () => Promise<void> } | null>(null);
  const [savingAll, setSavingAll] = useState(false);

  // Restore open tabs from the last session of this work.
  useEffect(() => {
    get('/api/ui-state').then((state) => {
      const saved = state?.works?.[workId];
      if (saved?.tabs) {
        const restoredTabs: Tab[] = saved.tabs.filter((tab: Tab) => !(tab.type === 'image' && tab.view === 'explorer'));
        const legacyExplorer = saved.tabs.some((tab: Tab) => tab.type === 'image' && tab.view === 'explorer' && tabKey(tab) === saved.active);
        const fallbackActive = restoredTabs.at(-1);
        setTabs(restoredTabs);
        setPinned(Array.isArray(saved.pinned) ? saved.pinned.filter((key: string) => restoredTabs.some((tab) => tabKey(tab) === key)) : []);
        setActive(legacyExplorer ? (fallbackActive ? tabKey(fallbackActive) : null) : saved.active ?? null);
        if (legacyExplorer) onOpenTools?.();
      }
      if (saved?.sidebar && typeof saved.sidebar === 'object') {
        setSidebarCollapsed(!!saved.sidebar.collapsed);
        setSidebarWidth(Number.isFinite(saved.sidebar.width) ? Math.min(420, Math.max(180, saved.sidebar.width)) : 240);
        setFolderCollapsed(saved.sidebar.folders && typeof saved.sidebar.folders === 'object' ? saved.sidebar.folders : {});
      }
      setRestored(true);
    });
  }, [workId, onOpenTools]);
  useEffect(() => {
    if (!restored) return;
    const timer = setTimeout(() => {
      // A failed read must not turn into a PUT of an empty, partial ui-state document. A later state change retries.
      void saveWorkUiState(workId, {
        tabs,
        active,
        pinned,
        sidebar: { collapsed: sidebarCollapsed, width: sidebarWidth, folders: folderCollapsed },
      }).catch(() => undefined);
    }, 500);
    return () => clearTimeout(timer);
  }, [tabs, active, pinned, workId, restored, sidebarCollapsed, sidebarWidth, folderCollapsed]);

  useEffect(() => {
    const target = sidebarFocusTarget.current;
    if (!target) return;
    const selector = target === 'expand' ? '[data-sidebar-expand]' : '[data-sidebar-collapse]';
    document.querySelector<HTMLButtonElement>(selector)?.focus();
    sidebarFocusTarget.current = null;
  }, [sidebarCollapsed, panel]);

  const open = useCallback((tab: Tab) => {
    if (tab.type === 'image' && tab.view === 'explorer') {
      onOpenTools?.();
      return;
    }
    // The queue view has no character-specific state. Reuse even an older
    // character-scoped queue tab instead of opening a second queue.
    if (tab.type === 'image' && tab.view === 'queue') {
      const existing = openQueueKey(tabs);
      if (existing) {
        setActive(existing);
        setTesting(false);
        return;
      }
      tab = { type: 'image', view: 'queue' };
    }
    const key = tabKey(tab);
    // An open tab takes the new request too (a settings tab asked for another section).
    setTabs((list) => (list.some((x) => tabKey(x) === key) ? list.map((x) => (tabKey(x) === key ? { ...x, ...tab } : x)) : [...list, tab]));
    setActive(key);
    setTesting(false);
  }, [tabs, onOpenTools]);

  useEffect(() => {
    const openGenerate = (event: Event) => open({ type: 'image', view: (event as CustomEvent).detail === 'single' ? 'single' : 'generate' });
    window.addEventListener('atelierx:open-image-generate', openGenerate);
    return () => window.removeEventListener('atelierx:open-image-generate', openGenerate);
  }, [open]);

  const closeMany = useCallback((keys: string[]) => {
    const closing = new Set(keys);
    if (!closing.size) return;
    // Review actions can finish after another tab is opened or selected.
    const currentTabs = latestTabs.current;
    const dirty = currentTabs.filter(tab => closing.has(tabKey(tab)) && unsaved.dirty(tabKey(tab)));
    if (dirty.length && !confirm(t('tabs.close_unsaved', { names: dirty.map(tabTitle).join(', ') }))) return;
    setTabs(list => list.filter(tab => !closing.has(tabKey(tab))));
    setPinned((pins) => pins.filter((key) => !closing.has(key)));
    setStatus((all) => Object.fromEntries(Object.entries(all).filter(([key]) => !closing.has(key))));
    closing.forEach((key) => unsaved.forget(key));
    setActive(current => nextActiveKey(currentTabs.map(tabKey), closing, current));
  }, [unsaved]);
  const close = useCallback((key: string) => closeMany([key]), [closeMany]);

  const tabMenuItems = (key: string): MenuItem[] => {
    const keys = tabs.map(tabKey);
    const closeableOthers = bulkCloseKeys(keys, key, pinned, 'others');
    const closeableRight = bulkCloseKeys(keys, key, pinned, 'right');
    return [
      { label: t(pinned.includes(key) ? 'tabs.unpin' : 'tabs.pin'), run: () => setPinned((pins) => pinned.includes(key) ? pins.filter((x) => x !== key) : [...pins, key]) },
      null,
      { label: t('tabs.close'), run: () => close(key) },
      { label: t('tabs.close_others'), run: () => closeMany(closeableOthers) },
      { label: t('tabs.close_right'), run: () => closeMany(closeableRight) },
    ];
  };

  const renamePath = useCallback((from: string, to: string) => {
    const remapKey = (key: string) => {
      if (!key.startsWith('item:')) return key;
      const path = key.slice('item:'.length);
      if (path === from) return `item:${to}`;
      if (path.startsWith(`${from}/`)) return `item:${to}${path.slice(from.length)}`;
      return key;
    };
    setTabs((list) =>
      list.map((tab) => {
        if (tab.type !== 'item') return tab;
        if (tab.path === from) return { ...tab, path: to };
        if (tab.path.startsWith(`${from}/`)) return { ...tab, path: to + tab.path.slice(from.length) };
        return tab;
      }),
    );
    setPinned((keys) => [...new Set(keys.map(remapKey))]);
    setActive((key) => (key ? remapKey(key) : null));
    setStatus((all) => Object.fromEntries(Object.entries(all).map(([key, value]) => [remapKey(key), value])));
    unsaved.rename(remapKey);
  }, [unsaved]);

  useServerEvents(true, (event) => {
    if (event.type === 'job') {
      qc.setQueryData<Job[]>(['jobs'], (list = []) => {
        const others = list.filter((j) => j.id !== event.data.id);
        return [event.data, ...others];
      });
      if (event.data.status === 'failed') toast({ text: `${event.data.title}: ${event.data.error ? tm(event.data.error) : ''}`, tone: 'error' });
    } else if (event.type === 'notice') {
      const draft = event.data.result?.draft;
      toast({
        text: event.data.text,
        action: draft ? { label: t('review.open'), run: () => open({ type: 'review', draft }) } : undefined,
      });
    } else if (event.type === 'draft') {
      qc.invalidateQueries({ queryKey: ['drafts', workId] });
      qc.invalidateQueries({ queryKey: ['drafts-all', workId] });
    } else if (event.type === 'lock') {
      onLock();
    }
  });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!windowActive || e.defaultPrevented) return;
      if (e.ctrlKey && e.key.toLowerCase() === 'p') {
        e.preventDefault();
        if (!activeDialog()) setQuickOpen(true);
      } else if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'l') {
        e.preventDefault();
        lock();
      } else if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        if (activeDialog()) return;
        setImageFocus(false);
        setPanel('search');
      } else if (e.key === 'F5' && !e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey) {
        // F5 opens and closes the test screen instead of reloading the window (which would drop unsaved edits).
        // Ctrl+R and Ctrl+F5 still reload.
        e.preventDefault();
        if (!e.repeat && !activeDialog()) setTesting((on) => !on);
      } else if (e.ctrlKey && e.key.toLowerCase() === 'w' && active) {
        e.preventDefault();
        if (!activeDialog()) close(active);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const unsavedTabs = tabs.filter((tab) => unsaved.dirty(tabKey(tab)));
  const hasUnsavedTabs = unsavedTabs.length > 0;
  useEffect(() => {
    if (!hasUnsavedTabs) return;
    const beforeUnload = (event: BeforeUnloadEvent) => {
      // The desktop host confirms window close and checks drafts before restarting for an update.
      // Its bridge can become available after the first edit.
      if ('pywebview' in window && window.pywebview) return;
      event.preventDefault();
      event.returnValue = true;
    };
    window.addEventListener('beforeunload', beforeUnload);
    return () => window.removeEventListener('beforeunload', beforeUnload);
  }, [hasUnsavedTabs]);

  // What can be saved from here (item text and the like); screens saved only with their own button cannot.
  const savable = (tab: Tab) => unsaved.canSave(tabKey(tab));
  const guarded = (run: () => Promise<void>) => () => (unsavedTabs.length ? setPending({ run }) : run());

  async function saveAllAndContinue() {
    if (!pending) return;
    setSavingAll(true);
    try {
      for (const tab of unsavedTabs) {
        if (!(await unsaved.save(tabKey(tab)))) {
          setActive(tabKey(tab));
          toast({ text: t('leave.save_failed', { name: tabTitle(tab) ?? '' }), tone: 'error' });
          return;
        }
      }
      const run = pending.run;
      setPending(null);
      await run();
    } finally {
      setSavingAll(false);
    }
  }

  // Closing a work keeps a save point of what changed since the last snapshot (09-snapshots).
  const leave = guarded(async () => {
    await post(`/api/works/${workId}/snapshots/save-point`).catch(() => undefined);
    onLeave();
  });

  const lock = guarded(async () => {
    await post(`/api/works/${workId}/snapshots/save-point`).catch(() => undefined);
    await post('/api/auth/lock');
    onLock();
  });

  const openCodeHere = useCallback(async (target: DeployCodeTarget) => {
    if (target.kind === 'expression') {
      setExpressionRequest({ id: target.expressionId });
      open({ type: 'image', view: 'library' });
      return;
    }
    try {
      const tree = await qc.fetchQuery<TreeEntry[]>({ queryKey: ['tree', workId], queryFn: () => get(`/api/works/${workId}/tree`) });
      const path = findCharacterPath(tree, target.characterId);
      if (!path) {
        toast({ text: t('deploy.character_not_found', { id: target.characterId }), tone: 'error' });
        return;
      }
      setOutfitRequest({ path, id: target.outfitId });
      open({ type: 'item', path });
    } catch (error) {
      toast({ text: error instanceof ApiError ? tm(error.msg) : String(error), tone: 'error' });
    }
  }, [open, qc, toast, workId]);

  useEffect(() => {
    if (!restored || !initialDeployCode || initialCodeOpened.current) return;
    initialCodeOpened.current = true;
    void openCodeHere(initialDeployCode);
  }, [restored, initialDeployCode, openCodeHere]);

  function editDeployCode(targetWork: string, target: DeployCodeTarget) {
    if (targetWork === workId) void openCodeHere(target);
    else if (onOpenWork) guarded(() => onOpenWork(targetWork, target))();
  }

  const current = tabs.find((tab) => tabKey(tab) === active) ?? null;
  const generatingImage = current?.type === 'image' && (current.view === 'single' || current.view === 'reference' || current.view === 'generate');
  const focusingImage = generatingImage && imageFocus;
  const currentStatus = active ? status[active] : undefined;
  const effective = info.data?.effective;
  const limits = effective?.values?.limits ?? {};
  // The count on the jobs button: LLM jobs and other unfinished work (image queue, install, training, conversions).
  const runningJobs = (jobs.data ?? []).filter((j) => unfinished(j.status));
  const running = [...runningJobs, ...(activity.data?.items ?? [])];
  const pendingDrafts = drafts.data?.length ?? 0;

  const sizeLimit = useMemo(() => {
    if (!currentStatus) return null;
    const key = currentStatus.kind === 'main' ? 'main' : 'lorebook_entry';
    return limits?.[key]?.max ?? null;
  }, [currentStatus, limits]);

  if (!info.data) return null;

  const image = (view: ImageView) => () => {
    setTesting(false);
    open({ type: 'image', view });
  };
  const startJob = (url: string, message: string) => () => {
    setLlm(undefined);
    setLlmJob({ url, message });
  };
  const runLlmJob = async () => {
    if (!llmJob || llmBusy) return;
    setLlmBusy(true);
    try {
      await post(llmJob.url, { llm });
      toast({ text: llmJob.message });
      setLlmJob(null);
    } catch (err) {
      toast({ text: err instanceof ApiError ? tm(err.msg) : String(err), tone: 'error' });
    } finally { setLlmBusy(false); }
  };
  const menus: Menu[] = [
    {
      label: t('menu.work'),
      items: [
        { label: t('window.work_settings'), run: () => open({ type: 'work-settings' }) },
        { label: t('window.export'), run: () => setExporting(true) },
        { label: t('package.export_title'), run: () => setPacking(true) },
        {
          label: t('history.manual'),
          run: async () => {
            await post(`/api/works/${workId}/snapshots`, { reason: 'manual' });
            qc.invalidateQueries({ queryKey: ['snapshots', workId] });
            toast({ text: t('history.created') });
          },
        },
        null,
        { label: t('window.back_to_works'), run: leave },
        { label: t('common.lock'), shortcut: 'Ctrl+Shift+L', run: lock },
      ],
    },
    {
      label: t('menu.edit'),
      items: [
        { label: t('editor.quick_open'), shortcut: 'Ctrl+P', run: () => setQuickOpen(true) },
        { label: t('panel.search'), shortcut: 'Ctrl+Shift+F', run: () => { setImageFocus(false); setPanel('search'); } },
        { label: t('rename.title'), run: () => setRenaming(true) },
      ],
    },
    {
      label: t('menu.tools'),
      items: [
        { label: t('authoring.title'), run: () => setAuthoring(true) },
        { label: t('panel.relations'), run: () => open({ type: 'relations' }) },
        { label: t('panel.glossary'), run: () => open({ type: 'glossary' }) },
        { label: t('image_menu.explorer'), run: onOpenTools ?? (() => undefined) },
        null,
        { label: t('relations.extract'), run: startJob(`/api/works/${workId}/relations/extract`, t('relations.extract_started')) },
        { label: t('consistency.run'), run: startJob(`/api/works/${workId}/consistency`, t('consistency.started')) },
      ],
    },
    {
      label: t('menu.image'),
      items: imageNavigation.flatMap<MenuEntry>(({ group, views }, index) => [
        ...(index ? [null] : []),
        { heading: t(`image_menu.group.${group}`) },
        ...views.map((view) => ({ label: t(`image_menu.${view}`), run: image(view) })),
      ]),
    },
    { label: t('menu.help'), items: help.entries },
  ];

  return (
    <div className="window">
      <div className="topbar" style={{ position: 'relative' }}>
        <span className="topbar-mark" title="AtelierX">
          <AppMark size={20} />
        </span>
        <span className="title" onClick={leave} title={t('window.back_to_works')}>
          <span>{info.data.name}</span> <Icon name="menu" size={14} />
        </span>
        <MenuBar menus={menus} />
        {help.updateAvailable && (
          <button className="update-badge" onClick={help.openUpdate} aria-label={t('help.update_badge')} title={t('help.update_badge')}>
            <Icon name="release" size={14} /> <span className="update-badge-label">{t('help.update_badge')}</span>
          </button>
        )}
        {/* Set apart from the menus: the test screen is a mode of the window, not a menu. */}
        <span className="topbar-sep" />
        <button
          className={`with-icon test-button ${testing ? 'primary' : ''}`}
          onClick={() => setTesting(!testing)}
          title={`${testing ? t('test.back') : t('test.open')} (F5)`}
        >
          <Icon name={testing ? 'back' : 'test'} size={14} />
          {testing ? t('test.back') : t('test.open')}
        </button>
        <span className="grow" />
        <button className="ghost icon-button" onClick={() => setQuickOpen(true)} title={`${t('editor.quick_open')} (Ctrl+P)`} aria-label={t('editor.quick_open')}>
          <Icon name="search" size={18} />
        </button>
        <button className="ghost icon-button" onClick={() => setShowJobs((v) => !v)} title={t('jobs.title')} aria-label={t('jobs.title')}>
          <Icon name="jobs" size={18} />
          {running.length > 0 && <span className="count">{running.length}</span>}
        </button>
        <button className="ghost icon-button" onClick={() => open({ type: 'settings' })} title={t('window.settings')} aria-label={t('window.settings')}>
          <Icon name="settings" size={18} />
        </button>
        <button className="ghost icon-button" onClick={lock} title={`${t('common.lock')} (Ctrl+Shift+L)`} aria-label={t('common.lock')}>
          <Icon name="lock" size={18} />
        </button>
        {showJobs && (
          <JobsPopover
            jobs={jobs.data ?? []}
            onClose={() => setShowJobs(false)}
            openDraft={(draft) => open({ type: 'review', draft })}
            openView={(view, characterId) => (view === 'settings' ? open({ type: 'settings' }) : open({ type: 'image', view, characterId }))}
          />
        )}
      </div>
      <div style={{ display: testing ? 'contents' : 'none' }}>
        <ErrorBoundary label={t('test.title')}>
          <Suspense fallback={<Loading />}>
          <TestScreen
            workId={workId}
            active={windowActive && testing}
            openItem={(path) => {
              setTesting(false);
              open({ type: 'item', path });
            }}
          />
          </Suspense>
        </ErrorBoundary>
      </div>
      <div
        className={`main${aux ? '' : ' no-aux'}${generatingImage ? ' image-generation' : ''}${focusingImage ? ' image-focus' : ''}`}
        style={{ ['--side' as string]: panel && !sidebarCollapsed ? `${sidebarWidth}px` : '0px', display: testing ? 'none' : undefined }}
      >
        <div className="activity">
          {sidebarCollapsed && (
            <button
              data-sidebar-expand
              className="ghost icon-button"
              title={t('tree.expand_panel')}
              aria-label={t('tree.expand_panel')}
              aria-expanded="false"
              aria-controls="work-side-panel"
              onClick={() => {
                sidebarFocusTarget.current = 'collapse';
                setPanel('files');
                setSidebarCollapsed(false);
              }}
            >
              <Icon name="expand" size={20} />
            </button>
          )}
          {PANELS.map((a) => (
            <button
              key={a.key}
              className={panel === a.key ? 'on' : ''}
              title={t(`panel.${a.key}`)}
              onClick={() => {
                if (sidebarCollapsed) setSidebarCollapsed(false);
                setPanel(sidebarCollapsed ? a.key : panel === a.key ? null : a.key);
              }}
            >
              <Icon name={a.icon} size={20} />
              <span className="label">{t(`panel.${a.key}`)}</span>
              {a.key === 'drafts' && pendingDrafts > 0 && <span className="dot">{pendingDrafts}</span>}
            </button>
          ))}
          <div className="activity-divider" />
          {LAUNCHERS.map((a) => (
            <button key={a.tab} className="launcher" title={t('activity.open_tab', { name: t(`panel.${a.tab}`) })} onClick={() => open({ type: a.tab })}>
              <Icon name={a.icon} size={20} />
              <span className="label">{t(`panel.${a.tab}`)}</span>
            </button>
          ))}
          <span className="grow" />
          <button className={aux ? 'on' : ''} title={t('aux.toggle')} onClick={() => setAux(aux ? null : 'check')}>
            <Icon name="aux" size={20} />
            <span className="label">{t('aux.toggle')}</span>
          </button>
        </div>
        <div className="side" id="work-side-panel">
          {panel && !sidebarCollapsed && (
            <Panels
              panel={panel}
              workId={workId}
              info={info.data}
              activePath={current?.type === 'item' ? current.path : null}
              open={open}
              closeKey={close}
              renamePath={renamePath}
              {...(panel === 'files' ? {
                collapsed: folderCollapsed,
                setCollapsed: setFolderCollapsed,
                onCollapse: () => {
                  sidebarFocusTarget.current = 'expand';
                  setSidebarCollapsed(true);
                  setPanel('files');
                },
              } : {})}
            />
          )}
        </div>
        <div className="editor-area">
          <div className="tabs" role="tablist" aria-label={t('tabs.editor_tabs')}>
            {tabs.map((tab, index) => {
              const key = tabKey(tab);
              const selected = key === active;
              return (
                <div
                  key={key}
                  className={`tab${selected ? ' on' : ''}`}
                  role="presentation"
                  onClick={() => setActive(key)}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setTabMenu({ key, x: e.clientX, y: e.clientY });
                  }}
                >
                  <button type="button" className="tab-select" role="tab" id={`${tabsId}-tab-${index}`}
                    aria-selected={selected} aria-controls={`${tabsId}-panel-${index}`}
                    tabIndex={selected || (!current && index === 0) ? 0 : -1}
                    onClick={(event) => { event.stopPropagation(); setActive(key); }}
                    onKeyDown={(event) => {
                      let target: number;
                      switch (event.key) {
                        case 'ArrowLeft': target = (index + tabs.length - 1) % tabs.length; break;
                        case 'ArrowRight': target = (index + 1) % tabs.length; break;
                        case 'Home': target = 0; break;
                        case 'End': target = tabs.length - 1; break;
                        default: return;
                      }
                      event.preventDefault();
                      event.stopPropagation();
                      setActive(tabKey(tabs[target]));
                      document.getElementById(`${tabsId}-tab-${target}`)?.focus();
                    }}>
                    {pinned.includes(key) && <span className="pin" title={t('tabs.pin')}><Icon name="pin" size={13} /></span>}
                    <span className="tab-title">{tabTitle(tab)}</span>
                    {unsaved.dirty(key) && <span className="dirty" title={t('status.unsaved')}>●</span>}
                  </button>
                  <button
                    type="button"
                    className="x"
                    tabIndex={selected ? 0 : -1}
                    aria-label={t('tabs.close')}
                    onClick={(e) => {
                      e.stopPropagation();
                      close(key);
                    }}
                  >
                    <Icon name="close" size={14} />
                  </button>
                </div>
              );
            })}
          </div>
          {tabMenu && <ContextMenu x={tabMenu.x} y={tabMenu.y} items={tabMenuItems(tabMenu.key)} onClose={() => setTabMenu(null)} />}
          <div className="tab-body">
            {tabs.length === 0 && <EmptyEditor onQuickOpen={() => setQuickOpen(true)} />}
            {tabs.map((tab, index) => {
              const key = tabKey(tab);
              return (
                <div key={key} role="tabpanel" id={`${tabsId}-panel-${index}`}
                  aria-labelledby={`${tabsId}-tab-${index}`} hidden={key !== active}
                  style={{ display: key === active ? undefined : 'none', height: '100%' }}
                >
                  <TabScope registry={unsaved} tab={key} label={tabTitle(tab)}>
                  <ErrorBoundary label={tabTitle(tab)}>
                  <Suspense fallback={<Loading />}>
                    {tab.type === 'item' && (
                      <ItemEditor
                        workId={workId}
                        path={tab.path}
                        outfitRequest={outfitRequest?.path === tab.path ? outfitRequest : undefined}
                        editDeployCode={editDeployCode}
                        info={info.data!}
                        onStatus={(s) => setStatus((all) => ({ ...all, [key]: s }))}
                        onReview={(draft) => open({ type: 'review', draft })}
                        onRenamed={renamePath}
                        onOpen={(path) => open({ type: 'item', path })}
                        onImage={(view: ImageView, characterId?: string, outfitId?: string) => open({ type: 'image', view, characterId, outfitId })}
                      />
                    )}
                    {tab.type === 'work-settings' && <WorkSettings workId={workId} info={info.data!} />}
                      {tab.type === 'settings' && <AppSettings request={tab.section ? { section: tab.section, at: tab.at ?? 0 } : undefined} />}
                    {tab.type === 'review' && <ReviewTab workId={workId} draftId={tab.draft} onDone={() => close(key)} openItem={(path) => open({ type: 'item', path })} />}
                    {tab.type === 'compare' && <CompareTab workId={workId} snapshot={tab.snapshot} />}
                    {tab.type === 'relations' && <RelationsTab workId={workId} openItem={(path) => open({ type: 'item', path })} />}
                    {tab.type === 'glossary' && <GlossaryTab workId={workId} />}
                    {tab.type === 'image' && (
                      <ImageScreen
                        active={windowActive && key === active}
                        focused={imageFocus}
                        toggleFocus={() => setImageFocus(value => !value)}
                        workId={workId}
                        view={tab.view}
                        editDeployCode={editDeployCode}
                        expressionRequest={tab.view === 'library' && !tab.characterId ? expressionRequest : undefined}
                        characterId={tab.characterId}
                        outfitId={tab.outfitId}
                        openView={(view) => open({ type: 'image', view, characterId: tab.characterId, outfitId: tab.outfitId })}
                        openImage={(view, characterId, outfitId) => open({ type: 'image', view, characterId, outfitId })}
                        openItem={(path) => open({ type: 'item', path })}
                        openSettings={(section) => open({ type: 'settings', section, at: Date.now() })}
                      />
                    )}
                  </Suspense>
                  </ErrorBoundary>
                  </TabScope>
                </div>
              );
            })}
          </div>
        </div>
        <div className="aux" style={{ display: aux && !focusingImage ? 'flex' : 'none' }}>
          {aux && (
            <AuxPanel
              tab={aux}
              setTab={setAux}
              workId={workId}
              activePath={current?.type === 'item' ? current.path : null}
              openItem={(path) => open({ type: 'item', path })}
              openDraft={(draft) => open({ type: 'review', draft })}
              pendingDrafts={pendingDrafts}
              attach={agentAttach}
              onAttached={() => setAgentAttach(null)}
            />
          )}
        </div>
      </div>
      <div className="statusbar">
        <span>{currentStatus ? (active && unsaved.dirty(active) ? t('status.unsaved') : t('status.saved')) : ''}</span>
        {currentStatus && (
          <span
            className={
              sizeLimit && currentStatus.size > sizeLimit ? 'err' : sizeLimit && currentStatus.size > sizeLimit * 0.9 ? 'warn' : ''
            }
          >
            {formatAmount(currentStatus.size, currentStatus.unit, currentStatus.estimated)}
            {sizeLimit ? ` / ${formatAmount(sizeLimit, currentStatus.unit, false)}` : ''}
          </span>
        )}
        <span>{t('status.preset', { name: effective?.linked?.join(', ') || 'generic' })}</span>
        <span className="grow" />
        {runningJobs[0] && (
          <span className="row" style={{ gap: 4 }}>
            <Icon name="jobs" size={13} /> {runningJobs[0].title} {runningJobs[0].progress}%
          </span>
        )}
      </div>
      {quickOpen && <QuickOpen workId={workId} onClose={() => setQuickOpen(false)} onOpen={(path) => open({ type: 'item', path })} />}
      {packing && <PackageExportDialog ids={[workId]} onClose={() => setPacking(false)} />}
      {exporting && <ExportDialog workId={workId} onClose={() => setExporting(false)} openItem={(path) => open({ type: 'item', path })} />}
      {renaming && <RenameDialog workId={workId} renamePath={renamePath} onClose={() => setRenaming(false)} />}
      {llmJob && <Dialog title={t('llm_tools.title')} onClose={() => !llmBusy && setLlmJob(null)} actions={<button className="primary" disabled={llmBusy} onClick={runLlmJob}>{t('llm_tools.run')}</button>}>
        <RunLlmSelector task="consistency" value={llm} onChange={setLlm} disabled={llmBusy} />
      </Dialog>}
      {authoring && <AuthoringDialog workId={workId} onClose={() => setAuthoring(false)} />}
      {pending && (
        <Dialog
          title={t('leave.title')}
          onClose={() => !savingAll && setPending(null)}
          actions={
            <>
              <button
                className="danger"
                disabled={savingAll}
                onClick={() => {
                  const run = pending.run;
                  setPending(null);
                  run();
                }}
              >
                {t('leave.discard')}
              </button>
              <button className="primary" disabled={savingAll || !unsavedTabs.every(savable)} onClick={saveAllAndContinue}>
                {t('leave.save_all')}
              </button>
            </>
          }
        >
          <p>{t('leave.body')}</p>
          <ul className="col" style={{ gap: 2, margin: 0 }}>
            {unsavedTabs.map((tab) => (
              <li key={tabKey(tab)}>
                {tabTitle(tab)}
                {!savable(tab) && <span className="faint"> — {t('leave.save_there')}</span>}
              </li>
            ))}
          </ul>
        </Dialog>
      )}
    </div>
  );
}

function findCharacterPath(entries: TreeEntry[], id: string): string | undefined {
  for (const entry of entries) {
    if (entry.kind === 'character' && entry.id === id) return entry.path;
    if (entry.children) {
      const match = findCharacterPath(entry.children, id);
      if (match) return match;
    }
  }
  return undefined;
}

function formatAmount(n: number, unit: EditorStatus['unit'], estimated: boolean) {
  if (unit === 'chars') return t('status.chars', { n: n.toLocaleString() });
  if (unit === 'tokens') return t(estimated ? 'status.tokens_estimated' : 'status.tokens', { n: n.toLocaleString() });
  return formatBytes(n);
}

function tabTitle(tab: Tab) {
  switch (tab.type) {
    case 'item':
      return tab.path.split('/').pop();
    case 'work-settings':
      return t('window.work_settings');
    case 'settings':
      return t('window.settings');
    case 'review':
      return t('review.tab');
    case 'compare':
      return `${t('history.compare_tab')} · ${tab.label || snapshotTime(tab.snapshot)}`;
    case 'relations':
      return t('panel.relations');
    case 'glossary':
      return t('panel.glossary');
    case 'image':
      return [t(`image_menu.${tab.view}`), tab.characterId, tab.outfitId].filter(Boolean).join(' · ');
    default:
      return '';
  }
}

function EmptyEditor({ onQuickOpen }: { onQuickOpen: () => void }) {
  return (
    <div className="empty">
      <p>{t('editor.empty')}</p>
      <p className="faint">
        Ctrl+P {t('editor.quick_open')} · Ctrl+Shift+F {t('panel.search')} · Ctrl+Shift+L {t('common.lock')}
      </p>
      <button onClick={onQuickOpen}>{t('editor.quick_open')}</button>
    </div>
  );
}
