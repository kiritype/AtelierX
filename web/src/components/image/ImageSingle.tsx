import PresetModelsButton from './PresetModels';
import { reconnectSettings } from '../../lib/reconnectSettings';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useRef, useState } from 'react';
import { ApiError, get, post, put } from '../../api';
import { t, tm, msgText } from '../../i18n';
import type { ImageView } from '../../types';
import type { GalleryToolsResponse, PromptSource, SingleRun, SingleRuns } from '../../imageTypes';
import { combineSources, promptSources, restorePromptSources, validSources, cleanPrompt, editablePrompt, replaceSource } from '../../lib/singlePromptSources';
import { settingsFromPreset } from '../../lib/presetSettings';
import { SINGLE_PRESET_HANDOFF } from '../../lib/presetHandoff';
import { fits } from '../../lib/fragments';
import { useUnsaved } from '../Unsaved';
import { cancellable, finished, unfinished } from '../../lib/lifecycle';
import { Loading } from '../ui';
import type { ImageServices } from '../ImageServiceSettings';
import GenSettings, { FAMILY_DEFAULTS, useCatalog, type GenerationSettings } from './GenSettings';
import NovelAISettings from './NovelAISettings';
import PixAISettings from './PixAISettings';
import { SERVICE_NAMES } from './serviceSettings';
import { sendToLab } from './ImageLab';
import { sendToTools } from '../../lib/toolHandoff';
import GalleryDetailFrame from './GalleryDetailFrame';
import SingleResultDetails from './SingleResultDetails';
import { resultSeed, resultSettings } from './singleResult';
import GenerationResolution, { ShotResolution } from './GenerationResolution';
import SinglePromptMaterials, { StyleThumbnails, tagsText, type StyleChoice } from './SinglePromptMaterials';
import ShotPicker from './ShotPicker';
import { AUTO_SHOT, compositionSource, shotChoiceFromSource, useShotLibrary, type ShotChoice } from '../../lib/shots';
import QueuedImageNotice from './QueuedImageNotice';
import './ImageSingle.css';
import MossLayoutEditor, { MossMode } from './MossLayoutEditor';
import { compileMoss, freshMoss, mossErrors, mossJoin } from '../../lib/mossLayout';
import type { MossDocument } from '../../imageTypes';

type Service = 'comfyui' | 'novelai' | 'pixai';
type Draft = { schema_version: 4; moss_layout?: MossDocument; positive: string; negative: string; service: Service; settings: Record<Service, Record<string, unknown>>; preset: string; sources: PromptSource[]; legacyPreset?: boolean };
type SavedDraft = { draft: Draft | null; revision: string };
type Preset = StyleChoice & { service: string; family: string; settings: Record<string, unknown>; common?: string[]; artist?: { positive?: string; negative?: string } };
type Common = { id: string; name: string; prompt?: string[]; target?: string; targets?: string[] };
const storageKey = (work?: string) => work ? `atelierx-single-v2-${work}` : 'atelierx-single-standalone-v1';
const fresh = (): Draft => ({ schema_version: 4, positive: '', negative: '', service: 'comfyui', preset: '', sources: [], settings: {
  comfyui: { family: 'anima', ...FAMILY_DEFAULTS.anima, seed: -1 }, novelai: {}, pixai: {},
} });
function readDraft(work?: string): Draft {
  const fallback = fresh();
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey(work)) || 'null') as Draft | null;
    if (!saved || typeof saved.positive !== 'string' || typeof saved.negative !== 'string' || !['comfyui', 'novelai', 'pixai'].includes(saved.service)) return fallback;
    return { ...fallback, moss_layout: saved.moss_layout, positive: saved.positive, negative: saved.negative, service: saved.service,
      preset: validSources(saved.sources) && typeof saved.preset === 'string' ? saved.preset : '',
      sources: validSources(saved.sources) ? saved.sources.filter(source => source.kind !== 'direct') : [],
      legacyPreset: saved.legacyPreset || (!validSources(saved.sources) && !!saved.preset),
      settings: Object.fromEntries(Object.entries(fallback.settings).map(([key, value]) => [key, { ...value, ...saved.settings?.[key as Service] }])) as Draft['settings'] };
  } catch { return fallback; }
}
const active = (run: SingleRun | undefined) => unfinished(run?.status);
function batchProgress(runs: SingleRun[], total: number) {
  const counts = { done: 0, failed: 0, cancelled: 0, interrupted: 0, queued: 0, running: 0, cancelling: 0, unknown: total - runs.length };
  for (const run of runs) counts[run.status]++;
  const done = runs.filter(run => finished(run.status)).length;
  const title = done === total ? t('single.batch_finished', { total }) : t('single.batch_progress', { done, total });
  const details = Object.entries(counts).filter(([, n]) => n > 0)
    .map(([status, n]) => t('single.batch_count', { state: t(status === 'done' ? 'single.success' : 'single.state.' + status), n }));
  return [title, ...details].join(' · ');
}
const filenameOf = (run: SingleRun) => run.path?.split('/').pop() || `${run.id}.png`;
const localTime = (value: string) => {
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? value : date.toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' });
};
const HISTORY_PAGE_SIZE = 6;

export default function ImageSingle({ workId, openView, openSettings, active: screenActive = true }: {
  workId?: string;
  openView: (view: ImageView) => void;
  openSettings?: (section?: 'image' | 'install') => void;
  active?: boolean;
}) {
  const id = useId();
  const endpoint = workId ? `/api/works/${workId}/image/single` : '/api/image/single';
  const qc = useQueryClient();
  const [draft, setDraft] = useState(() => readDraft(workId));
  const [stored, setStored] = useState('');
  const [storageFailed, setStorageFailed] = useState(false);
  const [draftLoaded, setDraftLoaded] = useState(!!workId);
  const [draftLoadingError, setDraftLoadingError] = useState('');
  const [draftSaveError, setDraftSaveError] = useState('');
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [draftSaving, setDraftSaving] = useState(false);
  const draftRevision = useRef('');
  const saveInFlight = useRef(false);
  const [mossInvalid, setMossInvalid] = useState(false);
  const [pending, setPending] = useState(false);
  const retrying = useRef(false);
  const [countInput, setCountInput] = useState('1');
  const [batchIds, setBatchIds] = useState<string[]>([]);
  const [runId, setRunId] = useState('');
  const [error, setError] = useState('');
  const [handoffPending, setHandoffPending] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [historyPage, setHistoryPage] = useState(0);
  const services = useQuery<ImageServices>({ queryKey: ['image-services'], queryFn: () => get('/api/image/services') });
  const catalog = useCatalog();
  const returnFromSettings = useRef(false);
  useEffect(() => {
    if (!screenActive || !returnFromSettings.current) return;
    returnFromSettings.current = false;
    void qc.invalidateQueries({ queryKey: ['image-catalog'] });
    void qc.invalidateQueries({ queryKey: ['image-services'] });
    void qc.invalidateQueries({ queryKey: ['image-service-account', 'novelai'] });
  }, [qc, screenActive]);

  function openPreparation(section: 'image' | 'install' = 'image') {
    if (!openSettings) return;
    returnFromSettings.current = true;
    openSettings(section);
  }
  const { compositions, rules } = useShotLibrary(workId);
  const [unappliedShot, setUnappliedShot] = useState<ShotChoice>(AUTO_SHOT);
  const presets = useQuery<Preset[]>({ queryKey: ['image-presets'], queryFn: () => get('/api/image/presets') });
  const commons = useQuery<Record<string, Common>>({ queryKey: ['image-lib', 'common', workId], queryFn: () => get(`/api/image/library/common${workId ? `?work=${workId}` : ''}`) });
  const runs = useQuery<SingleRuns>({ queryKey: ['image-single-runs', workId], queryFn: () => get(`${endpoint}/runs`), refetchInterval: 1500 });
  const history = (runs.data?.runs ?? []).slice(0, 100);
  const parsedCount = countInput.trim() === '' ? NaN : Number(countInput);
  const countValid = Number.isInteger(parsedCount) && parsedCount >= 1 && parsedCount <= 50;
  const count = countValid ? parsedCount : 1;
  const batchRuns = batchIds.map(bid => history.find(r => r.id === bid)).filter((r): r is SingleRun => !!r);
  const activeBatchRuns = batchRuns.filter(r => cancellable(r.status));
  const failures = batchRuns.filter(r => r.status === 'failed');
  const progress = batchIds.length > 1 ? batchProgress(batchRuns, batchIds.length) : '';
  const pageCount = Math.max(1, Math.ceil(history.length / HISTORY_PAGE_SIZE));
  const page = Math.min(historyPage, pageCount - 1);
  const visibleHistory = history.slice(page * HISTORY_PAGE_SIZE, (page + 1) * HISTORY_PAGE_SIZE);
  const run = history.find(r => r.id === runId) ?? (batchIds.includes(runId) ? undefined : history[0]);
  const busy = pending || history.some(active);
  const serialized = JSON.stringify(draft);
  useEffect(() => {
    if (workId) return;
    let cancelled = false;
    setDraftLoaded(false); setDraftLoadingError('');
    get<SavedDraft>('/api/image/single/draft').then(result => {
      if (cancelled) return;
      draftRevision.current = result.revision;
      const saved = result.draft ?? readDraft();
      setDraft({ ...saved, schema_version: 4 }); setStored(result.draft ? JSON.stringify(saved) : '');
      setStorageFailed(false); setDraftLoaded(true);
    }).catch(err => { if (!cancelled) setDraftLoadingError(err instanceof ApiError ? tm(err.msg) : String(err)); });
    return () => { cancelled = true; };
  }, [workId, loadAttempt]);
  async function saveDraft(): Promise<boolean> {
    if (!draftLoaded || saveInFlight.current) return false;
    saveInFlight.current = true; setDraftSaving(true);
    try {
      try { localStorage.setItem(storageKey(workId), serialized); } catch (err) { if (workId) throw err; }
      if (!workId) {
        const saved = await put<SavedDraft>('/api/image/single/draft', { draft, revision: draftRevision.current });
        draftRevision.current = saved.revision;
      }
      setStored(serialized); setStorageFailed(false); setDraftSaveError(''); return true;
    } catch (err) { setStorageFailed(true); setDraftSaveError(err instanceof ApiError ? tm(err.msg) : String(err)); return false; }
    finally { saveInFlight.current = false; setDraftSaving(false); }
  }
  useEffect(() => {
    if (!draftLoaded || draftSaving || storageFailed || stored === serialized) return;
    if (workId) { void saveDraft(); return; }
    const timer = setTimeout(() => { void saveDraft(); }, 300);
    return () => clearTimeout(timer);
  }, [serialized, workId, draftLoaded, draftSaving, storageFailed, stored]);
  useUnsaved('single-draft', (draftLoaded && stored !== serialized) || busy, async () => (await saveDraft()) && !busy);
  useEffect(() => {
    if (!draftLoaded || !catalog.data?.connected) return;
    const defaults = catalog.data.defaults;
    setDraft(current => current.settings.comfyui.model || current.settings.comfyui.family === 'moss' ? current : {
      ...current, settings: { ...current.settings, comfyui: { ...defaults, ...current.settings.comfyui, model: defaults.model } },
    });
  }, [catalog.data, draftLoaded]);
  const update = (patch: Partial<Draft>) => setDraft(current => ({ ...current, ...patch }));
  function selectService(service: Service) {
    setDraft(current => current.service === service ? current : {
      ...current, service, preset: '',
      sources: current.sources.filter(source => !['style', 'common'].includes(source.kind)),
    });
  }
  const settings = draft.settings[draft.service];
  const fixedSeed = typeof settings.seed === 'number' && Number.isFinite(settings.seed) && settings.seed >= 0;
  const isMoss = draft.service === 'comfyui' && settings.family === 'moss';
  const mossDoc: MossDocument = { ...(draft.moss_layout ?? freshMoss()), width: Number(settings.width ?? 1024), height: Number(settings.height ?? 1024) };
  const mossActive = isMoss && mossDoc.mode === 'layout';
  const mossSceneMaterial = mossJoin(...draft.sources.filter(s => ['common', 'style', 'composition'].includes(s.kind)).map(s => s.positive));
  const setMoss = (moss_layout: MossDocument) => update({ moss_layout });
  const setSettings = (value: Record<string, unknown>) => setDraft(current => ({ ...current, settings: { ...current.settings, [current.service]: value } }));
  const isComfy = draft.service === 'comfyui';
  const serviceInfo = services.data?.services.find(service => service.id === draft.service);
  const serviceQuery = isComfy ? catalog : services;
  const connected = serviceQuery.isSuccess && (isComfy ? catalog.data?.connected : serviceInfo?.supported && serviceInfo.connected);
  const missingMoss = connected && isMoss && !catalog.data?.nodes?.moss;
  const servicePresets = (presets.data ?? []).filter(preset => preset.service === draft.service);
  const shotTarget = draft.service === 'comfyui' ? String(settings.family || 'anima') : draft.service;
  const frozenShot = draft.sources.find(source => source.kind === 'composition');
  const shotChoice = frozenShot ? shotChoiceFromSource(frozenShot.id) : unappliedShot;
  function chooseShot(choice: ShotChoice) {
    const source = compositionSource(choice, rules.data, compositions.data, shotTarget);
    setUnappliedShot(source ? AUTO_SHOT : choice);
    setDraft(current => ({ ...current, sources: replaceSource(current.sources, 'composition', source) }));
  }
  const appliedStyle = draft.sources.find(source => source.kind === 'style');
  const sourceList = promptSources(draft.positive, draft.negative, draft.sources);
  const positive = mossActive ? compileMoss(mossDoc, mossSceneMaterial) : combineSources(sourceList, 'positive');
  const negative = mossActive ? mossJoin(draft.negative, ...draft.sources.map(s => s.negative), ...mossDoc.items.map(i => i.resolved?.negative)) : combineSources(sourceList, 'negative');
  function choosePreset(ident: string, fromHandoff = false) {
    const preset = (fromHandoff ? presets.data : servicePresets)?.find(item => item.id === ident);
    const service = (preset?.service ?? draft.service) as Service;
    const target = preset?.service === 'comfyui' ? preset.family : preset?.service;
    const items = (preset?.common ?? []).map(key => commons.data?.[key]);
    if (items.some(item => !item || !fits(item, target))) { setError(t('materials.common_unavailable')); return; }
    const selected = items.filter((item): item is Common => !!item);
    const materials: PromptSource[] = preset ? [
      { kind: 'common', id: preset.id, name: preset.name, positive: tagsText(selected.filter(item => item.target !== 'negative').flatMap(item => item.prompt ?? [])),
        negative: tagsText(selected.filter(item => item.target === 'negative').flatMap(item => item.prompt ?? [])) },
      { kind: 'style', id: preset.id, name: preset.name, positive: cleanPrompt(preset.artist?.positive ?? ''), negative: cleanPrompt(preset.artist?.negative ?? '') },
    ] : [];
    setError('');
    setDraft(current => ({ ...current, service, preset: ident, legacyPreset: false,
      sources: [...current.sources.filter(source => !['style', 'common'].includes(source.kind)), ...materials],
      settings: preset ? { ...current.settings, [service]: service === 'comfyui'
        ? settingsFromPreset(current.settings.comfyui, preset.settings, preset.family as 'anima' | 'sdxl' | 'moss', FAMILY_DEFAULTS)
        : { ...(!(fromHandoff && preset.settings.model) ? current.settings[service] : {}), ...preset.settings } } : current.settings }));
  }
  useEffect(() => {
    const receive = () => {
      if (!draftLoaded || !screenActive || !presets.data || !commons.data) return;
      const raw = sessionStorage.getItem(SINGLE_PRESET_HANDOFF);
      if (!raw) return;
      try {
        const handoff = JSON.parse(raw) as { workId?: string; presetId: string };
        if (handoff.workId !== workId) return;
        sessionStorage.removeItem(SINGLE_PRESET_HANDOFF);
        if (presets.data.some(preset => preset.id === handoff.presetId)) choosePreset(handoff.presetId, true);
      } catch { sessionStorage.removeItem(SINGLE_PRESET_HANDOFF); }
    };
    receive();
    window.addEventListener(SINGLE_PRESET_HANDOFF, receive);
    return () => window.removeEventListener(SINGLE_PRESET_HANDOFF, receive);
  }, [presets.data, commons.data, workId, screenActive, draftLoaded]);
  const fail = (err: unknown) => setError(err instanceof ApiError ? tm(err.msg) : String(err));
  const refresh = () => qc.invalidateQueries({ queryKey: ['image-single-runs', workId] });
  async function enqueue(value = draft, repeatOk = false, requestedCount = count) {
    const moss = value.service === 'comfyui' && value.settings.comfyui.family === 'moss';
    const doc = { ...(value.moss_layout ?? freshMoss()), width: Number(value.settings.comfyui.width ?? 1024), height: Number(value.settings.comfyui.height ?? 1024) };
    if (busy || !Number.isInteger(requestedCount) || requestedCount < 1 || requestedCount > 50 || (moss && doc.mode === 'layout' ? mossErrors(doc).length > 0 : !combineSources(promptSources(value.positive, value.negative, value.sources), 'positive'))) return;
    setPending(true); setError('');
    try {
      const request = {
        positive: value.positive, negative: value.negative, service: value.service,
        ...(moss ? { moss_layout: doc } : {}),
        ...(requestedCount > 1 ? { count: requestedCount } : {}),
        preset_id: value.preset || undefined, prompt_sources: promptSources(value.positive, value.negative, value.sources), settings: value.settings[value.service], repeat_ok: repeatOk,
      };
      let response: { job_id: string; job_ids?: string[]; count?: number };
      try { response = await post(endpoint, request); }
      catch (err) {
        if (!(err instanceof ApiError && err.msg.key === 'server.image.services.repeat' && confirm(tm(err.msg)))) throw err;
        response = await post(endpoint, { ...request, repeat_ok: true });
      }
      setBatchIds((response.job_ids?.length ?? 1) > 1 ? response.job_ids! : []);
      setRunId(response.job_id);
      setHistoryPage(0);
      setPreviewOpen(false);
      await refresh();
    } catch (err) { fail(err); }
    finally { setPending(false); }
  }
  async function cancel() {
    if (!run || !cancellable(run.status)) return;
    try { await post(`/api/image/jobs/${run.id}/cancel`); await refresh(); }
    catch (err) { fail(err); }
  }
  async function cancelBatch() {
    if (!activeBatchRuns.length) return;
    try {
      await Promise.all(activeBatchRuns.map(item => post(`/api/image/jobs/${item.id}/cancel`)));
      await refresh();
    } catch (err) { fail(err); }
  }
  function nextFailure() {
    const index = failures.findIndex(item => item.id === runId);
    setRunId(failures[(index + 1) % failures.length].id);
    setError('');
    setPreviewOpen(false);
  }
  async function retry(batch: boolean) {
    if (retrying.current || pending || (!batch && busy)) return;
    const targets = batch ? failures : run ? [run] : [];
    if (!targets.length) return;
    if (batch && !confirm(t('single.retry_failed_confirm', {
      n: targets.length, items: targets.map(item => '#' + (batchIds.indexOf(item.id) + 1)).join(', '),
    }))) return;
    retrying.current = true;
    setPending(true); setError('');
    const accepted = new Map<string, string>();
    try {
      // A user can lower the per-request limit after submitting the original batch.
      const online = targets.filter(item => item.service !== 'comfyui').length;
      if (batch && online) {
        const { max_images_per_run: limit } = await get<ImageServices>('/api/image/services');
        if (limit && online > limit) {
          setError(t('server.image.services.over_limit', { n: online, limit }));
          return;
        }
      }
      // Stop on the first refusal. Keep each confirmed replacement even if the next one fails.
      for (const item of targets) {
        const response = await post<{ job_id: string }>(`/api/image/jobs/${item.id}/retry`);
        accepted.set(item.id, response.job_id);
      }
    } catch (err) {
      if (batch) {
        const reason = err instanceof ApiError ? tm(err.msg) : String(err);
        setError(t('single.retry_partial', { accepted: accepted.size, total: targets.length, reason }));
        setRunId(targets[accepted.size].id);
      } else fail(err);
    } finally {
      if (accepted.size) {
        const first = targets[0].id;
        setBatchIds(current => current.includes(first) ? current.map(id => accepted.get(id) ?? id) : []);
        if (accepted.size === targets.length) setRunId(accepted.get(first)!);
        setHistoryPage(0);
        setPreviewOpen(false);
        await refresh();
      }
      retrying.current = false;
      setPending(false);
    }
  }
  function restore(selected: SingleRun) {
    if (busy || !selected.actual || !selected.service) return;
    setPreviewOpen(false);
    setUnappliedShot(AUTO_SHOT);
    setDraft(current => ({ ...current, ...restorePromptSources(selected),
      service: selected.service, preset: '', legacyPreset: false, moss_layout: selected.actual.moss_layout ?? selected.request?.moss_layout,
      settings: { ...current.settings, [selected.service]: resultSettings(selected) },
    }));
  }
  async function regenerate(newSeed: boolean) {
    if (!run?.actual || !run.service || (!newSeed && resultSeed(run) === undefined)) return;
    const value = {
      ...draft, ...restorePromptSources(run), service: run.service, preset: '', legacyPreset: false, moss_layout: run.actual.moss_layout ?? run.request?.moss_layout,
      settings: { ...draft.settings, [run.service]: resultSettings(run, newSeed) },
    };
    await enqueue(value, true, 1);
  }
  async function handoffTools() {
    if (!run?.path || handoffPending) return;
    setHandoffPending(true); setError('');
    try {
      const response = await post<GalleryToolsResponse>('/api/image/tools/gallery', { paths: [run.path] });
      const item = response.items[0];
      if (!item) throw new Error(t('single.handoff_failed'));
      sendToTools(item.id);
      setPreviewOpen(false);
      openView('tools');
    } catch (err) { fail(err); }
    finally { setHandoffPending(false); }
  }
  function handoffLab() {
    if (!run?.actual || !run.path || run.service !== 'comfyui') return;
    sendToLab({ positive: editablePrompt(run.actual.positive), negative: editablePrompt(run.actual.negative),
      settings: resultSettings(run) as GenerationSettings, source: run.path });
    setPreviewOpen(false);
    openView('lab');
  }
  const resultDetails = run && <SingleResultDetails key={run.id} run={run}
    current={{ service: draft.service, positive, negative, settings, sources: sourceList.filter(source => source.kind !== 'direct') }}
    restoredSources={restorePromptSources(run).sources}
    busy={busy} handoffPending={handoffPending} restore={() => restore(run)} regenerate={regenerate}
    handoff={workId ? target => target === 'tools' ? handoffTools() : handoffLab() : undefined} />;

  const comfy = settings as GenerationSettings;
  const selectedCatalog = catalog.data;
  const missingPresetModel = !!(connected && isComfy && appliedStyle?.id && selectedCatalog && [
    [comfy.model, selectedCatalog.models],
    [comfy.text_encoder, selectedCatalog.text_encoders],
    [comfy.vae, selectedCatalog.vaes],
    [comfy.upscale?.model, selectedCatalog.upscale_models],
  ].some(([name, choices]) => typeof name === 'string' && name && Array.isArray(choices) && !choices.includes(name)));
  const ready = connected && !missingMoss && !missingPresetModel;
  const readinessLabel = serviceQuery.isPending ? 'single.readiness_checking'
    : serviceQuery.isError ? 'single.readiness_failed'
    : !connected ? isComfy ? 'gen.not_connected' : serviceInfo?.supported ? 'single.service_unavailable' : 'image_services.not_supported'
    : missingMoss ? 'moss.nodes_missing'
    : missingPresetModel ? 'single.readiness_models'
    : isComfy ? 'single.readiness_ready' : 'single.readiness_key';
  const canOpenPreparation = !serviceQuery.isPending
    && (serviceQuery.isError || missingMoss || (!connected && (isComfy || serviceInfo?.supported)));
  const modelCheck = isComfy && appliedStyle?.id && <PresetModelsButton ids={[appliedStyle.id]} onResolved={(before, after) => {
    setDraft(current => ({ ...current, settings: { ...current.settings, comfyui: reconnectSettings(
      current.settings.comfyui, before.find(p => p.id === appliedStyle.id), after.find(p => p.id === appliedStyle.id),
    ) } }));
    void qc.invalidateQueries({ queryKey: ['image-catalog'] });
  }} />;

  if (!draftLoaded) return draftLoadingError ? <div role="alert">{draftLoadingError} <button onClick={() => setLoadAttempt(n => n + 1)}>{t('single.reload_draft')}</button></div> : <Loading />;

  return <section className={isMoss ? "single-image generation-page moss-single" : "single-image generation-page"} aria-label={t('image_menu.single')}>
    <div className="generation-content">
    <header className="single-heading"><div><h2>{t('image_menu.single')}</h2><span className="faint">{t(workId ? 'single.subtitle' : 'single.standalone_about')}</span></div>
      {workId && <div className="seg" aria-label={t('single.mode')}><button type="button" className="on" aria-pressed="true">{t('single.general')}</button><button type="button" disabled>{t('single.multi')}</button></div>}
    </header>
    <div className="generation-service-bar">
      <div className="generation-service-tabs" role="group" aria-label={t('gen.service')}>
        {(['comfyui', 'novelai', 'pixai'] as Service[]).map(service => <button type="button" key={service} className={draft.service === service ? 'on' : ''} aria-pressed={draft.service === service} onClick={() => selectService(service)}>{SERVICE_NAMES[service]}</button>)}
      </div>
      <div className="row small" style={{ flexWrap: 'wrap' }}>
        <span role="status" className={ready || serviceQuery.isPending ? 'faint' : 'warn-text'}>{t(readinessLabel)}</span>
        {openSettings && canOpenPreparation && <button type="button" className="ghost" onClick={() => openPreparation(missingMoss ? 'install' : 'image')}>{t(missingMoss ? 'reference.open_install' : 'gen.open_settings')}</button>}
        {!connected && !serviceQuery.isPending && (isComfy || serviceQuery.isError) && <button type="button" className="ghost" disabled={serviceQuery.isFetching} onClick={() => void serviceQuery.refetch()}>{t('common.retry')}</button>}
        {missingPresetModel && modelCheck}
      </div>
    </div>
    <div className="single-layout">
      <div className="single-form single-settings">
        <label className="single-field"><span>{t('single.preset')}</span><select value={appliedStyle ? '__snapshot__' : ''} onChange={e => { if (e.target.value !== '__snapshot__') choosePreset(e.target.value); }} disabled={commons.isPending}>
          {appliedStyle && <option value="__snapshot__" disabled>{t('materials.applied_style', { name: appliedStyle.name })}</option>}
          <option value="">{t('gen.no_preset')}</option>{servicePresets.map(preset => <option key={preset.id} value={preset.id}>{preset.name}</option>)}
        </select></label>
        {draft.legacyPreset && <p className="warn-text">{t('materials.legacy_draft')}</p>}
        {!missingPresetModel && modelCheck}
        <StyleThumbnails presets={servicePresets} selected={appliedStyle?.id ?? ''} choose={choosePreset} disabled={commons.isPending} />
        <button type="button" className="ghost" onClick={() => openView('presets')}>{t('materials.open_styles')}</button>
        <div className="section-title">{t('single.settings')}</div>
        <p className="faint small">{t('single.settings_hint')}</p>
        {isComfy && selectedCatalog?.connected && <GenSettings compact value={comfy} onChange={value => setSettings(value)} />}
        {draft.service === 'novelai' && <NovelAISettings compact value={settings} onChange={setSettings} openSettings={openSettings && connected ? () => openPreparation() : undefined} />}
        {draft.service === 'pixai' && <PixAISettings compact value={settings} onChange={setSettings} />}
      </div>
      <div className="single-workspace">
      <div className="single-form single-prompts">
        {isMoss && <MossMode mode={mossDoc.mode} onChange={mode => setMoss({ ...mossDoc, mode })} />}
        {!mossActive && <><label className="single-field" htmlFor={`${id}-positive`}><span>{t('single.positive')}</span><textarea id={`${id}-positive`} rows={6} value={draft.positive} placeholder={t('single.positive_hint')} onChange={e => update({ positive: e.target.value })} /></label>
        <label className="single-field" htmlFor={`${id}-negative`}><span>{t('single.negative')}</span><textarea id={`${id}-negative`} rows={3} value={draft.negative} placeholder={t('single.negative_hint')} onChange={e => update({ negative: e.target.value })} /></label>
        <div className="single-helpers"><button type="button" onClick={() => update({ positive: [draft.positive, 'a quiet lakeside, distant mountains, morning light'].filter(Boolean).join(', ') })}>{t('single.add_sample')}</button><span className="faint small">{t('single.sample_hint')}</span></div>
        <ShotResolution service={draft.service} value={settings}>
          {size => <ShotPicker value={shotChoice} rules={rules.data} compositions={compositions.data} target={shotTarget}
            frozenSource={frozenShot} onChange={chooseShot} {...size} />}
        </ShotResolution>
        <SinglePromptMaterials workId={workId} target={shotTarget} sources={draft.sources}
          change={modify => setDraft(current => ({ ...current, sources: modify(current.sources) }))} positive={draft.positive} negative={draft.negative} openLibrary={workId ? () => openView('library') : undefined} />
        <details className="single-details"><summary>{t('single.final_prompt')}</summary><h4>Positive</h4><pre>{positive || '—'}</pre><h4>Negative</h4><pre>{negative || '—'}</pre><p className="faint small">{t('single.final_note')}</p></details>
        {isMoss && <button type="button" onClick={() => setMoss({ ...mossDoc, scene: draft.positive })}>{t('moss.import_general')}</button>}
        </>}
        {mossActive && <><MossLayoutEditor value={mossDoc} onChange={setMoss} onInvalid={setMossInvalid} workId={workId} sceneMaterial={mossSceneMaterial} />
          <label className="single-field">{t('single.negative')}<textarea rows={2} value={draft.negative} onChange={e => update({ negative: e.target.value })} /></label></>}
        {storageFailed ? <p role="alert" className="warn-text">{workId ? t('single.storage_failed') : draftSaveError} <button onClick={saveDraft}>{t('common.save')}</button>
          {!workId && <button onClick={() => { if (confirm(t('single.reload_draft_confirm'))) setLoadAttempt(n => n + 1); }}>{t('single.reload_draft')}</button>}
        </p> : <p className="faint small">{t(workId ? 'single.local_draft' : stored === serialized ? 'single.portable_draft' : 'single.saving_draft')}</p>}
      </div>
      <div className="single-result">
        <div className="single-result-head"><h3>{t('single.result')}</h3><span role="status" aria-live="polite">{t(`single.state.${pending && !run ? 'queued' : run?.status ?? 'idle'}`)}</span></div>
        {progress && <section className="single-batch-strip" aria-label={progress}>
          <div className="single-batch-head">
            <span className="small" role="status">{progress}</span>
            {failures.length > 0 && <>
              <button type="button" className="small" onClick={nextFailure}>{t('single.next_failure', { n: failures.length })}</button>
              <button type="button" className="small" disabled={pending} onClick={() => void retry(true)}>{t('single.retry_failed', { n: failures.length })}</button>
            </>}
            {activeBatchRuns.length > 0 && <button type="button" className="small" onClick={() => void cancelBatch()}>{t('single.cancel_all', { n: activeBatchRuns.length })}</button>}
          </div>
          <div className="single-batch-pills">
            {batchIds.map((bid, index) => {
              const entry = history.find(r => r.id === bid);
              const selected = run?.id === bid;
              return <button key={bid} type="button" disabled={!entry} className={`single-batch-pill${selected ? ' is-selected' : ''}`} aria-pressed={selected}
                onClick={() => { setRunId(bid); setError(''); setPreviewOpen(false); }}>
                {entry?.image_url && <img src={entry.image_url} alt="" />}
                <span>#{index + 1}</span>
                <span className="faint small">{t(`single.state.${entry?.status ?? 'unknown'}`)}</span>
              </button>;
            })}
          </div>
        </section>}
        {screenActive && run?.status === 'queued' && <QueuedImageNotice />}
        {error && !previewOpen && <div className="single-review" role="alert">{error}</div>}
        {run?.error && <div className="single-review" role="alert">{msgText(run.error)}</div>}
        {run && ['failed', 'cancelled', 'interrupted'].includes(run.status) && <button type="button" disabled={busy} onClick={() => void retry(false)}>{t('single.retry')}</button>}
        {busy && <progress aria-label={t('single.progress')} />}
        {run?.image_url
          ? <button type="button" className="single-canvas" aria-label={t('single.open_preview')} onClick={() => setPreviewOpen(true)}><img src={run.image_url} alt="" /></button>
          : <div className="single-canvas"><div className="single-empty">{t('single.empty')}</div></div>}
        {resultDetails}
        <div className="single-result-links">{workId && <button type="button" className="ghost" onClick={() => openView('gallery')}>{t('image_menu.gallery')}</button>}<button type="button" className="ghost" onClick={() => openView('queue')}>{t('image_menu.queue')}</button></div>
        {history.length > 0 && <div className="single-history">
          <h4>{t(workId ? 'single.history' : 'single.standalone_history')}</h4>
          <p className="faint small">{t('single.history_limit')} {workId && <button type="button" className="ghost" onClick={() => openView('gallery')}>{t('single.view_all')}</button>}</p>
          <div className="single-history-list">{visibleHistory.map(entry => <button key={entry.id} type="button"
            className={`single-history-row${run?.id === entry.id ? ' is-selected' : ''}`} aria-pressed={run?.id === entry.id}
            onClick={() => { setRunId(entry.id); setError(''); setPreviewOpen(false); }}>
            {entry.image_url ? <img className="single-history-thumb" src={entry.image_url} alt="" /> : <span className="single-history-thumb" />}
            <span className="single-history-content"><span className="single-history-name" title={filenameOf(entry)}>{filenameOf(entry)}</span>
              <span className="faint small">{localTime(entry.created_at)} · {t(`single.state.${entry.status}`)}</span></span>
          </button>)}</div>
          {pageCount > 1 && <div className="single-history-pages"><button type="button" disabled={page === 0} onClick={() => setHistoryPage(page - 1)}>{t('single.previous_page')}</button>
            <span>{t('single.history_page', { current: page + 1, total: pageCount })}</span>
            <button type="button" disabled={page + 1 >= pageCount} onClick={() => setHistoryPage(page + 1)}>{t('single.next_page')}</button></div>}
        </div>}
      </div>
      </div>
    </div>
    </div>
    <footer className="image-gen-bar row" aria-label={t('gen.execution')}>
      <div className="generation-summary grow">
        <label className="single-count">
          <span>{t('single.count')}</span>
          <input type="number" min={1} max={50} step={1} value={countInput} disabled={busy}
            aria-label={t('single.count')} onChange={e => setCountInput(e.target.value)} />
        </label>
        <strong>{t('gen.images', { n: count })}</strong>
        <GenerationResolution service={draft.service} value={settings} />{isMoss && <span>{t("moss.active_input", { mode: t("moss.mode." + mossDoc.mode) })}</span>}
        {!countValid && <span className="warn-text small" role="alert">{t('single.count_range')}</span>}
        {countValid && count > 1 && fixedSeed && <span className="warn-text small" role="status">{t('single.fixed_seed_warning')}</span>}
      </div>
      <button type="button" className="primary" disabled={!countValid || busy || !ready || !positive || (mossActive && (mossInvalid || mossErrors(mossDoc).length > 0))} onClick={() => enqueue()}>{count === 1 ? t('single.run') : t('single.run_count', { n: count })}</button>
      {busy && activeBatchRuns.length > 1 ? <button type="button" onClick={() => void cancelBatch()}>{t('single.cancel_all', { n: activeBatchRuns.length })}</button>
        : busy && run && cancellable(run.status) && <button type="button" onClick={cancel}>{t('common.cancel')}</button>}
    </footer>
    {previewOpen && run?.image_url && <GalleryDetailFrame imageUrl={run.image_url} label={`${t('single.result')} · ${filenameOf(run)}`} close={() => setPreviewOpen(false)}>
      <div className="row"><strong className="grow single-modal-name" title={filenameOf(run)}>{filenameOf(run)}</strong>
        <button type="button" className="ghost" aria-label={t('common.close')} onClick={() => setPreviewOpen(false)}>×</button></div>
      {run.path && <div className="faint mono small single-modal-path" title={run.path}>{run.path}</div>}
      <div className="faint small">{SERVICE_NAMES[run.service] ?? run.service} · {localTime(run.created_at)} · {t(`single.state.${run.status}`)}</div>
      {error && <div className="single-review" role="alert">{error}</div>}
      {resultDetails}
    </GalleryDetailFrame>}
  </section>;
}
