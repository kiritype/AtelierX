// Render the same Markdown used by VitePress as file://-friendly HTML.
import { marked } from '../web/node_modules/marked/lib/marked.esm.js';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve, relative, dirname } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const source = resolve(root, 'docs/manual');
const output = resolve(process.argv[2]);
// Render the app's icons at build time. No React runtime is shipped to the reader.
const requireWeb = createRequire(resolve(root, 'web/package.json'));
const icons = requireWeb('lucide-react');
const { createElement } = requireWeb('react');
const { renderToStaticMarkup } = requireWeb('react-dom/server');
const icon = (name, size = 18) => renderToStaticMarkup(createElement(icons[name], { size, strokeWidth: 1.8 }));

const { groups } = JSON.parse(await readFile(resolve(source, 'pages.json'), 'utf8'));
const designScript = await readFile(resolve(source, '.vitepress/theme/design.js'), 'utf8');
const cover = await readFile(resolve(source, '.vitepress/theme/cover.svg'), 'utf8');
const version = (await readFile(resolve(root, 'server/atelierx/__init__.py'), 'utf8')).match(/__version__ = '([^']+)'/)[1];
const esc = s => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const files = ['index.md', ...groups.flatMap(g => g.pages.map(p => (g.folder ? `${g.folder}/${p}.md` : `${p}.md`)))];
const pages = await Promise.all(files.map(async file => {
  const text = (await readFile(resolve(source, file), 'utf8')).replace(/\r\n?/g, '\n');
  const head = text.match(/^---\n([\s\S]*?)\n---\n/);
  const md = head ? text.slice(head[0].length) : text;
  return { file, md, head: head?.[1] ?? '', title: md.match(/^# (.+)$/m)?.[1] ?? 'AtelierX', url: file.replace(/\.md$/, '.html') };
}));

// Keep the web and portable versions on the same home page copy.
function homeSections(head) {
  const value = key => head.match(new RegExp(`^\\s*${key}: (.+)$`, 'm'))?.[1]?.replace(/^"|"$/g, '') ?? '';
  const pairs = (section, a, b) => {
    const block = head.split(new RegExp(`^${section}:$`, 'm'))[1]?.split(/^\S/m)[0] ?? '';
    return [...block.matchAll(new RegExp(`${a}: (.+)\\n\\s+${b}: (.+)`, 'g'))].map(m => [m[1].replace(/^"|"$/g, ''), m[2].replace(/^"|"$/g, '')]);
  };
  const href = link => /^https?:/.test(link) ? link : link.replace(/^\//, '') + '.html';
  const actions = pairs('  actions', 'text', 'link').map(([text, link], i) =>
    `<a class="${i ? 'alt' : 'brand'}" href="${esc(href(link))}">${i ? '' : icon('Download', 17)}${esc(text)}</a>`).join('');
  const quick = [
    ['MonitorDown', 'first-run', '설치와 첫 실행'],
    ['ImagePlus', 'comfyui-first-image', '샘플로 첫 이미지 만들기'],
    ['PencilLine', 'write-with-agent', 'AI와 원고 쓰기'],
  ].map(([symbol, slug, label]) =>
    `<a href="tutorial/${slug}.html">${icon(symbol, 21)}<span>${label}</span><span class="vpi-arrow-right">${icon('ArrowRight', 16)}</span></a>`).join('');
  const features = pairs('features', 'title', 'details').map(([title, details]) =>
    `<div><dt>${esc(title)}</dt><dd>${esc(details)}</dd></div>`).join('');
  return {
    intro: `<section class="manual-intro">
      <div class="intro-cover"><div>
        <div class="intro-version">${version} 사용 설명서</div>
        <h1>${esc(value('name'))}</h1><p class="intro-subtitle">${esc(value('text'))}</p>
      </div><div class="intro-art">${cover}</div></div>
      <p class="intro-summary">${esc(value('tagline'))}</p>
      <div class="intro-actions">${actions}</div>
      <nav class="intro-starts" aria-label="빠른 시작">${quick}</nav>
    </section>`,
    features: `<section class="manual-features"><h2>AtelierX 주요 기능</h2><dl>${features}</dl></section>`,
  };
}

const symbols = ['Compass', 'Files', 'MessageSquare', 'Image', 'Sparkles', 'Layers', 'Settings', 'History'];
function sidebar(page, prefix) {
  const link = (item, title) => `<a href="${prefix}${item.url}"${item === page ? ' aria-current="page"' : ''}>${title}</a>`;
  const home = link(pages[0], icon('House') + '처음 화면');
  return home + groups.map((group, i) => {
    const items = group.pages.map(name => pages.find(p => p.file === [group.folder, name + '.md'].filter(Boolean).join('/')));
    const open = items.includes(page) || (page === pages[0] && i === 0);
    return `<details${open ? ' open' : ''}>
      <summary>${icon(symbols[i] ?? 'BookOpen')}${esc(group.text)}${icon('ChevronRight', 15)}</summary>
      ${items.map(item => link(item, esc(item.title))).join('')}
    </details>`;
  }).join('');
}

const dialogs = `
<dialog id="search" aria-label="설명서 검색">
  <div class="search-line">${icon('Search', 20)}
    <input type="search" aria-label="설명서 검색어" placeholder="제목이나 내용으로 검색" autofocus>
    <button data-close aria-label="검색 닫기">${icon('X')}</button>
  </div>
  <div id="search-summary" role="status"></div>
  <div id="search-results"></div>
</dialog>
<dialog id="gallery" aria-label="캡처 확대">
  <div class="viewer-head">
    <span id="position"></span>
    <button id="size" aria-label="원본 크기로 보기">${icon('ZoomIn')}${icon('ZoomOut')}</button>
    <button data-close aria-label="확대 화면 닫기" autofocus>${icon('X', 21)}</button>
  </div>
  <div class="picture"><img alt=""></div>
  <div class="viewer-foot">
    <button id="prev-shot" aria-label="이전 그림">${icon('ChevronLeft', 22)}</button>
    <span id="caption" aria-live="polite"></span>
    <button id="next-shot" aria-label="다음 그림">${icon('ChevronRight', 22)}</button>
  </div>
</dialog>`;

// Each search result opens the matching section. Keep text out of HTML when displaying results.
const searchIndex = [];
const plain = html => html.replace(/<img\b[^>]*\balt="([^"]*)"[^>]*>/g, ' $1 ')
  .replace(/<[^>]*>/g, ' ').replaceAll('&amp;', '&').replaceAll('&quot;', '"')
  .replaceAll('&lt;', '<').replaceAll('&gt;', '>').replace(/\s+/g, ' ').trim();
for (let n = 0; n < pages.length; n++) {
  const page = pages[n];
  const prefix = page.file.includes('/') ? '../' : '';
  const home = page.file === 'index.md' ? homeSections(page.head) : null;
  const chapter = groups.find(group => group.pages.some(name =>
    [group.folder, name + '.md'].filter(Boolean).join('/') === page.file));
  const content = marked.parse(page.md)
    .replace(/href="([^"#:]+)\.md(#[^"]*)?"/g, 'href="$1.html$2"')
    .replaceAll('<p><strong>완료 확인:</strong>', '<p class="checkpoint"><strong>완료 확인:</strong>')
    .replaceAll('<p><strong>준비:</strong>', '<p class="preparation"><strong>준비:</strong>');
  const headings = [];
  const body = ((home?.intro ?? '') + '<div class="vp-doc">' + content + '</div>' + (home?.features ?? '')).replace(/<h([1-6])>(.*?)<\/h\1>/g, (_, level, text) => {
    const id = `section-${headings.length}`;
    headings.push({ id, text: text.replace(/<[^>]+>/g, ''), level });
    return `<h${level} id="${id}">${text}</h${level}>`;
  });
  const sections = body.split(/(?=<h[1-3] id="section-)/).filter(html => /^<h/.test(html));
  for (const section of sections) {
    const [, id, heading] = section.match(/^<h[1-3] id="([^"]+)">(.*?)<\/h[1-3]>/);
    searchIndex.push({ title: page.title, heading: plain(heading), url: page.url + '#' + id, text: plain(section) });
  }
  const toc = home ? '' : headings.filter(h => h.level === '2' || h.level === '3')
    .map(h => `<a href="#${h.id}" class="level-${h.level}">${h.text}</a>`).join('');
  const prev = pages[n - 1], next = pages[n + 1];
  const html = `<!doctype html>
<html lang="ko"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${home ? '사용 설명서' : esc(page.title)} · AtelierX</title>
<link rel="icon" href="${prefix}icon.svg">
<script>${designScript}</script>
<script src="${prefix}offline.js"></script>
<link rel="stylesheet" href="${prefix}style.css">
<link rel="stylesheet" href="${prefix}manual.css">
<script defer src="${prefix}search-data.js"></script>
</head><body class="Layout">
<a class="skip" href="#main">본문으로 건너뛰기</a>
<header class="bar"><div>
  <button id="nav-toggle" aria-controls="sidebar" aria-expanded="false" aria-label="목차 열기">${icon('Menu', 21)}</button>
  <a class="wordmark" href="${prefix}index.html"><img src="${prefix}icon.svg" alt="" width="28" height="28">AtelierX<span>사용 설명서</span></a>
  <button id="find" aria-label="설명서 검색">${icon('Search', 17)}<span>설명서 검색</span><kbd>/</kbd></button>
  <a class="version" href="${prefix}changelog.html">${version} 기준</a>
  <button id="theme" aria-label="테마 전환">${icon('Moon')}${icon('Sun')}</button>
</div></header>
<div class="layout${home ? ' home' : ''}">
  <nav id="sidebar" aria-label="전체 목차">${sidebar(page, prefix)}</nav>
  <button id="shade" aria-label="목차 닫기" tabindex="-1"></button>
  <main id="main">
    ${chapter ? `<p class="chapter-path"><a href="${prefix}index.html">AtelierX</a><span aria-hidden="true">/</span>${esc(chapter.text)}</p>` : ''}
    ${toc ? `<details class="inline-toc"><summary>이 페이지에서</summary>${toc}</details>` : ''}
    <article>${body}</article>
    <footer>
      <nav aria-label="문서 이동">
        ${prev ? `<a rel="prev" href="${prefix}${prev.url}">${icon('ArrowLeft', 16)}${esc(prev.title)}</a>` : ''}
        ${next ? `<a rel="next" href="${prefix}${next.url}">${esc(next.title)}${icon('ArrowRight', 16)}</a>` : ''}
      </nav>
      <p>AtelierX ${version} 기준 · 오프라인 설명서</p>
    </footer>
  </main>
  ${toc ? `<nav class="outline" aria-label="이 페이지"><strong>이 페이지에서</strong>${toc}</nav>` : ''}
</div>
${dialogs}
</body></html>`;
  await mkdir(dirname(resolve(output, page.url)), { recursive: true });
  await writeFile(resolve(output, page.url), html);
}
await writeFile(resolve(output, 'search-data.js'), `window.manualPages=${JSON.stringify(searchIndex).replaceAll('<', '\\u003c')};`);
console.log(`Rendered ${pages.length} pages to ${relative(root, output)}`);
