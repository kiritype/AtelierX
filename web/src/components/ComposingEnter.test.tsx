// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { get } from '../api';
import Panels from './Panels';
import QuickOpen from './QuickOpen';
import { ChipsInput } from './ui';

vi.mock('../api', async (original) => ({ ...await original<typeof import('../api')>(), get: vi.fn() }));

let root: Root;
let host: HTMLDivElement;
let client: QueryClient;
let input: HTMLInputElement;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.clearAllMocks();
  vi.mocked(get).mockResolvedValue([]);
  client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  client.clear();
  host.remove();
  vi.unstubAllGlobals();
});

async function type(text: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function press(key: string, isComposing = false) {
  const event = new KeyboardEvent('keydown', { key, isComposing, bubbles: true, cancelable: true });
  await act(async () => { input.dispatchEvent(event); });
  return event;
}

async function compose(component: ReactNode) {
  await act(async () => root.render(<QueryClientProvider client={client}>{component}</QueryClientProvider>));
  input = host.querySelector('input')!;
  input.focus();
  await type('도서과');
  expect((await press('Enter', true)).defaultPrevented).toBe(false);
  expect(input.value).toBe('도서과');
  expect(document.activeElement).toBe(input);
  await type('도서관');
}

it('commits a chip once with the final syllable and keeps plain Enter for English', async () => {
  const change = vi.fn();
  await compose(<ChipsInput values={[]} onChange={change} />);
  expect(change).not.toHaveBeenCalled();
  await press('Enter');
  expect(change).toHaveBeenCalledExactlyOnceWith(['도서관']);
  expect(input.value).toBe('');
  await type('library');
  await press('Enter');
  expect(change).toHaveBeenLastCalledWith(['library']);
  expect(change).toHaveBeenCalledTimes(2);
});

it('does not open or dismiss quick open while composing and keeps arrow navigation', async () => {
  const open = vi.fn();
  const close = vi.fn();
  client.setQueryData(['tree', 'work'], ['도서과.md', '도서관1.md', '도서관2.md'].map((path) => ({ path, type: 'item' })));
  await compose(<QuickOpen workId="work" onOpen={open} onClose={close} />);
  expect(open).not.toHaveBeenCalled();
  expect(close).not.toHaveBeenCalled();
  await press('ArrowDown');
  await press('Enter');
  expect(open).toHaveBeenCalledExactlyOnceWith('도서관2.md');
  expect(close).toHaveBeenCalledTimes(1);
});

it('submits only the completed search query', async () => {
  await compose(<Panels panel="search" workId="work" activePath={null} open={vi.fn()} closeKey={vi.fn()} renamePath={vi.fn()}
    info={{ name: 'Test', doc: { id: 'W001' }, presets: [], effective: { linked: [], sources: {}, values: {} } }} />);
  expect(get).not.toHaveBeenCalled();
  await press('Enter');
  expect(get).toHaveBeenCalledExactlyOnceWith('/api/works/work/search?q=' + encodeURIComponent('도서관'));
});
