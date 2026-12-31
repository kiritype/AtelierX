import { defineConfig } from 'vitepress';
import { readFileSync } from 'node:fs';
import { cp } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

// Keep pages.json compatible with the offline renderer on the app branch.
const manual = fileURLToPath(new URL('../', import.meta.url));
const { groups } = JSON.parse(readFileSync(`${manual}/pages.json`, 'utf8'));
const titleOf = (path: string) => readFileSync(`${manual}/${path}.md`, 'utf8').match(/^# (.+)$/m)?.[1] ?? path;
const sidebar = groups.map((group: { text: string; folder: string; pages: string[] }, index: number) => ({
  text: group.text,
  collapsed: index !== 0,
  items: group.pages.map((page) => {
    const path = group.folder ? `${group.folder}/${page}` : page;
    return { text: titleOf(path), link: `/${path}` };
  }),
}));
// The manual describes the app version in the same commit; there is one place for it.
const version = readFileSync(fileURLToPath(new URL('../../../server/atelierx/__init__.py', import.meta.url)), 'utf8').match(/__version__ = '([^']+)'/)![1];
const base = process.env.DOCS_BASE || '/';
if (!base.startsWith('/') || !base.endsWith('/') || base.includes('..')) throw new Error('DOCS_BASE must be an absolute URL path ending in /');

export default defineConfig({
  lang: 'ko-KR', title: 'AtelierX', description: '쓰고, 그리고, 대화로 다듬는 RP 챗봇 작업실',
  base, outDir: '../../dist/manual-site',
  srcExclude: ['node_modules/**', 'README.md'],
  cleanUrls: false,
  markdown: {
    config(md) {
      // The same plain Markdown labels are used by the offline guide.
      md.core.ruler.after('inline', 'manual-checkpoints', ({ tokens }) => {
        tokens.forEach((token, i) => {
          if (token.type !== 'paragraph_open') return;
          const content = tokens[i + 1]?.content || '';
          if (content.startsWith('**완료 확인:**')) token.attrJoin('class', 'checkpoint');
          if (content.startsWith('**준비:**')) token.attrJoin('class', 'preparation');
        });
      });
    },
  },
  // Keep the shared home front matter for the offline renderer and show the
  // same chapter navigation on the start page as on every other web page.
  transformPageData(page) {
    if (page.relativePath === 'index.md') {
      Object.assign(page.frontmatter, { layout: 'doc', manualVersion: version });
    }
  },
  sitemap: { hostname: `https://atelierx.cftm.net${base}` },
  // Markdown image links keep their original paths; Vite only hashes embedded images.
  // Publish originals too so readers can open full-size captures, as in the offline manual.
  async buildEnd(site) {
    await cp(`${manual}/screenshots`, `${site.outDir}/screenshots`, { recursive: true });
    const require = createRequire(import.meta.url);
    await cp(require.resolve('pretendard/dist/LICENSE.txt'), `${site.outDir}/font-license.txt`);
  },
  head: [
    ['script', {}, readFileSync(`${manual}/.vitepress/theme/design.js`, 'utf8')],
    ['link', { rel: 'icon', type: 'image/svg+xml', href: `${base}icon.svg` }],
    ['link', { rel: 'license', href: `${base}font-license.txt` }],
    // Only the online site loads the analytics beacon.
    ['script', { type: 'module', src: 'https://static.cloudflareinsights.com/beacon.min.js', 'data-cf-beacon': '{"token": "11572766391e4631a4e44849c39ebe56"}' }],
  ],
  themeConfig: {
    logo: '/icon.svg',
    nav: [
      { text: '목적별 시작', link: '/tutorial/choose-path' },
      { text: '이미지 생성', link: '/guide/generation' },
      { text: `${version} 기준`, link: '/changelog' },
      { text: '다운로드', link: 'https://github.com/kiritype/AtelierX/releases/latest' },
    ],
    sidebar,
    socialLinks: [
      { icon: 'github', link: 'https://github.com/kiritype/AtelierX' },
      { icon: 'discord', link: 'https://discord.gg/WVBzAu3FET', ariaLabel: 'AtelierX Discord 커뮤니티' },
    ],
    footer: { message: `AtelierX ${version} 기준 설명서 · MIT License · 방문 통계는 쿠키 없이 수집합니다(Cloudflare Web Analytics)`, copyright: '© 2026 kiritype' },
    search: { provider: 'local', options: { locales: { root: { translations: {
      button: { buttonText: '설명서 검색', buttonAriaLabel: '설명서 검색' },
      modal: { noResultsText: '검색 결과가 없습니다', resetButtonTitle: '검색 초기화', footer: { selectText: '선택', navigateText: '이동', closeText: '닫기' } },
    } } } } },
    outline: { label: '이 페이지에서', level: [2, 3] },
    docFooter: { prev: '이전', next: '다음' },
    sidebarMenuLabel: '목차', returnToTopLabel: '맨 위로', darkModeSwitchLabel: '테마',
  },
});
