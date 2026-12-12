// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { get, post } from '../api';
import { t } from '../i18n';
import { postStream } from '../lib/stream';
import AgentPanel from './AgentPanel';

vi.mock('../api', async (original) => ({ ...await original<typeof import('../api')>(), get: vi.fn(), post: vi.fn(async () => null) }));
vi.mock('../lib/stream', async (original) => ({ ...await original<typeof import('../lib/stream')>(), postStream: vi.fn() }));
vi.mock('./RunLlmSelector', () => ({ default: () => null }));

const host = document.createElement('div');
const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
let root: ReturnType<typeof createRoot>;
const input = () => host.querySelector('textarea')!;
const attached = () => host.querySelector('.agent-input .chip')?.textContent;
const button = (label: string) => [...host.querySelectorAll('button')].find(b => b.textContent?.includes(label))!;
const click = (label: string) => act(async () => button(label).click());

async function type(text: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(input(), text);
    input().dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function choose(id: string) {
  await act(async () => {
    const select = host.querySelector('select')!;
    select.value = id;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  localStorage.setItem('atelierx-agent-session-demo', 'a');
  document.body.append(host);
  root = createRoot(host);
  const sessions = ['a', 'b'].map(id => ({ id, title: id, mode: 'idea', turns: [], scope: { kind: 'work' } }));
  qc.setQueryData(['agent-modes', 'demo'], []);
  qc.setQueryData(['agent-sessions', 'demo'], sessions);
  sessions.forEach(session => qc.setQueryData(['agent-session', 'demo', session.id], session));
  vi.mocked(get).mockImplementation(async url => url.endsWith('/sessions') ? sessions : sessions[0]);
  await act(async () => root.render(<QueryClientProvider client={qc}>
    <AgentPanel workId="demo" activePath="next.md" attach={{ path: 'first.md', from: 1, to: 2, text: 'lines' }}
      onAttached={vi.fn()} openDraft={vi.fn()} />
  </QueryClientProvider>));
  await type('first question');
});

afterEach(async () => {
  await act(async () => root.unmount());
  localStorage.clear();
  host.remove();
  qc.clear();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

it('previews omitted bodies by full path and counts dropped messages only when present', async () => {
  vi.useFakeTimers();
  const omitted = ['one/file.md', 'two/file.md', 'very-long/'.repeat(16) + 'file.md'];
  const summary = { tokens: 450, budget: 500, files: 1 };
  vi.mocked(post)
    .mockResolvedValueOnce({ ...summary, omitted, history_dropped: 3 })
    .mockResolvedValueOnce({ ...summary, omitted: [], history_dropped: 0 })
    .mockRejectedValueOnce(new Error('offline'));
  try {
    await type('check');
    await act(async () => vi.advanceTimersByTimeAsync(400));
    const details = host.querySelector<HTMLDetailsElement>('.agent-omitted')!;
    expect(details.querySelector('summary')?.textContent).toBe(t('agent.omitted', { n: 3 }));
    await act(async () => details.querySelector('summary')!.click());
    const list = details.querySelector('ul')!;
    list.focus();
    expect(document.activeElement).toBe(list);
    expect([...list.children].map(item => item.textContent)).toEqual(omitted);
    expect(host.textContent).toContain(t('agent.history_dropped', { n: 3 }));
    await click(t('agent.attach_file'));
    await act(async () => vi.advanceTimersByTimeAsync(400));
    expect(host.querySelector('.agent-omitted')).toBeNull();
    expect(host.querySelector('.agent-input .warn-text')).toBeNull();
    expect(host.textContent).toContain(t('agent.budget', summary));
    await choose('b');
    await act(async () => vi.advanceTimersByTimeAsync(400));
    expect(host.textContent).not.toContain(t('agent.budget', summary));
  } finally {
    vi.useRealTimers();
  }
});

it.each([[true, true], [true, false], [false, true], [false, false]])(
  'preserves the next text (%s) and attachment (%s) when a previous send fails',
  async (text, file) => {
    let fail!: () => void;
    vi.mocked(postStream).mockImplementationOnce(() => new Promise((_, reject) => { fail = () => reject(new Error('503')); }));
    await click(t('agent.send'));
    if (text) await type('next question');
    if (file) await click(t('agent.attach_file'));
    await act(async () => fail());
    if (text || file) {
      const checkNext = () => {
        expect(input().value).toBe(text ? 'next question' : '');
        expect(attached()).toBe(file ? 'next.md×' : undefined);
      };
      checkNext();
      await choose('b');
      expect(input().value).toBe('');
      expect(attached()).toBeUndefined();
      expect(host.textContent).not.toContain('first question');
      await choose('a');
      checkNext();
      await click(t('agent.load_draft'));
      expect(input().value).toBe('first question');
      expect(attached()).toContain('first.md:1-2');
      await click(t('agent.load_draft'));
      checkNext();
    } else {
      expect(input().value).toBe('first question');
      expect(attached()).toContain('first.md:1-2');
      expect(button(t('agent.load_draft'))).toBeUndefined();
    }
    expect(postStream).toHaveBeenCalledOnce();
  },
);

it.each([true, false])('does not recover a sent or stopped request (stopped %s)', async stopped => {
  let finish!: () => void;
  vi.mocked(postStream).mockImplementationOnce((_url, _body, signal) => new Promise((resolve, reject) => {
    finish = resolve;
    signal.addEventListener('abort', () => reject(new Error('stopped')));
  }));
  await click(t('agent.send'));
  await type('keep');
  if (stopped) await click(t('test.stop'));
  else await act(async () => finish());
  expect(input().value).toBe('keep');
  expect(button(t('agent.load_draft'))).toBeUndefined();
  expect(postStream).toHaveBeenCalledOnce();
});
