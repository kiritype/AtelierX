import PresetModelsButton from './PresetModels';
import { reconnectSettings } from '../../lib/reconnectSettings';
import { useQuery } from '@tanstack/react-query';
import { type ComponentType, useEffect, useId, useMemo, useRef, useState } from 'react';
import { ApiError, get, post } from '../../api';
import { t, tm, type ServerMsg } from '../../i18n';
import { byGroup, fits, visibleFor, type Fragment } from '../../lib/fragments';
import type { ImageServices } from '../ImageServiceSettings';
import NovelAISettings from './NovelAISettings';
import PixAISettings from './PixAISettings';
import { SERVICE_NAMES, lastService, lastServiceSettings, rememberService, rememberServiceSettings, type ServicePanelProps } from './serviceSettings';

// Each internet service's settings panel (#42 NovelAI, #43 PixAI).
const SERVICE_PANELS: Record<string, ComponentType<ServicePanelProps>> = { novelai: NovelAISettings, pixai: PixAISettings };
import MossLayoutEditor, { MossMode } from './MossLayoutEditor';
import { freshMoss, mossErrors } from '../../lib/mossLayout';
import type { MossDocument } from '../../imageTypes';
import { useUnsaved } from '../Unsaved';
import { useToast } from '../Toasts';
import RunLlmSelector, { type LlmOverride } from '../RunLlmSelector';
import GenSettings, { FAMILY_DEFAULTS, type GenerationSettings } from './GenSettings';
import { PRESET_HANDOFF } from '../../lib/presetHandoff';
import { settingsFromPreset } from '../../lib/presetSettings';
import CharacterOutfitTable from './CharacterOutfitTable';
import GenerationResolution, { ShotResolution } from './GenerationResolution';
import { SceneFolderSelect } from './SceneFolders';
import { createSceneFolderResolver, sceneMatches, useSceneFolders, type SceneItem } from '../../lib/scenes';
import ShotPicker, { ShotDetails } from './ShotPicker';
import { AUTO_SHOT, shotChoiceRequest, shotLabel, shotSlotLabels, useShotLibrary, type Shot, type ShotChoice } from '../../lib/shots';

type Design = { id: string; name: string; path: string; has_design: boolean; trigger?: string; default_outfit?: string; outfits: { id: string; name: string }[] };
type LibItem = SceneItem & { id: string; rating?: string; target?: string; default?: boolean; group?: string; targets?: string[] };
// A style preset (#169): settings and artist tags for one service (and, on ComfyUI, one model family).
export type Artist = { positive: string; negative: string };
type Preset = { id: string; name: string; service: string; family: string; tags: string[]; settings: GenerationSettings & Record<string, unknown>; common: string[]; artist: Artist };
type Composed = {
  moss_layout?: MossDocument;
  character_id: string;
  outfit_name: string;
  expression_name: string;
  composition_name?: string | null;
  composition_negative: string;
  shot?: Shot;
  outfit_slots: string[];
  outfit_hidden?: boolean;
  parts: Record<string, string>;
  positive: string;
  negative: string;
  warnings: ServerMsg[];
};
const PARTS = ['common', 'artist', 'composition', 'trigger', 'appearance', 'expression', 'outfit', 'negative'];

// Image menu → Generate: characters × outfits × expressions with the library, a preset and generation settings.
export type Target = { character_id: string; outfit_id: string; expression_id: string };
const HANDOFF_KEY = 'atelierx-generate-targets';

// The completeness board (#45) hands over exact combinations; an open generate tab takes them from the event, one opened
// later reads them from session storage.
export function sendToGenerate(targets: Target[]) {
  try {
    sessionStorage.setItem(HANDOFF_KEY, JSON.stringify(targets));
  } catch {
    // Storage may be unavailable; the event still reaches an open tab.
  }
  window.dispatchEvent(new CustomEvent(HANDOFF_KEY, { detail: targets }));
}

function takeHanded(): Target[] | null {
  try {
    const raw = sessionStorage.getItem(HANDOFF_KEY);
    sessionStorage.removeItem(HANDOFF_KEY);
    const list = raw ? JSON.parse(raw) : null;
    return Array.isArray(list) && list.length ? list : null;
  } catch {
    return null;
  }
}

// A board selection can be sparse. Count an outfit once per character across all of its scenes.
function boardSummary(targets: Target[]) {
  const outfits = new Map<string, Set<string>>();
  const scenes = new Set<string>();
  for (const { character_id, outfit_id, expression_id } of targets) {
    const selected = outfits.get(character_id) ?? new Set<string>();
    selected.add(outfit_id);
    outfits.set(character_id, selected);
    scenes.add(expression_id);
  }
  return {
    chars: outfits.size,
    outfits: [...outfits.values()].reduce((sum, selected) => sum + selected.size, 0),
    exprs: scenes.size,
  };
}

// Above this many images the generate screen asks before queueing (#209).
const LARGE_REQUEST = 500;

export default function ImageGenerate({ workId, openQueue, openItem, openSettings, characterId, outfitId }: { workId: string; openQueue: () => void; openItem: (path: string) => void; openSettings?: () => void; characterId?: string; outfitId?: string }) {
  const toast = useToast();
  const designs = useQuery<Design[]>({ queryKey: ['image-designs', workId], queryFn: () => get(`/api/works/${workId}/image/designs`) });
  const lib = (kind: string) => ({ queryKey: ['image-lib', kind, workId], queryFn: () => get<Record<string, LibItem>>(`/api/image/library/${kind}?work=${workId}`) });
  const expressions = useQuery(lib('expressions'));
  const folders = useSceneFolders(workId);
  const [sceneFolder, setSceneFolder] = useState('');
  const [sceneFilter, setSceneFilter] = useState('');
  const { compositions, rules } = useShotLibrary(workId);
  const commons = useQuery(lib('common'));
  const presets = useQuery<Preset[]>({ queryKey: ['image-presets'], queryFn: () => get('/api/image/presets') });
  const reviewSettings = useQuery<{ enabled: boolean }>({ queryKey: ['review-settings'], queryFn: () => get('/api/image/review/settings') });

  const draftKey = 'atelierx-moss-batch-v1-' + workId;
  const [mossDraft, setMossDraft] = useState<MossDocument>(() => {
    try { const saved = JSON.parse(localStorage.getItem(draftKey) || 'null'); return saved?.schema_version === 1 ? saved : freshMoss(); } catch { return freshMoss(); }
  });
  const [mossStored, setMossStored] = useState('');
  const [mossInvalid, setMossInvalid] = useState(false);
  const [previewIndex, setPreviewIndex] = useState(0);
  const serializedMoss = JSON.stringify(mossDraft);
  const saveMossDraft = async () => {
    try { localStorage.setItem(draftKey, serializedMoss); setMossStored(serializedMoss); return true; } catch { return false; }
  };
  useEffect(() => { void saveMossDraft(); }, [serializedMoss, draftKey]);
  useUnsaved('moss-batch-' + workId, serializedMoss !== mossStored, saveMossDraft);
  const [chars, setChars] = useState<Record<string, string[]>>({});
  const [exprs, setExprs] = useState<string[]>([]);
  const [shotChoice, setShotChoice] = useState<ShotChoice>(AUTO_SHOT);
  const [artist, setArtist] = useState<Artist>({ positive: '', negative: '' });
  const [commonIds, setCommonIds] = useState<string[] | null>(null);
  const [presetId, setPresetId] = useState('');
  const [settings, setSettings] = useState<GenerationSettings>({ family: 'anima', ...FAMILY_DEFAULTS.anima, seed: -1 });
  // Where the images are made (#41): ComfyUI on this PC or an internet service. Each keeps its own last settings.
  const services = useQuery<ImageServices>({ queryKey: ['image-services'], queryFn: () => get('/api/image/services') });
  const [service, setServiceState] = useState(() => lastService(workId));
  const [serviceSettings, setServiceSettings] = useState(lastServiceSettings);
  const internet = service !== 'comfyui';
  const isMoss = !internet && settings.family === 'moss';
  const mossDoc = { ...mossDraft, width: settings.width ?? 1024, height: settings.height ?? 1024 };
  const mossActive = isMoss && mossDoc.mode === 'layout';
  const layoutInvalid = mossActive && (mossInvalid || mossErrors(mossDoc, true).length > 0);
  const serviceInfo = services.data?.services.find((s) => s.id === service);
  const chooseService = (id: string) => {
    setServiceState(id);
    rememberService(workId, id);
    // A style preset is made for one service.
    if (presets.data?.find((p) => p.id === presetId)?.service !== id) setPresetId('');
  };
  const changeServiceSettings = (value: Record<string, unknown>) => {
    const next = { ...serviceSettings, [service]: value };
    setServiceSettings(next);
    rememberServiceSettings(next);
  };
  const ServicePanel = SERVICE_PANELS[service];
  const [countInput, setCountInput] = useState('1');
  const countHint = useId();
  const count = Number(countInput);
  const countValid = Number.isInteger(count) && count >= 1 && count <= 50;
  const activeSettings = internet ? (serviceSettings[service] ?? {}) : settings;
  const seed = activeSettings.seed;
  const repeatedSeed = countValid && count > 1 && typeof seed === 'number' && Number.isInteger(seed) && seed >= 0;
  const [reviewLlm, setReviewLlm] = useState<LlmOverride | undefined>();
  const [preview, setPreview] = useState<{ results: Composed[]; overrides: Record<string, string> } | null>(null);
  const previewRevision = useRef(0);
  const [overrides, setOverrides] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [showOthers, setShowOthers] = useState(false);
  const [scopeLoaded, setScopeLoaded] = useState(false);
  const [handed, setHanded] = useState<Target[] | null>(() => takeHanded());
  useEffect(() => {
    const take = (event: Event) => {
      takeHanded();
      setHanded((event as CustomEvent<Target[]>).detail);
    };
    window.addEventListener(HANDOFF_KEY, take);
    return () => window.removeEventListener(HANDOFF_KEY, take);
  }, []);
  useEffect(() => {
    if (!characterId || scopeLoaded || !designs.data) return;
    const design = designs.data.find((d) => d.id === characterId);
    if (design?.has_design) setChars({ [characterId]: [outfitId ?? design.default_outfit ?? design.outfits[0]?.id].filter(Boolean) });
    setScopeLoaded(true);
  }, [characterId, outfitId, designs.data, scopeLoaded]);

  const target = internet ? service : settings.family;
  const availableExpressions = useMemo(() => Object.values(expressions.data ?? {}).filter((e) => fits(e, target)), [expressions.data, target]);
  const availableExpressionIds = useMemo(() => new Set(availableExpressions.map((e) => e.id)), [availableExpressions]);
  // Keep each service's selections, but only count and submit expressions supported by the current target.
  const chosenExpressions = useMemo(() => exprs.filter((id) => availableExpressionIds.has(id)), [exprs, availableExpressionIds]);
  // Common prompts on by default, of those written for this target (#80): switching service changes the defaults.
  const commonDefault = useMemo(() => Object.values(commons.data ?? {}).filter((c) => c.default !== false && fits(c, target)).map((c) => c.id), [commons.data, target]);
  const chosenCommons = commonIds ?? commonDefault;
  const targets = useMemo(
    () =>
      handed?.filter((item) => availableExpressionIds.has(item.expression_id)) ??
      Object.entries(chars).flatMap(([character_id, outfits]) =>
        outfits.flatMap((outfit_id) => chosenExpressions.map((expression_id) => ({ character_id, outfit_id, expression_id }))),
      ),
    [chars, chosenExpressions, handed, availableExpressionIds],
  );
  const summary = useMemo(() => handed ? boardSummary(targets) : {
    chars: Object.keys(chars).length,
    outfits: Object.values(chars).reduce((sum, selected) => sum + selected.length, 0),
    exprs: chosenExpressions.length,
  }, [handed, targets, chars, chosenExpressions]);
  const single = targets.length === 1;
  const options = () => ({
    targets,
    service,
    artist,
    common_ids: chosenCommons,
    ...shotChoiceRequest(shotChoice),
    preset_id: presetId || undefined,
    settings: activeSettings,
    overrides: single && !mossActive ? overrides : {},
    ...(isMoss ? { moss_layout: mossDoc } : {}),
  });

  useEffect(() => {
    previewRevision.current += 1;
    setPreview(null);
  }, [targets, shotChoice, artist, chosenCommons, settings, presetId, service, serviceSettings, mossDraft]);
  const previewCurrent = !single || overrides === preview?.overrides;

  function applyPreset(id: string) {
    setPresetId(id);
    const preset = presets.data?.find((p) => p.id === id);
    if (!preset) return;
    // A preset sent from the style preset screen may be for another service: switch to it.
    if (preset.service !== service) {
      setServiceState(preset.service);
      rememberService(workId, preset.service);
    }
    if (preset.service === 'comfyui') setSettings((current) => settingsFromPreset(current, preset.settings, preset.family as 'anima' | 'sdxl' | 'moss', FAMILY_DEFAULTS));
    else {
      const next = { ...serviceSettings, [preset.service]: { ...(serviceSettings[preset.service] ?? {}), ...preset.settings } };
      setServiceSettings(next);
      rememberServiceSettings(next);
    }
    setCommonIds(preset.common.length ? preset.common : null);
    setArtist(preset.artist);
  }
  const servicePresets = (presets.data ?? []).filter((p) => p.service === service);
  // A preset sent from the style preset screen: read on opening, or announced when this screen is already open.
  const applyLatest = useRef(applyPreset);
  applyLatest.current = applyPreset;
  useEffect(() => {
    const handed = sessionStorage.getItem(PRESET_HANDOFF);
    if (!handed || !presets.data) return;
    sessionStorage.removeItem(PRESET_HANDOFF);
    applyLatest.current(handed);
  }, [presets.data]);
  useEffect(() => {
    const take = (event: Event) => {
      sessionStorage.removeItem(PRESET_HANDOFF);
      applyLatest.current((event as CustomEvent<string>).detail);
    };
    window.addEventListener(PRESET_HANDOFF, take);
    return () => window.removeEventListener(PRESET_HANDOFF, take);
  }, []);

  const fail = (err: unknown) => toast({ text: err instanceof ApiError ? tm(err.msg) : String(err), tone: 'error' });
  const toggle = (list: string[], id: string, on: boolean) => (on ? [...new Set([...list, id])] : list.filter((x) => x !== id));
  const notApplied = (item: Fragment) => (fits(item, target) ? null : <span className="warn-text small"> ({t('gen.not_applied')})</span>);
  const commonView = visibleFor(Object.values(commons.data ?? {}), target, chosenCommons, showOthers);
  const hiddenCount = commonView.hidden;
  const scenes = availableExpressions;
  const folderOf = createSceneFolderResolver(folders.data ?? []);
  const folderScenes = scenes.filter((item) => !sceneFolder || folderOf(item) === sceneFolder);
  const shownScenes = folderScenes.filter((item) => sceneMatches(item, sceneFilter, compositions.data));
  const shownSceneIds = new Set(shownScenes.map((scene) => scene.id));
  const hiddenSceneCount = chosenExpressions.filter((id) => !shownSceneIds.has(id)).length;
  const selectScenes = (items: LibItem[], on: boolean) => {
    const ids = new Set(items.map((item) => item.id));
    setExprs((current) => on ? [...new Set([...current, ...ids])] : current.filter((id) => !ids.has(id)));
  };

  return (
    <div className={isMoss ? "generation-page moss-batch-mode" : "generation-page"}>
      <div className="generation-content">
      <div className="image-gen-top pad col">
      {handed && (
        <div className="col handed-targets">
          <div className="section-title">{t('gen.handed', { n: targets.length })}</div>
          <div className="mono small faint" style={{ maxHeight: 160, overflow: 'auto', whiteSpace: 'pre-line' }}>
            {targets.map((x) => `${x.character_id} · ${x.outfit_id} · ${expressions.data?.[x.expression_id]?.name || t('scene.unnamed')}`).join('\n')}
          </div>
          {expressions.data && handed.length > targets.length && <div className="faint small">{t('gen.handed_expressions_excluded', { n: handed.length - targets.length })}</div>}
          <button onClick={() => setHanded(null)}>{t('gen.handed_clear')}</button>
        </div>
      )}
        {!handed && <CharacterOutfitTable characters={designs.data ?? []} value={chars} onChange={setChars} openItem={openItem} />}
      </div>
      <div className="generation-service-bar">
        <div className="generation-service-tabs" role="radiogroup" aria-label={t('gen.service')}>
          <button role="radio" aria-checked={!internet} className={internet ? '' : 'on'} onClick={() => chooseService('comfyui')}>
            {SERVICE_NAMES.comfyui}
          </button>
          {(services.data?.services ?? []).map((s) => (
            <button
              key={s.id}
              role="radio"
              aria-checked={service === s.id}
              className={service === s.id ? 'on' : ''}
              disabled={!s.supported}
              title={!s.supported ? t('image_services.not_supported') : s.connected ? undefined : t('gen.service_needs_key')}
              onClick={() => chooseService(s.id)}
            >
              {s.name}
            </button>
          ))}
        </div>
        {internet && serviceInfo && !serviceInfo.connected && (
          <div className="warn-text row">
            {t('gen.service_needs_key')}
            {openSettings && <button className="ghost small" onClick={openSettings}>{t('gen.open_settings')}</button>}
          </div>
        )}
      </div>
    <div className="image-gen">
      <div className="image-gen-run pad col">
        <div className="section-title">{t('single.settings')}</div>
        <div className="row">
          <label className="col" style={{ gap: 2 }}>
            <span className="muted">{t('gen.preset')}</span>
            <select value={presetId} onChange={(e) => applyPreset(e.target.value)}>
              <option value="">{t('gen.no_preset')}</option>
              {servicePresets.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                  {p.service === 'comfyui' ? ` · ${p.family === 'moss' ? 'MOSS Beta' : p.family === 'sdxl' ? 'SDXL·IL' : 'Anima'}` : ''}
                  {p.tags.length ? ` · ${p.tags.join(', ')}` : ''}
                </option>
              ))}
            </select>
          </label>
        </div>
        {!internet && presetId && <PresetModelsButton ids={[presetId]} onResolved={(before, after) => setSettings(current => reconnectSettings(current, before.find(p => p.id === presetId), after.find(p => p.id === presetId)))} />}
        {!internet && <GenSettings compact value={settings} onChange={setSettings} />}
        {internet && (ServicePanel ? <ServicePanel compact value={serviceSettings[service] ?? {}} onChange={changeServiceSettings} /> : <p className="faint">{t('gen.service_no_settings')}</p>)}
        {internet && <p className="faint small">{t('gen.service_no_lora')}</p>}
        {reviewSettings.data?.enabled && <RunLlmSelector task="image_review" value={reviewLlm} onChange={setReviewLlm} />}
      </div>
      <div className="image-gen-pick pad col">
        {!handed && <div className="col">
        <div className="section-title">{t('gen.expressions')}</div>
        <p className="faint small">{t('gen.expressions_target_hint')}</p>
        <SceneFolderSelect folders={folders.data ?? []} items={scenes} value={sceneFolder} onChange={setSceneFolder} />
        <div className="row">
          <input className="grow" type="search" aria-label={t('scene.search')} placeholder={t('scene.search')} value={sceneFilter} onChange={(event) => setSceneFilter(event.target.value)} />
          <label className="row">
            <input type="checkbox" disabled={!shownScenes.length}
              checked={shownScenes.length > 0 && shownScenes.every((item) => exprs.includes(item.id))}
              onChange={(event) => selectScenes(shownScenes, event.target.checked)} />
            {sceneFolder && !sceneFilter.trim() ? t('scene.select_folder') : t('scene.select_shown')}
          </label>
        </div>
        {!handed && hiddenSceneCount > 0 && <p role="status" className="warn-text small">
          {t('gen.hidden_scenes', { n: hiddenSceneCount })}
        </p>}
        <div className="row" style={{ flexWrap: 'wrap' }}>
          {shownScenes.map((e) => (
            <label key={e.id} className="row" style={{ gap: 4 }}>
              <input type="checkbox" checked={exprs.includes(e.id)} onChange={(ev) => setExprs(toggle(exprs, e.id, ev.target.checked))} />
              {e.name.trim() || t('scene.unnamed')}
            </label>
          ))}
        </div>
        </div>}
        {!mossActive && <><div className="section-title">{t('gen.extras')}</div>
        <ShotResolution service={service} value={activeSettings}>
          {size => <ShotPicker batch value={shotChoice} rules={rules.data} compositions={compositions.data} target={target} {...size} onChange={value => {
            setShotChoice(value);
            setOverrides(({ composition: _composition, ...rest }) => rest);
          }} />}
        </ShotResolution>
        <label className="col" style={{ gap: 2 }}>
          <span className="muted">{t('gen.artist')}</span>
          <textarea rows={2} value={artist.positive} placeholder={t('gen.artist_hint')} onChange={(e) => setArtist({ ...artist, positive: e.target.value })} />
        </label>
        <label className="col" style={{ gap: 2 }}>
          <span className="muted">{t('gen.artist_negative')}</span>
          <textarea rows={1} value={artist.negative} onChange={(e) => setArtist({ ...artist, negative: e.target.value })} />
        </label>
        <div className="col" style={{ gap: 2 }}>
          <span className="muted">{t('lib.kind.common')}</span>
          {byGroup(commonView.shown).map(({ group, items }) => (
            <div key={group || '-'} className="row" style={{ flexWrap: 'wrap' }}>
              {group && <span className="faint small lib-group-inline">{group}</span>}
              {items.map((c) => (
                <label key={c.id} className="row" style={{ gap: 4 }}>
                  <input type="checkbox" checked={chosenCommons.includes(c.id)} onChange={(e) => setCommonIds(toggle(chosenCommons, c.id, e.target.checked))} />
                  {c.name}
                  {c.target === 'negative' && <span className="faint">(−)</span>}
                  {notApplied(c)}
                </label>
              ))}
            </div>
          ))}
        </div>
        {(hiddenCount > 0 || showOthers) && (
          <button className="ghost small" style={{ alignSelf: 'flex-start' }} onClick={() => setShowOthers(!showOthers)}>
            {showOthers ? t('gen.hide_other_targets') : t('gen.other_targets', { n: hiddenCount })}
          </button>
        )}
        </>}
      </div>
    </div>
      <div className="image-gen-preview pad">
        {preview && !mossActive && (
          <div className="col">
            {preview.results.map((p, n) => (
              <div key={n} className="compose-card">
                <div className="row">
                  <strong>
                    {p.character_id} · {p.outfit_name} · {p.expression_name}
                  </strong>
                  {p.outfit_hidden && <span className="chip small">{t('gen.outfit_hidden', { name: p.composition_name ?? p.expression_name })}</span>}
                </div>
                {(p.shot || p.composition_name) && <div className="small">{t('shot.summary', { name: p.shot ? shotLabel(p.shot) : p.composition_name })}</div>}
                {previewCurrent && <ShotDetails positive={p.parts.composition}
                  negative={p.composition_negative} slots={shotSlotLabels(p.outfit_slots, rules.data) || t('shot.slots_none')} />}
                {p.warnings.map((w, i) => (
                  <div key={i} className="warn-text">
                    {tm(w)}
                  </div>
                ))}
                {single ? (
                  PARTS.filter((part) => part !== 'composition' || p.shot || p.composition_name || p.parts.composition).map((part) => (
                    <label key={part} className="row compose-part">
                      <span className="faint">{t(`gen.part.${part}`)}</span>
                      <textarea
                        rows={part === 'negative' || part === 'appearance' ? 2 : 1}
                        value={overrides[part] ?? p.parts[part] ?? ''}
                        onChange={(e) => setOverrides({ ...overrides, [part]: e.target.value })}
                      />
                    </label>
                  ))
                ) : null}
                {previewCurrent ? <details className="single-details" open={!single}>
                  <summary>{t('single.final_prompt')}</summary>
                  <p className="mono small">{p.positive || '—'}</p>
                  <p className="mono small faint">− {p.negative || '—'}</p>
                </details> : <p className="small faint">{t('shot.refresh_preview')}</p>}
              </div>
            ))}
            {targets.length > preview.results.length && <div className="faint">{t('gen.more', { n: targets.length - preview.results.length })}</div>}
          </div>
        )}
      </div>
        {isMoss && <div className="moss-batch-editor">
          <MossMode mode={mossDoc.mode} onChange={mode => setMossDraft({ ...mossDoc, mode })} />
          {mossActive ? <><MossLayoutEditor batch workId={workId} value={mossDoc} onChange={setMossDraft} onInvalid={setMossInvalid} />
            <label className="col">{t('single.negative')}<textarea rows={2} value={artist.negative} onChange={e => setArtist({ ...artist, negative: e.target.value })} /></label>
          </> : <button type="button" onClick={() => setMossDraft({ ...mossDoc, scene: artist.positive })}>{t('moss.import_general')}</button>}
          {serializedMoss !== mossStored && <p className="warn-text">{t('single.storage_failed')} <button type="button" onClick={saveMossDraft}>{t('common.save')}</button></p>}
        </div>}
        {mossActive && preview && <section className="moss-combo-preview" aria-label={t('moss.combinations')}>
          <div className="moss-combo-list">{preview.results.map((p, n) => <button type="button" key={n} aria-pressed={n === Math.min(previewIndex, preview.results.length - 1)} onClick={() => setPreviewIndex(n)}>{p.character_id} · {p.outfit_name} · {p.expression_name}</button>)}</div>
          {(() => { const selected = preview.results[Math.min(previewIndex, preview.results.length - 1)]; return selected ? <div>
            <h4>{t('moss.resolved')}</h4>{selected.moss_layout?.items.filter(i => i.binding === 'target').map(i => <pre key={i.id}>{i.resolved?.caption}</pre>)}
            <details><summary>{t('single.final_prompt')}</summary><pre>{selected.positive}</pre><pre>− {selected.negative}</pre></details>
          </div> : null; })()}
          {targets.length > preview.results.length && <p>{t('gen.more', { n: targets.length - preview.results.length })}</p>}
        </section>}
      </div>
      <footer className="image-gen-bar row" aria-label={t('gen.execution')}>
        <label className="col" style={{ gap: 2 }}>
          <span className="muted">{t('gen.count')}</span>
          <input type="number" min={1} max={50} step={1} style={{ width: 72 }} value={countInput}
            aria-invalid={!countValid} aria-describedby={!countValid || repeatedSeed ? countHint : undefined}
            onChange={(e) => setCountInput(e.target.value)} />
        </label>
        <div className="generation-summary grow">
          <span>
            {t('gen.bar_summary', summary)}{' '}
            {countValid
              ? <strong>{t('gen.bar_total', { targets: targets.length.toLocaleString(), count, n: (targets.length * count).toLocaleString() })}</strong>
              : <span id={countHint} role="alert" className="warn-text small">{t('gen.count_range')}</span>}
            {internet && services.data && (services.data.max_images_per_run ? ` · ${t('gen.limit', { limit: services.data.max_images_per_run })}` : ` · ${t('gen.no_limit')}`)}
          </span>
          {isMoss && <span>{t("moss.active_input", { mode: t("moss.mode." + mossDoc.mode) })}</span>}
          <GenerationResolution service={service} value={activeSettings} />
          {repeatedSeed && <span id={countHint} role="status" className="warn-text small">{t('gen.fixed_seed_warning')}</span>}
        </div>
        <button
          disabled={!targets.length || busy || layoutInvalid}
          onClick={async () => {
            const revision = ++previewRevision.current;
            const request = options();
            try {
              const results = await post<Composed[]>(`/api/works/${workId}/image/compose`, request);
              if (revision === previewRevision.current) setPreview({ results, overrides: request.overrides });
            } catch (err) {
              if (revision === previewRevision.current) fail(err);
            }
          }}
        >
          {t('gen.preview')}
        </button>
        <button
          className="primary"
          disabled={!countValid || !targets.length || busy || layoutInvalid || (internet && !serviceInfo?.connected)}
          onClick={async () => {
            if (!countValid) return;
            if (internet && !confirm(t('gen.confirm_internet', { n: targets.length * count, service: serviceInfo?.name ?? service }))) return;
            // No cap per request (#209): a large one is confirmed instead.
            if (!internet && targets.length * count > LARGE_REQUEST && !confirm(t('gen.confirm_large', { targets: targets.length.toLocaleString(), count, n: (targets.length * count).toLocaleString() }))) return;
            setBusy(true);
            try {
              const request = {
                ...options(),
                count,
                ...(reviewSettings.data?.enabled ? { llm: reviewLlm } : {}),
              };
              let result;
              try {
                result = await post(`/api/works/${workId}/image/jobs`, request);
              } catch (err) {
                // The same request went to a paid service a moment ago (#42): ask before sending it again.
                if (!(err instanceof ApiError && err.msg.key === 'server.image.services.repeat') || !confirm(tm(err.msg))) throw err;
                result = await post(`/api/works/${workId}/image/jobs`, { ...request, repeat_ok: true });
              }
              toast({ text: t('gen.queued', { n: result.count }), action: { label: t('image_menu.queue'), run: openQueue } });
              setHanded(null); // the board's combinations are queued now; queuing them again would double them
            } catch (err) {
              fail(err);
            } finally {
              setBusy(false);
            }
          }}
        >
          {t('gen.enqueue')}
        </button>
      </footer>
    </div>
  );
}
