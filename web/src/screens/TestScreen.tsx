import { useQuery } from '@tanstack/react-query';
import { useLayoutEffect, useRef, useState } from 'react';
import { get, post, put } from '../api';
import { applyEvent, postStream, streamErrorText, useStreamOwner } from '../lib/stream';
import { TestSetsDialog, type TestSet } from '../components/TestSets';
import { startText as loadStart } from '../lib/testRuns';
import { t } from '../i18n';
import JsxPreview from '../components/JsxPreview';
import MessageMarkdown from '../components/MessageMarkdown';
import PersonaDialog, { usePersona } from '../components/PersonaDialog';
import RunLlmSelector, { type LlmOverride } from '../components/RunLlmSelector';
import type { TreeEntry, WorkInfo } from '../types';
import { replyNotes, splitReply, type ResponseRule } from '../lib/componentCalls';
import { replayInputs } from '../lib/replay';

type Context = {
  main: string | null;
  picked: { path: string; name: string; reason: string; keyword: string | null; size: number }[];
  skipped: { path: string; name: string; why: string }[];
  lorebook: { path: string; id: string | null; name: string; kind: string }[];
  components: { path: string; id: string | null; name: string }[];
  system: string;
  system_size: number;
};
type Turn = {
  role: 'user' | 'assistant';
  text: string;
  context?: Context;
  start?: boolean;
  thinking?: number;
  waiting?: string;
  error?: string;
  stopped?: boolean;
};
type Preview =
  | { status: 'loading' }
  | { status: 'ready'; context: Context }
  | { status: 'error'; message: string };

function flatten(entries: TreeEntry[]): TreeEntry[] {
  return entries.flatMap((e) => (e.type === 'folder' ? flatten(e.children ?? []) : [e]));
}

function chatInput(message: string, turns: Turn[], persona: TestSet['persona']) {
  return { message, history: turns.map(({ role, text }) => ({ role, text })), persona };
}

export default function TestScreen({ workId, active, openItem }: { workId: string; active: boolean; openItem: (path: string) => void }) {
  const info = useQuery<WorkInfo>({ queryKey: ['work', workId], queryFn: () => get(`/api/works/${workId}`) });
  const tree = useQuery<TreeEntry[]>({ queryKey: ['tree', workId], queryFn: () => get(`/api/works/${workId}/tree`) });
  const starts = flatten(tree.data ?? []).filter((e) => e.kind === 'start' && e.enabled !== false);
  const [slide, setSlide] = useState(0);
  const startEntry = slide < starts.length ? starts[slide] : null;
  const startItem = useQuery({
    queryKey: ['item', workId, startEntry?.path],
    queryFn: () => get(`/api/works/${workId}/file?path=${encodeURIComponent(startEntry!.path)}`),
    enabled: !!startEntry,
  });
  const personas = usePersona(workId);
  const persona = personas.persona;
  const [personaOpen, setPersonaOpen] = useState(false);
  const [setsOpen, setSetsOpen] = useState(false);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [previousInputs, setPreviousInputs] = useState<string[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  // Leaving the test screen stops the answer on its way and any resend still to come.
  const owner = useStreamOwner([]);
  const [llm, setLlm] = useState<LlmOverride | undefined>();
  const [selected, setSelected] = useState<number | null>(null);
  const [rawShown, setRawShown] = useState<Set<number>>(new Set());
  const log = useRef<HTMLDivElement>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const previewRevision = useRef(0);

  const started = turns.some((turn) => turn.role === 'user');
  const userName = persona?.name || '사용자';
  const startText = startEntry && startItem.data ? startItem.data.body.trim().replaceAll('{{user}}', userName) : null;
  // Before the first message the start situation is the bot's first turn; it follows the slide.
  const shown: Turn[] = started ? turns : startText ? [{ role: 'assistant', text: startText, start: true }] : [];
  const openingReady = started || (tree.isSuccess && (!startEntry || startItem.isSuccess));
  const canSend = active && !busy && !!input.trim() && openingReady;
  const chatPersona = persona ? { name: persona.name, description: persona.description } : null;

  // The test screen remains mounted under the editor. Clear the preview before painting new input or returning to it.
  useLayoutEffect(() => {
    setPreview(null);
    return () => { previewRevision.current += 1; };
  }, [active, workId, input, turns, startEntry?.path, startText, persona, busy, tree.dataUpdatedAt, info.dataUpdatedAt]);

  function closePreview() {
    previewRevision.current += 1;
    setPreview(null);
  }

  async function previewInput() {
    if (!canSend || preview?.status === 'loading') return;
    const revision = ++previewRevision.current;
    setPreview({ status: 'loading' });
    try {
      const result = await post<Context>(`/api/works/${workId}/chat/preview`, chatInput(input.trim(), shown, chatPersona));
      if (revision === previewRevision.current) setPreview({ status: 'ready', context: result });
    } catch (err) {
      if (revision === previewRevision.current) setPreview({ status: 'error', message: streamErrorText(err) });
    }
  }

  const lastWithContext = [...shown.keys()].reverse().find((n) => shown[n].context);
  const focus = selected !== null && shown[selected]?.context ? selected : lastWithContext;
  const context = focus !== undefined ? shown[focus].context : undefined;
  const components = (context ?? shown.find((x) => x.context)?.context)?.components ?? flatten(tree.data ?? [])
    .filter((entry) => entry.kind === 'jsx' && entry.enabled !== false)
    .map((entry) => ({ path: entry.path, id: entry.id ?? null, name: entry.name.replace(/\.jsx$/i, '') }));
  const componentNames = components.map((c) => c.name);
  const rules = info.data?.effective.values.jsx ?? {};

  async function sendOne(message: string, history: Turn[], who: TestSet['persona'] = chatPersona) {
    let reply: Turn = { role: 'assistant', text: '' };
    setTurns([...history, { role: 'user', text: message }, reply]);
    const controller = owner.begin();
    try {
      await postStream(`/api/works/${workId}/chat/send`, { ...chatInput(message, history, who), llm }, controller.signal, (event) => {
        reply = applyEvent(reply, event);
        setTurns([...history, { role: 'user', text: message }, reply]);
        log.current?.scrollTo(0, log.current.scrollHeight);
      });
    } catch (err) {
      if (controller.signal.aborted) reply = { ...reply, stopped: true };
      else reply = { ...reply, error: streamErrorText(err) };
    } finally {
      owner.finish(controller);
    }
    reply = { ...reply, text: reply.text.trimEnd(), thinking: undefined, waiting: undefined };
    const next = [...history, { role: 'user' as const, text: message }, reply];
    setTurns(next);
    setSelected(null);
    return next;
  }

  async function send() {
    const message = input.trim();
    if (!canSend) return;
    setInput('');
    setBusy(true);
    try {
      await sendOne(message, shown);
    } finally {
      setBusy(false);
    }
  }

  function reset() {
    const mine = turns.filter((x) => x.role === 'user').map((x) => x.text);
    if (mine.length) setPreviousInputs(mine);
    setTurns([]);
    setSelected(null);
    setRawShown(new Set());
  }

  async function replay() {
    if (!active || busy || !openingReady || !previousInputs.length) return;
    setBusy(true);
    try {
      const history: Turn[] = startText ? [{ role: 'assistant', text: startText, start: true }] : [];
      await replayInputs(previousInputs, history, sendOne, owner.gone);
    } finally {
      setBusy(false);
    }
  }

  // Run a saved test set (#50): a fresh conversation from its start situation and persona, every input in turn, each
  // answer written to the run record as it comes. Stopping, an error or leaving the screen ends it there.
  async function runSet(set: TestSet) {
    if (busy) return;
    if (!confirm(t('tests.run_confirm', { n: set.inputs.length, name: set.name }))) return;
    let opening: string | null;
    try {
      opening = await loadStart((path) => get<{ body: string }>(`/api/works/${workId}/file?path=${encodeURIComponent(path)}`), set.start, set.persona?.name || '사용자');
    } catch {
      alert(t('tests.start_missing', { path: set.start ?? '' }));
      return;
    }
    setSetsOpen(false);
    reset();
    setBusy(true);
    const recorded: { input: string; reply: string; error?: string }[] = [];
    let status: 'done' | 'stopped' | 'error' = 'done';
    let runId: string | null = null;
    try {
      const run = await post<{ id: string }>(`/api/works/${workId}/tests/runs`, { set_id: set.id, llm });
      runId = run.id;
      let history: Turn[] = opening ? [{ role: 'assistant', text: opening, start: true }] : [];
      setTurns(history);
      for (const input of set.inputs) {
        if (owner.gone()) {
          status = 'stopped';
          break;
        }
        history = await sendOne(input, history, set.persona);
        const last = history[history.length - 1];
        recorded.push({ input, reply: last.text, ...(last.error ? { error: last.error } : {}) });
        await put(`/api/works/${workId}/tests/runs/${run.id}`, { turns: recorded, status: 'running' });
        if (last.stopped || last.error) {
          status = last.stopped ? 'stopped' : 'error';
          break;
        }
      }
    } catch {
      status = 'error';
    } finally {
      if (runId) await put(`/api/works/${workId}/tests/runs/${runId}`, { turns: recorded, status }).catch(() => undefined);
      setBusy(false);
    }
  }

  // Calls inside code or in a form the rule cannot read are written in the reply but not drawn; say which.
  const focusText = focus !== undefined ? shown[focus].text.replace(/```[\s\S]*?(?:```|$)|`[^`\n]+`/g, ' ') : '';
  const called = new Set(splitReply(focusText, componentNames, rules.response).flatMap((s) => ('component' in s ? [s.component] : [])));
  const notes = focus !== undefined ? replyNotes(shown[focus].text, componentNames, rules.response) : { fenced: [], unreadable: [] };
  const loaded = preview ? (preview.status === 'ready' ? preview.context : undefined) : context;
  const picked = new Map(loaded?.picked.map((p) => [p.path, p]) ?? []);

  return (
    <div className="test-screen">
      <div className="test-bar">
        <strong>{t('test.title')}</strong>
        <RunLlmSelector task="chat_test" value={llm} onChange={setLlm} disabled={busy} />
        <button onClick={() => setPersonaOpen(true)} disabled={!personas.list} title={persona?.description || t('persona.none_hint')}>
          {t('persona.button', { name: persona ? persona.name || t('persona.unnamed') : t('persona.none') })} ▾
        </button>
        <button onClick={reset} disabled={busy}>
          {t('chat.new')}
        </button>
        <button onClick={replay} disabled={busy || started || !openingReady || !previousInputs.length} title={t('test.replay_hint')}>
          {t('test.replay', { n: previousInputs.length })}
        </button>
        <button onClick={() => setSetsOpen(true)} disabled={busy} title={t('tests.about')}>
          {t('tests.button')}
        </button>
      </div>
      {setsOpen && (
        <TestSetsDialog
          workId={workId}
          current={{
            start: startEntry?.path ?? null,
            persona: persona ? { name: persona.name, description: persona.description } : null,
            inputs: (started ? turns : []).filter((x) => x.role === 'user').map((x) => x.text).concat(started ? [] : previousInputs),
          }}
          onRun={runSet}
          onClose={() => setSetsOpen(false)}
        />
      )}
      {personaOpen && personas.list && (
        <PersonaDialog list={personas.list} selectedId={personas.selectedId} onChoose={personas.choose} onClose={() => setPersonaOpen(false)} />
      )}
      <div className="test-body">
        <div className="test-chat">
          <div className={`start-slider${started ? ' locked' : ''}`}>
            <button className="ghost" disabled={started || slide === 0} onClick={() => setSlide(slide - 1)}>
              ‹
            </button>
            <div className="grow">
              <div className="faint">
                {t('test.start')} {starts.length ? `${Math.min(slide + 1, starts.length + 1)}/${starts.length + 1}` : ''} ·{' '}
                {startEntry ? startEntry.name : t('test.no_start')}
                {started && ` · ${t('test.start_locked')}`}
              </div>
              {!started && (tree.isError || startItem.isError) && (
                <div className="row wrap">
                  <span role="alert" className="error-text">{t('test.opening_load_failed')}</span>
                  <button type="button" onClick={() => void (tree.isError ? tree.refetch() : startItem.refetch())}>
                    {t('common.retry')}
                  </button>
                </div>
              )}
            </div>
            <button className="ghost" disabled={started || slide >= starts.length} onClick={() => setSlide(slide + 1)}>
              ›
            </button>
          </div>
          <div className="chat-log" ref={log}>
            {shown.length === 0 && <div className="empty">{t('chat.empty')}</div>}
            {shown.map((turn, n) => (
              <div
                key={n}
                className={`msg ${turn.role === 'user' ? 'user' : 'bot'}${n === focus ? ' focus' : ''}`}
                onClick={() => {
                  if (!turn.context) return;
                  closePreview();
                  setSelected(n);
                }}
              >
                {turn.start && <div className="faint" style={{ fontSize: 11 }}>{t('test.start')}</div>}
                {turn.role === 'assistant' && !turn.text && turn.thinking !== undefined && (
                  <span className="faint">{t('test.thinking', { n: turn.thinking.toLocaleString() })}</span>
                )}
                {turn.role === 'assistant' && !turn.text && turn.thinking === undefined && !turn.error && !turn.stopped && busy && n === shown.length - 1 && (
                  <span className="faint">{turn.waiting ? t('test.waiting_gpu', { name: turn.waiting }) : t('test.waiting')}</span>
                )}
                {turn.role === 'assistant' && !rawShown.has(n) ? <Reply text={turn.text} workId={workId} components={components} rules={rules} /> : turn.text}
                {turn.error && <div className="error-text">{turn.error}</div>}
                {turn.stopped && <div className="faint">{t('test.stopped')}</div>}
                {turn.role === 'assistant' && turn.text && (
                  <div className="ctx-line">
                    <a
                      href="#"
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        const next = new Set(rawShown);
                        if (next.has(n)) next.delete(n);
                        else next.add(n);
                        setRawShown(next);
                      }}
                    >
                      {rawShown.has(n) ? t('test.rendered') : t('test.raw')}
                    </a>
                  </div>
                )}
              </div>
            ))}
          </div>
          <div className="row wrap">
            <textarea
              className="grow"
              rows={2}
              value={input}
              placeholder={t('chat.input')}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  send();
                }
              }}
            />
            <button type="button" onClick={previewInput} disabled={!canSend || preview?.status === 'loading'}>
              {t('test.preview')}
            </button>
            {busy ? (
              <button onClick={owner.stop}>{t('test.stop')}</button>
            ) : (
              <button className="primary" onClick={send} disabled={!canSend}>
                {t('chat.send')}
              </button>
            )}
          </div>
        </div>
        <div className="test-side">
          <div className="section-title row">
            <span className="grow">{t(preview ? 'test.preview_title' : 'test.loaded')}</span>
            {preview && <button type="button" className="ghost small" onClick={closePreview}>{t('common.close')}</button>}
          </div>
          {preview?.status === 'loading' && <p className="faint" role="status">{t('test.preview_loading')}</p>}
          {preview?.status === 'error' && <p className="error-text" role="alert">{preview.message}</p>}
          {!preview && !loaded && <div className="faint">{t('test.loaded_empty')}</div>}
          {loaded && (
            <>
              <div className="load-row on">
                ● <span className="grow">{t('kind.main')}</span>
                {loaded.main ? (
                  <a href="#" onClick={(e) => (e.preventDefault(), openItem(loaded.main!))}>
                    {loaded.main}
                  </a>
                ) : (
                  <span className="error-text">{t('test.no_main')}</span>
                )}
                <span className="faint">{t('test.always')}</span>
              </div>
              <div className="section-title">{t('kind.lorebook')}</div>
              {loaded.lorebook.map((item) => {
                const hit = picked.get(item.path);
                const skip = loaded.skipped.find((s) => s.path === item.path);
                return (
                  <div key={item.path} className={`load-row${hit ? ' on' : ''}`}>
                    {hit ? '●' : '○'}{' '}
                    <a href="#" className="grow" onClick={(e) => (e.preventDefault(), openItem(item.path))}>
                      {item.name}
                    </a>
                    <span className="faint">
                      {hit
                        ? hit.reason === 'always'
                          ? t('test.always')
                          : t('test.keyword', { k: hit.keyword })
                        : skip
                          ? t(`chat.skip.${skip.why}`)
                          : t('test.not_this_turn')}
                    </span>
                  </div>
                );
              })}
              {loaded.lorebook.length === 0 && <div className="faint">{t('chat.no_lore')}</div>}
              {!preview && (
                <>
                  <div className="section-title">JSX</div>
                  {loaded.components.map((c) => (
                    <div key={c.path} className={`load-row${called.has(c.name) ? ' on' : ''}`}>
                      {called.has(c.name) ? '◆' : '◇'}{' '}
                      <a href="#" className="grow" onClick={(e) => (e.preventDefault(), openItem(c.path))}>
                        {c.name}
                      </a>
                      <span className={called.has(c.name) ? 'faint' : notes.fenced.includes(c.name) || notes.unreadable.includes(c.name) ? 'warn-text' : 'faint'}>
                        {called.has(c.name)
                          ? t('test.called')
                          : notes.fenced.includes(c.name)
                            ? t('test.called_in_code')
                            : notes.unreadable.includes(c.name)
                              ? t('test.called_unreadable')
                              : t('test.not_called')}
                      </span>
                    </div>
                  ))}
                  {loaded.components.length === 0 && <div className="faint">{t('test.no_jsx')}</div>}
                </>
              )}
              <div className="faint" style={{ marginTop: 8 }}>
                {t(preview ? 'test.preview_size' : 'test.size', { size: loaded.system_size, n: loaded.picked.length })}
              </div>
              <p className="faint">{t('test.platform_note')}</p>
              <details>
                <summary>{t('chat.raw')}</summary>
                <pre className="mono" style={{ whiteSpace: 'pre-wrap', fontSize: 11 }}>
                  {loaded.system}
                </pre>
              </details>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

type Rules = { hooks?: string[]; globals?: { name: string; stub?: string }[]; response?: ResponseRule };

function Reply({ text, workId, components, rules }: { text: string; workId: string; components: Context['components']; rules: Rules }) {
  const names = components.map((c) => c.name);
  const notes = replyNotes(text, names, rules.response);
  return (
    <>
      <MessageMarkdown text={text} component={(raw) => {
        const segments = splitReply(raw.trim(), names, rules.response);
        if (!segments.some((segment) => 'component' in segment)) return null;
        return segments.map((segment, index) => 'component' in segment
          ? <ComponentCall key={index} workId={workId} path={components.find((c) => c.name === segment.component)!.path} name={segment.component} props={segment.attrs} rules={rules} />
          : <span key={index}>{segment.text}</span>);
      }} />
      {notes.fenced.length > 0 && <div className="warn-text small">{t('test.note_fenced', { names: notes.fenced.join(', ') })}</div>}
      {notes.unreadable.length > 0 && <div className="warn-text small">{t('test.note_unreadable', { names: notes.unreadable.join(', ') })}</div>}
    </>
  );
}

// A component call inside a reply, drawn with the work's current source in the sandboxed preview.
function ComponentCall({ workId, path, name, props, rules }: { workId: string; path: string; name: string; props: unknown; rules: Rules }) {
  const item = useQuery<{ body: string }>({
    queryKey: ['item', workId, path],
    queryFn: () => get(`/api/works/${workId}/file?path=${encodeURIComponent(path)}`),
  });
  if (!item.data) return null;
  return (
    <div className="component-call">
      <JsxPreview code={item.data.body} name={name} props={props} hooks={rules.hooks ?? []} globals={rules.globals ?? []} theme="inline" autoHeight />
    </div>
  );
}
