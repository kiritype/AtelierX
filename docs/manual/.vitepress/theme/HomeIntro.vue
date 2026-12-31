<script setup lang="ts">
import { useData, withBase } from 'vitepress';
import cover from './cover.svg?raw';

const { frontmatter, site } = useData();
const linkTo = (path: string) => path.startsWith('/')
  ? withBase(path + (site.value.cleanUrls ? '' : '.html'))
  : path;

const starts = [
  { title: '설치와 첫 실행', link: '/tutorial/first-run', icon: 'M3 4h18v13H3z M8 21h8m-4-4v4M12 7v7m-3-3 3 3 3-3' },
  { title: '샘플로 첫 이미지 만들기', link: '/tutorial/comfyui-first-image', icon: 'M3 3h18v18H3zM3 17l6-6 4 4 3-3 5 5 M15 8a1.5 1.5 0 1 0 3 0 1.5 1.5 0 1 0-3 0' },
  { title: 'AI와 원고 쓰기', link: '/tutorial/write-with-agent', icon: 'm4 20 1-5L17 3l4 4L9 19zM14 6l4 4M5 15l4 4M13 21h8' }
];
</script>

<template>
  <section class="manual-intro" aria-labelledby="manual-name">
    <div class="intro-cover">
      <div>
        <p class="intro-version">{{ frontmatter.manualVersion }} 사용 설명서</p>
        <h1 id="manual-name">{{ frontmatter.hero.name }}</h1>
        <p class="intro-subtitle">{{ frontmatter.hero.text }}</p>
      </div>
      <div class="intro-art" aria-hidden="true" v-html="cover" />
    </div>
    <p class="intro-summary">{{ frontmatter.hero.tagline }}</p>
    <div class="intro-actions">
      <a v-for="action in frontmatter.hero.actions" :key="action.link"
         :href="linkTo(action.link)" :class="action.theme">
        <svg v-if="action.theme === 'brand'" width="17" height="17" viewBox="0 0 24 24" fill="none"
             stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" aria-hidden="true">
          <path d="M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5"/>
        </svg>
        {{ action.text }}
      </a>
    </div>
    <nav class="intro-starts" aria-label="바로 시작하기">
      <a v-for="start in starts" :key="start.link" :href="linkTo(start.link)">
        <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor"
             stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path :d="start.icon" />
        </svg>
        <span>{{ start.title }}</span><span class="vpi-arrow-right" aria-hidden="true"></span>
      </a>
    </nav>
  </section>
</template>
