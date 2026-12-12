import type { DeployCodeTarget } from '../../imageTypes';
import { submitToolBatch } from '../../lib/toolBatches';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ApiError, get, post, put, q } from '../../api';
import { presetFromRecord } from '../../lib/presetFromRecord';
import { loraLabel } from '../../lib/loraLabel';
import { t, tm, msgText } from '../../i18n';
import { SERVICE_NAMES } from './serviceSettings';
import { useToast } from '../Toasts';
import { useUnsaved } from '../Unsaved';
import { sendToLab } from './ImageLab';
import { DeploymentExport } from './DeploymentExport';
import { DeployUpload } from './DeployUpload';
import GalleryToolSend from './GalleryToolSend';
import GalleryDetailFrame from './GalleryDetailFrame';
import GalleryRecord from './GalleryRecord';
import type { GenerationRecord, GenerationSettings, ReviewHistoryEntry } from '../../imageTypes';
import { useSceneFolders } from '../../lib/scenes';
import { useReferenceNames } from './useReferenceNames';

export type GalleryItem = {
  path: string;
  filename: string;
  folder: string;
  kind: 'image' | 'lab' | 'tool' | 'other';
  image_url: string;
  thumbnail_url: string;
  has_record: boolean;
  work_id: string;
  character_id: string;
  outfit_id: string;
  expression_id: string;
  outfit_name: string;
  expression_name: string;
  rating: string;
  model_family: string;
  service?: string;
  seed?: number;
  postprocessed: boolean;
  created_at: string;
  sha256: string;
  human_status: 'pass' | 'fail' | 'unreviewed';
  note: string;
  auto_status: 'pending' | 'pass' | 'fail' | 'uncertain' | 'error';
  auto_reason: string;
  adopted: boolean;
};
type GalleryDetail = GalleryItem & { record: GenerationRecord | null; history: ReviewHistoryEntry[]; adopted_path: string | null };

type Page = {
  results: GalleryItem[];
  total: number;
  page: number;
  page_size?: number;
  pages: number;
  snapshot: string;
  newer: number;
  anchor_index?: number;
  anchor_in_results?: boolean;
  target_index?: number | null;
};
type ActiveImage = { item: GalleryItem; anchorIndex: number; included: boolean; total: number; snapshot: string };
type Tree = {
  works: {
    id: string;
    name?: string;
    count: number;
    characters: {
      id: string;
      name?: string;
      count: number;
      outfits: { id: string; name: string; count: number }[];
    }[];
  }[];
  expressions: { id: string; name: string; rating: string; count: number }[];
  folders: { path: string; count: number }[];
  revision: number;
};
type Round = {
  id: string;
  status: string;
  combo: string[];
  expression_name?: string;
  outfit_name?: string;
  regenerations: number;
  max_auto_regenerations: number;
  attempts: { verdict: string; evidence: any; path: string }[];
  error?: any;
};
type Scope = {
  work?: string;
  character?: string;
  outfit?: string;
  folder?: string;
};

const REGENERATE_LIMIT = 200;
const HUMAN_MARK: Record<string, string> = {
  pass: '✓',
  fail: '✗',
  unreviewed: '',
};
const OPEN_ROUNDS = ['waiting_generation', 'pending_review', 'reviewing'];
const REASONS = ['hands', 'face', 'outfit', 'composition', 'other'];

// Image menu → Gallery: browse by work / character / outfit, review (pass adopts), regenerate, export adopted images.
type GalleryProps = { workId: string; editDeployCode?: (workId: string, target: DeployCodeTarget) => void; openLab: () => void; openTools: () => void; openReference?: (path: string) => void; characterId?: string; outfitId?: string };

export default function ImageGallery(props: GalleryProps) {
  return <GalleryContents key={props.workId} {...props} />;
}

function GalleryContents({ workId, editDeployCode, openLab, openTools, openReference, characterId, outfitId }: GalleryProps) {
  const qc = useQueryClient();
  const toast = useToast();
  const [fullLibrary, setFullLibrary] = useState(false);
  const [scope, setScope] = useState<Scope>(characterId || outfitId ? { work: workId, character: characterId, outfit: outfitId } : {});
  const libraryWork = fullLibrary ? '' : workId;
  const [filters, setFilters] = useState({
    expression: '',
    scene_folder: '',
    rating: '',
    human_status: '',
    auto_status: '',
    adopted: false,
    latest: false,
    sort: 'newest',
  });
  const [page, setPage] = useState(1);
  const [snapshot, setSnapshot] = useState('');
  const [selected, setSelectedPaths] = useState<Set<string>>(new Set());
  const [selectingAll, setSelectingAll] = useState(false);
  const selectionEpoch = useRef(0);
  const cancelSelectAll = () => {
    selectionEpoch.current += 1;
    setSelectingAll(false);
  };
  const setSelected = (next: Set<string>) => {
    cancelSelectAll();
    setSelectedPaths(next);
  };
  useEffect(() => () => { selectionEpoch.current += 1; }, []);
  const [active, setActive] = useState<ActiveImage | null>(null);
  const { drafts, editorFor } = useNoteDrafts();
  const activeRef = useRef<ActiveImage | null>(null);
  const navigationEpoch = useRef(0);
  const navigationPending = useRef(false);
  const [navigating, setNavigating] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [trashOpen, setTrashOpen] = useState(false);
  const [showRounds, setShowRounds] = useState(false);
  const [treeCollapsed, setTreeCollapsed] = useState(false);
  const [collapsedWorks, setCollapsedWorks] = useState<Record<string, boolean>>({});
  const [collapsedCharacters, setCollapsedCharacters] = useState<Record<string, boolean>>({});
  const scrollRef = useRef<HTMLDivElement>(null);
  const selectPageButton = useRef<HTMLButtonElement>(null);
  const treeButton = useRef<HTMLButtonElement>(null);
  const limitId = useId();
  const scrollAnchor = useRef<{ path: string; offset: number } | null>(null);

  const params = useMemo(() => {
    const p = new URLSearchParams({
      page: String(page),
      page_size: '60',
      sort: filters.sort,
    });
    if (libraryWork) p.set('library_work', libraryWork);
    for (const [k, v] of Object.entries({
      ...scope,
      expression: filters.expression,
      scene_folder: filters.scene_folder,
      rating: filters.rating,
      human_status: filters.human_status,
      auto_status: filters.auto_status,
    }))
      if (v) p.set(k, v);
    if (filters.adopted) p.set('adopted', '1');
    if (filters.latest) p.set('latest', '1');
    if (snapshot) p.set('snapshot', snapshot);
    return p.toString();
  }, [scope, filters, page, snapshot, libraryWork]);

  const sceneFolders = useSceneFolders(scope.work || libraryWork || undefined);
  const tree = useQuery<Tree>({
    queryKey: ['gallery-tree', libraryWork || null],
    queryFn: () => get(`/api/image/gallery/tree${libraryWork ? `?library_work=${encodeURIComponent(libraryWork)}` : ''}`),
    refetchInterval: 5000,
  });
  const list = useQuery<Page>({
    queryKey: ['gallery', params],
    queryFn: () => get(`/api/image/gallery?${params}`),
    placeholderData: (previous, previousQuery) => {
      const before = new URLSearchParams(String(previousQuery?.queryKey[1] ?? ''));
      const after = new URLSearchParams(params);
      before.delete('snapshot');
      after.delete('snapshot');
      return before.toString() === after.toString() ? previous : undefined;
    },
    refetchInterval: 5000,
  });
  const rounds = useQuery<{ rounds: Round[]; enabled: boolean }>({
    queryKey: ['review-rounds'],
    queryFn: () => get('/api/image/review/rounds'),
    refetchInterval: 4000,
  });
  const designs = useQuery<{ id: string; name: string }[]>({
    queryKey: ['image-designs', workId],
    queryFn: () => get(`/api/works/${workId}/image/designs`),
  });
  const names = useMemo(() => Object.fromEntries((designs.data ?? []).map((d) => [d.id, d.name])), [designs.data]);
  const workName = (id: string) => tree.data?.works.find((work) => work.id === id)?.name?.trim() || id;
  const characterName = (workId: string, id: string) => {
    const branch = tree.data?.works.find((work) => work.id === workId);
    const name = branch?.characters.find((character) => character.id === id)?.name?.trim();
    return name ? `${name}${branch!.characters.filter((character) => character.name?.trim() === name).length > 1 ? ` (${id})` : ''}` : id;
  };
  const scopePath = useMemo(() => {
    if (scope.folder) return `${t('gallery.other_folders')} → ${scope.folder}`;
    if (!scope.work) return fullLibrary ? t('gallery.all_images') : t('gallery.this_work_images');
    const work = tree.data?.works.find((w) => w.id === scope.work);
    const character = work?.characters.find((c) => c.id === scope.character);
    const outfit = character?.outfits.find((o) => o.id === scope.outfit);
    return [workName(scope.work), scope.character && characterName(scope.work, scope.character),
      outfit?.name || scope.outfit].filter(Boolean).join(' → ');
  }, [scope, tree.data, fullLibrary]);

  const toggleTree = () => {
    const scroll = scrollRef.current;
    const top = scroll?.getBoundingClientRect().top ?? 0;
    const anchor = [...(scroll?.querySelectorAll<HTMLElement>('[data-gallery-path]') ?? [])]
      .find((cell) => cell.getBoundingClientRect().bottom > top);
    scrollAnchor.current = anchor ? { path: anchor.dataset.galleryPath!, offset: anchor.getBoundingClientRect().top - top } : null;
    setTreeCollapsed((value) => !value);
  };
  useLayoutEffect(() => {
    const anchor = scrollAnchor.current;
    const scroll = scrollRef.current;
    if (anchor && scroll) {
      const cell = [...scroll.querySelectorAll<HTMLElement>('[data-gallery-path]')]
        .find((item) => item.dataset.galleryPath === anchor.path);
      if (cell) scroll.scrollTop += cell.getBoundingClientRect().top - scroll.getBoundingClientRect().top - anchor.offset;
    }
    scrollAnchor.current = null;
  }, [treeCollapsed]);

  // The page keeps its snapshot so paging is stable; new images show as a refresh hint.
  useEffect(() => {
    // The query without a snapshot can still show cached results while fetching a fresh page.
    if (list.isSuccess && list.fetchStatus === 'idle' && !list.isPlaceholderData) {
      if (!snapshot) setSnapshot(list.data.snapshot);
      // A review or deletion can remove the page while leaving earlier matches intact.
      const lastPage = Math.max(1, list.data.pages);
      if (page > lastPage) setPage(lastPage);
    }
  }, [list.data, list.fetchStatus, list.isPlaceholderData, list.isSuccess, snapshot, page]);
  const newer = list.data?.newer ?? 0;
  const exportScope = libraryWork ? { ...scope, work: libraryWork } : scope;
  const selectActive = (next: ActiveImage | null) => { activeRef.current = next; setActive(next); };
  const closeDetail = () => {
    navigationEpoch.current += 1;
    navigationPending.current = false;
    setNavigating(false);
    selectActive(null);
  };
  const galleryParams = (current: ActiveImage) => {
    const query = new URLSearchParams(params);
    query.set('snapshot', current.snapshot);
    query.set('anchor', current.item.path);
    return query;
  };
  const moveDetail = async (step: number) => {
    const current = activeRef.current;
    if (!current || navigationPending.current) return;
    navigationPending.current = true;
    setNavigating(true);
    const epoch = navigationEpoch.current;
    const query = galleryParams(current);
    query.set('direction', step < 0 ? 'prev' : 'next');
    try {
      const target = await get<Page>(`/api/image/gallery?${query}`);
      if (navigationEpoch.current !== epoch || activeRef.current?.item.path !== current.item.path) return;
      const index = target.target_index;
      const item = index === null || index === undefined ? undefined : target.results[index % (target.page_size ?? 60)];
      if (index === null || index === undefined) {
        selectActive({ ...current, anchorIndex: target.anchor_index ?? current.anchorIndex,
          included: target.anchor_in_results ?? current.included, total: target.total });
        return;
      }
      if (!item) return;
      selectActive({ item, anchorIndex: index, included: true, total: target.total, snapshot: target.snapshot });
      setPage(target.page);
    } catch (error) {
      if (navigationEpoch.current === epoch) fail(error);
    } finally {
      if (navigationEpoch.current === epoch) {
        navigationPending.current = false;
        setNavigating(false);
      }
    }
  };
  const reviewDetail = async (paths: string[], verdict: string, note?: string) => {
    const result = await review(paths, verdict, note);
    const current = activeRef.current;
    if (!result || paths.length !== 1 || current?.item.path !== paths[0]) return result;
    navigationEpoch.current += 1;
    navigationPending.current = false;
    setNavigating(false);
    const epoch = navigationEpoch.current;
    try {
      const located = await get<Page>(`/api/image/gallery?${galleryParams(current)}`);
      if (navigationEpoch.current === epoch && activeRef.current?.item.path === current.item.path) {
        selectActive({ ...current, anchorIndex: located.anchor_index!, included: !!located.anchor_in_results,
          total: located.total });
        setPage(located.page);
      }
    } catch (error) {
      if (navigationEpoch.current === epoch) fail(error);
    }
    return result;
  };
  const refresh = () => {
    cancelSelectAll();
    setSnapshot('');
    qc.invalidateQueries({ queryKey: ['gallery'] });
  };
  const changeScope = (next: Scope) => {
    closeDetail();
    if ((next.work || libraryWork) !== (scope.work || libraryWork)) {
      setFilters(current => ({ ...current, scene_folder: '' }));
    }
    setScope(next);
    setPage(1);
    setSnapshot('');
    setSelected(new Set());
  };
  const changeLibraryBoundary = (showFullLibrary: boolean) => {
    closeDetail();
    setFullLibrary(showFullLibrary);
    setScope({});
    setFilters({ expression: '', scene_folder: '', rating: '', human_status: '', auto_status: '', adopted: false, latest: false, sort: 'newest' });
    setPage(1);
    setSnapshot('');
    setSelected(new Set());
  };
  const changeFilter = (patch: Partial<typeof filters>) => {
    cancelSelectAll();
    closeDetail();
    setFilters({ ...filters, ...patch });
    setPage(1);
    setSnapshot('');
  };

  const fail = (err: unknown) =>
    toast({
      text: err instanceof ApiError ? tm(err.msg) : String(err),
      tone: 'error',
    });
  const reload = () => {
    qc.invalidateQueries({ queryKey: ['gallery'] });
    qc.invalidateQueries({ queryKey: ['gallery-detail'] });
    qc.invalidateQueries({ queryKey: ['review-rounds'] });
  };
  const review = useCallback(
    async (paths: string[], verdict: string, note?: string) => {
      try {
        const result = await post<{ updated: number }>('/api/image/gallery/review', {
          verdict,
          items: paths.map((path) => ({ path })),
          ...(note !== undefined ? { note } : {}),
        });
        if (note !== undefined) {
          for (const path of paths) {
            qc.setQueryData<GalleryDetail>(['gallery-detail', path], current => current && { ...current, note });
          }
        }
        reload();
        return result;
      } catch (err) {
        fail(err);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  const regenerate = async (paths: string[]) => {
    try {
      const result = await post('/api/image/gallery/regenerate', {
        items: paths,
      });
      toast({
        text: t('gallery.regenerated', { n: result.count }) + (result.warning ? ` ${msgText(result.warning)}` : ''),
      });
      qc.invalidateQueries({ queryKey: ['image-queue'] });
    } catch (err) {
      fail(err);
    }
  };
  // Deleting moves images (with their records) to the output trash, where they can be restored.
  const remove = async (paths: string[], outside = 0) => {
    const warning = outside ? t('gallery.selected_outside', { n: outside }) + '\n' : '';
    if (!paths.length || !confirm(warning + t('gallery.delete_confirm', { n: paths.length }))) return false;
    try {
      const result = await post('/api/image/gallery/delete', { paths });
      toast({ text: t('gallery.deleted', { n: result.deleted }), action: { label: t('gallery.trash'), run: () => setTrashOpen(true) } });
      setSelected(new Set());
      reload();
      qc.invalidateQueries({ queryKey: ['gallery-tree'] });
      qc.invalidateQueries({ queryKey: ['tool-items'] });
      return true;
    } catch (err) {
      fail(err);
      return false;
    }
  };
  const results = list.data?.page === page ? list.data.results : [];
  const chosen = useMemo(() => [...selected], [selected]);
  const pageReady = list.isSuccess && list.data.page === page && page <= Math.max(1, list.data.pages)
    && (!list.isPlaceholderData || list.data.snapshot === snapshot);
  const visiblePaths = useMemo(() => new Set(results.map(item => item.path)), [results]);
  // Off-page paths may still match. Use the same server filters and snapshot as the grid.
  const needsPaths = pageReady && list.data.pages > 1 && chosen.some(path => !visiblePaths.has(path));
  const pathParams = new URLSearchParams(params);
  pathParams.delete('page');
  if (pageReady) pathParams.set('snapshot', list.data.snapshot);
  pathParams.set('paths_only', '1');
  const pathQuery = {
    queryKey: ['gallery', pathParams.toString()],
    queryFn: async () => (await get<{ paths: string[] }>(`/api/image/gallery?${pathParams}`)).paths,
  };
  const matching = useQuery({ ...pathQuery, enabled: needsPaths, staleTime: 5000, refetchInterval: 5000 });
  const matchedPaths = useMemo(() => new Set(matching.data), [matching.data]);
  const selectionReady = pageReady && !selectingAll && (!needsPaths || matching.isSuccess);
  const inside = needsPaths ? matchedPaths : visiblePaths;
  const outside = selectionReady ? chosen.reduce((n, path) => n + Number(!inside.has(path)), 0) : 0;
  const confirmSelection = (action: string) => selectionReady && (!outside || confirm(
    t('gallery.selected_outside', { n: outside }) + '\n' + t('gallery.confirm_selection', { n: chosen.length, action: t(action) }),
  ));
  const overLimit = chosen.length > REGENERATE_LIMIT;
  const reduceSelection = (keepMatching: boolean) => {
    setSelected(new Set(keepMatching ? chosen.filter(path => inside.has(path)) : []));
    // The button invoking this action disappears from the keyboard navigation order.
    (selectPageButton.current?.disabled ? treeButton : selectPageButton).current?.focus();
  };
  const sendSelection = async () => {
    if (!confirmSelection('gallery.send_to_tools')) return;
    try {
      const result = await submitToolBatch('gallery', { paths: chosen });
      toast({ text: t('bulk.accepted', { n: result.accepted, id: result.id.slice(0, 8) }), action: { label: t('image_menu.tools'), run: openTools } });
      qc.invalidateQueries({ queryKey: ['tool-items'] });
    } catch (err) {
      fail(err);
    }
  };
  const selectAllFiltered = async () => {
    const epoch = ++selectionEpoch.current;
    setSelectingAll(true);
    try {
      const paths = await qc.fetchQuery({ ...pathQuery, staleTime: 0 });
      if (selectionEpoch.current === epoch) setSelectedPaths(new Set(paths));
    } catch (error) {
      if (selectionEpoch.current === epoch) fail(error);
    } finally {
      if (selectionEpoch.current === epoch) setSelectingAll(false);
    }
  };
  const isWorkImage = (path: string) => path.startsWith(workId + '/') || path.startsWith('_single/' + workId + '/');
  const referencePath = chosen.length === 1 && isWorkImage(chosen[0]) ? chosen[0] : undefined;
  const toggle = (path: string, on: boolean) => {
    const next = new Set(selected);
    if (on) next.add(path);
    else next.delete(path);
    setSelected(next);
  };
  const openRounds = (rounds.data?.rounds ?? []).filter((r) => OPEN_ROUNDS.includes(r.status)).length;
  const attention = (rounds.data?.rounds ?? []).filter((r) => r.status === 'needs_attention' || r.status === 'limit_reached').length;

  return (
    <div className={`gallery${treeCollapsed ? ' tree-collapsed' : ''}`}>
      {!treeCollapsed && <aside className="gallery-tree pad col" aria-label={t('gallery.tree')}>
        <button className="tree-link" onClick={() => changeLibraryBoundary(!fullLibrary)}>
          {t(fullLibrary ? 'gallery.return_to_work' : 'gallery.load_full_library')}
        </button>
        <button className="tree-link" aria-current={!scope.work && !scope.folder ? 'location' : undefined} onClick={() => changeScope({})}>
          {t(fullLibrary ? 'gallery.all_images' : 'gallery.this_work_images')}
        </button>
        {(tree.data?.works ?? []).map((w) => (
          <div key={w.id} className="col" style={{ gap: 1 }}>
            <div className="gallery-tree-row">
              <button className="gallery-branch-toggle" aria-label={t(collapsedWorks[w.id] ? 'gallery.expand_work' : 'gallery.collapse_work', { name: workName(w.id) })}
                aria-expanded={!collapsedWorks[w.id]} onClick={() => setCollapsedWorks((prev) => ({ ...prev, [w.id]: !prev[w.id] }))}>
                {collapsedWorks[w.id] ? '▸' : '▾'}
              </button>
              <button title={w.id} className="tree-link" aria-current={scope.work === w.id && !scope.character ? 'location' : undefined} onClick={() => changeScope({ work: w.id })}>
                {workName(w.id)} {w.id === workId && <span className="faint">· {t('gallery.this_work')}</span>} <span className="faint">{w.count}</span>
              </button>
            </div>
            {!collapsedWorks[w.id] && w.characters.map((c) => {
              const branch = `${w.id}\u0000${c.id}`;
              return <div key={c.id} className="col" style={{ gap: 1, paddingLeft: 12 }}>
                <div className="gallery-tree-row">
                  <button className="gallery-branch-toggle" aria-label={t(collapsedCharacters[branch] ? 'gallery.expand_character' : 'gallery.collapse_character', { name: characterName(w.id, c.id) })}
                    aria-expanded={!collapsedCharacters[branch]} onClick={() => setCollapsedCharacters((prev) => ({ ...prev, [branch]: !prev[branch] }))}>
                    {collapsedCharacters[branch] ? '▸' : '▾'}
                  </button>
                  <button
                    title={c.id} className="tree-link" aria-current={scope.work === w.id && scope.character === c.id && !scope.outfit ? 'location' : undefined}
                    onClick={() => changeScope({ work: w.id, character: c.id })}
                  >
                    {characterName(w.id, c.id)} <span className="faint">{c.count}</span>
                  </button>
                </div>
                {!collapsedCharacters[branch] && c.outfits.map((o) => (
                  <button
                    key={o.id}
                    style={{ paddingLeft: 24 }}
                    className="tree-link" aria-current={scope.work === w.id && scope.character === c.id && scope.outfit === o.id ? 'location' : undefined}
                    onClick={() => changeScope({ work: w.id, character: c.id, outfit: o.id })}
                  >
                    {o.name || o.id} <span className="faint">{o.count}</span>
                  </button>
                ))}
              </div>;
            })}
          </div>
        ))}
        {(tree.data?.folders ?? []).length > 0 && <div className="section-title">{t('gallery.other_folders')}</div>}
        {(tree.data?.folders ?? []).map((f) => (
          <button
            key={f.path}
            className="tree-link" aria-current={scope.folder === f.path ? 'location' : undefined}
            style={{ paddingLeft: 4 + 12 * (f.path.split('/').length - 1) }}
            onClick={() => changeScope({ folder: f.path })}
          >
            {f.path.split('/').pop()} <span className="faint">{f.count}</span>
          </button>
        ))}
      </aside>}

      <div className="gallery-main col">
        <div className="gallery-scopebar row">
          <button ref={treeButton} onClick={toggleTree} aria-expanded={!treeCollapsed}
            aria-label={t(treeCollapsed ? 'gallery.show_tree' : 'gallery.hide_tree')}
            title={t(treeCollapsed ? 'gallery.show_tree' : 'gallery.hide_tree')}>
            {treeCollapsed ? '▸' : '◂'}
          </button>
          <strong className="gallery-scope-path" title={scopePath}>{scopePath}</strong>
        </div>
        <div className="gallery-toolbar row">
          {(sceneFolders.data ?? []).length > 0 && (
            <select aria-label={t('scene.folders')} value={filters.scene_folder} onChange={(e) => changeFilter({ scene_folder: e.target.value })}>
              <option value="">{t('gallery.all_scene_folders')}</option>
              <option value="unfiled">{t('scene.unfiled')}</option>
              {(sceneFolders.data ?? []).map((folder) => (
                <option key={folder.id} value={folder.id}>
                  {folder.name} · {t('lib.scope.' + folder.scope)}
                </option>
              ))}
            </select>
          )}
          <select value={filters.expression} onChange={(e) => changeFilter({ expression: e.target.value })}>
            <option value="">{t('gallery.all_expressions')}</option>
            {(tree.data?.expressions ?? []).map((x) => (
              <option key={x.id} value={x.id}>
                {x.name || x.id} ({x.count})
              </option>
            ))}
          </select>
          <select value={filters.human_status} onChange={(e) => changeFilter({ human_status: e.target.value })}>
            <option value="">
              {t('gallery.my_verdict')}: {t('gallery.all')}
            </option>
            {['unreviewed', 'pass', 'fail'].map((s) => (
              <option key={s} value={s}>
                {t(`gallery.human.${s}`)}
              </option>
            ))}
          </select>
          <select value={filters.auto_status} onChange={(e) => changeFilter({ auto_status: e.target.value })}>
            <option value="">
              {t('gallery.vlm_verdict')}: {t('gallery.all')}
            </option>
            {['pending', 'pass', 'fail', 'uncertain', 'error'].map((s) => (
              <option key={s} value={s}>
                {t(`gallery.auto.${s}`)}
              </option>
            ))}
          </select>
          <label className="row" style={{ gap: 4 }}>
            <input type="checkbox" checked={filters.adopted} onChange={(e) => changeFilter({ adopted: e.target.checked })} />
            {t('gallery.adopted_only')}
          </label>
          <label className="row" style={{ gap: 4 }} title={t('gallery.latest_hint')}>
            <input type="checkbox" checked={filters.latest} onChange={(e) => changeFilter({ latest: e.target.checked })} />
            {t('gallery.latest')}
          </label>
          <select value={filters.sort} onChange={(e) => changeFilter({ sort: e.target.value })}>
            {['newest', 'oldest', 'code'].map((s) => (
              <option key={s} value={s}>
                {t(`gallery.sort.${s}`)}
              </option>
            ))}
          </select>
          <span className="grow" />
          {newer > 0 && (
            <button className="primary" onClick={refresh}>
              {t('gallery.new_images', { n: newer })}
            </button>
          )}
          <button onClick={() => setShowRounds(!showRounds)} aria-expanded={showRounds}>
            {t('gallery.rounds')}
            {openRounds + attention > 0 && <span className="chip accent">{openRounds + attention}</span>}
          </button>
          <button onClick={() => setExporting(true)}>{t('gallery.export')}</button>
          <button onClick={() => setUploading(true)}>{t('deploy.upload_title')}</button>
          <button onClick={() => setTrashOpen(true)}>{t('gallery.trash')}</button>
        </div>

        <div className="gallery-toolbar row" role="group" aria-label={t('gallery.selection_tools')}>
          <span className="faint">{t('gallery.count', { n: list.data?.total ?? 0 })}</span>
          <button className="ghost" ref={selectPageButton} disabled={!pageReady || !results.length} onClick={() => setSelected(new Set([...selected, ...visiblePaths]))}>
            {t('gallery.select_page')}
          </button>
          <button className="ghost" disabled={!pageReady || !list.data.total || selectingAll} onClick={selectAllFiltered}>
            {t('gallery.select_all')}
          </button>
          {selectingAll && !selected.size && <>
            <span role="status">{t('common.loading')}</span>
            <button className="ghost" onClick={cancelSelectAll}>{t('common.cancel')}</button>
          </>}
          {selected.size > 0 && (
            <>
              <div className="gallery-selection-summary row">
                <strong role="status">{t('gallery.selected', { n: selected.size })}</strong>
                <button className="ghost" onClick={() => reduceSelection(false)}>{t('gallery.clear_selection')}</button>
              </div>
              {!selectionReady && (list.isError || (needsPaths && matching.isError) ? <>
                <span className="warn-text" role="alert">{t('gallery.selection_failed')}</span>
                <button onClick={() => list.isError ? list.refetch() : matching.refetch()}>{t('common.retry')}</button>
              </> : <span role="status">{t('common.loading')}</span>)}
              {outside > 0 && <>
                <span className="warn-text" role="status">{t('gallery.selected_outside', { n: outside })}</span>
                <button onClick={() => reduceSelection(true)}>{t('gallery.keep_matching')}</button>
              </>}
              <div className="gallery-batch-actions row" role="group" aria-label={t('gallery.batch_actions')}>
                <div className="row">
                  <button disabled={!selectionReady} onClick={() => confirmSelection('gallery.pass') && review(chosen, 'pass')}>{t('gallery.pass')}</button>
                  <button disabled={!selectionReady} onClick={() => confirmSelection('gallery.fail') && review(chosen, 'fail')}>{t('gallery.fail')}</button>
                  <button disabled={!selectionReady} onClick={() => confirmSelection('gallery.unreview') && review(chosen, 'unreviewed')}>{t('gallery.unreview')}</button>
                </div>
                <button disabled={!selectionReady || overLimit} aria-describedby={overLimit ? limitId : undefined}
                  onClick={() => confirmSelection('gallery.regenerate') && regenerate(chosen)}>{t('gallery.regenerate')}</button>
                {overLimit && (
                  <span className="warn-text small" role="status" id={limitId}>
                    {t('gallery.regenerate_limit', { n: chosen.length, limit: REGENERATE_LIMIT })}
                  </span>
                )}
                <div className="row">
                  {openReference && referencePath && (
                    <button className="ghost" disabled={!selectionReady} onClick={() => confirmSelection('reference.use_selected') && openReference(referencePath)}>{t('reference.use_selected')}</button>
                  )}
                  <button className="ghost" disabled={!selectionReady} onClick={sendSelection}>{t('gallery.send_to_tools')}</button>
                </div>
                <div className="gallery-removal">
                  <button className="danger" disabled={!selectionReady} onClick={() => remove(chosen, outside)}>{t('gallery.delete')}</button>
                </div>
              </div>
            </>
          )}
        </div>

        <div className="gallery-scroll" ref={scrollRef}>
          {showRounds && <RoundsPanel data={rounds.data} names={names} onChange={reload} fail={fail} />}

          {list.isPending && <div className="empty">{t('common.loading')}</div>}

          <div className="gallery-grid">
            {results.map((item, index) => (
              <div key={item.path} data-gallery-path={item.path} className={`gallery-cell ${selected.has(item.path) ? 'selected' : ''} human-${item.human_status}`}>
                <button className="gallery-open" onClick={() => {
                  navigationEpoch.current += 1;
                  selectActive({ item, anchorIndex: (page - 1) * 60 + index, included: true,
                    total: list.data?.total ?? results.length, snapshot: list.data?.snapshot ?? snapshot });
                }}>
                  <img src={item.thumbnail_url} alt="" loading="lazy" />
                  <span className="gallery-caption" title={item.path}>
                    {drafts.has(item.path) && <span className="badge">{t('gallery.note_draft')}</span>}
                    {item.kind === 'image'
                      ? `${characterName(item.work_id, item.character_id)} · ${item.expression_name || item.expression_id}`
                      : item.filename}
                  </span>
                </button>
                <input aria-label={item.path} type="checkbox" className="gallery-check" disabled={!pageReady} checked={selected.has(item.path)} onChange={(e) => toggle(item.path, e.target.checked)} />
                <div className="gallery-badges">
                  {item.service && item.service !== 'comfyui' && <span className="badge service">{SERVICE_NAMES[item.service] ?? item.service}</span>}
                  {item.adopted && (
                    <span className="badge adopted" title={t('gallery.adopted')}>
                      ★
                    </span>
                  )}
                  {HUMAN_MARK[item.human_status] && <span className={`badge human-${item.human_status}`}>{HUMAN_MARK[item.human_status]}</span>}
                  {item.auto_status !== 'pending' && (
                    <span className={`badge auto-${item.auto_status}`} title={`${t('gallery.vlm_verdict')}: ${t(`gallery.auto.${item.auto_status}`)}`}>
                      AI
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
          {pageReady && list.data.total === 0 && !list.isFetching && <div className="empty">{t('gallery.empty')}</div>}
          {(list.data?.pages ?? 0) > 1 && (
            <div className="row" style={{ justifyContent: 'center', padding: 8 }}>
              <button disabled={page <= 1} onClick={() => setPage(page - 1)}>
                ‹
              </button>
              <span>
                {page} / {list.data?.pages}
              </span>
              <button disabled={page >= (list.data?.pages ?? 1)} onClick={() => setPage(page + 1)}>
                ›
              </button>
            </div>
          )}
        </div>
      </div>

      {active && (
        <Detail
          item={active.item}
          noteEditor={editorFor(active.item.path)}
          hasPrev={active.anchorIndex > 0}
          hasNext={active.anchorIndex + (active.included ? 1 : 0) < active.total}
          moving={navigating}
          position={active.included ? t('gallery.position', { current: active.anchorIndex + 1, total: active.total }) : t('gallery.outside_filter')}
          move={moveDetail}
          close={closeDetail}
          review={reviewDetail}
          regenerate={regenerate}
          openLab={openLab}
          openTools={() => { closeDetail(); openTools(); }}
          openReference={openReference && isWorkImage(active.item.path) ? path => { closeDetail(); openReference(path); } : undefined}
          remove={(paths) => remove(paths).then((done) => done && closeDetail())}
        />
      )}
      {exporting && <DeploymentExport scope={{ ...exportScope, scene_folder: filters.scene_folder || undefined }} close={() => setExporting(false)} fail={fail} />}
      {uploading && <DeployUpload scope={exportScope} editCode={editDeployCode} close={() => setUploading(false)} fail={fail} />}
      {trashOpen && <TrashDialog close={() => setTrashOpen(false)} fail={fail} onChange={reload} />}
    </div>
  );
}

const NOTE_LIMIT = 2000;

type NoteDraft = { value: string; saving: boolean };
type NoteEditor = {
  draft?: NoteDraft;
  update: (change: (current?: NoteDraft) => NoteDraft | undefined) => void;
};

// Drafts belong to the gallery tab. Each pending save updates only its original path.
function useNoteDrafts() {
  const [drafts, setDrafts] = useState(() => new Map<string, NoteDraft>());
  useUnsaved('gallery-notes', drafts.size > 0);
  const editorFor = (path: string): NoteEditor => ({
    draft: drafts.get(path),
    update: change => setDrafts(current => {
      const next = new Map(current);
      const draft = change(current.get(path));
      if (draft) next.set(path, draft);
      else next.delete(path);
      return next;
    }),
  });
  return { drafts, editorFor };
}

function ReviewNote({ note, failed, ready, editor, save }: {
  note: string;
  failed: boolean;
  ready: boolean;
  editor: NoteEditor;
  save: (value: string) => Promise<unknown>;
}) {
  const { draft, update } = editor;
  const saving = !!draft?.saving;
  const value = draft?.value ?? note;
  // The server counts Unicode code points, including each supplementary character once.
  const tooLong = Array.from(value).length > NOTE_LIMIT;

  async function submit(next: string) {
    if (saving || !ready) return;
    const valid = Array.from(next).length <= NOTE_LIMIT;
    update(() => ({ value: next, saving: valid }));
    if (!valid) return;
    let saved = false;
    try {
      saved = !!(await save(next));
    } finally {
      update(current => current && current.value !== (saved ? next : note)
        ? { ...current, saving: false } : undefined);
    }
  }

  return <>
    {failed && (
      <div className="row" style={{ flexWrap: 'wrap', gap: 4 }}>
        <span className="muted">{t('gallery.fail_reason')}</span>
        {REASONS.map((reason) => {
          const label = t(`gallery.reason.${reason}`);
          const included = value.split(',').some(part => part.trim() === label);
          return <button key={reason} className="chip" disabled={!ready || saving || included}
            onClick={() => submit([value, label].filter(Boolean).join(', '))}>{label}</button>;
        })}
      </div>
    )}
    <div className="col" style={{ gap: 2 }}>
      <label className="col" style={{ gap: 2 }}>
        <span className="muted">{t('gallery.note')}</span>
        <textarea rows={2} value={value} disabled={!ready} aria-invalid={tooLong} onChange={e => {
          const next = e.target.value;
          update(current => next === note && !current?.saving ? undefined : { value: next, saving: !!current?.saving });
        }} />
      </label>
      {tooLong && <span className="warn-text small" role="alert">{t('gallery.note_limit', { limit: NOTE_LIMIT })}</span>}
      {(saving || value !== note) && (
        <button style={{ alignSelf: 'flex-start' }} disabled={!ready || saving || tooLong} onClick={() => submit(value)}>
          {t(saving ? 'common.saving' : 'common.save')}
        </button>
      )}
    </div>
  </>;
}

function Detail({
  item,
  noteEditor,
  hasPrev,
  hasNext,
  moving,
  position,
  move,
  close,
  review,
  regenerate,
  openLab,
  openTools,
  openReference,
  remove,
}: {
  item: GalleryItem;
  noteEditor: NoteEditor;
  hasPrev: boolean;
  hasNext: boolean;
  moving: boolean;
  position: string;
  move: (step: number) => void;
  close: () => void;
  review: (paths: string[], verdict: string, note?: string) => Promise<unknown>;
  regenerate: (paths: string[]) => void;
  openLab: () => void;
  openTools: () => void;
  openReference?: (path: string) => void;
  remove: (paths: string[]) => void;
}) {
  const toast = useToast();
  const references = useReferenceNames([item.work_id]);
  const detail = useQuery<GalleryDetail>({
    queryKey: ['gallery-detail', item.path],
    queryFn: () => get(`/api/image/gallery/detail?path=${q(item.path)}`),
  });
  const record = detail.data?.record;
  const data = detail.data ?? item;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (['TEXTAREA', 'INPUT'].includes((e.target as HTMLElement)?.tagName) || e.ctrlKey || e.metaKey || e.altKey) return;
      const key = e.key.toLowerCase();
      if (key === 'escape') close();
      else if (key === 'arrowleft' && hasPrev) move(-1);
      else if (key === 'arrowright' && hasNext) move(1);
      else if (key === '1' || key === 'p') review([item.path], 'pass');
      else if (key === '2' || key === 'f') review([item.path], 'fail');
      else if (key === '3' || key === 'u') review([item.path], 'unreviewed');
      else if (key === 'r' && item.has_record) regenerate([item.path]);
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [item.path, item.has_record, hasPrev, hasNext, move, close, review, regenerate]);

  const copy = async (text: string) => {
    await navigator.clipboard.writeText(text);
    toast({ text: t('gallery.copied') });
  };
  const settings = record?.settings ?? {};

  return (
    <GalleryDetailFrame imageUrl={item.image_url} label={item.filename} close={close} imageOverlay={<>
          {hasPrev && (
            <button className="nav prev" disabled={moving} onClick={() => move(-1)} title={t('gallery.prev')}>
              ‹
            </button>
          )}
          {hasNext && (
            <button className="nav next" disabled={moving} onClick={() => move(1)} title={t('gallery.next')}>
              ›
            </button>
          )}
        </>}>
          <div className="row">
            <strong className="grow">
              {item.kind === 'image'
                ? `${references.characterName(item.work_id, item.character_id)} · ${item.outfit_name || item.outfit_id} · ${item.expression_name || item.expression_id}`
                : item.filename}
            </strong>
            <button className="ghost" onClick={close}>
              ×
            </button>
          </div>
          <div className="faint mono small">{item.path}</div>
          <div className="faint small">{position}</div>
          <div className="row" style={{ flexWrap: 'wrap' }}>
            {(['pass', 'fail', 'unreviewed'] as const).map((v, n) => (
              <button key={v} className={data.human_status === v ? 'primary' : ''} onClick={() => review([item.path], v)}>
                {t(`gallery.human.${v}`)} <span className="faint">{n + 1}</span>
              </button>
            ))}
            <GalleryToolSend key={item.path} path={item.path} record={record} openTools={openTools} shortcut disabled={detail.isPending} />
            {openReference &&
              <button type="button" onClick={() => openReference(item.path)}>{t('reference.from_gallery')}</button>}
            {record && (
              <button
                onClick={() => {
                  sendToLab({ positive: record.positive ?? '', negative: record.negative ?? '', settings: { ...record.settings, seed: -1 } as Parameters<typeof sendToLab>[0]['settings'], source: item.path });
                  openLab();
                }}
              >
                {t('gallery.open_in_lab')}
              </button>
            )}
            {record && (
              <button onClick={() => regenerate([item.path])}>
                {t('gallery.regenerate')} <span className="faint">R</span>
              </button>
            )}
            <button className="danger" onClick={() => remove([item.path])}>
              {t('gallery.delete')}
            </button>
          </div>
          {data.adopted ? (
            <div className="ok-text">★ {t('gallery.adopted_this')}</div>
          ) : (
            detail.data?.adopted_path && item.kind === 'image' && <div className="faint">{t('gallery.adopted_other')}</div>
          )}
          {data.auto_status !== 'pending' && (
            <div className={`auto-box auto-${data.auto_status}`}>
              <strong>
                {t('gallery.vlm_verdict')}: {t(`gallery.auto.${data.auto_status}`)}
              </strong>
              <div>{msgText(data.auto_reason)}</div>
              <div className="faint small">{t('gallery.vlm_note')}</div>
            </div>
          )}
          {detail.isPending && <span className="faint small" role="status">{t('common.loading')}</span>}
          {detail.isError && <div className="row" role="alert">
            <span className="warn-text small">{t('gallery.note_load_failed')}</span>
            <button type="button" disabled={detail.isFetching} onClick={() => void detail.refetch()}>{t('common.retry')}</button>
          </div>}
          <ReviewNote key={item.path} editor={noteEditor} ready={detail.isSuccess} note={data.note ?? ''} failed={data.human_status === 'fail'}
            save={value => review([item.path], data.human_status, value)} />
          {!item.has_record && <div className="faint">{t('gallery.no_record')}</div>}
          {record && (
            <>
              <div className="section-title">{t('gallery.prompts')}</div>
              <div className="row wrap">
                <button type="button" className="ghost small" onClick={() => copy(record.positive ?? '')}>{t('gallery.copy_positive')}</button>
                <button type="button" className="ghost small" onClick={() => copy(record.negative ?? '')}>{t('gallery.copy_negative')}</button>
              </div>
              <div className="prompt-box mono small" onClick={() => copy(record.positive ?? '')} title={t('gallery.click_copy')}>
                {record.positive}
              </div>
              <div className="prompt-box mono small faint" onClick={() => copy(record.negative ?? '')} title={t('gallery.click_copy')}>
                − {record.negative}
              </div>
              <div className="section-title">{t('gallery.settings')}</div>
              <dl className="kv small">
                {(
                  [
                  ['gen.model', settings.model],
                  ['gen.family', settings.family],
                  ['gen.sampler', [settings.sampler, settings.scheduler].filter(Boolean).join(' · ')],
                  ['gen.steps', settings.steps],
                  ['CFG', settings.cfg],
                  ['gen.seed', record.seed],
                  ['gallery.size', record.image_size?.join(' × ')],
                  ['gen.loras', (settings.loras ?? []).map(loraLabel).join(', ')],
                  ['gen.preset', record.generation_preset?.name],
                  ['gallery.created', new Date(record.created_at ?? item.created_at).toLocaleString()],
                  ] as [string, unknown][]
                )
                  .filter(([, v]) => v !== undefined && v !== null && v !== '')
                  .map(([k, v]) => (
                    <div key={k} className="row">
                      <dt>{k.includes('.') ? t(k) : k}</dt>
                      <dd className="mono">{String(v)}</dd>
                    </div>
                  ))}
              </dl>
              <GalleryRecord key={`record:${item.path}`} record={record} />
              <SavePreset key={`preset:${item.path}`} record={record} />
            </>
          )}
          {(detail.data?.history ?? []).length > 0 && (
            <>
              <div className="section-title">{t('gallery.history')}</div>
              {(detail.data?.history ?? [])
                .slice()
                .reverse()
                .map((h: ReviewHistoryEntry, i: number) => (
                  <div key={i} className="faint small">
                    {new Date(h.at).toLocaleString()} · {h.source === 'auto' ? 'AI ' : ''}
                    {h.source === 'auto' ? t(`gallery.auto.${h.from}`) : t(`gallery.human.${h.from}`)} →{' '}
                    {h.source === 'auto' ? t(`gallery.auto.${h.to}`) : t(`gallery.human.${h.to}`)}
                  </div>
                ))}
            </>
          )}
    </GalleryDetailFrame>
  );
}

// Save this image's reusable settings as a generation preset (#52). The panel lists what goes in before saving.
function SavePreset({ record }: { record: GenerationRecord }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  if (!open) {
    return (
      <div>
        <button onClick={() => setOpen(true)}>{t('gallery.save_preset')}</button>
      </div>
    );
  }
  const draft = presetFromRecord(record);
  const s = draft.settings as GenerationSettings;
  const rows: [string, unknown][] = [
    ['gen.service', draft.service === 'comfyui' ? draft.family : draft.service],
    ['gen.model', s.model],
    ['gen.sampler', [s.sampler, s.scheduler].filter(Boolean).join(' · ')],
    ['gen.steps', s.steps],
    ['CFG', s.cfg],
    ['gallery.size', s.width && s.height ? `${s.width} × ${s.height}` : undefined],
    ['gen.loras', (s.loras ?? []).map(loraLabel).join(', ')],
    ['gallery.preset_common', draft.common.join(', ')],
    ['gen.artist', draft.artist.positive],
  ];
  async function save() {
    const id = crypto.randomUUID();
    try {
      await put(`/api/image/presets/${encodeURIComponent(id)}`, {
        name: name.trim(),
        service: draft.service,
        family: draft.family,
        settings: draft.settings,
        common: draft.common,
        artist: draft.artist,
      });
      qc.invalidateQueries({ queryKey: ['image-presets'] });
      toast({ text: t('gallery.preset_saved', { name: name.trim() }) });
      setOpen(false);
    } catch (err) {
      toast({ text: err instanceof ApiError ? tm(err.msg) : String(err), tone: 'error' });
    }
  }
  return (
    <div className="col save-preset">
      <div className="section-title">{t('gallery.save_preset')}</div>
      <dl className="kv small">
        {rows
          .filter(([, v]) => v !== undefined && v !== null && v !== '')
          .map(([k, v]) => (
            <div key={k} className="row">
              <dt>{k.includes('.') ? t(k) : k}</dt>
              <dd className="mono">{String(v)}</dd>
            </div>
          ))}
      </dl>
      <p className="faint small">
        {t('gallery.preset_left_out')}
        {draft.droppedLoras.length > 0 && ` ${t('gallery.preset_left_loras', { names: draft.droppedLoras.join(', ') })}`}
      </p>
      <div className="row wrap">
        <input aria-label={t('gallery.preset_name')} placeholder={t('gallery.preset_name')} value={name} onChange={(e) => setName(e.target.value)} className="grow" />
      </div>
      <div className="row">
        <button className="primary" disabled={!name.trim()} onClick={save}>
          {t('common.save')}
        </button>
        <button className="ghost" onClick={() => setOpen(false)}>
          {t('common.cancel')}
        </button>
      </div>
    </div>
  );
}

function RoundsPanel({
  data,
  names,
  onChange,
  fail,
}: {
  data?: { rounds: Round[]; enabled: boolean };
  names: Record<string, string>;
  onChange: () => void;
  fail: (err: unknown) => void;
}) {
  if (!data) return null;
  const act = async (url: string, body?: unknown) => {
    try {
      await post(url, body);
      onChange();
    } catch (err) {
      fail(err);
    }
  };
  const rounds = [...data.rounds].reverse();
  return (
    <div className="rounds-panel col">
      <div className="row">
        <strong className="grow">{t('gallery.rounds')}</strong>
        {!data.enabled && <span className="faint">{t('gallery.review_off')}</span>}
        <button className="ghost" onClick={() => act('/api/image/review/rounds/dismiss')}>
          {t('gallery.dismiss_rounds')}
        </button>
      </div>
      {rounds.length === 0 && <div className="faint">{t('gallery.no_rounds')}</div>}
      {rounds.slice(0, 100).map((r) => {
        const last = r.attempts[r.attempts.length - 1];
        return (
          <div key={r.id} className={`round-row round-${r.status}`}>
            <span className="chip">{t(`gallery.round.${r.status}`)}</span>
            <span className="grow">
              {names[r.combo[1]] ?? r.combo[1]} · {r.outfit_name ?? r.combo[2]} · {r.expression_name ?? r.combo[3]}
              <span className="faint">
                {' '}
                ·{' '}
                {t('gallery.regenerations', {
                  n: r.regenerations,
                  max: r.max_auto_regenerations,
                })}
              </span>
              {(r.error || last) && <div className="faint small">{msgText(r.error ?? last?.evidence)}</div>}
            </span>
            {['needs_attention', 'limit_reached'].includes(r.status) && last && (
              <button className="ghost" onClick={() => act('/api/image/review/rounds/retry', { ids: [r.id] })}>
                {t('gallery.review_again')}
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}

type TrashEntry = { id: string; path: string; deleted_at: string; image_url: string; trash_path: string };

function TrashDialog({ close, fail, onChange }: { close: () => void; fail: (err: unknown) => void; onChange: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const trash = useQuery<{ entries: TrashEntry[] }>({ queryKey: ['output-trash'], queryFn: () => get('/api/image/trash') });
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const entries = trash.data?.entries ?? [];
  const act = async (action: 'restore' | 'purge', ids?: string[]) => {
    if (action === 'purge' && !confirm(ids ? t('gallery.purge_confirm', { n: ids.length }) : t('gallery.empty_trash_confirm'))) return;
    try {
      const result = await post(`/api/image/trash/${action}`, ids ? { ids } : {});
      toast({ text: action === 'restore' ? t('gallery.restored', { n: result.restored.length }) : t('gallery.purged', { n: result.purged }) });
      setPicked(new Set());
      qc.invalidateQueries({ queryKey: ['output-trash'] });
      qc.invalidateQueries({ queryKey: ['gallery-tree'] });
      onChange();
    } catch (err) {
      fail(err);
    }
  };
  const ids = [...picked];
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="dialog col" style={{ width: 720, maxWidth: '94vw' }}>
        <div className="row">
          <h3 className="grow">{t('gallery.trash')}</h3>
          <button className="ghost" onClick={close}>
            ×
          </button>
        </div>
        <p className="faint">{t('gallery.trash_about')}</p>
        {entries.length === 0 && <div className="empty">{t('gallery.trash_empty')}</div>}
        <div className="gallery-grid" style={{ maxHeight: '50vh', overflow: 'auto', padding: 0 }}>
          {entries.map((e) => (
            <label key={e.id} className={`gallery-cell ${picked.has(e.id) ? 'selected' : ''}`} title={e.path}>
              <img src={`/api/image/gallery/thumbnail?path=${encodeURIComponent(e.trash_path)}`} alt="" loading="lazy" />
              <input
                type="checkbox"
                className="gallery-check"
                checked={picked.has(e.id)}
                onChange={(ev) => {
                  const next = new Set(picked);
                  if (ev.target.checked) next.add(e.id);
                  else next.delete(e.id);
                  setPicked(next);
                }}
              />
              <div className="gallery-caption">
                {e.path.split('/').slice(-3).join('/')} · {new Date(e.deleted_at).toLocaleDateString()}
              </div>
            </label>
          ))}
        </div>
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button disabled={!ids.length} onClick={() => act('restore', ids)}>
            {t('gallery.restore', { n: ids.length })}
          </button>
          <button className="danger" disabled={!ids.length} onClick={() => act('purge', ids)}>
            {t('gallery.purge', { n: ids.length })}
          </button>
          <button className="danger" disabled={!entries.length} onClick={() => act('purge')}>
            {t('gallery.empty_trash')}
          </button>
        </div>
      </div>
    </div>
  );
}
