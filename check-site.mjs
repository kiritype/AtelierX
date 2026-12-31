import assert from 'node:assert/strict';
import { copyFileSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const source = 'docs/manual';
const output = 'dist/manual-site';
const origin = 'https://atelierx.cftm.net';
const read = path => readFileSync(path, 'utf8');
const { version } = JSON.parse(read('package.json'));
const { groups } = JSON.parse(read(join(source, 'pages.json')));
const paths = ['index', ...groups.flatMap(({ folder, pages }) =>
  pages.map(page => folder ? `${folder}/${page}` : page))];
assert.equal(new Set(paths).size, paths.length, 'Duplicate page in pages.json');
assert.equal(read(join(source, 'changelog.md')).match(/^## (\d+\.\d+\.\d+)\b/m)?.[1],
  version, 'Update the app version and changelog together');

const files = new Set(readdirSync(output, { recursive: true }).map(f => f.replaceAll('\\', '/')));
const sitemap = read(join(output, 'sitemap.xml'));
const pages = new Set(paths.map(page => page + '.html'));
assert.deepEqual(new Set([...files].filter(f => f.endsWith('.html'))), new Set([...pages, '404.html']));
assert.ok(files.has('font-license.txt'), 'Missing Pretendard license');
assert.ok([...files].some(file => /^assets\/PretendardVariable\..+\.woff2$/.test(file)), 'Missing local font');
for (const page of paths) {
  const url = origin + '/' + (page === 'index' ? '' : page);
  assert.ok(sitemap.includes(`<loc>${url}</loc>`), `Missing URL in sitemap: ${url}`);
  const html = read(join(output, page + '.html'));
  assert.ok(html.includes(`AtelierX ${version} 기준 설명서`), `Missing version on ${page}`);
  assert.ok(html.includes('id="VPSidebarNav"') && html.includes('id="local-search"'), `Missing navigation on ${page}`);
  assert.ok(html.includes('class="capture-viewer"'), `Missing screenshot viewer on ${page}`);
  if (page === 'index') {
    assert.ok(html.includes(`${version} 사용 설명서`), 'Missing version on cover');
    assert.ok(html.includes('class="intro-starts"') && html.includes('class="manual-features"'), 'Missing home content');
    for (const start of ['first-run', 'comfyui-first-image', 'write-with-agent']) {
      assert.ok(html.includes(`href="/tutorial/${start}"`), `Missing quick link to ${start}`);
    }
  }
  for (const [, target] of html.matchAll(/\b(?:href|src)="([^"]+)"/g)) {
    const link = new URL(target, url);
    if (link.origin !== origin) continue;
    const path = decodeURIComponent(link.pathname.slice(1)) || 'index.html';
    assert.ok(files.has(path) || pages.has(path + '.html'), `${page}: broken link ${target}`);
  }
}
const captures = readdirSync(join(source, 'screenshots'));
for (const name of captures) assert.ok(files.has('screenshots/' + name), name);
copyFileSync('LICENSE', join(output, 'LICENSE.txt'));
copyFileSync('node_modules/vitepress/LICENSE', join(output, 'vitepress-LICENSE.txt'));
console.log(`AtelierX ${version}: ${paths.length} pages, ${captures.length} screenshots, links and sitemap checked.`);
