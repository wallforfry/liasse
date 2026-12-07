import { createRequire } from 'node:module';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitepress';
import { builtSiteGaps } from '../src/built-site.ts';
import { linkRewrite } from '../src/markdown-links.ts';
import { DOCUMENTATION, GITHUB_REPOSITORY, LANDING, PAGES } from '../src/pages.ts';
import { publishedPagesMismatch, unpublishedMarkdown } from '../src/sources.ts';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const VUE = dirname(createRequire(import.meta.url).resolve('vue/package.json'));
const BASE = '/liasse/';
const LOGO = 'favicon.svg';
const TAGLINE = 'Lightweight, agent-first document management.';

const HERO = {
  name: 'Liasse',
  image: { src: `/${LOGO}`, alt: 'Liasse' },
  actions: [
    { theme: 'brand', text: 'Get started', link: '/#start-in-5-minutes' },
    { theme: 'alt', text: 'View on GitHub', link: GITHUB_REPOSITORY },
  ],
};

const link = (route: string): string => `/${route.replace(/\.md$/, '')}`;

// oxlint-disable-next-line import/no-default-export -- VitePress loads its configuration as the default export.
export default defineConfig({
  title: 'Liasse',
  description: TAGLINE,
  lang: 'en',
  base: BASE,
  srcDir: '..',
  srcExclude: unpublishedMarkdown(ROOT),
  rewrites: Object.fromEntries(PAGES.map((page) => [page.source, page.route])),
  cleanUrls: true,
  // The quick start points at the server it just started.
  ignoreDeadLinks: 'localhostLinks',
  lastUpdated: false,
  head: [['link', { rel: 'icon', type: 'image/svg+xml', href: `${BASE}${LOGO}` }]],
  vite: {
    publicDir: fileURLToPath(new URL('../../apps/web/public', import.meta.url)),
    // The pages live outside this package, where pnpm installs no `vue` to resolve from.
    resolve: { alias: [{ find: /^vue(?=$|\/)/, replacement: VUE }] },
  },
  markdown: { config: linkRewrite(ROOT) },
  transformPageData: (pageData) =>
    pageData.filePath === LANDING.source
      ? { frontmatter: { ...pageData.frontmatter, hero: HERO } }
      : undefined,
  buildEnd: (siteConfig) => {
    const mismatch = publishedPagesMismatch(siteConfig.pages);
    if (mismatch !== undefined) {
      throw new Error(`The site publishes other pages than site/src/pages.ts names: ${mismatch}`);
    }
    const gaps = builtSiteGaps(siteConfig.outDir);
    if (gaps.length > 0) {
      throw new Error(`The built site lacks ${gaps.join(', ')}`);
    }
  },
  themeConfig: {
    logo: `/${LOGO}`,
    nav: [
      { text: 'Get started', link: '/#start-in-5-minutes' },
      { text: 'Deployment', link: '/deployment' },
      { text: 'Releases', link: `${GITHUB_REPOSITORY}/releases` },
    ],
    sidebar: [
      {
        text: 'Documentation',
        items: DOCUMENTATION.map((page) => ({ text: page.title, link: link(page.route) })),
      },
    ],
    socialLinks: [{ icon: 'github', link: GITHUB_REPOSITORY }],
    search: { provider: 'local' },
    editLink: { pattern: `${GITHUB_REPOSITORY}/edit/main/:path` },
    footer: { message: 'Released under the AGPL-3.0 license.' },
  },
});
