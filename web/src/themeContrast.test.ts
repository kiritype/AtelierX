/// <reference types="node" />
// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

// WCAG relative luminance for the opaque sRGB colors used by the theme.
function luminance(hex: string) {
  expect(hex).toMatch(/^#(?:[a-f\d]{3}|[a-f\d]{6})$/i);
  const color = hex.length === 4 ? hex.slice(1).replace(/./g, '$&$&') : hex.slice(1);
  const [r, g, b] = color.match(/../g)!.map(channel => {
    const value = parseInt(channel, 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function check(foreground: string, background: string, minimum = 4.5) {
  const a = luminance(foreground);
  const b = luminance(background);
  expect((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05), foreground + ' on ' + background).toBeGreaterThanOrEqual(minimum);
}

it.each(['light', 'dark'])('keeps badges, suggestions and input boundaries readable in the %s theme', theme => {
  const sheet = document.createElement('style');
  sheet.textContent = readFileSync('src/styles.css', 'utf8');
  const host = document.createElement('div');
  host.innerHTML = `<div class="activity"><button><span class="dot">3</span></button></div>
    <button class="primary">Run</button><div class="tag-suggest"><div class="tag-option">
    <span class="cat-artist"></span><span class="cat-character"></span>
    <span class="cat-copyright"></span><span class="cat-meta"></span><span class="faint"></span>
    </div></div>
    <div class="form meta-bar"><label class="grow"><div class="chips-input"><input></div></label></div>`;
  const root = document.documentElement;
  const before = root.dataset.theme;
  root.dataset.theme = theme;
  document.head.append(sheet);
  document.body.append(host);
  try {
    for (const el of host.querySelectorAll('.dot, .primary')) {
      const style = getComputedStyle(el);
      check(style.color, style.backgroundColor);
    }
    const row = host.querySelector('.tag-option')!;
    const panel = getComputedStyle(row.parentElement!).backgroundColor;
    for (const selected of [false, true]) {
      row.classList.toggle('on', selected);
      const background = selected ? getComputedStyle(row).backgroundColor : panel;
      for (const tag of row.children) check(getComputedStyle(tag).color, background);
    }
    const palette = getComputedStyle(root);
    const keywords = getComputedStyle(host.querySelector('.chips-input')!);
    check(keywords.borderTopColor, keywords.backgroundColor, 3);
    for (const token of ['--control-border', '--focus-ring']) {
      for (const surface of ['--panel', '--panel-2']) check(palette.getPropertyValue(token), palette.getPropertyValue(surface), 3);
    }
  } finally {
    if (before === undefined) delete root.dataset.theme;
    else root.dataset.theme = before;
    host.remove();
    sheet.remove();
  }
});
