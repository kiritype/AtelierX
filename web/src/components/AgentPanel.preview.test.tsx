// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { expect, it, vi } from 'vitest';
import { post } from '../api';
import { t } from '../i18n';
import AgentPanel from './AgentPanel';

vi.mock('../api', async original => ({ ...await original<typeof import('../api')>(), post: vi.fn() }));
vi.mock('./Toasts', () => ({ useToast: () => vi.fn() }));
vi.mock('./RunLlmSelector', () => ({ default: () => null }));

it.each(['input', 'attachment', 'conversation'])('keeps only the latest preview after changing %s', async change => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.useFakeTimers();
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const qc = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } });
  const sessions = ['a', 'b'].map(id => ({ id, mode: 'edit', title: id, scope: { kind: 'work' }, turns: [] }));
  qc.setQueryData(['agent-modes', 'w'], []);
  qc.setQueryData(['agent-sessions', 'w'], sessions);
  for (const session of sessions) qc.setQueryData(['agent-session', 'w', session.id], session);
  localStorage.setItem('atelierx-agent-session-w', 'a');
  const summary = (files: number) => ({ files, tokens: 50, budget: 100, omitted: [], history_dropped: 0 });
  const latest = t('agent.budget', summary(3));
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  vi.mocked(post).mockReset().mockImplementationOnce(async () => {
    await pending;
    if (change === 'attachment') throw new Error('late failure');
    return summary(1);
  }).mockResolvedValue(summary(3));
  try {
    await act(async () => root.render(<QueryClientProvider client={qc}>
      <AgentPanel workId="w" activePath="one.md" openDraft={() => {}} attach={null} onAttached={() => {}} />
    </QueryClientProvider>));
    await act(async () => vi.advanceTimersByTimeAsync(400));
    expect(post).toHaveBeenCalledTimes(1);
    await act(async () => {
      if (change === 'input') {
        const area = host.querySelector('textarea')!;
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(area, 'new input');
        area.dispatchEvent(new Event('input', { bubbles: true }));
      } else if (change === 'attachment') {
        host.querySelector<HTMLButtonElement>('.agent-input button[title]')!.click();
      } else {
        const select = host.querySelector('select')!;
        select.value = 'b';
        select.dispatchEvent(new Event('change', { bubbles: true }));
      }
    });
    await act(async () => vi.advanceTimersByTimeAsync(400));
    expect(post).toHaveBeenCalledTimes(2);
    expect(host.textContent).toContain(latest);
    await act(async () => release());
    expect(host.textContent).toContain(latest);
  } finally {
    await act(async () => root.unmount());
    qc.clear();
    host.remove();
    localStorage.removeItem('atelierx-agent-session-w');
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});
