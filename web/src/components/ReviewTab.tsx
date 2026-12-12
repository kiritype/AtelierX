import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ApiError, get, post, put } from '../api';
import { t, tm } from '../i18n';
import { ConsistencyReview, JsxPromptReview, RelationsReview } from './SupportReviews';
import { useToast } from './Toasts';
import EditorTaskReview from './EditorTaskReview';
import AgentFileReview from './AgentFileReview';
import { useUnsaved } from './Unsaved';
import { createSaver } from '../lib/exampleSaver';
import { Sources } from './ImageDesign';
import { picked } from '../lib/designSource';
import { chooseCompressionBlock, compressionRange, normalizeCompressionChoice, type CompressionCandidate } from '../lib/compressionChoice';

const utf8 = (text: string) => new TextEncoder().encode(text).length;

export default function ReviewTab({
  workId,
  draftId,
  onDone,
  openItem,
}: {
  workId: string;
  draftId: string;
  onDone: () => void;
  openItem: (path: string) => void;
}) {
  const draft = useQuery({ queryKey: ['draft', workId, draftId], queryFn: () => get(`/api/works/${workId}/drafts/${draftId}`) });
  if (!draft.data) return null;
  if (['content_review', 'text_edit'].includes(draft.data.kind)) return <EditorTaskReview workId={workId} draft={draft.data} onDone={onDone} />;
  if (draft.data.kind === 'agent_file') return <AgentFileReview workId={workId} draft={draft.data} onDone={onDone} openItem={openItem} />;
  if (draft.data.kind === 'compression') return <CompressionReview key={draftId} workId={workId} draft={draft.data} onDone={onDone} />;
  if (draft.data.kind === 'image_prompt') return <ImagePromptReview workId={workId} draft={draft.data} onDone={onDone} />;
  if (draft.data.kind === 'authoring') return <AuthoringReview workId={workId} draft={draft.data} onDone={onDone} />;
  if (draft.data.kind === 'relations') return <RelationsReview workId={workId} draft={draft.data} onDone={onDone} />;
  if (draft.data.kind === 'consistency') return <ConsistencyReview workId={workId} draft={draft.data} onDone={onDone} openItem={openItem} />;
  if (draft.data.kind === 'jsx_prompt') return <JsxPromptReview workId={workId} draft={draft.data} onDone={onDone} />;
  return <div className="empty">{t('review.unsupported')}</div>;
}

function useFinish(workId: string, onDone: () => void) {
  const qc = useQueryClient();
  return () => {
    for (const key of ['drafts', 'drafts-all', 'tree', 'check', 'snapshots', 'design', 'image-designs', 'lora']) qc.invalidateQueries({ queryKey: [key, workId] });
    qc.invalidateQueries({ queryKey: ['item', workId] });
    onDone();
  };
}

function isCompositionConflict(err: unknown) {
  return err instanceof ApiError && ['server.save.stale', 'server.drafts.not_pending'].includes(err.msg.key);
}

function CompressionReview({ workId, draft, onDone }: { workId: string; draft: any; onDone: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const finish = useFinish(workId, onDone);
  const candidates: CompressionCandidate[] = draft.candidates;
  const blocks: { n: number; text: string }[] = draft.blocks ?? [];
  // choice per original block number: -1 = original, n = candidate index
  const [composition, setComposition] = useState(() => ({
    choice: normalizeCompressionChoice(candidates, blocks, draft.composition?.choice ?? {}),
    edits: (draft.composition?.edits ?? {}) as Record<number, string>,
  }));
  const { choice, edits } = composition;
  // Pin the revision to our editor's input, including when a conflict refetches the shared query.
  const revision = useRef<string | undefined>(draft.composition_revision);
  const [dirty, setDirty] = useState(false);
  const [saveError, setSaveError] = useState<{ text: string; retry: boolean } | null>(null);
  const [finishing, setFinishing] = useState(false);
  const [onlyChanged, setOnlyChanged] = useState(false);
  const pending = draft.status === 'pending';

  const resultOf = (n: number, c: number) => {
    if (c < 0) return blocks.find((b) => b.n === n)?.text ?? '';
    const hit = compressionRange(candidates, n, c);
    if (!hit) return '';
    return hit.from === n ? hit.text ?? '' : null; // merged blocks show once
  };

  const composed = useMemo(() => {
    const parts: string[] = [];
    for (const block of blocks) {
      const text = resultOf(block.n, choice[block.n] ?? 0);
      if (text !== null) {
        const edited = edits[block.n];
        if (edited !== undefined || text) parts.push(edited ?? text);
      }
    }
    return parts.join('\n\n') + '\n';
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [choice, edits, blocks]);

  const draftUrl = `/api/works/${workId}/drafts/${draft.id}`;
  const reportError = useCallback((err: unknown) => {
    if (isCompositionConflict(err)) {
      setSaveError({ text: t('save.conflict_preserved'), retry: false });
      void qc.invalidateQueries({ queryKey: ['draft', workId, draft.id], exact: true });
    } else {
      setSaveError({ text: err instanceof ApiError ? tm(err.msg) : String(err), retry: true });
    }
  }, [qc, workId, draft.id]);
  const saver = useMemo(() => createSaver<string>(async (id, text) => {
    const saved = JSON.parse(text) as typeof composition;
    const result = await put<{ composition_revision?: string }>(`${draftUrl}/composition`, { ...saved, composition_revision: revision.current });
    revision.current = result.composition_revision;
    const queryKey = ['draft', workId, id];
    await qc.cancelQueries({ queryKey, exact: true });
    qc.setQueryData<{ composition?: typeof saved; composition_revision?: string }>(queryKey, current => current && {
      ...current, composition: saved, composition_revision: result.composition_revision,
    });
  }, {
    delay: 800,
    onChange: setDirty,
    onSaved: () => setSaveError(null),
    onError: reportError,
  }), [draftUrl, workId, qc, reportError]);
  useEffect(() => {
    saver.activate();
    return () => saver.dispose();
  }, [saver]);
  function edit(next: typeof composition) {
    setComposition(next);
    saver.edit(draft.id, JSON.stringify(next));
  }
  async function save() {
    try {
      return (await saver.flush()).clean;
    } catch (err) {
      reportError(err);
      return false;
    }
  }
  useUnsaved('compression', dirty, save);

  const originalSize = blocks.reduce((sum, b) => sum + utf8(b.text), 0);
  const target = draft.request?.target_size;

  function finishReview(status: 'applied' | 'discarded') {
    qc.setQueryData<{ status: string }>(['draft', workId, draft.id], current => current && { ...current, status });
    finish();
  }

  async function apply(mode: 'overwrite' | 'new_file') {
    setFinishing(true);
    try {
      if (!(await save())) return;
      const result = await post(`${draftUrl}/apply`, { text: composed, mode, enable: 'new', composition_revision: revision.current });
      toast({ text: t('review.applied', { path: result.path }) });
      finishReview('applied');
    } catch (err) {
      if (isCompositionConflict(err)) reportError(err);
      else toast({ text: err instanceof ApiError ? tm(err.msg) : String(err), tone: 'error' });
    } finally {
      setFinishing(false);
    }
  }

  async function discard() {
    setFinishing(true);
    const unsaved = saver.job;
    saver.drop();
    try {
      await saver.idle();
      await post(`${draftUrl}/discard`, { composition_revision: revision.current });
      finishReview('discarded');
    } catch (err) {
      if (unsaved) saver.edit(unsaved.key, unsaved.text);
      if (isCompositionConflict(err)) reportError(err);
      else toast({ text: err instanceof ApiError ? tm(err.msg) : String(err), tone: 'error' });
    } finally {
      setFinishing(false);
    }
  }

  const cols = 2 + candidates.length;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <div className="row pad" style={{ borderBottom: '1px solid var(--border)', flexWrap: 'wrap' }}>
        <strong>{t('review.compression_title', { path: draft.target.path })}</strong>
        <span className="muted">
          {originalSize.toLocaleString()} B → {utf8(composed).toLocaleString()} B{target ? ` / ${t('review.target')} ${target.toLocaleString()} B` : ''}
        </span>
        <label className="row faint">
          <input type="checkbox" checked={onlyChanged} onChange={(e) => setOnlyChanged(e.target.checked)} /> {t('review.only_changed')}
        </label>
        <span className="grow" />
        {pending ? (
          <>
            <button onClick={discard} disabled={finishing}>{t('review.discard')}</button>
            <button onClick={() => apply('new_file')} disabled={finishing}>{t('review.apply_new')}</button>
            <button className="primary" onClick={() => apply('overwrite')} disabled={finishing}>
              {t('review.apply_overwrite')}
            </button>
          </>
        ) : (
          <span className="chip">{t(`draft.status.${draft.status}`)}</span>
        )}
      </div>
      {saveError && <div className="pad warn-text" role="alert">
        {t('review.composition_save_failed')} {saveError.text} {saveError.retry && <button disabled={finishing} onClick={save}>{t('common.retry')}</button>}
      </div>}
      <div style={{ flex: 1, overflow: 'auto' }}>
        <div className="review" style={{ ['--cols' as string]: cols }}>
          <div className="review-row review-head">
            <div>#</div>
            <div>{t('review.original')}</div>
            {candidates.map((c, i) => (
              <div key={i}>
                {t('review.candidate', { n: i + 1 })} <span className="faint">{c.size?.toLocaleString()} B</span>
              </div>
            ))}
            <div>{t('review.result')}</div>
          </div>
          {blocks.map((block) => {
            const picked = choice[block.n] ?? 0;
            const texts = candidates.map((_, i) => resultOf(block.n, i));
            const selected = resultOf(block.n, picked);
            const choose = (candidate: number) =>
              edit({ ...composition, choice: chooseCompressionBlock(candidates, choice, block.n, candidate) });
            if (onlyChanged && texts.every((x) => x === block.text)) return null;
            return (
              <div key={block.n} className="review-row">
                <div className="faint">B{block.n}</div>
                <div className={`pick${picked === -1 ? ' on' : ''}`} onClick={() => pending && !finishing && choose(-1)}>
                  {block.text}
                </div>
                {texts.map((text, i) => (
                  <div key={i} className={`pick${picked === i ? ' on' : ''}`} onClick={() => pending && !finishing && choose(i)}>
                    {text === null ? <span className="faint">↑</span> : text || <span className="faint">{t('review.deleted')}</span>}
                  </div>
                ))}
                <div>
                  {selected === null ? <span className="faint">{t('review.merged_result')}</span> : <textarea
                    style={{ width: '100%', minHeight: 40, border: edits[block.n] !== undefined ? '1px solid var(--accent)' : undefined }}
                    readOnly={!pending}
                    disabled={finishing}
                    value={edits[block.n] ?? selected}
                    onChange={(e) => edit({ ...composition, edits: { ...edits, [block.n]: e.target.value } })}
                  />}
                </div>
              </div>
            );
          })}
        </div>
        <p className="faint pad">{draft.model?.provider === 'mock' ? t('review.mock_note') : t('review.model', { name: draft.model?.name })}</p>
      </div>
    </div>
  );
}

function ImagePromptReview({ workId, draft, onDone }: { workId: string; draft: any; onDone: () => void }) {
  // A range conversion (#150) changes one part: the one it names is taken, the rest stay as they are.
  const toast = useToast();
  const finish = useFinish(workId, onDone);
  const proposed = draft.candidates[0].design;
  const previous = draft.request?.previous_design;
  const focus: string | null = draft.request?.focus ?? null;
  const [useAppearance, setUseAppearance] = useState(focus === 'appearance' || !picked(previous?.appearance));
  const [keepOutfits, setKeepOutfits] = useState<string[]>(() =>
    Object.keys(proposed.outfits).filter((id) => focus !== `outfit:${id}` && previous?.outfits?.[id] && picked(previous.outfits[id])),
  );
  const shows = (key: string) => !focus || focus === key;
  const design = draft.status === 'applied' && draft.applied_design ? draft.applied_design : {
    ...proposed,
    appearance: useAppearance ? proposed.appearance : previous?.appearance ?? proposed.appearance,
    outfits: Object.fromEntries(Object.entries(proposed.outfits).map(([id, outfit]) => [id, keepOutfits.includes(id) ? previous?.outfits?.[id] ?? outfit : outfit])),
  };
  const pending = draft.status === 'pending';
  return (
    <div className="pad col">
      <div className="row">
        <strong className="grow">{t('review.image_title', { path: draft.target.path })}</strong>
        {pending && (
          <>
            <button
              onClick={async () => {
                await post(`/api/works/${workId}/drafts/${draft.id}/discard`);
                finish();
              }}
            >
              {t('review.discard')}
            </button>
            <button
              className="primary"
              onClick={async () => {
                try {
                  await post(`/api/works/${workId}/drafts/${draft.id}/apply`, { design });
                  toast({ text: t('review.image_applied') });
                  finish();
                } catch (err) {
                  toast({ text: err instanceof ApiError ? tm(err.msg) : String(err), tone: 'error' });
                }
              }}
            >
              {t('review.apply')}
            </button>
          </>
        )}
      </div>
      {previous && <p className="faint">{t('image.design.review_selection')}</p>}
      {shows('appearance') && (
        <>
          <div className="section-title">{t('image.appearance')}</div>
          {pending && previous?.appearance && <label><input type="checkbox" checked={useAppearance} onChange={(e) => setUseAppearance(e.target.checked)} /> {t('image.design.use_converted')}</label>}
          <div className="row" style={{ flexWrap: 'wrap', gap: 4 }}>
            {(design.appearance?.prompt ?? []).map((tag: string, i: number) => (
              <span key={i} className="chip">
                {tag}
              </span>
            ))}
          </div>
          <Sources source={design.appearance?.source} />
        </>
      )}
      {Object.entries(design.outfits).filter(([key]) => shows(`outfit:${key}`)).map(([key, outfit]: [string, any]) => (
        <div key={key}>
          <div className="section-title">
            {t('image.outfit')} {key} · {outfit.name}{' '}
            {pending && <span className="chip small">{previous?.outfits?.[key] ? t('image.review.update') : t('image.review.new')}</span>}
          </div>
          {pending && previous?.outfits?.[key] && <label><input type="checkbox" checked={!keepOutfits.includes(key)} onChange={(e) => setKeepOutfits((ids) => e.target.checked ? ids.filter((id) => id !== key) : [...ids, key])} /> {t('image.design.use_converted')}</label>}
          {Object.entries(outfit.slots).map(([slot, value]: [string, any]) => (
            <div key={slot} className="row">
              <span className="faint" style={{ width: 50 }}>
                {slot}
              </span>
              {(value.prompt ?? []).map((tag: string, i: number) => (
                <span key={i} className="chip">
                  {tag}
                </span>
              ))}
            </div>
          ))}
          <Sources source={outfit.source} />
        </div>
      ))}
      <p className="faint">{draft.model?.provider === 'mock' ? t('review.mock_note') : t('review.model', { name: draft.model?.name })}</p>
    </div>
  );
}

type SkeletonFile = { path: string; kind: string; id: string; keywords: string[]; body: string; exists: boolean };

// 04-authoring: 뼈대 검토 — pick files, adjust path and body, then create. Existing files are never overwritten.
function AuthoringReview({ workId, draft, onDone }: { workId: string; draft: any; onDone: () => void }) {
  const toast = useToast();
  const finish = useFinish(workId, onDone);
  const qc = useQueryClient();
  const [files, setFiles] = useState<SkeletonFile[]>(draft.candidates[0].files);
  const [chosen, setChosen] = useState<Set<number>>(() => new Set(files.flatMap((f, n) => (f.exists ? [] : [n]))));
  const [open, setOpen] = useState<number | null>(0);
  const [withRelations, setWithRelations] = useState(true);
  const relations: any[] = draft.candidates[0].relations ?? [];
  const pending = draft.status === 'pending';
  const update = (n: number, file: SkeletonFile) => setFiles(files.map((f, i) => (i === n ? file : f)));

  async function create() {
    try {
      const result = await post(`/api/works/${workId}/drafts/${draft.id}/apply`, {
        files: files.filter((_, n) => chosen.has(n)),
        relations: withRelations ? relations : [],
      });
      toast({ text: t('authoring.created', { n: result.created.length, skipped: result.skipped.length }) });
      qc.invalidateQueries({ queryKey: ['relations', workId] });
      finish();
    } catch (err) {
      toast({ text: err instanceof ApiError ? tm(err.msg) : String(err), tone: 'error' });
    }
  }

  return (
    <div className="pad col">
      <div className="row">
        <strong className="grow">{t('authoring.review_title', { scale: t(`scale.${draft.target.scale}`) })}</strong>
        {pending && (
          <>
            <button
              onClick={async () => {
                await post(`/api/works/${workId}/drafts/${draft.id}/discard`);
                finish();
              }}
            >
              {t('review.discard')}
            </button>
            <button className="primary" disabled={chosen.size === 0 && !withRelations} onClick={create}>
              {t('authoring.create', { n: chosen.size })}
            </button>
          </>
        )}
      </div>
      <p className="faint">{draft.model?.provider === 'mock' ? t('authoring.mock_note') : t('review.model', { name: draft.model?.name })}</p>
      <div className="skeleton">
        <div className="skeleton-list">
          {files.map((file, n) => (
            <div key={n} className={`list-row${open === n ? ' sel' : ''}`} onClick={() => setOpen(n)}>
              <input
                type="checkbox"
                checked={chosen.has(n)}
                aria-label={file.path}
                disabled={file.exists || !pending}
                onClick={(e) => e.stopPropagation()}
                onChange={(e) => {
                  const next = new Set(chosen);
                  if (e.target.checked) next.add(n);
                  else next.delete(n);
                  setChosen(next);
                }}
              />
              <button type="button" className="grow file-name" aria-current={open === n || undefined}
                onClick={(event) => { event.stopPropagation(); setOpen(n); }}>{file.path}</button>
              <span className="faint">
                {t(`kind.${file.kind}`)} {file.id}
              </span>
              {file.exists && <span className="chip">{t('authoring.exists')}</span>}
            </div>
          ))}
          <label className="list-row">
            <input type="checkbox" checked={withRelations} disabled={!pending || relations.length === 0} onChange={(e) => setWithRelations(e.target.checked)} />
            <span className="grow">{t('authoring.relations', { n: relations.length })}</span>
          </label>
        </div>
        {open !== null && files[open] && (
          <div className="col skeleton-detail">
            <label className="col" style={{ gap: 2 }}>
              <span className="muted">{t('authoring.path')}</span>
              <input value={files[open].path} disabled={!pending} onChange={(e) => update(open, { ...files[open], path: e.target.value })} />
            </label>
            {files[open].keywords.length > 0 && (
              <div className="faint">
                {t('form.keywords')}: {files[open].keywords.join(', ')}
              </div>
            )}
            <textarea
              className="mono grow"
              rows={16}
              value={files[open].body}
              disabled={!pending}
              onChange={(e) => update(open, { ...files[open], body: e.target.value })}
            />
          </div>
        )}
      </div>
    </div>
  );
}
