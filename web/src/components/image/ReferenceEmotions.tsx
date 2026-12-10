import { useQuery } from '@tanstack/react-query';
import { useId, useState, type ReactNode } from 'react';
import { ApiError, get, post } from '../../api';
import type { MossTemplate, ReferenceEmotionComposition, ReferenceEmotionPreview, ReferenceEmotionSelection } from '../../imageTypes';
import { t, tm } from '../../i18n';
import { fits, type Fragment } from '../../lib/fragments';
import { sceneMatches, useSceneFolders, type SceneItem } from '../../lib/scenes';
import { SceneFolderSelect } from './SceneFolders';

const endpoint = '/api/image/reference/emotions';
type Preview = ReferenceEmotionPreview & { key: string };
type SceneFragment = Fragment & SceneItem;

export default function ReferenceEmotions({ family, shown, active, ready, busy, readiness, enqueue, openQueue }: {
  family: ReferenceEmotionSelection['family'];
  shown: boolean;
  active: boolean;
  ready: boolean;
  busy: boolean;
  readiness: ReactNode;
  enqueue: (selection: ReferenceEmotionSelection, revision: string, previewStale: (message: string) => void) => void;
  openQueue: () => void;
}) {
  const id = useId();
  const expressions = useQuery<Record<string, SceneFragment>>({
    queryKey: ['image-lib', 'expressions', undefined],
    queryFn: () => get('/api/image/library/expressions'),
    enabled: active && shown,
  });
  const folders = useSceneFolders(undefined, active && shown);
  const [chosen, setChosen] = useState<string[]>([]);
  const [sceneFolder, setSceneFolder] = useState('');
  const [sceneFilter, setSceneFilter] = useState('');
  const [mode, setMode] = useState<ReferenceEmotionComposition['mode']>('none');
  const [compositionId, setCompositionId] = useState('');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<{ key: string; text: string } | null>(null);
  const compositions = useQuery<Record<string, MossTemplate>>({
    queryKey: ['image-lib', 'compositions', undefined],
    queryFn: () => get('/api/image/library/compositions'),
    enabled: active && shown && (mode === 'library' || Boolean(sceneFilter.trim())),
  });
  const folderList = folders.data ?? [];
  const knownFolders = new Set(folderList.map((folder) => folder.id));
  const activeFolder = sceneFolder && (sceneFolder === 'unfiled' || knownFolders.has(sceneFolder)) ? sceneFolder : '';
  const folderOf = (item: SceneFragment) => (item.folder && knownFolders.has(item.folder) ? item.folder : '');
  const expressionChoices = Object.values(expressions.data ?? {}).filter(item => fits(item, family));
  const shownChoices = expressionChoices
    .filter(item => !activeFolder || (activeFolder === 'unfiled' ? !folderOf(item) : folderOf(item) === activeFolder))
    .filter(item => sceneMatches(item, sceneFilter, compositions.data));
  const shownIds = new Set(shownChoices.map(item => item.id));
  const compositionChoices = Object.values(compositions.data ?? {}).filter(item => !item.moss_layout && fits(item, family));
  const selectedComposition = compositionChoices.find(item => item.id === compositionId);
  const selection: ReferenceEmotionSelection = {
    family,
    expression_ids: expressionChoices.filter(item => chosen.includes(item.id)).map(item => item.id),
    composition: mode === 'library' ? { mode, id: selectedComposition?.id ?? '' } : { mode },
  };
  const hiddenSelected = selection.expression_ids.filter(exprId => !shownIds.has(exprId)).length;
  const key = JSON.stringify(selection);
  const currentPreview = preview?.key === key ? preview : null;
  const canPreview = !!selection.expression_ids.length && !expressions.isError
    && (mode !== 'library' || (!!selectedComposition && !compositions.isError));
  const canQueue = ready && !busy && canPreview && !!currentPreview?.rows.length && !pending;

  function clearPreview() {
    setPreview(null);
    setError(null);
  }

  function selectScenes(items: SceneFragment[], on: boolean) {
    const ids = new Set(items.map(item => item.id));
    setChosen(current => on ? [...new Set([...current, ...ids])] : current.filter(value => !ids.has(value)));
    clearPreview();
  }

  async function review() {
    if (!canPreview || pending) return;
    setPending(true);
    clearPreview();
    try {
      const result = await post<ReferenceEmotionPreview>(endpoint + '/preview', selection);
      setPreview({ ...result, key });
    } catch (err) {
      setError({ key, text: err instanceof ApiError ? tm(err.msg) : String(err) });
    } finally {
      setPending(false);
    }
  }

  function queuePreview() {
    if (!canQueue || !currentPreview) return;
    enqueue(selection, currentPreview.revision, message => {
      setPreview(current => current === currentPreview ? null : current);
      setError({ key, text: message });
    });
  }

  return <form className="single-form reference-emotions" hidden={!shown} onSubmit={event => event.preventDefault()}>
    <fieldset>
      <legend>{t('reference.emotions_expressions')}</legend>
      {expressions.isPending ? <p className="faint small" role="status">{t('reference.emotions_loading')}</p>
        : expressions.error ? <p role="alert" className="warn-text">{expressions.error instanceof ApiError ? tm(expressions.error.msg) : String(expressions.error)}</p>
          : !expressionChoices.length ? <p className="faint small">{t('reference.emotions_none_available')}</p>
            : <div className="col reference-emotion-picker">
              {folderList.length > 0 && <SceneFolderSelect folders={folderList} items={expressionChoices} value={activeFolder} onChange={setSceneFolder} />}
              <div className="row reference-emotion-toolbar">
                <input className="grow" type="search" aria-label={t('scene.search')} placeholder={t('scene.search')} value={sceneFilter} onChange={event => setSceneFilter(event.target.value)} />
                <label className="row">
                  <input type="checkbox" disabled={!shownChoices.length}
                    checked={shownChoices.length > 0 && shownChoices.every(item => chosen.includes(item.id))}
                    onChange={event => selectScenes(shownChoices, event.target.checked)} />
                  {activeFolder && !sceneFilter.trim() ? t('scene.select_folder') : t('scene.select_shown')}
                </label>
              </div>
              {hiddenSelected > 0 && <p className="warn-text small" role="status">{t('scene.selected_hidden', { n: hiddenSelected })}</p>}
              <div className="reference-emotion-options">
                {shownChoices.length > 0 ? <div className="reference-emotion-choices">
                  {shownChoices.map(item => <label key={item.id}>
                    <input type="checkbox" checked={chosen.includes(item.id)} onChange={event => {
                      const checked = event.target.checked;
                      setChosen(current => checked ? [...current, item.id] : current.filter(value => value !== item.id));
                      clearPreview();
                    }} />{item.name.trim() || t('scene.unnamed')}
                  </label>)}
                </div> : <p className="faint small">{t('lib.empty')}</p>}
              </div>
            </div>}
    </fieldset>
    <fieldset>
      <legend>{t('reference.emotions_composition')}</legend>
      <div className="reference-emotion-choices">
        {(['none', 'linked', 'library'] as const).map(value => <label key={value}>
          <input type="radio" name={id + '-composition'} value={value} checked={mode === value} onChange={() => {
            setMode(value);
            clearPreview();
          }} />{t('reference.emotions_' + value)}
        </label>)}
      </div>
      {mode === 'library' && <label className="single-field reference-emotion-composition">
        <span>{t('reference.emotions_choose_composition')}</span>
        <select value={selectedComposition?.id ?? ''} disabled={!compositionChoices.length || compositions.isError} onChange={event => {
          setCompositionId(event.target.value);
          clearPreview();
        }}>
          <option value="">{t(compositions.isPending ? 'reference.emotions_compositions_loading'
            : compositionChoices.length || compositions.isError ? 'materials.choose' : 'reference.emotions_compositions_unavailable')}</option>
          {compositionChoices.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
      </label>}
      {mode === 'library' && compositions.error && <p className="warn-text" role="alert">
        {compositions.error instanceof ApiError ? tm(compositions.error.msg) : String(compositions.error)}
      </p>}
    </fieldset>
    <section className="reference-emotion-review" aria-label={t('reference.emotions_preview')}>
      <button type="button" disabled={!canPreview || pending || busy} onClick={() => void review()}>{t('reference.emotions_preview_action')}</button>
      {pending && <p role="status" className="faint small">{t('reference.emotions_preview_pending')}</p>}
      {error?.key === key && <p role="alert" className="warn-text">{error.text}</p>}
      {!!currentPreview?.rows.length && <div className="reference-emotion-preview-list">
        {currentPreview.rows.map(row => <details key={row.expression_id}>
          <summary><strong>{row.expression_name}</strong>
            {row.composition_name && <span className="faint">{row.composition_name}</span>}
            {row.composition_omitted && <span className="faint">{t('reference.emotions_composition_omitted')}</span>}
          </summary>
          <dl>
            <div><dt>{t('single.positive')}</dt><dd>{row.positive}</dd></div>
            <div><dt>{t('single.negative')}</dt><dd>{row.negative || '—'}</dd></div>
          </dl>
        </details>)}
      </div>}
      <p role="status" className="muted">{t('reference.emotions_total', { count: currentPreview?.rows.length ?? selection.expression_ids.length })}</p>
    </section>
    {readiness}
    <div className="row reference-actions">
      <button type="button" className="primary" disabled={!canQueue} onClick={queuePreview}>
        {t('reference.emotions_queue')}
      </button>
      <button type="button" className="ghost" onClick={openQueue}>{t('image_menu.queue')}</button>
    </div>
  </form>;
}
