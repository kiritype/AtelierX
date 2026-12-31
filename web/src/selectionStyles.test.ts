/// <reference types="node" />
// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { DESIGN_STYLES } from './types';

it.each(DESIGN_STYLES.flatMap(style => ['light', 'dark'].map(theme => [theme, style])))('distinguishes the current row from checked gallery tiles in %s mode (%s)', (theme, style) => {
  const sheet = document.createElement('style');
  sheet.textContent = readFileSync('src/styles.css', 'utf8');
  const host = document.createElement('div');
  host.innerHTML = `
    <div class="tree-row sel" role="treeitem" aria-selected="true">File</div>
    <div class="skeleton-list"><div class="list-row sel">Draft</div></div>
    <div class="persona-list"><button class="list-row on">Persona</button></div>
    <div class="image-lib-list"><div class="list-row sel">Scene</div></div>
    <div class="gallery-cell"><input type="checkbox" checked /><span class="gallery-caption">Image</span></div>`;
  const root = document.documentElement;
  const before = root.dataset.theme;
  const beforeStyle = root.dataset.designStyle;
  root.dataset.designStyle = style;
  root.dataset.theme = theme;
  document.head.append(sheet);
  document.body.append(host);
  try {
    const current = getComputedStyle(host.querySelector('.tree-row')!);
    for (const row of host.querySelectorAll('.tree-row, .list-row')) {
      expect(getComputedStyle(row).boxShadow, row.textContent!).toContain('inset');
      expect(getComputedStyle(row).backgroundColor).toBe(current.backgroundColor);
    }
    const tile = host.querySelector('.gallery-cell')!;
    const caption = tile.querySelector('.gallery-caption')!;
    expect(getComputedStyle(caption).backgroundColor).not.toBe(current.backgroundColor);
    tile.classList.add('selected');
    expect(getComputedStyle(caption).backgroundColor).toBe(current.backgroundColor);
    expect(getComputedStyle(caption).boxShadow).not.toContain('inset');
    expect(getComputedStyle(tile).borderTopColor).not.toBe('transparent');
  } finally {
    if (before === undefined) delete root.dataset.theme;
    else root.dataset.theme = before;
    if (beforeStyle === undefined) delete root.dataset.designStyle;
    else root.dataset.designStyle = beforeStyle;
    host.remove();
    sheet.remove();
  }
});
