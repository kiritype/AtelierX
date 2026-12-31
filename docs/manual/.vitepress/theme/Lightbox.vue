<script setup lang="ts">
import { onContentUpdated, useRoute } from 'vitepress';
import { computed, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue';

// Only enhance real screenshot links. Modifiers, opening a new tab, and the
// original links still work if scripts haven't loaded or dialog is unavailable.
const selector = '.vp-doc a[href*="screenshots/"]:has(> img)';
const viewer = ref<HTMLDialogElement>();
const shots = shallowRef<HTMLAnchorElement[]>([]);
const position = ref(0);
const active = computed(() => shots.value[position.value]);
const caption = computed(() => active.value?.querySelector('img')?.alt || '화면 캡처');
const route = useRoute();

function open(event: MouseEvent) {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey ||
      event.altKey || event.shiftKey || !(event.target instanceof Element) || !viewer.value?.showModal) return;
  const link = event.target.closest<HTMLAnchorElement>(selector);
  if (!link) return;
  event.preventDefault();
  shots.value = Array.from(document.querySelectorAll<HTMLAnchorElement>(selector));
  position.value = shots.value.indexOf(link);
  link.focus({ preventScroll: true });
  viewer.value.showModal();
}

function step(delta: number) {
  const count = shots.value.length;
  position.value = (position.value + delta + count) % count;
}

onContentUpdated(() => {
  document.querySelectorAll(selector).forEach(link => link.setAttribute('aria-haspopup', 'dialog'));
});
onMounted(() => document.addEventListener('click', open));
onUnmounted(() => document.removeEventListener('click', open));
watch(() => route.path, () => viewer.value?.close());
</script>

<template>
  <dialog ref="viewer" class="capture-viewer" aria-label="캡처 확대"
          @close="shots = []" @click.self="viewer?.close()"
          @keydown.left.prevent="step(-1)" @keydown.right.prevent="step(1)" @keydown.stop>
    <button class="close" aria-label="확대 닫기" autofocus @click="viewer?.close()">
      <svg width="22" height="22" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2" aria-hidden="true">
        <path d="M5 5l14 14M5 19 19 5" />
      </svg>
    </button>
    <template v-if="active">
      <img :src="active.href" :alt="caption" />
      <div class="controls">
        <button v-if="shots.length > 1" aria-label="이전 캡처" @click="step(-1)">
          <span class="vpi-arrow-left" aria-hidden="true"></span>
        </button>
        <p aria-live="polite" aria-atomic="true">
          <span v-if="shots.length > 1">{{ position + 1 }} / {{ shots.length }}</span>
          {{ caption }}
          <a :href="active.href" target="_blank" rel="noopener">원본 열기</a>
        </p>
        <button v-if="shots.length > 1" aria-label="다음 캡처" @click="step(1)">
          <span class="vpi-arrow-right" aria-hidden="true"></span>
        </button>
      </div>
    </template>
  </dialog>
</template>

<style scoped>
:global(html:has(.capture-viewer[open])) { overflow: hidden; }
.capture-viewer::backdrop { background: rgb(18 16 19 / 91%); }
.capture-viewer[open] {
  position: fixed;
  inset: 0;
  display: grid;
  grid-template-rows: 1fr auto;
  justify-items: center;
  align-items: center;
  width: 100%;
  height: 100dvh;
  max-width: none;
  max-height: none;
  margin: 0;
  padding: 60px 12px 16px;
  gap: 14px;
  border: 0;
  background: transparent;
  color: #fff;
}
img { max-height: 100%; min-height: 0; max-width: 100%; object-fit: contain; border-radius: 6px; }
button {
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  flex: none;
  border-radius: 100%;
  background: #ffffff22;
  font-size: 21px;
}
button:hover { background: #ffffff44; }
.close { position: absolute; top: 9px; right: 14px; }
.controls { display: flex; align-items: center; gap: 14px; text-align: center; }
p { font-size: 14px; line-height: 1.5; max-width: 75ch; }
p span { font-variant-numeric: tabular-nums; padding-right: 6px; white-space: nowrap; color: #ffbaa4; }
a { display: inline-block; text-decoration: underline; text-underline-offset: 4px; margin-left: 6px; }
</style>
