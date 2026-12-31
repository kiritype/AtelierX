/// <reference types="node" />
// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { DESIGN_STYLES } from '../../types';

it.each(DESIGN_STYLES.flatMap(style => ['light', 'dark'].map(theme => [theme, style])))('uses the %s panel surfaces for cards, empty thumbnails and previews (%s)', (theme, style) => {
  const sheet = document.createElement('style');
  sheet.textContent = readFileSync('src/styles.css', 'utf8');
  const host = document.createElement('div');
  host.innerHTML = `<div class="explorer-card sel"><div class="preset-thumb"></div></div>
    <div class="preset-thumb large"><img alt=""></div>
    <div class="image-info-content"><figure><img alt=""></figure></div>`;
  const root = document.documentElement;
  const before = root.dataset.theme;
  const beforeStyle = root.dataset.designStyle;
  root.dataset.designStyle = style;
  root.dataset.theme = theme;
  document.head.append(sheet);
  document.body.append(host);
  try {
    const palette = getComputedStyle(root);
    const card = getComputedStyle(host.querySelector('.explorer-card')!);
    expect(card.backgroundColor).toBe(palette.getPropertyValue('--panel'));
    for (const preview of host.querySelectorAll('.preset-thumb, figure img')) {
      expect(getComputedStyle(preview).backgroundColor).toBe(palette.getPropertyValue('--panel-2'));
    }
    for (const image of host.querySelectorAll('img')) expect(getComputedStyle(image).objectFit).toBe('contain');
  } finally {
    if (before === undefined) delete root.dataset.theme;
    else root.dataset.theme = before;
    if (beforeStyle === undefined) delete root.dataset.designStyle;
    else root.dataset.designStyle = beforeStyle;
    host.remove();
    sheet.remove();
  }
});
