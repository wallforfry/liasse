import { useData, useRoute, type Theme } from 'vitepress';
import DefaultTheme from 'vitepress/theme';
import { defineComponent, h, nextTick, onMounted, watch } from 'vue';
import { drawDiagrams } from './diagrams.ts';
import './style.css';

const Layout = defineComponent({
  name: 'LiasseLayout',
  setup() {
    const { isDark } = useData();
    const route = useRoute();
    const draw = (): void => {
      nextTick(() => drawDiagrams(isDark.value)).catch((error: unknown) => {
        console.error('Mermaid could not draw the diagrams of this page', error);
      });
    };
    onMounted(draw);
    watch(() => route.path, draw);
    watch(isDark, draw);
    return () => h(DefaultTheme.Layout);
  },
});

const theme: Theme = { extends: DefaultTheme, Layout };

// oxlint-disable-next-line import/no-default-export -- VitePress loads its theme as the default export.
export default theme;
