import type { Theme } from 'vitepress';
import DefaultTheme from 'vitepress/theme-without-fonts';
import 'pretendard/dist/web/variable/pretendardvariable.css';
import Layout from './Layout.vue';
import './style.css';

export default { extends: DefaultTheme, Layout } satisfies Theme;
