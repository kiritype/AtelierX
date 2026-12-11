/// <reference types="node" />
// @vitest-environment happy-dom
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import CharacterOutfitTable from './CharacterOutfitTable';
import GenerationInfo from './GenerationInfo';

it('keeps sticky outfit headings and allows long metadata values to wrap independently', () => {
  const style = document.createElement('style');
  style.textContent = readFileSync('src/styles.css', 'utf8');
  const host = document.createElement('div');
  const model = 'long-model-name'.repeat(12);
  host.innerHTML = renderToStaticMarkup(<>
    <CharacterOutfitTable characters={[{ id: 'C1', name: 'Character', path: 'a', has_design: true,
      outfits: [{ id: 'A', name: 'Outfit', code: '001' }] }]} value={{}} onChange={() => {}} openItem={() => {}} />
    <GenerationInfo g={{ generator: 'comfyui', format: 'png', evidence: [], positive: '', negative: '',
      settings: { model: { name: model } }, other_nodes: [], notes: [] }} swapped={false} onSwap={() => {}} />
  </>);
  document.head.append(style);
  document.body.append(host);
  try {
    const [outfits, metadata] = host.querySelectorAll('table');
    const column = getComputedStyle(outfits.querySelector('thead th:last-child')!);
    expect(column.position).toBe('sticky');
    expect(column.textAlign).toBe('center');
    expect(getComputedStyle(outfits).borderCollapse).toBe('separate');
    expect(getComputedStyle(outfits.querySelector('tbody th')!).position).toBe('sticky');
    const cell = metadata.querySelector('td.mono')!;
    expect(cell.textContent).toBe(model);
    expect(getComputedStyle(cell).whiteSpace).not.toBe('nowrap');
    expect(getComputedStyle(cell).overflowWrap).toBe('anywhere');
    expect(getComputedStyle(cell).cursor).toBe('copy');
  } finally {
    host.remove();
    style.remove();
  }
});
