/// <reference types="node" />
// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import ImageLora from './ImageLora';

vi.mock('../../api', async original => ({ ...await original<typeof import('../../api')>(), get: vi.fn(async () => null) }));

it('moves the current character highlight when switching between LoRA datasets', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const qc = new QueryClient({ defaultOptions: { queries: { enabled: false } } });
  qc.setQueryData(['image-designs', 'work'], ['A', 'B'].map(id => ({ id, name: id, has_design: true, outfits: [] })));
  const style = document.createElement('style');
  style.textContent = readFileSync('src/styles.css', 'utf8');
  const host = document.createElement('div');
  document.head.append(style);
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<QueryClientProvider client={qc}><ImageLora workId="work" /></QueryClientProvider>));
    const [first, second] = host.querySelectorAll<HTMLButtonElement>('.lora-chars .tree-link');
    const current = () => [...host.querySelectorAll('.lora-chars [aria-current="location"]')];
    expect(current()).toEqual([first]);
    expect(getComputedStyle(first).backgroundColor).not.toBe(getComputedStyle(second).backgroundColor);
    await act(async () => second.click());
    expect(current()).toEqual([second]);
    expect(getComputedStyle(second).boxShadow).toContain('inset');
    expect(getComputedStyle(first).boxShadow).not.toContain('inset');
  } finally {
    await act(async () => root.unmount());
    qc.clear();
    host.remove();
    style.remove();
    vi.unstubAllGlobals();
  }
});
