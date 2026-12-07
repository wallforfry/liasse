import { useData, useRoute, type Theme } from 'vitepress';
import DefaultTheme from 'vitepress/theme';
import { defineComponent, h, nextTick, onMounted, watch } from 'vue';
import { LEAD_CLASS } from '../../src/readme.ts';
import { drawDiagrams } from './diagrams.ts';
import './style.css';

const Layout = defineComponent({
  name: 'LiasseLayout',
  setup() {
    const { isDark, frontmatter } = useData();
    const route = useRoute();
    const draw = (): void => {
      nextTick(() => drawDiagrams(isDark.value)).catch((error: unknown) => {
        console.error('Mermaid could not draw the diagrams of this page', error);
      });
    };
    onMounted(draw);
    watch(() => route.path, draw);
    watch(isDark, draw);
    return () => {
      const lead: unknown = frontmatter.value.lead;
      return h(DefaultTheme.Layout, null, {
        // The lead is inline HTML that the config rendered from the README, as VitePress does for
        // the details of a feature card.
        'home-features-before': () =>
          typeof lead === 'string' ? h('p', { class: LEAD_CLASS, innerHTML: lead }) : null,
      });
    };
  },
});

const theme: Theme = { extends: DefaultTheme, Layout };

// oxlint-disable-next-line import/no-default-export -- VitePress loads its theme as the default export.
export default theme;
