import { defineConfig } from 'vitepress';
import { readFileSync } from 'node:fs';
import { cp } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

// Keep pages.json compatible with the offline renderer on the app branch.
const manual = fileURLToPath(new URL('../', import.meta.url));
const { groups } = JSON.parse(readFileSync(`${manual}/pages.json`, 'utf8'));
const titleOf = (path: string) => readFileSync(`${manual}/${path}.md`, 'utf8').match(/^# (.+)$/m)?.[1] ?? path;
const sidebar = groups.map((group: { text: string; folder: string; pages: string[] }) => ({
  text: group.text,
  items: group.pages.map((page) => {
    const path = group.folder ? `${group.folder}/${page}` : page;
    return { text: titleOf(path), link: `/${path}` };
  }),
}));
// This branch contains only published documentation, independent of the app checkout.
const { version } = JSON.parse(readFileSync(new URL('../../../package.json', import.meta.url), 'utf8'));
const base = '/';

export default defineConfig({
  lang: 'ko-KR', title: 'AtelierX', description: '쓰고, 그리고, 대화로 다듬는 RP 챗봇 작업실',
  base, outDir: '../../dist/manual-site',
  srcExclude: ['node_modules/**', 'README.md'],
  cleanUrls: true,
  sitemap: { hostname: `https://atelierx.cftm.net${base}` },
  // Markdown image links keep their original paths; Vite only hashes embedded images.
  // Publish originals too so readers can open full-size captures, as in the offline manual.
  async buildEnd(site) {
    await cp(`${manual}/screenshots`, `${site.outDir}/screenshots`, { recursive: true });
  },
  head: [
    ['link', { rel: 'icon', type: 'image/svg+xml', href: `${base}icon.svg` }],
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
      button: { buttonText: '검색', buttonAriaLabel: '설명서 검색' },
      modal: { noResultsText: '검색 결과가 없습니다', resetButtonTitle: '검색 초기화', footer: { selectText: '선택', navigateText: '이동', closeText: '닫기' } },
    } } } } },
    outline: { label: '이 페이지', level: [2, 3] },
    docFooter: { prev: '이전', next: '다음' },
    sidebarMenuLabel: '목차', returnToTopLabel: '맨 위로', darkModeSwitchLabel: '테마',
  },
});
