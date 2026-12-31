<script setup lang="ts">
import { computed } from 'vue';
import { useData, withBase } from 'vitepress';
import DefaultTheme from 'vitepress/theme-without-fonts';
import HomeIntro from './HomeIntro.vue';
import Lightbox from './Lightbox.vue';
import { groups } from '../../pages.json';

const { page, frontmatter } = useData();
const home = computed(() => page.value.relativePath === 'index.md');
const chapter = computed(() => groups.find(({ folder, pages }) =>
  pages.some(slug => (folder ? folder + '/' : '') + slug + '.md' === page.value.relativePath)));
</script>

<template>
  <DefaultTheme.Layout>
    <template #nav-bar-title-after><span class="manual-label">사용 설명서</span></template>
    <template #sidebar-nav-before>
      <a class="manual-start" :href="withBase('/')" :aria-current="home ? 'page' : undefined">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true">
          <path d="M3 10 12 3l9 7v11h-6v-7H9v7H3Z"/>
        </svg>처음 화면
      </a>
    </template>
    <template #doc-before>
      <HomeIntro v-if="home" />
      <p v-else-if="chapter" class="chapter-path">
        <a :href="withBase('/')">AtelierX</a><span aria-hidden="true">/</span>{{ chapter.text }}
      </p>
    </template>
    <template #doc-footer-before>
      <section v-if="home" class="manual-features" aria-labelledby="features-title">
        <h2 id="features-title">AtelierX 주요 기능</h2>
        <dl>
          <div v-for="feature in frontmatter.features" :key="feature.title">
            <dt>{{ feature.title }}</dt><dd>{{ feature.details }}</dd>
          </div>
        </dl>
      </section>
    </template>
    <template #layout-bottom><Lightbox /></template>
  </DefaultTheme.Layout>
</template>
